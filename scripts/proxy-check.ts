/**
 * The proxy rules, checked against a real Traefik and a real nginx in front of
 * the built image (Notes/sevenbowls-plan.md, Slices 33, 34 and 41). It answers
 * one question: do the examples the README hands out do what it says they do?
 * Two sets of them, each with one file per proxy:
 *   - without ADMIN_URL: docker-compose.override.example.yml,
 *     deploy/traefik/sevenbowls.yml and deploy/nginx/sevenbowls.conf;
 *   - with ADMIN_URL, the admin area on a host of its own:
 *     docker-compose.override.admin-host.example.yml,
 *     deploy/traefik/sevenbowls-admin-host.yml and
 *     deploy/nginx/sevenbowls-admin-host.conf.
 *
 *   node scripts/proxy-check.ts                       # builds the image first
 *   node scripts/proxy-check.ts --image sevenbowls:x  # an image there is (CI)
 *   node scripts/proxy-check.ts --keep                # leave everything running
 *
 * One instance under the project name `sevenbowls-proxycheck`: the real
 * docker-compose.yml, the Traefik example as it is, and an override of the
 * check's own that adds
 *   - the network `edge` (172.30.250.0/24), where clients meet the proxies:
 *     Traefik .2, nginx .3, Traefik with the file provider .4, a client
 *     `allowed` .10 (the admin network) and a client `outside` .20;
 *   - the proxy network (172.30.251.0/24, the proxies on the same last
 *     numbers), created here because the example takes it as external;
 *   - Traefik, pinned, reading only this project's labels; its certificate
 *     resolver reaches no ACME server, so it serves its default certificate;
 *   - a second Traefik of the same version with the file provider only (no
 *     Docker socket) and the file example — only the upstream and the admin
 *     network replaced (Slice 34);
 *   - nginx, pinned, with the nginx example — only the upstream, the admin
 *     network and the certificate paths replaced — and a self-signed
 *     certificate made with openssl.
 * Every request is curl in a client container, with `--path-as-is`, so a
 * `/x/../admin/` reaches the proxy as written.
 *
 * Four phases, each through all three proxies; A and B with the first set,
 * C and D with the second and the app on ADMIN_URL:
 *   A. the app's own fence off (ADMIN_ALLOWED_NETWORKS empty in the app, the
 *      Traefik label keeps it): the proxy alone keeps /admin/ to the admin
 *      network, and no other spelling of the path gets round it;
 *   B. the app's fence on, the admin network only: the allowed client still
 *      gets in, so the app takes the address the proxy hands on (TRUST_PROXY),
 *      and a forged X-Forwarded-For changes nothing on either side;
 *   C. the app's fence off again: the proxy alone keeps the whole admin host to
 *      the admin network; there the app serves only /admin/, and on the
 *      canonical host /admin/ is the app's 404 in every spelling;
 *   D. the app's fence on: as B, on the admin host.
 * Passkeys and cookies on the admin host are the app's, not the proxy's: the
 * integration tests check them (Slice 40).
 */

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ROOT } from './repo-files.ts';

// ---------------------------------------------------------------- pure parts

/** The canonical host, as in PUBLIC_URL — and the placeholder of the nginx example. */
export const HOST = 'sevenbowls.example';
/** The further domain, sent to HOST — the nginx example's placeholder too. */
export const REDIRECT_HOST = 'sevenbowls.example.org';
/** The host of ADMIN_URL in C and D — the placeholder of the admin-host examples. */
export const ADMIN_HOST = 'admin.sevenbowls.example';
/** A name neither proxy knows. */
export const UNKNOWN_HOST = 'unknown.example';

export const NETWORKS = {
  edge: '172.30.250.0/24',
  proxy: '172.30.251.0/24',
  /** Where Docker picks addresses on its own, apart from the fixed ones. */
  proxyDynamic: '172.30.251.128/25',
  /** The compose project's default network: not the one of a real instance. */
  app: '172.30.248.0/24',
  appGateway: '172.30.248.1',
} as const;

export const ADDRESSES = {
  traefik: { edge: '172.30.250.2', proxy: '172.30.251.2' },
  nginx: { edge: '172.30.250.3', proxy: '172.30.251.3' },
  'traefik-file': { edge: '172.30.250.4', proxy: '172.30.251.4' },
  allowed: '172.30.250.10',
  outside: '172.30.250.20',
} as const;

export const PROXIES = ['traefik', 'nginx', 'traefik-file'] as const;

/** Which set of examples: without ADMIN_URL, or with the admin area on its own host. */
export type Variant = 'plain' | 'admin-host';

/** The example files of each set, relative to the repository. */
export const EXAMPLES: Readonly<
  Record<Variant, { override: string; traefikFile: string; nginx: string }>
> = {
  plain: {
    override: 'docker-compose.override.example.yml',
    traefikFile: 'deploy/traefik/sevenbowls.yml',
    nginx: 'deploy/nginx/sevenbowls.conf',
  },
  'admin-host': {
    override: 'docker-compose.override.admin-host.example.yml',
    traefikFile: 'deploy/traefik/sevenbowls-admin-host.yml',
    nginx: 'deploy/nginx/sevenbowls-admin-host.conf',
  },
};
export type Proxy = (typeof PROXIES)[number];
export type Client = 'allowed' | 'outside';

/** One answer as the check sees it. */
export interface Answer {
  /** 0: no HTTP answer at all (closed connection, refused handshake). */
  status: number;
  location: string | null;
  /** The app's own headers are there: its Content-Security-Policy (helmet). Not
   *  X-Content-Type-Options, which Traefik's own 404 carries as well. */
  fromApp: boolean;
  /** The admin gate let it through (only it sets X-Robots-Tag). */
  adminArea: boolean;
}

export interface Expectation {
  status?: number | readonly number[];
  location?: string | RegExp;
  fromApp?: boolean;
  adminArea?: boolean;
}

export interface Case {
  name: string;
  client: Client;
  url: string;
  /** HEAD instead of GET (curl -I). */
  method?: 'HEAD';
  headers?: Readonly<Record<string, string>>;
  expect: Expectation;
}

/** Reads `curl -D -` output: the status line and the headers of one answer. */
export function parseAnswer(headerDump: string): Answer {
  const lines = headerDump.split(/\r?\n/);
  const status = /^HTTP\/\S+\s+(\d{3})/.exec(lines[0] ?? '');
  const headers = new Map<string, string>();
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':');
    if (colon > 0) {
      headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
    }
  }
  return {
    status: status ? Number(status[1]) : 0,
    location: headers.get('location') ?? null,
    fromApp: headers.has('content-security-policy'),
    adminArea: headers.has('x-robots-tag'),
  };
}

/** What is wrong with an answer, if anything; empty when it is as expected. */
export function judge(expect: Expectation, answer: Answer): string[] {
  const problems: string[] = [];
  if (expect.status !== undefined) {
    const allowed = typeof expect.status === 'number' ? [expect.status] : expect.status;
    if (!allowed.includes(answer.status)) {
      problems.push(`status ${answer.status}, expected ${allowed.join(' or ')}`);
    }
  }
  if (expect.location !== undefined) {
    const ok =
      typeof expect.location === 'string'
        ? answer.location === expect.location
        : answer.location !== null && expect.location.test(answer.location);
    if (!ok) problems.push(`Location ${answer.location ?? '(none)'}, expected ${expect.location}`);
  }
  if (expect.fromApp !== undefined && answer.fromApp !== expect.fromApp) {
    problems.push(expect.fromApp ? 'the app did not answer' : 'the app answered');
  }
  if (expect.adminArea !== undefined && answer.adminArea !== expect.adminArea) {
    problems.push(expect.adminArea ? 'not let into the admin area' : 'reached the admin area');
  }
  return problems;
}

const https = (host: string, path: string) => `https://${host}${path}`;
const http = (host: string, path: string) => `http://${host}${path}`;

/** The admin paths a proxy must keep to the admin network. */
export const ADMIN_PATHS = ['/admin', '/admin/', '/admin/api/v1/auth/options'] as const;

/**
 * Paths that look like the admin area but are not its exact spelling. From
 * outside, none of them may reach it — whether the proxy blocks them (403),
 * cleans them up first, or passes them to the app, which answers 404.
 */
export const LOOKALIKE_PATHS = [
  '/administrator',
  '/ADMIN/',
  '/Admin/api/v1/auth/options',
  '/aDmIn',
  '//admin/',
  '/x/../admin/',
  '/%61dmin/',
  '/admin%2F',
] as const;

/** Phase A: the proxy alone in front of /admin/. */
export function phaseA(): Case[] {
  const cases: Case[] = [
    {
      name: 'the instance answers',
      client: 'outside',
      url: https(HOST, '/api/v1/version'),
      expect: { status: 200, fromApp: true },
    },
    {
      name: 'plain HTTP goes to HTTPS',
      client: 'outside',
      url: http(HOST, '/api/v1/version'),
      expect: {
        status: [301, 308],
        location: https(HOST, '/api/v1/version'),
        fromApp: false,
      },
    },
    {
      name: 'the further domain is sent to the same path',
      client: 'outside',
      url: https(REDIRECT_HOST, '/x/y?q=1'),
      expect: { status: 301, location: https(HOST, '/x/y?q=1'), fromApp: false },
    },
    {
      // Traefik upgrades to HTTPS on the same name first, nginx goes straight there.
      name: 'the further domain over plain HTTP goes to HTTPS',
      client: 'outside',
      url: http(REDIRECT_HOST, '/x/y?q=1'),
      expect: {
        status: [301, 308],
        location: new RegExp(
          `^https://(${HOST}|${REDIRECT_HOST})/x/y\\?q=1$`.replaceAll('.', '\\.'),
        ),
        fromApp: false,
      },
    },
    {
      // A monitor or `curl -I` must see the page, not a 404 (Slice 34).
      name: 'HEAD on a page answers like GET',
      client: 'outside',
      url: https(HOST, '/'),
      method: 'HEAD',
      expect: { status: 200, fromApp: true },
    },
    {
      // The imprint is rendered by the app itself, readable without JavaScript
      // (Slice 36); 404 is the app's answer while none is set.
      name: 'the imprint reaches the app',
      client: 'outside',
      url: https(HOST, '/impressum'),
      expect: { status: [200, 302, 404], fromApp: true },
    },
    {
      name: 'HEAD on the imprint reaches the app',
      client: 'outside',
      url: https(HOST, '/impressum'),
      method: 'HEAD',
      expect: { status: [200, 302, 404], fromApp: true },
    },
    {
      name: 'an unknown name is not handed to the app',
      client: 'outside',
      url: https(UNKNOWN_HOST, '/api/v1/version'),
      expect: { fromApp: false },
    },
    {
      name: 'the live updates reach the app',
      client: 'outside',
      url: https(HOST, '/api/v1/events'),
      expect: { status: 401, fromApp: true },
    },
  ];
  for (const path of ADMIN_PATHS) {
    cases.push(
      {
        name: `${path} is closed from outside`,
        client: 'outside',
        url: https(HOST, path),
        expect: { status: 403, fromApp: false },
      },
      {
        name: `${path} is open from the admin network`,
        client: 'allowed',
        url: https(HOST, path),
        expect: { fromApp: true, adminArea: true },
      },
    );
  }
  for (const path of LOOKALIKE_PATHS) {
    cases.push({
      name: `${path} does not reach the admin area from outside`,
      client: 'outside',
      url: https(HOST, path),
      expect: { status: [403, 404, 400], adminArea: false },
    });
  }
  return cases;
}

/** Phase B: the app's own fence on, the admin network only. */
export function phaseB(): Case[] {
  return [
    {
      name: 'the admin network gets past the app, so TRUST_PROXY fits',
      client: 'allowed',
      url: https(HOST, '/admin/'),
      expect: { status: 200, adminArea: true },
    },
    {
      name: 'a forged X-Forwarded-For does not lock the admin network out',
      client: 'allowed',
      url: https(HOST, '/admin/'),
      headers: { 'X-Forwarded-For': '203.0.113.9' },
      expect: { status: 200, adminArea: true },
    },
    {
      name: 'a forged X-Forwarded-For does not let anyone in',
      client: 'outside',
      url: https(HOST, '/admin/'),
      headers: { 'X-Forwarded-For': ADDRESSES.allowed },
      expect: { status: 403, adminArea: false },
    },
    {
      name: 'nor in another spelling',
      client: 'outside',
      url: https(HOST, '/ADMIN/'),
      headers: { 'X-Forwarded-For': ADDRESSES.allowed },
      expect: { status: 404, adminArea: false },
    },
  ];
}

/** Phase C: the admin area on its own host, the proxy alone in front of it. */
export function phaseC(): Case[] {
  const cases: Case[] = [
    {
      name: 'the family app answers on the canonical host',
      client: 'outside',
      url: https(HOST, '/api/v1/version'),
      expect: { status: 200, fromApp: true },
    },
    {
      name: 'HEAD on a page answers like GET',
      client: 'outside',
      url: https(HOST, '/'),
      method: 'HEAD',
      expect: { status: 200, fromApp: true },
    },
    {
      name: 'the further domain is still sent to the canonical host',
      client: 'outside',
      url: https(REDIRECT_HOST, '/x/y?q=1'),
      expect: { status: 301, location: https(HOST, '/x/y?q=1'), fromApp: false },
    },
    {
      name: 'an unknown name is not handed to the app',
      client: 'outside',
      url: https(UNKNOWN_HOST, '/api/v1/version'),
      expect: { fromApp: false },
    },
    {
      name: 'the admin host from outside is closed, whatever the path',
      client: 'outside',
      url: https(ADMIN_HOST, '/'),
      expect: { status: 403, fromApp: false },
    },
    {
      name: 'the admin host sends / to /admin/',
      client: 'allowed',
      url: https(ADMIN_HOST, '/'),
      expect: { status: 308, location: '/admin/', fromApp: true },
    },
    {
      name: 'HEAD on the admin page answers like GET',
      client: 'allowed',
      url: https(ADMIN_HOST, '/admin/'),
      method: 'HEAD',
      expect: { status: 200, adminArea: true },
    },
    {
      // No provider set up, and no flow begun: the app sends the browser back
      // to the admin page with the reason. It is the app's answer, not a 404.
      name: "the admin sign-in provider's way back reaches the app",
      client: 'allowed',
      url: https(ADMIN_HOST, '/admin/api/v1/auth/oidc/callback?state=x&code=y'),
      expect: { status: 302, location: '/admin/?oidc_error=flow_invalid', adminArea: true },
    },
    {
      name: 'the admin host serves no page of the family app',
      client: 'allowed',
      url: https(ADMIN_HOST, '/plan'),
      expect: { status: 404, fromApp: true, adminArea: false },
    },
    {
      name: 'the admin host serves no family API',
      client: 'allowed',
      url: https(ADMIN_HOST, '/api/v1/version'),
      expect: { status: 404, fromApp: true, adminArea: false },
    },
    {
      name: 'nor the admin area in another spelling',
      client: 'allowed',
      url: https(ADMIN_HOST, '/ADMIN/'),
      expect: { status: 404, adminArea: false },
    },
    {
      // Traefik upgrades on its entrypoint, nginx on the admin host's own server.
      name: 'plain HTTP on the admin host goes to HTTPS there',
      client: 'allowed',
      url: http(ADMIN_HOST, '/admin/'),
      expect: { status: [301, 308], location: https(ADMIN_HOST, '/admin/'), fromApp: false },
    },
  ];
  for (const path of ADMIN_PATHS) {
    for (const client of ['outside', 'allowed'] as const) {
      cases.push({
        name: `${path} on the canonical host is the app's 404 (${client})`,
        client,
        url: https(HOST, path),
        expect: { status: 404, fromApp: true, adminArea: false },
      });
    }
    cases.push(
      {
        name: `${path} on the admin host is closed from outside`,
        client: 'outside',
        url: https(ADMIN_HOST, path),
        expect: { status: 403, fromApp: false },
      },
      {
        name: `${path} on the admin host is open from the admin network`,
        client: 'allowed',
        url: https(ADMIN_HOST, path),
        expect: { fromApp: true, adminArea: true },
      },
    );
  }
  // No status: nginx matches its locations on the cleaned-up path but hands
  // the path on as written, and the app answers `//admin/` or `/%61dmin/`
  // with the family app's page (whose router shows its own not-found). What
  // counts is that none of them reaches the admin area.
  for (const path of LOOKALIKE_PATHS) {
    cases.push({
      name: `${path} on the canonical host does not reach the admin area`,
      client: 'allowed',
      url: https(HOST, path),
      expect: { adminArea: false },
    });
  }
  return cases;
}

/** Phase D: the app's own fence on, the admin area on its own host. */
export function phaseD(): Case[] {
  return [
    {
      name: 'the admin network gets past the app on the admin host',
      client: 'allowed',
      url: https(ADMIN_HOST, '/admin/'),
      expect: { status: 200, adminArea: true },
    },
    {
      name: 'a forged X-Forwarded-For does not lock the admin network out',
      client: 'allowed',
      url: https(ADMIN_HOST, '/admin/'),
      headers: { 'X-Forwarded-For': '203.0.113.9' },
      expect: { status: 200, adminArea: true },
    },
    {
      name: 'a forged X-Forwarded-For does not let anyone in',
      client: 'outside',
      url: https(ADMIN_HOST, '/admin/'),
      headers: { 'X-Forwarded-For': ADDRESSES.allowed },
      expect: { status: 403, adminArea: false },
    },
    {
      name: 'the canonical host still has no admin area, not even for the admin network',
      client: 'allowed',
      url: https(HOST, '/admin/'),
      expect: { status: 404, fromApp: true, adminArea: false },
    },
  ];
}

/**
 * The nginx example as the check runs it: the app is a container here, not
 * 127.0.0.1, the admin network is the check's, and the certificates are its
 * own. Throws if the example no longer has what is replaced, so the check
 * cannot quietly run against something else.
 */
export function nginxConfig(example: string, certDir: string, variant: Variant = 'plain'): string {
  const replacements: Array<[RegExp, string]> = [
    [/server 127\.0\.0\.1:3000;/g, 'server app:3000;'],
    [/allow 10\.8\.0\.0\/24;/g, `allow ${ADDRESSES.allowed};`],
    [/\/etc\/letsencrypt\/live\/[^/]+\/fullchain\.pem/g, `${certDir}/cert.pem`],
    [/\/etc\/letsencrypt\/live\/[^/]+\/privkey\.pem/g, `${certDir}/key.pem`],
  ];
  if (variant === 'admin-host') {
    // The admin host's certificate from your own CA.
    replacements.push(
      [/\/etc\/ssl\/sevenbowls\/[^;\s]+\.crt/g, `${certDir}/cert.pem`],
      [/\/etc\/ssl\/sevenbowls\/[^;\s]+\.key/g, `${certDir}/key.pem`],
    );
  }
  let config = example;
  for (const [pattern, replacement] of replacements) {
    if (!pattern.test(config)) {
      throw new Error(`${EXAMPLES[variant].nginx} no longer contains ${pattern}`);
    }
    config = config.replace(pattern, replacement);
  }
  return config;
}

/**
 * The .env of the instance; `appAdminNetworks` is the app's own fence. With
 * `adminHost` the app runs on ADMIN_URL, and the admin-host labels get their host.
 */
export function envFile(key: string, appAdminNetworks: string, adminHost?: string): string {
  return [
    'DB_USER=sevenbowls',
    'DB_PASSWORD=proxy-check',
    'DB_NAME=sevenbowls',
    `PUBLIC_URL=https://${HOST}`,
    ...(adminHost === undefined
      ? []
      : [`ADMIN_URL=https://${adminHost}`, `SEVENBOWLS_ADMIN_HOST=${adminHost}`]),
    `CONFIG_ENCRYPTION_KEY=${key}`,
    `NETWORK_SUBNET=${NETWORKS.app}`,
    `NETWORK_GATEWAY=${NETWORKS.appGateway}`,
    `TRUST_PROXY=${PROXIES.map((proxy) => ADDRESSES[proxy].proxy).join(',')}`,
    // What the Traefik example reads.
    `SEVENBOWLS_HOST=${HOST}`,
    `SEVENBOWLS_REDIRECT_HOST=${REDIRECT_HOST}`,
    `PROXY_NETWORK=${PROJECT}-proxy`,
    `ADMIN_ALLOWED_NETWORKS=${ADDRESSES.allowed}/32`,
    // The check's override gives the app this instead.
    `CHECK_APP_ADMIN_NETWORKS=${appAdminNetworks}`,
    '',
  ].join('\n');
}

// ---------------------------------------------------------------- docker

/**
 * The file example as the check runs it: the app is `app` on the proxy
 * network here, not the `sevenbowls` of the base file's container name, and
 * the admin network is the check's. Throws like nginxConfig.
 */
export function traefikFileConfig(example: string, variant: Variant = 'plain'): string {
  const replacements: Array<[RegExp, string]> = [
    [/url: 'http:\/\/sevenbowls:3000'/g, "url: 'http://app:3000'"],
    [
      /sourceRange: \['10\.8\.0\.0\/24', 'fd00::\/8'\]/g,
      `sourceRange: ['${ADDRESSES.allowed}/32']`,
    ],
  ];
  let config = example;
  for (const [pattern, replacement] of replacements) {
    if (!pattern.test(config)) {
      throw new Error(`${EXAMPLES[variant].traefikFile} no longer contains ${pattern}`);
    }
    config = config.replace(pattern, replacement);
  }
  return config;
}

const PROJECT = 'sevenbowls-proxycheck';

const IMAGES = {
  traefik: 'traefik:v3.8',
  nginx: 'nginx:1.30-alpine',
  curl: 'curlimages/curl:8.24.0',
} as const;

interface Options {
  image: string | null;
  keep: boolean;
}

interface Run {
  dir: string;
  key: string;
  /** The set of examples the instance runs with now. */
  variant: Variant;
}

function log(message: string): void {
  console.log(`proxy-check: ${message}`);
}

function run(
  command: string,
  args: string[],
  options: { allowFail?: boolean } = {},
): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(command, args, {
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  const status = result.status ?? 1;
  if (status !== 0 && !options.allowFail) {
    throw new Error(`${command} ${args.join(' ')} failed (${status}):\n${result.stderr}`);
  }
  return { status, stdout: result.stdout, stderr: result.stderr };
}

function override(ctx: Run): string {
  const client = (address: string) => ({
    image: IMAGES.curl,
    entrypoint: ['sleep', 'infinity'],
    networks: { edge: { ipv4_address: address } },
  });
  const traefikEntrypoints = [
    '--entrypoints.web.address=:80',
    '--entrypoints.web.http.redirections.entrypoint.to=websecure',
    '--entrypoints.web.http.redirections.entrypoint.scheme=https',
    '--entrypoints.websecure.address=:443',
    // A resolver of the name the examples use, with no ACME server to
    // reach: Traefik serves its default certificate meanwhile.
    '--certificatesresolvers.letsencrypt.acme.tlschallenge=true',
    '--certificatesresolvers.letsencrypt.acme.caserver=https://127.0.0.1:9/directory',
    '--certificatesresolvers.letsencrypt.acme.storage=/tmp/acme.json',
  ];
  // JSON is YAML, so no YAML writer is needed — but `!reset` is not JSON:
  // container names are taken away by giving each service one of its own.
  const config = {
    services: {
      app: {
        image: '__IMAGE__',
        container_name: `${PROJECT}-app`,
        environment: { ADMIN_ALLOWED_NETWORKS: '${CHECK_APP_ADMIN_NETWORKS:-}' },
      },
      db: { container_name: `${PROJECT}-db` },
      traefik: {
        image: IMAGES.traefik,
        command: [
          '--log.level=ERROR',
          '--providers.docker=true',
          '--providers.docker.exposedByDefault=false',
          `--providers.docker.constraints=Label(\`com.docker.compose.project\`,\`${PROJECT}\`)`,
          ...traefikEntrypoints,
        ],
        volumes: ['/var/run/docker.sock:/var/run/docker.sock:ro'],
        networks: {
          edge: { ipv4_address: ADDRESSES.traefik.edge },
          proxy: { ipv4_address: ADDRESSES.traefik.proxy },
        },
      },
      // No Docker provider and no socket: only the file example.
      'traefik-file': {
        image: IMAGES.traefik,
        command: [
          '--log.level=ERROR',
          '--providers.file.directory=/etc/traefik/dynamic',
          ...traefikEntrypoints,
        ],
        volumes: [`${join(ctx.dir, 'traefik')}:/etc/traefik/dynamic:ro`],
        networks: {
          edge: { ipv4_address: ADDRESSES['traefik-file'].edge },
          proxy: { ipv4_address: ADDRESSES['traefik-file'].proxy },
        },
      },
      nginx: {
        image: IMAGES.nginx,
        volumes: [
          `${join(ctx.dir, 'nginx.conf')}:/etc/nginx/conf.d/default.conf:ro`,
          `${join(ctx.dir, 'certs')}:/certs:ro`,
        ],
        networks: {
          edge: { ipv4_address: ADDRESSES.nginx.edge },
          proxy: { ipv4_address: ADDRESSES.nginx.proxy },
        },
      },
      allowed: client(ADDRESSES.allowed),
      outside: client(ADDRESSES.outside),
    },
    networks: {
      edge: { ipam: { config: [{ subnet: NETWORKS.edge }] } },
    },
  };
  return JSON.stringify(config, null, 2);
}

function configure(ctx: Run, image: string, appAdminNetworks: string): void {
  writeFileSync(join(ctx.dir, 'override.yml'), override(ctx).replace('__IMAGE__', image));
  writeFileSync(
    join(ctx.dir, 'check.env'),
    envFile(ctx.key, appAdminNetworks, ctx.variant === 'admin-host' ? ADMIN_HOST : undefined),
  );
}

/** Writes the file examples of the current set where nginx and the file Traefik read them. */
function writeProxyFiles(ctx: Run): void {
  const files = EXAMPLES[ctx.variant];
  writeFileSync(
    join(ctx.dir, 'nginx.conf'),
    nginxConfig(readFileSync(join(ROOT, files.nginx), 'utf8'), '/certs', ctx.variant),
  );
  writeFileSync(
    join(ctx.dir, 'traefik', 'sevenbowls.yml'),
    traefikFileConfig(readFileSync(join(ROOT, files.traefikFile), 'utf8'), ctx.variant),
  );
}

function compose(ctx: Run, args: string[], options: { allowFail?: boolean } = {}) {
  return run(
    'docker',
    [
      'compose',
      '-p',
      PROJECT,
      '--env-file',
      join(ctx.dir, 'check.env'),
      '-f',
      join(ROOT, 'docker-compose.yml'),
      '-f',
      join(ROOT, EXAMPLES[ctx.variant].override),
      '-f',
      join(ctx.dir, 'override.yml'),
      ...args,
    ],
    options,
  );
}

function certificates(ctx: Run): void {
  const dir = join(ctx.dir, 'certs');
  mkdirSync(dir);
  const result = run(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      `/CN=${HOST}`,
      '-addext',
      `subjectAltName=DNS:${HOST},DNS:${REDIRECT_HOST},DNS:${ADMIN_HOST}`,
      '-keyout',
      join(dir, 'key.pem'),
      '-out',
      join(dir, 'cert.pem'),
    ],
    { allowFail: true },
  );
  if (result.status !== 0)
    throw new Error(`openssl could not make a certificate:\n${result.stderr}`);
  // nginx runs its workers as another user; the master reads these as root.
  run('chmod', ['0644', join(dir, 'key.pem')]);
}

/** Sends one request from a client container to one proxy. */
function request(ctx: Run, proxy: Proxy, test: Case): Answer {
  const address = ADDRESSES[proxy].edge;
  const host = new URL(test.url).hostname;
  const headers = Object.entries(test.headers ?? {}).flatMap(([k, v]) => ['-H', `${k}: ${v}`]);
  const result = compose(
    ctx,
    [
      'exec',
      '-T',
      test.client,
      'curl',
      ...(test.method === 'HEAD' ? ['-I'] : []),
      '-sk',
      '--path-as-is',
      '--max-time',
      '10',
      '-o',
      '/dev/null',
      '-D',
      '-',
      '--resolve',
      `${host}:443:${address}`,
      '--resolve',
      `${host}:80:${address}`,
      ...headers,
      test.url,
    ],
    { allowFail: true },
  );
  return parseAnswer(result.stdout);
}

function runCases(ctx: Run, phase: string, cases: Case[]): string[] {
  const failures: string[] = [];
  for (const proxy of PROXIES) {
    for (const test of cases) {
      const problems = judge(test.expect, request(ctx, proxy, test));
      if (problems.length > 0) {
        failures.push(`${phase} ${proxy}: ${test.name} (${test.url}): ${problems.join('; ')}`);
      }
    }
  }
  const total = cases.length * PROXIES.length;
  log(`${phase}: ${total - failures.length}/${total} as expected`);
  return failures;
}

/** Waits until every proxy hands the app's version through. */
async function waitForProxies(ctx: Run): Promise<void> {
  const probe: Case = {
    name: 'ready',
    client: 'outside',
    url: https(HOST, '/api/v1/version'),
    expect: { status: 200, fromApp: true },
  };
  const deadline = Date.now() + 90_000;
  for (const proxy of PROXIES) {
    for (;;) {
      if (judge(probe.expect, request(ctx, proxy, probe)).length === 0) break;
      if (Date.now() > deadline) {
        const logs = compose(ctx, ['logs', '--tail', '40', proxy, 'app'], { allowFail: true });
        throw new Error(`${proxy} does not hand the app through:\n${logs.stdout}${logs.stderr}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

/**
 * Recreates the app with the current .env and override (the Docker Traefik
 * reads its new labels by itself), then restarts the other two proxies: the
 * app has a new address, which nginx resolved at its start, and both read
 * their file anew.
 */
async function restartApp(ctx: Run): Promise<void> {
  compose(ctx, ['up', '-d', '--wait', '--wait-timeout', '180', 'app']);
  compose(ctx, ['restart', 'nginx', 'traefik-file']);
  await waitForProxies(ctx);
}

function down(ctx: Run): void {
  compose(ctx, ['down', '-v', '--remove-orphans'], { allowFail: true });
  run('docker', ['network', 'rm', `${PROJECT}-proxy`], { allowFail: true });
}

// ---------------------------------------------------------------- the run

function parseArgs(argv: string[]): Options {
  const options: Options = { image: null, keep: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--image') {
      const next = argv[i + 1];
      if (next === undefined) throw new Error('--image needs a value');
      options.image = next;
      i += 1;
    } else if (arg === '--keep') options.keep = true;
    else
      throw new Error(
        `Unknown argument ${arg} (see the comment at the top of scripts/proxy-check.ts)`,
      );
  }
  return options;
}

async function check(options: Options): Promise<void> {
  let image = options.image;
  if (image === null) {
    image = 'sevenbowls:proxy-check';
    log(`building ${image}`);
    run('docker', ['build', '-f', join(ROOT, 'apps/api/Dockerfile'), '-t', image, ROOT]);
  }

  const ctx: Run = {
    dir: mkdtempSync(join(tmpdir(), 'sevenbowls-proxy-check-')),
    key: randomBytes(32).toString('base64'),
    variant: 'plain',
  };
  configure(ctx, image, '');
  down(ctx); // leftovers of an earlier run
  let failed = false;
  try {
    certificates(ctx);
    mkdirSync(join(ctx.dir, 'traefik'));
    writeProxyFiles(ctx);
    run('docker', [
      'network',
      'create',
      '--subnet',
      NETWORKS.proxy,
      '--ip-range',
      NETWORKS.proxyDynamic,
      `${PROJECT}-proxy`,
    ]);

    log('starting the instance, both Traefiks and nginx');
    compose(ctx, ['up', '-d', '--wait', '--wait-timeout', '180', 'app', 'db']);
    compose(ctx, ['up', '-d', ...PROXIES, 'allowed', 'outside']);
    await waitForProxies(ctx);

    const failures = runCases(ctx, 'A (proxy alone)', phaseA());

    log("B: the app's own fence on");
    configure(ctx, image, `${ADDRESSES.allowed}/32`);
    await restartApp(ctx);
    failures.push(...runCases(ctx, 'B (app fence on)', phaseB()));

    log('C: the admin area on its own host, the admin-host examples');
    ctx.variant = 'admin-host';
    configure(ctx, image, '');
    writeProxyFiles(ctx);
    await restartApp(ctx);
    failures.push(...runCases(ctx, 'C (admin host, proxy alone)', phaseC()));

    log("D: the app's own fence on, on the admin host");
    configure(ctx, image, `${ADDRESSES.allowed}/32`);
    await restartApp(ctx);
    failures.push(...runCases(ctx, 'D (admin host, app fence on)', phaseD()));

    if (failures.length > 0) throw new Error(`\n  ${failures.join('\n  ')}`);
    log('all fine');
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    if (options.keep) {
      log(
        `left running (${failed ? 'failed' : 'passed'}): docker compose -p ${PROJECT} … — files in ${ctx.dir}`,
      );
    } else {
      down(ctx);
      rmSync(ctx.dir, { recursive: true, force: true });
    }
  }
}

// Only act as a CLI when run directly — the test imports the pure parts.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  check(parseArgs(process.argv.slice(2))).catch((error: unknown) => {
    console.error(
      `proxy-check: FAILED — ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  });
}

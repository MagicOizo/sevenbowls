import { lookup as dnsLookup } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import type { Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

import { parseNetworkList } from './networks.js';

/**
 * The one way this server opens an address somebody typed in
 * (Notes/sevenbowls-plan.md §2.6, invariant I-4). Without it, "import this
 * recipe" would be a way to reach whatever the server reaches: its database,
 * a router's page, a cloud's metadata service (SSRF).
 *
 *  - http and https only, no user or password in the address, the usual ports;
 *  - the name is resolved here, every address is checked, and the connection
 *    goes to a checked one: a second, different DNS answer changes nothing;
 *  - every redirect starts over with the same checks, five at most;
 *  - one time limit for all of it, and a size limit on what comes out of the
 *    decompression, so a small "bomb" does not unfold here;
 *  - no cookies, no referrer, nothing that names the instance.
 */

/** Never opened, whatever the settings say: this machine, link-local (cloud metadata), reserved. */
const NEVER_V4 = parseNetworkList(
  [
    '0.0.0.0/8',
    '127.0.0.0/8',
    '169.254.0.0/16',
    '192.0.0.0/24',
    '192.0.2.0/24',
    '192.88.99.0/24',
    '198.18.0.0/15',
    '198.51.100.0/24',
    '203.0.113.0/24',
    '224.0.0.0/4',
    '240.0.0.0/4',
  ].join(','),
);
/** Private networks, opened only with `import.privateNetworks`; 100.64/10 is also a VPN's range. */
const PRIVATE_V4 = parseNetworkList('10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10');

/**
 * IPv6 the other way round: only the global unicast range is open, so `::1`,
 * link-local, multicast and the forms that carry an IPv4 address (mapped,
 * NAT64) are out without being named. Inside it, Teredo and its neighbours,
 * 6to4 and documentation addresses are out too.
 */
const GLOBAL_V6 = parseNetworkList('2000::/3');
const NEVER_V6 = parseNetworkList('2001::/23,2001:db8::/32,2002::/16,3fff::/20');
const PRIVATE_V6 = parseNetworkList('fc00::/7');

/** Whether the server may connect to this address. */
export function isOpenAddress(address: string, allowPrivate: boolean): boolean {
  switch (isIP(address)) {
    case 4:
      if (NEVER_V4.contains(address)) return false;
      return allowPrivate || !PRIVATE_V4.contains(address);
    case 6:
      if (address.includes('%') || address.includes('.')) return false;
      if (allowPrivate && PRIVATE_V6.contains(address)) return true;
      return GLOBAL_V6.contains(address) && !NEVER_V6.contains(address);
    default:
      return false;
  }
}

/** Why a fetch failed; for the log, never for the member. */
export type SafeFetchReason =
  'address' | 'redirects' | 'status' | 'type' | 'size' | 'timeout' | 'network';

export class SafeFetchError extends Error {
  constructor(
    readonly reason: SafeFetchReason,
    /** The host that was being opened when it failed. */
    readonly host: string,
    detail?: string,
  ) {
    super(detail === undefined ? reason : `${reason}: ${detail}`);
    this.name = 'SafeFetchError';
  }
}

export interface SafeFetchOptions {
  /** Bytes after decompression. */
  maxBytes: number;
  /** Over `maxBytes`: keep what came so far instead of failing. */
  truncate?: boolean;
  accept: string;
  /** Looks at the Content-Type before the body is read; false refuses it. */
  acceptsType?: (contentType: string) => boolean;
  allowPrivate: boolean;
}

export interface SafeFetchResult {
  /** The address that answered, after the redirects. */
  url: string;
  contentType: string;
  body: Buffer;
}

export type SafeFetch = (url: string, options: SafeFetchOptions) => Promise<SafeFetchResult>;

/** What a test replaces; the app uses the defaults. */
export interface SafeFetchParts {
  resolve: typeof dnsLookup;
  isOpen: (address: string, allowPrivate: boolean) => boolean;
  timeoutMs: number;
  /** The ports open without `allowPrivate`. */
  ports: readonly string[];
}

export const SAFE_FETCH_DEFAULTS: SafeFetchParts = {
  resolve: dnsLookup,
  isOpen: isOpenAddress,
  timeoutMs: 10_000,
  // URL.port is empty for a scheme's own port.
  ports: ['', '80', '443'],
};

const MAX_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** Marks an address the guard refused, on its way through Node's error event. */
export class BlockedAddressError extends Error {}

/** The address checks every outgoing request of this server shares (also lib/guarded-fetch.ts). */
export interface AddressGuard {
  /** Resolves a name and hands on only the addresses that may be opened. */
  lookup(allowPrivate: boolean): LookupFunction;
  /** Refuses a URL before it is opened: scheme, credentials, port, a literal address. */
  check(target: URL, allowPrivate: boolean): void;
}

/** Builds the guard from the parts a test may replace. */
export function createAddressGuard(
  parts: Pick<SafeFetchParts, 'resolve' | 'isOpen' | 'ports'>,
): AddressGuard {
  return {
    lookup(allowPrivate) {
      return (hostname, options, callback) => {
        parts.resolve(hostname, { ...options, all: true }, (error, addresses) => {
          if (error) {
            callback(error, '', 0);
            return;
          }
          const open = addresses.filter((entry) => parts.isOpen(entry.address, allowPrivate));
          const [first] = open;
          if (!first) callback(new BlockedAddressError('No address may be opened'), '', 0);
          else if (options.all) callback(null, open);
          else callback(null, first.address, first.family);
        });
      };
    },
    check(target, allowPrivate) {
      const refuse = (detail: string) => new SafeFetchError('address', target.hostname, detail);
      if (target.protocol !== 'http:' && target.protocol !== 'https:') throw refuse('scheme');
      if (target.username !== '' || target.password !== '') throw refuse('credentials');
      if (!allowPrivate && !parts.ports.includes(target.port)) throw refuse('port');
      // Node does not look up a literal address, so the guard above never sees
      // it. The URL parser has already turned `0x7f.1` and `2130706433` into
      // plain 127.0.0.1.
      const host = target.hostname.replace(/^\[|\]$/g, '');
      if (isIP(host) !== 0 && !parts.isOpen(host, allowPrivate)) throw refuse('literal');
    },
  };
}

const DECODERS: Readonly<Record<string, () => NodeJS.ReadWriteStream & Readable>> = {
  gzip: createGunzip,
  'x-gzip': createGunzip,
  deflate: createInflate,
  br: createBrotliDecompress,
};

/** Builds the fetch; tests pass parts of their own, the app calls it without. */
export function createSafeFetch(overrides: Partial<SafeFetchParts> = {}): SafeFetch {
  const parts = { ...SAFE_FETCH_DEFAULTS, ...overrides };

  const guard = createAddressGuard(parts);

  function open(
    target: URL,
    options: SafeFetchOptions,
    signal: AbortSignal,
  ): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
      const req = send(target, {
        agent: false,
        signal,
        lookup: guard.lookup(options.allowPrivate),
        headers: {
          accept: options.accept,
          'accept-encoding': 'gzip, deflate, br',
          'user-agent': 'Mozilla/5.0 (compatible; Sevenbowls recipe import)',
        },
      });
      req.on('response', resolve);
      req.on('error', reject);
      req.end();
    });
  }

  async function read(
    response: IncomingMessage,
    options: SafeFetchOptions,
    signal: AbortSignal,
    host: string,
  ): Promise<Buffer> {
    const encoding = (response.headers['content-encoding'] ?? '').trim().toLowerCase();
    let source: Readable = response;
    if (encoding !== '' && encoding !== 'identity') {
      const decoder = DECODERS[encoding];
      if (!decoder) throw new SafeFetchError('type', host, 'encoding');
      const decoded = decoder();
      // pipe() does not pass errors on; without this a cut connection would
      // leave the reader waiting.
      response.on('error', (error) => decoded.destroy(error));
      source = response.pipe(decoded);
    }
    const abort = () => source.destroy(new Error('aborted'));
    signal.addEventListener('abort', abort, { once: true });
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      if (signal.aborted) throw new Error('aborted');
      for await (const chunk of source as AsyncIterable<Buffer>) {
        const room = options.maxBytes - size;
        if (chunk.length > room) {
          if (!options.truncate) throw new SafeFetchError('size', host);
          chunks.push(chunk.subarray(0, room));
          break;
        }
        chunks.push(chunk);
        size += chunk.length;
      }
    } finally {
      signal.removeEventListener('abort', abort);
    }
    return Buffer.concat(chunks);
  }

  return async (url, options) => {
    const signal = AbortSignal.timeout(parts.timeoutMs);
    let target = new URL(url);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const host = target.hostname;
      guard.check(target, options.allowPrivate);
      let response: IncomingMessage | undefined;
      try {
        response = await open(target, options, signal);
        // Whatever happens to the stream after this is handled by its reader.
        response.on('error', () => {});
        const status = response.statusCode ?? 0;
        const location = response.headers.location;
        if (REDIRECTS.has(status) && location !== undefined) {
          if (!URL.canParse(location, target)) throw new SafeFetchError('redirects', host);
          target = new URL(location, target);
          continue;
        }
        if (status !== 200) throw new SafeFetchError('status', host, String(status));
        const contentType = response.headers['content-type'] ?? '';
        if (options.acceptsType && !options.acceptsType(contentType)) {
          throw new SafeFetchError('type', host);
        }
        const body = await read(response, options, signal, host);
        return { url: target.href, contentType, body };
      } catch (error) {
        if (error instanceof SafeFetchError) throw error;
        if (signal.aborted) throw new SafeFetchError('timeout', host);
        if (error instanceof BlockedAddressError) throw new SafeFetchError('address', host);
        throw new SafeFetchError('network', host, (error as NodeJS.ErrnoException).code);
      } finally {
        response?.destroy();
      }
    }
    throw new SafeFetchError('redirects', target.hostname);
  };
}

/** The guarded fetch of the app. */
export const safeFetch = createSafeFetch();

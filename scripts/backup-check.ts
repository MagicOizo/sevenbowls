/**
 * The backup round trip, run against the built image (Notes/sevenbowls-plan.md,
 * Slice 32). It answers one question: does what backup.sh and backup-files.sh
 * write bring an instance back as it was — and does a backup of the previous
 * release come back on this one?
 *
 *   node scripts/backup-check.ts                       # builds the image first
 *   node scripts/backup-check.ts --image sevenbowls:x  # an image there is (CI)
 *   node scripts/backup-check.ts --previous 0.7.0      # instead of the CHANGELOG's
 *   node scripts/backup-check.ts --previous none       # without the previous release
 *   node scripts/backup-check.ts --keep                # leave the last instance running
 *   node scripts/backup-check.ts --port 3290           # the host port of the instances
 *
 * Every instance is the real docker-compose.yml with a small override (its own
 * image, no fixed container names), one after another under the project name
 * `sevenbowls-backupcheck`, removed with its volumes at the end:
 *
 *   1. previous release (pulled from ghcr.io): data through its own API, a
 *      backup, then the same instance upgraded in place to this image;
 *   2. a fresh instance of this image restores that backup — it must hold
 *      exactly what the upgrade in place holds, row for row and file for file;
 *   3. more data, a backup of this version, a fresh instance restores it —
 *      the same comparison again;
 *   4. the restored instance works: a session from before the backup goes on,
 *      a picture comes back byte for byte, the encrypted mail password is
 *      readable with the same CONFIG_ENCRYPTION_KEY;
 *   5. a truncated dump and a compressed archive are refused and change nothing.
 *
 * A snapshot is taken in maintenance mode, so nothing writes between a backup
 * and its snapshot. The data goes in through the API and the image's own
 * modules, so the same code fills the previous release and this one.
 */

import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, gzipSync } from 'node:zlib';

import { ROOT } from './repo-files.ts';

// ---------------------------------------------------------------- pure parts

/** A table: its row count and a hash over all its rows in a stable order. */
export interface TableState {
  rows: number;
  hash: string;
}

/** What an instance holds: every table and sequence, every stored file by its hash. */
export interface Snapshot {
  tables: Record<string, TableState>;
  sequences: Record<string, string>;
  files: Record<string, string>;
}

/**
 * Tables the seed fills on every version: a comparison where one of them is
 * empty proves nothing, so it fails.
 */
export const CORE_TABLES = [
  'families',
  'users',
  'invitations',
  'refresh_tokens',
  'system_settings',
  'categories',
  'ingredients',
  'tags',
  'meal_slots',
  'dishes',
  'dish_ingredients',
  'dish_tags',
  'dish_meal_slots',
  'files',
  'plan_entries',
  'shopping_lists',
  'shopping_items',
] as const;

/**
 * Columns left out of a table's hash, each because it must differ. A
 * migration's `executed_at` is when it ran: an update in place and a restore
 * run the new migrations at different moments.
 */
export const IGNORED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  schema_migrations: ['executed_at'],
};

/** The SQL for one table's row count and hash, its ignored columns left out. */
export function tableQuery(table: string): string {
  const ignored = IGNORED_COLUMNS[table] ?? [];
  const row =
    ignored.length === 0
      ? 'to_jsonb(t)::text'
      : `(to_jsonb(t) - ARRAY[${ignored.map((c) => `'${c}'`).join(', ')}]::text[])::text`;
  return `SELECT '${table}', count(*), md5(coalesce(string_agg(${row}, E'\\n' ORDER BY ${row}), '')) FROM "${table}" t;`;
}

const FINAL_VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

function parts(version: string): [number, number, number] | null {
  const match = FINAL_VERSION.exec(version);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function core(version: string): [number, number, number] {
  const base = version.split('-')[0] ?? version;
  const found = parts(base);
  if (!found) throw new Error(`Not a version: ${version}`);
  return found;
}

function below(a: [number, number, number], b: [number, number, number]): boolean {
  for (let i = 0; i < 3; i += 1) {
    if (a[i]! !== b[i]!) return a[i]! < b[i]!;
  }
  return false;
}

/**
 * The newest final release in CHANGELOG.md that comes before `current`: the
 * version whose backups the hosts out there have. Previews (`-slice.N`) are
 * no release; null when there is none yet.
 */
export function previousRelease(changelog: string, current: string): string | null {
  const limit = core(current);
  let best: [number, number, number] | null = null;
  for (const match of changelog.matchAll(/^## (\S+)/gm)) {
    const found = parts(match[1]!);
    if (found && below(found, limit) && (best === null || below(best, found))) best = found;
  }
  return best ? best.join('.') : null;
}

/** Every difference between two snapshots, plus each core table that is empty; empty when they agree. */
export function compareSnapshots(expected: Snapshot, actual: Snapshot): string[] {
  const problems: string[] = [];
  const names = (a: object, b: object) =>
    [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();

  for (const table of names(expected.tables, actual.tables)) {
    const want = expected.tables[table];
    const got = actual.tables[table];
    if (!want) problems.push(`table ${table}: only after the restore`);
    else if (!got) problems.push(`table ${table}: missing after the restore`);
    else if (want.rows !== got.rows)
      problems.push(`table ${table}: ${want.rows} rows, now ${got.rows}`);
    else if (want.hash !== got.hash)
      problems.push(`table ${table}: same ${want.rows} rows, other content`);
  }
  for (const table of CORE_TABLES) {
    if ((expected.tables[table]?.rows ?? 0) === 0)
      problems.push(`table ${table}: empty, nothing compared`);
  }
  for (const sequence of names(expected.sequences, actual.sequences)) {
    if (expected.sequences[sequence] !== actual.sequences[sequence]) {
      problems.push(
        `sequence ${sequence}: ${expected.sequences[sequence] ?? 'none'}, now ${actual.sequences[sequence] ?? 'none'}`,
      );
    }
  }
  for (const file of names(expected.files, actual.files)) {
    const want = expected.files[file];
    const got = actual.files[file];
    if (!want) problems.push(`file ${file}: only after the restore`);
    else if (!got) problems.push(`file ${file}: missing after the restore`);
    else if (want !== got) problems.push(`file ${file}: other content`);
  }
  if (Object.keys(expected.files).length === 0) problems.push('no stored files, nothing compared');
  return problems;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A small PNG in one colour with a diagonal, so two seeds give two different pictures. */
export function png(size: number, rgb: [number, number, number]): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolour
  const rows: Buffer[] = [];
  for (let y = 0; y < size; y += 1) {
    const row = Buffer.alloc(1 + size * 3);
    for (let x = 0; x < size; x += 1) {
      const on = x === y;
      row[1 + x * 3] = on ? 255 - rgb[0] : rgb[0];
      row[2 + x * 3] = on ? 255 - rgb[1] : rgb[1];
      row[3 + x * 3] = on ? 255 - rgb[2] : rgb[2];
    }
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A one-page PDF; the app only looks at its first and last bytes. */
export function pdf(text: string): Buffer {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n` +
      `3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n% ${text}\ntrailer<</Root 1 0 R>>\n%%EOF\n`,
    'latin1',
  );
}

// ---------------------------------------------------------------- docker

const PROJECT = 'sevenbowls-backupcheck';

interface Options {
  image: string | null;
  previous: string | null | undefined;
  keep: boolean;
  port: number;
}

interface Run {
  dir: string;
  port: number;
  key: string;
}

function log(message: string): void {
  console.log(`backup-check: ${message}`);
}

function run(
  command: string,
  args: string[],
  options: { input?: Buffer | string; allowFail?: boolean; quiet?: boolean } = {},
): { status: number; stdout: Buffer; stderr: string } {
  const result = spawnSync(command, args, {
    input: options.input,
    maxBuffer: 1024 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  if (result.error) throw result.error;
  const status = result.status ?? 1;
  const stderr = result.stderr.toString();
  if (status !== 0 && !options.allowFail) {
    throw new Error(`${command} ${args.join(' ')} failed (${status}):\n${stderr}`);
  }
  if (!options.quiet && status === 0 && stderr.trim() !== '' && process.env.BACKUP_CHECK_VERBOSE) {
    process.stderr.write(stderr);
  }
  return { status, stdout: result.stdout, stderr };
}

/** Writes the override and the env file of an instance on `image`. */
function configure(ctx: Run, image: string): void {
  writeFileSync(
    join(ctx.dir, 'override.yml'),
    [
      'services:',
      '  app:',
      `    image: ${JSON.stringify(image)}`,
      '    container_name: !reset null',
      '  db:',
      '    container_name: !reset null',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(ctx.dir, 'check.env'),
    [
      'DB_USER=sevenbowls',
      'DB_PASSWORD=backup-check',
      'DB_NAME=sevenbowls',
      `PORT=${ctx.port}`,
      `PUBLIC_URL=http://localhost:${ctx.port}`,
      `CONFIG_ENCRYPTION_KEY=${ctx.key}`,
      // Not the default subnet, so a real instance on this host stays untouched.
      'NETWORK_SUBNET=172.30.249.0/24',
      'NETWORK_GATEWAY=172.30.249.1',
      '',
    ].join('\n'),
  );
}

function compose(ctx: Run, args: string[], options: Parameters<typeof run>[2] = {}) {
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
      join(ctx.dir, 'override.yml'),
      ...args,
    ],
    options,
  );
}

function exec(
  ctx: Run,
  service: 'app' | 'db',
  command: string[],
  options: Parameters<typeof run>[2] = {},
) {
  return compose(ctx, ['exec', '-T', service, ...command], options);
}

async function waitForApp(ctx: Run): Promise<void> {
  const deadline = Date.now() + 180_000;
  for (;;) {
    try {
      const response = await fetch(`http://127.0.0.1:${ctx.port}/api/v1/version`);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    if (Date.now() > deadline) {
      const logs = compose(ctx, ['logs', '--tail', '50', 'app'], { allowFail: true });
      throw new Error(`The app did not come up:\n${logs.stdout.toString()}${logs.stderr}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

async function start(ctx: Run, image: string): Promise<void> {
  configure(ctx, image);
  compose(ctx, ['up', '-d', '--wait', '--wait-timeout', '180']);
  await waitForApp(ctx);
}

function down(ctx: Run): void {
  compose(ctx, ['down', '-v', '--remove-orphans'], { allowFail: true });
}

function maintenance(ctx: Run, mode: 'on' | 'off'): void {
  exec(ctx, 'app', ['/app/scripts/maintenance.sh', mode]);
}

function psql(ctx: Run, sql: string): string {
  return exec(
    ctx,
    'db',
    ['sh', '-c', 'psql -X -q -At -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'],
    { input: sql },
  ).stdout.toString();
}

/** What the instance holds now; take it in maintenance mode. */
function snapshot(ctx: Run): Snapshot {
  const tables: Record<string, TableState> = {};
  const names = psql(
    ctx,
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1;",
  )
    .split('\n')
    .filter(Boolean);
  const query = names.map(tableQuery).join('\n');
  for (const line of psql(ctx, query).split('\n').filter(Boolean)) {
    const [name, rows, hash] = line.split('|');
    tables[name!] = { rows: Number(rows), hash: hash! };
  }

  const sequences: Record<string, string> = {};
  const sequenceNames = psql(
    ctx,
    "SELECT sequence_name FROM information_schema.sequences WHERE sequence_schema = 'public' ORDER BY 1;",
  )
    .split('\n')
    .filter(Boolean);
  for (const name of sequenceNames) {
    sequences[name] = psql(ctx, `SELECT last_value || '/' || is_called FROM "${name}";`).trim();
  }

  const files: Record<string, string> = {};
  const listing = exec(ctx, 'app', [
    'sh',
    '-c',
    "cd /data/files && find . -type f ! -name '.tmp-*' -exec sha256sum {} +",
  ]).stdout.toString();
  for (const line of listing.split('\n').filter(Boolean)) {
    const [hash, path] = line.split(/\s+/);
    files[path!.replace(/^\.\//, '')] = hash!;
  }
  return { tables, sequences, files };
}

function expectSame(step: string, expected: Snapshot, actual: Snapshot): void {
  const problems = compareSnapshots(expected, actual);
  if (problems.length > 0) {
    throw new Error(`${step}: the restore differs:\n  ${problems.join('\n  ')}`);
  }
  const rows = Object.values(expected.tables).reduce((sum, t) => sum + t.rows, 0);
  log(
    `${step}: same — ${Object.keys(expected.tables).length} tables, ${rows} rows, ${Object.keys(expected.files).length} files`,
  );
}

interface Backup {
  sql: Buffer;
  tar: Buffer;
}

function backup(ctx: Run): Backup {
  const sql = exec(ctx, 'app', ['/app/scripts/backup.sh'], { quiet: true }).stdout;
  const tar = exec(ctx, 'app', ['/app/scripts/backup-files.sh'], { quiet: true }).stdout;
  return { sql, tar };
}

function restore(ctx: Run, data: Backup): void {
  exec(ctx, 'app', ['/app/scripts/restore.sh'], { input: data.sql });
  exec(ctx, 'app', ['/app/scripts/restore-files.sh'], { input: data.tar });
}

// ---------------------------------------------------------------- seeding

interface Member {
  token: string;
  refresh: string;
}

/** Runs ES module code in the app container, with `pg` and the DB login at hand; returns its stdout. */
function inApp(ctx: Run, code: string): string {
  const prelude = `
import { createRequire } from 'node:module';
const require = createRequire('/app/apps/api/package.json');
const pg = require('pg');
const pool = new pg.Pool({
  host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
});
const key = Buffer.from(process.env.CONFIG_ENCRYPTION_KEY, 'base64');
try {
${code}
} finally {
  await pool.end();
}
`;
  return exec(ctx, 'app', ['node', '--input-type=module'], { input: prelude }).stdout.toString();
}

/** A family with an admin and a member, through the image's own modules; returns the invitation tokens. */
function createFamily(ctx: Run, slug: string): string[] {
  const out = inApp(
    ctx,
    `
const { insertFamily, insertPendingUser } = await import('/app/apps/api/dist/families/repository.js');
const { issueInvitation } = await import('/app/apps/api/dist/families/invitations.js');
const family = await insertFamily(pool, { name: 'Familie ${slug}', slug: '${slug}', locale: 'de' });
const admin = await insertPendingUser(pool, {
  familyId: family.id, email: 'admin@${slug}.test', displayName: 'Ada', role: 'family_admin', locale: 'de',
});
const member = await insertPendingUser(pool, {
  familyId: family.id, email: 'kim@${slug}.test', displayName: 'Kim', role: 'member', locale: 'de',
});
const first = await issueInvitation(pool, { userId: admin, createdBy: null });
const second = await issueInvitation(pool, { userId: member, createdBy: admin });
console.log(JSON.stringify([first.token, second.token]));
`,
  );
  return JSON.parse(out.trim().split('\n').at(-1)!) as string[];
}

const MAIL_PASSWORD = 'backup-check-mail-password';

function writeMailPassword(ctx: Run): void {
  inApp(
    ctx,
    `
const { writeSettings } = await import('/app/apps/api/dist/settings/repository.js');
await writeSettings(pool, new Map([['mail.user', 'checker'], ['mail.password', '${MAIL_PASSWORD}']]), key, null);
`,
  );
}

function readMailPassword(ctx: Run): string {
  const out = inApp(
    ctx,
    `
const { readSettings } = await import('/app/apps/api/dist/settings/repository.js');
const { settings, secrets } = await readSettings(pool, key);
console.log(JSON.stringify({ value: settings['mail.password'], state: secrets['mail.password'] }));
`,
  );
  const { value, state } = JSON.parse(out.trim().split('\n').at(-1)!) as {
    value: unknown;
    state: unknown;
  };
  if (state !== 'set') throw new Error(`mail.password after the restore: ${String(state)}`);
  return String(value);
}

class Api {
  private readonly ctx: Run;
  private readonly token: string;

  constructor(ctx: Run, token: string) {
    this.ctx = ctx;
    this.token = token;
  }

  async call<T>(method: string, path: string, body?: unknown, raw?: Buffer): Promise<T> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.token}` };
    let payload: string | Uint8Array<ArrayBuffer> | undefined;
    if (raw) {
      payload = new Uint8Array(raw);
      headers['Content-Type'] = 'application/octet-stream';
    } else if (body !== undefined) {
      payload = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
    }
    const response = await fetch(`http://127.0.0.1:${this.ctx.port}/api/v1${path}`, {
      method,
      headers,
      body: payload,
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
    return (text === '' ? null : JSON.parse(text)) as T;
  }

  async bytes(url: string): Promise<Buffer> {
    const response = await fetch(new URL(url, `http://127.0.0.1:${this.ctx.port}/`));
    if (!response.ok) throw new Error(`GET ${url}: ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }
}

function refreshCookie(response: Response): string {
  for (const cookie of response.headers.getSetCookie()) {
    const match = /^sb_refresh=([^;]+)/.exec(cookie);
    if (match) return match[1]!;
  }
  throw new Error('No refresh cookie in the answer');
}

async function accept(ctx: Run, token: string): Promise<Member> {
  const response = await fetch(`http://127.0.0.1:${ctx.port}/api/v1/auth/invitation/accept`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  if (!response.ok)
    throw new Error(`Accepting the invitation: ${response.status} ${await response.text()}`);
  const body = (await response.json()) as { accessToken: string };
  return { token: body.accessToken, refresh: refreshCookie(response) };
}

async function refresh(ctx: Run, cookie: string): Promise<Member> {
  const response = await fetch(`http://127.0.0.1:${ctx.port}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: `sb_refresh=${cookie}` },
  });
  if (!response.ok)
    throw new Error(`Refresh after the restore: ${response.status} ${await response.text()}`);
  const body = (await response.json()) as { accessToken: string };
  return { token: body.accessToken, refresh: refreshCookie(response) };
}

interface Seeded {
  admin: Member;
  /** sha256 of a dish picture as the API served it, by dish ID. */
  picture: { dishId: string; hash: string };
}

function day(offset: number): string {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');

/** A family with dishes, pictures, a recipe PDF, the trash, a plan and a shopping list. */
async function seed(
  ctx: Run,
  slug: string,
  colour: [number, number, number],
  current: boolean,
): Promise<Seeded> {
  const [adminToken, memberToken] = createFamily(ctx, slug);
  const admin = await accept(ctx, adminToken!);
  await accept(ctx, memberToken!);
  const api = new Api(ctx, admin.token);

  const { categories } = await api.call<{ categories: { id: string; key: string | null }[] }>(
    'GET',
    '/categories',
  );
  const categoryId = (categories.find((c) => c.key === 'produce') ?? categories[0]!).id;
  const carrot = await api.call<{ id: string }>('POST', '/ingredients', {
    name: `Möhre ${slug}`,
    categoryId,
    defaultUnit: null,
  });
  const leek = await api.call<{ id: string }>('POST', '/ingredients', {
    name: `Lauch ${slug}`,
    categoryId,
    defaultUnit: null,
  });
  const { mealSlots } = await api.call<{ mealSlots: { id: string }[] }>('GET', '/meal-slots');
  const slot = mealSlots[1] ?? mealSlots[0]!;

  const line = (id: string) => ({ ingredientId: id, amount: 2, unit: null, note: null });
  const soup = await api.call<{ id: string }>('POST', '/dishes', {
    name: 'Möhrensuppe',
    servings: 4,
    tags: ['schnell', 'suppe'],
    mealSlotIds: [slot.id],
    lines: [line(carrot.id), line(leek.id)],
  });
  const pie = await api.call<{ id: string }>('POST', '/dishes', {
    name: 'Lauchkuchen',
    servings: 2,
    tags: ['ofen'],
    lines: [line(leek.id)],
  });
  const gone = await api.call<{ id: string }>('POST', '/dishes', { name: 'Alter Eintopf' });

  await api.call('PUT', `/dishes/${soup.id}/image`, undefined, png(48, colour));
  await api.call(
    'PUT',
    `/dishes/${pie.id}/image`,
    undefined,
    png(40, [colour[2], colour[0], colour[1]]),
  );
  await api.call('PUT', `/dishes/${pie.id}/recipe-file`, undefined, pdf(`Lauchkuchen ${slug}`));
  await api.call(
    'PUT',
    `/dishes/${gone.id}/image`,
    undefined,
    png(32, [colour[1], colour[2], colour[0]]),
  );
  await api.call('DELETE', `/dishes/${gone.id}`);

  await api.call('POST', '/plan', { date: day(1), mealSlotId: slot.id, dishId: soup.id });
  await api.call('POST', '/plan', { date: day(2), mealSlotId: slot.id, dishId: pie.id });
  await api.call('POST', '/plan', { date: day(3), mealSlotId: slot.id, text: 'Reste' });

  const list = await api.call<{ id: string }>('POST', '/shopping/lists', { name: 'Wocheneinkauf' });
  const added = await api.call<{ item: { id: string } }>(
    'POST',
    `/shopping/lists/${list.id}/items`,
    {
      ingredientId: carrot.id,
      amount: 6,
      unit: null,
    },
  );
  await api.call('POST', `/shopping/lists/${list.id}/items`, {
    text: 'Brot',
    amount: null,
    unit: null,
  });
  await api.call('PUT', `/shopping/items/${added.item.id}/checked`, { checked: true });

  if (current) {
    // Only this version has it (0.8.0-slice.1).
    await api.call('PATCH', '/family/settings', { trashRetentionDays: 90 });
  }

  const dish = await api.call<{ image: { full: string } | null }>('GET', `/dishes/${soup.id}`);
  if (!dish.image) throw new Error('The seeded dish has no picture');
  return { admin, picture: { dishId: soup.id, hash: sha256(await api.bytes(dish.image.full)) } };
}

// ---------------------------------------------------------------- the run

function parseArgs(argv: string[]): Options {
  const options: Options = { image: null, previous: undefined, keep: false, port: 3290 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      const next = argv[i + 1];
      if (next === undefined) throw new Error(`${arg} needs a value`);
      i += 1;
      return next;
    };
    if (arg === '--image') options.image = value();
    else if (arg === '--previous') {
      const v = value();
      options.previous = v === 'none' ? null : v;
    } else if (arg === '--keep') options.keep = true;
    else if (arg === '--port') options.port = Number(value());
    else
      throw new Error(
        `Unknown argument ${arg} (see the comment at the top of scripts/backup-check.ts)`,
      );
  }
  return options;
}

async function check(options: Options): Promise<void> {
  const version = (
    JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }
  ).version;
  const previous =
    options.previous === undefined
      ? previousRelease(readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8'), version)
      : options.previous;

  let image = options.image;
  if (image === null) {
    image = 'sevenbowls:backup-check';
    log(`building ${image}`);
    run('docker', ['build', '-f', join(ROOT, 'apps/api/Dockerfile'), '-t', image, ROOT]);
  }

  const ctx: Run = {
    dir: mkdtempSync(join(tmpdir(), 'sevenbowls-backup-check-')),
    port: options.port,
    // One key for every instance: it belongs to the backup (README).
    key: randomBytes(32).toString('base64'),
  };
  configure(ctx, image);
  down(ctx); // leftovers of an earlier run
  let failed = false;
  try {
    if (previous !== null) {
      const old = `ghcr.io/magicoizo/sevenbowls:${previous}`;
      log(`1. ${old}: data, backup, upgrade in place to ${version}`);
      if (run('docker', ['pull', '-q', old], { allowFail: true }).status !== 0) {
        throw new Error(`Cannot pull ${old} — pass --previous <version> or --previous none`);
      }
      await start(ctx, old);
      await seed(ctx, 'vorher', [200, 80, 40], false);
      writeMailPassword(ctx);
      maintenance(ctx, 'on');
      const oldBackup = backup(ctx);
      await start(ctx, image); // the same volumes, the new image: migrates on start
      maintenance(ctx, 'on');
      const upgraded = snapshot(ctx);
      down(ctx);

      log(`2. fresh ${version} restores the backup of ${previous}`);
      await start(ctx, image);
      restore(ctx, oldBackup);
      maintenance(ctx, 'on');
      expectSame(`backup of ${previous} on ${version}`, upgraded, snapshot(ctx));
      maintenance(ctx, 'off');
    } else {
      log('1./2. skipped: no previous release');
      await start(ctx, image);
      writeMailPassword(ctx);
    }

    log(`3. ${version}: more data, backup, restore on a fresh instance`);
    const seeded = await seed(ctx, 'jetzt', [40, 140, 90], true);
    maintenance(ctx, 'on');
    const current = backup(ctx);
    const before = snapshot(ctx);
    down(ctx);
    await start(ctx, image);
    restore(ctx, current);
    maintenance(ctx, 'on');
    expectSame(`backup of ${version} on ${version}`, before, snapshot(ctx));

    log('4. the restored instance works');
    maintenance(ctx, 'off');
    const session = await refresh(ctx, seeded.admin.refresh);
    const api = new Api(ctx, session.token);
    const { dishes } = await api.call<{ dishes: { id: string }[] }>('GET', '/dishes');
    if (!dishes.some((d) => d.id === seeded.picture.dishId))
      throw new Error('The seeded dish is gone');
    const dish = await api.call<{ image: { full: string } | null }>(
      'GET',
      `/dishes/${seeded.picture.dishId}`,
    );
    const hash = sha256(await api.bytes(dish.image!.full));
    if (hash !== seeded.picture.hash) throw new Error('The picture comes back with other bytes');
    if (readMailPassword(ctx) !== MAIL_PASSWORD) throw new Error('mail.password reads back wrong');
    log('4. session, picture and encrypted setting: fine');

    log('5. broken backups are refused');
    maintenance(ctx, 'on');
    const restored = snapshot(ctx);
    maintenance(ctx, 'off');
    const cut = current.sql.subarray(0, Math.floor(current.sql.length / 2));
    if (
      exec(ctx, 'app', ['/app/scripts/restore.sh'], { input: cut, allowFail: true }).status === 0
    ) {
      throw new Error('restore.sh took a truncated dump');
    }
    if (
      exec(ctx, 'app', ['/app/scripts/restore-files.sh'], {
        input: gzipSync(current.tar),
        allowFail: true,
      }).status === 0
    ) {
      throw new Error('restore-files.sh took a compressed archive');
    }
    maintenance(ctx, 'on');
    expectSame('after the refused restores', restored, snapshot(ctx));
    maintenance(ctx, 'off');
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
      `backup-check: FAILED — ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  });
}

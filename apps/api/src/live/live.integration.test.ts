import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test, type TestContext } from 'node:test';

import {
  type CategoryList,
  type Ingredient,
  ROLES,
  type ShoppingItemAdded,
  type ShoppingList,
} from '@sevenbowls/shared';

import { createApp } from '../app.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { createSigningKeys } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import { insertUsers, TEST_ORIGIN, testConfig, USERS } from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';
import { createLiveHub, type LiveHub, MAX_STREAMS_PER_SESSION } from './hub.js';

const keys = createSigningKeys();
const STRANGER = { id: 'uBBBBBBBBBBB', familyId: FAMILY_B.id, role: ROLES.FAMILY_ADMIN } as const;
const HEARTBEAT_MS = 40;

/** Fails instead of hanging when nothing comes. */
async function within<T>(what: string, promise: Promise<T>, ms = 3000): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`Too late: ${what}`)), ms);
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The live channel (Notes/sevenbowls-plan.md §2.8, Slice 20), over a real connection. */
describe('live channel', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let live: LiveHub;
  let server: Server;
  let base: string;

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    await insertUsers(owner, [...Object.values(USERS), STRANGER]);
  });

  beforeEach(async (t) => {
    if (!pool || !owner) return;
    await owner.query(`UPDATE users SET status = 'active'`);
    await owner.query(`UPDATE families SET status = 'active'`);
    live = createLiveHub();
    server = createServer(
      createApp({
        api: {
          pool,
          keys,
          live,
          liveHeartbeatMs: HEARTBEAT_MS,
          config: testConfig({ RATE_LIMIT_GLOBAL_MAX: '10000' }),
        },
      }),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/api/v1`;
    (t as TestContext).after(() => {
      live.close();
      server.closeAllConnections();
      server.close();
    });
  });

  after(async () => {
    await pool?.end();
    await owner?.end();
  });

  async function as(userId: string) {
    const user = await findUserById(pool!, userId);
    const session = await issueSession(pool!, keys, 'family', user!, TEST_ORIGIN);
    const headers = { Authorization: `Bearer ${session.accessToken}` };
    const send = async <T>(method: string, path: string, body?: object, status = 200) => {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: { ...headers, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const text = await response.text();
      assert.equal(response.status, status, `${method} ${path}: ${text}`);
      return (text === '' ? undefined : JSON.parse(text)) as T;
    };
    return { sessionId: session.sessionId, headers, send };
  }
  type Client = Awaited<ReturnType<typeof as>>;

  async function listen({ headers }: Client) {
    const controller = new AbortController();
    const response = await fetch(`${base}/events`, { headers, signal: controller.signal });
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    const more = async (): Promise<boolean> => {
      const { done, value } = await reader.read();
      text += decoder.decode(value);
      return !done;
    };
    const topics = () => [...text.matchAll(/data: \{"topic":"(\w+)"\}\n\n/g)].map((m) => m[1]);
    if (response.ok) await within('the greeting', more());
    return {
      response,
      topics,
      close: () => controller.abort(),
      text: () => text,
      /** The topics once there are `count` of them. */
      async until(count: number) {
        const read = async () => {
          while (topics().length < count) assert.ok(await more(), `ended after: ${text}`);
          return topics();
        };
        return within(`${String(count)} events, got ${text}`, read());
      },
      ended: () =>
        within(
          'the end',
          (async () => {
            while (await more());
          })(),
        ),
    };
  }

  test('needs a session, and is sent in a way no proxy holds back', async (t) => {
    if (!pool) return t.skip('no test database');
    assert.equal((await fetch(`${base}/events`)).status, 401);
    const { response, text } = await listen(await as(USERS.child.id));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store, no-transform');
    assert.equal(response.headers.get('x-accel-buffering'), 'no');
    assert.equal(text(), ': open\n\n');
  });

  test('every change is told once it can be read; a refused one and a read are not', async (t) => {
    if (!pool) return t.skip('no test database');
    const admin = await as(USERS.familyAdmin.id);
    const child = await as(USERS.child.id);
    const stream = await listen(child);
    const told: string[] = [];
    const tells = async <T>(topic: string, work: Promise<T>): Promise<T> => {
      const result = await work;
      told.push(topic);
      assert.deepEqual(await stream.until(told.length), told);
      return result;
    };
    const { send } = admin;

    const list = await tells(
      'shopping',
      send<ShoppingList>('POST', '/shopping/lists', { name: 'A' }, 201),
    );
    const at = `/shopping/lists/${list.id}`;
    await tells('shopping', send('PATCH', at, { name: 'B' }));
    const { categories } = await send<CategoryList>('GET', '/categories');
    const milk = await tells(
      'catalog',
      send<Ingredient>(
        'POST',
        '/ingredients',
        { name: 'Milch', categoryId: categories[0]!.id, defaultUnit: null },
        201,
      ),
    );
    const { item } = await tells(
      'shopping',
      send<ShoppingItemAdded>(
        'POST',
        `${at}/items`,
        { ingredientId: milk.id, amount: 1, unit: 'l' },
        201,
      ),
    );
    assert.ok(item);
    await tells('shopping', send('PUT', `/shopping/items/${item.id}/checked`, { checked: true }));
    await tells(
      'shopping',
      send('PATCH', `/shopping/items/${item.id}`, { quantity: { amount: 2, unit: 'l' } }),
    );
    await tells('shopping', send('POST', `${at}/finish`));
    await tells(
      'shopping',
      send(
        'POST',
        '/shopping/batch',
        {
          list: { id: list.id },
          entries: [],
          items: [{ ingredientId: milk.id, amount: 1, unit: 'l', dishIds: [] }],
        },
        201,
      ),
    );
    await tells('catalog', send('PATCH', `/ingredients/${milk.id}`, { name: 'Hafermilch' }));
    await tells('catalog', send('DELETE', `/ingredients/${milk.id}`, undefined, 204));
    await tells('shopping', send('DELETE', `/trash/ingredients/${milk.id}`, undefined, 204));
    await tells('catalog', send('PUT', '/categories/order', { ids: categories.map((c) => c.id) }));

    // Refused, rolled back or only read: nothing to tell.
    await send('GET', at);
    await send('POST', `${at}/items`, { text: '', amount: null, unit: null }, 400);
    await send('DELETE', '/shopping/items/pAAAAAAAAAAA', undefined, 404);
    await child.send('DELETE', at, undefined, 403);
    await tells('shopping', send('DELETE', at, undefined, 204));
  });

  test('another family hears nothing', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const stranger = await as(STRANGER.id);
    const stream = await listen(stranger);
    await member.send('POST', '/shopping/lists', { name: 'A' }, 201);
    await stranger.send('POST', '/categories', { name: 'X', color: 'green', icon: 'carrot' }, 201);
    assert.deepEqual(await stream.until(1), ['catalog']);
  });

  test('a stream lives on heartbeats, and ends with its session', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const ends: [string, (client: Client) => Promise<unknown>][] = [
      [
        'signed out',
        ({ sessionId }) =>
          owner!.query('UPDATE refresh_tokens SET revoked_at = now() WHERE session_id = $1', [
            sessionId,
          ]),
      ],
      [
        'member disabled',
        () => owner!.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [USERS.member.id]),
      ],
      [
        'family locked',
        () => owner!.query(`UPDATE families SET status = 'locked' WHERE id = $1`, [FAMILY_A.id]),
      ],
    ];
    for (const [why, end] of ends) {
      await owner.query(`UPDATE users SET status = 'active'`);
      const member = await as(USERS.member.id);
      const stream = await listen(member);
      await new Promise((resolve) => setTimeout(resolve, 3 * HEARTBEAT_MS));
      await end(member);
      await stream.ended();
      assert.match(stream.text(), /: alive\n\n/, why);
    }
  });

  test('a session has only so many streams; a closed one makes room', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const streams = [];
    for (let n = 0; n < MAX_STREAMS_PER_SESSION; n += 1) streams.push(await listen(member));
    assert.equal((await listen(member)).response.status, 429);
    assert.equal((await listen(await as(USERS.member.id))).response.status, 200);
    streams[0]!.close();
    const again = async () => {
      while ((await listen(member)).response.status !== 200) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    await within('room for another', again());
  });

  test('closing the hub ends every stream, so the server can stop', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const streams = [await listen(member), await listen(await as(USERS.child.id))];
    const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
    live.close();
    await Promise.all(streams.map((stream) => stream.ended()));
    await within('the server to stop', stopped);
  });
});

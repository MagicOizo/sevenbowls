import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { after, before, describe, test } from 'node:test';

import { checkWritableDirectory, createDirectoryStore, TEMP_PREFIX } from './store.js';

const FAMILY = 'fAAAAAAAAAAA';

describe('the directory store (Slice 13)', () => {
  let root: string;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'sb-store-'));
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('an object is written, read and removed under its family', async () => {
    const store = createDirectoryStore(root);
    await store.put(FAMILY, 'bAAAAAAAAAAA-card', Buffer.from('picture'));
    assert.deepEqual(await readdir(join(root, FAMILY)), ['bAAAAAAAAAAA-card']);
    const object = await store.get(FAMILY, 'bAAAAAAAAAAA-card');
    assert.equal(object?.bytes, 7);
    assert.equal(await text(object!.stream), 'picture');
    assert.deepEqual(await store.families(), [FAMILY]);
    assert.deepEqual(
      (await store.list(FAMILY)).map((entry) => entry.name),
      ['bAAAAAAAAAAA-card'],
    );
    await store.remove(FAMILY, 'bAAAAAAAAAAA-card');
    await store.remove(FAMILY, 'bAAAAAAAAAAA-card');
    assert.equal(await store.get(FAMILY, 'bAAAAAAAAAAA-card'), null);
    await store.removeFamily(FAMILY);
    assert.deepEqual(await store.families(), []);
  });

  test('no name can leave the family directory', async () => {
    const store = createDirectoryStore(root);
    for (const name of ['../x', '..', 'a/b', '.hidden', '', 'a.b']) {
      await assert.rejects(store.put(FAMILY, name, Buffer.from('x')), /Not an object name/);
      await assert.rejects(store.get(FAMILY, name), /Not an object name/);
    }
    for (const family of ['..', 'fAAAAAAAAAA/', 'f0AAAAAAAAAA', '']) {
      await assert.rejects(store.put(family, 'b-card', Buffer.from('x')), /Not a family ID/);
    }
  });

  test('a temporary file left behind is listed for the sweep, a stranger is not', async () => {
    const store = createDirectoryStore(root);
    await store.put(FAMILY, 'bAAAAAAAAAAB-full', Buffer.from('x'));
    await writeFile(join(root, FAMILY, `${TEMP_PREFIX}abc`), 'half');
    await writeFile(join(root, FAMILY, 'notes.txt'), 'someone else');
    const old = new Date(Date.now() - 1000);
    await utimes(join(root, FAMILY, `${TEMP_PREFIX}abc`), old, old);
    assert.deepEqual((await store.list(FAMILY)).map((entry) => entry.name).sort(), [
      `${TEMP_PREFIX}abc`,
      'bAAAAAAAAAAB-full',
    ]);
    await store.removeFamily(FAMILY);
  });

  test('the start stops on a directory it cannot write', async () => {
    await checkWritableDirectory(join(root, 'new', 'dir'));
    await writeFile(join(root, 'plain-file'), 'x');
    await assert.rejects(checkWritableDirectory(join(root, 'plain-file', 'sub')), /FILES_DIR/);
  });
});

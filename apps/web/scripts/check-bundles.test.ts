// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { ADMIN_BUNDLE_MARKER as SOURCE_MARKER } from '../src/admin/bundle-marker.ts';
import { ADMIN_BUNDLE_MARKER, checkBundles } from './check-bundles.ts';

describe('checkBundles', () => {
  let dist: string;

  /** A dist directory with both builds, clean unless a test spoils it. */
  beforeEach(() => {
    dist = mkdtempSync(join(tmpdir(), 'sevenbowls-dist-'));
    mkdirSync(join(dist, 'assets'));
    mkdirSync(join(dist, 'admin', 'assets'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), '<script src="/assets/index.js"></script>');
    writeFileSync(join(dist, 'assets', 'index.js'), 'console.log("family")');
    writeFileSync(join(dist, 'admin', 'index.html'), '<script src="/admin/assets/a.js"></script>');
    writeFileSync(
      join(dist, 'admin', 'assets', 'a.js'),
      `el.dataset.bundle="${ADMIN_BUNDLE_MARKER}"`,
    );
  });

  afterEach(() => {
    rmSync(dist, { recursive: true, force: true });
  });

  test('uses the marker the admin entry writes', () => {
    expect(ADMIN_BUNDLE_MARKER).toBe(SOURCE_MARKER);
  });

  test('passes two clean builds', () => {
    expect(checkBundles(dist)).toEqual([]);
  });

  test('finds the admin marker in a family file', () => {
    writeFileSync(join(dist, 'assets', 'chunk.js'), `x="${ADMIN_BUNDLE_MARKER}"`);
    expect(checkBundles(dist)).toEqual([
      expect.stringContaining(`chunk.js contains "${ADMIN_BUNDLE_MARKER}"`),
    ]);
  });

  test('finds the admin path in the service worker', () => {
    writeFileSync(join(dist, 'sw.js'), 'denylist:[/^\\/admin/]');
    expect(checkBundles(dist)).toEqual([expect.stringContaining('sw.js contains "/admin"')]);
  });

  test('fails when the admin build has no marker', () => {
    writeFileSync(join(dist, 'admin', 'assets', 'a.js'), 'nothing');
    expect(checkBundles(dist)).toEqual([expect.stringContaining('could not see a leak')]);
  });

  test('fails when a build is missing', () => {
    rmSync(join(dist, 'admin'), { recursive: true });
    expect(checkBundles(dist)).toEqual(['the admin build is missing']);
  });
});

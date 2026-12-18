import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ERROR_CODES, FILE_LIMITS } from '@sevenbowls/shared';
import sharp, { type Metadata } from 'sharp';

import { ApiError } from '../lib/api-error.js';
import { PDF, photo } from '../test/files.js';
import { processUpload, sniff } from './process.js';

async function refused(promise: Promise<unknown>, code: string, status: number): Promise<void> {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.code, code);
    assert.equal(error.httpStatus, status);
    return true;
  });
}

describe('processUpload (Slice 13, invariant I-4)', () => {
  test('the first bytes decide the type', async () => {
    assert.equal(sniff(await photo(10, 10)), 'jpeg');
    assert.equal(
      sniff(
        await sharp(await photo(10, 10))
          .png()
          .toBuffer(),
      ),
      'png',
    );
    assert.equal(
      sniff(
        await sharp(await photo(10, 10))
          .webp()
          .toBuffer(),
      ),
      'webp',
    );
    assert.equal(
      sniff(
        await sharp(await photo(10, 10))
          .gif()
          .toBuffer(),
      ),
      'gif',
    );
    assert.equal(sniff(PDF), 'pdf');
    assert.equal(sniff(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
    assert.equal(sniff(Buffer.from('<!doctype html><script>alert(1)</script>')), null);
    assert.equal(sniff(Buffer.alloc(0)), null);
  });

  test('a picture is written anew as WebP in two sizes, without its metadata', async () => {
    const original = await photo();
    assert.ok(original.includes(Buffer.from('Secret Model')), 'the upload carries EXIF');
    const file = await processUpload(original, 'dishImage');
    assert.equal(file.kind, 'image');
    if (file.kind !== 'image') return;
    assert.deepEqual([file.width, file.height], [1600, 1067]);
    for (const [variant, longEdge] of [
      ['card', 640],
      ['full', 1600],
    ] as const) {
      const meta: Metadata = await sharp(file.variants[variant]).metadata();
      assert.equal(meta.format, 'webp');
      assert.equal(Math.max(meta.width, meta.height), longEdge);
      assert.equal(meta.exif, undefined, `${variant} keeps no EXIF`);
      assert.ok(!file.variants[variant].includes(Buffer.from('Secret Model')));
    }
  });

  test('a picture is turned upright by its orientation, and a small one is not enlarged', async () => {
    // Orientation 6: the camera was turned; stored 300×200, shown 200×300.
    const file = await processUpload(await photo(300, 200, 6), 'recipe');
    assert.equal(file.kind, 'image');
    if (file.kind !== 'image') return;
    assert.deepEqual([file.width, file.height], [200, 300]);
  });

  test('a recipe photo keeps more pixels than a dish picture', async () => {
    const file = await processUpload(await photo(4000, 3000), 'recipe');
    assert.equal(file.kind === 'image' && file.width, 2400);
  });

  test('a PDF is taken for a recipe as it is, never as a picture', async () => {
    const file = await processUpload(PDF, 'recipe');
    assert.equal(file.kind, 'pdf');
    assert.ok(file.kind === 'pdf' && file.variants.pdf.equals(PDF));
    await refused(processUpload(PDF, 'dishImage'), ERROR_CODES.FILE_TYPE_UNSUPPORTED, 415);
  });

  test('a cut-off PDF, a page, a vector drawing and a broken picture are refused', async () => {
    const cases = [
      PDF.subarray(0, 40),
      Buffer.from('<!doctype html><script>alert(1)</script>'),
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]),
    ];
    for (const data of cases) {
      await refused(processUpload(data, 'recipe'), ERROR_CODES.FILE_TYPE_UNSUPPORTED, 415);
    }
  });

  test('a picture or PDF above its limit is refused with the limit', async () => {
    const bigPdf = Buffer.concat([PDF, Buffer.alloc(FILE_LIMITS.pdfMaxBytes)]);
    await refused(processUpload(bigPdf, 'recipe'), ERROR_CODES.FILE_TOO_LARGE, 413);
    const bigJpeg = Buffer.concat([await photo(10, 10), Buffer.alloc(FILE_LIMITS.imageMaxBytes)]);
    await refused(processUpload(bigJpeg, 'dishImage'), ERROR_CODES.FILE_TOO_LARGE, 413);
  });

  test('a picture of too many pixels is refused before it is decoded', async () => {
    // 8000 × 6000 = 48 MP, above the 40 MP limit; PNG of one colour stays small.
    const huge = await sharp({
      create: { width: 8000, height: 6000, channels: 3, background: '#fff' },
    })
      .png()
      .toBuffer();
    await refused(processUpload(huge, 'dishImage'), ERROR_CODES.FILE_TYPE_UNSUPPORTED, 415);
  });
});

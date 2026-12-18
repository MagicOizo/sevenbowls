import { ERROR_CODES, FILE_LIMITS, type FileKind, type ImageVariant } from '@sevenbowls/shared';
import sharp from 'sharp';

import { ApiError } from '../lib/api-error.js';

/**
 * What becomes of an upload before it is stored (Notes/sevenbowls-plan.md §2.6,
 * invariant I-4). The type is read from the first bytes, never from a name or
 * a header the client chose:
 *  - a picture (JPEG, PNG, WebP, AVIF, GIF) is decoded and written anew as
 *    WebP, turned upright by its EXIF orientation, without any metadata —
 *    no camera, no place, no time — in two sizes;
 *  - a PDF is kept as it came, after a look at its first and last bytes;
 *    it is served with a policy that lets it run nothing (files/routes.ts).
 * Anything else — SVG, HTML, a renamed program — never reaches the decoder.
 */

// One picture at a time and no cache: the app container has 512 MB, and a
// family uploads seldom. Speed does not matter here, memory does.
sharp.cache(false);
sharp.concurrency(1);

/** Larger pictures are refused before decoding: 40 megapixels is a big phone camera. */
const MAX_INPUT_PIXELS = 40_000_000;

/** Long edge of each stored size, per purpose. */
const SIZES: Readonly<Record<UploadPurpose, Readonly<Record<ImageVariant, number>>>> = {
  // A dish's picture: a card, and the top of its page.
  dishImage: { card: 640, full: 1600 },
  // A photo of a recipe page: the text must stay readable.
  recipe: { card: 640, full: 2400 },
};

const WEBP_QUALITY = 80;

/** What an upload is for: a slot takes a picture only, or a picture or a PDF. */
export type UploadPurpose = 'dishImage' | 'recipe';

export type ProcessedFile =
  | {
      kind: Extract<FileKind, 'image'>;
      width: number;
      height: number;
      variants: Record<ImageVariant, Buffer>;
    }
  | { kind: Extract<FileKind, 'pdf'>; variants: { pdf: Buffer } };

/** The variant names a stored file of each kind has. */
export const VARIANTS_OF: Readonly<Record<FileKind, readonly string[]>> = {
  image: ['card', 'full'],
  pdf: ['pdf'],
};

/** The bytes of all variants together, for the `files` row. */
export function storedBytes(file: ProcessedFile): number {
  return Object.values(file.variants).reduce((sum, data) => sum + data.length, 0);
}

type ImageFormat = 'jpeg' | 'png' | 'webp' | 'gif' | 'avif';

const startsWith = (data: Buffer, bytes: readonly number[], offset = 0): boolean =>
  bytes.every((byte, index) => data[offset + index] === byte);

const ascii = (data: Buffer, start: number, end: number): string =>
  data.subarray(start, end).toString('latin1');

/** The format the first bytes announce; null for anything this app does not take. */
export function sniff(data: Buffer): ImageFormat | 'pdf' | null {
  if (startsWith(data, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (ascii(data, 0, 6) === 'GIF87a' || ascii(data, 0, 6) === 'GIF89a') return 'gif';
  if (ascii(data, 0, 4) === 'RIFF' && ascii(data, 8, 12) === 'WEBP') return 'webp';
  if (ascii(data, 4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(data, 8, 12))) return 'avif';
  if (ascii(data, 0, 5) === '%PDF-') return 'pdf';
  return null;
}

/** sharp's name for a format, as `metadata().format` reports it. */
const SHARP_FORMAT: Readonly<Record<ImageFormat, string>> = {
  jpeg: 'jpeg',
  png: 'png',
  gif: 'gif',
  webp: 'webp',
  avif: 'heif',
};

export const unsupported = (): ApiError =>
  new ApiError(415, ERROR_CODES.FILE_TYPE_UNSUPPORTED, 'This kind of file is not taken here');

export const tooLarge = (maxBytes: number): ApiError =>
  new ApiError(413, ERROR_CODES.FILE_TOO_LARGE, 'The file is too large', { maxBytes });

/** A PDF ends in `%%EOF`, give or take a line end; a cut-off upload does not. */
function isCompletePdf(data: Buffer): boolean {
  return ascii(data, Math.max(0, data.length - 1024), data.length).includes('%%EOF');
}

async function processImage(
  data: Buffer,
  format: ImageFormat,
  purpose: UploadPurpose,
): Promise<ProcessedFile> {
  const options = { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' as const };
  let width: number;
  let height: number;
  const variants = {} as Record<ImageVariant, Buffer>;
  try {
    const meta = await sharp(data, options).metadata();
    if (meta.format !== SHARP_FORMAT[format]) throw unsupported();
    if (format === 'avif' && meta.compression !== 'av1') throw unsupported();
    for (const variant of ['full', 'card'] as const) {
      const size = SIZES[purpose][variant];
      const { data: out, info } = await sharp(data, options)
        .autoOrient()
        .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: WEBP_QUALITY })
        .toBuffer({ resolveWithObject: true });
      variants[variant] = out;
      if (variant === 'full') {
        width = info.width;
        height = info.height;
      }
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    // Broken, truncated, too many pixels: the decoder's message stays here.
    throw unsupported();
  }
  return { kind: 'image', width: width!, height: height!, variants };
}

/**
 * Checks and converts an upload. Throws 415 `file_type_unsupported` for
 * anything the slot does not take or that cannot be decoded, 413
 * `file_too_large` above the limit of its kind.
 */
export async function processUpload(data: Buffer, purpose: UploadPurpose): Promise<ProcessedFile> {
  const format = sniff(data);
  if (format === null) throw unsupported();
  if (format === 'pdf') {
    if (purpose !== 'recipe') throw unsupported();
    if (data.length > FILE_LIMITS.pdfMaxBytes) throw tooLarge(FILE_LIMITS.pdfMaxBytes);
    if (!isCompletePdf(data)) throw unsupported();
    return { kind: 'pdf', variants: { pdf: data } };
  }
  if (data.length > FILE_LIMITS.imageMaxBytes) throw tooLarge(FILE_LIMITS.imageMaxBytes);
  return processImage(data, format, purpose);
}

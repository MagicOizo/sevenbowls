/**
 * Files of a family (Notes/sevenbowls-plan.md §2.6, Slice 13): a dish's
 * picture and its recipe file. Both sides name the same limits here: the API
 * to refuse, the web app to say so before the upload starts.
 *
 * What is stored is never what was sent: a picture is decoded and written
 * anew (WebP, without its metadata), a PDF is kept as it came but served with
 * a policy of its own. The type is read from the content, never from a name.
 */

/** What a stored file is. */
export const FILE_KINDS = ['image', 'pdf'] as const;

export type FileKind = (typeof FILE_KINDS)[number];

export function isFileKind(value: unknown): value is FileKind {
  return typeof value === 'string' && (FILE_KINDS as readonly string[]).includes(value);
}

const MB = 1024 * 1024;

/** Upload limits, per kind, in bytes of what is sent. */
export const FILE_LIMITS = {
  /** A photo straight from a phone camera fits. */
  imageMaxBytes: 15 * MB,
  /** A scanned recipe of a few pages fits. */
  pdfMaxBytes: 20 * MB,
} as const;

/**
 * What a file input offers. A browser may send another type (an iPhone's
 * HEIC is usually converted on the way); the API decides by the content.
 */
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/avif,image/gif';
export const RECIPE_FILE_ACCEPT = `${IMAGE_ACCEPT},application/pdf`;

/** The two sizes a picture is stored in: for a card, and for a page. */
export const IMAGE_VARIANTS = ['card', 'full'] as const;

export type ImageVariant = (typeof IMAGE_VARIANTS)[number];

/** A dish's picture, as signed addresses that work in an `<img>` without a session. */
export interface DishImage {
  card: string;
  full: string;
}

/** A dish's recipe file: a PDF, or a photo of a page. */
export interface RecipeFile {
  kind: FileKind;
  /** A signed address; it opens in the browser. */
  url: string;
  /** A photo's small size, for the form; null for a PDF. */
  preview: string | null;
}

import { ERROR_CODES, FILE_LIMITS, type RecipeImport } from '@sevenbowls/shared';

import type { ApiDeps } from '../auth/deps.js';
import { ApiError } from '../lib/api-error.js';
import { auditImportFailed } from '../lib/audit.js';
import {
  type SafeFetchOptions,
  type SafeFetchResult,
  SafeFetchError,
  safeFetch,
} from '../lib/safe-fetch.js';
import { readSettings } from '../settings/repository.js';
import { decodeHtml, extractRecipe } from './extract.js';

/**
 * The recipe import's two fetches (Notes/sevenbowls-plan.md §2.6, Slice 14):
 * a page, read into a preview, and the picture it names. Both go through the
 * guarded fetch and answer every failure alike; the reason is in the log.
 */

/** A recipe page's markup; more than that is cut, its data is nearly always near the top. */
const PAGE_MAX_BYTES = 3 * 1024 * 1024;

const isHtml = (contentType: string): boolean =>
  contentType === '' || /^\s*(?:text\/html|application\/xhtml\+xml)\b/i.test(contentType);

async function fetchRemote(
  deps: ApiDeps,
  userId: string,
  url: string,
  options: Omit<SafeFetchOptions, 'allowPrivate'>,
): Promise<SafeFetchResult> {
  const { settings } = await readSettings(deps.pool, deps.config.configEncryptionKey);
  try {
    return await (deps.fetchRemote ?? safeFetch)(url, {
      ...options,
      allowPrivate: settings['import.privateNetworks'],
    });
  } catch (error) {
    if (!(error instanceof SafeFetchError)) throw error;
    auditImportFailed({ user: userId, host: error.host, reason: error.message });
    if (error.reason === 'type') {
      throw new ApiError(
        422,
        ERROR_CODES.IMPORT_NOT_A_PAGE,
        'There is no web page at this address',
      );
    }
    throw new ApiError(422, ERROR_CODES.IMPORT_UNREACHABLE, 'The address could not be fetched');
  }
}

export async function importRecipe(
  deps: ApiDeps,
  userId: string,
  url: string,
): Promise<RecipeImport> {
  const page = await fetchRemote(deps, userId, url, {
    maxBytes: PAGE_MAX_BYTES,
    truncate: true,
    accept: 'text/html,application/xhtml+xml;q=0.9',
    acceptsType: isHtml,
  });
  const recipe = extractRecipe(decodeHtml(page.body, page.contentType), page.url);
  if (recipe === null) {
    throw new ApiError(422, ERROR_CODES.IMPORT_NO_RECIPE, 'The page has nothing to take over');
  }
  return recipe;
}

/** The bytes of a picture elsewhere; what they are is decided by files/process.ts. */
export async function fetchPicture(deps: ApiDeps, userId: string, url: string): Promise<Buffer> {
  const picture = await fetchRemote(deps, userId, url, {
    maxBytes: FILE_LIMITS.imageMaxBytes,
    accept: 'image/webp,image/jpeg,image/png,image/avif;q=0.9,image/gif;q=0.8',
  });
  return picture.body;
}

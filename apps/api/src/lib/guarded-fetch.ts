import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';

import {
  BlockedAddressError,
  SAFE_FETCH_DEFAULTS,
  SafeFetchError,
  type SafeFetchParts,
  createAddressGuard,
} from './safe-fetch.js';

/**
 * A `fetch` for the sign-in provider (Notes/sevenbowls-plan.md, package OIDC,
 * Slice 23), handed to openid-client as its `customFetch`. The provider's
 * address is typed in by an admin — later by a family admin (Slice 27) — so it
 * goes through the same address checks as the recipe import (lib/safe-fetch.ts,
 * invariant I-4): never this machine, link-local or cloud metadata; private
 * networks only when the caller allows them.
 *
 * Unlike the import it sends what openid-client asks for (the token exchange
 * is a POST) and follows no redirect: openid-client asks for `manual` and
 * judges a redirect itself. The answer is read whole, up to a size limit, and
 * handed back as a web `Response`.
 */

/** What openid-client passes as the request; the body kinds it uses. */
export interface GuardedFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string | URLSearchParams | Uint8Array | ArrayBuffer | null | ReadableStream;
  signal?: AbortSignal | null;
  redirect?: string;
  duplex?: string;
}

export type GuardedFetch = (url: string, init?: GuardedFetchInit) => Promise<Response>;

/** Discovery documents and key sets are small; a megabyte is room for any of them. */
const MAX_BYTES = 1024 * 1024;

export interface GuardedFetchOptions {
  allowPrivate: boolean;
  /** Replaces resolver, address check, ports and time limit; for tests. */
  parts?: Partial<SafeFetchParts>;
  maxBytes?: number;
}

function bodyBytes(body: GuardedFetchInit['body']): Buffer | null {
  if (body === undefined || body === null) return null;
  if (typeof body === 'string') return Buffer.from(body);
  if (body instanceof URLSearchParams) return Buffer.from(body.toString());
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (body instanceof ArrayBuffer) return Buffer.from(new Uint8Array(body));
  // openid-client sends no stream; refusing one keeps the size known.
  throw new TypeError('A streamed request body is not supported');
}

/** Builds the fetch; every call checks the address anew. */
export function createGuardedFetch(options: GuardedFetchOptions): GuardedFetch {
  const parts = { ...SAFE_FETCH_DEFAULTS, ...options.parts };
  const guard = createAddressGuard(parts);
  const maxBytes = options.maxBytes ?? MAX_BYTES;

  return async (url, init = {}) => {
    const target = new URL(url);
    const host = target.hostname;
    guard.check(target, options.allowPrivate);
    const body = bodyBytes(init.body);
    const timeout = AbortSignal.timeout(parts.timeoutMs);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;

    let response: IncomingMessage | undefined;
    try {
      response = await new Promise<IncomingMessage>((resolve, reject) => {
        const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
        const req = send(target, {
          agent: false,
          signal,
          method: init.method ?? 'GET',
          lookup: guard.lookup(options.allowPrivate),
          headers: {
            ...init.headers,
            'user-agent': 'Sevenbowls',
            ...(body ? { 'content-length': String(body.length) } : {}),
          },
        });
        req.on('response', resolve);
        req.on('error', reject);
        req.end(body ?? undefined);
      });
      response.on('error', () => {});

      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of response as AsyncIterable<Buffer>) {
        size += chunk.length;
        if (size > maxBytes) throw new SafeFetchError('size', host);
        chunks.push(chunk);
      }

      const headers = new Headers();
      for (const [name, value] of Object.entries(response.headers)) {
        if (value === undefined) continue;
        for (const one of Array.isArray(value) ? value : [value]) headers.append(name, one);
      }
      const status = response.statusCode ?? 0;
      // A Response cannot carry a body with these statuses.
      const empty = status === 204 || status === 304;
      return new Response(empty ? null : Buffer.concat(chunks), {
        status,
        statusText: response.statusMessage ?? '',
        headers,
      });
    } catch (error) {
      if (error instanceof SafeFetchError) throw error;
      if (timeout.aborted) throw new SafeFetchError('timeout', host);
      if (error instanceof BlockedAddressError) throw new SafeFetchError('address', host);
      throw new SafeFetchError(
        'network',
        host,
        (error as NodeJS.ErrnoException).code ?? (error as Error).message,
      );
    } finally {
      response?.destroy();
    }
  };
}

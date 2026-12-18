import { randomBytes } from 'node:crypto';

/**
 * The challenges of passkey ceremonies in flight (Notes/sevenbowls-plan.md
 * §2.5.1, Slice 7). A ceremony is two requests: the options carry a fresh
 * challenge, the answer must be signed over exactly that one. Between the two
 * the challenge waits here, under a random ID the client sends back.
 *
 * In the process only, like the signing keys (auth/tokens.ts): a restart
 * costs a ceremony that was open at that moment, nothing more, and there is
 * nothing in the database to clean up. One app container (plan §2.1).
 *
 * Each challenge can be taken once and only for the purpose (and user) it
 * was made for, so an answer cannot be replayed or carried from the sign-in
 * into adding a passkey.
 */

export type CeremonyPurpose =
  'admin-setup' | 'admin-sign-in' | 'admin-add' | 'family-sign-in' | 'family-add';

interface Ceremony {
  purpose: CeremonyPurpose;
  challenge: string;
  /** The user the ceremony is for; null for a sign-in, which does not know yet. */
  userId: string | null;
  expiresAt: number;
}

/** How long a ceremony waits for its answer — the browser's own timeout is 60 s by default. */
export const CEREMONY_TTL_MS = 5 * 60 * 1000;

/** At most this many open ceremonies; the oldest gives way first. */
export const CEREMONY_LIMIT = 10_000;

export interface CeremonyStore {
  /** Remembers a challenge; returns the ID the client must send back. */
  start(purpose: CeremonyPurpose, challenge: string, userId: string | null): string;
  /**
   * The challenge of a ceremony, removed in the same step. Null when the ID is
   * unknown, expired, or was made for another purpose or user.
   */
  take(id: unknown, purpose: CeremonyPurpose, userId: string | null): string | null;
  /** How many are open; for the tests. */
  readonly size: number;
}

/** A fresh, empty store. One per API router (admin and family), so per process. */
export function createCeremonyStore(
  options: { ttlMs?: number; limit?: number; now?: () => number } = {},
): CeremonyStore {
  const ttlMs = options.ttlMs ?? CEREMONY_TTL_MS;
  const limit = options.limit ?? CEREMONY_LIMIT;
  const now = options.now ?? Date.now;
  // A Map keeps insertion order, so its first entry is always the oldest.
  const open = new Map<string, Ceremony>();

  function prune(): void {
    const time = now();
    for (const [id, ceremony] of open) {
      if (ceremony.expiresAt <= time) open.delete(id);
    }
    while (open.size >= limit) {
      const oldest = open.keys().next();
      if (oldest.done === true) break;
      open.delete(oldest.value);
    }
  }

  return {
    start(purpose, challenge, userId) {
      prune();
      const id = randomBytes(18).toString('base64url');
      open.set(id, { purpose, challenge, userId, expiresAt: now() + ttlMs });
      return id;
    },
    take(id, purpose, userId) {
      if (typeof id !== 'string') return null;
      const ceremony = open.get(id);
      if (!ceremony) return null;
      // Gone on the first try, whatever the outcome: a second answer to the
      // same challenge is never accepted.
      open.delete(id);
      if (ceremony.expiresAt <= now()) return null;
      if (ceremony.purpose !== purpose || ceremony.userId !== userId) return null;
      return ceremony.challenge;
    },
    get size() {
      return open.size;
    },
  };
}

import type { LiveTopic } from '@sevenbowls/shared';

import type { ApiDeps } from '../auth/deps.js';

/** One open stream, as the hub knows it. */
export interface LiveSubscriber {
  familyId: string;
  sessionId: string;
  notify(topic: LiveTopic): void;
  /** Ends the stream. */
  end(): void;
}

/** Hands out to a family's open devices that something changed. */
export interface LiveHub {
  /** Adds a stream; null when the session has too many or the server is stopping. */
  subscribe(subscriber: LiveSubscriber): (() => void) | null;
  /** To be called after the commit: whoever hears it reads at once. */
  publish(familyId: string, topic: LiveTopic): void;
  /** Ends every stream and takes no more, for the shutdown. */
  close(): void;
}

/** Streams one session may hold: several windows, but not without end. */
export const MAX_STREAMS_PER_SESSION = 10;

/**
 * The hub lives in this process, like the passkey ceremonies: the app runs as
 * one. Several processes would need PostgreSQL's LISTEN/NOTIFY behind it.
 */
export function createLiveHub(): LiveHub {
  const families = new Map<string, Set<LiveSubscriber>>();
  let closed = false;
  return {
    subscribe(subscriber) {
      const { familyId, sessionId } = subscriber;
      const open = families.get(familyId) ?? new Set();
      const own = [...open].filter((other) => other.sessionId === sessionId);
      if (closed || own.length >= MAX_STREAMS_PER_SESSION) return null;
      families.set(familyId, open.add(subscriber));
      return () => {
        open.delete(subscriber);
        if (open.size === 0 && families.get(familyId) === open) families.delete(familyId);
      };
    },
    publish(familyId, topic) {
      for (const subscriber of families.get(familyId) ?? []) subscriber.notify(topic);
    },
    close() {
      closed = true;
      for (const subscriber of [...families.values()].flatMap((open) => [...open])) {
        subscriber.end();
      }
    },
  };
}

const hubs = new WeakMap<ApiDeps, LiveHub>();

/** The hub of these dependencies; one of its own where none was given, as in most tests. */
export function liveOf(deps: ApiDeps): LiveHub {
  if (deps.live) return deps.live;
  let found = hubs.get(deps);
  if (!found) {
    found = createLiveHub();
    hubs.set(deps, found);
  }
  return found;
}

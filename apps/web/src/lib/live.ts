import { isLiveTopic, LIVE_HEARTBEAT_MS, type LiveTopic } from '@sevenbowls/shared';

import { isUnreachable, openStream } from './session';

/**
 * The family's live channel as the web app listens to it
 * (Notes/sevenbowls-plan.md §2.8, Slice 20), open only while a page that needs
 * it is on screen: it spares the battery, and over HTTP/1.1 a browser opens
 * no more than six connections to a server, which hidden tabs would use up.
 */

const FIRST_PAUSE_MS = 1000;
const LONGEST_PAUSE_MS = 30_000;
/** Two signs of life missed: the connection is dead, whatever the browser thinks. */
const SILENCE_MS = 2 * LIVE_HEARTBEAT_MS + 10_000;

/** The topic of one event; null for a sign of life and for anything unknown. */
function topicOf(block: string): LiveTopic | null {
  const data = block
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length))
    .join('\n');
  if (data === '') return null;
  try {
    const { topic } = JSON.parse(data) as { topic?: unknown };
    return isLiveTopic(topic) ? topic : null;
  } catch {
    return null;
  }
}

export interface LiveConnection {
  /** Connects anew after a pause, e.g. when what an event announced could not be read. */
  retry(): void;
  close(): void;
}

/**
 * Listens until closed, connecting again whenever the stream ends.
 * `onChange` gets the topic that changed, or null each time the channel has
 * (re)opened: anything may have changed until then. `onUnreachable` is called
 * when it could not be opened for want of an answer.
 */
export function listenLive(
  onChange: (topic: LiveTopic | null) => void,
  onUnreachable?: () => void,
): LiveConnection {
  let closed = false;
  let current: AbortController | null = null;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;

  function disconnect(): void {
    clearTimeout(waiting);
    current?.abort();
    current = null;
  }

  function connectLater(): void {
    disconnect();
    if (closed || document.visibilityState === 'hidden') return;
    const pause = Math.min(FIRST_PAUSE_MS * 2 ** failures, LONGEST_PAUSE_MS);
    failures += 1;
    // Spread out, so that after a restart not every device comes at once.
    waiting = setTimeout(() => void connect(), pause * (0.5 + Math.random() / 2));
  }

  async function connect(): Promise<void> {
    disconnect();
    if (closed || document.visibilityState === 'hidden') return;
    const own = new AbortController();
    current = own;
    let silence: ReturnType<typeof setTimeout> | undefined;
    const heard = (): void => {
      clearTimeout(silence);
      silence = setTimeout(() => own.abort(), SILENCE_MS);
    };
    heard();
    let open = false;
    try {
      const reader = (await openStream('/events', own.signal)).getReader();
      // A fetch aborted while its answer is read rejects; a stand-in may not.
      own.signal.addEventListener('abort', () => void reader.cancel().catch(() => {}));
      if (current !== own) return;
      open = true;
      onChange(null);
      const decoder = new TextDecoder();
      let buffer = '';
      let signs = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done || current !== own) break;
        heard();
        // The first is the greeting; the next shows that the connection lasts.
        signs += 1;
        if (signs === 2) failures = 0;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() ?? '';
        for (const block of blocks) {
          const topic = topicOf(block);
          if (topic !== null) onChange(topic);
        }
      }
    } catch (error) {
      // Offline, a restart, a proxy's page: again in a while.
      if (!open && current === own && isUnreachable(error)) onUnreachable?.();
    } finally {
      clearTimeout(silence);
      if (current === own) connectLater();
    }
  }

  function connectNow(): void {
    failures = 0;
    void connect();
  }
  function onVisibility(): void {
    if (document.visibilityState === 'hidden') disconnect();
    else connectNow();
  }

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', connectNow);
  connectNow();

  return {
    retry: connectLater,
    close() {
      closed = true;
      disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', connectNow);
    },
  };
}

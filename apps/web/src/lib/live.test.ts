import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { liveStream } from '../test/live-stream';
import { listenLive, type LiveConnection } from './live';

let streams: ReturnType<typeof liveStream>[];
let signals: AbortSignal[];
let heard: (string | null)[];
let answer: () => Response;
let connection: LiveConnection;

const settle = () => vi.advanceTimersByTimeAsync(0);

function setVisibility(state: 'visible' | 'hidden'): void {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  // The longest pause of each step.
  vi.spyOn(Math, 'random').mockReturnValue(1);
  streams = [];
  signals = [];
  heard = [];
  answer = () => {
    const stream = liveStream();
    streams.push(stream);
    return stream.response;
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_path: string, init: RequestInit) => {
      signals.push(init.signal!);
      return answer();
    }),
  );
});
afterEach(() => {
  connection.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const start = async () => {
  connection = listenLive((topic) => heard.push(topic));
  await settle();
};

test('tells what changed, however the stream is cut into pieces', async () => {
  await start();
  expect(heard).toEqual([null]);
  streams[0]!.send(': open\n\ndata: {"to');
  await settle();
  streams[0]!.send('pic":"shopping"}\n');
  await settle();
  expect(heard).toEqual([null]);
  streams[0]!.send(
    '\ndata: {"topic":"catalog"}\n\n: alive\n\ndata: {"topic":"later"}\n\ndata: x\n\n',
  );
  await settle();
  expect(heard).toEqual([null, 'shopping', 'catalog']);
});

test('connects again when the stream ends, waiting longer each time it fails', async () => {
  await start();
  streams[0]!.end();
  await settle();
  answer = () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } });
  for (const [calls, pause] of [
    [1, 1000],
    [2, 2000],
    [3, 4000],
  ] as const) {
    await vi.advanceTimersByTimeAsync(pause - 1);
    expect(fetch).toHaveBeenCalledTimes(calls);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(calls + 1);
  }
  // A page of a proxy is no channel.
  expect(heard).toEqual([null]);
  window.dispatchEvent(new Event('online'));
  expect(fetch).toHaveBeenCalledTimes(5);
});

test('a silent connection counts as dead, one with signs of life does not', async () => {
  await start();
  for (let n = 0; n < 5; n += 1) {
    await vi.advanceTimersByTimeAsync(25_000);
    streams[0]!.send(': alive\n\n');
    await settle();
  }
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(signals[0]!.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(1000);
  expect(heard).toEqual([null, null]);
});

test('listens only while the page is on screen, and not after closing', async () => {
  await start();
  setVisibility('hidden');
  expect(signals[0]!.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(fetch).toHaveBeenCalledTimes(1);
  setVisibility('visible');
  await settle();
  expect(heard).toEqual([null, null]);
  connection.close();
  expect(signals[1]!.aborted).toBe(true);
  window.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(120_000);
  expect(fetch).toHaveBeenCalledTimes(2);
});

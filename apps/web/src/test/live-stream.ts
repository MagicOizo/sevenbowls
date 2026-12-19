/** A live channel the test writes to, as `GET /api/v1/events` answers. Not imported by the app. */
export function liveStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({ start: (own) => void (controller = own) });
  const send = (text: string): void => controller.enqueue(encoder.encode(text));
  return {
    response: new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }),
    send,
    tell: (topic: string): void => send(`data: {"topic":"${topic}"}\n\n`),
    end: (): void => controller.close(),
  };
}

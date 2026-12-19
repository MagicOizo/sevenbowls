/**
 * The live channel of a family, `GET /api/v1/events` (Notes/sevenbowls-plan.md
 * §2.8, Slice 20). An event only says what kind of thing changed; whoever
 * shows it reads it anew through the ordinary routes. So no order of events
 * matters, a lost one costs nothing after the next, and the channel itself
 * tells nobody anything.
 */

/** `shopping`: lists and their items; `catalog`: ingredients and categories. */
export const LIVE_TOPICS = ['shopping', 'catalog'] as const;
export type LiveTopic = (typeof LIVE_TOPICS)[number];

export function isLiveTopic(value: unknown): value is LiveTopic {
  return LIVE_TOPICS.some((topic) => topic === value);
}

/** How often the server sends a sign of life, so both ends notice a dead connection. */
export const LIVE_HEARTBEAT_MS = 25_000;

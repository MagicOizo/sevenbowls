/**
 * One line format for the events an operator needs to find again in the
 * container log (from eunomia). `docker compose logs app | grep …` needs a
 * stable token, not a sentence that may be reworded, so every line looks like
 * this and stays on a single line:
 *
 *   sevenbowls event=AUTH_FORBIDDEN level=warn user=uK3x… permission=family.trash
 *
 * Values with spaces, quotes or newlines are quoted and escaped. Deliberately
 * not a logging library: a self-hosted app writing to stdout, read with
 * `docker logs`. A field value must never contain a secret or family content.
 */

export type LogLevel = 'info' | 'warn' | 'error';

/** Field values we accept; `undefined` fields are dropped rather than printed as "undefined". */
export type LogFields = Record<string, string | number | boolean | null | undefined>;

/** Quotes a value when it would otherwise break the one-line key=value shape. */
function formatValue(value: string | number | boolean | null): string {
  const text = String(value);
  if (text === '') return '""';
  if (!/[\s"\\]/.test(text)) return text;
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ')}"`;
}

/** Builds the log line. Exported for the tests, which assert on the format. */
export function formatLogEvent(level: LogLevel, event: string, fields: LogFields = {}): string {
  const parts = [`sevenbowls event=${event}`, `level=${level}`];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    parts.push(`${key}=${formatValue(value)}`);
  }
  return parts.join(' ');
}

/** Writes one event line: `info` to stdout, `warn` and `error` to stderr. */
export function logEvent(level: LogLevel, event: string, fields: LogFields = {}): void {
  const line = formatLogEvent(level, event, fields);
  if (level === 'info') console.log(line);
  else if (level === 'warn') console.warn(line);
  else console.error(line);
}

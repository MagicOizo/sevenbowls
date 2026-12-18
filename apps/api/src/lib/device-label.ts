import { DEVICE_LABEL_MAX_LENGTH } from '@sevenbowls/shared';

/**
 * A short, recognisable name for the device a session began on (Slice 9a):
 * "Firefox · Android", "Safari · iOS". Read once from the User-Agent at
 * sign-in; only this label is stored, never the User-Agent itself (no
 * version numbers, no device model — enough to tell one's own devices apart,
 * not enough to fingerprint anyone). Null when neither part is known.
 *
 * Order matters: many browsers name others in their User-Agent (Edge says
 * "Chrome" and "Safari", Chrome says "Safari"), so the specific ones are
 * asked first.
 */
const BROWSERS: ReadonlyArray<[name: string, pattern: RegExp]> = [
  ['Edge', /\bEdg(e|A|iOS)?\//],
  ['Opera', /\b(OPR|Opera|OPT)\//],
  ['Samsung Internet', /\bSamsungBrowser\//],
  ['Vivaldi', /\bVivaldi\//],
  ['Firefox', /\b(Firefox|FxiOS)\//],
  ['Chrome', /\b(Chrome|CriOS)\//],
  ['Safari', /\bVersion\/[\d.]+.*\bSafari\//],
];

const SYSTEMS: ReadonlyArray<[name: string, pattern: RegExp]> = [
  ['iPadOS', /\biPad\b/],
  ['iOS', /\b(iPhone|iPod)\b/],
  ['Android', /\bAndroid\b/],
  ['ChromeOS', /\bCrOS\b/],
  ['Windows', /\bWindows\b/],
  ['macOS', /\bMac OS X\b/],
  ['Linux', /\bLinux\b/],
];

function first(list: ReadonlyArray<[string, RegExp]>, userAgent: string): string | null {
  return list.find(([, pattern]) => pattern.test(userAgent))?.[0] ?? null;
}

export function deviceLabel(userAgent: string | undefined): string | null {
  if (userAgent === undefined || userAgent === '') return null;
  const parts = [first(BROWSERS, userAgent), first(SYSTEMS, userAgent)].filter(
    (part): part is string => part !== null,
  );
  return parts.length === 0 ? null : parts.join(' · ').slice(0, DEVICE_LABEL_MAX_LENGTH);
}

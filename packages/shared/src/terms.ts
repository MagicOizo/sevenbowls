import type { Locale } from './locales.js';
import { ROLES, type Role } from './permissions.js';
import { addDays } from './plan.js';

/**
 * The terms of use of an instance (Notes/sevenbowls-plan.md, package
 * Rechtstexte und Fristen, Slices 38/39). Unlike the imprint and the privacy
 * policy, which hold at the moment they are read, the terms are an agreement:
 * kept in **versions** — a draft, then published and never changed again —
 * each with the day it takes effect and a PDF the server makes when it is
 * published. Everyone agrees to them: who registers a family, and every
 * member who accepts an invitation. An instance without terms (a home lab)
 * asks nobody, and offers no self-registration.
 */

/** Where the terms are read, without sign-in, in either language of the app. */
export const TERMS_PATH = '/nutzungsbedingungen';

/**
 * How far ahead a new version has to be announced (decided 2026-12-30): at
 * least six weeks between publishing it and the day it takes effect. The
 * first version may take effect at once — before it there were no terms.
 */
export const TERMS_NOTICE_DAYS = 42;

/** The longest text of one language, in characters; the summary of changes much less. */
export const TERMS_TEXT_MAX_LENGTH = 60_000;
export const TERMS_SUMMARY_MAX_LENGTH = 2_000;

/** A published version as anyone may read it. */
export interface TermsVersion {
  version: number;
  /** When it takes effect (ISO). */
  effectiveAt: string;
  publishedAt: string;
  /** The text per language; at least one. A missing language falls back to the other. */
  texts: Partial<Record<Locale, string>>;
  /** What changed, in short, per language; empty for the first version. */
  summaries: Partial<Record<Locale, string>>;
}

/** A version in the list of earlier ones: its number and day. */
export interface TermsVersionRef {
  version: number;
  effectiveAt: string;
}

/**
 * The answer of `GET /api/v1/terms`: the version in force, the one announced
 * (published, not yet in force), and every published one for the archive,
 * latest first.
 */
export interface TermsAnswer {
  current: TermsVersion | null;
  upcoming: TermsVersion | null;
  versions: TermsVersionRef[];
}

/**
 * The version one agrees to on registering or accepting an invitation: the
 * latest published one — the announced one if there is, which covers the
 * one in force too. Null when no version is in force: nothing to agree to.
 */
export function termsToAccept(answer: TermsAnswer): TermsVersion | null {
  if (answer.current === null) return null;
  return answer.upcoming ?? answer.current;
}

/** The query parameter of an earlier version on the page (`?fassung=2`). */
export const TERMS_VERSION_PARAM = 'fassung';

/** The id of the JSON block the server puts into the prerendered page. */
export const TERMS_DATA_ID = 'sb-terms';

/** What the prerendered page carries: the answer, and the version it shows. */
export interface TermsPageData {
  answer: TermsAnswer;
  shown: TermsVersion | null;
}

/**
 * The version a page shows: the one asked for, else the one in force, else
 * the one announced (the first version, before its day).
 */
export function shownTermsVersion(
  answer: TermsAnswer,
  asked: number | null,
  archived: TermsVersion | null = null,
): TermsVersion | null {
  if (asked !== null) {
    for (const candidate of [answer.current, answer.upcoming, archived]) {
      if (candidate?.version === asked) return candidate;
    }
    return null;
  }
  return answer.current ?? answer.upcoming;
}

/** What one agrees with: the version, and the language one read it in. */
export interface TermsConsent {
  version: number;
  locale: Locale;
}

/** The path of a version's PDF in a language. */
export function termsPdfPath(version: number, locale: Locale): string {
  return `/api/v1/terms/${String(version)}/pdf?lang=${locale}`;
}

/** The text to show for a language: its own, else the other one's, with the language found. */
export function pickTermsText(
  version: TermsVersion,
  locale: Locale,
): { text: string; locale: Locale } | null {
  const own = version.texts[locale];
  if (own) return { text: own, locale };
  const other: Locale = locale === 'de' ? 'en' : 'de';
  const theirs = version.texts[other];
  return theirs ? { text: theirs, locale: other } : null;
}

/** The time zone the days of the terms are counted in: the operator's. */
export const TERMS_TIME_ZONE = 'Europe/Berlin';

/** The calendar day (`YYYY-MM-DD`) of a moment, in {@link TERMS_TIME_ZONE}. */
export function termsDayOf(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TERMS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/** The first moment of a day (`YYYY-MM-DD`) in {@link TERMS_TIME_ZONE}. */
export function termsDayStart(day: string): Date {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  const utc = Date.UTC(year, month - 1, date);
  // Berlin is one or two hours ahead of UTC; the start is where the day begins.
  for (const hours of [1, 2, 0]) {
    const at = new Date(utc - hours * 3_600_000);
    if (termsDayOf(at) === day && termsDayOf(new Date(at.getTime() - 1)) !== day) return at;
  }
  return new Date(utc - 3_600_000);
}

/**
 * The earliest day a version may take effect when published at `now`: the
 * first version today — before it there were no terms — every later one
 * only after six full weeks, counted from the day after it is announced
 * (§ 187 BGB), so from the 43rd day on.
 */
export function earliestTermsDay(isFirst: boolean, now: Date = new Date()): string {
  const today = termsDayOf(now);
  return isFirst ? today : addDays(today, TERMS_NOTICE_DAYS + 1);
}

/**
 * When a version published at `now` for `day` takes effect: at the start of
 * that day, or at once if that is today (the first version only).
 */
export function termsEffectiveAt(day: string, now: Date = new Date()): Date {
  const start = termsDayStart(day);
  return start.getTime() < now.getTime() ? now : start;
}

/** Whether a string is a calendar day `YYYY-MM-DD` that exists. */
export function isTermsDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** The draft a server admin works on: texts and summaries per language. */
export interface TermsDraft {
  textDe: string;
  textEn: string;
  summaryDe: string;
  summaryEn: string;
  updatedAt: string;
}

/** The answer of `GET /admin/api/v1/terms`: the draft, and every published version. */
export interface AdminTermsAnswer {
  draft: TermsDraft | null;
  versions: TermsVersion[];
  /**
   * The version announced and not yet in force (Slice 39): while there is
   * one, no other may be published.
   */
  upcoming: number | null;
  /** The number the draft gets when published. */
  nextVersion: number;
  /** The earliest day it may take effect if published now (earliestTermsDay). */
  earliestDay: string;
}

/** What publishing takes: the day the draft takes effect (`YYYY-MM-DD`, Berlin). */
export interface TermsPublishInput {
  effectiveOn: string;
}

/**
 * A family's answer to a version (Slice 39): agreed — at registration, at an
 * invitation, in the family settings or at the gate — or objected to.
 */
export const TERMS_DECISIONS = ['accepted', 'objected'] as const;

export type TermsDecision = (typeof TERMS_DECISIONS)[number];

/** Where a family admin answers (Slice 39): ahead in the settings, or at the gate once it applies. */
export const TERMS_DECISION_CONTEXTS = ['family', 'gate'] as const;

export type TermsDecisionContext = (typeof TERMS_DECISION_CONTEXTS)[number];

/** One version as a family stands to it. */
export interface FamilyTermsEntry {
  version: number;
  effectiveAt: string;
  /** The family's answer: the latest of any of its family admins; null while open. */
  decision: TermsDecision | null;
  decidedAt: string | null;
  /** Who answered for the family. */
  decidedBy: string | null;
  /** Whether the signed-in member agreed to this version themselves. */
  agreedByMe: boolean;
}

/**
 * The terms as the family of a session stands to them (Slice 39), part of
 * every session answer: the version in force and the one announced. Null
 * while no version applies or is announced.
 */
export interface FamilyTermsStatus {
  current: FamilyTermsEntry | null;
  upcoming: FamilyTermsEntry | null;
}

/** What `POST /api/v1/family/terms/decision` takes. */
export interface TermsDecisionInput {
  version: number;
  decision: TermsDecision;
  /** The language of the text the family admin read. */
  locale: Locale;
  context: TermsDecisionContext;
}

/**
 * Whether a member is held at the gate (Slice 39): a family admin whose family
 * has neither agreed to nor objected to the version in force. Members and
 * children are never held; they only see a note.
 */
export function isTermsPending(role: Role, terms: FamilyTermsStatus | null): boolean {
  return role === ROLES.FAMILY_ADMIN && terms?.current != null && terms.current.decision === null;
}

/** How a family stands to the version in force and the announced one, for the admin's list. */
export interface AdminFamilyTerms {
  current: TermsDecision | null;
  upcoming: TermsDecision | null;
}

/** The terms in the admin's list of families (Slice 39); null while there are none. */
export interface AdminFamiliesTerms {
  current: TermsVersionRef | null;
  upcoming: TermsVersionRef | null;
  /** Per family ID on the page. */
  families: Record<string, AdminFamilyTerms>;
}

/** The answer of `GET` and `POST /api/v1/family/terms…`. */
export interface FamilyTermsAnswer {
  terms: FamilyTermsStatus | null;
}

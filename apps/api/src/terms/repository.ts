import type {
  Locale,
  TermsAnswer,
  TermsConsent,
  TermsDraft,
  TermsVersion,
  TermsVersionRef,
} from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';

/**
 * The versions of the terms of use and the decisions about them
 * (Notes/sevenbowls-plan.md, Slice 38; migration 025). Instance-wide, read
 * without a family: the registration and the invitation pages ask before
 * anyone is signed in.
 */

interface VersionRow {
  version: number;
  text_de: string;
  text_en: string;
  summary_de: string;
  summary_en: string;
  effective_at: Date | null;
  published_at: Date | null;
  updated_at: Date;
}

const COLUMNS = `version, text_de, text_en, summary_de, summary_en, effective_at, published_at, updated_at`;

function texts(de: string, en: string): Partial<Record<Locale, string>> {
  return { ...(de ? { de } : {}), ...(en ? { en } : {}) };
}

function versionOf(row: VersionRow): TermsVersion {
  return {
    version: row.version,
    effectiveAt: row.effective_at!.toISOString(),
    publishedAt: row.published_at!.toISOString(),
    texts: texts(row.text_de, row.text_en),
    summaries: texts(row.summary_de, row.summary_en),
  };
}

/** Every published version, latest first. */
export async function listPublishedTerms(db: Queryable): Promise<TermsVersion[]> {
  const result = await db.query<VersionRow>(
    `SELECT ${COLUMNS} FROM terms_versions WHERE published_at IS NOT NULL ORDER BY version DESC`,
  );
  return result.rows.map(versionOf);
}

/** One published version, or null. */
export async function findPublishedTerms(
  db: Queryable,
  version: number,
): Promise<TermsVersion | null> {
  const result = await db.query<VersionRow>(
    `SELECT ${COLUMNS} FROM terms_versions WHERE version = $1 AND published_at IS NOT NULL`,
    [version],
  );
  const row = result.rows[0];
  return row ? versionOf(row) : null;
}

/**
 * The version in force at `now` (the latest whose day has come), the one
 * announced after it, and the archive.
 */
export async function readTerms(db: Queryable, now: Date = new Date()): Promise<TermsAnswer> {
  const published = await listPublishedTerms(db);
  const due = (version: TermsVersion) => new Date(version.effectiveAt).getTime() <= now.getTime();
  const current = published.find(due) ?? null;
  const upcoming =
    published.find(
      (version) => !due(version) && (current === null || version.version > current.version),
    ) ?? null;
  const versions: TermsVersionRef[] = published.map(({ version, effectiveAt }) => ({
    version,
    effectiveAt,
  }));
  return { current, upcoming, versions };
}

/** The PDF of a published version in a language, if it has that language. */
export async function readTermsPdf(
  db: Queryable,
  version: number,
  locale: Locale,
): Promise<Buffer | null> {
  const column = locale === 'de' ? 'pdf_de' : 'pdf_en';
  const result = await db.query<{ pdf: Buffer | null }>(
    `SELECT ${column} AS pdf FROM terms_versions WHERE version = $1 AND published_at IS NOT NULL`,
    [version],
  );
  return result.rows[0]?.pdf ?? null;
}

/** The draft, if there is one. */
export async function readTermsDraft(db: Queryable): Promise<TermsDraft | null> {
  const result = await db.query<VersionRow>(
    `SELECT ${COLUMNS} FROM terms_versions WHERE published_at IS NULL`,
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    textDe: row.text_de,
    textEn: row.text_en,
    summaryDe: row.summary_de,
    summaryEn: row.summary_en,
    updatedAt: row.updated_at.toISOString(),
  };
}

/** The number the next version gets. */
export async function nextTermsVersion(db: Queryable): Promise<number> {
  const result = await db.query<{ next: number }>(
    'SELECT COALESCE(MAX(version), 0) + 1 AS next FROM terms_versions WHERE published_at IS NOT NULL',
  );
  return result.rows[0]!.next;
}

/** Saves the draft: the one there is, or a new one with the next number. */
export async function saveTermsDraft(
  db: Queryable,
  draft: Omit<TermsDraft, 'updatedAt'>,
): Promise<void> {
  const updated = await db.query(
    `UPDATE terms_versions
        SET text_de = $1, text_en = $2, summary_de = $3, summary_en = $4, updated_at = now()
      WHERE published_at IS NULL`,
    [draft.textDe, draft.textEn, draft.summaryDe, draft.summaryEn],
  );
  if ((updated.rowCount ?? 0) > 0) return;
  await db.query(
    `INSERT INTO terms_versions (version, text_de, text_en, summary_de, summary_en)
     VALUES ($1, $2, $3, $4, $5)`,
    [await nextTermsVersion(db), draft.textDe, draft.textEn, draft.summaryDe, draft.summaryEn],
  );
}

/** Throws the draft away. */
export async function deleteTermsDraft(db: Queryable): Promise<boolean> {
  const result = await db.query('DELETE FROM terms_versions WHERE published_at IS NULL');
  return (result.rowCount ?? 0) > 0;
}

/** The draft's number, under a row lock, for publishing it. */
export async function lockTermsDraft(db: Queryable): Promise<number | null> {
  const result = await db.query<{ version: number }>(
    'SELECT version FROM terms_versions WHERE published_at IS NULL FOR UPDATE',
  );
  return result.rows[0]?.version ?? null;
}

/** Publishes the locked draft: from now on nothing in the row changes. */
export async function publishTermsDraft(
  db: Queryable,
  fields: {
    version: number;
    effectiveAt: Date;
    publishedBy: string;
    pdfDe: Buffer | null;
    pdfEn: Buffer | null;
  },
): Promise<void> {
  await db.query(
    `UPDATE terms_versions
        SET effective_at = $2, published_at = now(), published_by = $3,
            pdf_de = $4, pdf_en = $5, updated_at = now()
      WHERE version = $1 AND published_at IS NULL`,
    [fields.version, fields.effectiveAt, fields.publishedBy, fields.pdfDe, fields.pdfEn],
  );
}

/** Where a decision was made. */
export type TermsContext = 'registration' | 'invitation' | 'family' | 'gate';

/**
 * Records that a member agreed to versions of the terms. One row per user
 * and version: agreeing again keeps the first answer of that kind, an
 * objection taken back by agreeing becomes an agreement (Slice 39).
 */
export async function recordTermsAcceptance(
  db: Queryable,
  fields: {
    userId: string;
    familyId: string;
    versions: readonly number[];
    locale: Locale;
    context: TermsContext;
    at?: Date;
  },
): Promise<void> {
  for (const version of new Set(fields.versions)) {
    await db.query(
      `INSERT INTO terms_decisions (user_id, family_id, version, decision, context, locale, decided_at)
       VALUES ($1, $2, $3, 'accepted', $4, $5, COALESCE($6, now()))
       ON CONFLICT (user_id, version) DO UPDATE
         SET decision = 'accepted', context = EXCLUDED.context, locale = EXCLUDED.locale,
             decided_at = EXCLUDED.decided_at
         WHERE terms_decisions.decision <> 'accepted'`,
      [fields.userId, fields.familyId, version, fields.context, fields.locale, fields.at ?? null],
    );
  }
}

/**
 * The versions an agreement to `consent` covers now: the latest published
 * version, and the one in force if that is another. Null when the consent is
 * not for the latest — the reader saw an older page — or there are no terms.
 */
export function coveredVersions(terms: TermsAnswer, consent: TermsConsent): number[] | null {
  if (terms.current === null) return null;
  const latest = terms.upcoming ?? terms.current;
  if (consent.version !== latest.version) return null;
  return [...new Set([terms.current.version, latest.version])];
}

/**
 * The versions an agreement given at `at` covers: the one it named, and the
 * one in force at that moment if that was another. For an agreement recorded
 * later than it was given — a registration's code, a provider's way back.
 */
export async function versionsAgreedAt(
  db: Queryable,
  consent: TermsConsent,
  at: Date,
): Promise<number[]> {
  const inForce = (await readTerms(db, at)).current?.version;
  return [...new Set(inForce === undefined ? [consent.version] : [inForce, consent.version])];
}

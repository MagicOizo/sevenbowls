import {
  type AdminFamiliesTerms,
  type AdminFamilyTerms,
  type FamilyTermsEntry,
  type FamilyTermsStatus,
  type Locale,
  ROLES,
  type TermsAnswer,
  type TermsConsent,
  type TermsDecision,
  type TermsDraft,
  type TermsVersion,
  type TermsVersionRef,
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
 * Of the published versions (latest first), the one in force at `now` — the
 * latest whose day has come — and the one announced after it.
 */
function inForceAndAnnounced<T extends TermsVersionRef>(
  published: readonly T[],
  now: Date,
): { current: T | null; upcoming: T | null } {
  const due = (version: T) => new Date(version.effectiveAt).getTime() <= now.getTime();
  const current = published.find(due) ?? null;
  const upcoming =
    published.find(
      (version) => !due(version) && (current === null || version.version > current.version),
    ) ?? null;
  return { current, upcoming };
}

/**
 * The version in force at `now` (the latest whose day has come), the one
 * announced after it, and the archive.
 */
export async function readTerms(db: Queryable, now: Date = new Date()): Promise<TermsAnswer> {
  const published = await listPublishedTerms(db);
  const versions: TermsVersionRef[] = published.map(({ version, effectiveAt }) => ({
    version,
    effectiveAt,
  }));
  return { ...inForceAndAnnounced(published, now), versions };
}

/** The numbers and days of the version in force and the one announced, without their texts. */
export async function readTermsRefs(
  db: Queryable,
  now: Date = new Date(),
): Promise<{ current: TermsVersionRef | null; upcoming: TermsVersionRef | null }> {
  const result = await db.query<{ version: number; effective_at: Date }>(
    `SELECT version, effective_at FROM terms_versions
      WHERE published_at IS NOT NULL ORDER BY version DESC`,
  );
  const published = result.rows.map((row) => ({
    version: row.version,
    effectiveAt: row.effective_at.toISOString(),
  }));
  return inForceAndAnnounced(published, now);
}

/**
 * Whether the family admin of a request is held at the gate (Slice 39), as a
 * column of the query every request makes (auth/repository.ts): a version is
 * in force and no family admin of the family has answered it. `u` is the user.
 */
export const TERMS_PENDING_SQL = `(u.role_id = '${ROLES.FAMILY_ADMIN}' AND EXISTS (
    SELECT 1 FROM (SELECT version FROM terms_versions
                    WHERE published_at IS NOT NULL AND effective_at <= now()
                    ORDER BY version DESC LIMIT 1) cur
     WHERE NOT EXISTS (
       SELECT 1 FROM terms_decisions d JOIN users a ON a.id = d.user_id
        WHERE d.family_id = u.family_id AND d.version = cur.version
          AND a.role_id = '${ROLES.FAMILY_ADMIN}')))`;

/**
 * The family's answers to versions: per version the latest of a present
 * family admin of the family. An agreement of a member at their invitation is
 * theirs, not the family's.
 */
async function familyAnswers(
  db: Queryable,
  familyIds: readonly string[],
  versions: readonly number[],
): Promise<Map<string, { decision: TermsDecision; decidedAt: Date; decidedBy: string }>> {
  const answers = new Map<
    string,
    { decision: TermsDecision; decidedAt: Date; decidedBy: string }
  >();
  if (familyIds.length === 0 || versions.length === 0) return answers;
  const result = await db.query<{
    family_id: string;
    version: number;
    decision: TermsDecision;
    decided_at: Date;
    display_name: string;
  }>(
    `SELECT DISTINCT ON (d.family_id, d.version)
            d.family_id, d.version, d.decision, d.decided_at, a.display_name
       FROM terms_decisions d JOIN users a ON a.id = d.user_id
      WHERE d.family_id = ANY($1::text[]) AND d.version = ANY($2::int[]) AND a.role_id = $3
      ORDER BY d.family_id, d.version, d.decided_at DESC, d.user_id`,
    [familyIds, versions, ROLES.FAMILY_ADMIN],
  );
  for (const row of result.rows) {
    answers.set(`${row.family_id}:${String(row.version)}`, {
      decision: row.decision,
      decidedAt: row.decided_at,
      decidedBy: row.display_name,
    });
  }
  return answers;
}

/**
 * How a member's family stands to the terms (Slice 39), for the session
 * answer: null while no version applies or is announced.
 */
export async function readFamilyTerms(
  db: Queryable,
  member: { userId: string; familyId: string },
  now: Date = new Date(),
): Promise<FamilyTermsStatus | null> {
  const { current, upcoming } = await readTermsRefs(db, now);
  if (current === null && upcoming === null) return null;
  const versions = [current, upcoming].flatMap((ref) => (ref ? [ref.version] : []));
  const answers = await familyAnswers(db, [member.familyId], versions);
  const own = await db.query<{ version: number }>(
    `SELECT version FROM terms_decisions
      WHERE user_id = $1 AND version = ANY($2::int[]) AND decision = 'accepted'`,
    [member.userId, versions],
  );
  const agreed = new Set(own.rows.map((row) => row.version));
  const entryOf = (ref: TermsVersionRef | null): FamilyTermsEntry | null => {
    if (ref === null) return null;
    const answer = answers.get(`${member.familyId}:${String(ref.version)}`);
    return {
      version: ref.version,
      effectiveAt: ref.effectiveAt,
      decision: answer?.decision ?? null,
      decidedAt: answer?.decidedAt.toISOString() ?? null,
      decidedBy: answer?.decidedBy ?? null,
      agreedByMe: agreed.has(ref.version),
    };
  };
  return { current: entryOf(current), upcoming: entryOf(upcoming) };
}

/** How the families of the admin's list stand to the terms of use (Slice 39); null without terms. */
export async function familiesTermsOf(
  db: Queryable,
  familyIds: readonly string[],
  now: Date = new Date(),
): Promise<AdminFamiliesTerms | null> {
  const { current, upcoming } = await readTermsRefs(db, now);
  if (current === null && upcoming === null) return null;
  const versions = [current, upcoming].flatMap((ref) => (ref ? [ref.version] : []));
  const answers = await familyAnswers(db, familyIds, versions);
  const answerOf = (familyId: string, ref: TermsVersionRef | null) =>
    ref === null ? null : (answers.get(`${familyId}:${String(ref.version)}`)?.decision ?? null);
  const families: Record<string, AdminFamilyTerms> = {};
  for (const familyId of familyIds) {
    families[familyId] = {
      current: answerOf(familyId, current),
      upcoming: answerOf(familyId, upcoming),
    };
  }
  return { current, upcoming, families };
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

/**
 * Records a family admin's objection to a version (Slice 39). Refused (false)
 * when the family agreed to it already: an agreement is not taken back.
 */
export async function recordTermsObjection(
  db: Queryable,
  fields: {
    userId: string;
    familyId: string;
    version: number;
    locale: Locale;
    context: TermsContext;
  },
): Promise<boolean> {
  const answers = await familyAnswers(db, [fields.familyId], [fields.version]);
  if (answers.get(`${fields.familyId}:${String(fields.version)}`)?.decision === 'accepted') {
    return false;
  }
  await db.query(
    `INSERT INTO terms_decisions (user_id, family_id, version, decision, context, locale)
     VALUES ($1, $2, $3, 'objected', $4, $5)
     ON CONFLICT (user_id, version) DO UPDATE
       SET decision = 'objected', context = EXCLUDED.context, locale = EXCLUDED.locale,
           decided_at = now()`,
    [fields.userId, fields.familyId, fields.version, fields.context, fields.locale],
  );
  return true;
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

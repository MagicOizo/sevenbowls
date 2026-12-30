/**
 * Retention (Notes/sevenbowls-plan.md, package Betriebsreife, Slice 30): how
 * long deleted things wait before they go for good. One choice of durations
 * for both: a family's trash (`families.trash_retention_days`, set by its
 * family admin) and the families a server admin deleted (the system setting
 * `retention.deletedFamilies`). Off by default for both: an instance updated
 * into this version must not start deleting because nobody read the
 * changelog.
 */

/** The durations to choose from, in days. */
export const RETENTION_DAYS = [30, 90, 180, 365] as const;

export type RetentionDays = (typeof RETENTION_DAYS)[number];

export function isRetentionDays(value: unknown): value is RetentionDays {
  return typeof value === 'number' && (RETENTION_DAYS as readonly number[]).includes(value);
}

/** The values of the system setting `retention.deletedFamilies`: off, or a duration. */
export const RETENTION_SETTING_VALUES = ['off', ...RETENTION_DAYS.map(String)] as readonly string[];

/** The duration a value of `retention.deletedFamilies` names; null for off or anything else. */
export function retentionDaysOfSetting(value: unknown): RetentionDays | null {
  const days = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : null;
  return isRetentionDays(days) ? days : null;
}

/** When an entry deleted at `deletedAt` falls under a retention of `days`. */
export function retentionDueAt(deletedAt: string | Date, days: RetentionDays): Date {
  return new Date(new Date(deletedAt).getTime() + days * 24 * 60 * 60 * 1000);
}

/**
 * The server admin's upper bound for every family's trash (Slice 37, the
 * system setting `retention.familyTrashMax`, off by default): a family may
 * choose less, never more and never off. The family's own choice stays
 * stored, so loosening or removing the bound brings it back.
 *
 * A bound set or tightened does not bite at once: what only the bound makes
 * due waits `TRASH_MAX_GRACE_DAYS` after the change, so the family admins,
 * told by mail, can still restore what they want.
 */
export const TRASH_MAX_GRACE_DAYS = 7;

/** The bound in force for a family's trash: how many days, and from when it bites (ISO). */
export interface TrashRetentionCap {
  days: RetentionDays;
  from: string;
}

/** What decides when an entry leaves a family's trash: the family's choice and the bound. */
export interface TrashRetentionRule {
  family: RetentionDays | null;
  cap: TrashRetentionCap | null;
}

/** When a bound changed at `changedAt` starts to bite. */
export function trashCapFrom(changedAt: string | Date): Date {
  return new Date(new Date(changedAt).getTime() + TRASH_MAX_GRACE_DAYS * 24 * 60 * 60 * 1000);
}

/** Whether a family may store this choice under the bound: off and longer are not taken. */
export function withinTrashCap(days: RetentionDays | null, cap: RetentionDays | null): boolean {
  if (cap === null) return true;
  return days !== null && days <= cap;
}

/**
 * The retention in force now (Slice 37): the family's choice, or the bound
 * once it bites, whichever is shorter; null while neither applies.
 */
export function effectiveTrashRetention(
  rule: TrashRetentionRule,
  now: Date = new Date(),
): RetentionDays | null {
  const cap =
    rule.cap !== null && new Date(rule.cap.from).getTime() <= now.getTime() ? rule.cap.days : null;
  if (rule.family === null) return cap;
  if (cap === null) return rule.family;
  return Math.min(rule.family, cap) as RetentionDays;
}

/**
 * When an entry deleted at `deletedAt` leaves the trash: after the family's
 * choice, or after the bound but not before the bound bites — whichever
 * comes first. Null when nothing ever takes it. The same rule as the run's
 * query (apps/api/src/retention/trash.ts).
 */
export function trashDueAt(deletedAt: string | Date, rule: TrashRetentionRule): Date | null {
  const own = rule.family === null ? null : retentionDueAt(deletedAt, rule.family);
  const capped =
    rule.cap === null
      ? null
      : new Date(
          Math.max(
            retentionDueAt(deletedAt, rule.cap.days).getTime(),
            new Date(rule.cap.from).getTime(),
          ),
        );
  if (own === null) return capped;
  if (capped === null) return own;
  return own.getTime() <= capped.getTime() ? own : capped;
}

/**
 * The answer of the server admin's dry run for the bound, `GET
 * /admin/api/v1/settings/retention/trash-max/preview?days=…`: how many
 * families choose off or longer, and what the first run after the grace
 * period would remove from their trash. Nothing is removed.
 */
export interface TrashMaxPreview {
  families: number;
  dishes: number;
  ingredients: number;
}

/**
 * The answer of the family's dry run, `GET
 * /api/v1/family/settings/trash-retention/preview?days=…`: what a retention
 * of that many days would remove today. Nothing is removed.
 */
export interface TrashRetentionPreview {
  dishes: number;
  ingredients: number;
  /** Ingredients old enough that stay, because a dish still has them. */
  kept: number;
}

/**
 * The answer of the server admin's dry run, `GET
 * /admin/api/v1/settings/retention/preview?days=…`: how many deleted families
 * that retention would remove today.
 */
export interface FamilyRetentionPreview {
  families: number;
}

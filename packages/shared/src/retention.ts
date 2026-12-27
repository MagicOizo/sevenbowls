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

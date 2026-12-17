import type { FamilyStatus } from '@sevenbowls/shared';

/**
 * The badge tone of a family status. The badge always carries the status as
 * text too — never colour alone (§2.9).
 */
export function statusTone(status: FamilyStatus): 'primary' | 'secondary' | 'neutral' {
  if (status === 'active') return 'secondary';
  if (status === 'locked') return 'primary';
  return 'neutral';
}

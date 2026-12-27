import { type RetentionDays, isRetentionDays } from '@sevenbowls/shared';
import { z } from 'zod';

/** `?days=90` of both dry runs: one of the fixed durations (Slice 30). */
export const retentionPreviewQuery = z.object({
  days: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.custom<RetentionDays>(isRetentionDays, 'One of the retention durations')),
});

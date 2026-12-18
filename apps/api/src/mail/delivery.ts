import { ERROR_CODES, type InvitationDelivery, type MailSendStatus } from '@sevenbowls/shared';

import { ApiError } from '../lib/api-error.js';

/**
 * Sends a mail whose link is also shown in the admin area (invitations), and
 * says what became of it. Never throws for a mail problem: the link stands
 * either way, and the admin can hand it over by hand.
 */
export async function deliveryOf(send: () => Promise<MailSendStatus>): Promise<InvitationDelivery> {
  try {
    return { kind: 'sent', status: await send() };
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.code === ERROR_CODES.MAIL_NOT_CONFIGURED) {
        return { kind: 'not_configured', reason: String(error.details?.reason ?? '') };
      }
      if (error.code === ERROR_CODES.MAIL_SEND_FAILED) {
        const response = error.details?.response;
        return { kind: 'failed', response: typeof response === 'string' ? response : null };
      }
    }
    throw error;
  }
}

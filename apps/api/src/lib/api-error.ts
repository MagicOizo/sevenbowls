import { ERROR_CODES, type ErrorCode, type ErrorDetails } from '@sevenbowls/shared';

/**
 * An error that maps to a specific HTTP answer. Handlers throw it instead of
 * threading status codes through return values; `error-handler.ts` turns it
 * into the envelope `{ error: { code, message, details } }` (ErrorBody in
 * `@sevenbowls/shared`).
 */
export class ApiError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: ErrorDetails,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export const notFound = (): ApiError => new ApiError(404, ERROR_CODES.NOT_FOUND, 'Not found');

export const badRequest = (message = 'Invalid request'): ApiError =>
  new ApiError(400, ERROR_CODES.BAD_REQUEST, message);

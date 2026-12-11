import { ERROR_CODES, isErrorCode, type ErrorCode } from '@labahub/shared';

export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message?: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message ?? code);
    this.status = ERROR_CODES[code];
  }
}

interface PgLikeError {
  code?: string;
  message?: string;
  detail?: string;
  constraint?: string;
}

const looksLikePgError = (e: unknown): e is PgLikeError =>
  typeof e === 'object' && e !== null && 'message' in e && ('code' in e || 'detail' in e);

/** Retry-worthy Postgres conditions: serialization failure, deadlock, connection loss. */
export const isTransientPgError = (e: unknown): boolean =>
  looksLikePgError(e) && ['40001', '40P01', '57P01', '08006', '08003'].includes(e.code ?? '');

/**
 * RPCs raise `RAISE EXCEPTION '<CODE>' USING DETAIL = '<message>'`.
 * Constraint violations that slip past the RPC checks still map to safe 4xx errors.
 */
export function fromDbError(err: unknown): AppError | null {
  if (err instanceof AppError) return err;
  if (!looksLikePgError(err)) return null;
  const msg = err.message ?? '';
  if (isErrorCode(msg)) return new AppError(msg, err.detail ?? msg);
  switch (err.code) {
    case '23505':
      return new AppError('VALIDATION_ERROR', 'That value is already in use');
    case '23514':
    case '23502':
    case '22P02':
    case '22003':
    case '23503':
      return new AppError('VALIDATION_ERROR', 'Some values are invalid. Check the form and try again.');
    case '40001':
    case '40P01':
      return new AppError('SERVICE_UNAVAILABLE', 'The shop is busy. Please try again.');
    default:
      return null;
  }
}

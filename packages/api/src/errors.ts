/**
 * One error shape for every failure a command can produce, whether it came from input
 * validation, the money engine, or the database (private.fail codes PV400/403/404/409).
 */
export class ApiError extends Error {
  override name = 'ApiError';
  constructor(
    /** Stable machine code, e.g. 'revision_conflict', 'expense_shares_mismatch', 'invalid_input'. */
    readonly code: string,
    readonly status: 400 | 401 | 403 | 404 | 409 | 500,
    message?: string,
    /** Extra context: field errors for invalid_input, current revision for conflicts, etc. */
    readonly detail?: unknown,
  ) {
    super(message ?? code);
  }

  toJSON() {
    return { code: this.code, status: this.status, message: this.message, detail: this.detail };
  }
}

const STATUS: Record<string, ApiError['status']> = { PV400: 400, PV403: 403, PV404: 404, PV409: 409 };

/** Convert a Postgres / PostgREST / PGlite error into an ApiError. Unknown errors become 500. */
export function fromDbError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  const err = e as { code?: string; message?: string; detail?: string; details?: string };
  const status = err.code ? STATUS[err.code] : undefined;
  if (status && err.message) return new ApiError(err.message, status, err.message, err.detail ?? err.details ?? undefined);
  if (err.message && /permission denied/i.test(err.message)) return new ApiError('forbidden', 403);
  if (err.code === '23505') return new ApiError('duplicate', 409, 'That already exists');
  if (err.code === '23514' || err.code === '22P02') return new ApiError('invalid_input', 400, err.message);
  return new ApiError('internal', 500, 'Something went wrong');
}

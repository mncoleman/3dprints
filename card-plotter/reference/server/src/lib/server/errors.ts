import "server-only";

/** Service-layer error carrying the HTTP status the API route should return. Routes turn it into a NextResponse. */
export class AppError extends Error {
  constructor(message: string, readonly status: number = 400) {
    super(message);
    this.name = "AppError";
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}

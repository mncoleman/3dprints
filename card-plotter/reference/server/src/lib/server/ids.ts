import "server-only";
import { AppError } from "@/lib/server/errors";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Throws a 400 for an id that is not a UUID, so Postgres never sees a bad cast (a 500). */
export function requireUuid(value: unknown, what = "id"): string {
  if (!isUuid(value)) throw new AppError(`That ${what} isn't valid`, 400);
  return value;
}

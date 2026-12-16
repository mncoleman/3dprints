import "server-only";
import { createHash, timingSafeEqual } from "crypto";

/** Timing-safe check of `Authorization: Bearer <CARDS_BRIDGE_TOKEN>`. Fails closed when unset. */
export function isBridgeAuthorized(request: Request): boolean {
  const secret = process.env.CARDS_BRIDGE_TOKEN;
  const header = request.headers.get("authorization") ?? "";
  const m = /^Bearer (.+)$/i.exec(header);
  if (!secret || secret.length < 16 || !m) return false;
  const a = createHash("sha256").update(secret).digest();
  const b = createHash("sha256").update(m[1]).digest();
  return timingSafeEqual(a, b);
}

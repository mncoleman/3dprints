import { NextResponse } from "next/server";
import { isBridgeAuthorized } from "@/lib/server/cards-bridge";
import { bridgePoll } from "@/lib/server/cards";
import { clampWaitMs } from "@/lib/cards";
import { isAppError } from "@/lib/server/errors";
import { isUuid } from "@/lib/server/ids";

export const dynamic = "force-dynamic";

// Public in proxy.ts; authenticated ONLY by the bearer token below.
export async function POST(request: Request) {
  if (!isBridgeAuthorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  const status = body && typeof body === "object" && body.printer_status && typeof body.printer_status === "object" && !Array.isArray(body.printer_status)
    ? (body.printer_status as Record<string, unknown>)
    : null;
  if (!status) return NextResponse.json({ error: "printer_status must be an object" }, { status: 400 });
  if (JSON.stringify(status).length > 20_000) return NextResponse.json({ error: "printer_status too large" }, { status: 413 });
  const c = body.calibration;
  const calibration =
    c && typeof c === "object" && !Array.isArray(c) && typeof c.session_id === "string" && isUuid(c.session_id) && typeof c.phase === "string"
      ? { session_id: c.session_id, phase: c.phase, message: typeof c.message === "string" ? c.message : "", x: typeof c.x === "number" ? c.x : null, y: typeof c.y === "number" ? c.y : null, acked_seq: typeof c.acked_seq === "number" ? c.acked_seq : 0, seen_seq: Number.isInteger(c.seen_seq) && c.seen_seq >= 0 ? c.seen_seq : 0 }
      : null;
  try {
    return NextResponse.json(await bridgePoll(status, calibration, { waitMs: clampWaitMs(body.wait_ms), signal: request.signal }), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (isAppError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}

import { NextResponse } from "next/server";
import { isBridgeAuthorized } from "@/lib/server/cards-bridge";
import { bridgeReport } from "@/lib/server/cards";
import { isAppError } from "@/lib/server/errors";
import { isUuid } from "@/lib/server/ids";

export const dynamic = "force-dynamic";

// Public in proxy.ts; authenticated ONLY by the bearer token below.
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!isBridgeAuthorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  if (!isUuid(id)) return NextResponse.json({ error: "Job not found" }, { status: 404 });
  const b = await request.json().catch(() => null);
  if (!b || typeof b !== "object" || typeof b.state !== "string") {
    return NextResponse.json({ error: "state is required" }, { status: 400 });
  }
  try {
    return NextResponse.json(
      await bridgeReport(id, { state: b.state, message: typeof b.message === "string" ? b.message : undefined, progress: b.progress }),
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (isAppError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}

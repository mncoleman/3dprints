import { NextResponse } from "next/server";
import { getOwnerOr403 } from "@/lib/admin";
import { isAppError } from "@/lib/server/errors";
import { getImageBytes } from "@/lib/server/cards-images";

export const dynamic = "force-dynamic";

// The grayscale working copy of one picture (see encodeRaster), only to its owner. Never cached: not by the
// browser and not by the service worker (NetworkOnly rule in src/app/sw.ts).
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const owner = await getOwnerOr403();
  if (owner instanceof NextResponse) return owner;
  try {
    const bytes = await getImageBytes(owner.actorId, (await params).id);
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(bytes.length),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (isAppError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}

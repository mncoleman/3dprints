import "server-only";
import { NextResponse } from "next/server";
import { getOwnerOr403 } from "@/lib/admin";
import { AppError, isAppError } from "@/lib/server/errors";

/**
 * Route wrapper for the owner-only Cards routes. /api/cards is in no proxy.ts app
 * list, so this guard is the whole boundary. Data belongs to the PERSON: actorId.
 */
export function cardsHandle<C = unknown>(
  run: (userId: string, request: Request, ctx: C) => Promise<unknown>,
  status = 200
) {
  return async (request: Request, ctx: C) => {
    const owner = await getOwnerOr403();
    if (owner instanceof NextResponse) return owner;
    try {
      const result = await run(owner.actorId, request, ctx);
      return NextResponse.json(result, { status, headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      if (isAppError(err)) return NextResponse.json({ error: err.message }, { status: err.status });
      throw err;
    }
  };
}

export type IdCtx = { params: Promise<{ id: string }> };

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AppError("Send a JSON object", 400);
  }
  return body as Record<string, unknown>;
}

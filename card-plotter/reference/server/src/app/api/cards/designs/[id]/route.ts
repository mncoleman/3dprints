import { cardsHandle, readJson, type IdCtx } from "@/lib/server/cards-http";
import { deleteDesign, getDesign, updateDesign } from "@/lib/server/cards";
import { designInput } from "@/lib/server/cards-input";
import { isUuid } from "@/lib/server/ids";
import { AppError } from "@/lib/server/errors";

export const dynamic = "force-dynamic";

async function id(ctx: IdCtx) {
  const { id } = await ctx.params;
  if (!isUuid(id)) throw new AppError("Design not found", 404);
  return id;
}

export const GET = cardsHandle<IdCtx>(async (userId, _r, ctx) => getDesign(userId, await id(ctx)));
export const PATCH = cardsHandle<IdCtx>(async (userId, request, ctx) =>
  updateDesign(userId, await id(ctx), designInput(await readJson(request)))
);
export const DELETE = cardsHandle<IdCtx>(async (userId, _r, ctx) => deleteDesign(userId, await id(ctx)));

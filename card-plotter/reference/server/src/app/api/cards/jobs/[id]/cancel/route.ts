import { cardsHandle, type IdCtx } from "@/lib/server/cards-http";
import { cancelJob } from "@/lib/server/cards";
import { isUuid } from "@/lib/server/ids";
import { AppError } from "@/lib/server/errors";

export const dynamic = "force-dynamic";

export const POST = cardsHandle<IdCtx>(async (userId, _r, ctx) => {
  const { id } = await ctx.params;
  if (!isUuid(id)) throw new AppError("Job not found", 404);
  return cancelJob(userId, id);
});

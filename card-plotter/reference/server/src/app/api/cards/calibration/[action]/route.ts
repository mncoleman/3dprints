import { cardsHandle, readJson } from "@/lib/server/cards-http";
import { calibrationAction } from "@/lib/server/cards-calibration";
import { AppError } from "@/lib/server/errors";

export const dynamic = "force-dynamic";

const ACTIONS = ["continue", "jog", "goto", "record", "save", "finish"];

// One owner-only route for every calibration button: continue, jog, goto, record, save, finish.
export const POST = cardsHandle<{ params: Promise<{ action: string }> }>(async (userId, request, ctx) => {
  const { action } = await ctx.params;
  if (!ACTIONS.includes(action)) throw new AppError("Unknown action", 404);
  const body = request.headers.get("content-length") === "0" ? {} : await readJson(request).catch(() => ({}));
  return calibrationAction(userId, action, body);
});

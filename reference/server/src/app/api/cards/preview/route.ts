import { cardsHandle, readJson } from "@/lib/server/cards-http";
import { previewDocs } from "@/lib/server/cards";
import { designInput } from "@/lib/server/cards-input";

export const dynamic = "force-dynamic";

/** Same layout the G-code is built from, for callers that cannot run it locally. */
export const POST = cardsHandle(async (userId, request) => previewDocs(userId, designInput(await readJson(request))));

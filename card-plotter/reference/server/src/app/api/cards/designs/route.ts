import { cardsHandle, readJson } from "@/lib/server/cards-http";
import { createDesign, listDesigns } from "@/lib/server/cards";
import { designInput } from "@/lib/server/cards-input";

export const dynamic = "force-dynamic";

export const GET = cardsHandle(async (userId) => listDesigns(userId));
export const POST = cardsHandle(async (userId, request) => createDesign(userId, designInput(await readJson(request))), 201);

import { cardsHandle } from "@/lib/server/cards-http";
import { bridgeStatus } from "@/lib/server/cards";

export const dynamic = "force-dynamic";

export const GET = cardsHandle(async (userId) => bridgeStatus(userId));

import { cardsHandle } from "@/lib/server/cards-http";
import { storeUpload } from "@/lib/server/cards-images";

export const dynamic = "force-dynamic";

// Upload one picture as the raw request body (PNG, JPEG or WebP, 8 MB at most). Only a small grayscale
// working copy is kept. Returns { id, w, h }.
export const POST = cardsHandle(async (userId, request) => storeUpload(userId, request), 201);

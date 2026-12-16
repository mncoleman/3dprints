import { cardsHandle, readJson } from "@/lib/server/cards-http";
import { createJob, listJobs } from "@/lib/server/cards";
import { jobInput } from "@/lib/server/cards-input";

export const dynamic = "force-dynamic";

export const GET = cardsHandle(async (userId) => listJobs(userId));
// The body is a design id or inline markdown + settings; G-code is generated here, never accepted.
export const POST = cardsHandle(async (userId, request) => createJob(userId, jobInput(await readJson(request))), 201);

import { cardsHandle, readJson } from "@/lib/server/cards-http";
import { calibrationState, startCalibration } from "@/lib/server/cards-calibration";
import { AppError } from "@/lib/server/errors";

export const dynamic = "force-dynamic";

export const GET = cardsHandle(async (userId) => calibrationState(userId));

/** Start a calibration session. Body: { settings?: { pen_dx, pen_dy, pen_set_z, probe_x, probe_y, z_travel } }. */
export const POST = cardsHandle(async (userId, request) => {
  const b = await readJson(request);
  if (b.settings !== undefined && (!b.settings || typeof b.settings !== "object" || Array.isArray(b.settings))) {
    throw new AppError("settings must be an object", 400);
  }
  return startCalibration(userId, { settings: b.settings as Record<string, unknown> | undefined });
}, 201);

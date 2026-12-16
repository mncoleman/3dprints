import "server-only";
import { db } from "@/lib/db";
import { AppError } from "@/lib/server/errors";
import { buildCardGcode, previewCard, sanitizeImages, sanitizeSettings } from "@/lib/cards";
import { assertOwnImages, imageIds, loadRasters } from "@/lib/server/cards-images";
import type { CardDoc } from "@/lib/cards";
import { bridgeCalibration, bridgeCalibrationWait, savedCalibration, withSavedCalibration } from "@/lib/server/cards-calibration";
import type { CalibrationReport } from "@/lib/server/cards-calibration";

// Cards app service layer (owner-only). Every query filters by user_id; there is
// no RLS. G-code is only ever produced here, from markdown, by the shared library;
// a client never supplies G-code.

export const MAX_MARKDOWN = 8000;

export interface DesignInput {
  title?: string;
  front?: string;
  back?: string | null;
  /** Pictures on each side (unchecked input; sanitizeImages cleans it). Absent = unchanged on update. */
  front_images?: unknown;
  back_images?: unknown;
  settings?: Record<string, unknown>;
}

const DESIGN_COLS = "id, title, doc, doc_back, settings, created_at, updated_at";

function doc(md: unknown, images?: unknown): CardDoc {
  if (typeof md !== "string") throw new AppError("Text is required", 400);
  if (md.length > MAX_MARKDOWN) throw new AppError("That is too much text for one card", 400);
  const imgs = sanitizeImages(images);
  return imgs.length ? { markdown: md, images: imgs } : { markdown: md };
}

export async function listDesigns(userId: string) {
  const { rows } = await db.query(
    `select ${DESIGN_COLS} from card_designs where user_id = $1 order by updated_at desc limit 200`,
    [userId]
  );
  return rows;
}

export async function getDesign(userId: string, id: string) {
  const { rows } = await db.query(`select ${DESIGN_COLS} from card_designs where id = $1 and user_id = $2`, [id, userId]);
  if (!rows[0]) throw new AppError("Design not found", 404);
  return rows[0];
}

export async function createDesign(userId: string, input: DesignInput) {
  const title = (input.title ?? "").trim().slice(0, 200) || "Untitled card";
  const front = doc(input.front ?? "", input.front_images);
  const back = input.back == null ? null : doc(input.back, input.back_images);
  await assertOwnImages(userId, back ? [front, back] : [front]);
  const { rows } = await db.query(
    `insert into card_designs (user_id, title, doc, doc_back, settings)
     values ($1, $2, $3, $4, $5) returning ${DESIGN_COLS}`,
    [
      userId,
      title,
      JSON.stringify(front),
      back ? JSON.stringify(back) : null,
      JSON.stringify(sanitizeSettings(input.settings)),
    ]
  );
  return rows[0];
}

/** Column whitelist: only these fields can be patched. */
export async function updateDesign(userId: string, id: string, input: DesignInput & { clear_back?: boolean }) {
  const sets: string[] = [];
  const vals: unknown[] = [];
  const add = (col: string, v: unknown) => {
    vals.push(v);
    sets.push(`${col} = $${vals.length}`);
  };
  if (input.title !== undefined) add("title", input.title.trim().slice(0, 200) || "Untitled card");
  // A side's text and pictures are one jsonb value: sending either rewrites it, keeping the other as saved.
  const touched: CardDoc[] = [];
  const current = input.front !== undefined || input.front_images !== undefined || input.back !== undefined || input.back_images !== undefined
    ? await getDesign(userId, id)
    : null;
  if (current && (input.front !== undefined || input.front_images !== undefined)) {
    const d = doc(input.front ?? current.doc.markdown, input.front_images ?? current.doc.images);
    touched.push(d);
    add("doc", JSON.stringify(d));
  }
  if (current && (input.back !== undefined || input.back_images !== undefined)) {
    if (input.back === null) add("doc_back", null);
    else {
      const d = doc(input.back ?? current.doc_back?.markdown ?? "", input.back_images ?? current.doc_back?.images);
      touched.push(d);
      add("doc_back", JSON.stringify(d));
    }
  }
  await assertOwnImages(userId, touched);
  if (input.settings !== undefined) add("settings", JSON.stringify(sanitizeSettings(input.settings)));
  if (!sets.length) return getDesign(userId, id);
  vals.push(id, userId);
  const { rows } = await db.query(
    `update card_designs set ${sets.join(", ")} where id = $${vals.length - 1} and user_id = $${vals.length} returning ${DESIGN_COLS}`,
    vals
  );
  if (!rows[0]) throw new AppError("Design not found", 404);
  return rows[0];
}

export async function deleteDesign(userId: string, id: string) {
  const { rowCount } = await db.query(`delete from card_designs where id = $1 and user_id = $2`, [id, userId]);
  if (!rowCount) throw new AppError("Design not found", 404);
  return { ok: true };
}

/** Live preview for the editor: the same layout the G-code is built from. */
export async function previewDocs(userId: string, input: DesignInput) {
  const docs = [doc(input.front ?? "", input.front_images), ...(input.back == null ? [] : [doc(input.back, input.back_images)])];
  return previewCard(docs, input.settings, await loadRasters(userId, imageIds(docs)));
}

export interface JobInput extends DesignInput {
  design_id?: string;
}

/** Build G-code on the server from a saved design or from inline markdown, and queue it. */
export async function createJob(userId: string, input: JobInput) {
  let title = input.title?.trim() || "";
  let front: CardDoc;
  let back: CardDoc | null;
  let settings: Record<string, unknown> | undefined;
  let designId: string | null = null;
  if (input.design_id) {
    const d = await getDesign(userId, input.design_id);
    designId = d.id;
    front = doc(d.doc.markdown, d.doc.images);
    back = d.doc_back ? doc(d.doc_back.markdown, d.doc_back.images) : null;
    settings = d.settings;
    title = title || d.title;
  } else {
    front = doc(input.front ?? "", input.front_images);
    back = input.back == null ? null : doc(input.back, input.back_images);
    settings = input.settings;
  }
  const docs = back ? [front, back] : [front];
  // Only this user's pictures are loaded; one that is missing or not theirs fails the build below.
  const rasters = await loadRasters(userId, imageIds(docs));
  let built;
  try {
    // The saved calibration (card position + the pen offset it was measured with) overrides the design's.
    built = buildCardGcode(docs, await withSavedCalibration(userId, settings), { rasters });
  } catch (e) {
    throw new AppError(e instanceof Error ? e.message : "Could not build the card", 422);
  }
  if (!title) title = (front.markdown.match(/[^\s#*\-\d.][^\n]*/)?.[0] ?? (front.images?.length ? "Picture card" : "Card")).trim().slice(0, 80) || "Card";
  const { rows } = await db.query(
    `insert into card_jobs (user_id, design_id, title, gcode, sides) values ($1, $2, $3, $4, $5)
     returning id, title, sides, state, message, progress, created_at, updated_at`,
    [userId, designId, title, built.gcode, built.sides]
  );
  return { ...rows[0], estimated_minutes: built.estimatedMinutes };
}

export async function listJobs(userId: string) {
  const { rows } = await db.query(
    `select id, design_id, title, sides, state, message, progress, created_at, updated_at
       from card_jobs where user_id = $1 order by created_at desc limit 30`,
    [userId]
  );
  return rows;
}

const BRIDGE_STALE_MS = 2 * 60_000;

export async function cancelJob(userId: string, id: string) {
  const { rows } = await db.query(`select state from card_jobs where id = $1 and user_id = $2`, [id, userId]);
  const state = rows[0]?.state as string | undefined;
  if (!state) throw new AppError("Job not found", 404);
  if (["done", "failed", "cancelled"].includes(state)) throw new AppError("That job is already finished", 409);
  const seen = await db.query(`select last_seen_at from card_bridge where user_id = $1`, [userId]);
  const last = seen.rows[0]?.last_seen_at ? new Date(seen.rows[0].last_seen_at).getTime() : 0;
  const bridgeAway = Date.now() - last > BRIDGE_STALE_MS;
  // Not started on the printer yet, or nobody is listening: cancel outright.
  const direct = state === "queued" || state === "claimed" || state === "uploading" || bridgeAway;
  const { rows: out } = await db.query(
    `update card_jobs
        set state = case when $3 then 'cancelled' else state end,
            message = case when $3 then 'Cancelled' else 'Stopping...' end,
            pending_command = case when $4 then 'stop' else null end
      where id = $1 and user_id = $2 and state not in ('done', 'failed', 'cancelled')
      returning id, title, sides, state, message, progress, created_at, updated_at`,
    [id, userId, direct, state !== "queued"]
  );
  if (!out[0]) throw new AppError("That job is already finished", 409);
  return out[0];
}

export async function bridgeStatus(userId: string) {
  const { rows } = await db.query(`select last_seen_at, printer_status from card_bridge where user_id = $1`, [userId]);
  const r = rows[0];
  const last = r?.last_seen_at ? new Date(r.last_seen_at).getTime() : null;
  return {
    online: last !== null && Date.now() - last < 30_000,
    last_seen_at: r?.last_seen_at ?? null,
    printer_status: r?.printer_status ?? null,
  };
}

// ------------------------------------------------------------------ bridge

/** The bridge acts as one user: CARDS_OWNER_ID, the users.id that owns the designs, jobs and calibration. */
export async function bridgeOwnerId(): Promise<string> {
  const id = process.env.CARDS_OWNER_ID;
  if (!id) throw new AppError("CARDS_OWNER_ID is not set", 500);
  return id;
}

export interface BridgePollResult {
  job: { id: string; title: string; gcode: string; sides: number } | null;
  commands: { action: "pause" | "resume" | "stop"; job_id: string }[];
  /** The open calibration session (the bridge polls fast while this is set), or null. */
  calibration: Awaited<ReturnType<typeof bridgeCalibration>>;
  /** The saved card position; the bridge uses it for its safety window instead of its env values. */
  card_position: { card_cx: number; card_cy: number; pen_dx: number; pen_dy: number } | null;
  /** This server can hold a poll open for `wait_ms`; a bridge that asked for it must not re-poll in a tight loop without it. */
  long_poll: true;
}

const ACTIVE = ["claimed", "uploading", "printing", "paused"];

export async function bridgePoll(
  printerStatus: Record<string, unknown>,
  calibrationReport: CalibrationReport | null = null,
  hold: { waitMs: number; signal?: AbortSignal } = { waitMs: 0 }
): Promise<BridgePollResult> {
  const userId = await bridgeOwnerId();
  await db.query(
    `insert into card_bridge (user_id, last_seen_at, printer_status) values ($1, now(), $2)
     on conflict (user_id) do update set last_seen_at = now(), printer_status = excluded.printer_status`,
    [userId, JSON.stringify(printerStatus)]
  );
  const { rows: cmds } = await db.query(
    `update card_jobs set pending_command = null
      where user_id = $1 and pending_command is not null
      returning id, pending_command`,
    [userId]
  );
  // A job the bridge stopped reporting on (bridge restarted, printer went idle after a stop) would block
  // the queue and calibration forever. Two hours of silence is far past any card.
  await db.query(
    `update card_jobs set state = 'failed', message = 'No word from the printer for 2 hours'
      where user_id = $1 and state = any($2) and updated_at < now() - interval '2 hours'`,
    [userId, ACTIVE]
  );
  let calibration = await bridgeCalibration(userId, calibrationReport);
  // Held poll: the bridge is idle inside an open session, so answer when something arrives instead of making it
  // ask again every 0.7 s. Not when a pause/resume/stop is being handed over.
  if (calibration && hold.waitMs > 0 && cmds.length === 0) {
    calibration = await bridgeCalibrationWait(userId, calibration, calibrationReport?.seen_seq ?? 0, hold.waitMs, hold.signal);
  }
  const saved = await savedCalibration(userId);
  // One job at a time: do not hand out a second while one is in flight, or while a calibration session has the head.
  const { rows } = calibration ? { rows: [] } : await db.query(
    `update card_jobs set state = 'claimed', message = 'Picked up by the printer bridge', progress = 0
      where id = (
        select id from card_jobs
         where user_id = $1 and state = 'queued'
           and not exists (select 1 from card_jobs a where a.user_id = $1 and a.state = any($2))
         order by created_at
         for update skip locked
         limit 1)
      returning id, title, gcode, sides`,
    [userId, ACTIVE]
  );
  return {
    job: rows[0] ?? null,
    commands: cmds.map((c) => ({ action: c.pending_command, job_id: c.id })),
    calibration,
    card_position: saved ? { card_cx: saved.card_cx, card_cy: saved.card_cy, pen_dx: saved.pen_dx, pen_dy: saved.pen_dy } : null,
    long_poll: true,
  };
}

export const BRIDGE_STATES = ["claimed", "uploading", "printing", "paused", "done", "failed", "cancelled"] as const;

export async function bridgeReport(
  jobId: string,
  body: { state: string; message?: string; progress?: number }
) {
  const userId = await bridgeOwnerId();
  if (!(BRIDGE_STATES as readonly string[]).includes(body.state)) throw new AppError("Unknown state", 400);
  const progress =
    body.progress === undefined ? null : Math.min(100, Math.max(0, Math.round(Number(body.progress) || 0)));
  const message = typeof body.message === "string" ? body.message.slice(0, 500) : null;
  const { rows } = await db.query(
    `update card_jobs
        set state = $3,
            message = coalesce($4, message),
            progress = case when $3 = 'done' then 100 else coalesce($5, progress) end
      where id = $1 and user_id = $2 and state not in ('done', 'failed', 'cancelled', 'queued')
      returning id, state, progress`,
    [jobId, userId, body.state, message, progress]
  );
  if (rows[0]) return rows[0];
  // Already finished (for example cancelled from the web UI): acknowledge so the bridge stops retrying.
  const cur = await db.query(`select id, state, progress from card_jobs where id = $1 and user_id = $2`, [jobId, userId]);
  if (!cur.rows[0]) throw new AppError("Job not found", 404);
  return { ...cur.rows[0], ignored: true };
}

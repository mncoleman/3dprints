import "server-only";
import { db } from "@/lib/db";
import { AppError } from "@/lib/server/errors";
import { cornersToCard, expectedCorner, hasUnseenCommand, jogDelta, jogZ, penTip, sanitizeSettings, DEFAULT_SETTINGS, JOG_STEPS, Wakeups } from "@/lib/cards";
import type { Corner, Dir, Pt2 } from "@/lib/cards";

// Jog-to-calibrate service (owner-only from the UI side; the bridge side is bearer-authed in the routes).
// The phone queues commands; the Pi bridge polls every ~0.7 s during a session, executes them in order and
// reports the nozzle position. The pen tip is nozzle + pen offset (see src/lib/cards/calibration.ts).

const OPEN = ["queued", "homing", "awaiting_pen", "moving", "ready", "parking"] as const;
const BRIDGE_PHASES = ["homing", "awaiting_pen", "moving", "ready", "parking", "finished", "failed"];
const STALE_MS = 2 * 60_000;
const MAX_PENDING = 200;
/** How often a held poll re-reads the database, in case a change came from another process. */
const RECHECK_MS = 1000;

// Taps wake the bridge's held poll through this (one Node process; same globalThis trick as the db pool).
const g = globalThis as unknown as { cardsWakeups?: Wakeups };
const wakeups = (g.cardsWakeups ??= new Wakeups());

export interface SavedCalibration {
  card_cx: number;
  card_cy: number;
  pen_dx: number;
  pen_dy: number;
  measured_w: number | null;
  measured_h: number | null;
  /** Probe point and pen height in force when the pen was set; null before migration 054. */
  probe_x: number | null;
  probe_y: number | null;
  pen_set_z: number | null;
  updated_at: string;
}

const SESSION_COLS =
  "id, state, message, params, nozzle_x, nozzle_y, corner_fl, corner_br, next_seq, acked_seq, created_at, updated_at";

export async function savedCalibration(userId: string): Promise<SavedCalibration | null> {
  const { rows } = await db.query(
    `select card_cx, card_cy, pen_dx, pen_dy, measured_w, measured_h, probe_x, probe_y, pen_set_z, updated_at
       from card_calibration where user_id = $1`,
    [userId]
  );
  return rows[0] ?? null;
}

/**
 * Settings that drive the machine are pinned on the server, whatever a design or client sends:
 * "tower" homing is untested on the A1 (a wrong tower height would drive the nozzle into the guard),
 * and the Z probe point must stay on the flat guard where the placement puts it.
 */
export function machineSafe(settings?: Record<string, unknown>): Record<string, unknown> {
  return { ...(settings ?? {}), homing_mode: "manual", probe_x: DEFAULT_SETTINGS.probe_x, probe_y: DEFAULT_SETTINGS.probe_y, pen_pause: true };
}

/** Saved card position and the pen offset it was measured with win over whatever a design carries. */
export async function withSavedCalibration(userId: string, settings?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const c = await savedCalibration(userId);
  if (!c) return machineSafe(settings);
  const out = machineSafe({ ...(settings ?? {}), card_cx: c.card_cx, card_cy: c.card_cy, pen_dx: c.pen_dx, pen_dy: c.pen_dy });
  // The pen was set touching the card during this calibration, against Z0 from the same probe point: draw at that
  // height with no pause. A calibration from another probe point (or before 054) has no usable height: pause.
  if (c.pen_set_z != null && c.probe_x === DEFAULT_SETTINGS.probe_x && c.probe_y === DEFAULT_SETTINGS.probe_y) {
    out.pen_set_z = c.pen_set_z;
    out.pen_pause = false;
  }
  return out;
}

/** A session nobody has touched for two minutes is the bridge being gone: close it so a new one can start. */
async function expireStale(userId: string) {
  await db.query(
    `update card_calibration_sessions set state = 'failed', message = 'Lost contact with the printer bridge'
      where user_id = $1 and state = any($2) and updated_at < now() - ($3 || ' milliseconds')::interval`,
    [userId, OPEN, String(STALE_MS)]
  );
}

async function openSession(userId: string) {
  await expireStale(userId);
  const { rows } = await db.query(
    `select ${SESSION_COLS} from card_calibration_sessions where user_id = $1 and state = any($2)`,
    [userId, OPEN]
  );
  return rows[0] ?? null;
}

type SessionRow = NonNullable<Awaited<ReturnType<typeof openSession>>>;

function view(r: SessionRow) {
  const pen = { pen_dx: r.params.pen_dx as number, pen_dy: r.params.pen_dy as number };
  const nozzle = r.nozzle_x === null || r.nozzle_y === null ? null : { x: r.nozzle_x as number, y: r.nozzle_y as number };
  let measured = null;
  let measure_error: string | null = null;
  if (r.corner_fl && r.corner_br) {
    try {
      measured = cornersToCard(r.corner_fl, r.corner_br, { card_w: r.params.card_w, card_h: r.params.card_h });
    } catch (e) {
      measure_error = e instanceof Error ? e.message : "Could not measure the card";
    }
  }
  return {
    id: r.id as string,
    state: r.state as string,
    message: r.message as string | null,
    pen_tip: nozzle ? penTip(nozzle, pen) : null,
    pending: r.next_seq - 1 - r.acked_seq,
    corner_fl: r.corner_fl as Pt2 | null,
    corner_br: r.corner_br as Pt2 | null,
    measured,
    measure_error,
    expected: { fl: expectedCorner("fl", r.params), br: expectedCorner("br", r.params) },
    card_w: r.params.card_w as number,
    card_h: r.params.card_h as number,
  };
}

export async function calibrationState(userId: string) {
  const [saved, row, bridge] = await Promise.all([
    savedCalibration(userId),
    openSession(userId),
    db.query(`select last_seen_at from card_bridge where user_id = $1`, [userId]),
  ]);
  const last = bridge.rows[0]?.last_seen_at ? new Date(bridge.rows[0].last_seen_at).getTime() : 0;
  // A session that just failed (printer busy, refused by the safety checks, bridge lost) would otherwise vanish silently.
  let last_failure: string | null = null;
  if (!row) {
    const f = await db.query(
      `select state, message from card_calibration_sessions where user_id = $1 order by created_at desc limit 1`,
      [userId]
    );
    const recent = await db.query(
      `select 1 from card_calibration_sessions where user_id = $1 and state = 'failed' and updated_at > now() - interval '10 minutes'
         and created_at = (select max(created_at) from card_calibration_sessions where user_id = $1)`,
      [userId]
    );
    if (f.rows[0]?.state === "failed" && recent.rowCount) last_failure = f.rows[0].message ?? "The calibration stopped";
  }
  return { saved, session: row ? view(row) : null, bridge_online: Date.now() - last < 30_000, last_failure };
}

export interface StartInput {
  settings?: Record<string, unknown>;
}

export async function startCalibration(userId: string, input: StartInput) {
  if (await openSession(userId)) throw new AppError("A calibration is already running", 409);
  const bridge = await db.query(`select last_seen_at from card_bridge where user_id = $1`, [userId]);
  const last = bridge.rows[0]?.last_seen_at ? new Date(bridge.rows[0].last_seen_at).getTime() : 0;
  if (Date.now() - last > 30_000) throw new AppError("The printer bridge is offline", 409);
  const busy = await db.query(
    `select 1 from card_jobs where user_id = $1 and state in ('claimed', 'uploading', 'printing', 'paused') limit 1`,
    [userId]
  );
  if (busy.rowCount) throw new AppError("A card is being written. Wait for it to finish", 409);

  // Pen offset: what the editor currently has. The card centre we aim at is the saved one if there is one.
  const saved = await savedCalibration(userId);
  const s = sanitizeSettings(machineSafe(saved ? { ...(input.settings ?? {}), card_cx: saved.card_cx, card_cy: saved.card_cy } : input.settings));
  const params = {
    pen_dx: s.pen_dx,
    pen_dy: s.pen_dy,
    probe_x: s.probe_x,
    probe_y: s.probe_y,
    z_travel: s.z_travel,
    pen_set_z: s.pen_set_z,
    cal_z: jogZ(s),
    card_cx: s.card_cx,
    card_cy: s.card_cy,
    card_w: s.card_w,
    card_h: s.card_h,
  };
  try {
    const { rows } = await db.query(
      `insert into card_calibration_sessions (user_id, params, message) values ($1, $2, 'Waiting for the printer bridge')
       returning ${SESSION_COLS}`,
      [userId, JSON.stringify(params)]
    );
    return view(rows[0]);
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new AppError("A calibration is already running", 409);
    throw e;
  }
}

const num = (v: unknown, name: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new AppError(`${name} must be a number`, 400);
  return v;
};

type Cmd = { kind: "jog"; dx: number; dy: number } | { kind: "goto"; x: number; y: number } | { kind: "continue" } | { kind: "finish" };

/** Appends a command to the session's queue atomically (the seq counter and the insert are one statement). */
async function enqueue(userId: string, sessionId: string, states: readonly string[], c: Cmd) {
  const v = c as Record<string, number | string | undefined>;
  const { rows } = await db.query(
    `with s as (
       update card_calibration_sessions set next_seq = next_seq + 1
        where id = $1 and user_id = $2 and state = any($3) and next_seq - 1 - acked_seq < $4
        returning next_seq - 1 as seq)
     insert into card_calibration_commands (session_id, seq, kind, dx, dy, x, y)
     select $1::uuid, seq, $5::text, $6::float8, $7::float8, $8::float8, $9::float8 from s returning seq`,
    [sessionId, userId, states, MAX_PENDING, c.kind, v.dx ?? null, v.dy ?? null, v.x ?? null, v.y ?? null]
  );
  if (rows.length > 0) wakeups.notify(userId);
  return rows.length > 0;
}

const WAIT: Record<string, string> = {
  queued: "The printer has not started yet",
  homing: "The printer is still homing",
  awaiting_pen: "Set the pen and press Continue first",
  moving: "The head is still moving",
  parking: "The head is parking",
};

export async function calibrationAction(userId: string, action: string, body: Record<string, unknown>) {
  const s = await openSession(userId);
  if (!s) {
    // Saving after the session ended is not possible: the corners live in the session.
    throw new AppError("There is no calibration running. Start one first", 409);
  }
  const need = (states: readonly string[], then: string) => {
    if (!states.includes(s.state)) throw new AppError(WAIT[s.state] ?? then, 409);
  };

  switch (action) {
    case "continue": {
      need(["awaiting_pen"], "The pen step is not waiting");
      if (!(await enqueue(userId, s.id, ["awaiting_pen"], { kind: "continue" }))) throw new AppError("Try again", 409);
      break;
    }
    case "jog": {
      need(["ready"], "Not ready to jog");
      const dir = body.dir as Dir;
      if (!["left", "right", "front", "back"].includes(dir)) throw new AppError("Unknown direction", 400);
      const step = num(body.step, "step");
      if (!(JOG_STEPS as readonly number[]).includes(step)) throw new AppError("Step must be 10, 1 or 0.1 mm", 400);
      const { dx, dy } = jogDelta(dir, step);
      if (!(await enqueue(userId, s.id, ["ready"], { kind: "jog", dx, dy }))) {
        throw new AppError("Too many moves waiting. Let the head catch up", 429);
      }
      break;
    }
    case "goto": {
      need(["ready"], "Not ready to move");
      const corner = body.corner as Corner;
      if (corner !== "fl" && corner !== "br") throw new AppError("Unknown corner", 400);
      const target: Pt2 | null = corner === "fl" ? s.corner_fl : s.corner_br;
      if (!target) throw new AppError("Record that corner first", 409);
      if (!(await enqueue(userId, s.id, ["ready"], { kind: "goto", x: target.x, y: target.y }))) {
        throw new AppError("Too many moves waiting. Let the head catch up", 429);
      }
      break;
    }
    case "record": {
      need(["ready"], "Not ready to record");
      const corner = body.corner as Corner;
      if (corner !== "fl" && corner !== "br") throw new AppError("Unknown corner", 400);
      if (s.nozzle_x === null || s.nozzle_y === null) throw new AppError("The printer has not reported a position yet", 409);
      if (s.next_seq - 1 > s.acked_seq) throw new AppError("The head is still moving. Wait for it to stop, then record", 409);
      const tip = penTip({ x: s.nozzle_x, y: s.nozzle_y }, s.params);
      await db.query(
        `update card_calibration_sessions set ${corner === "fl" ? "corner_fl" : "corner_br"} = $2 where id = $1`,
        [s.id, JSON.stringify(tip)]
      );
      break;
    }
    case "save": {
      if (!s.corner_fl || !s.corner_br) throw new AppError("Record both corners first", 409);
      let m;
      try {
        m = cornersToCard(s.corner_fl, s.corner_br, { card_w: s.params.card_w, card_h: s.params.card_h });
      } catch (e) {
        throw new AppError(e instanceof Error ? e.message : "Could not measure the card", 422);
      }
      // Run through the same clamps every design goes through.
      const c = sanitizeSettings({ card_cx: m.card_cx, card_cy: m.card_cy });
      await db.query(
        `insert into card_calibration (user_id, card_cx, card_cy, pen_dx, pen_dy, measured_w, measured_h, probe_x, probe_y, pen_set_z)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         on conflict (user_id) do update set card_cx = excluded.card_cx, card_cy = excluded.card_cy,
           pen_dx = excluded.pen_dx, pen_dy = excluded.pen_dy,
           measured_w = excluded.measured_w, measured_h = excluded.measured_h,
           probe_x = excluded.probe_x, probe_y = excluded.probe_y, pen_set_z = excluded.pen_set_z`,
        [userId, c.card_cx, c.card_cy, s.params.pen_dx, s.params.pen_dy, m.width, m.height,
          s.params.probe_x, s.params.probe_y, s.params.pen_set_z]
      );
      // Queued cards were built for the old position: the bridge would check them against the new one.
      await db.query(
        `update card_jobs set state = 'cancelled', message = 'Card position changed. Send this card again'
          where user_id = $1 and state = 'queued'`,
        [userId]
      );
      break;
    }
    case "finish": {
      if (s.state === "queued") {
        await db.query(`update card_calibration_sessions set state = 'cancelled', message = 'Cancelled' where id = $1`, [s.id]);
        wakeups.notify(userId);
      } else if (s.state !== "parking") {
        // The bridge parks the head and ends the session; if it is mid-move the finish waits its turn.
        if (!(await enqueue(userId, s.id, OPEN, { kind: "finish" }))) throw new AppError("Try again", 409);
      }
      break;
    }
    default:
      throw new AppError("Unknown action", 404);
  }
  return calibrationState(userId);
}

// ------------------------------------------------------------------ bridge

export interface CalibrationReport {
  session_id: string;
  phase: string;
  message: string;
  x: number | null;
  y: number | null;
  acked_seq: number;
  /** Highest command seq the bridge has received; a held poll only wakes for commands above it. */
  seen_seq?: number;
}

/** Reads the bridge's report (if any) and returns the open session for the poll reply. */
export async function bridgeCalibration(userId: string, report: CalibrationReport | null) {
  if (report) {
    const phase = BRIDGE_PHASES.includes(report.phase) ? report.phase : null;
    if (phase) {
      const x = typeof report.x === "number" && Number.isFinite(report.x) ? report.x : null;
      const y = typeof report.y === "number" && Number.isFinite(report.y) ? report.y : null;
      const acked = Number.isInteger(report.acked_seq) && report.acked_seq >= 0 ? report.acked_seq : 0;
      await db.query(
        `update card_calibration_sessions
            set state = $3, message = $4,
                nozzle_x = coalesce($5, nozzle_x), nozzle_y = coalesce($6, nozzle_y),
                acked_seq = greatest(acked_seq, $7)
          where id = $1 and user_id = $2 and state = any($8)`,
        [report.session_id, userId, phase, String(report.message ?? "").slice(0, 300) || null, x, y, acked, OPEN]
      );
      await db.query(
        `delete from card_calibration_commands c using card_calibration_sessions s
          where c.session_id = s.id and s.id = $1 and c.seq <= s.acked_seq`,
        [report.session_id]
      );
    }
  }
  const { rows } = await db.query(
    `select id, state, params, acked_seq from card_calibration_sessions where user_id = $1 and state = any($2)`,
    [userId, OPEN]
  );
  const s = rows[0];
  if (!s) return null;
  const { rows: cmds } = await db.query(
    `select seq, kind, dx, dy, x, y from card_calibration_commands where session_id = $1 and seq > $2 order by seq limit 500`,
    [s.id, s.acked_seq]
  );
  return { session_id: s.id as string, state: s.state as string, params: s.params, commands: cmds, acked_seq: s.acked_seq as number };
}

/**
 * Holds a poll open while the session has nothing new for the bridge. Returns as soon as a command above
 * `seenSeq` arrives, the session closes, `waitMs` runs out or the bridge hangs up. Never holds a pool
 * connection across the wait: each re-read is one short query pair.
 */
export async function bridgeCalibrationWait(
  userId: string,
  current: Awaited<ReturnType<typeof bridgeCalibration>>,
  seenSeq: number,
  waitMs: number,
  signal?: AbortSignal
): Promise<Awaited<ReturnType<typeof bridgeCalibration>>> {
  if (!current || waitMs <= 0) return current;
  const sub = wakeups.subscribe(userId);
  const deadline = Date.now() + waitMs;
  try {
    for (;;) {
      // Read AFTER subscribing: a tap that landed between `current` being read and now is seen here, and one that lands
      // after this read sets the subscription's flag, so wait() returns at once.
      const cal = await bridgeCalibration(userId, null);
      if (!cal || hasUnseenCommand(cal.commands, cal.acked_seq, seenSeq)) return cal;
      const left = deadline - Date.now();
      if (left <= 0 || signal?.aborted) return cal;
      await sub.wait(Math.min(left, RECHECK_MS), signal);
      if (signal?.aborted) return cal;
    }
  } finally {
    sub.close();
  }
}

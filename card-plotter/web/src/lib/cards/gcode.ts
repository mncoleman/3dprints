import { sanitizeSettings, type CardSettings } from "./settings";
import type { Pt, Stroke } from "./types";

/**
 * Pen-plotter G-code for a Bambu Lab A1 with a pen hanging beside the nozzle.
 *
 * Safety contract (a print bridge can re-validate every point of it):
 *  - bed coordinates in mm, origin front-left, Y toward the rear
 *  - only the heater-off lines `M104 S0` and `M140 S0` touch temperatures and only `M106 P1 S0` (fan off) a fan;
 *    never E moves, M109, M190, other M106, M620/M621, T commands or G29
 *  - no Z below min_z (>= 3 mm) and no negative Z, ever
 *  - every pen-down XY is inside the card rectangle; anything else throws
 *  - G92 appears only in "tower" homing mode (EXPERIMENTAL, untested on the A1)
 */

export interface BuiltGcode {
  gcode: string;
  sides: number;
  /** Estimated print time in whole minutes. */
  estimatedMinutes: number;
  settings: CardSettings;
}

const EPS = 1e-6;
const BED = 256;

function f(n: number): string {
  return Number(n.toFixed(3)).toString();
}

// Park at the rear right, clear of the holder and its clips (and of the old guard's homing tower): at the rear
// centre the hanging pen tip (Y = 256 + pen_dy, below the tower top at z_travel) sat a few mm from its front face.
export const PARK_X = 220;
export const PARK_Y = 256;

export function buildGcode(sides: Stroke[][], input?: Partial<CardSettings>): BuiltGcode {
  if (sides.length < 1 || sides.length > 2) throw new Error("A card has one or two sides");
  const s = sanitizeSettings(input);
  const cardLeft = s.card_cx - s.card_w / 2;
  const cardTop = s.card_cy + s.card_h / 2; // top edge of the card = toward the printer's rear

  // Card mm -> nozzle bed coords (pen XY minus the pen offset).
  const toNozzle = (p: Pt): Pt => {
    const [cx, cy] = p;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) throw new Error("Stroke point is not a number");
    if (cx < -EPS || cx > s.card_w + EPS || cy < -EPS || cy > s.card_h + EPS) {
      throw new Error(`Pen-down point (${f(cx)}, ${f(cy)}) is outside the ${s.card_w} x ${s.card_h} mm card`);
    }
    const nx = cardLeft + cx - s.pen_dx;
    const ny = cardTop - cy - s.pen_dy;
    if (nx < 0 || nx > BED || ny < 0 || ny > BED) {
      throw new Error(`Nozzle position (${f(nx)}, ${f(ny)}) is off the bed; check card position and pen offset`);
    }
    return [nx, ny];
  };

  const F_DRAW = Math.round(s.draw_speed * 60);
  const F_TRAVEL = Math.round(s.travel_speed * 60);
  const F_Z = Math.round(s.z_speed * 60);

  const clean = (side: Stroke[]): Stroke[] =>
    side
      .map((st) => st.filter((p, i) => i === 0 || p[0] !== st[i - 1][0] || p[1] !== st[i - 1][1]))
      .filter((st) => st.length > 0);
  const prepared = sides.map(clean);

  // ---- time estimate (drives the M73 progress lines)
  const zPerStroke = (2 * (s.z_up - s.z_down)) / s.z_speed + 2 * 0.3;
  let total = 90; // homing, probing, warm-up moves
  const marks: number[][] = prepared.map(() => []);
  prepared.forEach((side, si) => {
    let at: Pt | null = null;
    side.forEach((st) => {
      const a = toNozzle(st[0]);
      total += (at ? Math.hypot(a[0] - at[0], a[1] - at[1]) / s.travel_speed : 10) + zPerStroke;
      marks[si].push(total);
      for (let i = 1; i < st.length; i++) {
        const b = toNozzle(st[i]);
        const p = toNozzle(st[i - 1]);
        total += Math.hypot(b[0] - p[0], b[1] - p[1]) / s.draw_speed;
      }
      at = toNozzle(st[st.length - 1]);
    });
    if (si === 0 && prepared.length === 2) total += 20;
  });
  const minutesLeft = (t: number) => Math.max(0, Math.ceil((total - t) / 60));

  const out: string[] = [];
  const L = (line: string) => out.push(line);

  // ---- header
  L("; cards-plotter v1");
  L("M1002 gcode_claim_action : 2");
  L("G21");
  L("G90");
  L("M104 S0");
  L("M140 S0");
  L("M204 S2000");
  L("M106 P1 S0 ; part fan off: nothing to cool");
  L("G29.2 S0 ; bed mesh compensation off: Z is set by one touch, the plane stays flat");
  L("G91");
  L("G1 Z20 F600 ; lift before homing XY so the hanging pen clears everything");
  L("G90");
  L("G28 X Y");
  L("G91");
  L("G1 Z5 F600");
  L("G90");
  if (s.homing_mode === "tower") {
    // EXPERIMENTAL: untested on the A1. Probes on the homing tower and offsets Z.
    L(`G0 X${f(s.probe_x)} Y${f(s.probe_y)} F6000 ; over the homing tower on the bed guard`);
    L("G28 Z ; nozzle touches the tower top; pen hangs beside it");
    L(`G92 Z${f(s.tower_h)} ; Z0 = guard/card surface`);
    L(`G0 Z${f(s.z_travel)} F600`);
  } else {
    L(`G0 X${f(s.probe_x)} Y${f(s.probe_y)} F6000 ; front-left of the plate: the pen hangs past the plate edge`);
    L("G28 Z ; nozzle touches the bare plate; Z0 = plate surface");
    L(`G0 Z${f(s.z_travel)} F600`);
    if (s.pen_pause) {
      // Pen-set pause: pen tip over the pocket centre (nozzle = pen - pen offset), nozzle at pen_set_z,
      // so the user has a height reference for the pen. A card is loaded.
      L(`G0 X${f(s.card_cx - s.pen_dx)} Y${f(s.card_cy - s.pen_dy)} F6000 ; pen tip over the card centre`);
      L(`G0 Z${f(s.pen_set_z)} F600`);
      L("M400");
      L("M400 U1 ; slide the pen down until it just touches the card, tighten, then resume");
      L(`G0 Z${f(s.z_up)} F600 ; pen up before travelling`);
    }
  }

  L("M1002 gcode_claim_action : 0");
  L("M73 L1");
  L("M991 S0 P0");
  let lastPct = -1;
  const progress = (t: number) => {
    const pct = Math.min(99, Math.floor((t / total) * 100));
    if (pct !== lastPct) {
      lastPct = pct;
      L(`M73 P${pct} R${minutesLeft(t)}`);
    }
  };
  progress(0);

  // ---- body
  prepared.forEach((side, si) => {
    if (si === 1) {
      L(`G0 Z${f(s.z_travel)} F600`);
      L(`G0 X${PARK_X} Y${PARK_Y} F6000`);
      L("M400");
      L("M400 U1 ; flip the card, then resume");
    }
    side.forEach((st, k) => {
      progress(marks[si][k]);
      const [x0, y0] = toNozzle(st[0]);
      if (k > 0) L(`G0 Z${f(s.z_up)} F${F_Z}`);
      L(`G0 X${f(x0)} Y${f(y0)} F${F_TRAVEL}`);
      L(`G1 Z${f(s.z_down)} F${F_Z}`);
      for (let i = 1; i < st.length; i++) {
        const [x, y] = toNozzle(st[i]);
        L(`G1 X${f(x)} Y${f(y)} F${F_DRAW}`);
      }
      // A one-point stroke is a dot: pen down, pen up, no travel.
    });
    if (side.length) L(`G0 Z${f(s.z_up)} F${F_Z}`);
  });

  // ---- footer
  L(`G0 Z${f(s.z_travel)} F600`);
  L(`G0 X${PARK_X} Y${PARK_Y} F6000`);
  L("M400");
  L("M73 P100 R0");

  return { gcode: out.join("\n") + "\n", sides: prepared.length, estimatedMinutes: Math.max(1, minutesLeft(0)), settings: s };
}

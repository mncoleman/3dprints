import type { CardSettings } from "./settings";

/**
 * Jog-to-calibrate maths. Coordinates are Bambu A1 bed mm, origin front-left, Y toward the rear.
 * Convention (same as gcode.ts, validate.py and the bridge): the pen is mounted at an offset from the
 * nozzle, so PEN TIP = NOZZLE + (pen_dx, pen_dy), and nozzle = pen tip - pen offset. pen_dy is negative
 * with the pen in front. Card position (card_cx, card_cy) is in pen-tip coordinates.
 */

/** Jog distances offered on the phone. 0.01 mm is below what the A1 can position, so it is not offered. */
export const JOG_STEPS = [10, 1, 0.1] as const;
export type JogStep = (typeof JOG_STEPS)[number];
export type Dir = "left" | "right" | "front" | "back";
export type Corner = "fl" | "br";

export interface Pt2 {
  x: number;
  y: number;
}

const round = (n: number, places = 2) => Math.round(n * 10 ** places) / 10 ** places;

/** Pen tip position from where the nozzle is. */
export function penTip(nozzle: Pt2, s: Pick<CardSettings, "pen_dx" | "pen_dy">): Pt2 {
  return { x: round(nozzle.x + s.pen_dx), y: round(nozzle.y + s.pen_dy) };
}

/** X/Y change for one tap. Left = -X, right = +X, front = -Y (toward you), back = +Y (toward the printer's rear). */
export function jogDelta(dir: Dir, step: number): { dx: number; dy: number } {
  if (!(JOG_STEPS as readonly number[]).includes(step)) throw new Error("Unsupported jog step");
  switch (dir) {
    case "left": return { dx: -step, dy: 0 };
    case "right": return { dx: step, dy: 0 };
    case "front": return { dx: 0, dy: -step };
    case "back": return { dx: 0, dy: step };
  }
}

/** Where the pen tip should be for each corner of the pocket, from the card position we believe today. */
export function expectedCorner(corner: Corner, s: Pick<CardSettings, "card_cx" | "card_cy" | "card_w" | "card_h">): Pt2 {
  const sign = corner === "fl" ? -1 : 1;
  return { x: round(s.card_cx + (sign * s.card_w) / 2), y: round(s.card_cy + (sign * s.card_h) / 2) };
}

export const SIZE_WARN_MM = 2;

export interface MeasuredCard {
  card_cx: number;
  card_cy: number;
  width: number;
  height: number;
  /** measured minus nominal */
  width_off: number;
  height_off: number;
  /** true when either side is more than SIZE_WARN_MM off the nominal card size */
  warn: boolean;
}

/** Card centre and size from the recorded front-left and back-right pen-tip positions. */
export function cornersToCard(fl: Pt2, br: Pt2, nominal: { card_w: number; card_h: number } = { card_w: 127, card_h: 76.2 }): MeasuredCard {
  const width = br.x - fl.x;
  const height = br.y - fl.y;
  if (!(width > 0) || !(height > 0)) {
    throw new Error("The back-right corner has to be to the right of and behind the front-left corner");
  }
  const width_off = round(width - nominal.card_w);
  const height_off = round(height - nominal.card_h);
  return {
    card_cx: round((fl.x + br.x) / 2),
    card_cy: round((fl.y + br.y) / 2),
    width: round(width),
    height: round(height),
    width_off,
    height_off,
    warn: Math.abs(width_off) > SIZE_WARN_MM || Math.abs(height_off) > SIZE_WARN_MM,
  };
}

/** Nozzle height while jogging: the pen tip hovers ~2 mm above the card, never under the 6 mm the bridge enforces. */
export function jogZ(s: Pick<CardSettings, "pen_set_z">, penClearZ = 6): number {
  return Math.max(s.pen_set_z + 2, penClearZ);
}

import { CARD_FONT_IDS, type CardFontId } from "./font";

export type HomingMode = "manual" | "tower";
export type Orientation = "landscape" | "portrait";
/** Where the whole text block sits between the top and bottom margins. */
export type VAlign = "top" | "middle" | "bottom";
export const VALIGNS: readonly VAlign[] = ["top", "middle", "bottom"];

/** Everything that shapes a card and its G-code. Persisted per design as jsonb. */
export interface CardSettings {
  // Card and text layout (millimetres).
  card_w: number;
  card_h: number;
  /**
   * Which way the text reads. The physical card ALWAYS sits landscape in its pocket
   * (card_w along printer X, card_h along Y); card_cx/card_cy/card_w/card_h and the pen
   * offset describe that pocket and never change with orientation. "portrait" only
   * rotates the text layout (see pageToCard in orientation.ts).
   */
  orientation: Orientation;
  /** Single-stroke font for the whole card (both sides). */
  font: CardFontId;
  /** Vertical placement of the text block within the margins, both sides. Horizontal alignment is per block, in the markdown. */
  valign: VAlign;
  margin: number;
  /** Cap height per block type. */
  cap_body: number;
  cap_h1: number;
  cap_h2: number;
  cap_h3: number;
  /** Line pitch as a multiple of the cap height. */
  line_spacing: number;

  // Machine (Bambu A1 bed coordinates, mm, origin front-left, Y toward the rear).
  card_cx: number;
  card_cy: number;
  /** Pen tip offset from the nozzle. pen_dy negative = pen in front. Calibrate on the machine. */
  pen_dx: number;
  pen_dy: number;

  /**
   * "manual": the nozzle touches the bare plate at (probe_x, probe_y) and the
   * user lowers the pen by hand at the pause. Default.
   * "tower": touches the homing tower and applies G92 Z{tower_h}. EXPERIMENTAL,
   * untested on the A1.
   */
  homing_mode: HomingMode;
  probe_x: number;
  probe_y: number;
  tower_h: number;
  /**
   * Stop over the card before drawing so the pen can be set by hand (M400 U1). Server-controlled: on unless a saved
   * calibration set the pen height against the same probe point (withSavedCalibration), never taken from a client.
   */
  pen_pause: boolean;

  /**
   * Pen height. At the pause the nozzle sits at pen_set_z with the pen tip over the card
   * centre; the user slides the pen down until it just touches the card. Drawing then
   * presses pen_press mm further (z_down = pen_set_z - pen_press) and lifts to
   * z_up = pen_set_z + 3. z_down and z_up are derived, never read from input.
   */
  pen_set_z: number;
  pen_press: number;
  z_down: number;
  z_up: number;
  z_travel: number;
  min_z: number;

  /** mm/s */
  draw_speed: number;
  travel_speed: number;
  z_speed: number;
}

export const DEFAULT_SETTINGS: CardSettings = {
  card_w: 127,
  card_h: 76.2,
  orientation: "landscape",
  font: "sans",
  valign: "top",
  margin: 3, // halved from 6 on 2026-12-15 for more writing room
  cap_body: 3,
  cap_h1: 5,
  cap_h2: 4,
  cap_h3: 3.5,
  line_spacing: 1.75,

  card_cx: 128,
  card_cy: 128, // centre of the magnetic card holder (holder/card_holder.scad in the bridge repo)
  pen_dx: 0,
  pen_dy: -32, // a1-plotter default for the MakerWorld 2433877 module; measure to confirm

  homing_mode: "manual",
  // Front-left: the nozzle touches the bare plate (left of the front clips) while the pen (30-35 mm in front of it) hangs in the air past the
  // plate's front edge, so the pen can stay in the holder through homing. Was Y240, which drove the pen into the old full-bed guard.
  probe_x: 40,
  probe_y: 18,
  tower_h: 10.0,
  pen_pause: true,

  pen_set_z: 4.0,
  pen_press: 0.2,
  z_down: 3.8,
  z_up: 7.0,
  z_travel: 12,
  min_z: 3.0,

  draw_speed: 30,
  travel_speed: 120,
  z_speed: 10,
};

/** The tower probe point when the caller does not give one. */
export const TOWER_PROBE = { x: 128, y: 240 };

function num(v: unknown, fallback: number, lo: number, hi: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return Math.min(hi, Math.max(lo, n));
}

/**
 * Turns untrusted input into a complete, safe CardSettings. Numbers are clamped
 * into hard limits; the Z rules are enforced here so no caller can lower the pen
 * below min_z (itself never below 3 mm) or send a negative Z.
 */
export function sanitizeSettings(input?: Partial<CardSettings> | Record<string, unknown> | null): CardSettings {
  const p = (input ?? {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  const mode: HomingMode = p.homing_mode === "tower" ? "tower" : "manual";
  const probeDefault = mode === "tower" ? TOWER_PROBE : { x: d.probe_x, y: d.probe_y };

  const min_z = num(p.min_z, d.min_z, 3, 30);
  const pen_set_z = num(p.pen_set_z, d.pen_set_z, min_z, 30);
  const pen_press = num(p.pen_press, d.pen_press, 0, 1.5);
  const z_down = Math.max(min_z, Math.round((pen_set_z - pen_press) * 1000) / 1000);
  const z_up = Math.min(40, pen_set_z + 3);
  const z_travel = num(p.z_travel, d.z_travel, z_up, 60);

  return {
    card_w: num(p.card_w, d.card_w, 20, 200),
    card_h: num(p.card_h, d.card_h, 20, 200),
    orientation: p.orientation === "portrait" ? "portrait" : "landscape",
    font: (CARD_FONT_IDS as readonly unknown[]).includes(p.font) ? (p.font as CardFontId) : "sans",
    valign: (VALIGNS as readonly unknown[]).includes(p.valign) ? (p.valign as VAlign) : "top",
    // 6 was the default until 2026-12-15 and there is no margin control, so a 6 carried in old saved
    // cards or this device's stored settings is the old default, not a choice: use the new one.
    margin: num(p.margin === 6 ? d.margin : p.margin, d.margin, 0, 30),
    cap_body: num(p.cap_body, d.cap_body, 1.5, 10),
    cap_h1: num(p.cap_h1, d.cap_h1, 1.5, 14),
    cap_h2: num(p.cap_h2, d.cap_h2, 1.5, 12),
    cap_h3: num(p.cap_h3, d.cap_h3, 1.5, 10),
    line_spacing: num(p.line_spacing, d.line_spacing, 1.3, 3),

    card_cx: num(p.card_cx, d.card_cx, 0, 256),
    card_cy: num(p.card_cy, d.card_cy, 0, 256),
    pen_dx: num(p.pen_dx, d.pen_dx, -80, 80),
    pen_dy: num(p.pen_dy, d.pen_dy, -80, 80),

    homing_mode: mode,
    probe_x: num(p.probe_x, probeDefault.x, 0, 256),
    probe_y: num(p.probe_y, probeDefault.y, 0, 256),
    tower_h: num(p.tower_h, d.tower_h, min_z, 30),
    pen_pause: p.pen_pause !== false,

    pen_set_z,
    pen_press,
    z_down,
    z_up,
    z_travel,
    min_z,

    draw_speed: num(p.draw_speed, d.draw_speed, 5, 100),
    travel_speed: num(p.travel_speed, d.travel_speed, 10, 300),
    z_speed: num(p.z_speed, d.z_speed, 1, 20),
  };
}

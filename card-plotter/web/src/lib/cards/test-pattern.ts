import { buildGcode, type BuiltGcode } from "./gcode";
import { layoutCard } from "./layout";
import { joinAlignment, parseMarkdown } from "./markdown";
import { sanitizeSettings, type CardSettings } from "./settings";
import type { Stroke } from "./types";

/**
 * Calibration card: a test drawing in physical card coordinates, run through the same G-code pipeline (and the
 * same homing, probe, pen pause and safety checks) as a normal card.
 *
 * The card always sits landscape (card_w along printer X, card_h along Y), so the pattern ignores the text
 * orientation setting. Points are card millimetres, x right, y DOWN from the card's top-left corner as seen
 * from the front of the printer (top = rear of the bed). gcode.ts maps a point to the pen tip at
 * (card_cx - card_w/2 + x, card_cy + card_h/2 - y) and the nozzle goes to that minus (pen_dx, pen_dy).
 */

/** Distance of the test rectangle from every card edge, in mm. */
export const TEST_INSET = 5;
/** Half the length of each arm of the centre cross, in mm. */
export const TEST_CROSS_ARM = 5;

export interface TestPattern {
  /** All strokes, in card mm. */
  strokes: Stroke[];
  /** The rectangle (closed, 5 points). */
  rect: Stroke;
  /** The centre cross (two strokes). */
  cross: Stroke[];
  /** The word BACK, near the rear edge. */
  label: Stroke[];
}

export function buildTestPattern(input?: Partial<CardSettings>): TestPattern {
  const s = sanitizeSettings(input);
  const x0 = TEST_INSET;
  const y0 = TEST_INSET;
  const x1 = s.card_w - TEST_INSET;
  const y1 = s.card_h - TEST_INSET;
  const rect: Stroke = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
  const cx = s.card_w / 2;
  const cy = s.card_h / 2;
  const cross: Stroke[] = [
    [[cx - TEST_CROSS_ARM, cy], [cx + TEST_CROSS_ARM, cy]],
    [[cx, cy - TEST_CROSS_ARM], [cx, cy + TEST_CROSS_ARM]],
  ];
  // BACK sits just inside the rear (top) edge of the rectangle, centred, in the pen's own font.
  const lay = layoutCard(parseMarkdown(joinAlignment("BACK", ["center"])), {
    ...s,
    orientation: "landscape",
    valign: "top",
    margin: TEST_INSET + 2,
    cap_body: 4,
    font: "sans",
  });
  const label = lay.strokes;
  return { strokes: [rect, ...cross, ...label], rect, cross, label };
}

/** G-code for the calibration card, built exactly like a one-sided card. */
export function buildTestPatternGcode(input?: Partial<CardSettings>): BuiltGcode & { pattern: TestPattern } {
  const s = sanitizeSettings(input);
  const pattern = buildTestPattern(s);
  return { ...buildGcode([pattern.strokes], s), pattern };
}

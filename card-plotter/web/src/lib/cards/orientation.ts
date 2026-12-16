import type { CardSettings } from "./settings";
import type { Pt, Stroke } from "./types";

/**
 * Portrait support. The physical card always sits landscape in its pocket, so portrait
 * text is laid out on an upright page (card_h wide x card_w tall) and each point is then
 * rotated into the landscape card frame before G-code generation.
 *
 * Frames (both x right, y DOWN):
 *  - card frame: origin at the card's top-left as the user faces the printer (top = rear
 *    of the bed). gcode.ts maps it to the bed as X = cardLeft + x, Y = cardTop - y, so
 *    card y grows toward the FRONT of the printer.
 *  - portrait page: origin at the page's top-left.
 *
 * Mapping: card = (card_w - page_y, page_x). The top of the portrait page is the card's
 * RIGHT short edge as the user faces the printer, and the page's left edge is the card's
 * top (rear) long edge. To read a finished card, turn it 90 degrees counter-clockwise
 * (the right short edge swings up to the top). This is a pure rotation, not a mirror.
 *
 * Two-sided cards: the back uses the same mapping. The printer pauses and the user
 * flips the card about its LONG axis (like turning a calendar page), which keeps the
 * right short edge on the right, so the back's page top is again the right short edge.
 * After turning the card the same 90 degrees counter-clockwise, the back also reads
 * upright, and in that reading position the card turns over like a book page (about the
 * vertical axis). Flipping about the short axis instead would leave the back upside down.
 */
export function pageToCard(p: Pt, s: Pick<CardSettings, "card_w" | "orientation">): Pt {
  return s.orientation === "portrait" ? [s.card_w - p[1], p[0]] : p;
}

export function strokesToCardFrame(strokes: Stroke[], s: Pick<CardSettings, "card_w" | "orientation">): Stroke[] {
  if (s.orientation !== "portrait") return strokes;
  return strokes.map((st) => st.map((p) => pageToCard(p, s).map((n) => Math.round(n * 1000) / 1000) as Pt));
}

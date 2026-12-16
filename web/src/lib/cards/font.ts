import { BASELINE, CAP_HEIGHT, HERSHEY_FUTURAL, SPACE_ADVANCE, type Glyph } from "./hershey-futural";
import { EMS_READABILITY, EMS_READABILITY_SPACE_ADVANCE } from "./fonts/ems-readability";
import { HERSHEY_FUTURAM, HERSHEY_FUTURAM_SPACE_ADVANCE } from "./fonts/hershey-futuram";
import { HERSHEY_SCRIPTS, HERSHEY_SCRIPTS_SPACE_ADVANCE } from "./fonts/hershey-scripts";
import { HERSHEY_TIMESR, HERSHEY_TIMESR_SPACE_ADVANCE } from "./fonts/hershey-timesr";

/**
 * The single-stroke fonts a pen can draw. An outline font (Roboto and friends) would draw
 * hollow letters, so every option here is centre-line data. ids are what a design stores.
 */
export const CARD_FONT_IDS = ["sans", "clean", "serif", "script", "bold"] as const;
export type CardFontId = (typeof CARD_FONT_IDS)[number];

export interface CardFont {
  id: CardFontId;
  label: string;
  glyphs: Record<string, Glyph>;
  /** Baseline y in glyph units (y grows down). */
  baseline: number;
  capHeight: number;
  /** Tallest ink above the baseline, glyph units (counts the whole set, so a line box can never poke out). */
  ascent: number;
  /** Deepest ink below the baseline, glyph units. */
  descent: number;
  /** How far any glyph's ink reaches left of its origin / right of its advance, glyph units (script overhangs). */
  padLeft: number;
  padRight: number;
  spaceAdvance: number;
}

function make(id: CardFontId, label: string, glyphs: Record<string, Glyph>, spaceAdvance: number): CardFont {
  let top = Infinity;
  let bottom = -Infinity;
  let padLeft = 0;
  let padRight = 0;
  for (const g of Object.values(glyphs)) for (const st of g.strokes) for (let i = 0; i < st.length; i += 2) {
    top = Math.min(top, st[i + 1]);
    bottom = Math.max(bottom, st[i + 1]);
    padLeft = Math.max(padLeft, -st[i]);
    padRight = Math.max(padRight, st[i] - 2 * g.half);
  }
  return {
    id,
    label,
    glyphs,
    baseline: BASELINE,
    capHeight: CAP_HEIGHT,
    ascent: BASELINE - top,
    descent: bottom - BASELINE,
    padLeft,
    padRight,
    spaceAdvance,
  };
}

export const CARD_FONTS: Record<CardFontId, CardFont> = {
  sans: make("sans", "Sans", HERSHEY_FUTURAL, SPACE_ADVANCE),
  clean: make("clean", "Clean sans", EMS_READABILITY, EMS_READABILITY_SPACE_ADVANCE),
  serif: make("serif", "Serif", HERSHEY_TIMESR, HERSHEY_TIMESR_SPACE_ADVANCE),
  script: make("script", "Script", HERSHEY_SCRIPTS, HERSHEY_SCRIPTS_SPACE_ADVANCE),
  bold: make("bold", "Bold sans", HERSHEY_FUTURAM, HERSHEY_FUTURAM_SPACE_ADVANCE),
};

export function getCardFont(id: string | undefined): CardFont {
  return CARD_FONTS[(CARD_FONT_IDS as readonly string[]).includes(id ?? "") ? (id as CardFontId) : "sans"];
}

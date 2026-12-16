import { getCardFont } from "./font";
import { PEN_FONT_URLS } from "./pen-font-files";
import { BOLD_OFFSET_UNITS, PEN_STROKE_UNITS } from "./screen-metrics";
import type { CardSettings } from "./settings";

/**
 * CSS that makes the editor lay text out the way layout.ts does, using the pen's own glyphs as a web font
 * (scripts/build-cards-webfonts.mjs). One em is the font's cap height (21 glyph units), so a block's font-size is its
 * cap height in mm. Every rule below copies one rule from layout.ts; keep them in step:
 *
 *  - wrap width: the pen keeps ink inside the margins, so each block gets the font's left/right overhang as padding,
 *    plus the bold nudge when the block has bold (heading 1, or any **bold** run);
 *  - bold = a second pass nudged right, drawn as an exact text-shadow copy (no advance change, no synthetic bold);
 *  - gaps: the gap before a block depends on that block's own type; list after list is 0.3 cap;
 *  - lists: text hangs 2.2 cap in, nested levels step 1.6 cap, the pen draws a ring (radius 0.22 cap) or "1." itself;
 *  - baseline: the pen puts the first baseline `ascent` below the line top; CSS puts it ls/2 + (ascent-descent)/2 down;
 *  - valign middle/bottom slide the ink (last baseline + descent), not the line box, to the margin;
 *  - spaces: single spaces only (see the editor's space filter), hanging at a wrap, nothing hyphenates or kerns.
 */
export function cardSurfaceCss(s: CardSettings, pageW: number): string {
  const font = getCardFont(s.font);
  const fam = `"CardPen-${s.font}"`;
  const U = (mm: number) => `calc(var(--u) * ${mm})`;
  const cap = { p: s.cap_body, h1: s.cap_h1, h2: s.cap_h2, h3: s.cap_h3 } as const;
  const emOf = (units: number) => `${units / font.capHeight}em`; // glyph units to em
  const ls = s.line_spacing;
  // The font's ascender/descender are the ink ascent/descent, so CSS puts the baseline at ls/2 + (ascent - descent)/2 em
  // below the line top; the pen puts it `ascent` below. Shift by the difference.
  const baseShift = (font.ascent + font.descent) / font.capHeight / 2 - ls / 2;
  const block = (sel: string, c: number) => `
${sel}{font-size:${U(c)};line-height:${U(c * ls)};position:relative;top:calc(${baseShift} * 1em);padding-left:${emOf(font.padLeft)};padding-right:${emOf(font.padRight)}}`;
  const bottom = (sel: string) => `${sel}{margin-bottom:calc(${(font.ascent + font.descent) / font.capHeight - ls} * 1em)}`;
  const R = ".cs-card .ProseMirror";
  const p = cap.p;
  // An empty top-level paragraph is 0 high on purpose (the pen skips it, see `empty` below), so a card that ends in one
  // (or is nothing else) has an editable root with no box under the caret. WebKit on iOS marks a selection in an
  // empty-box editable root as fully clipped (selectionIsTransparentOrFullyClipped) and may hide the caret until the
  // first letter. The root gets one line of padding there, taken back by a negative bottom margin, so its box covers
  // the caret and the flow (and so every text position) is unchanged.
  const bodyLine = cap.p * ls; // the empty paragraph is a body paragraph
  const empty = `${R}>p:has(>br.ProseMirror-trailingBreak:only-child)`;
  const lastText = s.valign === "top" ? "" : `
${bottom(`${R}>p:last-child`)}
${bottom(`${R}>h1:last-child`)}
${bottom(`${R}>h2:last-child`)}
${bottom(`${R}>h3:last-child`)}
${bottom(`${R}>:is(ul,ol):last-child li:last-child:not(:has(li))>p`)}`;
  const ringW = (PEN_STROKE_UNITS * p) / font.capHeight; // pen line width in mm
  const ringR = p * 0.22;
  return `
@font-face{font-family:${fam};src:url(${PEN_FONT_URLS[s.font]}) format("woff");font-display:block}
.cs-card{--u:${100 / pageW}cqw}
.cs-card .cs-text{display:flex;flex-direction:column;padding:${U(s.margin)};font-family:${fam},sans-serif;font-weight:400;font-synthesis:none;letter-spacing:0;word-spacing:0;font-kerning:none;font-variant-ligatures:none;font-feature-settings:"kern" 0,"liga" 0;text-rendering:geometricPrecision;-webkit-font-smoothing:antialiased;font-size:${U(p)};line-height:${U(p * ls)};scrollbar-width:none}
.cs-card .cs-text::-webkit-scrollbar{display:none}
.cs-card .cs-text>div{width:100%;margin:${s.valign === "middle" ? "auto 0" : s.valign === "bottom" ? "auto 0 0" : "0 0 auto"}}
${R}{outline:none;white-space:pre-wrap;overflow-wrap:break-word;word-break:normal;hyphens:none;counter-reset:cs-n}
${R} p,${R} h1,${R} h2,${R} h3,${R} ul,${R} ol,${R} li{font-weight:400;font-style:normal}
:where(${R} p,${R} h1,${R} h2,${R} h3,${R} ul,${R} ol,${R} li){margin:0}
${R} strong,${R} b{font-weight:400}
${block(`${R} p`, p)}
${block(`${R} h1`, cap.h1)}
${block(`${R} h2`, cap.h2)}
${block(`${R} h3`, cap.h3)}
${R} h1,${R} strong,${R} b{text-shadow:${BOLD_OFFSET_UNITS / font.capHeight}em 0 0 currentColor}
${R} h1,${R} p:has(strong),${R} h2:has(strong),${R} h3:has(strong){padding-right:${emOf(font.padRight + BOLD_OFFSET_UNITS)}}
${R} .cs-nb{white-space:nowrap}
${R}>*+*{margin-top:${U(p * 0.6)}}
${R}>*+h1{margin-top:${U(cap.h1 * 0.9)}}
${R}>*+h2{margin-top:${U(cap.h2 * 0.75)}}
${R}>*+h3{margin-top:${U(cap.h3 * 0.6)}}
${R}>:is(ul,ol)+:is(ul,ol){margin-top:${U(p * 0.3)}}
${empty}{height:0;margin-top:0}
${R}:has(>p:last-child>br.ProseMirror-trailingBreak:only-child){padding-bottom:${U(bodyLine)};margin-bottom:${U(-bodyLine)}}
${R} ul,${R} ol{padding-left:${U(p * 2.2)};list-style:none}
${R} li>ul,${R} li>ol{padding-left:${U(p * 1.6)};margin-top:${U(p * 0.3)};counter-reset:cs-n}
${R} ol{counter-reset:cs-n}
${R} li{position:relative;counter-increment:cs-n}
${R} li+li{margin-top:${U(p * 0.3)}}
${R} li::before{position:absolute;pointer-events:none;user-select:none}
${R} ul>li::before{content:"";box-sizing:border-box;border:${U(ringW)} solid currentColor;border-radius:50%;width:${U(ringR * 2 + ringW)};height:${U(ringR * 2 + ringW)};left:calc(${U(-p * 2.2 + p * 0.4 - ringR)} - ${U(ringW / 2)});top:calc(${font.ascent / font.capHeight}em - ${U(p * 0.4 + ringR)} - ${U(ringW / 2)})}
${R} ol>li::before{content:counter(cs-n) ".";left:${U(-p * 2.2)};top:calc(${baseShift} * 1em);white-space:nowrap}
${R} li:has(>p>br.ProseMirror-trailingBreak:only-child)::before{opacity:.3} /* the pen skips an empty item: faint until it has text */
${lastText}
${R} p.is-editor-empty:first-child::before{content:attr(data-placeholder);float:left;height:0;pointer-events:none;color:rgb(120 120 120 / .7)}
`;
}

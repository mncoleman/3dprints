import { getCardFont, type CardFont } from "./font";
import { DEFAULT_SETTINGS, type CardSettings } from "./settings";
import { BOLD_OFFSET_UNITS } from "./screen-metrics";
import type { Block, Pt, Stroke } from "./types";

export interface LayoutResult {
  /** Size of the page the text was laid out on, mm: card_w x card_h landscape, swapped in portrait. */
  page: { w: number; h: number };
  /** Pen-down polylines in card mm. Never extends past the card margins. */
  strokes: Stroke[];
  /** True when text did not fit; the lines that did not fit are NOT in `strokes`. */
  overflow: boolean;
  droppedLines: number;
  /** The first words that were left out, for the warning. */
  droppedPreview: string;
  /** Bottom of the last drawn line, mm from the card top. */
  contentBottom: number;
  /** Characters the font cannot draw (replaced with "?"). */
  unsupported: string[];
  /** Every line that was drawn, in order: its text, left x and baseline y in page mm (after alignment and valign). */
  lines: LaidLine[];
}

export interface LaidLine {
  text: string;
  x: number;
  baseline: number;
  /** Index of the block (after dropping empty ones) the line belongs to. */
  block: number;
}

interface Ch {
  c: string;
  bold: boolean;
}

/** Typographic characters the pen draws as plain ASCII. Exported so the screen font can alias the same code points. */
export const REPLACE: Record<string, string> = {
  "‘": "'", "’": "'", "“": '"', "”": '"',
  "–": "-", "—": "-", "−": "-", " ": " ", "•": "*",
};

function normalise(text: string, bad: Set<string>, font: CardFont): string {
  let out = "";
  for (const raw of text) {
    if (raw === "…") { out += "..."; continue; }
    const c = REPLACE[raw] ?? raw;
    if (c === " " || font.glyphs[c]) out += c;
    else if (/\s/.test(c)) out += " ";
    else { bad.add(c); out += "?"; }
  }
  return out;
}

function advance(c: string, scale: number, font: CardFont): number {
  const g = font.glyphs[c];
  return (g ? g.half * 2 : font.spaceAdvance) * scale;
}

function wordWidth(w: Ch[], scale: number, font: CardFont): number {
  return w.reduce((a, ch) => a + advance(ch.c, scale, font), 0);
}

function wrap(chars: Ch[], width: number, scale: number, font: CardFont): Ch[][] {
  // Split into words on spaces, then pack greedily; over-long words break by character.
  const words: Ch[][] = [];
  let cur: Ch[] = [];
  for (const ch of chars) {
    if (ch.c === " ") { if (cur.length) words.push(cur); cur = []; }
    else cur.push(ch);
  }
  if (cur.length) words.push(cur);

  const space = font.spaceAdvance * scale;
  const lines: Ch[][] = [];
  let line: Ch[] = [];
  let w = 0;
  const flush = () => { if (line.length) lines.push(line); line = []; w = 0; };
  for (let word of words) {
    let ww = wordWidth(word, scale, font);
    const add = line.length ? space : 0;
    if (line.length && w + add + ww <= width) {
      line.push({ c: " ", bold: false }, ...word);
      w += add + ww;
      continue;
    }
    flush();
    while (ww > width && word.length > 1) {
      let take = 0, tw = 0;
      while (take < word.length - 1 && tw + advance(word[take].c, scale, font) <= width) {
        tw += advance(word[take].c, scale, font);
        take++;
      }
      if (take === 0) take = 1;
      lines.push(word.slice(0, take));
      word = word.slice(take);
      ww = wordWidth(word, scale, font);
    }
    line = [...word];
    w = ww;
  }
  flush();
  return lines;
}

function circle(cx: number, cy: number, r: number): Stroke {
  const pts: Pt[] = [];
  for (let i = 0; i <= 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Lay a document out as single-stroke polylines on the card. */
export function layoutCard(blocks: Block[], settings: Partial<CardSettings> = {}): LayoutResult {
  const s: CardSettings = { ...DEFAULT_SETTINGS, ...settings };
  const font = getCardFont(s.font);
  // Portrait lays out on a card_h wide x card_w tall page; same margins.
  const pageW = s.orientation === "portrait" ? s.card_h : s.card_w;
  const pageH = s.orientation === "portrait" ? s.card_w : s.card_h;
  const left = s.margin;
  const right = pageW - s.margin;
  const bottom = pageH - s.margin;

  const strokes: Stroke[] = [];
  const laid: LaidLine[] = [];
  let blockNo = -1;
  const bad = new Set<string>();
  let y = s.margin; // top of the next line box
  let overflow = false;
  let dropped = 0;
  let droppedPreview = "";
  let contentBottom = s.margin;
  let first = true;
  let prevList = false;

  const capFor = (b: Block) =>
    b.type === "h1" ? s.cap_h1 : b.type === "h2" ? s.cap_h2 : b.type === "h3" ? s.cap_h3 : s.cap_body;
  const gapFor = (b: Block, cap: number) => {
    const list = b.type === "ul" || b.type === "ol";
    if (list && prevList) return cap * 0.3;
    if (b.type === "h1") return cap * 0.9;
    if (b.type === "h2") return cap * 0.75;
    if (b.type === "h3") return cap * 0.6;
    return cap * 0.6;
  };

  const emitLine = (line: Ch[], x0: number, baseline: number, scale: number) => {
    let x = x0;
    for (const ch of line) {
      const g = font.glyphs[ch.c];
      if (g) {
        for (const st of g.strokes) {
          const mk = (dx: number): Stroke => {
            const pts: Pt[] = [];
            for (let i = 0; i < st.length; i += 2) {
              pts.push([r3(x + st[i] * scale + dx), r3(baseline + (st[i + 1] - font.baseline) * scale)]);
            }
            return pts;
          };
          strokes.push(mk(0));
          // Bold = a second pass nudged sideways.
          if (ch.bold) strokes.push(mk(scale * BOLD_OFFSET_UNITS));
        }
      }
      x += advance(ch.c, scale, font);
    }
  };

  for (const b of blocks) {
    if (overflow) {
      dropped += 1;
      if (droppedPreview.length < 40) droppedPreview += (droppedPreview ? " " : "") + b.runs.map((r) => r.text).join("");
      continue;
    }
    const cap = capFor(b);
    blockNo++;
    const scale = cap / font.capHeight;
    const list = b.type === "ul" || b.type === "ol";
    const pitch = cap * s.line_spacing;
    const level = b.indent ?? 0;
    const base = left + level * cap * 1.6;
    const hang = list ? cap * 2.2 : 0;

    const text = b.runs.map((r) => normalise(r.text, bad, font));
    const chars: Ch[] = [];
    b.runs.forEach((r, i) => {
      for (const c of text[i]) chars.push({ c, bold: r.bold || b.type === "h1" });
    });
    // Collapse repeated and edge spaces.
    const clean = chars.filter((c, i) => !(c.c === " " && (i === 0 || chars[i - 1].c === " ")));
    while (clean.length && clean[clean.length - 1].c === " ") clean.pop();
    if (!clean.length) continue;

    // Ink can overhang a glyph's advance (script letters, the bold second pass); keep it inside the margins.
    const hasBold = clean.some((c) => c.bold);
    const area0 = base + hang + font.padLeft * scale;
    const area1 = right - (font.padRight + (hasBold ? BOLD_OFFSET_UNITS : 0)) * scale;
    const width = area1 - area0;
    const align = b.align ?? "left";
    const lines = wrap(clean, width, scale, font);
    let top = first ? y : y + gapFor(b, cap);
    for (let li = 0; li < lines.length; li++) {
      // The line box holds the font's tallest and deepest ink, so nothing can leave the margins.
      const baseline = top + font.ascent * scale;
      if (baseline + font.descent * scale > bottom + 1e-9) {
        overflow = true;
        dropped += lines.length - li;
        if (droppedPreview.length < 40) {
          droppedPreview += (droppedPreview ? " " : "") + lines.slice(li).map((l) => l.map((c) => c.c).join("")).join(" ");
        }
        break;
      }
      if (li === 0 && list) {
        if (b.type === "ul") {
          strokes.push(circle(r3(base + cap * 0.4), r3(baseline - cap * 0.4), cap * 0.22));
        } else {
          const label: Ch[] = [...`${b.num ?? 1}.`].map((c) => ({ c, bold: false }));
          emitLine(label, base, baseline, scale);
        }
      }
      const lw = wordWidth(lines[li], scale, font);
      const x0 = align === "center" ? area0 + (width - lw) / 2 : align === "right" ? area0 + width - lw : area0;
      emitLine(lines[li], Math.max(area0, x0), baseline, scale);
      laid.push({ text: lines[li].map((c) => c.c).join(""), x: r3(Math.max(area0, x0)), baseline: r3(baseline), block: blockNo });
      contentBottom = baseline + font.descent * scale;
      top += pitch;
    }
    y = top;
    first = false;
    prevList = list;
    if (overflow && droppedPreview.length > 40) droppedPreview = droppedPreview.slice(0, 40);
  }

  // Vertical placement: slide the whole block within the margins. Overflowing text stays at the top.
  if (!overflow && strokes.length && s.valign !== "top") {
    const free = Math.max(0, bottom - contentBottom);
    const dy = s.valign === "middle" ? free / 2 : free;
    if (dy > 0) {
      for (const st of strokes) for (const p of st) p[1] = r3(p[1] + dy);
      for (const l of laid) l.baseline = r3(l.baseline + dy);
      contentBottom += dy;
    }
  }

  return {
    page: { w: pageW, h: pageH },
    strokes,
    overflow,
    droppedLines: dropped,
    droppedPreview: droppedPreview.length > 40 ? droppedPreview.slice(0, 40) + "..." : droppedPreview,
    contentBottom: r3(contentBottom),
    unsupported: [...bad],
    lines: laid,
  };
}

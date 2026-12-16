import type { Align, Block, Run } from "./types";

/** Unescape markdown backslash escapes and parse **bold** into runs; other marks are dropped. */
export function parseInline(src: string): Run[] {
  let s = src
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/~~([^~]*)~~/g, "$1");
  // Protect escaped characters so they survive mark parsing.
  const esc: string[] = [];
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!|~>])/g, (_m, c: string) => {
    esc.push(c);
    return `\u0000${esc.length - 1}\u0000`;
  });
  const runs: Run[] = [];
  const re = /(\*\*|__)(.+?)\1/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const plain = (t: string) =>
    t.replace(/(\*|_)([^*_]+)\1/g, "$2");
  const push = (t: string, bold: boolean) => {
    const text = t.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => esc[Number(i)]);
    if (text) runs.push({ text, bold });
  };
  while ((m = re.exec(s))) {
    push(plain(s.slice(last, m.index)), false);
    push(plain(m[2]), true);
    last = m.index + m[0].length;
  }
  push(plain(s.slice(last)), false);
  // The editor's markdown writer escapes & < > as HTML entities; the pen draws the character, not the entity.
  const entity: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
  for (const r of runs) r.text = r.text.replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => entity[m]);
  return runs;
}

/**
 * Horizontal alignment travels inside the markdown as a trailing HTML comment on a block's
 * first line ("## Title <!--align:center-->"). Markdown has no alignment of its own, and a
 * comment is invisible to any other markdown renderer, so old designs (no markers) read as
 * left aligned and the MCP tool can set it by writing the same marker. A line holding only
 * the marker applies to the next block.
 */
const ALIGN_MARK = /[ \t]*<!--\s*align:\s*(left|center|right)\s*-->[ \t]*/i;

export interface ScannedBlock extends Block {
  /** Index of the markdown line the block starts on (0 based). */
  line: number;
}

function scan(md: string): ScannedBlock[] {
  const blocks: ScannedBlock[] = [];
  let para: string[] = [];
  let paraLine = 0;
  let paraAlign: Align | undefined;
  let pending: Align | undefined;
  const flush = () => {
    if (para.length) {
      blocks.push({ type: "p", runs: parseInline(para.join(" ")), align: paraAlign, line: paraLine });
      para = [];
      paraAlign = undefined;
    }
  };
  const counters: number[] = [];
  let inFence = false;
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  for (let n = 0; n < lines.length; n++) {
    let raw = lines[n];
    if (/^\s*(```|~~~)/.test(raw)) {
      flush();
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      if (raw.trim()) blocks.push({ type: "p", runs: [{ text: raw.trim(), bold: false }], line: n });
      continue;
    }
    const mark = ALIGN_MARK.exec(raw);
    let lineAlign: Align | undefined;
    if (mark) {
      lineAlign = mark[1].toLowerCase() as Align;
      raw = raw.replace(ALIGN_MARK, " ").trimEnd();
      if (!raw.trim()) {
        flush();
        pending = lineAlign;
        continue;
      }
    }
    if (!raw.trim()) {
      flush();
      counters.length = 0;
      continue;
    }
    const take = () => {
      const a = lineAlign ?? pending;
      pending = undefined;
      return a;
    };
    const h = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(raw);
    if (h) {
      flush();
      counters.length = 0;
      const level = Math.min(3, h[1].length);
      blocks.push({ type: (`h${level}` as "h1" | "h2" | "h3"), runs: parseInline(h[2]), align: take(), line: n });
      continue;
    }
    const li = /^(\s*)([-*+]|\d{1,4}[.)])\s+(.*)$/.exec(raw);
    if (li) {
      flush();
      const indent = Math.min(3, Math.floor(li[1].replace(/\t/g, "  ").length / 2));
      const ordered = /\d/.test(li[2]);
      if (ordered) {
        counters.length = indent + 1;
        counters[indent] = (counters[indent] ?? 0) + 1;
        blocks.push({ type: "ol", runs: parseInline(li[3]), indent, num: counters[indent], align: take(), line: n });
      } else {
        counters.length = indent;
        blocks.push({ type: "ul", runs: parseInline(li[3]), indent, align: take(), line: n });
      }
      continue;
    }
    // Plain text line (a blockquote marker is dropped).
    counters.length = 0;
    if (!para.length) {
      paraLine = n;
      paraAlign = take();
    } else if (lineAlign) paraAlign ??= lineAlign;
    para.push(raw.replace(/^\s*>\s?/, "").trim());
  }
  flush();
  return blocks.filter((b) => b.runs.length > 0);
}

/** Markdown (as the editor writes it) to card blocks. Inline text only. */
export function parseMarkdown(md: string): Block[] {
  return scan(md).map((b) => {
    const c: Block & { line?: number } = { ...b };
    delete c.line;
    if (!c.align) delete c.align;
    return c;
  });
}

/** Markdown with alignment markers to plain markdown plus each block's alignment, in block order. */
export function splitAlignment(md: string): { markdown: string; aligns: Align[] } {
  const aligns = scan(md).map((b) => b.align ?? "left");
  const markdown = md
    .split("\n")
    .filter((l) => !(ALIGN_MARK.test(l) && !l.replace(ALIGN_MARK, "").trim()))
    .map((l) => l.replace(ALIGN_MARK, ""))
    .join("\n");
  return { markdown, aligns };
}

/**
 * Plain markdown plus per-block alignments (the order parseMarkdown yields blocks in) back to
 * markdown with markers. If the block count does not match the markdown is returned unchanged.
 */
export function joinAlignment(markdown: string, aligns: Align[]): string {
  const blocks = scan(markdown);
  if (blocks.length !== aligns.length) return markdown;
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  blocks.forEach((b, i) => {
    if (aligns[i] !== "left") lines[b.line] = `${lines[b.line].trimEnd()} <!--align:${aligns[i]}-->`;
  });
  return lines.join("\n");
}

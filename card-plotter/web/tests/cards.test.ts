import opentype from "opentype.js";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCardGcode, buildGcode, cardSurfaceCss, Wakeups, clampWaitMs, hasUnseenCommand, MAX_POLL_WAIT_MS, CARD_FONT_IDS, CARD_FONTS, joinAlignment, splitAlignment, pageToCard, strokesToCardFrame, cornersToCard, DEFAULT_SETTINGS, expectedCorner, jogDelta, jogZ, penTip, layoutCard, parseMarkdown, previewCard, sanitizeSettings } from "../src/lib/cards/index";
import type { CardSettings } from "../src/lib/cards/index";
import { PEN_FONT_URLS } from "../src/lib/cards/pen-font-files";

const FORBIDDEN = /^(G29(?!\.2 S0)|M109|M190|M106|M620|M621|T\d)/;
const code = (g: string) => g.split("\n").map((l) => l.split(";")[0].trim()).filter(Boolean);
const word = (line: string, ax: string) => {
  const m = new RegExp(`(?:^|\\s)${ax}(-?[\\d.]+)`).exec(line);
  return m ? Number(m[1]) : null;
};

const sample = "# Title\n\nSome body text that wraps across the card, with **bold** words.\n\n- one\n- two\n\n1. first\n2. second\n";
const modes: CardSettings["homing_mode"][] = ["manual", "tower"];

for (const mode of modes) {
  const settings = { ...sanitizeSettings({ homing_mode: mode }) };

  test(`${mode}: only the heater-off lines touch heat, nothing forbidden`, () => {
    const { gcode } = buildCardGcode([{ markdown: sample }, { markdown: "back" }], settings);
    for (const l of code(gcode)) {
      if (l !== "M106 P1 S0") assert.ok(!FORBIDDEN.test(l), l); // the one fan line allowed: part fan off
      assert.ok(!/(^|\s)E-?[\d.]/.test(l), `extrusion: ${l}`);
      if (/^M10[49]/.test(l)) assert.equal(l, "M104 S0");
      if (/^M14[0]/.test(l)) assert.equal(l, "M140 S0");
    }
    const lines = code(gcode);
    assert.equal(lines[2], "G90");
    assert.equal(lines[3], "M104 S0");
    assert.equal(lines[4], "M140 S0");
    assert.ok(gcode.includes("G1 Z20 F600"));
    assert.equal(lines.some((l) => l.startsWith("G92")), mode === "tower");
  });

  test(`${mode}: no Z below min_z and none negative`, () => {
    const { gcode } = buildCardGcode([{ markdown: sample }], settings);
    let relative = false;
    for (const l of code(gcode)) {
      if (l === "G91") relative = true;
      if (l === "G90") relative = false;
      const z = word(l, "Z");
      if (z === null || l.startsWith("G28")) continue;
      assert.ok(z >= 0, `negative Z: ${l}`);
      if (relative) assert.ok(z > 0, l);
      else assert.ok(z >= settings.min_z, `Z below min_z: ${l}`);
    }
  });

  test(`${mode}: pen-down XY stays inside the card`, () => {
    const s = settings;
    const { gcode } = buildCardGcode([{ markdown: sample }, { markdown: "# back\n- x" }], s);
    let down = false;
    let n = 0;
    let x = 0, y = 0;
    for (const l of code(gcode)) {
      const nx = word(l, "X"), ny = word(l, "Y");
      if (nx !== null) x = nx;
      if (ny !== null) y = ny;
      const z = word(l, "Z");
      if (z !== null && /^G[01] /.test(l)) down = z <= s.z_down + 1e-9 && !l.includes("G91");
      if (down && /^G1 X/.test(l)) {
        const px = x + s.pen_dx, py = y + s.pen_dy;
        assert.ok(px >= s.card_cx - s.card_w / 2 - 1e-3 && px <= s.card_cx + s.card_w / 2 + 1e-3, `x ${px}`);
        assert.ok(py >= s.card_cy - s.card_h / 2 - 1e-3 && py <= s.card_cy + s.card_h / 2 + 1e-3, `y ${py}`);
        n++;
      }
    }
    assert.ok(n > 50);
  });
}

test("manual header matches the contract", () => {
  const g = buildGcode([[[[10, 10], [20, 10]]]]).gcode.split("\n").slice(0, 24);
  assert.deepEqual(g.slice(0, 7), ["; cards-plotter v1", "M1002 gcode_claim_action : 2", "G21", "G90", "M104 S0", "M140 S0", "M204 S2000"]);
  assert.ok(g.some((l) => l.startsWith("G0 X40 Y18 F6000")));
  assert.ok(g.includes("M106 P1 S0 ; part fan off: nothing to cool"));
  assert.ok(g.includes("M400 U1 ; slide the pen down until it just touches the card, tighten, then resume"));
  // Pen-set pause: pen tip over the card centre (nozzle = pen - offset), nozzle at pen_set_z, lifted after.
  const i = g.findIndex((l) => l.startsWith("M400 U1 ; slide"));
  assert.ok(g[i - 2].startsWith("G0 Z4 F600"));
  assert.ok(g[i - 3].startsWith("G0 X128 Y160 F6000"));
  assert.ok(g[i + 1].startsWith("G0 Z7 F600"));
  assert.ok(!g.join("\n").includes("G92"));
});

test("pen_pause false: no pen-set pause, draws straight after homing", () => {
  const g = buildGcode([[[[10, 10], [20, 10]]]], { pen_pause: false, pen_set_z: 5 }).gcode;
  assert.ok(!g.includes("M400 U1"));
  assert.ok(g.includes("G1 Z4.8 "));
});

test("tower defaults: probe 128,240 and G92 Z10", () => {
  const g = buildGcode([[[[10, 10], [20, 10]]]], { homing_mode: "tower" }).gcode;
  assert.ok(g.includes("G0 X128 Y240 F6000"));
  assert.ok(g.includes("G92 Z10 "));
});

test("two sides insert the flip pause; one side has none after drawing starts", () => {
  const two = buildGcode([[[[10, 10], [20, 10]]], [[[10, 10], [20, 12]]]], { homing_mode: "tower" }).gcode;
  const body = two.slice(two.indexOf("M73 L1"));
  assert.equal(body.match(/M400 U1/g)?.length, 1);
  assert.ok(body.indexOf("G0 X220 Y256") < body.indexOf("M400 U1"));
  const one = buildGcode([[[[10, 10], [20, 10]]]], { homing_mode: "tower" }).gcode;
  assert.ok(!one.slice(one.indexOf("M73 L1")).includes("M400 U1"));
  assert.ok(one.trimEnd().endsWith("M73 P100 R0"));
  assert.equal(two.match(/M73 L1/g)?.length, 1);
  assert.equal(two.match(/M991 S0 P0/g)?.length, 1);
});

test("strokes outside the card are refused", () => {
  assert.throws(() => buildGcode([[[[10, 10], [200, 10]]]]));
  assert.throws(() => buildGcode([[[[10, -1], [20, 10]]]]));
});

test("settings cannot lower the pen below 3 mm", () => {
  const s = sanitizeSettings({ min_z: -5, z_down: 0 });
  assert.ok(s.min_z >= 3 && s.z_down >= s.min_z);
  const g = buildGcode([[[[10, 10], [20, 10]]]], { min_z: -5, z_down: 0 }).gcode;
  assert.ok(!/Z-/.test(g));
});

test("overflow is reported and nothing is drawn outside the margins", () => {
  const long = Array.from({ length: 40 }, (_, i) => `Line number ${i} of text`).join("\n\n");
  const r = layoutCard(parseMarkdown(long), DEFAULT_SETTINGS);
  assert.equal(r.overflow, true);
  assert.ok(r.droppedLines > 0);
  const m = DEFAULT_SETTINGS.margin;
  for (const st of r.strokes) for (const [x, y] of st) {
    assert.ok(x >= m - 1e-6 && x <= DEFAULT_SETTINGS.card_w - m + 1e-6, `x ${x}`);
    assert.ok(y >= m - 1e-6 && y <= DEFAULT_SETTINGS.card_h - m + 1e-6, `y ${y}`);
  }
  assert.throws(() => buildCardGcode([{ markdown: long }]), /does not fit/);
  assert.equal(previewCard([{ markdown: "short" }]).sides[0].overflow, false);
});

test("markdown blocks parse", () => {
  const b = parseMarkdown("# H\n\n## h2\n\npara **b** x\n\n- a\n  - nested\n\n1. one\n2. two");
  assert.deepEqual(b.map((x) => x.type), ["h1", "h2", "p", "ul", "ul", "ol", "ol"]);
  assert.equal(b[2].runs[1].bold, true);
  assert.equal(b[4].indent, 1);
  assert.equal(b[6].num, 2);
});

test("a single long word wraps by character instead of overflowing sideways", () => {
  const r = layoutCard(parseMarkdown("Supercalifragilisticexpialidocious".repeat(2)));
  for (const st of r.strokes) for (const [x] of st) assert.ok(x <= DEFAULT_SETTINGS.card_w - DEFAULT_SETTINGS.margin + 1e-6);
});

test("unsupported characters are reported", () => {
  const r = layoutCard(parseMarkdown("café ✓"));
  assert.ok(r.unsupported.includes("é"));
});

test("pen height: drawing Z = pen_set_z - pen_press, lift = pen_set_z + 3, clamped at min_z", () => {
  const d = sanitizeSettings({});
  assert.equal(d.pen_set_z, 4);
  assert.equal(d.pen_press, 0.2);
  assert.equal(d.z_down, 3.8);
  assert.equal(d.z_up, 7);
  const e = sanitizeSettings({ pen_set_z: 3, pen_press: 1.5, z_down: 1, z_up: 99 });
  assert.equal(e.z_down, 3); // clamped at min_z, explicit z_down is ignored
  assert.equal(e.z_up, 6);
  assert.equal(sanitizeSettings({ pen_press: 9 }).pen_press, 1.5);
  assert.equal(sanitizeSettings({ pen_set_z: 0 }).pen_set_z, 3);
  const g = buildGcode([[[[10, 10], [20, 10]]]]).gcode;
  assert.ok(g.includes("G1 Z3.8 F"));
});

test("calibration: corners to card centre and size", () => {
  const m = cornersToCard({ x: 64.5, y: 79.9 }, { x: 191.5, y: 156.1 });
  assert.equal(m.card_cx, 128);
  assert.equal(m.card_cy, 118);
  assert.equal(m.width, 127);
  assert.equal(m.height, 76.2);
  assert.equal(m.warn, false);
  const off = cornersToCard({ x: 60, y: 80 }, { x: 190, y: 160 });
  assert.equal(off.card_cx, 125);
  assert.equal(off.card_cy, 120);
  assert.equal(off.width_off, 3);
  assert.equal(off.height_off, 3.8);
  assert.equal(off.warn, true);
  // 2 mm off is still fine, more than 2 warns
  assert.equal(cornersToCard({ x: 64.5, y: 79.9 }, { x: 193.5, y: 156.1 }).warn, false);
  assert.equal(cornersToCard({ x: 64.5, y: 79.9 }, { x: 193.6, y: 156.1 }).warn, true);
  assert.throws(() => cornersToCard({ x: 100, y: 80 }, { x: 90, y: 150 }));
  assert.throws(() => cornersToCard({ x: 64, y: 150 }, { x: 191, y: 80 }));
});

test("calibration: pen tip = nozzle + pen offset, matching gcode.ts", () => {
  const s = sanitizeSettings({});
  assert.deepEqual(penTip({ x: 64.5, y: 111.9 }, s), { x: 64.5, y: 79.9 });
  // the pen-set pause in the generated G-code puts the nozzle at the pocket centre minus the offset
  const g = buildGcode([[[[10, 10], [20, 10]]]]).gcode;
  assert.ok(g.includes(`G0 X${s.card_cx - s.pen_dx} Y${s.card_cy - s.pen_dy} F6000`));
  assert.deepEqual(expectedCorner("fl", s), { x: 64.5, y: 89.9 });
  assert.deepEqual(expectedCorner("br", s), { x: 191.5, y: 166.1 });
});

test("calibration: jog steps and jog height", () => {
  assert.deepEqual(jogDelta("left", 10), { dx: -10, dy: 0 });
  assert.deepEqual(jogDelta("back", 0.1), { dx: 0, dy: 0.1 });
  assert.deepEqual(jogDelta("front", 1), { dx: 0, dy: -1 });
  assert.throws(() => jogDelta("left", 0.01));
  assert.throws(() => jogDelta("left", 5));
  assert.equal(jogZ({ pen_set_z: 4 }), 6);
  assert.equal(jogZ({ pen_set_z: 3 }), 6); // never under the bridge's pen clearance
  assert.equal(jogZ({ pen_set_z: 8 }), 10);
});

// ---- portrait orientation

const portraitText = "# Title\n\nSome body text that wraps across the portrait page, with **bold** words.\n\n- one\n- two\n\n1. first\n2. second\n";

/** Every pen-down G1 XY, in pen-tip coordinates, must be inside the physical (landscape) card window. */
function assertPenDownInsideCard(gcode: string, s: CardSettings): number {
  let down = false, n = 0, x = 0, y = 0;
  for (const l of code(gcode)) {
    const nx = word(l, "X"), ny = word(l, "Y");
    if (nx !== null) x = nx;
    if (ny !== null) y = ny;
    const z = word(l, "Z");
    if (z !== null && /^G[01] /.test(l)) down = z <= s.z_down + 1e-9 && !l.includes("G91");
    if (down && /^G1 X/.test(l)) {
      const px = x + s.pen_dx, py = y + s.pen_dy;
      assert.ok(px >= s.card_cx - s.card_w / 2 - 1e-3 && px <= s.card_cx + s.card_w / 2 + 1e-3, `x ${px}`);
      assert.ok(py >= s.card_cy - s.card_h / 2 - 1e-3 && py <= s.card_cy + s.card_h / 2 + 1e-3, `y ${py}`);
      n++;
    }
  }
  return n;
}

test("orientation: sanitize defaults to landscape, only 'portrait' is accepted", () => {
  assert.equal(DEFAULT_SETTINGS.orientation, "landscape");
  assert.equal(sanitizeSettings({}).orientation, "landscape");
  assert.equal(sanitizeSettings({ orientation: "portrait" }).orientation, "portrait");
  for (const bad of ["Portrait", "sideways", "", 1, null, undefined, {}]) {
    assert.equal(sanitizeSettings({ orientation: bad } as never).orientation, "landscape");
  }
});

test("portrait: pen-down points stay inside the physical card window, both sides", () => {
  const s = sanitizeSettings({ orientation: "portrait" });
  const { gcode } = buildCardGcode([{ markdown: portraitText }, { markdown: "# back\n- x" }], s);
  assert.ok(assertPenDownInsideCard(gcode, s) > 50);
  // card position and size are untouched by orientation
  assert.equal(s.card_w, 127);
  assert.equal(s.card_h, 76.2);
});

test("portrait: page top-left maps to the card's rear-right corner and the page is rotated, not mirrored", () => {
  const s = sanitizeSettings({ orientation: "portrait" });
  assert.deepEqual(pageToCard([0, 0], s), [127, 0]); // page top-left -> card top-right (rear, right)
  assert.deepEqual(pageToCard([76.2, 0], s), [127, 76.2]); // page top-right -> card bottom-right (front, right)
  assert.deepEqual(pageToCard([0, 127], s), [0, 0]); // page bottom-left -> card top-left
  // text start: the first stroke point of the portrait layout lands near that corner, inside the margin
  const r = layoutCard(parseMarkdown("Hi"), s);
  assert.deepEqual(r.page, { w: 76.2, h: 127 });
  const [fx, fy] = r.strokes[0][0];
  const [cx, cy] = pageToCard([fx, fy], s);
  assert.ok(cx > s.card_w - 2 * s.margin && cx <= s.card_w - s.margin + 1e-6, `cx ${cx}`);
  assert.ok(cy >= s.margin - 1e-6 && cy < 2 * s.margin, `cy ${cy}`);
  // in bed coordinates that corner is rear-right: X high, Y high
  const bed = buildGcode([strokesToCardFrame([[[0, 0], [0, 10]]], s)], s).gcode;
  assert.ok(bed.includes(`G0 X${s.card_cx + s.card_w / 2 - s.pen_dx} Y${s.card_cy + s.card_h / 2 - s.pen_dy} `));
  // a page-down line (+y) runs toward the card's left (-x): reading direction turns CCW
  const down = strokesToCardFrame([[[10, 10], [10, 20]]], s)[0];
  assert.ok(down[1][0] < down[0][0] && down[1][1] === down[0][1]);
});

test("portrait: preview reports portrait page dimensions and checks overflow against them", () => {
  const land = previewCard([{ markdown: "hello" }], { orientation: "landscape" });
  const port = previewCard([{ markdown: "hello" }], { orientation: "portrait" });
  assert.deepEqual(land.sides[0].page, { w: 127, h: 76.2 });
  assert.deepEqual(port.sides[0].page, { w: 76.2, h: 127 });
  // preview strokes stay in the upright page frame
  for (const st of port.sides[0].strokes) for (const [x, y] of st) {
    assert.ok(x <= 76.2 - 6 + 1e-6 && y <= 127 - 6 + 1e-6);
  }
  // a long word that fits a 115 mm line must wrap and still fit in portrait's 64 mm width
  const w = layoutCard(parseMarkdown("Supercalifragilisticexpialidocious"), sanitizeSettings({ orientation: "portrait" }));
  for (const st of w.strokes) for (const [x] of st) assert.ok(x <= 76.2 - 6 + 1e-6);
  // portrait is taller: more lines fit before overflow
  const lines = Array.from({ length: 12 }, (_, i) => `Line ${i}`).join("\n\n");
  assert.equal(previewCard([{ markdown: lines }], { orientation: "landscape" }).sides[0].overflow, true);
  assert.equal(previewCard([{ markdown: lines }], { orientation: "portrait" }).sides[0].overflow, false);
});

// ---- fonts, horizontal and vertical alignment

const ASCII = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).join("");
const ink = (strokes: number[][][]) => {
  const xs = strokes.flat().map((p) => p[0]);
  const ys = strokes.flat().map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};
const para = (text: string, align?: "left" | "center" | "right") => ({ type: "p" as const, runs: [{ text, bold: false }], ...(align ? { align } : {}) });

for (const id of CARD_FONT_IDS) {
  test(`font ${id}: every printable ASCII glyph renders inside the margins, both orientations`, () => {
    const font = CARD_FONTS[id];
    assert.equal(Object.keys(font.glyphs).length, 94);
    for (const orientation of ["landscape", "portrait"] as const) {
      const s = sanitizeSettings({ font: id, orientation, cap_body: 2 });
      const blocks = [para(ASCII.slice(0, 47)), para(ASCII.slice(47)), { ...para("Bold " + ASCII.slice(0, 20)), runs: [{ text: "Bold " + ASCII.slice(0, 20), bold: true }] }];
      const r = layoutCard(blocks, s);
      assert.deepEqual(r.unsupported, []);
      assert.equal(r.overflow, false);
      assert.ok(r.strokes.length > 94);
      const b = ink(r.strokes);
      assert.ok(b.x0 >= s.margin - 1e-6 && b.x1 <= r.page.w - s.margin + 1e-6, `${id} x ${b.x0}..${b.x1}`);
      assert.ok(b.y0 >= s.margin - 1e-6 && b.y1 <= r.page.h - s.margin + 1e-6, `${id} y ${b.y0}..${b.y1}`);
    }
  });

  test(`font ${id}: G-code keeps every pen-down point inside the card, every alignment, both sides`, () => {
    for (const orientation of ["landscape", "portrait"] as const) {
      for (const valign of ["top", "middle", "bottom"] as const) {
        const s = sanitizeSettings({ font: id, orientation, valign });
        const md = "# Title <!--align:center-->\n\nBody text that wraps across the card for a while. <!--align:right-->\n\n- one <!--align:center-->\n- two\n\n1. first <!--align:right-->";
        const { gcode } = buildCardGcode([{ markdown: md }, { markdown: "back <!--align:center-->" }], s);
        assert.ok(assertPenDownInsideCard(gcode, s) > 50);
      }
    }
  });
}

test("fonts: each font draws different strokes for the same text, and unknown ids fall back to sans", () => {
  const seen = new Set<string>();
  for (const id of CARD_FONT_IDS) seen.add(JSON.stringify(layoutCard([para("Hello world")], { font: id }).strokes));
  assert.equal(seen.size, CARD_FONT_IDS.length);
  assert.equal(sanitizeSettings({}).font, "sans");
  assert.equal(sanitizeSettings({ font: "comic" } as never).font, "sans");
  assert.equal(sanitizeSettings({ font: "serif" }).font, "serif");
  assert.equal(JSON.stringify(layoutCard([para("Hello")], {}).strokes), JSON.stringify(layoutCard([para("Hello")], { font: "sans" }).strokes));
});

test("horizontal alignment: left, centred and right lines land on the margins and the page centre", () => {
  for (const orientation of ["landscape", "portrait"] as const) {
    const s = sanitizeSettings({ orientation });
    const l = layoutCard([para("HIH", "left")], s);
    const c = layoutCard([para("HIH", "center")], s);
    const r = layoutCard([para("HIH", "right")], s);
    const bl = ink(l.strokes), bc = ink(c.strokes), br = ink(r.strokes);
    assert.ok(Math.abs(bl.x0 - s.margin) < 1, `left starts at the margin: ${bl.x0}`);
    assert.ok(Math.abs((bc.x0 + bc.x1) / 2 - l.page.w / 2) < 0.6, `centre ${(bc.x0 + bc.x1) / 2} vs ${l.page.w / 2}`);
    assert.ok(Math.abs(br.x1 - (l.page.w - s.margin)) < 1, `right ends at the margin: ${br.x1}`);
    // same glyphs, same y, just slid sideways
    assert.ok(Math.abs(bl.y0 - bc.y0) < 1e-9 && Math.abs(bl.y1 - br.y1) < 1e-9);
    assert.ok(Math.abs(bc.x1 - bc.x0 - (bl.x1 - bl.x0)) < 1e-6);
  }
});

test("horizontal alignment: applies per block, wrapped lines each align, headings and lists too", () => {
  const blocks = parseMarkdown("# Centre <!--align:center-->\n\nleft body\n\nA second paragraph that is long enough to wrap onto more than one line of the cardH <!--align:right-->\n\n- item <!--align:center-->");
  assert.deepEqual(blocks.map((b) => b.align), ["center", undefined, "right", "center"]);
  const r = layoutCard(blocks, {});
  assert.equal(r.overflow, false);
  // every wrapped right-aligned line ends near the right margin (rows share a baseline: group by y)
  const rows = new Map<number, number>();
  const right = layoutCard([blocks[2]], {});
  for (const st of right.strokes) for (const [x, y] of st) rows.set(Math.round(y / 4), Math.max(rows.get(Math.round(y / 4)) ?? 0, x));
  assert.ok(rows.size >= 2);
  for (const x1 of rows.values()) assert.ok(Math.abs(x1 - (DEFAULT_SETTINGS.card_w - DEFAULT_SETTINGS.margin)) < 1.5, `row end ${x1}`);
});

test("vertical alignment: middle and bottom slide the whole block, top is unchanged", () => {
  for (const orientation of ["landscape", "portrait"] as const) {
    const s = sanitizeSettings({ orientation });
    const md = "# Heading\n\nA line of body text.";
    const top = layoutCard(parseMarkdown(md), { ...s, valign: "top" });
    const mid = layoutCard(parseMarkdown(md), { ...s, valign: "middle" });
    const bot = layoutCard(parseMarkdown(md), { ...s, valign: "bottom" });
    const free = top.page.h - s.margin - top.contentBottom;
    assert.ok(free > 5);
    const dy = (a: typeof top, b: typeof top) => a.strokes[0][0][1] - b.strokes[0][0][1];
    assert.ok(Math.abs(dy(mid, top) - free / 2) < 2e-3, `middle ${dy(mid, top)} vs ${free / 2}`);
    assert.ok(Math.abs(dy(bot, top) - free) < 2e-3);
    assert.ok(Math.abs(bot.contentBottom - (top.page.h - s.margin)) < 2e-3);
    assert.ok(Math.abs(mid.contentBottom - (top.page.h - s.margin - free / 2)) < 2e-3);
    // x untouched, shape unchanged
    assert.equal(mid.strokes[0][0][0], top.strokes[0][0][0]);
    // block is centred between the margins (line boxes), and never leaves them
    const b = ink(bot.strokes);
    assert.ok(b.y1 <= top.page.h - s.margin + 1e-6);
  }
});

test("vertical alignment: overflowing text stays at the top and still drops lines", () => {
  const long = Array.from({ length: 40 }, (_, i) => `Line number ${i} of text`).join("\n\n");
  const a = layoutCard(parseMarkdown(long), { valign: "top" });
  const m = layoutCard(parseMarkdown(long), { valign: "middle" });
  assert.equal(m.overflow, true);
  assert.deepEqual(m.strokes, a.strokes);
  assert.equal(sanitizeSettings({ valign: "middle" }).valign, "middle");
  for (const bad of ["centre", "", 1, null, {}]) assert.equal(sanitizeSettings({ valign: bad } as never).valign, "top");
});

test("alignment markers: old markdown reads as left, markers round-trip through the editor split/join", () => {
  const old = "# Title\n\nSome body text.\n\n- a\n- b\n\n1. one\n2. two\n";
  for (const b of parseMarkdown(old)) assert.equal(b.align, undefined);
  assert.deepEqual(splitAlignment(old).aligns, ["left", "left", "left", "left", "left", "left"]);
  assert.equal(splitAlignment(old).markdown, old);
  // a design with no markers lays out exactly as before the feature (explicit left == absent)
  assert.deepEqual(layoutCard(parseMarkdown(old), {}).strokes, layoutCard(parseMarkdown(old).map((b) => ({ ...b, align: "left" as const })), {}).strokes);

  const md = "# Title <!--align:center-->\n\nBody <!--align:right-->\n\n- a\n- b <!--align:center-->\n\n1. one <!--align:right-->";
  const { markdown, aligns } = splitAlignment(md);
  assert.equal(markdown.includes("<!--"), false);
  assert.deepEqual(aligns, ["center", "right", "left", "center", "right"]);
  assert.equal(joinAlignment(markdown, aligns), md);
  // a marker-only line applies to the next block (the form an MCP caller can write)
  assert.deepEqual(parseMarkdown("<!--align:center-->\n# T\n\nbody").map((b) => b.align), ["center", undefined]);
  // text alone is untouched by the markers; a wrong block count never corrupts the markdown
  assert.deepEqual(parseMarkdown(md).map((b) => b.runs.map((r) => r.text).join("")), parseMarkdown(markdown).map((b) => b.runs.map((r) => r.text).join("")));
  assert.equal(joinAlignment(markdown, ["center"]), markdown);
  // markers inside a code fence are text, not alignment
  assert.equal(parseMarkdown("```\n<!--align:right-->\n```")[0].align, undefined);
});

// ------------------------------------------------------------------ pictures

import {
  checkUploadLength, clipStrokes, decodeRaster, encodeRaster, imageToStrokes, MAX_IMAGE_UPLOAD_BYTES, orderStrokes, sanitizeImages, sniffImageType,
} from "../src/lib/cards/index";
import type { CardImage, GrayRaster } from "../src/lib/cards/index";

const ID = "11111111-2222-4333-8444-555555555555";
const fill = (w: number, h: number, f: (x: number, y: number) => number): GrayRaster => {
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = f(x, y);
  return { w, h, data };
};
const img = (o: Partial<CardImage> = {}): CardImage => ({ id: ID, x: 10, y: 10, w: 40, h: 40, style: "outline", detail: 50, ...o });
const big = { x0: -1000, y0: -1000, x1: 1000, y1: 1000 };
const SET = sanitizeSettings();
const len = (st: [number, number][]) => st.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - st[i][0], p[1] - st[i][1]), 0);
const totalLen = (ss: [number, number][][]) => ss.reduce((a, s) => a + len(s), 0);

test("outline: a black square on white traces one closed, square-ish path", () => {
  // 100 px picture, black square from 30..70 px, placed 40 mm wide: the square is 16 mm on a side.
  const sq = fill(100, 100, (x, y) => (x >= 30 && x < 70 && y >= 30 && y < 70 ? 0 : 255));
  const r = imageToStrokes(sq, img(), SET, big);
  assert.equal(r.strokes.length, 1);
  const st = r.strokes[0];
  assert.deepEqual(st[0], st[st.length - 1], "closed");
  assert.ok(st.length >= 5 && st.length <= 12, `points ${st.length}`);
  assert.ok(Math.abs(len(st) - 64) < 3, `perimeter ${len(st)}`);
  const xs = st.map((p) => p[0]), ys = st.map((p) => p[1]);
  assert.ok(Math.abs(Math.min(...xs) - 22) < 0.8 && Math.abs(Math.max(...xs) - 38) < 0.8);
  assert.ok(Math.abs(Math.min(...ys) - 22) < 0.8 && Math.abs(Math.max(...ys) - 38) < 0.8);
  assert.equal(r.capped, false);
});

test("outline: a white shape on black draws the same outline, not a frame round the picture", () => {
  const inv = fill(100, 100, (x, y) => (x >= 30 && x < 70 && y >= 30 && y < 70 ? 255 : 0));
  const r = imageToStrokes(inv, img(), SET, big);
  assert.equal(r.strokes.length, 1);
  assert.ok(Math.abs(len(r.strokes[0]) - 64) < 3);
});

test("outline: a blank picture draws nothing, and a ring gives an outer and an inner loop", () => {
  assert.equal(imageToStrokes(fill(50, 50, () => 255), img(), SET, big).strokes.length, 0);
  const ring = fill(120, 120, (x, y) => { const d = Math.hypot(x - 60, y - 60); return d < 50 && d > 25 ? 0 : 255; });
  assert.equal(imageToStrokes(ring, img(), SET, big).strokes.length, 2);
});

test("shaded: darker pictures get more lines, and a gradient is inked where it is dark", () => {
  const light = fill(80, 80, () => 215), mid = fill(80, 80, () => 140), dark = fill(80, 80, () => 30);
  const L = (r: GrayRaster) => imageToStrokes(r, img({ style: "shaded" }), SET, big);
  const a = L(light), b = L(mid), c = L(dark);
  assert.ok(a.strokes.length <= b.strokes.length && b.strokes.length < c.strokes.length, `${a.strokes.length} ${b.strokes.length} ${c.strokes.length}`);
  assert.ok(a.lengthMm < b.lengthMm && b.lengthMm < c.lengthMm);
  const ramp = fill(100, 100, (x) => Math.round(255 - (x / 99) * 255));
  const g = imageToStrokes(ramp, img({ style: "shaded", x: 0, y: 0 }), SET, big);
  const half = (lo: number, hi: number) => totalLen(clipStrokes(g.strokes, { x0: lo, y0: -1, x1: hi, y1: 100 }));
  assert.ok(half(20, 40) > half(0, 20) * 1.5, "right half is inked more than the left");
  assert.ok(half(0, 4) < half(36, 40) * 0.25, "the white edge stays nearly bare");
});

test("shaded: the detail slider makes the hatching denser", () => {
  const mid = fill(80, 80, () => 90);
  const lo = imageToStrokes(mid, img({ style: "shaded", detail: 0 }), SET, big);
  const hi = imageToStrokes(mid, img({ style: "shaded", detail: 100 }), SET, big);
  assert.ok(hi.lengthMm > lo.lengthMm * 1.4, `${lo.lengthMm} ${hi.lengthMm}`);
});

test("pictures are ordered nearest-first and clipped to the window", () => {
  const ordered = orderStrokes([[[0, 0], [1, 0]], [[50, 0], [51, 0]], [[2, 0], [3, 0]]]);
  assert.deepEqual(ordered.map((s) => s[0][0]), [0, 2, 50]);
  const flipped = orderStrokes([[[10, 0], [11, 0]], [[0, 0], [9.5, 0]]], [12, 0]);
  assert.deepEqual(flipped[0], [[11, 0], [10, 0]]);
  const clipped = clipStrokes([[[-5, 5], [15, 5]], [[20, 20], [30, 30]]], { x0: 0, y0: 0, x1: 10, y1: 10 });
  assert.deepEqual(clipped, [[[0, 5], [10, 5]]]);
});

test("time budget: a dense picture is simplified to fit and still ends inside the window", () => {
  const dark = fill(200, 200, () => 0);
  const win = { x0: 3, y0: 3, x1: 124, y1: 73 };
  const free = imageToStrokes(dark, img({ style: "shaded", x: 3, y: 3, w: 121, h: 70, detail: 100 }), SET, win, 1e9);
  const r = imageToStrokes(dark, img({ style: "shaded", x: 3, y: 3, w: 121, h: 70, detail: 100 }), SET, win, 300);
  assert.equal(free.capped, false);
  assert.ok(r.capped);
  assert.ok(r.seconds <= 300, `${r.seconds}`);
  assert.ok(r.seconds < free.seconds / 2);
  assert.ok(r.strokes.length > 5);
});

test("sanitizeImages drops junk, clamps numbers and caps the count", () => {
  assert.deepEqual(sanitizeImages(undefined), []);
  assert.deepEqual(sanitizeImages("x"), []);
  const out = sanitizeImages([
    { id: "../../etc/passwd", x: 1 },
    { id: ID.toUpperCase(), x: 1e9, y: NaN, w: -5, h: 1e9, style: "bogus", detail: 500, extra: "x" },
    ...Array.from({ length: 9 }, () => ({ id: ID })),
  ]);
  assert.equal(out.length, 4);
  assert.deepEqual(out[0], { id: ID, x: 400, y: 0, w: 4, h: 400, style: "outline", detail: 100 });
});

test("raster wire format round-trips and rejects the wrong length", () => {
  const r = fill(7, 5, (x, y) => x * 10 + y);
  assert.deepEqual(decodeRaster(encodeRaster(r)), r);
  assert.equal(decodeRaster(encodeRaster(r).slice(0, 20)), null);
});

const imgDoc = (o: Partial<CardImage> = {}, md = ""): { markdown: string; images: CardImage[] } => ({ markdown: md, images: [img(o)] });

for (const orientation of ["landscape", "portrait"] as const) {
  test(`${orientation}: a picture hanging off the card is clipped to the margins and the pen stays on the card`, () => {
    const s = sanitizeSettings({ orientation });
    const sq = fill(100, 100, (x, y) => (x >= 10 && x < 90 && y >= 10 && y < 90 ? 0 : 255));
    const docs = [imgDoc({ x: -30, y: -20, w: 260, h: 200, style: "shaded" }, "# Hi"), imgDoc({ x: 20, y: 10, w: 30, h: 30 })];
    const rasters = { [ID]: sq };
    const { sides, settings } = previewCard(docs, s, rasters);
    const m = settings.margin;
    for (const side of sides) {
      assert.ok(side.images[0].strokes > 0);
      for (const st of side.strokes) for (const [x, y] of st) {
        assert.ok(x >= m - 1e-6 && x <= side.page.w - m + 1e-6, `page x ${x}`);
        assert.ok(y >= m - 1e-6 && y <= side.page.h - m + 1e-6, `page y ${y}`);
      }
    }
    const { gcode, estimatedMinutes } = buildCardGcode(docs, s, { rasters });
    assert.ok(estimatedMinutes >= 1);
    // The existing pen-down assertion: every drawing move is inside the card rectangle.
    const left = s.card_cx - s.card_w / 2, top = s.card_cy + s.card_h / 2;
    let down = false, x = 0, y = 0, n = 0;
    for (const l of code(gcode)) {
      const nx = word(l, "X"), ny = word(l, "Y");
      if (nx !== null) x = nx;
      if (ny !== null) y = ny;
      const z = word(l, "Z");
      if (z !== null && /^G[01] /.test(l) && !l.includes("G91")) down = z <= s.z_down + 1e-9;
      if (down && /^G1 X/.test(l)) {
        n++;
        const cx = x + s.pen_dx - left, cy = top - (y + s.pen_dy);
        assert.ok(cx >= -1e-6 && cx <= s.card_w + 1e-6 && cy >= -1e-6 && cy <= s.card_h + 1e-6, `pen-down ${cx},${cy}`);
      }
    }
    assert.ok(n > 50);
    assert.ok(!/Z-/.test(gcode));
  });
}

test("a card that is only a picture builds; a missing picture refuses", () => {
  const sq = fill(60, 60, (x) => (x < 30 ? 0 : 255));
  const g = buildCardGcode([imgDoc({}, "")], DEFAULT_SETTINGS, { rasters: { [ID]: sq } });
  assert.ok(g.gcode.includes("G1 X"));
  assert.throws(() => buildCardGcode([imgDoc({}, "text")], DEFAULT_SETTINGS, { rasters: {} }), /no longer available/);
  assert.throws(() => buildCardGcode([{ markdown: "" }], DEFAULT_SETTINGS), /is empty/);
});

test("old designs and markdown-only cards are unchanged by the picture code", () => {
  const docs = [{ markdown: sample }, { markdown: "# back" }];
  const base = buildCardGcode(docs, DEFAULT_SETTINGS).gcode;
  assert.equal(buildCardGcode([{ markdown: sample, images: [] }, { markdown: "# back", images: undefined }], DEFAULT_SETTINGS).gcode, base);
  const lay = layoutCard(parseMarkdown(sample), DEFAULT_SETTINGS);
  assert.deepEqual(previewCard([{ markdown: sample }], DEFAULT_SETTINGS).sides[0].strokes, lay.strokes);
  assert.deepEqual(previewCard([{ markdown: sample }], DEFAULT_SETTINGS).sides[0].images, []);
  // Junk images on a doc are ignored, not drawn.
  assert.equal(buildCardGcode([{ markdown: sample, images: [{ id: "nope" } as never] }], DEFAULT_SETTINGS).gcode, buildCardGcode([{ markdown: sample }], DEFAULT_SETTINGS).gcode);
});

test("upload: type comes from the magic bytes, not the name or the browser", () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)]);
  const webp = Buffer.concat([Buffer.from("RIFF", "latin1"), Buffer.alloc(4), Buffer.from("WEBP", "latin1"), Buffer.alloc(8)]);
  const gif = Buffer.from("GIF89a" + "\0".repeat(20), "latin1");
  assert.equal(sniffImageType(png), "png");
  assert.equal(sniffImageType(jpg), "jpeg");
  assert.equal(sniffImageType(webp), "webp");
  assert.equal(sniffImageType(gif), null);
  assert.equal(sniffImageType(Buffer.from("%PDF-1.7 ........")), null);
  assert.equal(sniffImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(sniffImageType(Buffer.alloc(4)), null);
});

test("upload: size cap is checked from content-length before reading", () => {
  assert.equal(MAX_IMAGE_UPLOAD_BYTES, 8 * 1024 * 1024);
  assert.deepEqual(checkUploadLength("1000"), { ok: true, length: 1000 });
  assert.deepEqual(checkUploadLength(String(MAX_IMAGE_UPLOAD_BYTES)), { ok: true, length: MAX_IMAGE_UPLOAD_BYTES });
  const big = checkUploadLength(String(MAX_IMAGE_UPLOAD_BYTES + 1));
  assert.ok(!big.ok && big.status === 413);
  for (const bad of [null, "", "abc", "-5", "1e9", "12 34"]) {
    const r = checkUploadLength(bad);
    assert.ok(!r.ok && r.status === 411, String(bad));
  }
  const zero = checkUploadLength("0");
  assert.ok(!zero.ok && zero.status === 400);
});

// ---- screen fonts: the editor shows the pen's own glyphs

for (const id of CARD_FONT_IDS) {
  test(`screen font ${id}: advances and cap height equal the pen layout's, typographic characters alias the pen's substitutes`, () => {
    const b = readFileSync(`public${PEN_FONT_URLS[id]}`);
    const f = opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
    const pen = CARD_FONTS[id];
    assert.equal(f.unitsPerEm, 2100); // 1 em = the 21 unit cap height, so font-size is the cap in mm
    for (const [c, g] of Object.entries(pen.glyphs)) assert.equal(f.charToGlyph(c).advanceWidth, Math.round(g.half * 200), `${id} ${c}`);
    assert.equal(f.charToGlyph(" ").advanceWidth, pen.spaceAdvance * 100);
    assert.equal(f.charToGlyph("\u2019").index, f.charToGlyph("'").index);
    assert.equal(f.charToGlyph("\u2014").index, f.charToGlyph("-").index);
    assert.equal(f.charToGlyph("\u00a0").index, f.charToGlyph(" ").index);
    assert.equal(f.charToGlyph("\u2026").advanceWidth, 3 * f.charToGlyph(".").advanceWidth!);
    assert.equal(f.charToGlyph("\u00e9").index, f.charToGlyph("?").index);
    // cap height: the top of H sits 21 glyph units above the baseline
    assert.equal(Math.round(f.charToGlyph("H").getBoundingBox().y2! / 100), 21 + Math.round(3.5 / 2));
  });
}

test("the editor's HTML-escaped characters are drawn as the characters", () => {
  const b = parseMarkdown("Fish &amp; chips &lt;3 &gt; none");
  assert.equal(b[0].runs.map((r) => r.text).join(""), "Fish & chips <3 > none");
});

test("held poll: a notify between subscribing and waiting is not lost, and waits time out", async () => {
  const w = new Wakeups();
  const sub = w.subscribe("u");
  w.notify("u"); // lands before wait(): remembered
  assert.equal(await sub.wait(1000), true);
  const t = Date.now();
  assert.equal(await sub.wait(40), false); // nothing since: times out
  assert.ok(Date.now() - t >= 30);
  setTimeout(() => w.notify("u"), 10);
  assert.equal(await sub.wait(2000), true); // wakes early, long before the timeout
  w.notify("other");
  assert.equal(await sub.wait(20), false); // another user's tap does not wake it
  sub.close();
  w.notify("u"); // no subscribers: nothing to do, nothing leaks
});

test("held poll: an aborted request stops waiting at once", async () => {
  const w = new Wakeups();
  const sub = w.subscribe("u");
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 10);
  const t = Date.now();
  assert.equal(await sub.wait(5000, ac.signal), false);
  assert.ok(Date.now() - t < 1000);
  assert.equal(await sub.wait(5000, ac.signal), false); // already aborted: no wait
  sub.close();
});

test("held poll: wait is clamped and only unseen commands wake it", () => {
  assert.equal(clampWaitMs(undefined), 0);
  assert.equal(clampWaitMs("5000"), 0);
  assert.equal(clampWaitMs(-5), 0);
  assert.equal(clampWaitMs(NaN), 0);
  assert.equal(clampWaitMs(250.7), 250);
  assert.equal(clampWaitMs(10 ** 9), MAX_POLL_WAIT_MS);
  assert.ok(MAX_POLL_WAIT_MS < 30_000); // the server calls the bridge offline after 30 s
  const cmds = [{ seq: 4 }, { seq: 5 }]; // delivered until acked
  assert.equal(hasUnseenCommand(cmds, 3, 5), false); // bridge has seen 5: redelivery must not wake it
  assert.equal(hasUnseenCommand(cmds, 3, 4), true);
  assert.equal(hasUnseenCommand(cmds, 3, 0), true);
  assert.equal(hasUnseenCommand(cmds, 5, 0), false);
  assert.equal(hasUnseenCommand([], 0, 0), false);
});

test("editor surface: a card ending in an empty paragraph keeps a box under the caret without moving the flow", () => {
  // iOS WebKit may hide the caret when it lies outside the editable root's box. An empty top-level paragraph is 0 high on
  // purpose, so the root gets one body line of padding there and takes it back with a negative margin.
  for (const s of [sanitizeSettings({}), sanitizeSettings({ cap_body: 4, line_spacing: 1.2, valign: "middle" })]) {
    const css = cardSurfaceCss(s, 127);
    const m = /\.cs-card \.ProseMirror:has\(>p:last-child>br\.ProseMirror-trailingBreak:only-child\)\{padding-bottom:calc\(var\(--u\) \* ([\d.]+)\);margin-bottom:calc\(var\(--u\) \* -([\d.]+)\)\}/.exec(css);
    assert.ok(m, "root rule present (and no nested :has, which browsers reject)");
    assert.equal(Number(m![1]), s.cap_body * s.line_spacing);
    assert.equal(m![1], m![2]); // net zero in the flow
    assert.match(css, /ProseMirror>p:has\(>br\.ProseMirror-trailingBreak:only-child\)\{height:0;margin-top:0\}/); // the pen still skips empty paragraphs
  }
});

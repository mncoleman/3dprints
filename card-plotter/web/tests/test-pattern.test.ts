import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildTestPattern, buildTestPatternGcode, TEST_INSET, sanitizeSettings } from "../src/lib/cards/index";
import { md5Hex } from "../src/lib/md5";
import { make3mf } from "../src/lib/threemf";
import { unzipSync, strFromU8 } from "fflate";

const near = (a: number, b: number, msg?: string) => assert.ok(Math.abs(a - b) < 1e-6, `${msg ?? ""} ${a} vs ${b}`);
// XY moves of the drawing itself (after the header's homing, probe and pen-pause moves).
const moves = (g: string) => g.split("\n").slice(g.split("\n").indexOf("M991 S0 P0")).map((l) => l.split(";")[0].trim()).filter((l) => /^G[01] X/.test(l));
const ax = (l: string, a: string) => Number(new RegExp(`${a}(-?[\\d.]+)`).exec(l)![1]);

for (const [name, over] of [
  ["defaults", {}],
  ["offset pen and moved card", { card_cx: 120.5, card_cy: 131.25, pen_dx: 3.5, pen_dy: -30.75 }],
] as const) {
  test(`test pattern (${name}): rectangle corners land 5 mm inside the card edges in pen-tip coordinates`, () => {
    const s = sanitizeSettings(over);
    const { gcode } = buildTestPatternGcode(over);
    const m = moves(gcode);
    // The first pen-down stroke is the rectangle: its 5 moves start at the first corner (travel G0) then 4 G1 draws.
    const ms = m.filter((l) => /^G[01] X/.test(l));
    const tip = ms.slice(0, 5).map((l) => [ax(l, "X") + s.pen_dx, ax(l, "Y") + s.pen_dy] as const);
    const L = s.card_cx - (s.card_w / 2 - TEST_INSET);
    const R = s.card_cx + (s.card_w / 2 - TEST_INSET);
    const B = s.card_cy + (s.card_h / 2 - TEST_INSET); // rear
    const F = s.card_cy - (s.card_h / 2 - TEST_INSET); // front
    const want = [[L, B], [R, B], [R, F], [L, F], [L, B]];
    tip.forEach(([x, y], i) => {
      near(x, want[i][0], `corner ${i} x`);
      near(y, want[i][1], `corner ${i} y`);
    });
  });
}

test("test pattern: centre cross is at the card centre, BACK sits toward the rear inside the rectangle", () => {
  const s = sanitizeSettings();
  const p = buildTestPattern();
  const [h, v] = p.cross;
  near((h[0][0] + h[1][0]) / 2, s.card_w / 2);
  near(h[0][1], s.card_h / 2);
  near(v[0][0], s.card_w / 2);
  near((v[0][1] + v[1][1]) / 2, s.card_h / 2);
  assert.ok(p.label.length > 0);
  for (const st of p.label) for (const [x, y] of st) {
    assert.ok(x > TEST_INSET && x < s.card_w - TEST_INSET, `label x ${x}`);
    assert.ok(y > TEST_INSET && y < s.card_h / 2 - 5, `label y ${y} is in the rear half, clear of the cross`);
  }
});

test("test pattern: same pipeline as a card (homing, probe, pen pause, safety) and ignores portrait orientation", () => {
  const a = buildTestPatternGcode({ orientation: "portrait" });
  const b = buildTestPatternGcode({ orientation: "landscape" });
  assert.equal(a.gcode, b.gcode);
  const lines = a.gcode.split("\n").map((l) => l.split(";")[0].trim());
  assert.ok(lines.includes("G28 X Y") && lines.includes("G28 Z") && lines.includes("M400 U1"));
  assert.ok(!lines.some((l) => /^G92/.test(l)));
  for (const l of lines) {
    const z = /(?:^|\s)Z(-?[\d.]+)/.exec(l);
    if (z) assert.ok(Number(z[1]) >= 3 || /^G91|^G1 Z5|^G1 Z20/.test(l), l);
  }
});

test("test pattern: the calibration formulas move the drawing the right way", () => {
  // Drawing shifted right by d: left gap = 5 + d, right gap = 5 - d. (R - L) / 2 = -d: move the centre left.
  const d = 1.5;
  const L = 5 + d, R = 5 - d;
  near((R - L) / 2, -d);
  // Drawing shifted toward the rear by d: front gap = 5 + d, back gap = 5 - d. (B - F) / 2 = -d: move the centre toward the front.
  const F = 5 + d, B = 5 - d;
  near((B - F) / 2, -d);
  // And it really is so in G-code: raising card_cx by d moves every pen-tip X by +d.
  const base = moves(buildTestPatternGcode().gcode)[1];
  const moved = moves(buildTestPatternGcode({ card_cx: sanitizeSettings().card_cx + d }).gcode)[1];
  near(ax(moved, "X") - ax(base, "X"), d);
});

test("md5 matches node's", () => {
  for (const s of ["", "abc", "x".repeat(1000), "G1 X1 Y2\n".repeat(5000)]) {
    const b = new TextEncoder().encode(s);
    assert.equal(md5Hex(b), createHash("md5").update(b).digest("hex"));
  }
});

test(".gcode.3mf holds the same G-code, its md5 and the time estimate", () => {
  const built = buildTestPatternGcode();
  const bytes = new TextEncoder().encode(built.gcode);
  const zip = make3mf(bytes, built.estimatedMinutes * 60);
  const files = unzipSync(zip);
  assert.deepEqual(Object.keys(files), ["[Content_Types].xml", "_rels/.rels", "3D/3dmodel.model", "Metadata/plate_1.gcode", "Metadata/plate_1.gcode.md5", "Metadata/slice_info.config"]);
  assert.equal(strFromU8(files["Metadata/plate_1.gcode"]), built.gcode);
  assert.equal(strFromU8(files["Metadata/plate_1.gcode.md5"]), md5Hex(bytes));
  assert.match(strFromU8(files["Metadata/slice_info.config"]), new RegExp(`key="prediction" value="${built.estimatedMinutes * 60}"`));
});

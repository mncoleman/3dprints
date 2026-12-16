// A1 index-card bed guard for pen plotting.
// Coordinates: X right, Y toward the REAR of the printer (Bambu bed coords), origin = guard front-left.
// Render: openscad -D 'part="guard"' -o guard.stl a1_card_guard.scad   (part = guard | test)

part = "guard";
with_tower = true;   // raised pad for the experimental "tower" homing mode; harmless otherwise

/* ---------- guard sheet ---------- */
guard_w   = 250;    // X. A1 bed is 256; leave margin so it prints and sits inside the plate
guard_d   = 250;    // Y
base_t    = 2.4;    // total sheet thickness (magnet pocket + 0.3 mm skin above it)
corner_r  = 6;

/* ---------- card pocket (3x5 in, landscape) ---------- */
card_w    = 127.0;  // 5 in
card_d    = 76.2;   // 3 in
card_clear= 0.9;    // total clearance per axis (PLA pockets print undersize; cards run long)
pocket_z  = 0.8;    // 4 layers at 0.2 mm; card (~0.2 mm) sits ~0.6 mm below the rim so it cannot slide out (0.2 was too shallow)
// pocket centre in guard coords. Pen reaches it from the front; keep it near bed centre.
pocket_cx = guard_w/2;
pocket_cy = guard_d/2 - 10;

/* ---------- finger notches at the short ends ---------- */
notch_r   = 11;
notch_z   = 1.2;    // deeper than the pocket so a fingernail gets under the card

/* ---------- homing tower ----------
   The A1 sets Z by touching the nozzle down. The pen hangs ~4 mm below the nozzle,
   so the nozzle probes on this raised pad while the pen hangs in front of it over flat guard.
   Bed coords of the probe point are set in the G-code (default X128 Y240);
   guard sits centred on the 256 bed, so subtract (256-guard)/2. */
bed_size  = 256;
probe_x   = 128;
probe_y   = 240;
tower_w   = 16;     // generous: absorbs a few mm of placement error
tower_h   = 10.0;   // above guard top; pen drop ~4 mm (varies 1-2 mm per pen) => ~6 mm clearance
tower_cx  = probe_x - (bed_size-guard_w)/2;
tower_cy  = probe_y - (bed_size-guard_d)/2;

/* ---------- magnets (retention: the A1 bed slings in Y) ----------
   The A1 plate is spring steel, so magnets in the underside grip it. 6x2 mm N52 discs, glued. */
mag_d     = 6.3;    // 6 mm magnet + fit clearance
mag_h     = 2.0;    // 2 mm magnet, flush with the underside (any recess weakens the grip)
mag_inset = 14;
mag_pts = [
  [mag_inset, mag_inset], [guard_w/2, mag_inset], [guard_w-mag_inset, mag_inset],
  [mag_inset, guard_d/2], [guard_w-mag_inset, guard_d/2],
  [mag_inset, guard_d-mag_inset], [guard_w-mag_inset, guard_d-mag_inset],
  [guard_w/2 - card_w/2 - 18, pocket_cy], [guard_w/2 + card_w/2 + 18, pocket_cy]
];

$fn = 64;

module rounded_plate(w, d, t, r) {
  linear_extrude(t) offset(r) offset(-r) square([w, d]);
}

module card_cut() {
  pw = card_w + card_clear; pd = card_d + card_clear;
  // pocket
  translate([pocket_cx - pw/2, pocket_cy - pd/2, base_t - pocket_z]) cube([pw, pd, pocket_z + 1]);
  // finger notches on both short ends (half-discs reaching under the card edge)
  for (sx = [-1, 1])
    translate([pocket_cx + sx*pw/2, pocket_cy, base_t - notch_z]) cylinder(r = notch_r, h = notch_z + 1);
}

module guard() {
  difference() {
    union() {
      rounded_plate(guard_w, guard_d, base_t, corner_r);
      // homing tower, chamfered so nothing snags it
      if (with_tower) translate([tower_cx, tower_cy, base_t])
        hull() {
          translate([-tower_w/2, -tower_w/2, 0]) cube([tower_w, tower_w, 0.01]);
          translate([-tower_w/2 + 1, -tower_w/2 + 1, tower_h - 0.01]) cube([tower_w - 2, tower_w - 2, 0.01]);
        }
    }
    card_cut();
    for (p = mag_pts) translate([p[0], p[1], -0.01]) cylinder(d = mag_d, h = mag_h + 0.01);
    // label, debossed 0.4 mm, front-left (away from pen paths)
    translate([40, 6, base_t - 0.4]) linear_extrude(1) text("A1 CARD GUARD 3x5", size = 5, font = "Liberation Sans:style=Bold");
  }
}

// Fit test, print this first: pocket corner + notch + magnet pocket.
module test_corner() {
  pw = card_w + card_clear; pd = card_d + card_clear;
  x0 = pocket_cx + pw/2 - 30; y0 = pocket_cy - pd/2 - 15;
  difference() {
    intersection() { guard(); translate([x0, y0, -1]) cube([50, 60, 20]); }
    translate([x0 + 40, y0 + 8, -0.01]) cylinder(d = mag_d, h = mag_h + 0.01);
  }
}

module test_tower() {
  difference() {
    intersection() { guard(); translate([tower_cx - 15, tower_cy - 15, -1]) cube([30, 30, 30]); }
    translate([tower_cx - 9, tower_cy - 9, -0.01]) cylinder(d = mag_d, h = mag_h + 0.01);
  }
}

if (part == "guard") guard();
else test_corner();  // fit test is the pocket corner only; the tower needs no fit check

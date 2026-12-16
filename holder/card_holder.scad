// A1 index-card holder + L fence clips (replaces the full-bed guard).
// Coordinates: bed coords, X right, Y toward the REAR, Z up, origin = bed front-left
// corner on the plate surface. The 256 x 256 plate is assumed; the clip tips are
// springs that take up about +/-1 mm, so the real plate size need not be measured.
//
// Parts (openscad -D 'part="..."'):
//   holder       card holder, print as is (magnet pockets open on the bed side)
//   clip_side    left/right clip (print 4), printed upside down: arm top on the bed
//   clip_end     back clip (print 2), same
//   clip_front   front clip (print 1): arm is lip_d longer, it hooks the plate's front lip
//   test         one side clip + a holder corner, to check fit before the full print
//   layout       everything placed on the bed, for the preview only

part = "layout";

/* ---------- bed ---------- */
bed      = 256;
bed_cx   = bed/2;
bed_cy   = bed/2;

/* ---------- magnets: 6 x 2 mm N52 discs, glued, flush with the underside ---------- */
mag_d    = 6.3;
mag_h    = 2.0;
t        = 2.4;      // part thickness: magnet + 0.4 mm skin, same as the old guard

/* ---------- holder ---------- */
card_w     = 127.0;  // 5 in, X (landscape)
card_d     = 76.2;   // 3 in, Y
card_clear = 0.9;
pocket_z   = 0.8;    // card sits ~0.6 mm below the rim
border     = 10;
hw = card_w + card_clear + 2*border;   // 147.9
hd = card_d + card_clear + 2*border;   // 97.1
h_r        = 4;
notch_r    = 11;
notch_z    = 1.2;
// holder magnets: corners + middle of the long sides, all clear of the pocket
h_mag = [for (sx=[-1,1], sy=[-1,1]) [sx*(hw/2-5), sy*(hd/2-5)],
         [0, -(hd/2-5)], [0, hd/2-5]];

/* ---------- clips ---------- */
clip_w   = 20;       // across the arm
leg_t    = 3;        // the L's short leg, outside the plate edge
leg_drop = 6;        // how far the leg hangs below the plate surface (plate + top of heatbed)
gap      = 2.6;      // room for the spring leaf to bend
leaf_t   = 1.2;      // leaf thickness (PETG)
bump     = 1.0;      // contact bump on the leaf's free end
preload  = 1.0;      // leaf bends this much at the nominal plate size
// arm length to the leaf root, from the leg's inner face (= the plate edge)
function arm_len(D) = D + preload - bump - leaf_t - gap;
// distance from plate edge to the holder face each clip meets
D_side = bed_cx - hw/2;   // left/right clips
D_end  = bed_cy - hd/2;   // front/back clips
// clip positions along their edge (offset from the holder centre)
side_off = 25;       // left/right clips at Y = centre +/- this (clear of the finger notches)
end_off  = 50;       // front/back clips at X = centre +/- this (front-left probe at X40 stays clear)
c_mag_from_edge = [10, 24];   // two magnets along the arm, from the plate edge
// Bambu PEI plate: the front edge has a lip that sticks out lip_d past the square body
// from about X72 (slope start) / X84 (full) to the right edge; the rear has a handle tab
// at X94-165, 8 deep. Measured from the GrabCAD render of the plate (257 mm square).
lip_d = 10.0;

$fn = 64;

module rplate(w, d, h, r) { linear_extrude(h) offset(r) offset(-r) square([w, d], center=true); }

module holder() {
  pw = card_w + card_clear; pd = card_d + card_clear;
  difference() {
    rplate(hw, hd, t, h_r);
    translate([-pw/2, -pd/2, t - pocket_z]) cube([pw, pd, pocket_z + 1]);
    for (sx=[-1,1]) translate([sx*pw/2, 0, t - notch_z]) cylinder(r=notch_r, h=notch_z+1);
    for (p=h_mag) translate([p[0], p[1], -0.01]) cylinder(d=mag_d, h=mag_h+0.01);
    translate([0, -(hd/2-5), t-0.4]) linear_extrude(1)
      text("A1 CARD 3x5", size=3.5, halign="center", valign="center", font="Liberation Sans:style=Bold");
  }
}

// One clip in its own frame: x = distance in from the plate edge (leg inner face at x=0),
// y across the arm (centred), z up from the plate surface.
module clip(D) {
  L = arm_len(D);
  difference() {
    union() {
      translate([0, -clip_w/2, 0]) cube([L, clip_w, t]);                       // arm
      translate([-leg_t, -clip_w/2, -leg_drop]) cube([leg_t, clip_w, leg_drop + t]); // leg
      // leaf: root on one side, free end bends toward the arm
      translate([L, -clip_w/2, 0]) cube([gap + leaf_t, 3, t]);                 // root
      translate([L + gap, -clip_w/2, 0]) cube([leaf_t, clip_w, t]);            // leaf
      translate([L + gap + leaf_t - 0.01, clip_w/2 - 5, 0]) cube([bump, 4, t]); // bump
    }
    for (m = c_mag_from_edge) translate([m, 0, -0.01]) cylinder(d=mag_d, h=mag_h+0.01);
  }
}

// print orientation: flipped so the arm's top face is on the bed, leg pointing up
module print_flip() { rotate([180,0,0]) translate([0,0,-t]) children(); }

module layout() {
  color("white") translate([bed_cx, bed_cy, 0]) holder();
  for (s=[-1,1]) {
    // left clip faces +X, right clip faces -X
    color("orange") translate([0, bed_cy + s*side_off, 0]) clip(D_side);
    color("orange") translate([bed, bed_cy + s*side_off, 0]) rotate([0,0,180]) clip(D_side);
    // back clips face -Y (they straddle the rear tab)
    color("orange") translate([bed_cx + s*end_off, bed, 0]) rotate([0,0,-90]) clip(D_end);
  }
  // one front clip, centred, hooked over the lip
  color("orange") translate([bed_cx, -lip_d, 0]) rotate([0,0,90]) clip(D_end + lip_d);
  %translate([0,0,-1]) cube([bed, bed, 1]);
  %translate([84,-lip_d,-1]) cube([bed-84, lip_d, 1]);
}

module test() {
  print_flip() clip(D_side);
  translate([30, 40, 0]) intersection() {
    holder();
    translate([hw/2 - 40, -hd/2 - 1, -1]) cube([42, 45, 10]);
  }
}

if (part == "holder") holder();
else if (part == "clip_side") print_flip() clip(D_side);
else if (part == "clip_end") print_flip() clip(D_end);
else if (part == "clip_front") print_flip() clip(D_end + lip_d);
else if (part == "test") test();
else layout();

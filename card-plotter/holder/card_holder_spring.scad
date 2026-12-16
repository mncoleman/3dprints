// A1 index-card holder, spring-arm version.
// The holder floats in the middle of the plate. Four separate spring arms clip into it, one per side. Each arm
// is stretched by hand and hooked over the plate edge with a deep L, so all four pull outward and hold the
// holder centred under tension. Magnets in the holder and arms keep everything flat on the plate.
//
// Coordinates: bed coords, X right, Y toward the REAR, Z up, origin = plate front-left corner on its surface.
// Parts (openscad -D 'part="..."'):
//   holder       the card holder (PLA is fine), magnet pockets open on the underside
//   arm_side     left/right arm (print 2, PETG), printed upside down: arm top on the bed, leg up
//   arm_front    front arm (print 1, PETG): hooks over the plate's front lip
//   arm_back     back arm (print 1, PETG): hooks over the plate's rear handle tab
//   layout       everything placed on the plate, for the preview
//   spring       one spring section on its own (fit / stiffness test print)

part = "layout";

/* ---------- plate (Bambu PEI plate on the A1; front lip and rear handle measured from a render) ---------- */
bed = 256; bed_cx = bed/2; bed_cy = bed/2;
lip_d = 10.0;          // front lip sticks out this far past the square body (X ~84 .. right edge)
tab_d = 8.0;           // rear handle tab (X ~94 .. 165)

/* ---------- magnets: 6 x 2 mm discs ---------- */
mag_d = 6.3; mag_h = 2.0;
t     = 3.0;           // holder and arm thickness: 2.0 magnet pocket + 1.0 mm roof

/* ---------- holder ---------- */
card_w = 127.0; card_d = 76.2; card_clear = 0.9;
pocket_z = 0.8; border = 10;
hw = card_w + card_clear + 2*border;   // 147.9
hd = card_d + card_clear + 2*border;   // 97.1
h_r = 4; notch_r = 11; notch_z = 1.2;
// magnets: 4 corners + 2 on the long sides, away from the arm sockets and the label
h_mag = concat([for (sx=[-1,1], sy=[-1,1]) [sx*(hw/2-5), sy*(hd/2-5)]], [[-52, hd/2-5], [52, -(hd/2-5)]]);

/* ---------- arm sockets (T slots through the holder, open at the edge) ---------- */
side_s = 25;           // side arms: two T heads at Y = +/- side_s from the holder centre (clear of the finger notches)
end_s  = 30;           // front/back arms: two T heads at X = +/- end_s
neck_w = 4.5; neck_l = 3.0;     // socket neck (from the holder edge inward)
bar_w  = 14.0; bar_l = 3.5;     // socket bar
clr    = 0.25;                  // fit clearance per side

/* ---------- arm ---------- */
yoke_gap = 0.5;        // gap between the holder edge and the arm's crossbar
yoke_w   = 6.0;        // crossbar width (along the pull)
// spring: a chain of closed rectangular rings pulled centre to centre (see the README for the numbers)
ring_n = 3;            // rings
ring_L = 28;           // ring span (across the arm), bar centre lines
ring_h = 3.0;          // ring depth (along the pull), bar centre lines
ring_w = 1.2;          // bar width
link_l = 3.0;          // link length (bar centre line to bar centre line)
link_w = 3.0;          // link width: the links only carry the pull, so they are thick (they must not snap)
end_w  = 4.0;          // the two end links (to the crossbar and to the straight part)
fillet = 0.5;          // round the inside corners where links meet the ring bars
spring_len = ring_n*(ring_h + link_l) + link_l;
preload = 4.0;         // the arm is this much shorter than the gap it spans: stretch it 4 mm to hook it on (~4 N)
beam_w  = 10;          // straight part of the arm
pad_l = 18; pad_w = 16; // hook pad with two magnets
leg_t = 3.0;
leg_drop = 12;         // how far the hook leg hangs below the plate surface (double the first clips)

$fn = 48;

module rplate(w, d, h, r) { linear_extrude(h) offset(r) offset(-r) square([w, d], center=true); }

// T socket in the holder's local frame: edge at x=0, holder toward -x.
module socket2d() {
  translate([-neck_l - 0.01, -neck_w/2]) square([neck_l + 0.02, neck_w]);
  translate([-neck_l - bar_l, -bar_w/2]) square([bar_l, bar_w]);
}

module holder() {
  pw = card_w + card_clear; pd = card_d + card_clear;
  difference() {
    rplate(hw, hd, t, h_r);
    translate([-pw/2, -pd/2, t - pocket_z]) cube([pw, pd, pocket_z + 1]);
    for (sx=[-1,1]) translate([sx*pw/2, 0, t - notch_z]) cylinder(r=notch_r, h=notch_z+1);
    for (p=h_mag) translate([p[0], p[1], -0.01]) cylinder(d=mag_d, h=mag_h+0.01);
    // arm sockets, through the full thickness
    for (sy=[-1,1]) {
      translate([ hw/2, sy*side_s, -1]) linear_extrude(t+2) socket2d();
      translate([-hw/2, sy*side_s, -1]) rotate(180) linear_extrude(t+2) socket2d();
    }
    for (sx=[-1,1]) {
      translate([sx*end_s,  hd/2, -1]) rotate(90)  linear_extrude(t+2) socket2d();
      translate([sx*end_s, -hd/2, -1]) rotate(-90) linear_extrude(t+2) socket2d();
    }
    // label on the front border, between the front sockets, with no magnet under it
    translate([0, -(hd/2-5), t-0.4]) linear_extrude(1)
      text("A1 CARD 3x5", size=3.5, halign="center", valign="center", font="Liberation Sans:style=Bold");
  }
}

// One ring chain along +x from x=0 to x=spring_len, centred on y=0, height t.
module spring2d() {
  offset(r = -fillet) offset(r = fillet) {   // concave fillets only (the gaps are wider than 2 x fillet)
    for (i=[0:ring_n-1]) {
      x0 = link_l + i*(ring_h + link_l);
      difference() {
        translate([x0 - ring_w/2, -ring_L/2 - ring_w/2]) square([ring_h + ring_w, ring_L + ring_w]);
        translate([x0 + ring_w/2, -ring_L/2 + ring_w/2]) square([ring_h - ring_w, ring_L - ring_w]);
      }
    }
    for (i=[0:ring_n]) {
      lw = (i == 0 || i == ring_n) ? end_w : link_w;
      translate([i*(ring_h + link_l) - 0.01, -lw/2]) square([link_l + 0.02, lw]);
    }
  }
}

// One arm in its own frame: x = 0 at the holder edge, x grows toward the plate edge; the leg's inner face is at
// x = span - preload (span = holder edge to plate edge). s = T-head spacing (half), along y.
module arm(span, s) {
  hx = span - preload;                       // leg inner face, unstretched
  sx0 = yoke_gap + yoke_w;                   // spring starts here
  sx1 = sx0 + spring_len;                    // spring ends here
  px0 = hx - pad_l;                          // hook pad starts here
  assert(px0 > sx1 + 2, "arm too short for the spring: shrink ring_n");
  difference() {
    union() {
      linear_extrude(t) {
        // T heads (they drop into the holder's sockets) and the crossbar
        for (sy=[-1,1]) translate([0, sy*s]) {
          translate([-neck_l - bar_l + clr, -bar_w/2 + clr]) square([bar_l - 2*clr, bar_w - 2*clr]);
          translate([-neck_l - 0.5, -neck_w/2 + clr]) square([neck_l + 0.5 + yoke_gap + 0.01, neck_w - 2*clr]);
        }
        translate([yoke_gap, -s - bar_w/2]) square([yoke_w, 2*s + bar_w]);
        translate([sx0 - 0.01, 0]) spring2d();
        translate([sx1 - 0.02, -beam_w/2]) square([px0 - sx1 + 0.04, beam_w]);   // straight part
        translate([px0, -pad_w/2]) square([pad_l, pad_w]);                          // hook pad
      }
      translate([hx, -pad_w/2, -leg_drop]) cube([leg_t, pad_w, leg_drop + t]);      // the L's leg
    }
    // two magnets in the pad, one more in the straight part if it is long enough
    for (m=[5, 13]) translate([hx - m, 0, -0.01]) cylinder(d=mag_d, h=mag_h+0.01);
    if (px0 - sx1 > 12) translate([(sx1 + px0)/2, 0, -0.01]) cylinder(d=mag_d, h=mag_h+0.01);
  }
}

// spans from the holder edge to the plate edge (front and back include the lip / handle tab)
span_side  = bed_cx - hw/2;                // 54.05
span_front = bed_cy - hd/2 + lip_d;        // 89.45
span_back  = bed - bed_cy - hd/2 + tab_d;  // 87.45

module print_flip() { rotate([180,0,0]) translate([0,0,-t]) children(); }

module layout(stretched = true) {
  pre = stretched ? preload : 0;
  color("white") translate([bed_cx, bed_cy, 0]) holder();
  color("orange") translate([bed_cx + hw/2, bed_cy, 0]) arm(span_side + pre, side_s);
  color("orange") translate([bed_cx - hw/2, bed_cy, 0]) rotate(180) arm(span_side + pre, side_s);
  color("orange") translate([bed_cx, bed_cy + hd/2, 0]) rotate(90) arm(span_back + pre, end_s);
  color("orange") translate([bed_cx, bed_cy - hd/2, 0]) rotate(-90) arm(span_front + pre, end_s);
  color("#4a5060") {   // the PEI plate (with its front lip and rear handle tab), for the preview only
    translate([0,0,-1]) cube([bed, bed, 1]);
    translate([84,-lip_d,-1]) cube([bed-84, lip_d, 1]);
    translate([94,bed,-1]) cube([71, tab_d, 1]);
  }
}

if (part == "holder") holder();
else if (part == "arm_side")  print_flip() arm(span_side, side_s);
else if (part == "arm_front") print_flip() arm(span_front, end_s);
else if (part == "arm_back")  print_flip() arm(span_back, end_s);
else if (part == "spring") linear_extrude(t) spring2d();
else layout();

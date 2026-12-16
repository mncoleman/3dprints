// Modular, stiff, screw-free pen holder that mounts on the Cap of the MakerWorld "A1 Plotter Module" (model 2433877;
// the Cap is not part of this project: get it from MakerWorld).  Two families share the dovetail, pen axis and flexure:
//   fam "S" : Tube_S (square bore, keyed coupler).  Coupler 13.7 across, pens / refills ~2 .. 11.5 mm.
//             keyed=false gives the round version, which also fits the module's own Tube.
//   fam "L" : Tube_L + Carrier_L.  Coupler OD 17.8, pens ~11.5 .. 16 mm.
//
// Pen holding = a centred 4/6/8-finger collet at the NOSE of the holder (right next to the pen tip, so refills are
// guided there), driven by a screw-on nut.  Parts per family:
//   Carrier   : spring + pen block, snap seat for the coupler            (print flat)
//   Coupler   : long tube; snaps into the carrier; threaded collar at its lower end; optional rear stop (print upright)
//   Collet    : short cartridge, one per diameter RANGE; plugs into the coupler's lower socket (print tip up)
//   Nut       : screws onto the coupler collar, its internal cone closes the collet fingers (print flat on its face)
//
// Frames: carrier part frame (x width, y pen axis, z height), pen axis at x=CX, z=ZC, positioned to fit the Cap.
// Build one part:  openscad -D 'part="collet"' -D 'fam="S"' -D col_lo=5 -D col_hi=8.5 -o x.stl pen_holder.scad
// parts: carrier | coupler | collet | collet_print (tip up, as printed) | nut | spacers | tube_l | tube_s (keyed S)

part       = "none";
fam        = "S";      // "S" = small family, "L" = large Tube_L
cp_bore    = 11.8;     // coupler bore (pen coupler 11.8 / refill coupler 5.3 for S, 16.3 for L)
cp_closed  = false;    // true = closed top: the pen / refill back end rests on it (fixed stop)
col_lo     = 5;        // collet range: smallest diameter it clamps
col_hi     = 8.5;      //               largest diameter it clamps (the pen slides through freely up to this)
$fn        = 96;

// ------------------------------------------------------------------ family numbers
isS       = (fam == "S");
CX        = 128.10;                  // pen axis x
ZC        = isS ? 10.0 : 11.5;       // pen axis z (in the part frame)
H         = isS ? 20.0 : 23.0;       // part height
BORE_D    = isS ? 14.0 : 18.0;       // carrier / Tube bore (round version)
NW        = isS ? 22 : 25;           // width of the moving block
OD        = isS ? 13.7 : 17.8;       // coupler outer diameter = the common interface of the family
LEDGE_D   = isS ? 12.0 : 16.4;       // hole behind the seating ledge (largest pen)
BUMP_H    = isS ? 0.4 : 0.3;         // snap ring height
// collet / collar numbers
R_TIP     = isS ? 7.2 : 9.4;         // collet outer radius at the fingertip
R_TOP     = R_TIP + 2.4;             // ... at the top of the cone
R_COL     = isS ? 11.0 : 13.4;       // collar thread major radius
SPIG_R    = isS ? 7.8 : 9.8;         // collet spigot radius; coupler socket is +0.1
TANA      = 0.325;                   // collet cone (18 degree half angle)
LF        = 17;                      // finger length
T_SH      = 1.0;                     // finger shell thickness
// square (keyed) interface, fam S: the coupler body is square so it cannot spin while the nut is tightened
keyed     = isS;
SQ_RC     = 1.5;                     // coupler corner radius
SQ_TUBE   = OD + 0.30;               // Tube bore (across flats): passes the coupler and its snap bumps
SQ_CAR_X  = OD + 0.20;               // carrier bore, width (vertical walls as printed)
SQ_CAR_Z  = OD + 0.40;               // carrier bore, height (the printed roof bridges and sags a little)
module rsq(w, d, r) { offset(r) square([w - 2*r, d - 2*r], center = true); }   // rounded rectangle, centred
// tube socket interface (fam S): the carrier stub fits a 16.0 x 18.05 socket
STUB_X0   = 120.18;  STUB_X1 = 136.02;  STUB_Z1 = 17.92;
STUB_Y0   = 37.25;     // stub tip (0.1 short of the socket floor so the shoulder, not the tip, seats)
Y_SH      = 47.15;     // shoulder face: seats on the Tube end face
STUB_RL   = 10.2;      // fam L round stub radius (Tube_L socket 10.35)

// ------------------------------------------------------------------ flexure design numbers
base_top  = 54.3;      // top of the fixed base bar
t_leaf    = 1.7;       // leaf thickness
g_leaf    = 0.9;       // gap between leaves
xcl       = 112.15;    // left  hairpin centre
xcr       = 143.85;    // right hairpin centre
n_full    = 3;         // full-width leaves
stop_gap  = 1.5;       // hard stop: allowed pen travel before the block hits the frame
col_w     = 2.5;       // stop column width
Y_TOP     = 75.0;      // end of the moving block
Y_LEDGE   = 71.0;      // coupler seats here (repeatable axial position)

// ------------------------------------------------------------------ threads (nut / collar): 45 degree flanks
T_P = 3.0;  T_D = 1.0;  T_CF = 0.5;   // pitch, depth, crest flat
T_CLR = 0.25;                          // radial clearance of the nut thread

function tdepth(u, p, d, cf) =
    let(rf = p - cf - 2*d, a = rf/2)
    u < a ? 0 : u < a+d ? (u-a) : u < a+d+cf ? d : u < a+2*d+cf ? d-(u-(a+d+cf)) : 0;

module thread2d(rr, N = 120) {
    polygon([for (i = [0:N-1]) let(th = 360*i/N, r = rr + tdepth(T_P*i/N, T_P, T_D, T_CF)) [r*cos(th), r*sin(th)]]);
}
module thread_rod(rr, h) {   // right-hand helical thread, axis z, starts at z=0
    linear_extrude(height = h, twist = -360*h/T_P, slices = ceil(360*h/T_P/6), convexity = 10) thread2d(rr);
}

// 2D shape in (x,z) extruded along +y from y0 to y1
module yprism(y0, y1) { translate([0, y1, 0]) rotate([90, 0, 0]) linear_extrude(height = y1 - y0) children(); }

module stub2d() {
    if (isS)
        polygon([[STUB_X0+1, 0], [STUB_X1-1, 0], [STUB_X1, 1], [STUB_X1, STUB_Z1-1],
                 [STUB_X1-1, STUB_Z1], [STUB_X0+1, STUB_Z1], [STUB_X0, STUB_Z1-1], [STUB_X0, 1]]);
    else translate([CX, ZC]) circle(STUB_RL, $fn = 96);
}

R_hp = t_leaf + g_leaf/2;
function ya(i) = base_top + g_leaf + (i-1)*(t_leaf+g_leaf);   // bottom y of leaf i (1..n_full+1)
ya_last = ya(n_full+1);                                        // the half leaf that joins the block

module hairpin(xc, ym, left) {
    intersection() {
        difference() { translate([xc, ym]) circle(R_hp, $fn = 48); translate([xc, ym]) circle(g_leaf/2, $fn = 24); }
        translate([left ? xc-R_hp-1 : xc, ym-R_hp-1]) square([R_hp+1, 2*R_hp+2]);
    }
}

module planform() {
    translate([104, Y_SH]) square([48.2, base_top - Y_SH]);                    // fixed base bar
    for (i = [1:n_full]) translate([xcl, ya(i)]) square([xcr - xcl, t_leaf]);   // leaves
    translate([138, ya_last]) square([xcr - 138, t_leaf]);                      // half leaf joining the block
    hairpin(xcl, base_top + g_leaf/2, true);
    for (i = [1:n_full]) hairpin(i % 2 == 1 ? xcr : xcl, ya(i) + t_leaf + g_leaf/2, i % 2 != 1);
    translate([CX - NW/2, ya_last]) square([NW, Y_TOP - ya_last]);              // moving block
    translate([108, 66]) square([40, 2]);                                       // wings (hard stop)
    ly = 68 + stop_gap;                                                         // fixed columns + lips
    translate([104, base_top - 0.01]) square([col_w, ly + 1.8 - base_top]);
    translate([152.2 - col_w, base_top - 0.01]) square([col_w, ly + 1.8 - base_top]);
    translate([104, ly]) square([8, 1.8]);
    translate([144.2, ly]) square([8, 1.8]);
}

module carrier() {
    difference() {
        union() {
            linear_extrude(height = H) planform();
            if (isS) hull() {   // stub with a 45 degree lead-in chamfer at its tip
                yprism(STUB_Y0, STUB_Y0 + 0.01) offset(delta = -1.3) stub2d();
                yprism(STUB_Y0 + 1.3, Y_SH + 0.05) stub2d();
            } else translate([CX, STUB_Y0, ZC]) rotate([-90, 0, 0]) {
                cylinder(r1 = STUB_RL - 1.3, r2 = STUB_RL, h = 1.3, $fn = 96);
                translate([0, 0, 1.29]) cylinder(r = STUB_RL, h = Y_SH + 0.05 - STUB_Y0 - 1.29, $fn = 96);
            }
        }
        // coupler bore, then a smaller hole behind the seating ledge
        if (keyed) yprism(STUB_Y0 - 1, Y_LEDGE) translate([CX, ZC]) rsq(SQ_CAR_X, SQ_CAR_Z, SQ_RC + 0.15);
        else translate([CX, STUB_Y0 - 1, ZC]) rotate([-90, 0, 0]) cylinder(d = BORE_D, h = Y_LEDGE - STUB_Y0 + 1);
        if (keyed) translate([CX, STUB_Y0, ZC]) rotate([-90, 0, 0]) translate([0, 0, -0.01])   // lead-in chamfer
            linear_extrude(1.0, scale = [SQ_CAR_X/(SQ_CAR_X + 2), SQ_CAR_Z/(SQ_CAR_Z + 2)]) rsq(SQ_CAR_X + 2, SQ_CAR_Z + 2, SQ_RC + 1);
        translate([CX, Y_LEDGE - 1, ZC]) rotate([-90, 0, 0]) cylinder(d = LEDGE_D, h = Y_TOP - Y_LEDGE + 2);
        // snap groove for the coupler's bump ring
        r0 = OD/2;
        gpoly = [[r0+0.05, Y_LEDGE-2.8], [r0+BUMP_H+0.1, Y_LEDGE-4.3], [r0+BUMP_H+0.1, Y_LEDGE-5.1], [r0+0.05, Y_LEDGE-5.7]];
        if (keyed) translate([CX, 0, ZC]) rotate([-90, 0, 0]) for (a = [0 : 90 : 270]) rotate(a)   // one groove per flat
            rotate([90, 0, 0]) linear_extrude(OD - 2*SQ_RC, center = true) polygon([for (q = gpoly) [q[0] + (a % 180 == 0 ? 0.1 : 0.2), q[1]]]);
        else translate([CX, 0, ZC]) rotate([-90, 0, 0]) rotate_extrude($fn = 96) polygon(gpoly);
    }
}

// ------------------------------------------------------------------ coupler (the long tube)
CT        = 12.5;                          // threaded collar length
COL_ROOT  = R_COL - T_D;                   // collar thread root radius
NECK_L    = COL_ROOT - OD/2;               // 45 degree chamfer from collar to the tube body
Z_TUBE    = CT + NECK_L + 0.5;             // coupler z of the Tube end face
TUBE_END_Y= 4.85;                          // spring-frame y of the Tube end face
CP_Z0_Y   = TUBE_END_Y - Z_TUBE;           // spring-frame y of coupler z=0 (collar bottom face)
CP_L      = Y_LEDGE - CP_Z0_Y;             // coupler length
ZC0       = LF + 1;                        // collet z of the coupler's bottom face
SOCK_D    = 6.5;                           // socket depth for the collet spigot

module coupler(bore_d = cp_bore, closed = cp_closed) {
    L = CP_L;  r0 = OD/2;
    r_b = max(bore_d/2, r0 - 2.4);                       // finger-zone bore (finger wall <= 2.4 mm)
    slope = 1.4/BUMP_H;
    module slots(z0, h) { for (a = [0, 90]) rotate(a + 45) translate([-OD, -0.5, z0]) cube([2*OD, 1.0, h]); }
    difference() {
        union() {
            thread_rod(COL_ROOT, CT);
            bpoly = [[r0-0.6, L-4.4+(BUMP_H+0.6)*slope], [r0+BUMP_H, L-4.4], [r0+BUMP_H, L-5.0], [r0-0.6, L-5.0-(BUMP_H+0.6)*0.6/BUMP_H]];
            if (keyed) {
                hull() {   // 45 degree-ish neck from the round collar to the square body
                    translate([0, 0, CT - 0.01]) cylinder(r = COL_ROOT, h = 0.01, $fn = 96);
                    translate([0, 0, CT + NECK_L - 0.02]) linear_extrude(0.01) rsq(OD, OD, SQ_RC);
                }
                translate([0, 0, CT + NECK_L - 0.02]) linear_extrude(L - CT - NECK_L + 0.02) rsq(OD, OD, SQ_RC);
                // snap bumps, one per flat (the slits run through the corners, so each flat is a finger)
                for (a = [0 : 90 : 270]) rotate(a) rotate([90, 0, 0]) linear_extrude(OD - 2*SQ_RC - 1.5, center = true) polygon(bpoly);
            } else {
                translate([0, 0, CT - 0.01]) cylinder(r1 = COL_ROOT, r2 = r0, h = NECK_L + 0.01, $fn = 96);
                translate([0, 0, CT + NECK_L - 0.02]) cylinder(r = r0, h = L - CT - NECK_L + 0.02, $fn = 96);
                // snap bump ring (ramp on the leading/top side, steeper catch face below), starts inside the wall
                rotate_extrude($fn = 96) polygon(bpoly);
            }
        }
        // collet socket with a 45 degree countersink (matches the collet's cone-shaped root)
        translate([0, 0, -0.01]) cylinder(r1 = R_TOP + 0.1, r2 = SPIG_R + 0.1, h = R_TOP - SPIG_R + 0.01, $fn = 96);
        translate([0, 0, -1]) cylinder(r = SPIG_R + 0.1, h = SOCK_D + 1, $fn = 96);
        translate([0, 0, -1]) cylinder(d = bore_d, h = (closed ? L - 2 : L + 1) + 1, $fn = 64);
        translate([0, 0, L - 16]) cylinder(r = r_b, h = closed ? 14 : 17, $fn = 64);   // finger zone
        slots(L - 16, 17);
    }
}

// ------------------------------------------------------------------ collet cartridge (one per diameter range)
// Frame: z = 0 at the fingertip, z increases toward the coupler.  Printed TIP UP (spigot on the bed).
function r_out(z) = z < (R_TOP - R_TIP)/TANA ? R_TIP + TANA*z : R_TOP;
function tsh(z) = T_SH + 0.2 + 0.8*z/LF;     // collet finger wall: 1.2 at the tip -> 2.0 at the root
module collet(d_lo = col_lo, d_hi = col_hi) {
    rj  = d_hi/2 + 0.1;                         // jaw radius when open
    nf  = d_lo < 6 ? 4 : (d_lo < 10 ? 6 : 8);   // fingers
    rc  = d_lo/2;
    dr  = rj - rc;                              // radial travel of each jaw from open to closed on d_lo
    g_tip  = 2*dr*sin(180/nf) + 0.3;            // slit width at the tip: adjacent fingers just clear when closed on d_lo
    g_base = 0.8;                               // slit width at the root (fingers hinge there, so it barely closes)
    J0  = 2.5;                                  // jaw land length
    inner = [for (z = [J0 : 0.5 : LF]) [max(rj, min(rj + (z - J0), r_out(z) - tsh(z))), z]];   // 45 degree underside, then shell
    difference() {
        union() {
            rotate_extrude($fn = 96) polygon(concat(
                [[0, 0], [R_TIP, 0]], [for (z = [0 : 0.5 : 7.5]) [r_out(z), z]],
                [[R_TOP, LF + 1], [SPIG_R + 0.0, LF + 1 + (R_TOP - SPIG_R)], [SPIG_R, ZC0 + SOCK_D - 0.5], [0, ZC0 + SOCK_D - 0.5]]));
            // three crush ribs on the spigot for a friction fit in the socket
            for (a = [0, 120, 240]) rotate(a) translate([SPIG_R - 0.2, -0.6, ZC0 + 1.5]) cube([0.5, 1.2, SOCK_D - 2.2]);
        }
        // pen bore + jaw land + shell void
        rotate_extrude($fn = 96) polygon(concat([[0, -1], [rj, -1], [rj, J0]], inner,
            [[max(rj, r_out(LF) - tsh(LF)), LF], [rj, LF], [rj, ZC0 + SOCK_D + 1], [0, ZC0 + SOCK_D + 1]]));
        // slits: parallel-sided, between the fingers, g_tip wide at the tip tapering to g_base at the root,
        // so each finger widens outward and toward its root (where the PETG ones broke)
        for (i = [0 : nf - 1]) rotate(i*360/nf + 180/nf) hull() {
            translate([0, -g_tip/2, -1]) cube([R_TOP + 3, g_tip, 0.01]);
            translate([0, -g_base/2, LF - 0.01]) cube([R_TOP + 3, g_base, 0.01]);
        }
    }
}

// ------------------------------------------------------------------ nut (printed flat on its bottom face, z = 0 = constriction face)
NUT_OD = 2*(R_COL + T_CLR + 2.6);
NUT_H  = LF + 1 + 7;                                      // cone + cylinder + 7 mm of thread
module nut() {
    zt = ZC0 - 1 - 6;                                     // thread zone starts 7 mm below the collar face: the nut stays threaded over its whole 1+6 mm travel
    cone_off = 1.0;                                       // contact begins after 1 mm of travel
    difference() {
        union() {
            translate([0, 0, 0]) cylinder(d1 = NUT_OD - 6, d2 = NUT_OD, h = 3, $fn = 96);
            translate([0, 0, 2.99]) cylinder(d = NUT_OD, h = NUT_H - 2.99, $fn = 96);
        }
        // inner profile: cone (narrow at the bottom face), cylinder, then threaded bore
        rotate_extrude($fn = 96) polygon([[0, -1], [R_TIP + TANA*cone_off, -1], [R_TIP + TANA*cone_off, 0],
            [R_TOP, (R_TOP - R_TIP)/TANA - cone_off], [R_TOP + 0.35, (R_TOP - R_TIP)/TANA - cone_off + 0.5], [R_TOP + 0.35, zt], [0, zt]]);
        translate([0, 0, zt - 0.01]) thread_rod(COL_ROOT + T_CLR, NUT_H - zt + 1);
        // knurl flutes
        for (a = [0 : 20 : 359]) rotate(a) translate([NUT_OD/2 + 0.6, 0, 6]) cylinder(d = 3, h = NUT_H, $fn = 20);
    }
}

module spacers() {   // drop on top of the pen's back end in a closed-top coupler
    for (i = [0:3]) translate([i*15, 0, 0]) cylinder(d = cp_bore - 0.5, h = 1.0);
    for (i = [0:1]) translate([i*15, 15, 0]) cylinder(d = cp_bore - 0.5, h = 2.0);
}

// ---- Tube_L : same dovetail and pen axis as Tube_S, bigger bore.  Printed standing, tab on the side.
// Frame: x centred on the dovetail, y = 0 plate-side face (tab at y < 0), z = 0 bottom end, 42.3 tall.
module tube_l(clr = 0.10) {
    difference() {
        union() {
            linear_extrude(42.3) offset(r = 2) offset(delta = -2) translate([-13.5, 0]) square([27, 25.5]);
            linear_extrude(24.5) offset(delta = -clr)   // dovetail tab: fits the Cap's groove (measured), 24.5 long
                polygon([[-3.62, 1], [3.62, 1], [3.62, 0], [4.95, -2.5], [4.8, -3.0], [-4.8, -3.0], [-4.95, -2.5], [-3.62, 0]]);
        }
        translate([0, 12, -1]) cylinder(d = 18.0, h = 45);
        translate([0, 12, 32.3]) cylinder(d = 20.7, h = 11);
    }
}

// ---- Tube_S : square-bore tube for the keyed fam S parts, modelled from scratch. Only its dovetail matches the
// A1 Plotter Module Cap's groove (get the Cap from MakerWorld model 2433877); the top socket takes this carrier's stub.
// Frame: x across, y = plate-side face at y0 (tab toward -y), z = pen axis (printed standing, z up).
TB_X = 0.075;  TB_Y = 1.945;           // bore axis (same place as the Cap expects the pen)
TS_X0 = -9.98; TS_X1 = 10.02;          // body
TS_Y0 = -10.04; TS_Y1 = 11.95;
TS_Z0 = -7.67; TS_Z1 = 34.63;          // 42.3 tall
SOCK_W = 16.0; SOCK_H = 18.04;         // socket for the carrier stub (stub 15.84 x 17.92)
SOCK_CX = 0.03; SOCK_CY = 0.93; SOCK_DEPTH = 10.0;
module tube_s(clr = 0.10) {
    difference() {
        union() {
            translate([0, 0, TS_Z0]) linear_extrude(TS_Z1 - TS_Z0) offset(r = 2) offset(delta = -2)
                translate([TS_X0, TS_Y0]) square([TS_X1 - TS_X0, TS_Y1 - TS_Y0]);
            translate([0.02, TS_Y0, TS_Z0]) linear_extrude(24.5) offset(delta = -clr)   // dovetail tab: fits the Cap's groove
                polygon([[-3.62, 1], [3.62, 1], [3.62, 0], [4.95, -2.5], [4.8, -3.0], [-4.8, -3.0], [-4.95, -2.5], [-3.62, 0]]);
        }
        // square bore + lead-in at the bottom
        translate([TB_X, TB_Y, TS_Z0 - 1]) linear_extrude(TS_Z1 - TS_Z0 + 2) rsq(SQ_TUBE, SQ_TUBE, SQ_RC + 0.15);
        translate([TB_X, TB_Y, TS_Z0 - 0.01]) linear_extrude(0.8, scale = SQ_TUBE/(SQ_TUBE + 1.6)) rsq(SQ_TUBE + 1.6, SQ_TUBE + 1.6, SQ_RC + 0.8);
        // carrier socket: chamfered corners like the stub, 45 degree floor into the bore, 0.6 mm mouth chamfer
        translate([SOCK_CX, SOCK_CY, TS_Z1 - SOCK_DEPTH]) linear_extrude(SOCK_DEPTH + 1) offset(delta = 0.9, chamfer = true) square([SOCK_W - 1.8, SOCK_H - 1.8], center = true);
        hull() {
            translate([SOCK_CX, SOCK_CY, TS_Z1 - SOCK_DEPTH]) linear_extrude(0.01) offset(delta = 0.9, chamfer = true) square([SOCK_W - 1.8, SOCK_H - 1.8], center = true);
            translate([TB_X, TB_Y, TS_Z1 - SOCK_DEPTH - 1.0]) linear_extrude(0.01) rsq(SQ_TUBE, SQ_TUBE, SQ_RC + 0.15);
        }
        translate([SOCK_CX, SOCK_CY, TS_Z1 - 0.6]) linear_extrude(0.61, scale = [(SOCK_W + 1.2)/SOCK_W, (SOCK_H + 1.2)/SOCK_H]) square([SOCK_W, SOCK_H], center = true);
    }
}

if (part == "carrier") carrier();
else if (part == "coupler") coupler();
else if (part == "collet") collet();
else if (part == "collet_print") translate([0, 0, ZC0 + SOCK_D - 0.5]) rotate([180, 0, 0]) collet();   // tip up, spigot on the bed
else if (part == "nut") nut();
else if (part == "spacers") spacers();
else if (part == "tube_l") tube_l();
else if (part == "tube_s") tube_s();

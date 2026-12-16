// Preview / fit check against the A1 Plotter Module's own STLs (NOT included: download the module from MakerWorld
// model 2433877 into ../A1+Plotter+Module/). Shows these parts with the module's Cap (and its Tube for the round fam S).
// Build with  -D 'fam="S"'  or  -D 'fam="L"'.  Cap frame = original STL frame.
include <pen_holder.scad>

pen_len  = 110;
show_old = false;     // true = show the original Spring instead (fam S)
show_pen = true;
nut_s    = 6.0;       // nut travel (1.0 = fingers just touched, ~6.9 = fully closed)
show_nut = true;

CAP  = "../A1+Plotter+Module/A1 Plotter Cap.stl";
TUBE = "../A1+Plotter+Module/A1 Ploter Tube.stl";
OLD  = "../A1+Plotter+Module/A1 Plotter Spring.stl";

MT  = [[1,0,0,128.0],[0,0,1,99.165],[0,-1,0,-10.034],[0,0,0,1]];   // original Tube -> cap frame
MTL = [[1,0,0,128.0],[0,0,1,91.5],[0,-1,0,0],[0,0,0,1]];           // Tube_L -> cap frame
MS  = [[-1,0,0,256.17],[0,1,0,86.65],[0,0,-1,isS ? -2.0 : -0.5],[0,0,0,1]];   // spring frame -> cap frame

color("silver") import(CAP);
if (isS) color("orange") multmatrix(MT) scale(1000) import(TUBE);
else color("orange") multmatrix(MTL) tube_l();
if (show_old) color("tomato") multmatrix(MS) import(OLD);
else {
    color("seagreen") multmatrix(MS) carrier();
    // coupler frame -> spring frame: z -> +y
    multmatrix(MS) translate([CX, CP_Z0_Y, ZC]) rotate([-90, 0, 0]) {
        color("peru") coupler();
        color("goldenrod") translate([0, 0, -ZC0]) collet();
        if (show_nut) color("khaki") translate([0, 0, -ZC0 + nut_s]) nut();
        if (show_pen) color("royalblue", 0.6) translate([0, 0, -ZC0 - 3]) cylinder(d = col_hi - 0.2, h = pen_len);
    }
}

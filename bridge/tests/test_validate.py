import unittest

from cardbridge.validate import CalState, Limits, validate

HEAD_MANUAL = """; cards-plotter v1
M1002 gcode_claim_action : 2
G21
G90
M104 S0
M140 S0
M204 S2000
G91
G1 Z20 F600
G90
G28 X Y
G91
G1 Z5 F600
G90
G0 X40 Y240 F6000
G28 Z
G0 Z12 F600
G0 X128 Y256 F6000
M400
M400 U1 ; lower the pen
"""
# The portal's current manual header: pen tip over the card centre, nozzle at pen_set_z for the pen-set pause.
HEAD_PEN_SET = HEAD_MANUAL.replace("G0 X128 Y256 F6000\nM400\nM400 U1 ; lower the pen\n",
                                   "G0 X128 Y150 F6000\nG0 Z4 F600\nM400\nM400 U1 ; set the pen\nG0 Z7 F600\n")
BODY = """M1002 gcode_claim_action : 0
M73 P0 R1
G0 X100 Y100 F7200
G1 Z3.5 F600
G1 X150 Y110 F1800
G0 Z7 F600
"""
FOOT = "G0 Z12\nG0 X128 Y256 F6000\nM400\nM73 P100 R0\n"
LIM = Limits()


class T(unittest.TestCase):
    def ok(self, text):
        r = validate(text, LIM)
        self.assertTrue(r.ok, r.errors)

    def bad(self, text, frag):
        r = validate(text, LIM)
        self.assertFalse(r.ok)
        self.assertTrue(any(frag in e for e in r.errors), r.errors)

    def test_manual_ok(self):
        self.ok(HEAD_MANUAL + BODY + FOOT)

    def test_tower_ok(self):
        head = HEAD_MANUAL.replace("G0 X40 Y240", "G0 X128 Y240").replace("G28 Z\n", "G28 Z\nG92 Z10\n")
        self.ok(head + BODY + FOOT)

    def test_heat(self):
        self.bad(HEAD_MANUAL + "M104 S200\n" + BODY + FOOT, "heater off")
        self.bad(HEAD_MANUAL + "M109 S200\n" + BODY + FOOT, "M109")

    def test_extrude(self):
        self.bad(HEAD_MANUAL + "G1 X100 E5\n" + BODY + FOOT, "extrusion")

    def test_low_z(self):
        self.bad(HEAD_MANUAL + BODY.replace("Z3.5", "Z1") + FOOT, "below")

    def test_pen_outside_card(self):
        self.bad(HEAD_MANUAL + BODY.replace("X150 Y110", "X220 Y110") + FOOT, "outside the card")

    def test_never_homed(self):
        self.bad("G90\nG0 X10 Y10\n", "never homed")

    def test_stray_g92(self):
        self.bad(HEAD_MANUAL + "G92 Z0\n" + BODY + FOOT, "G92")

    def test_unknown_command(self):
        self.bad(HEAD_MANUAL + "M620 S0A\n" + BODY + FOOT, "M620")
        self.bad(HEAD_MANUAL + "G29\n" + BODY + FOOT, "G29")

    def test_down_relative(self):
        self.bad(HEAD_MANUAL + "G91\nG1 Z-5\nG90\n" + BODY + FOOT, "downward")

    def test_pen_offset_window(self):
        lim = Limits(pen_dy=-30)  # nozzle sits 30 mm behind the pen
        text = HEAD_MANUAL + BODY.replace("Y100", "Y130").replace("Y110", "Y140") + FOOT
        self.assertTrue(validate(text, lim).ok, validate(text, lim).errors)
        self.assertFalse(validate(HEAD_MANUAL + BODY + FOOT, Limits(pen_dy=-60)).ok)

    def test_pen_set_pause_over_card_ok(self):
        lim = Limits(pen_dy=-32)
        r = validate(HEAD_PEN_SET + BODY.replace("Y100", "Y130").replace("Y110", "Y140") + FOOT, lim)
        self.assertTrue(r.ok, r.errors)

    def test_pen_set_pause_outside_card_refused(self):
        text = HEAD_PEN_SET.replace("X128 Y150 F6000\nG0 Z4", "X128 Y240 F6000\nG0 Z4")
        r = validate(text + BODY + FOOT, Limits(pen_dy=-32))
        self.assertFalse(r.ok)
        self.assertTrue(any("outside the card" in e for e in r.errors), r.errors)


class Jog(unittest.TestCase):
    """Calibration (jog) mode: known start, no card window, nozzle stays at/above pen_clear_z."""
    LIM = Limits(pen_dy=-32)
    START = dict(x=64.0, y=112.0, z=6.0)

    def check(self, text, **kw):
        return validate(text, self.LIM, CalState(**{**self.START, **kw}))

    def test_relative_jog_ok_and_tracks_position(self):
        r = self.check("G91\nG1 X1 Y0 F1200\nG90")
        self.assertTrue(r.ok, r.errors)
        self.assertEqual((r.end_x, r.end_y, r.end_z), (65.0, 112.0, 6.0))

    def test_must_end_absolute(self):
        r = self.check("G91\nG1 X1 F1200")
        self.assertFalse(r.ok)
        self.assertTrue(any("absolute" in e for e in r.errors), r.errors)

    def test_off_bed_refused(self):
        self.assertFalse(self.check("G91\nG1 X300 F1200\nG90").ok)
        self.assertFalse(self.check("G91\nG1 Y-200 F1200\nG90").ok)

    def test_no_z_move_unless_allowed(self):
        self.assertFalse(self.check("G90\nG0 Z8 F600").ok)
        self.assertTrue(self.check("G90\nG0 Z8 F600", allow_z=True).ok)

    def test_below_pen_clear_refused_even_when_allowed(self):
        r = self.check("G90\nG0 Z4 F600", allow_z=True)
        self.assertFalse(r.ok)
        self.assertTrue(any("pen clearance" in e for e in r.errors), r.errors)

    def test_starting_low_then_xy_move_refused(self):
        self.assertFalse(self.check("G90\nG1 X70 F1200", z=4.0).ok)
        self.assertTrue(self.check("G0 Z12 F600\nG1 X70 F1200", z=4.0, allow_z=True).ok)

    def test_no_extrusion_heat_homing_or_g92(self):
        for bad in ("G1 X70 E1", "M104 S200", "M104 S0", "G28", "G28 Z", "G92 Z5", "G29.2 S0", "M109 S100"):
            self.assertFalse(self.check("G90\n" + bad).ok, bad)

    def test_too_fast_refused(self):
        self.assertFalse(self.check("G1 X70 F20000").ok)

    def test_no_card_window_rule(self):
        self.assertTrue(self.check("G1 X10 Y10 F1200").ok)  # nowhere near the card, but Z is clear


if __name__ == "__main__":
    unittest.main()

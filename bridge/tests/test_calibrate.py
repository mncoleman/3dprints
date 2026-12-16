import unittest

from cardbridge.calibrate import IDLE_WAIT_S, Calibration, Runner, setup_text
from cardbridge.validate import Limits, validate

PARAMS = dict(session_id="s1", pen_dx=0, pen_dy=-32, probe_x=40, probe_y=240, z_travel=12, pen_set_z=4,
              cal_z=6, card_cx=128, card_cy=118, card_w=127, card_h=76.2)


class Clock:
    t = 0.0

    def __call__(self):
        return self.t


class Rig:
    def __init__(self, **over):
        self.sent, self.clock = [], Clock()
        self.cal = Calibration(dict(PARAMS, **over), Limits(), self.sent.append, self.clock, home_wait=90)

    def advance(self, s):
        self.clock.t += s
        self.cal.tick()

    def ready(self):
        self.cal.start()
        self.advance(91)
        self.cal.feed([{"seq": 1, "kind": "continue"}])
        self.cal.tick()
        self.advance(30)
        assert self.cal.phase == "ready", self.cal.phase
        return self


class T(unittest.TestCase):
    def test_setup_passes_validator_and_ends_over_pocket_centre(self):
        r = validate(setup_text(PARAMS), Limits(pen_dy=-32))
        self.assertTrue(r.ok, r.errors)
        self.assertEqual((r.end_x, r.end_y, r.end_z), (128, 150, 4))  # nozzle = pen tip - pen offset
        t = setup_text(PARAMS)
        self.assertLess(t.index("M104 S0"), t.index("G28 X Y"))
        self.assertIn("G28 Z", t)

    def test_start_waits_then_asks_for_the_pen(self):
        g = Rig()
        g.cal.start()
        self.assertEqual(g.cal.phase, "homing")
        g.advance(10)
        self.assertEqual(g.cal.phase, "homing")
        g.advance(90)
        self.assertEqual(g.cal.phase, "awaiting_pen")
        self.assertEqual(len(g.sent), 1)

    def test_continue_moves_pen_tip_over_front_left_corner(self):
        g = Rig().ready()
        # pen tip (64.5, 79.9) -> nozzle (64.5, 111.9)
        self.assertEqual((g.cal.x, g.cal.y, g.cal.z), (64.5, 111.9, 6))
        self.assertIn("G0 Z12 F600", g.sent[-1])
        self.assertLess(g.sent[-1].index("Z12"), g.sent[-1].index("X64.5"))  # lift before travelling

    def test_jog_relative_and_tracks_position(self):
        g = Rig().ready()
        g.cal.feed([{"seq": 2, "kind": "jog", "dx": 0, "dy": 1}])
        g.cal.tick()
        self.assertEqual(g.sent[-1], "G91\nG1 X0 Y1 F1200\nG90")
        self.assertEqual(g.cal.y, 112.9)
        self.assertEqual(g.cal.acked_seq, 1)  # not acked until the motion has had time to finish
        g.advance(2)
        self.assertEqual(g.cal.acked_seq, 2)

    def test_taps_are_ordered_and_same_direction_taps_merge(self):
        g = Rig().ready()
        n = len(g.sent)
        g.cal.feed([{"seq": 2, "kind": "jog", "dx": 1, "dy": 0}, {"seq": 3, "kind": "jog", "dx": 1, "dy": 0},
                    {"seq": 4, "kind": "jog", "dx": 0, "dy": -0.1}])
        g.cal.tick()
        self.assertEqual(g.sent[n], "G91\nG1 X2 Y0 F1200\nG90")
        self.assertEqual(len(g.sent), n + 1)  # the Y tap waits for the X move
        g.advance(5)
        self.assertEqual(g.sent[n + 1], "G91\nG1 X0 Y-0.1 F1200\nG90")
        g.advance(5)
        self.assertEqual(g.cal.acked_seq, 4)
        self.assertEqual((g.cal.x, g.cal.y), (66.5, 111.8))

    def test_redelivered_commands_run_once(self):
        g = Rig().ready()
        cmd = {"seq": 2, "kind": "jog", "dx": 1, "dy": 0}
        g.cal.feed([cmd]); g.cal.tick(); g.advance(5)
        g.cal.feed([cmd]); g.cal.tick(); g.advance(5)
        self.assertEqual(g.cal.x, 65.5)

    def test_clamped_to_the_bed(self):
        g = Rig().ready()
        g.cal.feed([{"seq": 2, "kind": "goto", "x": 0, "y": 40}])  # pen tip y 40 -> nozzle 72
        g.cal.tick(); g.advance(30)
        g.cal.feed([{"seq": 3, "kind": "jog", "dx": -10, "dy": 0}] * 1)
        for i in range(10):
            g.cal.feed([{"seq": 4 + i, "kind": "jog", "dx": -10, "dy": 0}])
            g.cal.tick(); g.advance(5)
        self.assertEqual(g.cal.x, 0)
        g.cal.feed([{"seq": 40, "kind": "jog", "dx": 0, "dy": 10}])
        for i in range(30):
            g.cal.feed([{"seq": 41 + i, "kind": "jog", "dx": 0, "dy": 10}]); g.cal.tick(); g.advance(5)
        self.assertEqual(g.cal.y, 256)
        self.assertEqual(g.cal.phase, "ready")

    def test_goto_uses_pen_offset(self):
        g = Rig().ready()
        g.cal.feed([{"seq": 2, "kind": "goto", "x": 191.5, "y": 156.1}])
        g.cal.tick()
        self.assertEqual(g.sent[-1], "G90\nG1 X191.5 Y188.1 F3000")

    def test_bad_jog_fails_the_session(self):
        g = Rig().ready()
        g.cal.feed([{"seq": 2, "kind": "jog", "dx": 50, "dy": 0}])
        g.cal.tick()
        self.assertEqual(g.cal.phase, "failed")

    def test_jog_ignored_before_the_pen_step_is_done(self):
        g = Rig()
        g.cal.start(); g.advance(91)
        n = len(g.sent)
        g.cal.feed([{"seq": 1, "kind": "jog", "dx": 1, "dy": 0}]); g.cal.tick()
        self.assertEqual(len(g.sent), n)

    def test_finish_parks_then_finishes(self):
        g = Rig().ready()
        g.cal.feed([{"seq": 2, "kind": "finish"}]); g.cal.tick()
        self.assertEqual(g.cal.phase, "parking")
        self.assertIn("G0 X220 Y256", g.sent[-1])
        g.advance(60)
        self.assertEqual(g.cal.phase, "finished")

    def test_unsafe_heights_from_the_portal_are_refused(self):
        g = Rig(cal_z=5)  # below pen_clear_z
        g.cal.start()
        self.assertEqual(g.cal.phase, "failed")
        self.assertEqual(g.sent, [])
        g = Rig(pen_set_z=2)
        g.cal.start()
        self.assertEqual(g.cal.phase, "failed")

    def test_every_line_sent_passes_the_validator(self):
        g = Rig().ready()
        for i, c in enumerate([{"kind": "jog", "dx": 0.1, "dy": 0}, {"kind": "jog", "dx": 0, "dy": -10},
                               {"kind": "goto", "x": 191.5, "y": 156.1}, {"kind": "finish"}]):
            g.cal.feed([dict(c, seq=2 + i)]); g.cal.tick(); g.advance(30)
        self.assertEqual(g.cal.phase, "finished")
        self.assertGreaterEqual(len(g.sent), 6)


class PacingTests(unittest.TestCase):
    def test_next_tap_goes_out_after_the_move_not_after_the_settle(self):
        g = Rig().ready()
        n = len(g.sent)
        g.cal.feed([{"seq": 2, "kind": "jog", "dx": 0, "dy": 1}])
        g.cal.tick()
        self.assertEqual(len(g.sent), n + 1)
        g.cal.feed([{"seq": 3, "kind": "jog", "dx": 1, "dy": 0}])  # 1 mm at 20 mm/s: over after 0.05 s
        g.advance(0.02)
        self.assertEqual(len(g.sent), n + 1)  # the first move is still going
        g.advance(0.04)
        self.assertEqual(len(g.sent), n + 2)  # sent without waiting for the 0.3 s settle

    def test_ack_still_waits_for_the_settle(self):
        g = Rig().ready()
        g.cal.feed([{"seq": 2, "kind": "jog", "dx": 0, "dy": 1}, {"seq": 3, "kind": "jog", "dx": 1, "dy": 0}])
        g.cal.tick()
        g.advance(0.06)  # both sent, both moves over, settle not over
        self.assertEqual(g.cal.acked_seq, 1)
        g.advance(0.2)
        self.assertEqual(g.cal.acked_seq, 1)  # 0.26 s after the second move began: still settling
        g.advance(0.2)
        self.assertEqual(g.cal.acked_seq, 3)

    def test_phase_changes_and_finish_ack_keep_the_full_settle(self):
        g = Rig().ready()
        g.cal.feed([{"seq": 2, "kind": "finish"}])
        g.cal.tick()
        self.assertEqual(g.cal.phase, "parking")
        g.advance(1)
        self.assertEqual(g.cal.phase, "parking")  # the park move is long: not finished early


class WaitHintTests(unittest.TestCase):
    def mk(self):
        self.sent, self.clock = [], Clock()
        r = Runner(lambda: Limits(), self.sent.append, lambda: False, self.clock, home_wait=0)
        rc = {"session_id": "s1", "state": "queued", "params": {k: v for k, v in PARAMS.items() if k != "session_id"},
              "commands": []}
        r.handle(rc)
        return r

    def test_no_session_means_no_hold(self):
        r = Runner(lambda: Limits(), lambda t: None, lambda: False, Clock())
        self.assertEqual(r.wait_hint(None), 0.0)

    def test_a_report_the_portal_has_not_seen_is_sent_at_once(self):
        r = self.mk()
        r.tick()
        self.assertEqual(r.wait_hint(None), 0.0)
        self.assertEqual(r.wait_hint({"phase": "something else"}), 0.0)

    def test_idle_session_may_be_held_open_long(self):
        r = self.mk()
        r.tick()
        self.assertEqual(r.cal.phase, "awaiting_pen")
        self.assertEqual(r.wait_hint(r.report()), IDLE_WAIT_S)

    def test_hold_is_cut_to_the_next_timer(self):
        r = self.mk()
        r.tick()
        r.cal.feed([{"seq": 1, "kind": "continue"}])
        r.tick()
        self.clock.t += 100
        r.tick()
        self.assertEqual(r.cal.phase, "ready")
        r.cal.feed([{"seq": 2, "kind": "jog", "dx": 0, "dy": 1}])
        r.tick()
        rep = r.report()
        h = r.wait_hint(rep)
        self.assertGreater(h, 0.3)
        self.assertLessEqual(h, 0.4)  # the settle is the next thing due, not 15 s away
        self.clock.t += h
        r.tick()
        self.assertEqual(r.cal.acked_seq, 2)
        self.assertEqual(r.wait_hint(rep), 0.0)  # the ack changed the report: tell the portal now
        self.assertEqual(r.wait_hint(r.report()), IDLE_WAIT_S)

    def test_queued_tap_behind_a_move_wakes_at_the_end_of_the_move(self):
        r = self.mk()
        r.tick()
        r.cal.feed([{"seq": 1, "kind": "continue"}])
        r.tick()
        self.clock.t += 100
        r.tick()
        r.cal.feed([{"seq": 2, "kind": "jog", "dx": 0, "dy": 10}, {"seq": 3, "kind": "jog", "dx": 1, "dy": 0}])
        r.tick()
        h = r.wait_hint(r.report())
        self.assertAlmostEqual(h, 0.5, places=3)  # 10 mm at 20 mm/s; not the settle, not 15 s

    def test_finished_session_is_never_held(self):
        r = self.mk()
        r.cal.phase = "finished"
        self.assertEqual(r.wait_hint(r.report()), 0.0)


class RunnerTests(unittest.TestCase):
    def mk(self, busy=False):
        self.sent, self.clock = [], Clock()
        return Runner(lambda: Limits(), self.sent.append, lambda: busy, self.clock, home_wait=90)

    def rc(self, state="queued", cmds=()):
        return {"session_id": "s1", "state": state, "params": {k: v for k, v in PARAMS.items() if k != "session_id"},
                "commands": list(cmds)}

    def test_starts_a_queued_session_and_reports(self):
        r = self.mk()
        r.handle(self.rc())
        self.assertTrue(r.active)
        self.assertEqual(r.report()["phase"], "homing")

    def test_busy_printer_fails_the_session(self):
        r = self.mk(busy=True)
        r.handle(self.rc())
        self.assertFalse(r.active)
        self.assertEqual(r.report()["phase"], "failed")

    def test_restarted_bridge_reports_a_lost_session(self):
        r = self.mk()
        r.handle(self.rc(state="ready"))
        self.assertEqual(r.report()["phase"], "failed")
        self.assertEqual(self.sent, [])

    def test_portal_dropping_the_session_parks_the_head(self):
        r = self.mk()
        r.handle(self.rc())
        self.clock.t += 91
        r.handle(self.rc(state="awaiting_pen"))
        r.handle(None)
        self.assertEqual(r.cal.phase, "parking")
        self.assertIn("G0 X220 Y256", self.sent[-1])
        n = len(self.sent)
        r.handle(None)
        self.assertEqual(len(self.sent), n)  # parks once

    def test_terminal_session_is_reported_once_then_cleared(self):
        r = self.mk()
        r.handle(self.rc())
        r.cal.phase = "finished"
        self.assertEqual(r.report()["phase"], "finished")
        r.handle(None)
        self.assertFalse(r.active)


if __name__ == "__main__":
    unittest.main()

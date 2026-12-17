import os
import shutil
import tempfile
import threading
import unittest

from cardbridge.monitor import Monitor, MonitorConfig, fmt_hms, hex_code
from cardbridge.vision import Verdict

OK = Verdict("ok", "looks fine")
BAD = Verdict("problem", "spaghetti")
UNCLEAR = Verdict("unclear", "dark")


class Rig:
    def __init__(self, **cfg):
        self.dir = tempfile.mkdtemp()
        self.t = 1000.0
        self.state = {}
        self.sent = []          # ("text"|"photo", text)
        self.checks = []        # (model, path)
        self.verdicts = {"haiku": [OK], "sonnet": [OK]}
        self.snap_err = None
        self.vision_err = None
        self.frames = 0
        c = MonitorConfig(monitor_dir=self.dir, background=False, **cfg)
        self.m = Monitor(lambda: self.state, self.snapshot, self.vision, self, clock=lambda: self.t, cfg=c,
                         log=lambda s: None)

    def snapshot(self):
        if self.snap_err:
            raise self.snap_err
        self.frames += 1
        return b"\xff\xd8frame%d\xff\xd9" % self.frames

    def vision(self, path, model, extra=""):
        self.checks.append((model, path))
        if self.vision_err:
            raise self.vision_err
        q = self.verdicts[model]
        return q.pop(0) if len(q) > 1 else q[0]

    def send(self, text):
        self.sent.append(("text", text))

    def send_photo(self, jpeg, caption=""):
        self.sent.append(("photo", caption))

    def at(self, minutes, **st):
        self.t = 1000.0 + minutes * 60
        self.state = dict(self.state, **st)
        self.m.tick()

    def texts(self):
        return [t for _, t in self.sent]

    def models(self):
        return [m for m, _ in self.checks]

    def close(self):
        shutil.rmtree(self.dir, ignore_errors=True)


def running(**k):
    return dict({"gcode_state": "RUNNING", "subtask_name": "benchy", "layer_num": 1, "mc_percent": 1}, **k)


class MonitorTest(unittest.TestCase):
    def rig(self, **cfg):
        r = Rig(**cfg)
        self.addCleanup(r.close)
        return r

    def start(self, r):
        r.at(0, gcode_state="IDLE", subtask_name="benchy")
        r.at(0.1, **running())

    def stalls(self, r):
        return [t for t in r.texts() if "stalled" in t]

    # ---- lifecycle ----
    def test_start_message_is_optional(self):
        r = self.rig()
        self.start(r)
        self.assertEqual(r.sent, [])
        r = self.rig(notify_start=True)
        self.start(r)
        self.assertEqual(r.texts(), ["Print started\nbenchy"])

    def test_finish_has_photo(self):
        r = self.rig()
        self.start(r)
        r.at(1, gcode_state="FINISH")
        self.assertEqual(r.sent, [("photo", "Print finished\nbenchy")])
        self.assertTrue(os.path.exists(os.path.join(r.dir, "latest.jpg")))

    def test_finish_text_only_when_camera_down(self):
        r = self.rig()
        self.start(r)
        r.snap_err = OSError("no camera")
        r.at(1, gcode_state="FINISH")
        self.assertEqual(r.sent, [("text", "Print finished\nbenchy")])

    def test_failed_with_print_error(self):
        r = self.rig()
        self.start(r)
        r.at(1, gcode_state="FAILED", print_error=0x0300400C)
        self.assertEqual(r.sent, [("photo", "Print failed\nbenchy\nprinter error 0300_400C")])

    def test_paused_with_reason_and_strong_check(self):
        r = self.rig()
        self.start(r)
        r.at(1, gcode_state="PAUSE", print_error=0x07008011,
             hms=[{"attr": 0x07008000, "code": 0x00020001}])
        self.assertEqual(len(r.sent), 1)
        self.assertIn("Print paused\nbenchy\nprinter error 0700_8011; HMS 0700_8000_0002_0001", r.texts()[0])
        self.assertEqual(r.models(), ["sonnet"])

    def test_pause_without_reason(self):
        r = self.rig()
        self.start(r)
        r.at(1, gcode_state="PAUSE")
        self.assertEqual(r.texts(), ["Print paused\nbenchy"])

    def test_resume_is_silent_and_new_print_starts(self):
        r = self.rig(notify_start=True)
        self.start(r)
        r.at(1, gcode_state="PAUSE")
        n = len(r.sent)
        r.at(2, gcode_state="RUNNING")
        self.assertEqual(len(r.sent), n)
        r.at(3, gcode_state="FINISH")
        r.at(4, gcode_state="PREPARE", subtask_name="second")
        self.assertEqual(r.texts()[-1], "Print started\nsecond")

    def test_print_already_running_at_startup_is_silent(self):
        r = self.rig(notify_start=True)
        r.at(0, **running())
        self.assertEqual(r.sent, [])
        r.at(5.1, layer_num=2)
        self.assertEqual(r.models(), ["haiku"])

    def test_no_state_is_ignored(self):
        r = self.rig()
        r.m.tick()
        self.assertEqual(r.sent, [])

    # ---- HMS ----
    def test_hex_format(self):
        self.assertEqual(hex_code(0x03000100), "0300_0100")
        self.assertEqual(fmt_hms({(0x03000100, 0x00010007)}), "0300_0100_0001_0007")

    def test_new_hms_alerts_once_and_checks(self):
        r = self.rig()
        self.start(r)
        h = [{"attr": 0x03000100, "code": 0x00010007}]
        r.at(1, hms=h)
        self.assertEqual(len(r.sent), 1)
        self.assertIn("HMS 0300_0100_0001_0007", r.texts()[0])
        self.assertEqual(r.models(), ["sonnet"])
        r.at(1.1, hms=h)                      # still present: no repeat
        self.assertEqual(len(r.sent), 1)
        r.at(1.2, hms=h + [{"attr": 0x0500, "code": 0x2}])  # one more code: alert names only the new one
        self.assertEqual(len(r.sent), 2)
        self.assertNotIn("0300_0100", r.texts()[1])

    def test_hms_present_when_monitoring_begins_is_baseline(self):
        r = self.rig()
        r.at(0, **running(hms=[{"attr": 1, "code": 2}]))
        self.assertEqual(r.sent, [])

    def test_hms_while_idle_is_ignored(self):
        r = self.rig()
        r.at(0, gcode_state="IDLE", hms=[{"attr": 1, "code": 2}])
        self.assertEqual(r.sent, [])

    # ---- stall ----
    def test_stall_alert_once_and_rearms_after_progress(self):
        r = self.rig()
        self.start(r)
        r.at(10)
        r.at(19, layer_num=2)                 # progress resets the timer
        r.at(38.9)
        self.assertEqual(self.stalls(r), [])
        r.at(39.2)
        self.assertEqual(len(self.stalls(r)), 1)
        self.assertIn("sonnet", r.models())
        r.at(45)
        self.assertEqual(len(self.stalls(r)), 1)
        r.at(46, mc_percent=2)
        r.at(67)
        self.assertEqual(len(self.stalls(r)), 2)

    def test_no_stall_while_paused_or_without_data(self):
        r = self.rig()
        self.start(r)
        r.at(1, gcode_state="PAUSE")
        r.at(60)
        self.assertEqual(self.stalls(r), [])
        r.at(61, gcode_state="RUNNING")       # timer restarts on resume
        r.at(70)
        self.assertEqual(self.stalls(r), [])
        r.state = {}
        r.at(200)
        r.state = running()
        r.at(201)
        self.assertEqual(self.stalls(r), [])

    # ---- vision schedule ----
    def test_fast_every_five_minutes_when_ok(self):
        r = self.rig()
        self.start(r)
        for i in range(1, 25):                # progress keeps moving so there is no stall
            r.at(i, layer_num=i, mc_percent=i)
        self.assertEqual(r.models().count("haiku"), 4)
        self.assertEqual(r.sent, [])

    def test_fast_problem_escalates_to_fresh_frame_and_alerts_on_strong_problem(self):
        r = self.rig()
        self.start(r)
        r.verdicts = {"haiku": [BAD], "sonnet": [BAD]}
        r.at(5.2, layer_num=2)
        self.assertEqual(r.models(), ["haiku", "sonnet"])
        self.assertEqual(r.frames, 2)         # a fresh frame for the second opinion
        self.assertEqual(r.sent, [("photo", "Possible print problem\nbenchy: spaghetti")])

    def test_no_alert_when_strong_says_ok(self):
        r = self.rig()
        self.start(r)
        r.verdicts = {"haiku": [BAD], "sonnet": [OK]}
        r.at(5.2, layer_num=2)
        self.assertEqual(r.models(), ["haiku", "sonnet"])
        self.assertEqual(r.sent, [])

    def test_two_unclear_in_a_row_escalate(self):
        r = self.rig()
        self.start(r)
        r.verdicts = {"haiku": [UNCLEAR], "sonnet": [OK]}
        r.at(5.2, layer_num=2)
        self.assertEqual(r.models(), ["haiku"])
        r.at(10.4, layer_num=3)
        self.assertEqual(r.models(), ["haiku", "haiku", "sonnet"])

    def test_unclear_streak_broken_by_ok(self):
        r = self.rig()
        self.start(r)
        r.verdicts = {"haiku": [UNCLEAR, OK, UNCLEAR], "sonnet": [OK]}
        for i, m in enumerate((5.2, 10.4, 15.6)):
            r.at(m, layer_num=i + 2)
        self.assertEqual(r.models(), ["haiku"] * 3)

    def test_strong_double_check_every_30_min_alerts_only_on_problem(self):
        r = self.rig(fast_every_min=1000)     # isolate the 30 minute schedule
        self.start(r)
        r.verdicts = {"haiku": [OK], "sonnet": [OK, BAD]}
        r.at(30.2, layer_num=2)
        self.assertEqual(r.models(), ["sonnet"])
        self.assertEqual(r.sent, [])
        r.at(60.5, layer_num=3)
        self.assertEqual(r.models(), ["sonnet", "sonnet"])
        self.assertEqual(len(r.sent), 1)
        self.assertIn("spaghetti", r.texts()[0])

    def test_dedupe_window_and_reset_on_new_print(self):
        r = self.rig()
        self.start(r)
        r.verdicts = {"haiku": [BAD], "sonnet": [BAD]}
        r.at(5.2, layer_num=2)
        r.at(10.4, layer_num=3)
        r.at(15.6, layer_num=4)
        self.assertEqual(len(r.sent), 1)      # re-checked, not re-alerted
        r.at(36, layer_num=5)                 # more than 30 minutes after the first alert
        self.assertEqual(len(r.sent), 2)
        r.at(37, gcode_state="FINISH")
        n = len(r.sent)
        r.at(38, gcode_state="PREPARE", subtask_name="two")
        r.at(38.1, gcode_state="RUNNING", layer_num=1, mc_percent=1)
        r.at(43.3, layer_num=2)
        self.assertEqual(len(r.sent), n + 1)  # new print, window reset

    def test_no_scheduled_vision_while_paused(self):
        r = self.rig()
        self.start(r)
        r.at(1, gcode_state="PAUSE")
        r.at(8)
        self.assertEqual(r.models(), ["sonnet"])  # only the pause check

    def test_latest_jpg_is_what_vision_sees(self):
        r = self.rig()
        self.start(r)
        r.at(5.2, layer_num=2)
        path = os.path.join(r.dir, "latest.jpg")
        self.assertEqual(r.checks[0][1], path)
        with open(path, "rb") as f:
            self.assertTrue(f.read().startswith(b"\xff\xd8"))

    # ---- card jobs ----
    def test_card_jobs_skip_vision_but_keep_lifecycle(self):
        for key, val in (("subtask_name", "card-12"), ("gcode_file", "/sdcard/card-12.gcode.3mf")):
            r = self.rig()
            r.at(0, gcode_state="IDLE")
            r.at(0.1, gcode_state="RUNNING", layer_num=0, mc_percent=1, **{key: val})
            r.at(6, mc_percent=2)
            r.at(31, mc_percent=3)
            r.at(32, gcode_state="PAUSE")
            r.at(40, gcode_state="FINISH")
            self.assertEqual(r.checks, [])
            self.assertEqual(len(r.sent), 2)  # pause and finish messages

    def test_skip_prefix_configurable(self):
        r = self.rig(skip_prefix="pen")
        r.at(0, gcode_state="IDLE")
        r.at(0.1, **running(subtask_name="card-1"))
        r.at(5.2, layer_num=2)
        self.assertEqual(r.models(), ["haiku"])
        r = self.rig(skip_prefix="pen")
        r.at(0, gcode_state="IDLE")
        r.at(0.1, **running(subtask_name="pen-1"))
        r.at(5.2, layer_num=2)
        self.assertEqual(r.models(), [])

    # ---- failures ----
    def test_failures_counted_notified_once_then_recovered(self):
        r = self.rig()
        self.start(r)
        r.vision_err = RuntimeError("not logged in")
        for i, m in enumerate((5.2, 10.4, 15.6, 20.8)):
            r.at(m, layer_num=i + 2)
        failing = [t for t in r.texts() if t.startswith("Camera checks failing")]
        self.assertEqual(failing, ["Camera checks failing\nnot logged in"])  # one message, after the 3rd failure
        r.vision_err = None
        r.at(26, layer_num=9)
        self.assertEqual(r.texts()[-1], "Camera checks working again")
        r.vision_err = RuntimeError("again")
        for i, m in enumerate((31.2, 36.4, 41.6)):
            r.at(m, layer_num=10 + i)
        self.assertEqual(len([t for t in r.texts() if t.startswith("Camera checks failing")]), 2)

    def test_two_failures_are_not_reported(self):
        r = self.rig()
        self.start(r)
        r.vision_err = RuntimeError("x")
        r.at(5.2, layer_num=2)
        r.at(10.4, layer_num=3)
        r.vision_err = None
        r.at(15.6, layer_num=4)
        self.assertEqual(r.sent, [])

    def test_camera_failures_count_too(self):
        r = self.rig()
        self.start(r)
        r.snap_err = OSError("camera refused")
        for i, m in enumerate((5.2, 10.4, 15.6)):
            r.at(m, layer_num=i + 2)
        self.assertIn("Camera checks failing\ncamera refused", r.texts())

    def test_get_state_error_does_not_raise(self):
        r = self.rig()
        r.m.get_state = lambda: 1 / 0
        r.m.tick()

    # ---- worker thread ----
    def test_background_worker_does_not_block_and_drops_overlap(self):
        gate, started = threading.Event(), threading.Event()
        r = self.rig()
        r.m.cfg.background = True

        def slow(path, model, extra=""):
            r.checks.append((model, path))
            started.set()
            gate.wait(5)
            return OK
        r.m.vision_check = slow
        self.start(r)
        r.at(5.2, layer_num=2)                # returns at once although the check is blocked
        self.assertTrue(started.wait(5))
        r.at(10.4, layer_num=3)               # one still in flight: skipped
        r.at(15.6, layer_num=4)
        gate.set()
        r.m.wait()
        self.assertEqual(r.models(), ["haiku"])
        r.at(20.8, layer_num=5)
        r.m.wait()
        self.assertEqual(r.models(), ["haiku", "haiku"])


if __name__ == "__main__":
    unittest.main()

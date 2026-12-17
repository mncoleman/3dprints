"""Print monitor: watches the printer's own reports and the camera, alerts through `notify`.

Read-only: it never sends anything to the printer. tick() is cheap and is called every few seconds; anything slow
(camera, claude, Telegram) runs on one background worker thread so the caller's loop is never blocked.
"""
import os
import queue
import threading
import time
from dataclasses import dataclass, field

from . import vision

ACTIVE = ("PREPARE", "RUNNING", "PAUSE")
IDLEISH = ("IDLE", "FINISH", "FAILED")


def _envf(name, default):
    try:
        return float(os.environ.get(name, default))
    except ValueError:
        return float(default)


@dataclass
class MonitorConfig:
    fast_every_min: float = 5
    strong_every_min: float = 30
    stall_min: float = 20
    dedupe_min: float = 30
    notify_start: bool = False
    skip_prefix: str = "card"
    fast_model: str = "haiku"
    strong_model: str = "sonnet"
    monitor_dir: str = field(default_factory=lambda: os.path.expanduser("~/.cache/cardbridge"))
    fail_threshold: int = 3
    background: bool = True

    @classmethod
    def from_env(cls):
        e = os.environ
        return cls(fast_every_min=_envf("FAST_EVERY_MIN", 5), strong_every_min=_envf("STRONG_EVERY_MIN", 30),
                   stall_min=_envf("STALL_MIN", 20), notify_start=e.get("NOTIFY_START", "") in ("1", "true", "yes"),
                   skip_prefix=e.get("SKIP_VISION_PREFIX", "card"), fast_model=vision.fast_model(),
                   strong_model=vision.strong_model(),
                   monitor_dir=os.path.expanduser(e.get("MONITOR_DIR") or "~/.cache/cardbridge"))


def hex_code(n):
    """0x0300400C -> '0300_400C' (the Bambu wiki style groups of four hex digits)."""
    return f"{int(n) & 0xFFFFFFFF:08X}"[:4] + "_" + f"{int(n) & 0xFFFFFFFF:08X}"[4:]


def hms_codes(state):
    out = set()
    for h in state.get("hms") or []:
        if isinstance(h, dict) and isinstance(h.get("attr"), int) and isinstance(h.get("code"), int):
            out.add((h["attr"], h["code"]))
    return out


def fmt_hms(codes):
    return ", ".join(f"{hex_code(a)}_{hex_code(c)}" for a, c in sorted(codes))


class Monitor:
    def __init__(self, get_state, snapshot, vision_check, notify, clock=time.monotonic, cfg=None, log=print,
                 feedback=None):
        self.feedback = feedback  # set only when the Telegram listener is on: alerts then carry feedback buttons
        self.get_state, self.snapshot, self.vision_check = get_state, snapshot, vision_check
        self.notify, self.clock, self.cfg, self.log = notify, clock, cfg or MonitorConfig(), log
        self._prev = None
        self._gen = 0              # bumps on every new print, so late results of an old print are dropped
        self._name = "print"
        self._skip = False
        self._hms_seen = set()
        self._progress_key = None
        self._progress_at = None
        self._stall_alerted = False
        self._next_fast = self._next_strong = None
        self._unclear = 0
        self._last_alert = None
        self._fails = 0
        self._fail_told = False
        self._q = queue.Queue()
        self._pending = 0
        self._lock = threading.Lock()
        self._thread = None

    # ---------- worker ----------
    def _submit(self, fn, droppable=False):
        if not self.cfg.background:
            fn()
            return True
        with self._lock:
            if droppable and self._pending:
                return False
            self._pending += 1
            if self._thread is None:
                self._thread = threading.Thread(target=self._work, name="monitor-worker", daemon=True)
                self._thread.start()
        self._q.put(fn)
        return True

    def _work(self):
        while True:
            fn = self._q.get()
            try:
                fn()
            except Exception as e:
                self.log(f"monitor job error: {type(e).__name__}: {e}")
            finally:
                with self._lock:
                    self._pending -= 1
                self._q.task_done()

    def wait(self):
        """Block until queued work is done (tests, shutdown)."""
        if self.cfg.background:
            self._q.join()

    # ---------- helpers ----------
    def _say(self, text, jpeg=None, buttons=None):
        try:
            if jpeg and buttons:
                return self.notify.send_photo(jpeg, text, buttons=buttons)
            if jpeg:
                return self.notify.send_photo(jpeg, text)
            return self.notify.send(text)
        except Exception as e:
            self.log(f"notify failed: {type(e).__name__}")
            return False

    def _grab(self):
        jpeg = self.snapshot()
        os.makedirs(self.cfg.monitor_dir, exist_ok=True)
        path = os.path.join(self.cfg.monitor_dir, "latest.jpg")
        tmp = path + ".tmp"
        with open(tmp, "wb") as f:
            f.write(jpeg)
        os.replace(tmp, path)
        return jpeg, path

    def _event(self, text, photo=True):
        """A lifecycle message, with a camera frame when one can be had. Failures here do not count as vision failures."""
        def job():
            jpeg = None
            if photo:
                try:
                    jpeg = self._grab()[0]
                except Exception as e:
                    self.log(f"no photo for alert: {type(e).__name__}: {e}")
            self._say(text, jpeg)
        self._submit(job)

    def _is_skipped(self, st):
        p = (self.cfg.skip_prefix or "").lower()
        if not p:
            return False
        for v in (st.get("subtask_name"), os.path.basename(str(st.get("gcode_file") or ""))):
            if v and str(v).lower().startswith(p):
                return True
        return False

    @staticmethod
    def _reason(st):
        bits = []
        if st.get("print_error"):
            bits.append(f"printer error {hex_code(st['print_error'])}")
        codes = hms_codes(st)
        if codes:
            bits.append("HMS " + fmt_hms(codes))
        return "; ".join(bits)

    def _progress_text(self, st):
        l, t, pct = st.get("layer_num"), st.get("total_layer_num"), st.get("mc_percent")
        if l is not None and t:
            return f"The printer reports layer {l} of {t}."
        if pct is not None:
            return f"The printer reports {pct}% done."
        return ""

    # ---------- lifecycle ----------
    def _begin(self, st, now, announce):
        self._gen += 1
        self._name = str(st.get("subtask_name") or st.get("gcode_file") or "print")
        self._skip = self._is_skipped(st)
        self._hms_seen = hms_codes(st)
        self._progress_key, self._progress_at, self._stall_alerted = None, now, False
        self._next_fast = now + self.cfg.fast_every_min * 60
        self._next_strong = now + self.cfg.strong_every_min * 60
        self._unclear, self._last_alert = 0, None
        if announce and self.cfg.notify_start:
            self._event(f"Print started\n{self._name}", photo=not self._skip)

    def _transition(self, prev, gs, st, now):
        """Returns True when a pause message (which already names the reason) was queued."""
        if prev is None:
            if gs in ACTIVE:
                self._begin(st, now, announce=False)
            return False
        if prev in IDLEISH and gs in ("PREPARE", "RUNNING"):
            self._begin(st, now, announce=True)
        elif gs == "FINISH" and prev in ACTIVE:
            self._event(f"Print finished\n{self._name}")
        elif gs == "FAILED" and prev != "FAILED":
            why = self._reason(st)
            self._event(f"Print failed\n{self._name}" + (f"\n{why}" if why else ""))
        elif gs == "PAUSE" and prev != "PAUSE":
            why = self._reason(st)
            self._event(f"Print paused\n{self._name}" + (f"\n{why}" if why else ""))
            self._strong("the printer paused", st)
            return True
        if gs == "RUNNING" and prev in ("PAUSE", "PREPARE"):
            self._progress_key, self._progress_at = None, now
        return False

    # ---------- vision ----------
    def _strong(self, why, st):
        if self._skip:
            return
        gen, extra = self._gen, self._progress_text(st)
        self.log(f"strong check requested: {why}")
        self._submit(lambda: self._vision_job("strong", gen, why, extra))

    def _ok(self):
        if self._fail_told:
            self._say("Camera checks working again")
        self._fails, self._fail_told = 0, False

    def _fail(self, e):
        self._fails += 1
        self.log(f"vision check failed ({self._fails}): {type(e).__name__}: {e}")
        if self._fails >= self.cfg.fail_threshold and not self._fail_told:
            self._fail_told = True
            self._say(f"Camera checks failing\n{e}")

    def _vision_job(self, kind, gen, why, extra):
        try:
            _, path = self._grab()
            if kind == "fast":
                v = self.vision_check(path, self.cfg.fast_model, extra)
                self._ok()
                self.log(f"fast check: {v.status} {v.reason}")
                if v.status == "unclear":
                    self._unclear += 1
                else:
                    self._unclear = 0
                if not (v.status == "problem" or self._unclear >= 2):
                    return
                self._unclear = 0
                why = f"fast model said {v.status}: {v.reason}"
                _, path = self._grab()  # a fresh frame for the second opinion
            v = self.vision_check(path, self.cfg.strong_model, extra)
            self._ok()
            self.log(f"strong check ({why}): {v.status} {v.reason}")
            if v.status == "problem":
                self._alert_problem(v, gen)
        except Exception as e:
            self._fail(e)

    def _alert_problem(self, v, gen):
        if gen != self._gen:
            return
        now = self.clock()
        if self._last_alert is not None and now - self._last_alert < self.cfg.dedupe_min * 60:
            self.log("problem already reported recently; not alerting again")
            return
        self._last_alert = now
        try:
            with open(os.path.join(self.cfg.monitor_dir, "latest.jpg"), "rb") as f:
                jpeg = f.read()
        except OSError:
            jpeg = None
        caption = f"Possible print problem\n{self._name}: {v.reason}"
        alert_id = None
        if self.feedback is not None and jpeg:
            try:
                alert_id = self.feedback.new_alert(jpeg, self._name, self.cfg.strong_model, v.reason, caption)
            except Exception as e:
                self.log(f"could not save alert for feedback: {type(e).__name__}")
        if alert_id is None:
            self._say(caption, jpeg)
            return
        sent = self._say(caption, jpeg, buttons=[[("Real problem", f"fb:{alert_id}:real"),
                                                  ("False alarm", f"fb:{alert_id}:false")]])
        if isinstance(sent, int) and not isinstance(sent, bool):
            self.feedback.set_msg_id(alert_id, sent)

    # ---------- commands from the owner (Telegram listener); each runs on the worker thread ----------
    def status_text(self):
        st = dict(self.get_state() or {})
        gs = st.get("gcode_state")
        if not gs:
            return "No printer data yet"
        if gs not in ACTIVE:
            return str(gs)
        head = str(gs)
        if st.get("mc_percent") is not None:
            head += f" {st['mc_percent']}%"
        bits = [head]
        if st.get("layer_num") is not None and st.get("total_layer_num"):
            bits.append(f"layer {st['layer_num']}/{st['total_layer_num']}")
        rem = st.get("mc_remaining_time")
        if isinstance(rem, (int, float)) and not isinstance(rem, bool) and rem > 0:
            rem = int(rem)
            bits.append(f"~{rem} min left" if rem < 120 else f"~{rem // 60} h {rem % 60} min left")
        return ", ".join(bits)

    def request_status(self):
        def job():
            st = dict(self.get_state() or {})
            name = str(st.get("subtask_name") or st.get("gcode_file") or "")
            line = self.status_text() + (f"\n{name}" if name and st.get("gcode_state") in ACTIVE else "")
            self._say("Printer status\n" + line)
        self._submit(job)

    def request_snap(self):
        def job():
            try:
                jpeg = self._grab()[0]
            except Exception as e:
                self._say(f"Camera error\n{e}")
                return
            self._say(self.status_text(), jpeg)
        self._submit(job)

    def request_check(self):
        def job():
            try:
                jpeg, path = self._grab()
            except Exception as e:
                self._say(f"Camera error\n{e}")
                return
            try:
                v = self.vision_check(path, self.cfg.strong_model, self._progress_text(dict(self.get_state() or {})))
            except Exception as e:
                self._say(f"Check failed\n{e}", jpeg)
                return
            self._say(f"Check: {v.status}\n{v.reason}\n{self.status_text()}", jpeg)
        self._submit(job)

    # ---------- main entry ----------
    def tick(self):
        try:
            self._tick()
        except Exception as e:
            self.log(f"monitor error: {type(e).__name__}: {e}")

    def _tick(self):
        now = self.clock()
        st = dict(self.get_state() or {})
        gs = st.get("gcode_state")
        if not gs:  # no data (not connected yet): forget progress so a gap is not mistaken for a stall
            self._progress_at = None
            return
        prev, self._prev = self._prev, gs
        paused_now = False
        if gs != prev:
            paused_now = self._transition(prev, gs, st, now)
        active = gs in ACTIVE

        codes = hms_codes(st)
        if active:
            new = codes - self._hms_seen
            if new and not paused_now:
                self._event(f"Printer reported a problem\n{self._name}\nHMS {fmt_hms(new)}")
                self._strong("new HMS code", st)
        self._hms_seen = codes

        if gs != "RUNNING" or self._next_fast is None:
            if active and self._next_fast is None:  # joined a print we did not see start (e.g. SLICING)
                self._begin(st, now, announce=False)
            return

        key = (st.get("layer_num"), st.get("mc_percent"))
        if key == (None, None):
            pass
        elif key != self._progress_key or self._progress_at is None:
            self._progress_key, self._progress_at, self._stall_alerted = key, now, False
        elif not self._stall_alerted and now - self._progress_at >= self.cfg.stall_min * 60:
            self._stall_alerted = True
            self._event(f"Print may be stalled\n{self._name} has not advanced for {self.cfg.stall_min:g} minutes")
            self._strong("progress stalled", st)

        if self._skip:
            return
        extra = self._progress_text(st)
        gen = self._gen
        if now >= self._next_strong:
            self._next_strong = now + self.cfg.strong_every_min * 60
            self._next_fast = now + self.cfg.fast_every_min * 60
            self._submit(lambda: self._vision_job("strong", gen, "scheduled double check", extra), droppable=True)
        elif now >= self._next_fast:
            self._next_fast = now + self.cfg.fast_every_min * 60
            self._submit(lambda: self._vision_job("fast", gen, "", extra), droppable=True)

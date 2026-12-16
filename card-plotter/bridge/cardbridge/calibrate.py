"""Jog-to-calibrate session, driven from the server (phone) through the bridge's fast poll.

Coordinates here are NOZZLE bed coordinates (origin front-left, Y toward the rear). The server sends pen-tip
targets; same convention as gcode.ts and validate.py: pen tip = nozzle + (pen_dx, pen_dy), so
nozzle = pen tip - pen offset (the pen is in front of the nozzle when pen_dy is negative).

Flow: setup (heaters off, lift, home XY, Z probe on the bare plate at the front left, pen tip over the
pocket centre at pen_set_z) -> wait for the user to mount/set the pen and press Continue in the server -> raise,
move the pen tip over the expected front-left corner, lower to cal_z -> jog / go-to-corner commands -> Finish
parks the head.

Why the pause is a web UI "Continue" and not M400 U1: M400 U1 pauses a running print job and is resumed with the
job's resume command. gcode_line runs outside any job, so there is nothing to resume and the printer could sit
waiting for a button on its own screen. A bridge-side wait is reliable and shows up on the phone.

Every line goes to the printer through Calibration._send, which runs validate.py first. The printer gives no
"motion finished" signal over gcode_line, so moves are paced by distance / feed (open loop); the position is
tracked here from the known start point.
"""
import dataclasses
import time
from collections import deque

from .validate import CalState, Limits, validate

JOG_FEED = 1200       # mm/min: 20 mm/s, gentle with the pen hanging low
GOTO_FEED = 3000
TRAVEL_FEED = 6000
Z_FEED = 600
SETTLE_S = 0.3        # after a move: how long until it counts as finished (ack, ready, parked)
IDLE_WAIT_S = 15.0    # longest the server may hold a poll open while this bridge has nothing to do
HOME_WAIT_S = 0.0  # no fixed wait: the printer runs queued lines in order, the user waits for the head to stop
PARK_X, PARK_Y = 220, 256  # rear right, away from the homing tower (bed ~X117-136, Y232-248)
STEPS = (10.0, 1.0, 0.1)
MAX_MERGE = 20
TERMINAL = ("finished", "failed")


class CalibrationError(Exception):
    pass


def f(n):
    return f"{round(n, 3):g}"


def clamp(v, lo, hi):
    return min(hi, max(lo, v))


def setup_text(p):
    """Homing + Z probe on the bare plate at the front left (the pen hangs past the plate edge), then pen tip over the pocket centre at pen_set_z."""
    return "\n".join([
        "G21", "G90", "M104 S0", "M140 S0", "M106 P1 S0", "M204 S2000",
        "G29.2 S0",
        "G91", "G1 Z20 F600", "G90",
        "G28 X Y",
        "G91", "G1 Z5 F600", "G90",
        f"G0 X{f(p['probe_x'])} Y{f(p['probe_y'])} F{TRAVEL_FEED}",
        "G28 Z",
        f"G0 Z{f(p['z_travel'])} F{Z_FEED}",
        f"G0 X{f(p['card_cx'] - p['pen_dx'])} Y{f(p['card_cy'] - p['pen_dy'])} F{TRAVEL_FEED}",
        f"G0 Z{f(p['pen_set_z'])} F{Z_FEED}",
        "M400",
    ])


class Calibration:
    def __init__(self, params, limits, send, clock=time.monotonic, home_wait=HOME_WAIT_S):
        """params: the server's session parameters. limits: the bridge's base Limits (env). send(text): gcode_line."""
        self.id = params["session_id"]
        self.p = {k: float(params[k]) for k in ("pen_dx", "pen_dy", "probe_x", "probe_y", "z_travel", "pen_set_z",
                                                "cal_z", "card_cx", "card_cy", "card_w", "card_h")}
        # The card window for the setup text is the expected pocket; the server's numbers win over env.
        self.lim = dataclasses.replace(limits, pen_dx=self.p["pen_dx"], pen_dy=self.p["pen_dy"],
                                       card_cx=self.p["card_cx"], card_cy=self.p["card_cy"],
                                       card_w=self.p["card_w"], card_h=self.p["card_h"])
        self._raw_send, self.clock, self.home_wait = send, clock, home_wait
        self.phase = "starting"
        self.message = ""
        self.x = self.y = self.z = None
        self.queue = deque()
        self.seen_seq = 0     # highest command seq received (dedupes redelivery)
        self.acked_seq = 0    # highest seq whose motion has finished
        self._pending_ack = 0
        self.busy_until = 0.0   # the move is finished: acks, phase changes and Record's "head stopped" wait for this
        self.send_at = 0.0      # the move itself is over: the next queued jog/goto may be sent from here (before settle)
        self.after_busy = None  # phase to enter when the current motion finishes
        self.aborting = False

    # ---- the one choke point to the printer
    def _send(self, text, cal=None):
        res = validate(text, self.lim, cal)
        if not res.ok:
            raise CalibrationError("refused by the safety checks: " + "; ".join(res.errors))
        self._raw_send(text)
        self.x, self.y, self.z = (round(v, 3) for v in (res.end_x, res.end_y, res.end_z))
        return res

    def _cal(self, allow_z=False):
        return CalState(self.x, self.y, self.z, allow_z=allow_z)

    def _fail(self, msg):
        self.phase, self.message, self.queue = "failed", msg, deque()

    def _busy_for(self, dist_xy, feed, dz=0.0):
        move = dist_xy / (feed / 60.0) + abs(dz) / (Z_FEED / 60.0)
        now = self.clock()
        self.send_at = now + move
        self.busy_until = now + move + SETTLE_S

    # ---- lifecycle
    def start(self):
        p = self.p
        if p["pen_set_z"] < self.lim.min_z or p["z_travel"] < p["pen_set_z"] or p["cal_z"] < self.lim.pen_clear_z \
                or p["cal_z"] > 30 or p["z_travel"] < p["cal_z"]:
            return self._fail("The server sent unsafe heights")
        try:
            self._send(setup_text(p))
        except CalibrationError as e:
            return self._fail(str(e))
        self.phase, self.message = "homing", "Homing and touching the bed at the front left."
        self.busy_until = self.send_at = self.clock() + self.home_wait
        self.after_busy = "awaiting_pen"

    def feed(self, commands):
        for c in sorted(commands or [], key=lambda c: c.get("seq", 0)):
            seq = int(c.get("seq", 0))
            if seq > self.seen_seq:
                self.seen_seq = seq
                self.queue.append(c)

    def abort(self):
        """The server no longer has this session: park (once homing is over), then end."""
        if not self.aborting:
            self.aborting = True
            self.queue.clear()
            self.queue.append({"seq": self.seen_seq, "kind": "finish"})
        self.tick()

    def tick(self):
        """Advance timers and run queued commands one motion at a time."""
        if self.phase in TERMINAL:
            return
        if self.clock() < self.busy_until:
            # Still settling. Queued taps need not wait for the settle: the printer runs lines in order, so once the
            # move itself should be over the next one can be sent now. Acks and phase changes still wait for the settle.
            if self.after_busy is None and self.queue and self.phase not in ("homing",) and self.clock() >= self.send_at:
                self._drain()
            return
        self._ack()
        if self.after_busy:
            self.phase, self.after_busy = self.after_busy, None
            self.message = {"awaiting_pen": "When the head has stopped over the card, slide the pen down until it "
                                            "just touches the card, tighten it, then press Continue.", "ready": ""}.get(self.phase, self.message)
        # Commands wait while homing (a finish is honoured as soon as it is over).
        self._drain()

    def _drain(self):
        gate = lambda: self.send_at if self.after_busy is None else self.busy_until
        while self.queue and self.phase not in ("homing",) + TERMINAL and self.clock() >= gate():
            self._run(self.queue.popleft())

    def next_due(self):
        """Seconds until this session itself must act (an ack, a phase change or a queued tap), or None when it is
        idle and only a new command from the server can change anything."""
        if self.phase in TERMINAL:
            return 0.0
        now = self.clock()
        if now < self.busy_until:
            due = self.busy_until - now
            if self.queue and self.after_busy is None and self.phase != "homing":
                due = min(due, max(0.0, self.send_at - now))
            return due
        return 0.0 if (self.queue or self.after_busy) else None

    def _ack(self):
        self.acked_seq = max(self.acked_seq, self._pending_ack)

    def _run(self, c):
        kind = c.get("kind")
        seq = int(c.get("seq", 0))
        try:
            if kind == "continue" and self.phase == "awaiting_pen":
                self._continue()
            elif kind == "jog" and self.phase == "ready":
                self._jog(c)
            elif kind == "goto" and self.phase == "ready":
                self._goto(float(c["x"]), float(c["y"]))
            elif kind == "finish":
                self._finish()
            # anything else (wrong phase, unknown kind) is consumed and ignored
        except (CalibrationError, KeyError, TypeError, ValueError) as e:
            self._fail(str(e))
        self._pending_ack = max(self._pending_ack, seq)
        if self.busy_until <= self.clock():
            self._ack()

    # ---- commands
    def _continue(self):
        """Lift the pen off the card, move its tip over the expected front-left corner, lower to cal_z."""
        p = self.p
        tx = self.p["card_cx"] - p["card_w"] / 2 - p["pen_dx"]
        ty = self.p["card_cy"] - p["card_h"] / 2 - p["pen_dy"]
        tx, ty = clamp(tx, 0, self.lim.bed), clamp(ty, 0, self.lim.bed)
        text = (f"G0 Z{f(p['z_travel'])} F{Z_FEED}\nG0 X{f(tx)} Y{f(ty)} F{TRAVEL_FEED}\n"
                f"G0 Z{f(p['cal_z'])} F{Z_FEED}")
        x0, y0, z0 = self.x, self.y, self.z
        self._send(text, self._cal(allow_z=True))
        self._busy_for(((tx - x0) ** 2 + (ty - y0) ** 2) ** 0.5, TRAVEL_FEED,
                       dz=(p["z_travel"] - z0) + (p["z_travel"] - p["cal_z"]))
        self.phase, self.after_busy, self.message = "moving", "ready", "Moving to the front-left corner."

    def _jog(self, c):
        dx, dy = float(c.get("dx", 0)), float(c.get("dy", 0))
        if max(abs(dx), abs(dy)) > max(STEPS) or (dx != 0 and dy != 0):
            raise CalibrationError("bad jog command")
        n = 1
        # Merge consecutive taps in the same direction into one move (same total, fewer messages).
        while (self.queue and self.queue[0].get("kind") == "jog" and n < MAX_MERGE
               and float(self.queue[0].get("dx", 0)) == float(c.get("dx", 0))
               and float(self.queue[0].get("dy", 0)) == float(c.get("dy", 0))):
            nxt = self.queue.popleft()
            self._pending_ack = max(self._pending_ack, int(nxt.get("seq", 0)))
            dx, dy, n = dx + float(c.get("dx", 0)), dy + float(c.get("dy", 0)), n + 1
        nx = clamp(round(self.x + dx, 3), 0.0, self.lim.bed)
        ny = clamp(round(self.y + dy, 3), 0.0, self.lim.bed)
        rx, ry = round(nx - self.x, 3), round(ny - self.y, 3)
        if rx == 0 and ry == 0:
            return
        self._send(f"G91\nG1 X{f(rx)} Y{f(ry)} F{JOG_FEED}\nG90", self._cal())
        self._busy_for(abs(rx) + abs(ry), JOG_FEED)

    def _goto(self, pen_x, pen_y):
        """Move the pen tip to (pen_x, pen_y): nozzle = pen tip - pen offset."""
        tx = clamp(pen_x - self.p["pen_dx"], 0.0, self.lim.bed)
        ty = clamp(pen_y - self.p["pen_dy"], 0.0, self.lim.bed)
        x0, y0 = self.x, self.y
        self._send(f"G90\nG1 X{f(tx)} Y{f(ty)} F{GOTO_FEED}", self._cal())
        self._busy_for(((tx - x0) ** 2 + (ty - y0) ** 2) ** 0.5, GOTO_FEED)

    def _finish(self):
        """Park like the print footer: up to z_travel, then the rear centre."""
        if self.z is None or self.phase == "starting":
            return self._fail("Stopped before homing")
        p = self.p
        x0, y0, z0 = self.x, self.y, self.z
        self._send(f"G0 Z{f(p['z_travel'])} F{Z_FEED}\nG0 X{PARK_X} Y{PARK_Y} F{TRAVEL_FEED}\nM400", self._cal(allow_z=True))
        self._busy_for(((PARK_X - x0) ** 2 + (PARK_Y - y0) ** 2) ** 0.5, TRAVEL_FEED, dz=p["z_travel"] - z0)
        self.phase, self.after_busy, self.message = "parking", "finished", "Parking."

    def report(self):
        return {"session_id": self.id, "phase": self.phase, "message": self.message,
                "x": self.x, "y": self.y, "acked_seq": self.acked_seq}

    def seen(self):
        """Highest command seq received. Sent beside the report (not part of it): the server's held poll wakes only for newer ones."""
        return self.seen_seq


class Runner:
    """Owns at most one Calibration and connects it to the poll loop."""

    def __init__(self, get_limits, send, printer_busy=lambda: False, clock=time.monotonic, home_wait=HOME_WAIT_S):
        self.get_limits, self.send, self.printer_busy = get_limits, send, printer_busy
        self.clock, self.home_wait = clock, home_wait
        self.cal = None
        self.lost = None   # session id we cannot serve (bridge restarted mid-session)

    @property
    def active(self):
        return self.cal is not None

    def wait_hint(self, last_sent):
        """How long (seconds) the server may hold the next poll open. 0 = ask again at once.

        The loop is single-threaded and cannot tick while a request is held, so a held request is only safe when
        nothing is due: it is cut to the next timer, and not held at all while the report differs from the one the
        portal already has (it must hear about a new position, ack or phase right away)."""
        if not self.cal or self.report() != last_sent:
            return 0.0
        due = self.cal.next_due()
        return IDLE_WAIT_S if due is None else due

    def report(self):
        if self.cal:
            return self.cal.report()
        if self.lost:
            return {"session_id": self.lost[0], "phase": "failed", "message": self.lost[1], "x": None, "y": None,
                    "acked_seq": 0}
        return None

    def handle(self, rc):
        """rc: the poll reply's `calibration` (None when the server has no open session)."""
        self.lost = None
        if self.cal and self.cal.phase in TERMINAL:
            self.cal = None  # the server has just been told
        if self.cal is None:
            if rc:
                if rc.get("state") != "queued":
                    self.lost = (rc["session_id"], "The bridge restarted. Start calibration again.")
                elif self.printer_busy():
                    self.lost = (rc["session_id"], "The printer is busy.")
                else:
                    self.cal = Calibration(dict(rc["params"], session_id=rc["session_id"]), self.get_limits(),
                                           self.send, self.clock, self.home_wait)
                    self.cal.start()
            return
        if not rc or rc["session_id"] != self.cal.id:
            self.cal.abort()
            return
        self.cal.feed(rc.get("commands"))
        self.cal.tick()

    def tick(self):
        if self.cal:
            self.cal.tick()

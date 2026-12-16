"""Last line of defence before G-code reaches the printer.

The server generates the G-code, but the bridge re-checks it here and refuses anything that could heat,
extrude, or put the pen or nozzle where it can scrape the bed. Whitelist, not blacklist.
"""
import re
from dataclasses import dataclass, field
from typing import Optional

ALLOWED = {"G0", "G1", "G21", "G28", "G29.2", "G4", "G90", "G91", "G92", "M73", "M204", "M400", "M991", "M1002", "M104", "M140",
           "M106"}
ARG = re.compile(r"([A-Z])\s*([-+]?\d*\.?\d+)")
MAX_BYTES = 5_000_000


@dataclass
class Limits:
    bed: float = 256.0
    min_z: float = 3.0           # nozzle never below this once Z is homed (in the active frame)
    pen_clear_z: float = 6.0     # below this the pen may touch: XY must be inside the card window
    card_cx: float = 128.0       # card pocket centre on the bed (pen coordinates)
    card_cy: float = 128.0
    card_w: float = 127.0
    card_h: float = 76.2
    pen_dx: float = 0.0          # pen tip relative to the nozzle
    pen_dy: float = 0.0
    slack: float = 0.5
    max_g92_z: float = 12.0      # tower mode: G92 Z<tower height> right after G28 Z

    def nozzle_window(self):
        x0 = self.card_cx - self.card_w / 2 - self.pen_dx - self.slack
        y0 = self.card_cy - self.card_h / 2 - self.pen_dy - self.slack
        return x0, y0, x0 + self.card_w + 2 * self.slack, y0 + self.card_h + 2 * self.slack


@dataclass
class CalState:
    """Calibration (jog) mode: validate text that starts from a known, homed position.

    Coordinates are NOZZLE coordinates. Convention shared with the server's gcode.ts and nozzle_window():
    pen tip = nozzle + (pen_dx, pen_dy), so nozzle = pen tip - pen offset. The card window rule is not applied
    (the card is not located yet); instead the nozzle must stay at or above pen_clear_z on every move, there is
    no extrusion or heat, and the text must end in absolute mode. Z moves are refused unless allow_z.
    """
    x: float
    y: float
    z: float
    allow_z: bool = False
    max_feed: float = 6000.0


CAL_ALLOWED = {"G0", "G1", "G21", "G90", "G91", "M400"}


@dataclass
class Result:
    ok: bool = True
    errors: list = field(default_factory=list)
    end_x: Optional[float] = None   # tracked nozzle position after the last line (None if unknown)
    end_y: Optional[float] = None
    end_z: Optional[float] = None

    def fail(self, n, msg):
        self.ok = False
        if len(self.errors) < 20:
            self.errors.append(f"line {n}: {msg}")


def validate(text: str, lim: Limits = Limits(), cal: Optional[CalState] = None) -> Result:
    r = Result()
    if len(text.encode()) > MAX_BYTES:
        r.fail(0, "file too large")
        return r
    absolute = True
    x = y = None
    z = None              # unknown until G28 Z
    z_homed = False
    if cal is not None:
        x, y, z, z_homed = cal.x, cal.y, cal.z, True
    last_word = None
    g92_seen = False
    wx0, wy0, wx1, wy1 = lim.nozzle_window()
    for n, raw in enumerate(text.splitlines(), 1):
        line = raw.split(";", 1)[0].strip().upper()
        if not line:
            continue
        word = line.split()[0]
        args = {k: float(v) for k, v in ARG.findall(line[len(word):])}
        if word not in ALLOWED or (cal is not None and word not in CAL_ALLOWED):
            r.fail(n, f"command {word} is not allowed" + (" while jogging" if cal is not None else ""))
            continue
        if cal is not None and word in ("G0", "G1"):
            if "Z" in args and not cal.allow_z:
                r.fail(n, "Z moves are not allowed while jogging")
            if args.get("F", 0) > cal.max_feed:
                r.fail(n, f"feed F{args['F']:g} is too fast for calibration")
        if "E" in args and word in ("G0", "G1", "G92"):
            r.fail(n, "extrusion (E) is not allowed")
        if word in ("M104", "M140") and args.get("S", -1) != 0:
            r.fail(n, f"{word} may only turn the heater off (S0)")
        if word == "M106" and args.get("S", -1) != 0:
            r.fail(n, "M106 may only turn a fan off (S0)")
        if word == "G90":
            absolute = True
        elif word == "G91":
            absolute = False
        elif word == "G28":
            if "Z" in line or line == "G28":
                if x is None or y is None:
                    r.fail(n, "G28 Z before the nozzle was moved over the bed")
                z, z_homed = 0.0, True
            if "X" in line or line == "G28":
                x = None
            if "Y" in line or line == "G28":
                y = None
        elif word == "G92":
            if set(args) - {"Z"} or g92_seen or last_word != "G28Z" or not (0 < args.get("Z", 0) <= lim.max_g92_z):
                r.fail(n, "G92 is only allowed once, as G92 Z<tower height> right after G28 Z")
            else:
                z, g92_seen = args["Z"], True
        elif word in ("G0", "G1"):
            if absolute:
                x, y = args.get("X", x), args.get("Y", y)
                if "Z" in args:
                    if not z_homed:
                        r.fail(n, "absolute Z move before Z is homed")
                    z = args["Z"]
            else:
                if "X" in args or "Y" in args:
                    if x is None or y is None:
                        r.fail(n, "relative XY move from an unknown position")
                    else:
                        x, y = x + args.get("X", 0), y + args.get("Y", 0)
                if "Z" in args:
                    if args["Z"] < 0:
                        r.fail(n, "downward relative Z move")
                    if z is not None:
                        z += args["Z"]
            for v, name in ((x, "X"), (y, "Y")):
                if v is not None and not (-0.01 <= v <= lim.bed + 0.01):
                    r.fail(n, f"{name}{v:g} is off the bed")
            if z is not None:
                if z_homed and z < lim.min_z - 1e-9:
                    r.fail(n, f"Z{z:g} is below the {lim.min_z:g} mm minimum")
                if cal is not None:
                    if z < lim.pen_clear_z - 1e-9:
                        r.fail(n, f"Z{z:g} is below the {lim.pen_clear_z:g} mm pen clearance during calibration")
                elif z < lim.pen_clear_z and x is not None and y is not None:
                    if not (wx0 <= x <= wx1 and wy0 <= y <= wy1):
                        r.fail(n, f"pen low (Z{z:g}) outside the card at X{x:g} Y{y:g}")
        last_word = "G28Z" if word == "G28" and ("Z" in line or line == "G28") else word
    if not z_homed:
        r.fail(0, "Z is never homed")
    if cal is not None and not absolute:
        r.fail(0, "calibration text must end in absolute mode (G90)")
    r.end_x, r.end_y, r.end_z = x, y, z
    return r

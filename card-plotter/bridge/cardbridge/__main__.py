"""Card plotter bridge: job server (HTTPS, outbound only) <-> Bambu A1 (LAN MQTT + FTPS).

  python -m cardbridge status            connect read-only and print the printer's state
  python -m cardbridge validate F.gcode  run the safety checks on a file
  python -m cardbridge send F.gcode --yes   validate, upload and start (manual)
  python -m cardbridge run               poll the job server forever (the service)
  python -m cardbridge watch             print monitor only (camera + Telegram alerts), no job server
  python -m cardbridge snap [out.jpg]    save one camera frame
  python -m cardbridge check-frame [img] ask the fast vision model about an image and print the verdict

MONITOR=1 turns the print monitor on inside `run` too; TELEGRAM_POLL=1 adds the Telegram commands and feedback
buttons (see MONITOR.md).

Config comes from the environment (see card-plotter.env.example).
"""
import argparse
import http.client
import json
import os
import sys
import time
import urllib.parse

from . import camera, notify, telegram_bot, vision
from .calibrate import Runner
from .feedback import Feedback
from .monitor import Monitor, MonitorConfig
from .printer import Printer
from .validate import Limits, validate

MIN_POLL_GAP_S = 0.1  # floor between polls of an open session when nothing changed

STATE_MAP = {"RUNNING": "printing", "PREPARE": "printing", "SLICING": "printing", "PAUSE": "paused",
             "FINISH": "done", "FAILED": "failed", "IDLE": None}


def env(name, default=None, required=True):
    v = os.environ.get(name, default)
    if required and not v:
        sys.exit(f"missing {name} in the environment")
    return v


# The server's saved calibration (card centre and the pen offset it was measured with), sent in every poll
# reply. When present it wins over CARD_CX / CARD_CY / PEN_DX / PEN_DY, because the server builds the G-code
# from exactly these numbers.
saved_position = {}


def limits():
    f = lambda k, d: float(os.environ.get(k, d))
    env_vals = {"card_cx": f("CARD_CX", 128), "card_cy": f("CARD_CY", 128), "pen_dx": f("PEN_DX", 0),
                "pen_dy": f("PEN_DY", 0)}
    env_vals.update(saved_position)
    return Limits(min_z=f("MIN_Z", 3.0), pen_clear_z=f("PEN_CLEAR_Z", 6.0), **env_vals)


def remember_position(pos):
    saved_position.clear()
    if isinstance(pos, dict):
        for k in ("card_cx", "card_cy", "pen_dx", "pen_dy"):
            if isinstance(pos.get(k), (int, float)) and not isinstance(pos.get(k), bool):
                saved_position[k] = float(pos[k])


def connect(log=print):
    p = Printer(env("PRINTER_IP"), env("PRINTER_SERIAL"), env("PRINTER_ACCESS_CODE"), on_log=log)
    p.connect()
    for _ in range(100):
        if p.connected or p.error:
            break
        time.sleep(0.1)
    if not p.connected:
        sys.exit(p.error or "could not connect to the printer")
    time.sleep(2)  # let the pushall report arrive
    return p


def build_monitor(printer):
    """The print monitor, sharing the bridge's existing printer connection (read-only: it only reads printer.state)."""
    ip, code = env("PRINTER_IP"), env("PRINTER_ACCESS_CODE")
    cfg = MonitorConfig.from_env()
    fb = Feedback(cfg.monitor_dir, model=cfg.strong_model)

    def check(path, model, extra=""):  # the owner's notes (and, for the strong model, past examples) ride along
        return vision.check(path, model, extra, lessons=fb.lessons(),
                            examples=fb.examples(3) if model == cfg.strong_model else ())

    return Monitor(lambda: printer.state if printer.connected else {},
                   lambda: camera.snapshot(ip, code), check, notify.Telegram.from_env(), cfg=cfg,
                   feedback=fb if poll_wanted() else None)


def poll_wanted():
    return (telegram_bot.enabled() and bool(os.environ.get("TELEGRAM_BOT_TOKEN"))
            and bool(os.environ.get("TELEGRAM_CHAT_ID")))


def start_listener(mon):
    """TELEGRAM_POLL=1: the Telegram listener (commands and feedback buttons). Only one process may poll a bot."""
    if not telegram_bot.enabled():
        return None
    if not poll_wanted():
        print("TELEGRAM_POLL is set but TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is missing; not listening", flush=True)
        return None
    bot = telegram_bot.Bot(mon.notify, mon, mon.feedback, mon.cfg.monitor_dir, os.environ["TELEGRAM_CHAT_ID"])
    bot.start()
    print("telegram listener on (/snap /check /status /help, alert buttons)", flush=True)
    return bot


def default_frame_path():
    return os.path.join(MonitorConfig.from_env().monitor_dir, "latest.jpg")


def watch():
    printer = connect()
    mon = build_monitor(printer)
    start_listener(mon)
    print("watching the printer (Ctrl-C to stop)", flush=True)
    try:
        while True:
            mon.tick()
            time.sleep(3)
    except KeyboardInterrupt:
        pass
    finally:
        mon.wait()
        printer.disconnect()


def summary(state):
    keys = ("gcode_state", "mc_percent", "mc_remaining_time", "nozzle_temper", "bed_temper", "print_error",
            "subtask_name", "layer_num")
    return {k: state.get(k) for k in keys if k in state}


def check_or_die(text):
    res = validate(text, limits())
    if not res.ok:
        sys.exit("REFUSED by the safety checks:\n  " + "\n  ".join(res.errors))


_conn = None  # one kept-alive connection to the server: a fresh TLS handshake per poll costs more than the poll


def _drop_conn():
    global _conn
    if _conn is not None:
        try:
            _conn.close()
        except Exception:
            pass
    _conn = None


def api(path, body, timeout=20):
    """POST JSON to the server (bearer token, outbound only). Reuses the connection; a connection the server
    closed while idle is retried once on a new one (the request never reached it)."""
    global _conn
    u = urllib.parse.urlsplit(env("PORTAL_URL"))
    headers = {"Authorization": "Bearer " + env("BRIDGE_TOKEN"), "Content-Type": "application/json"}
    data = json.dumps(body).encode()
    for attempt in (0, 1):
        reused = _conn is not None
        if _conn is None:
            cls = http.client.HTTPSConnection if u.scheme == "https" else http.client.HTTPConnection
            _conn = cls(u.netloc, timeout=timeout)
        _conn.timeout = timeout
        if _conn.sock is not None:
            _conn.sock.settimeout(timeout)
        try:
            _conn.request("POST", u.path.rstrip("/") + path, data, headers)
            r = _conn.getresponse()
            raw = r.read()
        except (http.client.RemoteDisconnected, ConnectionResetError, BrokenPipeError) as e:
            _drop_conn()
            if reused and attempt == 0:
                continue
            raise
        except Exception:
            _drop_conn()
            raise
        if r.will_close:
            _drop_conn()
        if r.status >= 400:
            raise RuntimeError(f"portal answered {r.status}: {raw[:200]!r}")
        return json.loads(raw or b"{}")


def run():
    printer = connect()
    current = None  # job id we started
    seen_running = False
    busy = lambda: printer.state.get("gcode_state") in ("RUNNING", "PREPARE", "PAUSE", "SLICING")
    cal = Runner(limits, printer.gcode_line, busy, home_wait=float(os.environ.get("HOME_WAIT_S", 0)))
    last_sent = None   # the calibration report the server last received
    mon = build_monitor(printer) if os.environ.get("MONITOR") == "1" else None
    if mon:
        start_listener(mon)
    while True:
        started = time.monotonic()
        if mon:
            mon.tick()  # cheap; camera, claude and Telegram work happens on its own thread
        seen_before = cal.cal.seen() if cal.cal else 0
        status = summary(printer.state)
        status["connected"] = printer.connected
        cal.tick()  # advance timers so acks are not a full poll late
        body = {"printer_status": status}
        report = cal.report()
        wait = cal.wait_hint(last_sent)
        if report:
            body["calibration"] = dict(report, seen_seq=cal.cal.seen() if cal.cal else 0)
            if wait > 0 and cal.cal:  # ask the server to answer when a tap arrives, or when our own timer is due
                body["wait_ms"] = int(wait * 1000) + 25
        try:
            reply = api("/api/cards/bridge/poll", body, timeout=20 + wait)
        except Exception as e:  # server down or network: keep the printer link, retry
            print("poll failed:", e, flush=True)
            last_sent = None  # the server may not have the report
            time.sleep(3 if cal.active else 15)
            continue
        progressed = report != last_sent
        last_sent = report
        remember_position(reply.get("card_position"))
        try:
            cal.handle(reply.get("calibration"))
        except Exception as e:  # a send failure must not kill the loop; the session reports failed next poll
            print("calibration error:", e, flush=True)
            if cal.cal:
                cal.cal.phase, cal.cal.message = "failed", str(e)[:200]
        for c in reply.get("commands") or []:
            print("server command:", c.get("action"), flush=True)
            {"pause": printer.pause, "resume": printer.resume, "stop": printer.stop}.get(c.get("action"), lambda: None)()
        job = reply.get("job")
        if job and current is None:
            jid = job["id"]
            res = validate(job["gcode"], limits())
            if cal.active:  # the calibration still owns the head (it may be homing or parking)
                api(f"/api/cards/bridge/jobs/{jid}/status",
                    {"state": "failed", "message": "A calibration is still finishing. Send the card again."})
            elif not res.ok:
                api(f"/api/cards/bridge/jobs/{jid}/status", {"state": "failed", "message": "; ".join(res.errors)})
            elif status.get("gcode_state") not in (None, "IDLE", "FINISH", "FAILED"):
                api(f"/api/cards/bridge/jobs/{jid}/status", {"state": "failed", "message": "printer is busy"})
            else:
                try:
                    api(f"/api/cards/bridge/jobs/{jid}/status", {"state": "uploading"})
                    printer.send_and_start(job["gcode"], name=f"card-{jid}", method="project_file")
                    current, seen_running = jid, False
                except Exception as e:
                    api(f"/api/cards/bridge/jobs/{jid}/status", {"state": "failed", "message": str(e)[:500]})
        if current is not None:
            gs = printer.state.get("gcode_state")
            mapped = STATE_MAP.get(gs)
            if gs in ("RUNNING", "PAUSE", "PREPARE"):
                seen_running = True
            if mapped and (seen_running or mapped in ("failed",)):
                api(f"/api/cards/bridge/jobs/{current}/status",
                    {"state": mapped, "progress": printer.state.get("mc_percent")})
                if mapped in ("done", "failed") and seen_running:
                    current = None
        if cal.active:
            progressed = progressed or (cal.cal.seen() if cal.cal else 0) != seen_before
            if not reply.get("long_poll"):
                time.sleep(0.7)  # a server that cannot hold polls open: the old fast poll
            elif not progressed:
                time.sleep(max(0.0, MIN_POLL_GAP_S - (time.monotonic() - started)))  # never a tight loop
            # else: a new report went out or a command came in: ask again at once
        else:
            time.sleep(3 if current else 5)


def main():
    ap = argparse.ArgumentParser(prog="cardbridge")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status")
    v = sub.add_parser("validate"); v.add_argument("file")
    s = sub.add_parser("send"); s.add_argument("file"); s.add_argument("--yes", action="store_true")
    sub.add_parser("run")
    sub.add_parser("watch")
    sn = sub.add_parser("snap"); sn.add_argument("out", nargs="?")
    cf = sub.add_parser("check-frame"); cf.add_argument("image", nargs="?")
    a = ap.parse_args()
    if a.cmd == "status":
        p = connect()
        print(json.dumps(summary(p.state), indent=2))
        p.disconnect()
    elif a.cmd == "validate":
        res = validate(open(a.file).read(), limits())
        print("OK" if res.ok else "REFUSED:\n  " + "\n  ".join(res.errors))
        sys.exit(0 if res.ok else 1)
    elif a.cmd == "send":
        text = open(a.file).read()
        check_or_die(text)
        if not a.yes:
            sys.exit("passed the checks; add --yes to upload and start it")
        p = connect()
        p.send_and_start(text, name=os.path.basename(a.file).split(".")[0], method="project_file")
        time.sleep(3)
        p.disconnect()
    elif a.cmd == "run":
        run()
    elif a.cmd == "watch":
        watch()
    elif a.cmd == "snap":
        out = a.out or default_frame_path()
        try:
            jpeg = camera.snapshot(env("PRINTER_IP"), env("PRINTER_ACCESS_CODE"))
        except camera.CameraError as e:
            sys.exit(str(e))
        os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
        with open(out, "wb") as f:
            f.write(jpeg)
        print(f"saved {len(jpeg)} bytes to {out}")
    elif a.cmd == "check-frame":
        img = a.image or default_frame_path()
        if not os.path.exists(img):
            sys.exit(f"no image at {img}; run `snap` first")
        try:
            v = vision.check(img, vision.fast_model())
        except vision.VisionError as e:
            sys.exit(str(e))
        print(json.dumps({"status": v.status, "reason": v.reason}))


if __name__ == "__main__":
    main()

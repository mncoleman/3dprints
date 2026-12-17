"""Telegram listener: long-polls getUpdates on its own daemon thread (enabled by TELEGRAM_POLL=1).

Only ONE process may poll a bot token, so use a bot nothing else listens to. Updates from any chat other than
TELEGRAM_CHAT_ID are ignored silently. The token is never logged (it is part of every URL).

Commands: /snap /check /status /help. Alert photos carry [Real problem] [False alarm] buttons; a reply to an alert
photo is stored as that alert's note (see feedback.py).
"""
import os
import threading
import time

from . import notify

OFFSET_FILE = "telegram_offset"
POLL_TIMEOUT = 50
BACKOFF_START, BACKOFF_MAX = 5, 60
COMMANDS = [("snap", "camera photo now"),
            ("check", "camera photo checked by the strong model now"),
            ("status", "what the printer is doing"),
            ("help", "list the commands")]
HELP = ("Commands\n/snap  camera photo now\n/check  camera photo checked by the strong model\n"
        "/status  what the printer is doing\n/help  this list\n"
        "On a problem alert, tap Real problem or False alarm, then reply to the photo with a note to say why.")
THANKS = "Thanks. Reply to the photo with a note if you want to say why."
MARKED = {"real": "Marked: real problem", "false": "Marked: false alarm"}


def enabled(env=None):
    return (env if env is not None else os.environ).get("TELEGRAM_POLL", "") in ("1", "true", "yes")


class Bot:
    def __init__(self, tg, monitor, feedback, monitor_dir, chat_id, sleep=time.sleep, log=print):
        self.tg, self.mon, self.fb = tg, monitor, feedback
        self.chat_id = str(chat_id or "")
        self.offset_path = os.path.join(monitor_dir, OFFSET_FILE)
        self.sleep, self.log = sleep, log
        self.offset = self._read_offset()
        self._stop = threading.Event()
        self._thread = None

    # ---------- offset ----------
    def _read_offset(self):
        try:
            with open(self.offset_path) as f:
                return int(f.read().strip())
        except (OSError, ValueError):
            return None

    def _save_offset(self, value):
        self.offset = value
        try:
            os.makedirs(os.path.dirname(self.offset_path), exist_ok=True)
            tmp = self.offset_path + ".tmp"
            with open(tmp, "w") as f:
                f.write(str(value))
            os.replace(tmp, self.offset_path)
        except OSError as e:
            self.log(f"could not save telegram offset: {type(e).__name__}")

    # ---------- polling ----------
    def start(self):
        try:
            self.tg.api("setMyCommands", {"commands": [{"command": c, "description": d} for c, d in COMMANDS]})
        except Exception as e:
            self.log(f"setMyCommands failed: {e}")
        self._thread = threading.Thread(target=self.run, name="telegram-poll", daemon=True)
        self._thread.start()
        return self._thread

    def stop(self):
        self._stop.set()

    def run(self):
        delay = BACKOFF_START
        while not self._stop.is_set():
            try:
                self.poll_once()
                delay = BACKOFF_START
            except Exception as e:  # network, 409 (another poller), anything: back off, never die
                self.log(f"telegram poll failed ({e}); retrying in {delay} s")
                self.sleep(delay)
                delay = min(BACKOFF_MAX, delay * 2)

    def poll_once(self):
        payload = {"timeout": POLL_TIMEOUT, "allowed_updates": ["message", "callback_query"]}
        if self.offset is not None:
            payload["offset"] = self.offset
        updates = self.tg.api("getUpdates", payload, timeout=POLL_TIMEOUT + 10) or []
        for u in updates:
            uid = u.get("update_id") if isinstance(u, dict) else None
            try:
                self.handle(u)
            except Exception as e:
                self.log(f"telegram update failed: {type(e).__name__}: {e}")
            if isinstance(uid, int):
                self._save_offset(uid + 1)

    # ---------- updates ----------
    def _mine(self, chat_id):
        return bool(self.chat_id) and chat_id is not None and str(chat_id) == self.chat_id

    def handle(self, u):
        if not isinstance(u, dict):
            return
        cq = u.get("callback_query")
        if isinstance(cq, dict):
            msg = cq.get("message") if isinstance(cq.get("message"), dict) else {}
            chat = (msg.get("chat") or {}).get("id") if msg else (cq.get("from") or {}).get("id")
            if self._mine(chat):
                self._callback(cq, msg)
            return
        msg = u.get("message")
        if isinstance(msg, dict) and self._mine((msg.get("chat") or {}).get("id")):
            self._message(msg)

    def _message(self, msg):
        text = str(msg.get("text") or "").strip()
        if not text:
            return
        if text.startswith("/"):
            cmd = text.split()[0][1:].split("@")[0].lower()
            if cmd in ("snap", "check", "status"):
                getattr(self.mon, "request_" + cmd)()
            else:
                self.tg.send(HELP if cmd in ("help", "start") else "Unknown command\n" + HELP)
            return
        reply = msg.get("reply_to_message")
        if isinstance(reply, dict):
            rec = self.fb.by_msg(reply.get("message_id"))
            if rec and self.fb.add_note(rec["id"], text):
                self.tg.send("Noted.")
                self.fb.queue_lessons()

    def _callback(self, cq, msg):
        parts = str(cq.get("data") or "").split(":")
        if len(parts) != 3 or parts[0] != "fb" or parts[2] not in MARKED:
            self.tg.answer_callback(cq.get("id"), "")
            return
        rec = self.fb.label(parts[1], parts[2])
        if rec is None:
            self.tg.answer_callback(cq.get("id"), "That alert is no longer known")
            return
        self.tg.answer_callback(cq.get("id"), MARKED[parts[2]])
        mid = msg.get("message_id")
        if mid is not None:
            base = rec.get("caption") or "Possible print problem"
            self.tg.edit_caption(self.chat_id, mid, base + "\n" + MARKED[parts[2]])
        self.tg.send(THANKS)
        self.fb.queue_lessons()

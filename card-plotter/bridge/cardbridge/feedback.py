"""What the owner says about alerts, and the lessons Claude distils from it.

Layout under MONITOR_DIR:
  feedback/<id>.jpg      the frame of each alert
  feedback/log.jsonl     one record per alert: id, ts, print_name, model, model_reason, label, note (+ msg_id, caption)
  lessons.md             short notes about this printer, rewritten by Claude after each label or note

Lessons are fed back into the vision prompts (see vision.notes_block).
"""
import json
import os
import threading
import time
import uuid

from . import vision

MAX_LESSONS_CHARS = 2000
MAX_BULLETS = 15
MAX_NOTE = 500
HISTORY = 30

LESSONS_PROMPT = (
    "You maintain a short list of notes that help a camera-based check tell a failing 3D print from a healthy one "
    "on ONE particular printer and camera view. Below are the current notes and the owner's most recent verdicts "
    "on past alerts. Each image is in the current folder: Read each one.\n\n"
    "Current notes:\n{current}\n\n"
    "Past alerts (label real = the owner confirmed a real problem; false = the owner said it was a false alarm):\n"
    "{records}\n\n"
    "Rewrite the notes. At most 15 short bullet points (each starting with '- ') describing what this printer and "
    "camera view look like when everything is fine, and what a real problem looks like here. Focus on the false "
    "alarms the owner corrected: what the model mistook for a problem. Keep what is still true from the current "
    "notes. Reply with ONLY the bullet list, no heading, no code fences."
)


def clean_lessons(text):
    """Strip code fences and blank lines, keep at most MAX_BULLETS lines and MAX_LESSONS_CHARS characters."""
    lines = [ln.rstrip() for ln in str(text or "").splitlines() if not ln.strip().startswith("```") and ln.strip()]
    out = "\n".join(lines[:MAX_BULLETS])
    if len(out) > MAX_LESSONS_CHARS:
        cut = out[:MAX_LESSONS_CHARS]
        out = cut[:cut.rfind("\n")] if "\n" in cut else cut
    return out.strip()


def _runner(prompt, model, cwd):
    return vision.ask(prompt, model, cwd)


class Feedback:
    def __init__(self, monitor_dir, model="sonnet", runner=None, clock=time.time, log=print, background=True):
        self.monitor_dir = monitor_dir
        self.dir = os.path.join(monitor_dir, "feedback")
        self.log_path = os.path.join(self.dir, "log.jsonl")
        self.lessons_path = os.path.join(monitor_dir, "lessons.md")
        self.model, self.runner, self.clock, self.log = model, runner or _runner, clock, log
        self.background = background
        self._lk = threading.Lock()
        self._dirty = self._running = False
        self._thread = None

    # ---------- records ----------
    def _load(self):
        out = []
        try:
            with open(self.log_path, encoding="utf-8") as f:
                for line in f:
                    try:
                        r = json.loads(line)
                    except ValueError:
                        continue
                    if isinstance(r, dict) and r.get("id"):
                        out.append(r)
        except OSError:
            pass
        return out

    def _rewrite(self, records):
        tmp = self.log_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            for r in records:
                f.write(json.dumps(r) + "\n")
        os.replace(tmp, self.log_path)

    def _update(self, alert_id, **fields):
        with self._lk:
            records = self._load()
            for r in records:
                if r["id"] == alert_id:
                    r.update(fields)
                    self._rewrite(records)
                    return dict(r)
        return None

    def new_alert(self, jpeg, print_name, model, reason, caption=""):
        """Save the frame and append a record; returns the alert id (short enough for callback_data)."""
        ts = self.clock()
        alert_id = time.strftime("%Y%m%d-%H%M%S", time.gmtime(ts)) + "-" + uuid.uuid4().hex[:4]
        os.makedirs(self.dir, exist_ok=True)
        path = os.path.join(self.dir, alert_id + ".jpg")
        with open(path + ".tmp", "wb") as f:
            f.write(jpeg)
        os.replace(path + ".tmp", path)
        rec = {"id": alert_id, "ts": ts, "print_name": print_name, "model": model, "model_reason": reason,
               "label": None, "note": None, "msg_id": None, "caption": caption}
        with self._lk:
            with open(self.log_path, "a", encoding="utf-8") as f:
                f.write(json.dumps(rec) + "\n")
        return alert_id

    def set_msg_id(self, alert_id, msg_id):
        return self._update(alert_id, msg_id=msg_id)

    def get(self, alert_id):
        with self._lk:
            return next((dict(r) for r in self._load() if r["id"] == alert_id), None)

    def by_msg(self, msg_id):
        if msg_id is None:
            return None
        with self._lk:
            return next((dict(r) for r in self._load() if r.get("msg_id") == msg_id), None)

    def label(self, alert_id, label):
        if label not in vision.LABELS:
            return None
        return self._update(alert_id, label=label)

    def add_note(self, alert_id, text):
        text = " ".join(str(text or "").split())[:MAX_NOTE]
        if not text:
            return None
        cur = self.get(alert_id)
        if cur is None:
            return None
        merged = (cur.get("note") + "; " + text) if cur.get("note") else text
        return self._update(alert_id, note=merged[:MAX_NOTE * 2])

    def labeled(self, n):
        with self._lk:
            recs = [r for r in self._load() if r.get("label") in vision.LABELS]
        return recs[-n:]

    # ---------- lessons ----------
    def lessons(self):
        try:
            with open(self.lessons_path, encoding="utf-8") as f:
                return f.read().strip()
        except OSError:
            return ""

    def examples(self, n=3):
        """Most recent labeled alerts (newest first) with absolute image paths, for the strong model's prompt."""
        out = []
        for r in reversed(self.labeled(HISTORY)):
            path = os.path.join(self.dir, r["id"] + ".jpg")
            if os.path.exists(path):
                out.append({"path": path, "label": r["label"], "reason": r.get("model_reason"), "note": r.get("note")})
            if len(out) >= n:
                break
        return out

    def queue_lessons(self):
        """Rewrite lessons.md soon, on its own thread (several requests while one runs collapse into one more run)."""
        if not self.background:
            self.update_lessons()
            return
        with self._lk:
            self._dirty = True
            if self._running:
                return
            self._running = True
            self._thread = threading.Thread(target=self._loop, name="lessons", daemon=True)
            self._thread.start()

    def _loop(self):
        while True:
            with self._lk:
                if not self._dirty:
                    self._running = False
                    return
                self._dirty = False
            self.update_lessons()

    def wait(self):
        t = self._thread
        if t is not None:
            t.join(30)

    def update_lessons(self):
        """One rewrite of lessons.md. Any failure keeps the old file. Returns True when a new file was written."""
        try:
            recs = self.labeled(HISTORY)
            if not recs:
                return False
            rows = []
            for r in recs:
                row = (f"- file {r['id']}.jpg; owner said: {r['label']}; the model said: {r.get('model_reason') or ''}")
                if r.get("note"):
                    row += f"; owner note: {r['note']}"
                rows.append(row)
            prompt = LESSONS_PROMPT.format(current=self.lessons() or "(none yet)", records="\n".join(rows))
            text = clean_lessons(self.runner(prompt, self.model, self.dir))
            if not text:
                self.log("lessons update gave an empty answer; keeping the old lessons")
                return False
            os.makedirs(self.monitor_dir, exist_ok=True)
            tmp = self.lessons_path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                f.write(text + "\n")
            os.replace(tmp, self.lessons_path)
            return True
        except Exception as e:
            self.log(f"lessons update failed: {type(e).__name__}: {e}")
            return False

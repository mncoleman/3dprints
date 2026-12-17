"""Ask Claude (headless `claude -p`) whether a photo of a print in progress shows a failure."""
import getpass
import json
import os
import re
import subprocess
import tempfile
from dataclasses import dataclass

TIMEOUT_S = 180
STATUSES = ("ok", "problem", "unclear")

PROMPT = (
    "Read the image file {name}. It is a frame from the camera of a Bambu Lab A1 3D printer that is printing "
    "right now. Judge whether the print is failing. Look for: spaghetti or tangled filament, the part knocked "
    "loose or detached from the build plate, a blob of filament stuck to the nozzle, a layer shift, or nothing "
    "being printed at all. {extra}{notes}"
    "Answer with ONLY one line of JSON and nothing else: "
    '{{"status":"ok|problem|unclear","reason":"<= 20 words"}}. '
    "Use unclear if the image is too dark or blocked, or you cannot tell."
)


class VisionError(RuntimeError):
    """The check could not run (binary missing, not logged in, timeout). Not the same as an unclear picture."""


@dataclass
class Verdict:
    status: str
    reason: str
    raw: str = ""


def fast_model():
    return os.environ.get("VISION_FAST") or "haiku"


def strong_model():
    return os.environ.get("VISION_STRONG") or "sonnet"


def _child_env():
    env = dict(os.environ)  # includes CLAUDE_CODE_OAUTH_TOKEN when set
    env.setdefault("HOME", os.path.expanduser("~"))
    try:
        env.setdefault("USER", getpass.getuser())
    except Exception:
        env.setdefault("USER", "user")
    env.setdefault("TMPDIR", tempfile.gettempdir())
    return env


def parse_answer(text):
    """The one-line JSON inside Claude's reply. Anything else is 'unclear' with the raw text."""
    text = text or ""
    for m in re.finditer(r"\{[^{}]*\}", text):
        try:
            obj = json.loads(m.group(0))
        except ValueError:
            continue
        if isinstance(obj, dict) and str(obj.get("status", "")).lower() in STATUSES:
            return Verdict(str(obj["status"]).lower(), str(obj.get("reason", "")).strip(), text)
    return Verdict("unclear", "could not read the model's answer", text)


LABELS = {"real": "real problem", "false": "false alarm"}


def notes_block(lessons="", examples=()):
    """Owner notes (lessons.md) and past labeled alerts, as prompt text. Examples use absolute image paths."""
    out = ""
    if lessons and lessons.strip():
        out += ("Notes from the owner about this printer (learned from past alerts):\n"
                + lessons.strip()[:2000] + "\n")
    ex = []
    for e in list(examples or [])[:3]:
        why = str(e.get("reason") or "").strip()
        note = str(e.get("note") or "").strip()
        detail = why + (f"; owner note: {note}" if note else "")
        ex.append(f"Past alert that the owner marked {LABELS.get(e.get('label'), e.get('label'))}: "
                  f"{e.get('path')} ({detail})")
    if ex:
        out += "You may Read these past frames to compare:\n" + "\n".join(ex) + "\n"
    return out


def _run(prompt, model, cwd):
    """Run `claude -p` with the Read tool; returns stdout. Raises VisionError when it cannot run."""
    cmd = [os.environ.get("CLAUDE_BIN") or "claude", "-p", prompt, "--model", model,
           "--allowedTools", "Read", "--output-format", "json"]
    try:
        proc = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8",
                              errors="replace", timeout=TIMEOUT_S, env=_child_env())
    except FileNotFoundError as e:
        raise VisionError(f"claude binary not found ({cmd[0]}); set CLAUDE_BIN") from e
    except subprocess.TimeoutExpired as e:
        raise VisionError(f"claude timed out after {TIMEOUT_S}s") from e
    out = proc.stdout or ""
    if proc.returncode != 0:
        raise VisionError(f"claude exited {proc.returncode}: {(proc.stderr or out).strip()[:200]}")
    return out


def _outer(out):
    try:
        outer = json.loads(out)
    except ValueError:
        return None
    return outer if isinstance(outer, dict) else None


def ask(prompt, model, cwd):
    """Free-text answer from claude -p (same runner and env as check). Raises VisionError on any failure."""
    outer = _outer(_run(prompt, model, cwd))
    if outer is None:
        raise VisionError("claude did not return JSON")
    if outer.get("is_error"):
        raise VisionError(f"claude reported an error: {str(outer.get('result'))[:200]}")
    return str(outer.get("result", ""))


def check(image_path, model, extra="", lessons="", examples=()):
    image_path = os.path.abspath(image_path)
    folder, name = os.path.split(image_path)
    prompt = PROMPT.format(name=name, extra=(extra.strip() + " ") if extra and extra.strip() else "",
                           notes=notes_block(lessons, examples))
    out = _run(prompt, model, folder)
    outer = _outer(out)
    if outer is None:
        return Verdict("unclear", "claude did not return JSON", out)
    if outer.get("is_error"):
        raise VisionError(f"claude reported an error: {str(outer.get('result'))[:200]}")
    return parse_answer(str(outer.get("result", "")))

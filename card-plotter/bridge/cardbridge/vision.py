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
    "being printed at all. {extra}"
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


def check(image_path, model, extra=""):
    image_path = os.path.abspath(image_path)
    folder, name = os.path.split(image_path)
    prompt = PROMPT.format(name=name, extra=(extra.strip() + " ") if extra and extra.strip() else "")
    cmd = [os.environ.get("CLAUDE_BIN") or "claude", "-p", prompt, "--model", model,
           "--allowedTools", "Read", "--output-format", "json"]
    try:
        proc = subprocess.run(cmd, cwd=folder, capture_output=True, text=True, encoding="utf-8",
                              errors="replace", timeout=TIMEOUT_S, env=_child_env())
    except FileNotFoundError as e:
        raise VisionError(f"claude binary not found ({cmd[0]}); set CLAUDE_BIN") from e
    except subprocess.TimeoutExpired as e:
        raise VisionError(f"claude timed out after {TIMEOUT_S}s") from e
    out = proc.stdout or ""
    if proc.returncode != 0:
        raise VisionError(f"claude exited {proc.returncode}: {(proc.stderr or out).strip()[:200]}")
    try:
        outer = json.loads(out)
    except ValueError:
        return Verdict("unclear", "claude did not return JSON", out)
    if not isinstance(outer, dict):
        return Verdict("unclear", "claude did not return JSON", out)
    if outer.get("is_error"):
        raise VisionError(f"claude reported an error: {str(outer.get('result'))[:200]}")
    return parse_answer(str(outer.get("result", "")))

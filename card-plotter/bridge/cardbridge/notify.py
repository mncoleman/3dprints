"""Telegram, send only: sendMessage and sendPhoto. Never calls getUpdates (another process may poll the bot).

Needs TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID. Without them every call logs once and does nothing.
Nothing here raises into the caller.
"""
import html
import json
import os
import urllib.request
import uuid

API = "https://api.telegram.org"


def fmt(text):
    """Plain text in, Telegram HTML out: the first line becomes a bold title, everything is escaped."""
    head, _, rest = str(text).partition("\n")
    out = f"<b>{html.escape(head)}</b>"
    return out + ("\n" + html.escape(rest) if rest else "")


class Telegram:
    def __init__(self, token=None, chat_id=None, opener=None, log=print):
        self.token, self.chat_id = token or "", chat_id or ""
        self.opener = opener or urllib.request.urlopen
        self.log = log
        self._warned = False

    @classmethod
    def from_env(cls, **kw):
        return cls(os.environ.get("TELEGRAM_BOT_TOKEN"), os.environ.get("TELEGRAM_CHAT_ID"), **kw)

    def _configured(self):
        if self.token and self.chat_id:
            return True
        if not self._warned:
            self._warned = True
            self.log("telegram not configured (set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID); alerts are logged only")
        return False

    def _post(self, method, body, content_type):
        req = urllib.request.Request(f"{API}/bot{self.token}/{method}", data=body,
                                     headers={"Content-Type": content_type}, method="POST")
        try:
            with self.opener(req, timeout=20) as r:
                raw = r.read()
            ok = bool(json.loads(raw or b"{}").get("ok"))
            if not ok:
                self.log(f"telegram {method} was not accepted")
            return ok
        except Exception as e:  # the URL holds the token, so log the type and HTTP code only
            self.log(f"telegram {method} failed: {type(e).__name__} {getattr(e, 'code', '')}".strip())
            return False

    def send(self, text):
        if not self._configured():
            return False
        body = json.dumps({"chat_id": self.chat_id, "text": fmt(text)[:4000],
                           "parse_mode": "HTML"}).encode()
        return self._post("sendMessage", body, "application/json")

    def send_photo(self, jpeg_bytes, caption=""):
        if not self._configured():
            return False
        b = uuid.uuid4().hex
        parts = []
        for k, v in (("chat_id", self.chat_id), ("caption", fmt(caption)[:1000]),
                     ("parse_mode", "HTML")):
            parts.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
        parts.append(f'--{b}\r\nContent-Disposition: form-data; name="photo"; filename="frame.jpg"\r\n'
                     "Content-Type: image/jpeg\r\n\r\n".encode() + jpeg_bytes + b"\r\n")
        parts.append(f"--{b}--\r\n".encode())
        return self._post("sendPhoto", b"".join(parts), f"multipart/form-data; boundary={b}")


_default = None


def _get():
    global _default
    if _default is None:
        _default = Telegram.from_env()
    return _default


def send(text):
    return _get().send(text)


def send_photo(jpeg_bytes, caption=""):
    return _get().send_photo(jpeg_bytes, caption)

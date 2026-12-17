"""Telegram API calls: sendMessage, sendPhoto (optionally with inline buttons), answerCallbackQuery and
editMessageCaption. This module never polls; telegram_bot.py does that, and only when TELEGRAM_POLL=1.

Needs TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID. Without them every call logs once and does nothing.
The send/answer/edit methods never raise into the caller; api() (used by the poller) raises TelegramError.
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


class TelegramError(RuntimeError):
    pass


def keyboard(buttons):
    return {"inline_keyboard": [[{"text": t, "callback_data": d} for t, d in row] for row in buttons]}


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

    def _request(self, method, body, content_type, timeout=20):
        req = urllib.request.Request(f"{API}/bot{self.token}/{method}", data=body,
                                     headers={"Content-Type": content_type}, method="POST")
        try:
            with self.opener(req, timeout=timeout) as r:
                raw = r.read()
            obj = json.loads(raw or b"{}")
        except Exception as e:  # the URL holds the token, so keep the type and HTTP code only
            raise TelegramError(f"telegram {method} failed: {type(e).__name__} {getattr(e, 'code', '')}".strip()) from None
        if not isinstance(obj, dict) or not obj.get("ok"):
            raise TelegramError(f"telegram {method} was not accepted")
        return obj.get("result")

    def _post(self, method, body, content_type, timeout=20):
        """Truthy on success (the API result when it has one), False on any failure. Never raises."""
        try:
            res = self._request(method, body, content_type, timeout)
        except TelegramError as e:
            self.log(str(e))
            return False
        return res or True

    def api(self, method, payload, timeout=20):
        """JSON call that raises TelegramError (token-free message) so a poller can back off."""
        if not (self.token and self.chat_id):
            raise TelegramError("telegram not configured")
        return self._request(method, json.dumps(payload).encode(), "application/json", timeout)

    def send(self, text):
        if not self._configured():
            return False
        body = json.dumps({"chat_id": self.chat_id, "text": fmt(text)[:4000],
                           "parse_mode": "HTML"}).encode()
        return bool(self._post("sendMessage", body, "application/json"))

    def send_photo(self, jpeg_bytes, caption="", buttons=None):
        """buttons = [[(label, callback_data)]] makes an inline keyboard. Returns the message id (truthy) or True/False."""
        if not self._configured():
            return False
        b = uuid.uuid4().hex
        fields = [("chat_id", self.chat_id), ("caption", fmt(caption)[:1000]), ("parse_mode", "HTML")]
        if buttons:
            fields.append(("reply_markup", json.dumps(keyboard(buttons))))
        parts = []
        for k, v in fields:
            parts.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
        parts.append(f'--{b}\r\nContent-Disposition: form-data; name="photo"; filename="frame.jpg"\r\n'
                     "Content-Type: image/jpeg\r\n\r\n".encode() + jpeg_bytes + b"\r\n")
        parts.append(f"--{b}--\r\n".encode())
        res = self._post("sendPhoto", b"".join(parts), f"multipart/form-data; boundary={b}")
        if isinstance(res, dict):
            return res.get("message_id") or True
        return bool(res)

    def answer_callback(self, callback_id, text=""):
        if not self._configured():
            return False
        body = json.dumps({"callback_query_id": callback_id, "text": str(text)[:190]}).encode()
        return bool(self._post("answerCallbackQuery", body, "application/json"))

    def edit_caption(self, chat_id, message_id, caption, buttons=None):
        """Replace a photo's caption. buttons=None removes the inline keyboard."""
        if not self._configured():
            return False
        body = json.dumps({"chat_id": chat_id, "message_id": message_id, "caption": fmt(caption)[:1000],
                           "parse_mode": "HTML", "reply_markup": keyboard(buttons or [])}).encode()
        return bool(self._post("editMessageCaption", body, "application/json"))


_default = None


def _get():
    global _default
    if _default is None:
        _default = Telegram.from_env()
    return _default


def send(text):
    return _get().send(text)


def send_photo(jpeg_bytes, caption="", buttons=None):
    return _get().send_photo(jpeg_bytes, caption, buttons)

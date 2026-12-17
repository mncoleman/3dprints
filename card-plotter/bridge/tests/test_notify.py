import io
import json
import unittest
import urllib.error

from cardbridge.notify import Telegram


class Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class Opener:
    def __init__(self, reply=b'{"ok":true}', exc=None):
        self.reqs, self.reply, self.exc = [], reply, exc

    def __call__(self, req, timeout=None):
        self.reqs.append(req)
        if self.exc:
            raise self.exc
        return Resp(self.reply)


class NotifyTest(unittest.TestCase):
    def test_send_escapes_html(self):
        o = Opener()
        t = Telegram("TOK", "42", opener=o, log=lambda m: None)
        self.assertTrue(t.send("Title <x>\na <b> & c"))
        r = o.reqs[0]
        self.assertTrue(r.full_url.endswith("/botTOK/sendMessage"))
        body = json.loads(r.data)
        self.assertEqual(body["text"], "<b>Title &lt;x&gt;</b>\na &lt;b&gt; &amp; c")
        self.assertEqual((body["chat_id"], body["parse_mode"]), ("42", "HTML"))

    def test_send_photo_multipart(self):
        o = Opener()
        t = Telegram("TOK", "42", opener=o, log=lambda m: None)
        self.assertTrue(t.send_photo(b"\xff\xd8JPEG\xff\xd9", "cap <x>"))
        r = o.reqs[0]
        self.assertTrue(r.full_url.endswith("/sendPhoto"))
        self.assertIn("multipart/form-data; boundary=", r.headers["Content-type"])
        self.assertIn(b"\xff\xd8JPEG\xff\xd9", r.data)
        self.assertIn(b"cap &lt;x&gt;", r.data)

    def test_never_raises_and_does_not_leak_token(self):
        logs = []
        for exc in (urllib.error.HTTPError("https://x/botTOK/y", 401, "no", {}, io.BytesIO()), OSError("boom TOK")):
            t = Telegram("TOK", "42", opener=Opener(exc=exc), log=logs.append)
            self.assertFalse(t.send("hi"))
            self.assertFalse(t.send_photo(b"x", "c"))
        self.assertTrue(logs)
        self.assertFalse(any("TOK" in m for m in logs))

    def test_not_ok_reply(self):
        t = Telegram("TOK", "42", opener=Opener(b'{"ok":false}'), log=lambda m: None)
        self.assertFalse(t.send("hi"))

    def test_unconfigured_logs_once(self):
        logs, o = [], Opener()
        t = Telegram("", "", opener=o, log=logs.append)
        self.assertFalse(t.send("a"))
        self.assertFalse(t.send_photo(b"x"))
        self.assertEqual(len(logs), 1)
        self.assertIn("telegram not configured", logs[0])
        self.assertEqual(o.reqs, [])


if __name__ == "__main__":
    unittest.main()

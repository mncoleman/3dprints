import io
import json
import unittest
import urllib.error

from cardbridge.notify import Telegram, TelegramError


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

    def test_photo_buttons_and_message_id(self):
        o = Opener(b'{"ok":true,"result":{"message_id":77}}')
        t = Telegram("TOK", "42", opener=o, log=lambda m: None)
        self.assertEqual(t.send_photo(b"\xff\xd8J\xff\xd9", "c", buttons=[[("Real", "fb:1:real"), ("No", "fb:1:false")]]), 77)
        self.assertIn(b'name="reply_markup"', o.reqs[0].data)
        self.assertIn(b'"callback_data": "fb:1:false"', o.reqs[0].data)
        o2 = Opener()
        Telegram("TOK", "42", opener=o2, log=lambda m: None).send_photo(b"x", "c")
        self.assertNotIn(b"reply_markup", o2.reqs[0].data)

    def test_answer_and_edit_caption(self):
        o = Opener()
        t = Telegram("TOK", "42", opener=o, log=lambda m: None)
        self.assertTrue(t.answer_callback("cb9", "Marked"))
        self.assertTrue(t.edit_caption("42", 5, "Title\nMarked: false alarm"))
        a, e = (json.loads(r.data) for r in o.reqs)
        self.assertTrue(o.reqs[0].full_url.endswith("/answerCallbackQuery"))
        self.assertEqual((a["callback_query_id"], a["text"]), ("cb9", "Marked"))
        self.assertTrue(o.reqs[1].full_url.endswith("/editMessageCaption"))
        self.assertEqual((e["chat_id"], e["message_id"], e["reply_markup"]), ("42", 5, {"inline_keyboard": []}))
        self.assertEqual(e["caption"], "<b>Title</b>\nMarked: false alarm")

    def test_api_raises_without_token(self):
        t = Telegram("TOK", "42", opener=Opener(exc=urllib.error.HTTPError("https://x/botTOK/y", 409, "c", {}, io.BytesIO())),
                     log=lambda m: None)
        with self.assertRaises(TelegramError) as c:
            t.api("getUpdates", {"timeout": 50}, timeout=60)
        self.assertNotIn("TOK", str(c.exception))
        self.assertIn("409", str(c.exception))
        self.assertEqual(Telegram("TOK", "42", opener=Opener(b'{"ok":true,"result":[1]}')).api("getUpdates", {}), [1])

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

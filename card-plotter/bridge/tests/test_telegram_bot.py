import os
import shutil
import tempfile
import unittest

from cardbridge import telegram_bot
from cardbridge.feedback import Feedback
from cardbridge.monitor import Monitor, MonitorConfig
from cardbridge.notify import TelegramError
from cardbridge.vision import Verdict

CHAT = "42"


class FakeTG:
    def __init__(self):
        self.calls, self.sent, self.polls = [], [], []
        self.updates = []           # batches returned by getUpdates; an Exception instance is raised
        self.next_id = 100

    def api(self, method, payload, timeout=20):
        self.calls.append((method, payload))
        if method == "getUpdates":
            self.polls.append(payload)
            if not self.updates:
                return []
            b = self.updates.pop(0)
            if isinstance(b, Exception):
                raise b
            return b
        return True

    def send(self, text):
        self.sent.append(("text", text))
        return True

    def send_photo(self, jpeg, caption="", buttons=None):
        self.next_id += 1
        self.sent.append(("photo", caption, buttons, self.next_id))
        return self.next_id

    def answer_callback(self, cid, text=""):
        self.sent.append(("answer", cid, text))
        return True

    def edit_caption(self, chat_id, message_id, caption, buttons=None):
        self.sent.append(("edit", chat_id, message_id, caption, buttons))
        return True


def msg(text, chat=CHAT, reply_to=None):
    m = {"message_id": 7, "chat": {"id": int(chat)}, "from": {"id": int(chat)}, "text": text}
    if reply_to is not None:
        m["reply_to_message"] = {"message_id": reply_to}
    return {"message": m}


def tap(data, chat=CHAT, mid=101, cid="cb1"):
    return {"callback_query": {"id": cid, "data": data, "from": {"id": int(chat)},
                               "message": {"message_id": mid, "chat": {"id": int(chat)}}}}


def upd(n, body):
    return dict(body, update_id=n)


class BotTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.tg, self.logs, self.state, self.cam_err = FakeTG(), [], {}, None
        self.verdict = Verdict("problem", "spaghetti")
        self.runs = []
        self.fb = Feedback(self.dir, runner=lambda p, m, c: self.runs.append(p) or "- note", log=self.logs.append,
                           background=False)
        cfg = MonitorConfig(monitor_dir=self.dir, background=False, strong_model="strongx")
        self.mon = Monitor(lambda: self.state, self.snapshot, lambda path, model, extra="": self.verdict,
                           self.tg, clock=lambda: 1000.0, cfg=cfg, log=self.logs.append, feedback=self.fb)
        self.sleeps = []
        self.bot = telegram_bot.Bot(self.tg, self.mon, self.fb, self.dir, CHAT, sleep=self.sleeps.append,
                                    log=self.logs.append)

    def snapshot(self):
        if self.cam_err:
            raise self.cam_err
        return b"\xff\xd8frame\xff\xd9"

    def feed(self, *updates):
        self.tg.updates.append(list(updates))
        self.bot.poll_once()

    def test_snap_status_and_idle(self):
        self.state = {"gcode_state": "RUNNING", "mc_percent": 42, "layer_num": 120, "total_layer_num": 300,
                      "mc_remaining_time": 35, "subtask_name": "benchy"}
        self.feed(upd(2, msg("/snap")))
        self.assertEqual(self.tg.sent[-1][:2], ("photo", "RUNNING 42%, layer 120/300, ~35 min left"))
        self.feed(upd(3, msg("/status@mybot")))
        self.assertEqual(self.tg.sent[-1], ("text", "Printer status\nRUNNING 42%, layer 120/300, ~35 min left\nbenchy"))
        self.state = {"gcode_state": "IDLE"}
        self.feed(upd(4, msg("/snap")))
        self.assertEqual(self.tg.sent[-1][:2], ("photo", "IDLE"))

    def test_snap_camera_error_replies_with_text(self):
        self.cam_err = RuntimeError("camera refused")
        self.feed(upd(1, msg("/snap")))
        self.assertEqual(self.tg.sent[-1][0], "text")
        self.assertIn("camera refused", self.tg.sent[-1][1])

    def test_check_and_help_and_unknown(self):
        self.state = {"gcode_state": "RUNNING", "mc_percent": 5}
        self.feed(upd(1, msg("/check")))
        kind, cap = self.tg.sent[-1][:2]
        self.assertEqual(kind, "photo")
        self.assertIn("Check: problem\nspaghetti", cap)
        self.feed(upd(2, msg("/help")), upd(3, msg("/bogus")))
        self.assertIn("/snap", self.tg.sent[-2][1])
        self.assertTrue(self.tg.sent[-1][1].startswith("Unknown command"))

    def test_other_chats_ignored(self):
        before = len(self.tg.sent)
        self.feed(upd(1, msg("/snap", chat="99")), upd(2, tap("fb:x:real", chat="99")),
                  upd(3, {"edited_message": {}}))
        self.assertEqual(len(self.tg.sent), before)
        self.assertEqual(self.bot.offset, 4)      # still acknowledged

    def alert(self):
        self.mon._name = "benchy"
        self.mon._grab()
        self.mon._alert_problem(self.verdict, self.mon._gen)
        photo = self.tg.sent[-1]
        self.assertEqual(photo[0], "photo")
        return photo, photo[2][0][0][1].split(":")[1]

    def test_alert_has_buttons_and_is_recorded(self):
        photo, aid = self.alert()
        self.assertEqual([b[0] for b in photo[2][0]], ["Real problem", "False alarm"])
        self.assertEqual(photo[2][0][1][1], f"fb:{aid}:false")
        rec = self.fb.get(aid)
        self.assertEqual((rec["msg_id"], rec["label"], rec["model"]), (photo[3], None, "strongx"))
        self.assertTrue(os.path.exists(os.path.join(self.dir, "feedback", aid + ".jpg")))

    def test_callback_flow(self):
        photo, aid = self.alert()
        self.feed(upd(1, tap(f"fb:{aid}:false", mid=photo[3])))
        self.assertEqual(self.fb.get(aid)["label"], "false")
        s = self.tg.sent
        self.assertEqual(s[-3], ("answer", "cb1", "Marked: false alarm"))
        self.assertEqual(s[-2][0:3], ("edit", CHAT, photo[3]))
        self.assertTrue(s[-2][3].endswith("\nMarked: false alarm"))
        self.assertIn("Possible print problem", s[-2][3])
        self.assertIsNone(s[-2][4])
        self.assertEqual(s[-1], ("text", telegram_bot.THANKS))
        self.assertEqual(len(self.runs), 1)           # lessons update queued
        self.assertTrue(os.path.exists(os.path.join(self.dir, "lessons.md")))

    def test_callback_unknown_alert_and_garbage(self):
        self.feed(upd(1, tap("fb:nope:real")), upd(2, tap("zzz")))
        self.assertEqual(self.tg.sent[0][2], "That alert is no longer known")
        self.assertEqual(self.runs, [])

    def test_reply_note_attaches_to_right_alert(self):
        p1, a1 = self.alert()
        self.mon._last_alert = None
        p2, a2 = self.alert()
        self.feed(upd(1, msg("that was the purge line", reply_to=p1[3])))
        self.assertEqual(self.fb.get(a1)["note"], "that was the purge line")
        self.assertIsNone(self.fb.get(a2)["note"])
        n = len(self.tg.sent)
        self.feed(upd(2, msg("hello", reply_to=555)), upd(3, msg("not a reply")))
        self.assertEqual(len(self.tg.sent), n)
        self.assertEqual(self.fb.get(a1)["note"], "that was the purge line")

    def test_offset_persists_and_is_used(self):
        self.feed(upd(5, msg("/help")), upd(6, msg("/help")))
        with open(os.path.join(self.dir, "telegram_offset")) as f:
            self.assertEqual(f.read(), "7")
        bot2 = telegram_bot.Bot(self.tg, self.mon, self.fb, self.dir, CHAT, log=self.logs.append)
        self.assertEqual(bot2.offset, 7)
        bot2.poll_once()
        p = self.tg.polls[-1]
        self.assertEqual((p["offset"], p["timeout"], p["allowed_updates"]),
                         (7, 50, ["message", "callback_query"]))
        self.assertNotIn("offset", self.tg.polls[0])

    def test_backoff_and_survives_errors(self):
        self.tg.updates = [TelegramError("telegram getUpdates failed: URLError")] * 4 + [[]]
        def sleep(s):
            self.sleeps.append(s)

        self.bot.sleep = sleep
        orig = self.tg.api

        def api(method, payload, timeout=20):
            if method == "getUpdates" and not self.tg.updates:
                self.bot.stop()
            return orig(method, payload, timeout)

        self.tg.api = api
        self.bot.run()
        self.assertEqual(self.sleeps, [5, 10, 20, 40])
        self.sleeps.clear()
        self.tg.updates = [TelegramError("x")] * 6
        self.bot._stop.clear()
        self.bot.run()
        self.assertEqual(self.sleeps, [5, 10, 20, 40, 60, 60])

    def test_start_sets_commands_and_thread_keeps_running(self):
        self.bot.stop()                      # thread exits at once; we only check the setup call
        t = self.bot.start()
        t.join(2)
        method, payload = self.tg.calls[0]
        self.assertEqual(method, "setMyCommands")
        self.assertEqual([c["command"] for c in payload["commands"]], ["snap", "check", "status", "help"])

    def test_empty_chat_id_ignores_everything(self):
        bot = telegram_bot.Bot(self.tg, self.mon, self.fb, self.dir, "", log=self.logs.append)
        self.tg.updates = [[upd(1, msg("/help", chat="0"))]]
        bot.poll_once()
        self.assertEqual(self.tg.sent, [])


if __name__ == "__main__":
    unittest.main()

import json
import os
import shutil
import tempfile
import unittest

from cardbridge.feedback import Feedback, clean_lessons


class FeedbackTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.prompts, self.answer, self.logs = [], "- bed is dark grey\n- the purge line is not spaghetti", []
        self.t = 1700000000.0
        self.fb = Feedback(self.dir, model="strongx", runner=self.runner, clock=lambda: self.t,
                           log=self.logs.append, background=False)

    def runner(self, prompt, model, cwd):
        self.prompts.append((prompt, model, cwd))
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer

    def records(self):
        with open(os.path.join(self.dir, "feedback", "log.jsonl")) as f:
            return [json.loads(x) for x in f]

    def alert(self, reason="spaghetti"):
        self.t += 1
        return self.fb.new_alert(b"\xff\xd8x\xff\xd9", "benchy", "strongx", reason, "cap")

    def test_new_alert_saves_frame_and_record(self):
        i = self.alert()
        self.assertTrue(os.path.exists(os.path.join(self.dir, "feedback", i + ".jpg")))
        r = self.records()[0]
        for k, v in (("id", i), ("print_name", "benchy"), ("model", "strongx"), ("model_reason", "spaghetti"),
                     ("label", None), ("note", None)):
            self.assertEqual(r[k], v)
        self.assertLess(len("fb:" + i + ":false"), 64)

    def test_label_note_and_lookup_by_message(self):
        a, b = self.alert(), self.alert()
        self.fb.set_msg_id(a, 11)
        self.fb.set_msg_id(b, 12)
        self.assertEqual(self.fb.by_msg(12)["id"], b)
        self.assertEqual(self.fb.label(a, "false")["label"], "false")
        self.assertIsNone(self.fb.label("nope", "false"))
        self.assertIsNone(self.fb.label(a, "maybe"))
        self.fb.add_note(a, "that is the purge line")
        self.fb.add_note(a, "again")
        recs = {r["id"]: r for r in self.records()}
        self.assertEqual(recs[a]["note"], "that is the purge line; again")
        self.assertIsNone(recs[b]["label"])
        self.assertFalse(os.path.exists(os.path.join(self.dir, "feedback", "log.jsonl.tmp")))

    def test_lessons_written_atomically_with_prompt_contents(self):
        a = self.alert("blob")
        self.assertFalse(self.fb.update_lessons())          # nothing labeled yet
        self.assertEqual(self.prompts, [])
        self.fb.label(a, "false")
        self.fb.add_note(a, "just the purge line")
        self.answer = "```\n- one\n- two\n```"
        self.fb.queue_lessons()
        self.assertEqual(self.fb.lessons(), "- one\n- two")
        prompt, model, cwd = self.prompts[0]
        self.assertEqual((model, cwd), ("strongx", os.path.join(self.dir, "feedback")))
        for s in (a + ".jpg", "false", "blob", "just the purge line", "(none yet)"):
            self.assertIn(s, prompt)
        self.assertFalse(os.path.exists(os.path.join(self.dir, "lessons.md.tmp")))
        self.fb.queue_lessons()
        self.assertIn("- one", self.prompts[1][0])          # current lessons are fed back in

    def test_failure_or_empty_keeps_old_lessons(self):
        a = self.alert()
        self.fb.label(a, "real")
        self.fb.queue_lessons()
        old = self.fb.lessons()
        self.assertTrue(old)
        for bad in (RuntimeError("claude down"), "   ", "```\n```"):
            self.answer = bad
            self.fb.queue_lessons()
            self.assertEqual(self.fb.lessons(), old)
        self.assertTrue(self.logs)

    def test_only_last_30_labeled_and_examples(self):
        ids = [self.alert(f"r{n}") for n in range(35)]
        for i in ids:
            self.fb.label(i, "false")
        self.fb.queue_lessons()
        prompt = self.prompts[0][0]
        self.assertNotIn(ids[4] + ".jpg", prompt)
        self.assertIn(ids[5] + ".jpg", prompt)
        ex = self.fb.examples(3)
        self.assertEqual([e["reason"] for e in ex], ["r34", "r33", "r32"])
        self.assertTrue(os.path.isabs(ex[0]["path"]))

    def test_clean_lessons_limits(self):
        self.assertEqual(len(clean_lessons("\n".join(f"- {n}" for n in range(40))).splitlines()), 15)
        out = clean_lessons("\n".join("- " + "x" * 300 for _ in range(15)))
        self.assertLessEqual(len(out), 2000)
        self.assertTrue(out.endswith("x"))


if __name__ == "__main__":
    unittest.main()

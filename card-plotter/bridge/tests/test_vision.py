import json
import os
import subprocess
import unittest
from unittest import mock

from cardbridge import vision


def proc(out="", code=0, err=""):
    return subprocess.CompletedProcess([], code, out, err)


def cli(result, **extra):
    return json.dumps(dict({"type": "result", "is_error": False, "result": result}, **extra))


class VisionTest(unittest.TestCase):
    def run_check(self, p, env=None, **kw):
        with mock.patch.dict(os.environ, env or {}), mock.patch("cardbridge.vision.subprocess.run", return_value=p) as r:
            try:
                return vision.check("/tmp/shots/latest.jpg", "haiku", **kw), r
            except vision.VisionError as e:
                return e, r

    def test_ok_and_command(self):
        v, r = self.run_check(proc(cli('{"status":"ok","reason":"clean"}')), {"CLAUDE_BIN": "/x/claude"}, extra="Layer 3 of 9.")
        self.assertEqual((v.status, v.reason), ("ok", "clean"))
        cmd, kw = r.call_args.args[0], r.call_args.kwargs
        self.assertEqual(cmd[0], "/x/claude")
        self.assertEqual(cmd[cmd.index("--model") + 1], "haiku")
        self.assertEqual(cmd[cmd.index("--allowedTools") + 1], "Read")
        self.assertEqual(cmd[cmd.index("--output-format") + 1], "json")
        self.assertIn("latest.jpg", cmd[2])
        self.assertIn("Layer 3 of 9.", cmd[2])
        self.assertEqual(kw["cwd"], "/tmp/shots")
        self.assertEqual(kw["timeout"], 180)
        self.assertEqual(kw["encoding"], "utf-8")
        for k in ("HOME", "USER", "TMPDIR"):
            self.assertIn(k, kw["env"])

    def test_lessons_and_examples_in_prompt(self):
        ex = [{"path": f"/m/feedback/{n}.jpg", "label": lab, "reason": "blob", "note": note}
              for n, lab, note in ((1, "false", "purge line"), (2, "real", None), (3, "false", None), (4, "real", "x"))]
        _, r = self.run_check(proc(cli('{"status":"ok","reason":""}')), lessons="- bed is grey", examples=ex)
        p = r.call_args.args[0][2]
        self.assertIn("Notes from the owner about this printer (learned from past alerts):\n- bed is grey", p)
        self.assertIn("Past alert that the owner marked false alarm: /m/feedback/1.jpg (blob; owner note: purge line)", p)
        self.assertIn("Past alert that the owner marked real problem: /m/feedback/2.jpg (blob)", p)
        self.assertNotIn("/m/feedback/4.jpg", p)         # at most 3
        _, r = self.run_check(proc(cli('{"status":"ok","reason":""}')))
        self.assertNotIn("Notes from the owner", r.call_args.args[0][2])
        self.assertNotIn("Past alert", r.call_args.args[0][2])

    def test_ask_returns_text_and_raises(self):
        with mock.patch("cardbridge.vision.subprocess.run", return_value=proc(cli("- a\n- b"))) as r:
            self.assertEqual(vision.ask("p", "sonnet", "/tmp/d"), "- a\n- b")
        self.assertEqual(r.call_args.kwargs["cwd"], "/tmp/d")
        with mock.patch("cardbridge.vision.subprocess.run", return_value=proc("nope")):
            with self.assertRaises(vision.VisionError):
                vision.ask("p", "sonnet", "/tmp/d")

    def test_token_passes_through_and_default_binary(self):
        with mock.patch.dict(os.environ, {"CLAUDE_CODE_OAUTH_TOKEN": "tok"}):
            os.environ.pop("CLAUDE_BIN", None)
            with mock.patch("cardbridge.vision.subprocess.run", return_value=proc(cli('{"status":"ok","reason":""}'))) as r:
                vision.check("/tmp/a.jpg", "sonnet")
        self.assertEqual(r.call_args.args[0][0], "claude")
        self.assertEqual(r.call_args.kwargs["env"]["CLAUDE_CODE_OAUTH_TOKEN"], "tok")

    def test_problem_with_chatter_around_json(self):
        v, _ = self.run_check(proc(cli('Sure.\n{"status":"PROBLEM","reason":"spaghetti"} done')))
        self.assertEqual((v.status, v.reason), ("problem", "spaghetti"))

    def test_unparseable_is_unclear(self):
        for out in (cli("I cannot tell"), cli('{"status":"fine"}'), "not json at all"):
            v, _ = self.run_check(proc(out))
            self.assertEqual(v.status, "unclear")
            self.assertTrue(v.raw)

    def test_failures_raise(self):
        v, _ = self.run_check(proc("", 1, "Not logged in"))
        self.assertIsInstance(v, vision.VisionError)
        v, _ = self.run_check(proc(cli("Invalid API key", is_error=True)))
        self.assertIsInstance(v, vision.VisionError)
        with mock.patch("cardbridge.vision.subprocess.run", side_effect=subprocess.TimeoutExpired("c", 180)):
            with self.assertRaises(vision.VisionError):
                vision.check("/tmp/a.jpg", "haiku")
        with mock.patch("cardbridge.vision.subprocess.run", side_effect=FileNotFoundError()):
            with self.assertRaisesRegex(vision.VisionError, "CLAUDE_BIN"):
                vision.check("/tmp/a.jpg", "haiku")

    def test_model_env(self):
        with mock.patch.dict(os.environ, {"VISION_FAST": "f", "VISION_STRONG": "s"}):
            self.assertEqual((vision.fast_model(), vision.strong_model()), ("f", "s"))


if __name__ == "__main__":
    unittest.main()

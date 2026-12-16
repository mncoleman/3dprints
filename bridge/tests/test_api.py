import json
import os
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    import paho.mqtt.client  # noqa: F401  (the Pi has it; these tests never touch MQTT)
except ImportError:
    import sys
    import types
    for n in ("paho", "paho.mqtt", "paho.mqtt.client"):
        sys.modules[n] = types.ModuleType(n)

from cardbridge import __main__ as m  # noqa: E402


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    log = []

    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        Handler.log.append((self.client_address[1], self.path, self.headers["Authorization"], body))
        out = json.dumps({"ok": True, "n": len(Handler.log)}).encode()
        code = 503 if body.get("fail") else 200
        self.send_response(code)
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)
        if body.get("hangup"):
            self.close_connection = True  # drops the socket after answering, without saying so (idle timeout)


class ApiTests(unittest.TestCase):
    def setUp(self):
        Handler.log = []
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        os.environ.update(PORTAL_URL=f"http://127.0.0.1:{self.srv.server_port}", BRIDGE_TOKEN="tok")
        m._drop_conn()

    def tearDown(self):
        m._drop_conn()
        self.srv.shutdown()
        self.srv.server_close()

    def test_connection_is_reused_with_the_bearer_token(self):
        m.api("/a", {"x": 1})
        m.api("/b", {"x": 2})
        ports = {e[0] for e in Handler.log}
        self.assertEqual(len(ports), 1)  # one TCP connection, no new handshake per poll
        self.assertEqual({e[2] for e in Handler.log}, {"Bearer tok"})

    def test_a_connection_the_server_dropped_is_retried_once(self):
        m.api("/a", {"hangup": True})
        r = m.api("/b", {"x": 2})
        self.assertTrue(r["ok"])
        self.assertEqual([e[1] for e in Handler.log], ["/a", "/b"])  # /b delivered exactly once
        self.assertEqual(len({e[0] for e in Handler.log}), 2)

    def test_http_errors_raise_and_are_not_retried(self):
        with self.assertRaises(RuntimeError):
            m.api("/a", {"fail": True})
        self.assertEqual(len(Handler.log), 1)


if __name__ == "__main__":
    unittest.main()

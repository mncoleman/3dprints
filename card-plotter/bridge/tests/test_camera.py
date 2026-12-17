import struct
import unittest

from cardbridge import camera

JPEG = b"\xff\xd8" + b"x" * 100 + b"\xff\xd9"


class FakeSock:
    def __init__(self, data, chunk=7):
        self.data, self.chunk, self.sent, self.closed = bytearray(data), chunk, b"", False

    def settimeout(self, t):
        pass

    def sendall(self, b):
        self.sent += b

    def recv(self, n):
        out = bytes(self.data[:min(n, self.chunk)])
        del self.data[:len(out)]
        return out

    def close(self):
        self.closed = True


def frame(jpeg=JPEG, size=None):
    return struct.pack("<I", len(jpeg) if size is None else size) + b"\0" * 12 + jpeg


class CameraTest(unittest.TestCase):
    def test_auth_packet(self):
        p = camera.auth_packet("12345678")
        self.assertEqual(len(p), 80)
        self.assertEqual(struct.unpack("<IIII", p[:16]), (0x40, 0x3000, 0, 0))
        self.assertEqual(p[16:48], b"bblp".ljust(32, b"\0"))
        self.assertEqual(p[48:], b"12345678".ljust(32, b"\0"))

    def test_reads_one_frame_across_small_chunks(self):
        s = FakeSock(frame() + frame())
        self.assertEqual(camera.snapshot("x", "12345678", connect=lambda ip, t: s), JPEG)
        self.assertTrue(s.closed)
        self.assertEqual(len(s.sent), 80)

    def test_closed_before_header_says_lan_only(self):
        with self.assertRaisesRegex(camera.CameraError, "LAN Only Mode"):
            camera.snapshot("x", "c", connect=lambda ip, t: FakeSock(b""))

    def test_short_payload(self):
        with self.assertRaisesRegex(camera.CameraError, "closed the connection"):
            camera.snapshot("x", "c", connect=lambda ip, t: FakeSock(frame()[:-20]))

    def test_not_a_jpeg(self):
        with self.assertRaisesRegex(camera.CameraError, "not a complete JPEG"):
            camera.snapshot("x", "c", connect=lambda ip, t: FakeSock(frame(b"\x00" * 50)))

    def test_bad_size(self):
        with self.assertRaisesRegex(camera.CameraError, "invalid frame size"):
            camera.snapshot("x", "c", connect=lambda ip, t: FakeSock(frame(size=0)))

    def test_connect_error(self):
        def boom(ip, t):
            raise ConnectionRefusedError()
        with self.assertRaisesRegex(camera.CameraError, "LAN Only Mode"):
            camera.snapshot("x", "c", connect=boom)


if __name__ == "__main__":
    unittest.main()

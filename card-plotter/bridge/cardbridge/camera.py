"""One JPEG frame from a Bambu Lab A1/P1 camera (TLS on port 6000, user bblp, password = LAN access code).

The camera streams frames after the 80-byte login packet. Each frame has a 16-byte header (the first four bytes
are the JPEG size, little endian) followed by the JPEG. We read one frame and close.
"""
import socket
import ssl
import struct

CAMERA_PORT = 6000
HEADER_LEN = 16
MAX_FRAME = 8 * 1024 * 1024
REFUSED = "camera refused: is LAN Only Mode on? (check the access code too)"


class CameraError(RuntimeError):
    pass


def auth_packet(access_code):
    return (struct.pack("<IIII", 0x40, 0x3000, 0, 0) + b"bblp".ljust(32, b"\0")
            + access_code.encode().ljust(32, b"\0"))


def _read_exact(sock, n):
    buf = bytearray()
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            if not buf and n == HEADER_LEN:
                raise CameraError(REFUSED)
            raise CameraError(f"camera closed the connection after {len(buf)} of {n} bytes")
        buf += chunk
    return bytes(buf)


def read_frame(sock, access_code):
    """Log in on an open socket and return one JPEG. Separate from snapshot() so it can be tested with a fake."""
    sock.sendall(auth_packet(access_code))
    size = struct.unpack("<I", _read_exact(sock, HEADER_LEN)[:4])[0]
    if size <= 0 or size > MAX_FRAME:
        raise CameraError(f"camera sent an invalid frame size ({size})")
    jpeg = _read_exact(sock, size)
    if jpeg[:2] != b"\xff\xd8" or jpeg[-2:] != b"\xff\xd9":
        raise CameraError("camera sent data that is not a complete JPEG")
    return jpeg


def _connect(ip, timeout):
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE  # self-signed certificate on the printer
    raw = socket.create_connection((ip, CAMERA_PORT), timeout=timeout)
    try:
        return ctx.wrap_socket(raw, server_hostname=ip)
    except Exception:
        raw.close()
        raise


def snapshot(ip, access_code, timeout=10, connect=None):
    try:
        sock = (connect or _connect)(ip.strip(), timeout)
    except (OSError, ssl.SSLError) as e:
        raise CameraError(f"{REFUSED} ({type(e).__name__})") from e
    try:
        sock.settimeout(timeout)
        return read_frame(sock, access_code.strip())
    except CameraError:
        raise
    except (OSError, ssl.SSLError) as e:  # includes timeouts and resets
        raise CameraError(f"{REFUSED} ({type(e).__name__})") from e
    finally:
        try:
            sock.close()
        except OSError:
            pass

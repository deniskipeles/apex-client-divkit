#!/usr/bin/env python3
"""Rate-limited HTTP proxy for a Gemini API key on the free tier.

The UI debug agents call the model once or more per step, and the free tier answers `429` once
the per-minute budget is spent. The agent does not retry (its clients are built with
`max_retries=0` and `attempts=1`), so the pacing has to happen outside it: point the Google GenAI
SDK at this proxy with `GOOGLE_GEMINI_BASE_URL` and every call queues behind a sliding window.

    python3 tools/llm_rate_proxy.py --rpm 15 --port 8765 &
    export GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8765

`--self-test` checks the window arithmetic without touching the network.
"""

from __future__ import annotations

import argparse
import gzip
import json
import socket
import ssl
import sys
import threading
import time
import zlib
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Deque, Optional, Tuple
from urllib.parse import urlsplit

HOP_BY_HOP = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "host",
    "content-length",
    "accept-encoding",
}

RETRY_STATUSES = {429, 500, 502, 503, 504}


class SlidingWindow:
    """At most `limit` acquisitions in any `period` seconds."""

    def __init__(self, limit: int, period: float = 60.0, clock=time.monotonic, sleep=time.sleep):
        if limit < 1:
            raise ValueError("limit must be at least 1")
        self.limit = limit
        self.period = period
        self._clock = clock
        self._sleep = sleep
        self._stamps: Deque[float] = deque()
        self._lock = threading.Lock()

    def acquire(self) -> float:
        """Block until a slot is free and return how long that took."""
        waited = 0.0
        while True:
            with self._lock:
                now = self._clock()
                while self._stamps and now - self._stamps[0] >= self.period:
                    self._stamps.popleft()
                if len(self._stamps) < self.limit:
                    self._stamps.append(now)
                    return waited
                wait = self.period - (now - self._stamps[0])
            wait = max(wait, 0.001)
            self._sleep(wait)
            waited += wait

    def used(self) -> int:
        with self._lock:
            now = self._clock()
            while self._stamps and now - self._stamps[0] >= self.period:
                self._stamps.popleft()
            return len(self._stamps)


def dechunk(payload: bytes) -> bytes:
    """Undo `Transfer-Encoding: chunked`.

    The proxy re-sends every response with a `Content-Length`, so the chunk sizes have to go:
    `streamGenerateContent` answers chunked SSE, and a JSON parser handed `245\r\n{…}` fails
    deep inside the Google GenAI SDK (`_GenerateContentResponse_from_mldev` -> TypeError).
    """
    out = bytearray()
    rest = payload
    while True:
        line_end = rest.find(b"\r\n")
        if line_end < 0:
            return bytes(out) or payload
        size_field = rest[:line_end].split(b";")[0].strip()
        rest = rest[line_end + 2:]
        try:
            size = int(size_field, 16)
        except ValueError:
            return payload
        if size == 0:
            return bytes(out)
        if len(rest) < size:
            return bytes(out) + rest
        out += rest[:size]
        rest = rest[size + 2:]


def decode_body(payload: bytes, headers: list[Tuple[str, str]]) -> bytes:
    """Undo the framing and the content coding the proxy did not ask for."""
    names = {name.lower(): value.lower() for name, value in headers}
    if "chunked" in names.get("transfer-encoding", ""):
        payload = dechunk(payload)
    encoding = names.get("content-encoding", "")
    if encoding in {"gzip", "x-gzip"}:
        payload = gzip.decompress(payload)
    elif encoding == "deflate":
        payload = zlib.decompress(payload)
    elif encoding not in {"", "identity"}:
        raise ValueError(f"unsupported content-encoding {encoding!r}; the proxy asks for identity")
    return payload


class Proxy:
    def __init__(self, upstream: str, window: SlidingWindow, retries: int = 4, timeout: float = 180.0):
        parsed = urlsplit(upstream)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError(f"unsupported upstream: {upstream}")
        self.scheme = parsed.scheme
        self.host = parsed.hostname or ""
        self.port = parsed.port or (443 if parsed.scheme == "https" else 80)
        self.prefix = parsed.path.rstrip("/")
        self.window = window
        self.retries = max(1, retries)
        self.timeout = timeout
        self.requests = 0
        self._count_lock = threading.Lock()

    def forward(self, method: str, path: str, headers: dict[str, str], body: Optional[bytes]) -> Tuple[int, list[Tuple[str, str]], bytes]:
        target = self.prefix + path
        attempt = 0
        while True:
            attempt += 1
            waited = self.window.acquire()
            with self._count_lock:
                self.requests += 1
                count = self.requests
            status, response_headers, payload = self._once(method, target, headers, body)
            log(
                f"#{count} {method} {path.split('?')[0]} -> {status} "
                f"(window {self.window.used()}/{self.window.limit}, waited {waited:.2f}s"
                + (f", attempt {attempt})" if attempt > 1 else ")")
            )
            if status in RETRY_STATUSES and attempt < self.retries:
                delay = self._retry_delay(attempt, response_headers)
                log(f"  retrying in {delay:.1f}s after {status}")
                time.sleep(delay)
                continue
            return status, response_headers, payload

    def _retry_delay(self, attempt: int, headers: list[Tuple[str, str]]) -> float:
        for name, value in headers:
            if name.lower() == "retry-after":
                try:
                    return min(float(value), 60.0)
                except ValueError:
                    break
        return min(2.0 ** attempt, 30.0)

    def _once(self, method: str, target: str, headers: dict[str, str], body: Optional[bytes]):
        if self.scheme == "https":
            conn: socket.socket = ssl.create_default_context().wrap_socket(
                socket.create_connection((self.host, self.port), timeout=self.timeout),
                server_hostname=self.host,
            )
        else:
            conn = socket.create_connection((self.host, self.port), timeout=self.timeout)
        try:
            conn.settimeout(self.timeout)
            lines = [f"{method} {target} HTTP/1.1", f"Host: {self.host}"]
            for name, value in headers.items():
                if name.lower() in HOP_BY_HOP:
                    continue
                lines.append(f"{name}: {value}")
            lines.append("Accept-Encoding: identity")
            lines.append("Connection: close")
            if body is not None:
                lines.append(f"Content-Length: {len(body)}")
            request = ("\r\n".join(lines) + "\r\n\r\n").encode("latin-1") + (body or b"")
            conn.sendall(request)
            chunks: list[bytes] = []
            while True:
                chunk = conn.recv(65536)
                if not chunk:
                    break
                chunks.append(chunk)
        finally:
            conn.close()
        raw = b"".join(chunks)
        head, _, payload = raw.partition(b"\r\n\r\n")
        status_line, *header_lines = head.decode("latin-1").split("\r\n")
        status = int(status_line.split(" ", 2)[1])
        pairs: list[Tuple[str, str]] = []
        for line in header_lines:
            name, _, value = line.partition(":")
            pairs.append((name.strip(), value.strip()))
        payload = decode_body(payload, pairs)
        response_headers = [
            (name, value)
            for name, value in pairs
            if name.lower() not in HOP_BY_HOP and name.lower() != "content-encoding"
        ]
        return status, response_headers, payload


def log(message: str) -> None:
    print(f"[rate-proxy] {message}", flush=True)


def make_handler(proxy: Proxy):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *args):  # keep the CI log to the proxy's own lines
            return

        def do_GET(self):
            if self.path == "/healthz":
                payload = json.dumps(
                    {"ok": True, "rpm": proxy.window.limit, "requests": proxy.requests}
                ).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                return
            self._proxy("GET")

        def do_POST(self):
            self._proxy("POST")

        def do_PUT(self):
            self._proxy("PUT")

        def do_DELETE(self):
            self._proxy("DELETE")

        def do_PATCH(self):
            self._proxy("PATCH")

        def _proxy(self, method: str):
            length = int(self.headers.get("Content-Length") or 0)
            body = self.rfile.read(length) if length else None
            headers = {name: value for name, value in self.headers.items()}
            try:
                status, response_headers, payload = proxy.forward(method, self.path, headers, body)
            except Exception as error:  # upstream down or a socket timeout
                log(f"upstream error: {error!r}")
                payload = json.dumps({"error": {"message": f"rate proxy: {error}"}}).encode()
                self.send_response(502)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                return
            self.send_response(status)
            for name, value in response_headers:
                self.send_header(name, value)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    return Handler


def self_test() -> int:
    now = [0.0]

    def clock():
        return now[0]

    def sleep(seconds: float):
        now[0] += seconds

    window = SlidingWindow(3, period=10.0, clock=clock, sleep=sleep)
    waited = [window.acquire() for _ in range(3)]
    assert waited == [0.0, 0.0, 0.0], waited
    fourth = window.acquire()
    assert fourth == 10.0, fourth
    now[0] += 5.0
    assert window.acquire() == 0.0
    assert window.acquire() == 0.0
    sixth = window.acquire()
    assert sixth == 5.0, sixth
    assert window.used() == 3, window.used()

    one = SlidingWindow(15, period=60.0, clock=clock, sleep=sleep)
    for _ in range(15):
        one.acquire()
    assert one.acquire() >= 59.0

    assert dechunk(b"3\r\nabc\r\n0\r\n\r\n") == b"abc"
    assert dechunk(b"3\r\nabc\r\n3;ext=1\r\ndef\r\n0\r\n\r\n") == b"abcdef"
    assert dechunk(b"not chunked") == b"not chunked"
    assert decode_body(gzip.compress(b"hi"), [("Content-Encoding", "gzip")]) == b"hi"

    stream = _fake_upstream_chunked(b'data: {"candidates": []}\n\n')
    try:
        proxy = Proxy(f"http://127.0.0.1:{stream.server_port}", SlidingWindow(100))
        status, headers, payload = proxy._once("POST", "/v1beta/models/x:streamGenerateContent", {}, b"{}")
        assert status == 200, status
        assert payload == b'data: {"candidates": []}\n\n', payload
        assert not [name for name, _ in headers if name.lower() == "transfer-encoding"], headers
    finally:
        stream.shutdown()

    print("self-test ok: window paces 15/min, chunked SSE is unwrapped")
    return 0


def _fake_upstream_chunked(body: bytes):
    """An upstream that answers `Transfer-Encoding: chunked`, like streamGenerateContent."""
    from http.server import BaseHTTPRequestHandler

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *args):
            return

        def do_POST(self):
            length = int(self.headers.get("Content-Length") or 0)
            self.rfile.read(length)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()
            for start in range(0, len(body), 7):
                piece = body[start:start + 7]
                self.wfile.write(f"{len(piece):x}\r\n".encode() + piece + b"\r\n")
            self.wfile.write(b"0\r\n\r\n")

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--rpm", type=int, default=15, help="requests allowed per minute (default 15)")
    parser.add_argument("--period", type=float, default=60.0, help="window in seconds (default 60)")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--bind", default="127.0.0.1")
    parser.add_argument("--upstream", default="https://generativelanguage.googleapis.com")
    parser.add_argument("--retries", type=int, default=4, help="attempts per call on 429/5xx")
    parser.add_argument("--self-test", action="store_true", help="check the window arithmetic and exit")
    args = parser.parse_args(argv)

    if args.self_test:
        return self_test()

    window = SlidingWindow(args.rpm, period=args.period)
    proxy = Proxy(args.upstream, window, retries=args.retries)
    server = ThreadingHTTPServer((args.bind, args.port), make_handler(proxy))
    server.daemon_threads = True
    log(f"listening on http://{args.bind}:{args.port} -> {args.upstream} at {args.rpm}/min")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())

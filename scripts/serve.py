#!/usr/bin/env python3
"""Serve the browser game for local development."""

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class BrowserHandler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


class PreviewServer(ThreadingHTTPServer):
    request_queue_size = 64


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4187)
    args = parser.parse_args()
    public = Path(__file__).resolve().parents[1] / "public"
    handler = partial(BrowserHandler, directory=str(public))
    with PreviewServer(("127.0.0.1", args.port), handler) as server:
        print(f"Play Worldball at http://127.0.0.1:{args.port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()

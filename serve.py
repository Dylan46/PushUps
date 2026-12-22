"""Local dev server: python serve.py [port]   (default port 8642)

Same as `python -m http.server`, but it answers Chrome DevTools' automatic
/.well-known/appspecific/com.chrome.devtools.json probe with an empty 204
instead of logging a 404 every time DevTools is open, and it disables caching
so edits show up on refresh. It uses port 8642 by default so it doesn't clash
with other local services that commonly use 8000.
"""

import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?")[0].rstrip("/")
        if path == "/demo":
            self.send_response(302)
            self.send_header("Location", "/?demo")
            self.end_headers()
            return
        if path == "/favicon.ico":
            self.send_response(302)
            self.send_header("Location", "/icons/icon.svg")
            self.end_headers()
            return
        if self.path.startswith("/.well-known/"):
            self.send_response(204)
            self.end_headers()
            return
        super().do_GET()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        if "/.well-known/" not in self.path:
            super().log_message(fmt, *args)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8642
    server = ThreadingHTTPServer(("", port), partial(Handler, directory=str(ROOT)))
    print(f"100K Club running at http://localhost:{port}/  (demo: http://localhost:{port}/demo)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass

#!/usr/bin/env python3
"""Tiny local dev server: like `python3 -m http.server`, but the browser never caches (edits show on reload),
it listens on 127.0.0.1 only, and it accepts snapshots from the page.

  python3 tools/serve.py [port]        # default 5390, serves the toolkit folder

toolkit.snap('name') in the page POSTs a PNG to /__snap/name.png and this server writes it to .snaps/name.png,
so a coding agent can open and look at what it rendered. Only same-host requests may post (blocks other sites).
"""
import functools, http.server, os, sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 5390


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def do_POST(self):
        ok = (f'localhost:{PORT}', f'127.0.0.1:{PORT}')
        origin = self.headers.get('Origin')
        if self.headers.get('Host') not in ok or (origin and origin.split('://')[-1] not in ok):
            return self.send_error(403)
        name = os.path.basename(self.path)
        if not self.path.startswith('/__snap/') or not name.endswith('.png'):
            return self.send_error(404)
        size = int(self.headers.get('Content-Length', 0))
        if size > 50_000_000: return self.send_error(413)
        os.makedirs(os.path.join(ROOT, '.snaps'), exist_ok=True)
        with open(os.path.join(ROOT, '.snaps', name), 'wb') as f: f.write(self.rfile.read(size))
        self.send_response(204); self.end_headers()


if __name__ == '__main__':
    print(f'serving {os.path.abspath(ROOT)} at http://127.0.0.1:{PORT}/')
    http.server.ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Handler, directory=ROOT)).serve_forever()

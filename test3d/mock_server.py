#!/usr/bin/env python3
"""Tiny static server WITH HTTP Range support, to stand in for NOAA's bucket in tests."""
import sys, os, re
from http.server import HTTPServer, BaseHTTPRequestHandler
ROOT = sys.argv[1]
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        p = os.path.join(ROOT, self.path.lstrip('/'))
        if not os.path.isfile(p): self.send_error(404); return
        size = os.path.getsize(p); m = re.match(r'bytes=(\d+)-(\d*)', self.headers.get('Range', ''))
        a, b = (int(m.group(1)), int(m.group(2)) if m.group(2) else size - 1) if m else (0, size - 1)
        with open(p, 'rb') as f: f.seek(a); d = f.read(b - a + 1)
        self.send_response(206 if m else 200); self.send_header('Content-Length', str(len(d))); self.end_headers(); self.wfile.write(d)
    def log_message(self, *a): pass
HTTPServer(('127.0.0.1', int(sys.argv[2])), H).serve_forever()

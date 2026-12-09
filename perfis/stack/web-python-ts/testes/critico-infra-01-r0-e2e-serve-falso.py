"""INFRA-01 Ronda -1 (critico): o `tests.e2e_serve` falso do C2 (so biblioteca padrao). Responde 200 em /api/health na E2E_API_PORT."""
import json
import os
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class _H(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200 if self.path.startswith("/api/health") else 404)
        self.end_headers()
        self.wfile.write(b'{"ok": true}')

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    with open(os.environ["FAKE_E2E_LOG"], "a", encoding="utf-8") as f:
        f.write(json.dumps({"ev": "api", "pid": os.getpid(), "t": time.time()}) + "\n")
    ThreadingHTTPServer(("127.0.0.1", int(os.environ["E2E_API_PORT"])), _H).serve_forever()
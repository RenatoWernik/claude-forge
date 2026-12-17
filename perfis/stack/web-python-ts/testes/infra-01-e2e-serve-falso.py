"""INFRA-01 R1 (dev): o `tests.e2e_serve` falso do teste do --repor (so biblioteca padrao). Como o do critico, e regista tambem o E2E_DB que recebeu."""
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
        f.write(json.dumps({"ev": "api", "pid": os.getpid(), "db": os.environ.get("E2E_DB"), "t": time.time()}) + "\n")
    ThreadingHTTPServer(("127.0.0.1", int(os.environ["E2E_API_PORT"])), _H).serve_forever()

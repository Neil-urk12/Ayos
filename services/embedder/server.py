"""Photo embedding service for the API's duplicate check (FR-15).

The API (apps/api, src/lib/analysis.ts) sends the reporter's first photo here and keeps the
vector; comparing vectors happens in the API. MobileNetV2 doesn't fit in a Cloudflare Worker,
so this runs on its own: any host that runs a Docker container or Python (Cloud Run, Fly.io,
Render, a small VM).

    POST /embed   {"image": "data:image/jpeg;base64,..."}  ->  {"vector": [...1280], "model": "..."}
    GET  /health

Set EMBEDDING_TOKEN to require `Authorization: Bearer <token>` (use the same value on the
Worker). PORT defaults to 8080.
"""

from __future__ import annotations

import hmac
import json
import logging
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import embedding

TOKEN = os.environ.get("EMBEDDING_TOKEN", "")
# A 1024 px JPEG data URI from the app is at most 900,000 characters.
MAX_BODY = 1_200_000

log = logging.getLogger("embedder")


class Handler(BaseHTTPRequestHandler):
    def _send(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            self._send(200, {"ok": True, "model": embedding.MODEL_NAME})
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/embed":
            self._send(404, {"error": "not found"})
            return
        if TOKEN and not hmac.compare_digest(
            self.headers.get("authorization", ""), f"Bearer {TOKEN}"
        ):
            self._send(401, {"error": "unauthorized"})
            return
        length = int(self.headers.get("content-length") or 0)
        if length <= 0 or length > MAX_BODY:
            self._send(413, {"error": "body too large or empty"})
            return
        try:
            image = json.loads(self.rfile.read(length))["image"]
            if not isinstance(image, str) or not image.startswith("data:image/"):
                raise ValueError("image must be a data URI")
            vector = embedding.embed(embedding.decode_data_uri(image)).tolist()
        except Exception as error:  # Bad image: the API marks the check failed.
            log.warning("Could not embed: %s", error)
            self._send(400, {"error": "could not read the image"})
            return
        self._send(200, {"vector": vector, "model": embedding.MODEL_NAME})


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    port = int(os.environ.get("PORT", "8080"))
    log.info("Listening on :%d", port)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()

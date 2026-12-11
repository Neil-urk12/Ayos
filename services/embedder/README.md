# Ayos photo embedder (Python)

Small HTTP service behind the duplicate check's photo similarity (FR-15). It replaces the
`on_report_created` Cloud Function's model step; the rest of that function (finding nearby open
groups, comparing vectors, saving `imageScores` and `imageAnalysis`) now runs in the API
(`apps/api/src/lib/analysis.ts`). The `notify_reporters` function moved to the API too
(`apps/api/src/lib/notify.ts`).

| Endpoint                                              | Does                                                                                     |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `POST /embed` `{"image": "data:image/jpeg;base64,…"}` | Embeds the photo with MobileNetV2 and returns `{"vector": [1280 numbers], "model": "…"}` |
| `GET /health`                                         | Liveness check                                                                           |

MobileNetV2 (onnxruntime) can't run inside a Cloudflare Worker, so this runs on its own host.
It's optional: without `EMBEDDING_URL` on the Worker, photos aren't compared and the dashboard
suggests duplicates from distance and time alone.

## Setup

```bash
cd services/embedder
python -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
python -m pip install -r requirements-dev.txt
python scripts/fetch_model.py   # downloads models/mobilenetv2-embedding.onnx
EMBEDDING_TOKEN=some-secret python server.py
```

## Test

```bash
python -m unittest discover -s tests
```

## Deploy

Build the Docker image (it downloads the model at build time) and run it on any container host:

```bash
docker build -t ayos-embedder .
docker run -p 8080:8080 -e EMBEDDING_TOKEN=some-secret ayos-embedder
```

Then on the Worker set `EMBEDDING_URL` (the service's public URL) and the same
`EMBEDDING_TOKEN` (`wrangler secret put EMBEDDING_TOKEN`).

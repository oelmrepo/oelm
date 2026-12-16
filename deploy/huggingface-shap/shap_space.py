"""Hugging Face Space entry point for the OELM TreeSHAP queue worker."""

from __future__ import annotations

import json
import logging
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from oelm_explanations import TreeShapExplainer

LOGGER = logging.getLogger("oelm-shap-space")


class RejectRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class QueueClient:
    def __init__(self, url: str, token: str):
        parsed = urlsplit(url)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError("OELM_SHAP_QUEUE_URL must be an HTTPS endpoint")
        if len(token) < 32:
            raise ValueError("OELM_SHAP_WORKER_TOKEN must be a secret of at least 32 characters")
        self.url = url
        self.token = token
        self.opener = build_opener(RejectRedirects())
        self.last_success = None

    def call(self, action: str, **payload):
        request = Request(
            self.url,
            data=json.dumps({"action": action, **payload}, allow_nan=False).encode(),
            headers={"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"},
            method="POST",
        )
        with self.opener.open(request, timeout=15) as response:
            result = json.load(response)
        self.last_success = time.monotonic()
        return result


def start_health_server(client: QueueClient) -> ThreadingHTTPServer:
    class HealthHandler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path not in ("/", "/healthz"):
                self.send_error(404)
                return
            last_success = client.last_success
            healthy = last_success is not None and time.monotonic() - last_success < 90
            data = b'{"status":"ready"}\n' if healthy else b'{"status":"queue_unavailable"}\n'
            self.send_response(200 if healthy else 503)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, format, *args):
            pass

    server = ThreadingHTTPServer(("0.0.0.0", 7860), HealthHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def process_job(client: QueueClient, explainer: TreeShapExplainer, job: dict) -> None:
    lease = {"id": job["id"], "attempt": job["attempt"]}
    try:
        if job["model_version"] != explainer.model_version or not isinstance(job["raw_data"], dict):
            raise ValueError("Unavailable or incompatible model inputs")
        labels = json.loads(job["label"]) if isinstance(job["label"], str) else job["label"]
        if not isinstance(labels, dict):
            raise ValueError("Invalid model labels")
        explanations = explainer.explain(job["raw_data"], labels)
    except Exception as error:
        LOGGER.error("Explanation job %s failed (%s)", job["id"], type(error).__name__)
        client.call("fail", **lease, permanent=isinstance(error, ValueError))
        return

    client.call("complete", **lease, explanations=explanations)
    LOGGER.info("Saved four explanations for queue job %s", job["id"])


def run() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    client = QueueClient(
        os.environ.get("OELM_SHAP_QUEUE_URL", "").strip(),
        os.environ.get("OELM_SHAP_WORKER_TOKEN", "").strip(),
    )
    explainer = TreeShapExplainer(Path(os.environ.get("OELM_MODEL_DIR", "binary_models")))
    server = start_health_server(client)
    LOGGER.info("Loaded %d explanation models. Health endpoint on port 7860.", len(explainer.models))
    poll_seconds = max(1.0, min(30.0, float(os.environ.get("SHAP_POLL_SECONDS", "3"))))
    delay = poll_seconds
    try:
        while True:
            try:
                job = client.call("claim")["job"]
                if job:
                    process_job(client, explainer, job)
                else:
                    time.sleep(poll_seconds)
                delay = poll_seconds
            except HTTPError as error:
                if error.code == 409:
                    LOGGER.warning("Queue lease expired or was already settled.")
                    continue
                LOGGER.warning("Queue returned HTTP %s. Retrying in %.0fs.", error.code, delay)
                time.sleep(delay)
                delay = min(60, delay * 2)
            except (URLError, OSError, ValueError) as error:
                LOGGER.warning("Queue connection failed (%s). Retrying in %.0fs.", type(error).__name__, delay)
                time.sleep(delay)
                delay = min(60, delay * 2)
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    run()

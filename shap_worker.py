"""Standalone Supabase Queue consumer for OELM TreeSHAP explanations.

Run this in a separate service from FastAPI.  It connects directly to Postgres,
so the private pgmq schema and the service credential never need to be exposed
to the browser or Supabase Data API.
"""

from __future__ import annotations

import json
import logging
import os
import time
from pathlib import Path
from typing import Any

import psycopg
from psycopg.rows import dict_row

from oelm_explanations import LABEL_COLS, TreeShapExplainer


LOGGER = logging.getLogger("oelm-shap-worker")
QUEUE_NAME = "shap_explanations"


def parse_labels(value: Any) -> dict[str, Any]:
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        parsed = json.loads(value)
        if isinstance(parsed, dict):
            return parsed
    raise ValueError("Stored prediction label is not a JSON object")


def process_message(
    connection: psycopg.Connection,
    explainer: TreeShapExplainer,
    message: dict[str, Any],
) -> None:
    payload = message.get("message") or {}
    request_id = str(payload.get("request_id") or "").strip()
    if not request_id:
        raise ValueError("Queue message does not contain request_id")

    with connection.cursor(row_factory=dict_row) as cursor:
        cursor.execute(
            """
            select request_id, session_id, participant_id, cohort_id, predicted_at,
                   raw_data, label, model_version
              from public.emotion_predictions
             where request_id = %s
            """,
            (request_id,),
        )
        prediction = cursor.fetchone()
        if not prediction:
            raise ValueError(f"Prediction {request_id} was not found")
        if prediction["model_version"] != explainer.model_version:
            raise ValueError(
                f"Unsupported model version {prediction['model_version']!r} for {request_id}"
            )
        raw_data = prediction.get("raw_data")
        if not isinstance(raw_data, dict):
            raise ValueError(f"Prediction {request_id} does not contain raw feature data")

        cursor.execute(
            """
            update public.prediction_explanations
               set status = 'processing', attempt_count = %s, last_error = null,
                   updated_at = now()
             where request_id = %s
            """,
            (int(message.get("read_ct") or 1), request_id),
        )

    explanations = explainer.explain(raw_data, parse_labels(prediction["label"]))

    with connection.cursor() as cursor:
        for explanation in explanations:
            cursor.execute(
                """
                insert into public.prediction_explanations (
                    request_id, emotion, session_id, participant_id, cohort_id,
                    predicted_at, model_version, feature_schema, explainer_version,
                    status, predicted_label, base_value, output_margin,
                    feature_contributions, top_features, attempt_count,
                    completed_at, updated_at
                ) values (
                    %s, %s, %s, %s, %s, %s, %s, %s, %s,
                    'ready', %s, %s, %s, %s::jsonb, %s::jsonb, %s, now(), now()
                )
                on conflict (request_id, emotion) do update set
                    status = 'ready', predicted_label = excluded.predicted_label,
                    base_value = excluded.base_value,
                    output_margin = excluded.output_margin,
                    feature_contributions = excluded.feature_contributions,
                    top_features = excluded.top_features,
                    explainer_version = excluded.explainer_version,
                    attempt_count = excluded.attempt_count,
                    last_error = null, completed_at = now(), updated_at = now()
                """,
                (
                    request_id,
                    explanation["emotion"],
                    prediction["session_id"],
                    prediction["participant_id"],
                    prediction["cohort_id"],
                    prediction["predicted_at"],
                    explainer.model_version,
                    explainer.feature_schema,
                    explanation["explainer_version"],
                    explanation["predicted_label"],
                    explanation["base_value"],
                    explanation["output_margin"],
                    json.dumps(explanation["feature_contributions"]),
                    json.dumps(explanation["top_features"]),
                    int(message.get("read_ct") or 1),
                ),
            )
        cursor.execute(
            "select pgmq.archive(%s, %s)",
            (QUEUE_NAME, int(message["msg_id"])),
        )
    connection.commit()


def record_failure(
    connection: psycopg.Connection,
    message: dict[str, Any],
    error: Exception,
    max_attempts: int,
) -> None:
    request_id = str((message.get("message") or {}).get("request_id") or "")
    attempts = int(message.get("read_ct") or 1)
    terminal = attempts >= max_attempts or isinstance(error, ValueError)
    with connection.cursor() as cursor:
        cursor.execute(
            """
            update public.prediction_explanations
               set status = %s, attempt_count = %s, last_error = %s,
                   updated_at = now()
             where request_id = %s
            """,
            (
                "failed" if terminal else "pending",
                attempts,
                str(error)[:1000],
                request_id,
            ),
        )
        if terminal:
            cursor.execute(
                "select pgmq.archive(%s, %s)",
                (QUEUE_NAME, int(message["msg_id"])),
            )
    connection.commit()


def run() -> None:
    database_url = os.environ.get("SUPABASE_DB_URL", "").strip()
    if not database_url:
        raise RuntimeError("SUPABASE_DB_URL is required")

    logging.basicConfig(
        level=os.environ.get("LOG_LEVEL", "INFO").upper(),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    model_dir = Path(os.environ.get("OELM_MODEL_DIR", "binary_models"))
    visibility_timeout = int(os.environ.get("SHAP_VISIBILITY_TIMEOUT_SECONDS", "120"))
    batch_size = max(1, min(20, int(os.environ.get("SHAP_BATCH_SIZE", "5"))))
    max_attempts = max(1, int(os.environ.get("SHAP_MAX_ATTEMPTS", "5")))
    poll_seconds = max(0.25, float(os.environ.get("SHAP_POLL_SECONDS", "2")))
    explainer = TreeShapExplainer(model_dir)
    LOGGER.info("Loaded %s explanation models", len(explainer.models))

    with psycopg.connect(database_url, connect_timeout=10) as connection:
        while True:
            with connection.cursor(row_factory=dict_row) as cursor:
                cursor.execute(
                    "select * from pgmq.read(%s, %s, %s)",
                    (QUEUE_NAME, visibility_timeout, batch_size),
                )
                messages = cursor.fetchall()
            connection.commit()
            if not messages:
                time.sleep(poll_seconds)
                continue

            for message in messages:
                try:
                    process_message(connection, explainer, message)
                    LOGGER.info("Explained prediction %s", message["message"]["request_id"])
                except Exception as error:  # keep the worker alive for later jobs
                    connection.rollback()
                    LOGGER.exception("Explanation job %s failed", message.get("msg_id"))
                    record_failure(connection, message, error, max_attempts)


if __name__ == "__main__":
    run()

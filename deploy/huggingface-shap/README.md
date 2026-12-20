---
title: OELM Feature Importance Worker
sdk: docker
app_port: 7860
---

# OELM feature importance worker

This Space reads pending explanation jobs over HTTPS, runs TreeSHAP on the four
bundled XGBoost models, and saves the results to the OELM Supabase database. Its
only public interface is a health check at `/` and `/healthz`.

In **Settings → Variables and secrets**, add:

| Name | Kind | Value |
| --- | --- | --- |
| `OELM_SHAP_QUEUE_URL` | Variable | `https://idrukwbcxfimbuzcdvkk.supabase.co/functions/v1/oelm-shap-queue` |
| `OELM_SHAP_WORKER_TOKEN` | Secret | The same random token configured in the Supabase Edge Function secrets |

Health returns HTTP 200 after the worker loads the models and successfully polls
Supabase. Start a participant session and generate a prediction to verify that
the worker logs `Saved four explanations for queue job`. Use a runtime with
continuous uptime if jobs must be processed while the Space has no visitors.

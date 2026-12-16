---
title: OELM Binary XGBoost API
emoji: 🧠
colorFrom: blue
colorTo: yellow
sdk: docker
app_port: 7860
pinned: false
---

# Open Emotional Learner Model — binary XGBoost

This branch is the two-level OELM variant. It combines the four original DAiSEE
intensity levels into a binary target for each affective state:

| Binary class | Original DAiSEE levels |
|---|---|
| `0 — Low` | Very Low + Low |
| `1 — High` | High + Very High |

The browser processes camera frames locally with MediaPipe, aggregates 52 face
blendshapes into 260 static statistics every 10 seconds, and sends only those statistics
to the FastAPI model service. Four directly trained binary XGBoost heads predict
Boredom, Engagement, Confusion, and Frustration.

## Selected checkpoint

The deployed models use training seed `1729`. This seed was selected because it
had the stronger mean validation macro-F1 of the two audited runs. The held-out
test split was not used for checkpoint selection.

The per-label thresholds were also selected on validation macro-F1:

| Label | High threshold |
|---|---:|
| Boredom | 0.47 |
| Engagement | 0.46 |
| Confusion | 0.49 |
| Frustration | 0.49 |

The exact thresholds, feature order, model files, and preserved metrics are in
[`binary_models/`](binary_models/).

## Run and verify the model locally

From this branch or worktree in PowerShell:

```powershell
python -m venv .venv-api
.\.venv-api\Scripts\python -m pip install --upgrade pip
.\.venv-api\Scripts\python -m pip install -r requirements.txt
.\.venv-api\Scripts\python -m uvicorn app:app --host 127.0.0.1 --port 7860
```

In a second terminal:

```powershell
Invoke-RestMethod http://127.0.0.1:7860/health
.\.venv-api\Scripts\python tools\smoke_test_binary_api.py
.\.venv-api\Scripts\python -m unittest tests.test_binary_api
```

The response for every affective target must contain only `label: 0` / `Low` or
`label: 1` / `High`, with two probabilities that sum to one.

### Test the complete browser application

Copy the safe configuration template to the ignored local file:

```powershell
Copy-Item src\config.example.js src\config.local.js
```

Set these two values in `src/config.local.js` while the local API is running:

```javascript
HF_SPACE_URL: 'http://127.0.0.1:7860',
API_BASE_URL: 'http://127.0.0.1:7860',
```

Add your local Supabase and login values to the same ignored file, then start the
frontend:

```powershell
python -m http.server 8080
```

Open `http://localhost:8080`. Predictions, timelines, split charts, manual
overrides, saved probabilities, and simulated predictions all use only Low/High.

### Select prediction feedback for a cohort

The instructor sets **Activity Type** and **Prediction Feedback** when creating
a cohort. Activity Type controls whether students can edit an interval and
whether an edit requires a written justification. Prediction Feedback can be
**Standard**, **Uncertainty**, or **Feature Importance**. A participant keeps
the assigned feedback mode when resuming a session. The instructor can see it
in both dashboard tables and in the participant CSV export. Cohorts and
sessions with no saved feedback mode show **Unrecorded**.

### Five-minute uncertainty display

The five-minute Low/High split charts summarize uncertainty from the same
10-second binary predictions. The browser first normalizes the Low and High
scores so they sum to one, then calculates binary entropy in bits. Entropy is
`0` for a fully certain prediction and `1` when Low and High are equally likely.
Each emotion uses its own cohort-size-weighted entropy quartiles:

| Emotion | Q1 upper | Q2 upper | Q3 upper | Q4 upper |
| --- | ---: | ---: | ---: | ---: |
| Boredom | 0.847309 | 0.934911 | 0.982326 | 1.000000 |
| Confusion | 0.927642 | 0.969864 | 0.992769 | 1.000000 |
| Engagement | 0.739752 | 0.852231 | 0.940701 | 1.000000 |
| Frustration | 0.708629 | 0.744157 | 0.777835 | 1.000000 |

Predictions in Q4, the highest entropy quartile for that emotion, are counted as
uncertain.

Bar colour is based on the Q4 share in that five-minute bucket. The Q4-share
quartiles were calculated from cohort blocks and combined using block-count
weights:

| Emotion | Q1/Q2 cutoff | Q2/Q3 cutoff | Q3/Q4 cutoff |
| --- | ---: | ---: | ---: |
| Boredom | 32.09% | 51.00% | 68.78% |
| Confusion | 31.71% | 47.82% | 69.68% |
| Engagement | 29.20% | 51.45% | 70.70% |
| Frustration | 26.31% | 50.11% | 75.29% |

Every bar remains fully opaque: Low uses four dark-to-bright blue shades and
High uses four dark-to-bright orange shades. A larger Q4 share selects a darker
quartile shade of the same level colour, and a light outline keeps the darkest
bars visible against the chart background. Each emotion chart includes its High
and Low gradient legend directly below the plot. The four bands run from
`Highly uncertain predictions` through Q3 and Q2 to
`Highly certain predictions`.
Hovering over a bar reports the Q4 uncertain count and actual prediction count.
Partial intervals therefore use their real number of valid predictions rather
than assuming every bucket contains 30.

### Run asynchronous feature explanations

Feature explanations are intentionally not calculated by the prediction API.
After `emotion_predictions` is saved, a private Supabase queue wakes a separate
worker. The worker calculates native XGBoost TreeSHAP contributions independently
for Boredom, Engagement, Confusion, and Frustration.

Run `docs/supabase-feedback-modes.sql`, `docs/supabase-feature-explanations.sql`, and
`docs/supabase-participant-dashboard.sql` in the Supabase SQL Editor before
redeploying `supabase/functions/oelm-admin`. Then start the worker in a separate
terminal or deployment service:

```powershell
python -m venv .venv-worker
.\.venv-worker\Scripts\python -m pip install -r requirements-worker.txt
$env:SUPABASE_DB_URL = 'postgresql://...your pooled Supabase connection...'
.\.venv-worker\Scripts\python shap_worker.py
```

Use a server-side pooled Postgres connection string. Never put
`SUPABASE_DB_URL` in `src/config.local.js` or any browser-delivered file. For a
container deployment, build `Dockerfile.worker` as a second service; do not run
it in the prediction API container.

For Hugging Face Spaces, package the HTTPS worker with
`./scripts/package-huggingface-shap.ps1`. Deploy the
`supabase/functions/oelm-shap-queue` Edge Function with `SUPABASE_DB_URL`
and `OELM_SHAP_WORKER_TOKEN` in Supabase Edge Function secrets. Upload the
generated ZIP's contents to the root of a separate Docker Space. Set the
same worker token as a Space secret and set `OELM_SHAP_QUEUE_URL` as a Space
variable. The Space README lists its settings.

The five-minute graph polls through the participant-authenticated Edge Function.
It ranks each facial movement by mean absolute contribution across the prediction
rows in that interval, while preserving signed contributions in storage.

## API contract

Endpoints:

- `GET /` — service links
- `GET /health` — model readiness and feature count
- `GET /model-info` — mapping, seed, and validation thresholds
- `POST /predict-binary` — production binary inference from `agg_features`
- `POST /predict` — compatibility alias for the same inference handler
- `GET /docs` — interactive OpenAPI documentation

Example response fragment:

```json
{
  "model_version": "xgb260-static-seed1729-v1",
  "feature_schema": "52-blendshapes-x-mean-std-min-max-median",
  "Boredom": {
    "label": 0,
    "level": "Low",
    "probabilities": {"0": 0.72, "1": 0.28},
    "threshold": 0.53
  }
}
```

## Hugging Face deployment

This repository is ready for a Hugging Face **Docker Space**. The README metadata
sets `sdk: docker` and `app_port: 7860`; the Dockerfile packages only the API and
the binary deployment resources.

See [`docs/hugging-face-binary-deployment.md`](docs/hugging-face-binary-deployment.md)
for the complete deployment and verification workflow.

## Project layout

```text
app.py                         Binary FastAPI inference service
oelm_explanations.py           Native TreeSHAP and blendshape grouping
shap_worker.py                 Separate durable-queue explanation worker
binary_models/                 Four UBJ models, thresholds, feature order, metrics
Dockerfile                     Hugging Face Docker Space image
Dockerfile.worker              Separate explanation-worker image
requirements.txt               Lightweight API-only Python dependencies
requirements-worker.txt        Worker-only Python dependencies
index.html                     Browser entry point
src/app.js                     React interface and MediaPipe processing
src/config.example.js          Safe configuration template
docs/                          Supabase, deployment, and testing instructions
ml/train_xgboost_binary.py     Reproducible direct-binary training pipeline
tests/test_binary_api.py       Local model/API contract tests
tools/smoke_test_binary_api.py Running-server smoke test
```

## Supabase configuration

The frontend uses the following tables:

- `sessions`
- `emotion_predictions`
- `manual_overrides`
- `pause_reflection_aoi`
- `login_credentials`
- `logs`
- `prediction_explanations` (server/Edge Function access only)

Apply the SQL files in `docs/` as described by their headers. Keep all Supabase,
Hugging Face, ID, and password values in the ignored `src/config.local.js` or in
the hosting platform's secret/variable settings. Never commit them.

Any value delivered to browser JavaScript is visible to the browser. Supabase
Row Level Security must enforce data access, and production instructor login
should use server-side authentication rather than a client-side password check.

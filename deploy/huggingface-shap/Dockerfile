FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    OELM_MODEL_DIR=/home/appuser/app/binary_models \
    OMP_NUM_THREADS=2

RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 1000 appuser
WORKDIR /home/appuser/app

COPY requirements-worker.txt ./
RUN pip install --no-cache-dir -r requirements-worker.txt
COPY --chown=appuser:appuser shap_space.py oelm_explanations.py ./
COPY --chown=appuser:appuser binary_models ./binary_models

USER appuser
EXPOSE 7860
CMD ["python", "shap_space.py"]

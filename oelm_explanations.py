"""TreeSHAP helpers shared by the standalone explanation worker and tests.

This module deliberately has no FastAPI or Supabase imports.  Explanation work
is kept out of the synchronous prediction service and can run in another
process/container with the same immutable model artifacts.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import numpy as np
import xgboost as xgb


LABEL_COLS = ["Boredom", "Engagement", "Confusion", "Frustration"]
AGGREGATE_SUFFIXES = ("_mean", "_std", "_min", "_max", "_median")
EXPLAINER_VERSION = "xgboost-tree-shap-v1"


def load_json(path: Path) -> dict[str, Any] | list[Any]:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def blendshape_name(feature_name: str) -> str:
    """Map one aggregate feature back to its MediaPipe blendshape."""
    for suffix in AGGREGATE_SUFFIXES:
        if feature_name.endswith(suffix):
            return feature_name[: -len(suffix)]
    raise ValueError(f"Unsupported aggregate feature name: {feature_name}")


def group_feature_contributions(
    feature_names: list[str], contributions: np.ndarray
) -> list[dict[str, Any]]:
    """Group 260 statistic contributions into the 52 facial movements."""
    values = np.asarray(contributions, dtype=np.float64).reshape(-1)
    if len(feature_names) != values.size:
        raise ValueError(
            f"Expected {len(feature_names)} contributions, received {values.size}"
        )

    grouped: dict[str, dict[str, Any]] = {}
    for feature_name, contribution in zip(feature_names, values, strict=True):
        name = blendshape_name(feature_name)
        item = grouped.setdefault(
            name,
            {
                "blendshape": name,
                "signed_contribution": 0.0,
                "absolute_contribution": 0.0,
                "statistics": {},
            },
        )
        value = float(contribution)
        statistic = next(
            suffix[1:] for suffix in AGGREGATE_SUFFIXES if feature_name.endswith(suffix)
        )
        item["signed_contribution"] += value
        item["absolute_contribution"] += abs(value)
        item["statistics"][statistic] = value

    ranked = sorted(
        grouped.values(),
        key=lambda item: (-item["absolute_contribution"], item["blendshape"]),
    )
    for rank, item in enumerate(ranked, start=1):
        item["rank"] = rank
        item["direction"] = (
            "toward_high"
            if item["signed_contribution"] > 0
            else "toward_low"
            if item["signed_contribution"] < 0
            else "neutral"
        )
    return ranked


class TreeShapExplainer:
    """Load the four production boosters and explain one stored prediction."""

    def __init__(self, model_dir: Path) -> None:
        self.model_dir = model_dir
        self.feature_order = list(load_json(model_dir / "feature_order.json"))
        self.config = dict(load_json(model_dir / "model_config.json"))
        self.model_version = str(self.config["model_version"])
        self.feature_schema = str(self.config["feature_schema"])
        self.best_iterations = {
            label: int(self.config["best_iterations"][label]) for label in LABEL_COLS
        }
        self.models: dict[str, xgb.Booster] = {}
        for label in LABEL_COLS:
            booster = xgb.Booster()
            path = model_dir / f"model_binary_{label}.ubj"
            booster.load_model(bytearray(path.read_bytes()))
            if booster.num_features() != len(self.feature_order):
                raise RuntimeError(f"{label} model feature count does not match schema")
            self.models[label] = booster

    def ordered_row(self, raw_data: dict[str, Any]) -> np.ndarray:
        missing = [name for name in self.feature_order if name not in raw_data]
        if missing:
            raise ValueError(f"Prediction is missing features: {missing[:5]}")
        values = [float(raw_data[name]) for name in self.feature_order]
        if not all(math.isfinite(value) for value in values):
            raise ValueError("Prediction contains non-finite feature values")
        return np.asarray([values], dtype=np.float32)

    def explain(self, raw_data: dict[str, Any], labels: dict[str, Any]) -> list[dict[str, Any]]:
        matrix = xgb.DMatrix(self.ordered_row(raw_data), feature_names=self.feature_order)
        explanations: list[dict[str, Any]] = []

        for emotion in LABEL_COLS:
            iteration_range = (0, self.best_iterations[emotion] + 1)
            shap_row = np.asarray(
                self.models[emotion].predict(
                    matrix,
                    pred_contribs=True,
                    iteration_range=iteration_range,
                    strict_shape=False,
                ),
                dtype=np.float64,
            ).reshape(1, -1)[0]
            if shap_row.size != len(self.feature_order) + 1:
                raise RuntimeError(
                    f"Unexpected SHAP shape for {emotion}: {shap_row.shape}"
                )

            margin = float(
                np.asarray(
                    self.models[emotion].predict(
                        matrix,
                        output_margin=True,
                        iteration_range=iteration_range,
                    ),
                    dtype=np.float64,
                ).reshape(-1)[0]
            )
            reconstructed_margin = float(shap_row.sum())
            if not math.isclose(reconstructed_margin, margin, rel_tol=1e-5, abs_tol=1e-5):
                raise RuntimeError(
                    f"TreeSHAP additivity check failed for {emotion}: "
                    f"{reconstructed_margin} != {margin}"
                )

            grouped = group_feature_contributions(self.feature_order, shap_row[:-1])
            predicted_label = int(labels.get(emotion, margin >= 0))
            explanations.append(
                {
                    "emotion": emotion,
                    "predicted_label": predicted_label,
                    "base_value": float(shap_row[-1]),
                    "output_margin": margin,
                    "feature_contributions": grouped,
                    "top_features": grouped[:5],
                    "explainer_version": EXPLAINER_VERSION,
                }
            )
        return explanations

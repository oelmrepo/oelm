import json
import math
import unittest
from pathlib import Path

import numpy as np

from oelm_explanations import LABEL_COLS, TreeShapExplainer, group_feature_contributions


ROOT = Path(__file__).resolve().parents[1]


class FeatureExplanationTests(unittest.TestCase):
    def test_groups_statistics_into_ranked_blendshapes(self):
        grouped = group_feature_contributions(
            ["jawOpen_mean", "jawOpen_std", "browInnerUp_mean", "browInnerUp_std"],
            np.asarray([0.2, -0.1, -0.5, -0.2]),
        )
        self.assertEqual([item["blendshape"] for item in grouped], ["browInnerUp", "jawOpen"])
        self.assertAlmostEqual(grouped[0]["absolute_contribution"], 0.7)
        self.assertAlmostEqual(grouped[0]["signed_contribution"], -0.7)
        self.assertEqual(grouped[0]["direction"], "toward_low")

    def test_real_models_produce_four_additive_explanations(self):
        explainer = TreeShapExplainer(ROOT / "binary_models")
        raw_data = {name: 0.0 for name in explainer.feature_order}
        explanations = explainer.explain(raw_data, {label: 0 for label in LABEL_COLS})

        self.assertEqual([item["emotion"] for item in explanations], LABEL_COLS)
        for item in explanations:
            self.assertEqual(len(item["feature_contributions"]), 52)
            self.assertEqual(len(item["top_features"]), 5)
            reconstructed = item["base_value"] + sum(
                feature["signed_contribution"]
                for feature in item["feature_contributions"]
            )
            self.assertTrue(math.isclose(reconstructed, item["output_margin"], abs_tol=1e-5))

    def test_feature_explanation_migration_keeps_queue_private(self):
        sql = (ROOT / "docs" / "supabase-feature-explanations.sql").read_text(encoding="utf-8")
        lowered = sql.lower()
        self.assertIn("pgmq.create('shap_explanations')", lowered)
        self.assertIn("after insert on public.emotion_predictions", lowered)
        self.assertIn("when (new.feedback_mode = 'feature_importance' or new.feedback_mode is null)", lowered)
        self.assertIn("revoke all on table public.prediction_explanations from anon, authenticated", lowered)
        self.assertIn("grant select on table public.prediction_explanations to service_role", lowered)


if __name__ == "__main__":
    unittest.main()

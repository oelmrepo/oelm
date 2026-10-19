import assert from 'node:assert/strict';
import test from 'node:test';

import {
  UNCERTAIN_CERTAINTY_CUTOFF,
  UNCERTAINTY_COLOR_STEPS,
  addDecisionUncertainty,
  decisionCertainty,
  uncertaintyBarColor,
} from '../src/uncertainty.mjs';

test('uncertainty cutoff flags only the closest 20% of normalized boundary distance', () => {
  assert.equal(UNCERTAIN_CERTAINTY_CUTOFF, 0.2);
});

test('decision certainty is zero at the learned boundary and one at either extreme', () => {
  const threshold = 0.47;
  assert.equal(decisionCertainty(threshold, threshold), 0);
  assert.equal(decisionCertainty(0, threshold), 1);
  assert.equal(decisionCertainty(1, threshold), 1);
});

test('prediction enrichment marks near-boundary output as uncertain', () => {
  const prediction = {
    Engagement: {
      label: 1,
      level: 'High',
      probabilities: { 0: 0.53, 1: 0.47 },
      threshold: 0.46,
    },
  };
  const result = addDecisionUncertainty(prediction, ['Engagement']).Engagement;
  assert.ok(result.certainty < UNCERTAIN_CERTAINTY_CUTOFF);
  assert.equal(result.uncertain, true);
  assert.ok(Math.abs(result.certainty + result.uncertainty - 1) < 1e-12);
});

test('bar colour uses five distinct opaque shades from the same colour family', () => {
  const darkBlue = '#0C4A6E';
  const brightBlue = '#38BDF8';
  assert.equal(uncertaintyBarColor(darkBlue, brightBlue, 0), brightBlue);
  assert.equal(uncertaintyBarColor(darkBlue, brightBlue, 1), darkBlue);
  const shades = Array.from({ length: UNCERTAINTY_COLOR_STEPS }, (_, index) => (
    uncertaintyBarColor(
      darkBlue,
      brightBlue,
      index / UNCERTAINTY_COLOR_STEPS,
    )
  ));
  assert.equal(new Set(shades).size, UNCERTAINTY_COLOR_STEPS);
  assert.deepEqual(shades, ['#38BDF8', '#2DA0D6', '#2284B3', '#176791', '#0C4A6E']);
  assert.equal(uncertaintyBarColor(darkBlue, brightBlue, 5 / 30), '#38BDF8');
  assert.equal(uncertaintyBarColor(darkBlue, brightBlue, 20 / 30), '#176791');
});

test('uncertainty enrichment preserves model metadata for prediction delivery', () => {
  const prediction = {
    model_version: 'xgb260-static-seed1729-v1',
    feature_schema: '52-blendshapes-x-mean-std-min-max-median',
    Engagement: { label: 1, probabilities: { 0: 0.4, 1: 0.6 }, threshold: 0.5 },
  };
  const result = addDecisionUncertainty(prediction, ['Engagement']);
  assert.equal(result.model_version, prediction.model_version);
  assert.equal(result.feature_schema, prediction.feature_schema);
  assert.equal(prediction.Engagement.certainty, undefined);
});
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  EMOTION_UNCERTAINTY_THRESHOLDS,
  EMOTION_WINDOW_QUARTILE_THRESHOLDS,
  HIGHEST_UNCERTAINTY_QUARTILE,
  UNCERTAINTY_COLOR_STEPS,
  addEntropyUncertainty,
  binaryEntropy,
  isUncertainPrediction,
  uncertaintyBarColor,
  uncertaintyQuartile,
} from '../src/uncertainty.mjs';

test('emotion-specific uncertainty thresholds match the calibrated quartiles', () => {
  assert.deepEqual(EMOTION_UNCERTAINTY_THRESHOLDS, {
    Boredom: [0.847309, 0.934911, 0.982326, 1],
    Confusion: [0.927642, 0.969864, 0.992769, 1],
    Engagement: [0.739752, 0.852231, 0.940701, 1],
    Frustration: [0.708629, 0.744157, 0.777835, 1],
  });
});

test('five-minute Q4-share thresholds match the weighted cohort block quartiles', () => {
  assert.deepEqual(EMOTION_WINDOW_QUARTILE_THRESHOLDS, {
    Boredom: [0.32087211, 0.51003586, 0.68780323],
    Confusion: [0.31706888, 0.4781592, 0.69678368],
    Engagement: [0.29203017, 0.51445161, 0.70704326],
    Frustration: [0.26308387, 0.50106679, 0.75288937],
  });
});

test('binary entropy normalizes raw scores and handles certain predictions', () => {
  assert.equal(binaryEntropy(2, 2), 1);
  assert.equal(binaryEntropy(0, 7), 0);
  assert.ok(Math.abs(binaryEntropy(1, 3) - 0.8112781244591328) < 1e-12);
});

test('quartiles use inclusive upper thresholds for each emotion', () => {
  for (const [emotion, thresholds] of Object.entries(EMOTION_UNCERTAINTY_THRESHOLDS)) {
    assert.equal(uncertaintyQuartile(emotion, thresholds[0]), 1);
    assert.equal(uncertaintyQuartile(emotion, thresholds[0] + 1e-7), 2);
    assert.equal(uncertaintyQuartile(emotion, thresholds[1] + 1e-7), 3);
    assert.equal(uncertaintyQuartile(emotion, thresholds[2] + 1e-7), 4);
  }
});

test('prediction enrichment marks only the highest entropy quartile as uncertain', () => {
  const prediction = {
    Engagement: {
      label: 1,
      level: 'High',
      probabilities: { 0: 0.4, 1: 0.6 },
      threshold: 0.46,
    },
  };
  const result = addEntropyUncertainty(prediction, ['Engagement']).Engagement;
  assert.equal(result.uncertaintyQuartile, HIGHEST_UNCERTAINTY_QUARTILE);
  assert.equal(result.uncertain, true);
  assert.ok(Math.abs(result.certainty + result.uncertainty - 1) < 1e-12);
});

test('probabilities restored from storage produce the same uncertainty as live probabilities', () => {
  assert.equal(isUncertainPrediction('Engagement', { 0: 0.4, 1: 0.6 }), true);
  assert.equal(isUncertainPrediction('Engagement', { 0: 0, 1: 1 }), false);
  assert.equal(isUncertainPrediction('Engagement', { 0: 0, 1: 0 }), null);
  assert.equal(isUncertainPrediction('Engagement', { 0: null, 1: 1 }), null);
  assert.equal(isUncertainPrediction('Engagement', undefined), null);
});

test('bar colour uses four emotion-specific quartile shades from the same colour family', () => {
  const darkBlue = '#0C4A6E';
  const brightBlue = '#38BDF8';
  assert.equal(uncertaintyBarColor(darkBlue, brightBlue, 'Boredom', 0), brightBlue);
  assert.equal(uncertaintyBarColor(darkBlue, brightBlue, 'Boredom', 1), darkBlue);
  const shades = [0, 0.4, 0.6, 0.9].map(rate => (
    uncertaintyBarColor(darkBlue, brightBlue, 'Boredom', rate)
  ));
  assert.equal(new Set(shades).size, UNCERTAINTY_COLOR_STEPS);
  assert.deepEqual(shades, ['#38BDF8', '#2997CA', '#1B709C', '#0C4A6E']);
  assert.equal(uncertaintyBarColor(darkBlue, brightBlue, 'Engagement', 0.29), '#38BDF8');
  assert.equal(uncertaintyBarColor(darkBlue, brightBlue, 'Engagement', 0.3), '#2997CA');
});

test('uncertainty enrichment preserves model metadata for prediction delivery', () => {
  const prediction = {
    model_version: 'xgb260-static-seed1729-v1',
    feature_schema: '52-blendshapes-x-mean-std-min-max-median',
    Engagement: { label: 1, probabilities: { 0: 0.4, 1: 0.6 }, threshold: 0.5 },
  };
  const result = addEntropyUncertainty(prediction, ['Engagement']);
  assert.equal(result.model_version, prediction.model_version);
  assert.equal(result.feature_schema, prediction.feature_schema);
  assert.equal(prediction.Engagement.certainty, undefined);
});

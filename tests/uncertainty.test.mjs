import assert from 'node:assert/strict';
import test from 'node:test';

import {
  UNCERTAIN_CERTAINTY_CUTOFF,
  addDecisionUncertainty,
  decisionCertainty,
  uncertaintyBarColor,
} from '../src/uncertainty.mjs';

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

test('bar colour moves along an opaque same-hue gradient', () => {
  const darkBlue = '#0C4A6E';
  const brightBlue = '#38BDF8';
  assert.equal(uncertaintyBarColor(darkBlue, brightBlue, 0), brightBlue);
  assert.equal(uncertaintyBarColor(darkBlue, brightBlue, 1), darkBlue);
  assert.equal(uncertaintyBarColor(darkBlue, brightBlue, 0.5), '#2284B3');
  assert.notEqual(
    uncertaintyBarColor(darkBlue, brightBlue, 5 / 30),
    uncertaintyBarColor(darkBlue, brightBlue, 20 / 30),
  );
});

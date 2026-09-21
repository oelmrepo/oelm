import assert from 'node:assert/strict';
import test from 'node:test';

import {
  UNCERTAIN_CERTAINTY_CUTOFF,
  addDecisionUncertainty,
  decisionCertainty,
  uncertaintyBarOpacity,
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

test('bar opacity becomes dimmer as the uncertain share increases', () => {
  assert.equal(uncertaintyBarOpacity(0), 1);
  assert.equal(uncertaintyBarOpacity(1), 0.4);
  assert.ok(uncertaintyBarOpacity(5 / 30) < 1);
  assert.ok(uncertaintyBarOpacity(5 / 30) > uncertaintyBarOpacity(20 / 30));
});

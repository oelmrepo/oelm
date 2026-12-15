import assert from 'node:assert/strict';
import test from 'node:test';

import {
  FEEDBACK_MODE_LABELS, feedbackModeLabel, normalizeFeedbackMode, showsFeatureImportance, showsUncertainty,
} from '../src/feedbackModes.mjs';

test('the four selectable modes enable each feedback feature independently', () => {
  const modes = {
    standard: [false, false],
    uncertainty: [true, false],
    feature_importance: [false, true],
    both: [true, true],
  };
  assert.deepEqual(Object.keys(FEEDBACK_MODE_LABELS), Object.keys(modes));
  for (const [mode, expected] of Object.entries(modes)) {
    assert.equal(normalizeFeedbackMode(mode), mode);
    assert.deepEqual([showsUncertainty(mode), showsFeatureImportance(mode)], expected);
    assert.equal(feedbackModeLabel(mode), FEEDBACK_MODE_LABELS[mode]);
  }
});

test('legacy sessions use standard feedback and retain unrecorded assignment in reports', () => {
  for (const value of [undefined, null, '', 'constructor']) {
    assert.equal(normalizeFeedbackMode(value), 'standard');
    assert.equal(feedbackModeLabel(value), 'Unrecorded');
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createCohortWithFeedback, FEEDBACK_MODE_LABELS, feedbackModeLabel, showsFeatureImportance, showsUncertainty,
} from '../src/feedbackModes.mjs';

test('the three selectable modes enable at most one feedback feature', () => {
  const modes = {
    standard: [false, false],
    uncertainty: [true, false],
    feature_importance: [false, true],
  };
  assert.deepEqual(Object.keys(FEEDBACK_MODE_LABELS), Object.keys(modes));
  for (const [mode, expected] of Object.entries(modes)) {
    assert.deepEqual([showsUncertainty(mode), showsFeatureImportance(mode)], expected);
    assert.equal(feedbackModeLabel(mode), FEEDBACK_MODE_LABELS[mode]);
  }
});

test('an unrecorded or unsupported assignment is distinct from Standard in reports', () => {
  assert.equal(feedbackModeLabel('standard'), 'Standard');
  for (const value of [undefined, null, '', 'both', 'constructor']) {
    assert.equal(feedbackModeLabel(value), 'Unrecorded');
    assert.equal(showsUncertainty(value), false);
    assert.equal(showsFeatureImportance(value), false);
  }
});

test('creating a cohort uses an action that requires a persisted feedback mode', async () => {
  for (const feedback_mode of Object.keys(FEEDBACK_MODE_LABELS)) {
    const cohort = { id: 'fixture', feedback_mode };
    const saved = { cohort_id: cohort.id, feedback_mode };
    const response = await createCohortWithFeedback(cohort, async (action, payload) => {
      assert.equal(action, 'create_cohort_with_feedback');
      assert.deepEqual(payload, { cohort });
      return { cohort: saved };
    });
    assert.deepEqual(response, saved);
  }
});

test('creating a cohort surfaces an old backend or a missing or changed assignment', async () => {
  const cohort = { id: 'fixture', feedback_mode: 'feature_importance' };
  await assert.rejects(createCohortWithFeedback(cohort, async () => {
    throw new Error('Unknown administrator action.');
  }), /deployed OELM function needs the Prediction Feedback update/i);
  for (const feedback_mode of [undefined, null, 'standard']) {
    await assert.rejects(createCohortWithFeedback(cohort, async () => ({
      cohort: { cohort_id: cohort.id, feedback_mode },
    })), /did not confirm the selected Prediction Feedback/i);
  }
});

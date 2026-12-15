export const FEEDBACK_MODE_LABELS = Object.freeze({
  standard: 'Standard',
  uncertainty: 'Uncertainty',
  feature_importance: 'Feature Importance',
});

export function feedbackModeLabel(value) {
  return Object.hasOwn(FEEDBACK_MODE_LABELS, value) ? FEEDBACK_MODE_LABELS[value] : 'Unrecorded';
}

export function showsUncertainty(mode) {
  return mode === 'uncertainty';
}

export function showsFeatureImportance(mode) {
  return mode === 'feature_importance';
}

export async function createCohortWithFeedback(cohort, request) {
  let result;
  try {
    result = await request('create_cohort_with_feedback', { cohort });
  } catch (error) {
    if (error.message === 'Unknown administrator action.') {
      throw new Error('The deployed OELM function needs the Prediction Feedback update before it can create this cohort.');
    }
    throw error;
  }
  const saved = result?.cohort;
  if (saved?.cohort_id !== cohort.id || saved?.feedback_mode !== cohort.feedback_mode) {
    throw new Error('Supabase did not confirm the selected Prediction Feedback. Refresh the cohort list before retrying.');
  }
  return saved;
}

export const FEEDBACK_MODE_LABELS = Object.freeze({
  standard: 'Standard',
  uncertainty: 'Uncertainty',
  feature_importance: 'Feature Importance',
  both: 'Uncertainty + Feature Importance',
});

export function normalizeFeedbackMode(value) {
  return Object.hasOwn(FEEDBACK_MODE_LABELS, value) ? value : 'standard';
}

export function feedbackModeLabel(value) {
  return Object.hasOwn(FEEDBACK_MODE_LABELS, value) ? FEEDBACK_MODE_LABELS[value] : 'Unrecorded';
}

export function showsUncertainty(mode) {
  return mode === 'uncertainty' || mode === 'both';
}

export function showsFeatureImportance(mode) {
  return mode === 'feature_importance' || mode === 'both';
}

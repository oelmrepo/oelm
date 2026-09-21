export const UNCERTAIN_CERTAINTY_CUTOFF = 0.4;
export const UNCERTAINTY_MIN_BAR_OPACITY = 0.4;

export function decisionCertainty(highProbability, threshold) {
  if (!Number.isFinite(highProbability) || highProbability < 0 || highProbability > 1) {
    throw new RangeError('High probability must be between 0 and 1.');
  }
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold >= 1) {
    throw new RangeError('Decision threshold must be between 0 and 1.');
  }

  const certainty = highProbability < threshold
    ? (threshold - highProbability) / threshold
    : (highProbability - threshold) / (1 - threshold);
  return Math.max(0, Math.min(1, certainty));
}

export function addDecisionUncertainty(prediction, labels) {
  const enriched = {};
  for (const label of labels) {
    const result = prediction[label];
    const certainty = decisionCertainty(
      Number(result.probabilities[1]),
      Number(result.threshold),
    );
    enriched[label] = {
      ...result,
      certainty,
      uncertainty: 1 - certainty,
      uncertain: certainty < UNCERTAIN_CERTAINTY_CUTOFF,
    };
  }
  return enriched;
}

export function uncertaintyBarOpacity(uncertainRate) {
  if (uncertainRate === null || uncertainRate === undefined) return 1;
  const boundedRate = Math.max(0, Math.min(1, uncertainRate));
  return UNCERTAINTY_MIN_BAR_OPACITY
    + (1 - boundedRate) * (1 - UNCERTAINTY_MIN_BAR_OPACITY);
}

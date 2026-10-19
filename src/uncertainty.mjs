export const UNCERTAIN_CERTAINTY_CUTOFF = 0.2;
export const UNCERTAINTY_COLOR_STEPS = 5;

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
  const enriched = { ...prediction };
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

function parseHexColor(hexColor) {
  if (!/^#[0-9a-f]{6}$/i.test(hexColor)) {
    throw new TypeError('Bar colours must use six-digit hex notation.');
  }
  return [1, 3, 5].map(offset => Number.parseInt(hexColor.slice(offset, offset + 2), 16));
}

export function uncertaintyBarColor(uncertainColor, certainColor, uncertainRate) {
  if (uncertainRate === null || uncertainRate === undefined) return certainColor;
  const boundedRate = Math.max(0, Math.min(1, uncertainRate));
  const band = Math.min(
    UNCERTAINTY_COLOR_STEPS - 1,
    Math.floor(boundedRate * UNCERTAINTY_COLOR_STEPS),
  );
  const visualRate = band / (UNCERTAINTY_COLOR_STEPS - 1);
  const dark = parseHexColor(uncertainColor);
  const bright = parseHexColor(certainColor);
  const certaintyShare = 1 - visualRate;
  const channels = dark.map((channel, index) => (
    Math.round(channel + (bright[index] - channel) * certaintyShare)
  ));
  return `#${channels.map(channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

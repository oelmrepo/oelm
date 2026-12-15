export const EMOTION_UNCERTAINTY_THRESHOLDS = Object.freeze({
  Boredom: Object.freeze([0.847309, 0.934911, 0.982326, 1]),
  Confusion: Object.freeze([0.927642, 0.969864, 0.992769, 1]),
  Engagement: Object.freeze([0.739752, 0.852231, 0.940701, 1]),
  Frustration: Object.freeze([0.708629, 0.744157, 0.777835, 1]),
});

export const EMOTION_WINDOW_QUARTILE_THRESHOLDS = Object.freeze({
  Boredom: Object.freeze([0.32087211, 0.51003586, 0.68780323]),
  Confusion: Object.freeze([0.31706888, 0.4781592, 0.69678368]),
  Engagement: Object.freeze([0.29203017, 0.51445161, 0.70704326]),
  Frustration: Object.freeze([0.26308387, 0.50106679, 0.75288937]),
});

export const UNCERTAINTY_COLOR_STEPS = 4;
export const HIGHEST_UNCERTAINTY_QUARTILE = 4;

export function binaryEntropy(rawP0, rawP1) {
  if (![rawP0, rawP1].every(value => Number.isFinite(value) && value >= 0)) {
    throw new RangeError('Binary probabilities must be finite and non-negative.');
  }
  const sum = rawP0 + rawP1;
  if (sum <= 0) throw new RangeError('Binary probabilities must have a positive sum.');

  const probabilities = [rawP0 / sum, rawP1 / sum];
  const entropy = -probabilities.reduce((total, probability) => (
    probability === 0 ? total : total + probability * Math.log2(probability)
  ), 0);
  return Math.max(0, Math.min(1, entropy));
}

export function uncertaintyQuartile(emotion, entropy) {
  if (!Number.isFinite(entropy) || entropy < 0 || entropy > 1) {
    throw new RangeError('Binary entropy must be between 0 and 1.');
  }
  const thresholds = EMOTION_UNCERTAINTY_THRESHOLDS[emotion];
  if (!thresholds) throw new RangeError(`No uncertainty thresholds configured for ${emotion}.`);
  const thresholdIndex = thresholds.findIndex(threshold => entropy <= threshold);
  return thresholdIndex === -1 ? HIGHEST_UNCERTAINTY_QUARTILE : thresholdIndex + 1;
}

export function isUncertainPrediction(emotion, probabilities) {
  const low = probabilities?.[0];
  const high = probabilities?.[1];
  if (![low, high].every(value => Number.isFinite(value) && value >= 0 && value <= 1) || low + high <= 0) {
    return null;
  }
  return uncertaintyQuartile(emotion, binaryEntropy(low, high)) === HIGHEST_UNCERTAINTY_QUARTILE;
}

export function addEntropyUncertainty(prediction, labels) {
  const enriched = { ...prediction };
  for (const label of labels) {
    const result = prediction[label];
    const entropy = binaryEntropy(
      Number(result.probabilities[0]),
      Number(result.probabilities[1]),
    );
    const quartile = uncertaintyQuartile(label, entropy);
    enriched[label] = {
      ...result,
      certainty: 1 - entropy,
      uncertainty: entropy,
      uncertaintyQuartile: quartile,
      uncertain: quartile === HIGHEST_UNCERTAINTY_QUARTILE,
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

export function uncertaintyBarColor(uncertainColor, certainColor, emotion, uncertainRate) {
  if (uncertainRate === null || uncertainRate === undefined) return certainColor;
  const boundedRate = Math.max(0, Math.min(1, uncertainRate));
  const thresholds = EMOTION_WINDOW_QUARTILE_THRESHOLDS[emotion];
  if (!thresholds) throw new RangeError(`No window uncertainty thresholds configured for ${emotion}.`);
  const thresholdIndex = thresholds.findIndex(threshold => boundedRate <= threshold);
  const band = thresholdIndex === -1 ? UNCERTAINTY_COLOR_STEPS - 1 : thresholdIndex;
  const visualRate = band / (UNCERTAINTY_COLOR_STEPS - 1);
  const dark = parseHexColor(uncertainColor);
  const bright = parseHexColor(certainColor);
  const certaintyShare = 1 - visualRate;
  const channels = dark.map((channel, index) => (
    Math.round(channel + (bright[index] - channel) * certaintyShare)
  ));
  return `#${channels.map(channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

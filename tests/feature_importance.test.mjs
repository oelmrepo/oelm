import test from 'node:test';
import assert from 'node:assert/strict';

import {
  aggregateFeatureExplanations,
  explanationDisplayState,
} from '../src/featureImportance.js';

test('aggregates each blendshape across ready predictions by mean absolute contribution', () => {
  const rows = [
    {
      status: 'ready',
      feature_contributions: [
        { blendshape: 'jawOpen', absolute_contribution: 0.4, signed_contribution: 0.3 },
        { blendshape: 'browInnerUp', absolute_contribution: 0.2, signed_contribution: -0.1 },
      ],
    },
    {
      status: 'ready',
      feature_contributions: [
        { blendshape: 'jawOpen', absolute_contribution: 0.2, signed_contribution: 0.1 },
        { blendshape: 'browInnerUp', absolute_contribution: 0.8, signed_contribution: -0.5 },
      ],
    },
  ];

  const result = aggregateFeatureExplanations(rows, 2);
  assert.deepEqual(result.map(item => item.blendshape), ['browInnerUp', 'jawOpen']);
  assert.ok(Math.abs(result[0].importance - 0.5) < 1e-12);
  assert.ok(Math.abs(result[1].importance - 0.3) < 1e-12);
});

test('does not include pending rows in the importance calculation', () => {
  const result = aggregateFeatureExplanations([
    { status: 'pending', feature_contributions: [{ blendshape: 'jawOpen', absolute_contribution: 99 }] },
    { status: 'ready', feature_contributions: [{ blendshape: 'mouthSmileLeft', absolute_contribution: 1 }] },
  ]);
  assert.deepEqual(result.map(item => item.blendshape), ['mouthSmileLeft']);
});

test('reports preparing, ready, and failed explanation states', () => {
  assert.equal(explanationDisplayState([{ status: 'pending' }], 1), 'preparing');
  assert.equal(explanationDisplayState([{ status: 'ready' }], 1), 'ready');
  assert.equal(explanationDisplayState([{ status: 'failed' }], 1), 'failed');
  assert.equal(explanationDisplayState([], 1), 'preparing');
});

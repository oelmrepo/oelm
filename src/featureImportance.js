export function aggregateFeatureExplanations(rows, limit = 5) {
  const readyRows = (Array.isArray(rows) ? rows : []).filter(row => row?.status === 'ready');
  if (!readyRows.length || limit <= 0) return [];

  const totals = new Map();
  for (const row of readyRows) {
    const contributions = Array.isArray(row.feature_contributions)
      ? row.feature_contributions
      : [];
    for (const feature of contributions) {
      const blendshape = String(feature?.blendshape || '').trim();
      const absolute = Number(feature?.absolute_contribution);
      const signed = Number(feature?.signed_contribution);
      if (!blendshape || !Number.isFinite(absolute) || absolute < 0) continue;
      const current = totals.get(blendshape) || {
        blendshape,
        absoluteTotal: 0,
        signedTotal: 0,
      };
      current.absoluteTotal += absolute;
      if (Number.isFinite(signed)) current.signedTotal += signed;
      totals.set(blendshape, current);
    }
  }

  return [...totals.values()]
    .map(item => ({
      blendshape: item.blendshape,
      importance: item.absoluteTotal / readyRows.length,
      signedContribution: item.signedTotal / readyRows.length,
    }))
    .sort((left, right) => right.importance - left.importance
      || left.blendshape.localeCompare(right.blendshape))
    .slice(0, limit);
}

export function explanationDisplayState(rows, expectedCount) {
  const items = Array.isArray(rows) ? rows : [];
  const ready = items.filter(row => row?.status === 'ready').length;
  const pending = items.filter(row => row?.status === 'pending' || row?.status === 'processing').length;
  const failed = items.filter(row => row?.status === 'failed').length;
  const expected = Math.max(0, Number(expectedCount) || 0);

  // A partial ready result is useful for intervals containing predictions made
  // before the explanation migration. New predictions always have four
  // placeholder rows before the queue message becomes visible.
  if (ready > 0 && pending === 0) return 'ready';
  if (pending > 0) return 'preparing';
  if (failed > 0) return 'failed';
  return 'preparing';
}

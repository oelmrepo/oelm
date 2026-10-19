import React, { useId, useState } from 'react';
import { describeBlendshape } from './blendshapeDescriptions.js?v=blendshape-help-1';

export function BlendshapeName({ name, label }) {
  const id = useId();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const visible = !dismissed && (hovered || focused || pinned);
  const e = React.createElement;
  return e('span', {
    className: 'blendshape-name-help',
    onMouseLeave: () => setHovered(false),
  },
    e('span', { className: 'blendshape-name-label' }, label),
    e('button', {
      className: 'blendshape-info-button',
      type: 'button',
      'aria-label': `Explain ${label}`,
      'aria-describedby': visible ? id : undefined,
      'aria-expanded': visible,
      'aria-controls': visible ? id : undefined,
      onMouseEnter: () => { setHovered(true); setDismissed(false); },
      onFocus: () => { setFocused(true); setDismissed(false); },
      onBlur: () => { setFocused(false); setPinned(false); setDismissed(true); },
      onClick: () => {
        setPinned(!pinned);
        setDismissed(pinned);
      },
      onKeyDown: event => {
        if (event.key === 'Escape' && visible) {
          event.stopPropagation();
          setPinned(false);
          setDismissed(true);
        }
      },
    },
      e('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': true },
        e('path', { d: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z' }),
        e('circle', { cx: 12, cy: 12, r: 3 }))),
    visible ? e('span', { id, role: 'tooltip', className: 'blendshape-info-tooltip' }, describeBlendshape(name)) : null,
  );
}

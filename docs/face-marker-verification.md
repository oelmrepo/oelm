# Face marker placement

Markers identify representative moving surface vertices on the bundled Face Cap
model. They are not anatomical landmarks or a measurement of feature importance.
The application now receives ranked movements from the asynchronous TreeSHAP
worker; marker placement only controls where a user-selected movement is labelled.

## Placement

1. Clear the GLB's initial morph weights before choosing anchors.
2. Map each blendshape to its actual Face Cap morph name.
3. Find vertices moving by at least half the maximum displacement magnitude.
4. Compute their displacement-weighted center, then choose an actual visible
   vertex near that center. Sample up to 64 candidates spanning the sorted region
   so an interior mouth surface cannot exhaust the search before the outer jaw.
5. Prefer a vertex visible at neutral, half and full preview strength. Restore
   morph weights after this check. If none stays visible, retain a neutral-visible
   anchor and hide its marker whenever it becomes occluded.
6. Each animation frame, apply all active morph influences to that exact vertex
   and project it through the same camera used to render the face.

The dot marks the exact projected point; the number sits immediately above it.
No anatomical screen clamps, overlapping-marker offsets, or fabricated fallback
positions are applied. Missing, occluded, or offscreen anchors are omitted.
Different movements can legitimately share or overlap a surface location.

## Automated verification

Run `npm ci`, then `npm run test:markers`. Tests decode the real bundled GLB
with the same Three.js version as the browser; texture loading is removed only
for the Node test environment.

The checks cover all 51 displayed blendshapes, 280×300, 480×300 and 720×420
viewports, and weights 0, 0.31 and 0.62 (459 cases). Expected positions are
independently reconstructed from the base vertex, every active morph attribute,
the world transform and camera. The allowed projection error is 0.001 CSS pixel.
Tests also cover combined movements, unknown/zero-displacement morphs, occlusion,
offscreen hiding, name mapping, and restoration of neutral weights.

## Visual verification

Serve this checkout locally and open `tools/marker-preview.html`. This development
page uses the actual `BlendshapeFace` component, offers all 51 movements and a
combined example, and allows widths of 280, 480 and 720 pixels. It uses the npm
Three.js installation and does not require login, a camera or a prediction API.

Browser inspection covered combined brow/eye/smile/jaw movements at 280 and 480
pixels, and an isolated right-eye blink at 720 pixels. This is a representative
visual check; all 51 movements are covered numerically rather than individually
certified for anatomical accuracy.

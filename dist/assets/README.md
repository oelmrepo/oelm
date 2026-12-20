# Face animation asset

`facecap.glb` is the compact morph-target face used by the official Three.js
`webgl_morphtargets_face` example. The example credits the model to Face Cap
(Bannaflak), and the Three.js repository is distributed under the MIT License.

Source:
https://github.com/mrdoob/three.js/blob/dev/examples/models/gltf/facecap.glb

The application does not play the animation embedded in the file. It drives
the model's 52 Face Cap / ARKit-style morph targets directly so they can be
matched to MediaPipe blendshape names.

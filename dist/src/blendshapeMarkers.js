import * as THREE from 'three';

export function toFaceCapMorphName(blendshape) {
  if (!blendshape) return '';
  if (['jawLeft', 'jawRight', 'mouthLeft', 'mouthRight'].includes(blendshape)) return blendshape;
  if (blendshape.endsWith('Left')) return `${blendshape.slice(0, -4)}_L`;
  if (blendshape.endsWith('Right')) return `${blendshape.slice(0, -5)}_R`;
  return blendshape;
}

const raycaster = new THREE.Raycaster();
const position = new THREE.Vector3();
const direction = new THREE.Vector3();
const cameraPosition = new THREE.Vector3();

function visibleSurfacePoint(worldPoint, meshes, camera) {
  camera.getWorldPosition(cameraPosition);
  direction.subVectors(worldPoint, cameraPosition);
  const distance = direction.length();
  raycaster.set(cameraPosition, direction.normalize());
  const hits = raycaster.intersectObjects(meshes, false);
  // Allow only floating point / triangle-edge error, not a hidden surface.
  const tolerance = Math.max(1e-6, distance * 1e-5);
  return hits.length > 0 && Math.abs(hits[0].distance - distance) <= tolerance;
}

// Choose an actual vertex in the strongly moving, visible part of the mesh.
// A centroid alone can fall between cheeks or inside the mouth, off the surface.
// Call while the model is neutral; retain the vertex identity during animation.
export function findMorphAnchor(morphName, morphMeshes, surfaceMeshes, camera) {
  const candidates = [];
  let peakDisplacementSq = 0;
  for (const mesh of morphMeshes) {
    const morphIndex = mesh.morphTargetDictionary[morphName];
    const base = mesh.geometry.attributes.position;
    const target = mesh.geometry.morphAttributes.position?.[morphIndex];
    if (morphIndex === undefined || !base || !target) continue;
    for (let vertexIndex = 0; vertexIndex < base.count; vertexIndex += 1) {
      const delta = new THREE.Vector3().fromBufferAttribute(target, vertexIndex);
      if (!mesh.geometry.morphTargetsRelative) {
        delta.sub(position.fromBufferAttribute(base, vertexIndex));
      }
      const displacementSq = delta.lengthSq();
      if (displacementSq <= Number.EPSILON) continue;
      peakDisplacementSq = Math.max(peakDisplacementSq, displacementSq);
      const world = new THREE.Vector3().fromBufferAttribute(base, vertexIndex);
      mesh.localToWorld(world);
      candidates.push({ mesh, vertexIndex, displacementSq, world });
    }
  }
  if (!candidates.length) return null;

  // At least half the peak displacement magnitude, without anatomical guesses.
  const strong = candidates.filter(candidate => candidate.displacementSq >= peakDisplacementSq * 0.25);
  const center = new THREE.Vector3();
  let totalWeight = 0;
  for (const candidate of strong) {
    center.addScaledVector(candidate.world, candidate.displacementSq);
    totalWeight += candidate.displacementSq;
  }
  center.divideScalar(totalWeight);
  strong.sort((left, right) => left.world.distanceToSquared(center) - right.world.distanceToSquared(center));
  let neutralFallback = null;
  // Bound startup work if a strongly moving region is fully occluded.
  const stride = Math.max(1, Math.ceil(strong.length / 64));
  for (let candidateIndex = 0; candidateIndex < strong.length; candidateIndex += stride) {
    const candidate = strong[candidateIndex];
    if (visibleSurfacePoint(candidate.world, surfaceMeshes, camera)) {
      const anchor = { mesh: candidate.mesh, vertexIndex: candidate.vertexIndex, morphName,
        displacementSq: candidate.displacementSq, peakDisplacementSq };
      neutralFallback ??= anchor;
      let staysVisible = true;
      try {
        // Prefer anchors visible at neutral, half and full preview strength.
        for (const weight of [0.31, 0.62]) {
          for (const mesh of morphMeshes) {
            const index = mesh.morphTargetDictionary[morphName];
            if (index !== undefined) mesh.morphTargetInfluences[index] = weight;
          }
          anchor.mesh.getVertexPosition(anchor.vertexIndex, position);
          anchor.mesh.localToWorld(position);
          if (!visibleSurfacePoint(position, surfaceMeshes, camera)) {
            staysVisible = false;
            break;
          }
        }
      } finally {
        for (const mesh of morphMeshes) {
          const index = mesh.morphTargetDictionary[morphName];
          if (index !== undefined) mesh.morphTargetInfluences[index] = 0;
        }
      }
      if (staysVisible) return anchor;
    }
  }
  return neutralFallback;
}

export function projectMorphAnchor(anchor, surfaceMeshes, camera) {
  if (!anchor) return null;
  // Three.js applies ALL current morph influences, including combined movements.
  anchor.mesh.getVertexPosition(anchor.vertexIndex, position);
  anchor.mesh.localToWorld(position);
  if (!visibleSurfacePoint(position, surfaceMeshes, camera)) return null;
  const projected = position.clone().project(camera);
  if (![projected.x, projected.y, projected.z].every(Number.isFinite)
    || projected.z < -1 || projected.z > 1
    || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) return null;
  return { x: (projected.x + 1) * 50, y: (1 - projected.y) * 50 };
}

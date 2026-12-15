import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { FEATURE_ORDER } from '../src/data/featureOrder.js';
import { findMorphAnchor, projectMorphAnchor, toFaceCapMorphName } from '../src/blendshapeMarkers.js';

// Load the real compressed face geometry without browser-only texture decoding.
const original = fs.readFileSync(new URL('../assets/facecap.glb', import.meta.url));
const jsonLength = original.readUInt32LE(12);
const json = JSON.parse(original.subarray(20, 20 + jsonLength).toString());
delete json.images;
delete json.textures;
delete json.materials;
for (const mesh of json.meshes) for (const primitive of mesh.primitives) delete primitive.material;
const encoded = Buffer.from(JSON.stringify(json));
const padded = Buffer.alloc(Math.ceil(encoded.length / 4) * 4, 0x20);
encoded.copy(padded);
const tail = original.subarray(20 + jsonLength);
const rebuilt = Buffer.alloc(20 + padded.length + tail.length);
original.copy(rebuilt, 0, 0, 20);
rebuilt.writeUInt32LE(rebuilt.length, 8);
rebuilt.writeUInt32LE(padded.length, 12);
padded.copy(rebuilt, 20);
tail.copy(rebuilt, 20 + padded.length);
console.log('Loading real face geometry');
const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  .parseAsync(rebuilt.buffer.slice(rebuilt.byteOffset, rebuilt.byteOffset + rebuilt.byteLength), '');
console.log('Decoded face geometry');
const scene = gltf.scene;
const meshes = [];
scene.traverse(object => { if (object.isMesh) meshes.push(object); });
const morphMeshes = meshes.filter(mesh => mesh.morphTargetDictionary);
for (const mesh of morphMeshes) mesh.morphTargetInfluences.fill(0);
const box = new THREE.Box3().setFromObject(scene);
const size = box.getSize(new THREE.Vector3());
scene.position.sub(box.getCenter(new THREE.Vector3()));
scene.updateMatrixWorld(true);
const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
camera.position.set(0, size.y * 0.02,
  Math.max(size.x, size.y, size.z) / (2 * Math.tan(THREE.MathUtils.degToRad(17))) * 1.05);
camera.lookAt(0, size.y * 0.02, 0);
camera.updateMatrixWorld(true);
const names = [...new Set(FEATURE_ORDER.map(name => name.replace(/_(mean|std|min|max|median)$/, '')))]
  .filter(name => name !== '_neutral');
console.log('Finding anchors for', names.length, 'movements');
const anchors = new Map(names.map(name => [name,
  findMorphAnchor(toFaceCapMorphName(name), morphMeshes, meshes, camera)]));
const missing = names.filter(name => !anchors.get(name));
console.log('Real face model marker coverage:', names.length - missing.length, '/', names.length,
  'Unavailable:', missing);

function setWeights(selected, weight) {
  for (const mesh of morphMeshes) {
    mesh.morphTargetInfluences.fill(0);
    for (const name of selected) {
      const index = mesh.morphTargetDictionary[toFaceCapMorphName(name)];
      if (index !== undefined) mesh.morphTargetInfluences[index] = weight;
    }
  }
}

// Independently reconstruct the vertex from stored attributes and influences.
function expectedWorldVertex(anchor) {
  const geometry = anchor.mesh.geometry;
  const base = new THREE.Vector3().fromBufferAttribute(geometry.attributes.position, anchor.vertexIndex);
  const result = base.clone();
  geometry.morphAttributes.position.forEach((target, index) => {
    const delta = new THREE.Vector3().fromBufferAttribute(target, anchor.vertexIndex);
    if (!geometry.morphTargetsRelative) delta.sub(base);
    result.addScaledVector(delta, anchor.mesh.morphTargetInfluences[index]);
  });
  return result.applyMatrix4(anchor.mesh.matrixWorld);
}

test('real-model anchors are actual vertices with at least half the peak movement', () => {
  assert.equal(anchors.size, 51);
  assert.deepEqual(missing, []);
  for (const mesh of morphMeshes) assert.ok(mesh.morphTargetInfluences.every(weight => weight === 0));
  for (const anchor of anchors.values()) {
    if (!anchor) continue;
    assert.ok(anchor.vertexIndex >= 0 && anchor.vertexIndex < anchor.mesh.geometry.attributes.position.count);
    assert.ok(anchor.displacementSq >= anchor.peakDisplacementSq * 0.25);
  }
});

test('missing and zero-displacement morphs never receive guessed markers', () => {
  assert.equal(findMorphAnchor('not_a_morph', morphMeshes, meshes, camera), null);
  assert.equal(projectMorphAnchor(null, meshes, camera), null);
  const zeroMesh = morphMeshes[0].clone();
  zeroMesh.geometry = zeroMesh.geometry.clone();
  zeroMesh.geometry.morphTargetsRelative = false;
  zeroMesh.geometry.morphAttributes.position = [zeroMesh.geometry.attributes.position.clone()];
  zeroMesh.morphTargetDictionary = { zero: 0 };
  zeroMesh.morphTargetInfluences = [0];
  assert.equal(findMorphAnchor('zero', [zeroMesh], [zeroMesh], camera), null);
  assert.equal(toFaceCapMorphName('jawLeft'), 'jawLeft');
  assert.equal(toFaceCapMorphName('eyeBlinkLeft'), 'eyeBlink_L');
  assert.equal(toFaceCapMorphName('mouthSmileRight'), 'mouthSmile_R');
});

test('every visible marker tracks the exact deformed vertex across animation and viewport sizes', () => {
  let checked = 0;
  let moved = 0;
  for (const [width, height] of [[280, 300], [480, 300], [720, 420]]) {
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    for (const name of names) {
      const anchor = anchors.get(name);
      if (!anchor) continue;
      for (const weight of [0, 0.31, 0.62]) {
        setWeights([name], weight);
        const actual = projectMorphAnchor(anchor, meshes, camera);
        if (!actual) continue; // Occluded / offscreen markers must be hidden.
        const expected = expectedWorldVertex(anchor);
        expected.project(camera);
        assert.ok(Math.abs(actual.x - (expected.x + 1) * 50) * width / 100 < 0.001);
        assert.ok(Math.abs(actual.y - (1 - expected.y) * 50) * height / 100 < 0.001);
        checked += 1;
        if (weight > 0) moved += 1;
      }
    }
  }
  assert.equal(checked, 51 * 3 * 3);
  assert.equal(moved, 51 * 3 * 2);
  console.log('Individual morph / size / weight checks:', checked);
});

test('combined movements follow all active morphs and hidden anchors disappear', () => {
  const selected = ['jawOpen', 'mouthSmileLeft', 'mouthSmileRight', 'eyeBlinkLeft', 'browInnerUp'];
  setWeights(selected, 0.62);
  for (const name of selected) {
    const anchor = anchors.get(name);
    assert.ok(anchor, name);
    const actual = projectMorphAnchor(anchor, meshes, camera);
    if (!actual) continue;
    const expected = expectedWorldVertex(anchor);
    expected.project(camera);
    assert.ok(Math.abs(actual.x - (expected.x + 1) * 50) < 1e-9);
  }
  const occluder = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), new THREE.MeshBasicMaterial());
  occluder.position.set(0, 0, camera.position.z - 0.2);
  occluder.updateMatrixWorld(true);
  assert.equal(projectMorphAnchor(anchors.get('jawOpen'), [...meshes, occluder], camera), null);
  occluder.geometry.dispose();
  occluder.material.dispose();
  camera.lookAt(0, 0, camera.position.z + 5);
  camera.updateMatrixWorld(true);
  assert.equal(projectMorphAnchor(anchors.get('jawOpen'), meshes, camera), null);
});

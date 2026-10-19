import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { FEATURE_ORDER } from './data/featureOrder.js?v=xgb260-static-seed1729-v1';
import { findMorphAnchor, projectMorphAnchor, toFaceCapMorphName } from './blendshapeMarkers.js?v=surface-markers-1';
export { toFaceCapMorphName } from './blendshapeMarkers.js?v=surface-markers-1';

const AGGREGATE_SUFFIX = /_(mean|std|min|max|median|skew|kurt)$/;
const FACE_MODEL_URL = './assets/facecap.glb';
const KTX2_TRANSCODER_PATH = 'https://cdn.jsdelivr.net/npm/three@0.186.0/examples/jsm/libs/basis/';
const COMBINED_BLENDSHAPE_INTENSITY = 0.62;

export const DEMO_BLENDSHAPES = [
  ...new Set(
    FEATURE_ORDER
      .map(name => name.replace(AGGREGATE_SUFFIX, ''))
      .filter(name => name && name !== '_neutral'),
  ),
];

function stableHash(text) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function selectDemoBlendshapes(emotion, bucketKey, count = 5) {
  if (!DEMO_BLENDSHAPES.length || count <= 0) return [];
  const seed = `${emotion}:${bucketKey}`;
  return [...DEMO_BLENDSHAPES]
    .sort((left, right) => stableHash(`${seed}:${left}`) - stableHash(`${seed}:${right}`))
    .slice(0, Math.min(count, DEMO_BLENDSHAPES.length));
}

export function selectDemoBlendshape(emotion, bucketKey) {
  return selectDemoBlendshapes(emotion, bucketKey, 1)[0] ?? null;
}


export function readableBlendshapeName(blendshape) {
  if (!blendshape) return 'Facial movement unavailable';
  const preferredLabels = {
    browInnerUp: 'Inner eyebrow raise',
    jawOpen: 'Jaw opening',
    mouthClose: 'Mouth closing',
    mouthFunnel: 'Mouth funnel',
    mouthPucker: 'Lip pucker',
  };
  if (preferredLabels[blendshape]) return preferredLabels[blendshape];
  const words = blendshape
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\bLeft\b/g, 'left')
    .replace(/\bRight\b/g, 'right')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function disposeMaterial(material) {
  if (!material) return;
  for (const value of Object.values(material)) {
    if (value?.isTexture) value.dispose();
  }
  material.dispose?.();
}

export function BlendshapeFace({ blendshape = null, blendshapes = null }) {
  const selectedBlendshapes = Array.isArray(blendshapes) && blendshapes.length
    ? blendshapes.filter(Boolean)
    : blendshape
      ? [blendshape]
      : [];
  const selectedKey = selectedBlendshapes.join('|');
  const mountRef = useRef(null);
  const modelContextRef = useRef(null);
  const markerElementsRef = useRef(new Map());
  const selectedBlendshapesRef = useRef(selectedBlendshapes);
  const selectedMorphsRef = useRef(selectedBlendshapes.map(toFaceCapMorphName));
  const [status, setStatus] = useState('loading');
  const [missingMarkers, setMissingMarkers] = useState([]);

  useEffect(() => {
    selectedBlendshapesRef.current = selectedBlendshapes;
    selectedMorphsRef.current = selectedBlendshapes.map(toFaceCapMorphName);
    const context = modelContextRef.current;
    if (context) setMissingMarkers(selectedBlendshapes.filter(name => !context.anchors.get(name)));
  }, [selectedKey]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return undefined;

    let disposed = false;
    let animationFrame = 0;
    let resizeObserver = null;
    let loadedScene = null;
    const morphMeshes = [];
    const surfaceMeshes = [];

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch (error) {
      console.error('[BlendshapeFace] WebGL renderer unavailable:', error);
      setStatus('error');
      return undefined;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.setAttribute('aria-hidden', 'true');
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
    camera.position.set(0, 0, 3.2);
    camera.lookAt(0, 0, 0);

    scene.add(new THREE.HemisphereLight(0xeaf7ff, 0x1b2533, 2.5));
    const keyLight = new THREE.DirectionalLight(0xffffff, 3.2);
    keyLight.position.set(2.5, 3.5, 4);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x54c9e8, 1.7);
    rimLight.position.set(-3, 1, -2);
    scene.add(rimLight);

    const resize = () => {
      const width = Math.max(1, mount.clientWidth);
      const height = Math.max(1, mount.clientHeight);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();

    };
    resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(mount);
    resize();

    const ktx2Loader = new KTX2Loader()
      .setTranscoderPath(KTX2_TRANSCODER_PATH)
      .detectSupport(renderer);

    const loader = new GLTFLoader()
      .setKTX2Loader(ktx2Loader)
      .setMeshoptDecoder(MeshoptDecoder);

    loader.load(
      FACE_MODEL_URL,
      gltf => {
        if (disposed) return;
        loadedScene = gltf.scene;
        loadedScene.traverse(object => {
          if (object.isMesh) surfaceMeshes.push(object);
          if (object.isMesh && object.morphTargetDictionary && object.morphTargetInfluences) {
            object.morphTargetInfluences.fill(0);
            object.frustumCulled = false;
            morphMeshes.push(object);
          }
        });

        const box = new THREE.Box3().setFromObject(loadedScene);
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        loadedScene.position.sub(center);

        const maxDimension = Math.max(size.x, size.y, size.z);
        const distance = (maxDimension / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))) * 1.05;
        camera.position.set(0, size.y * 0.02, distance);
        camera.lookAt(0, size.y * 0.02, 0);

        scene.add(loadedScene);
        loadedScene.updateMatrixWorld(true);
        camera.updateMatrixWorld(true);
        const anchors = new Map(DEMO_BLENDSHAPES.map(name => [
          name, findMorphAnchor(toFaceCapMorphName(name), morphMeshes, surfaceMeshes, camera),
        ]));
        modelContextRef.current = { morphMeshes, camera, anchors };
        setMissingMarkers(selectedBlendshapesRef.current.filter(name => !anchors.get(name)));

        setStatus(morphMeshes.length ? 'ready' : 'error');
      },
      undefined,
      error => {
        if (disposed) return;
        console.error('[BlendshapeFace] Could not load face model:', error);
        setStatus('error');
      },
    );

    const startedAt = performance.now();
    let previousMorphs = new Set();
    const animate = now => {
      if (disposed) return;
      const selectedMorphs = selectedMorphsRef.current;
      const selectedMorphSet = new Set(selectedMorphs);
      const elapsed = (now - startedAt) % 2600;
      const cycle = elapsed / 2600;
      const rawWeight = (1 - Math.cos(cycle * Math.PI * 2)) / 2;
      const weight = rawWeight * COMBINED_BLENDSHAPE_INTENSITY;

      for (const mesh of morphMeshes) {
        for (const previousMorph of previousMorphs) {
          if (selectedMorphSet.has(previousMorph)) continue;
          const previousIndex = mesh.morphTargetDictionary[previousMorph];
          if (previousIndex !== undefined) mesh.morphTargetInfluences[previousIndex] = 0;
        }
        for (const selectedMorph of selectedMorphs) {
          const index = mesh.morphTargetDictionary[selectedMorph];
          if (index !== undefined) mesh.morphTargetInfluences[index] = weight;
        }
      }
      previousMorphs = selectedMorphSet;

      scene.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
      const context = modelContextRef.current;
      for (const [index, name] of selectedBlendshapesRef.current.entries()) {
        const element = markerElementsRef.current.get(index);
        if (!element) continue;
        const point = projectMorphAnchor(context?.anchors.get(name), surfaceMeshes, camera);
        element.style.display = point ? '' : 'none';
        if (point) element.setAttribute('transform', `translate(${point.x} ${point.y})`);
      }
      renderer.render(scene, camera);
      animationFrame = requestAnimationFrame(animate);
    };
    animationFrame = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      modelContextRef.current = null;
      cancelAnimationFrame(animationFrame);
      resizeObserver?.disconnect();
      ktx2Loader.dispose();
      loadedScene?.traverse(object => {
        if (!object.isMesh) return;
        object.geometry?.dispose();
        if (Array.isArray(object.material)) object.material.forEach(disposeMaterial);
        else disposeMaterial(object.material);
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  const e = React.createElement;
  return e('div', { className: 'blendshape-face-shell' },
    e('div', { ref: mountRef, className: 'blendshape-face-canvas' }),
    e('svg', {
      className: 'blendshape-highlight-layer',
      viewBox: '0 0 100 100',
      preserveAspectRatio: 'none',
      'aria-hidden': 'true',
    },
      selectedBlendshapes.map((name, index) => e('g', {
        key: `${name}:${index}`,
        ref: element => {
          if (element) markerElementsRef.current.set(index, element);
          else markerElementsRef.current.delete(index);
        },
        className: 'blendshape-rank-marker',
        style: { display: 'none' },
      },
        e('title', null, readableBlendshapeName(name)),
        e('circle', { cx: 0, cy: 0, r: 0.65, fill: '#fde68a' }),
        e('text', { x: 0, y: -1.8, textAnchor: 'middle' }, String(index + 1)),
      )),
    ),
    status === 'ready' && missingMarkers.length
      ? e('div', { className: 'blendshape-marker-note', role: 'status' },
          'Marker unavailable: ' + missingMarkers.map(readableBlendshapeName).join(', '))
      : null,
    status === 'loading'
      ? e('div', { className: 'blendshape-face-status' }, 'Loading face...')
      : null,
    status === 'error'
      ? e('div', { className: 'blendshape-face-status blendshape-face-error' }, 'Face preview unavailable')
      : null,
  );
}

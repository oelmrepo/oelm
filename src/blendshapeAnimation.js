import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { FEATURE_ORDER } from './data/featureOrder.js';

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

export function toFaceCapMorphName(blendshape) {
  if (!blendshape) return '';
  if (['jawLeft', 'jawRight', 'mouthLeft', 'mouthRight'].includes(blendshape)) return blendshape;
  if (blendshape.endsWith('Left')) return `${blendshape.slice(0, -4)}_L`;
  if (blendshape.endsWith('Right')) return `${blendshape.slice(0, -5)}_R`;
  return blendshape;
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

function highlightPoint(blendshape) {
  const isLeft = blendshape?.endsWith('Left');
  const isRight = blendshape?.endsWith('Right');
  const sideX = isLeft ? 62 : isRight ? 38 : 50;

  if (blendshape?.startsWith('brow')) {
    if (blendshape === 'browInnerUp') return { x: 50, y: 38 };
    return { x: sideX, y: 38 };
  }
  if (blendshape?.startsWith('eye')) return { x: sideX, y: 45 };
  if (blendshape?.startsWith('cheek')) return { x: sideX, y: 55 };
  if (blendshape?.startsWith('nose')) return { x: sideX === 50 ? 50 : 50 + (sideX - 50) * 0.45, y: 54 };
  if (blendshape?.startsWith('jaw')) return { x: sideX, y: 77 };
  if (blendshape?.startsWith('mouth')) return { x: sideX, y: 67 };
  return { x: 50, y: 49 };
}

function highlightPoints(blendshapes) {
  const occurrences = new Map();
  const offsets = [0, -4, 4, -7, 7];
  return blendshapes.map((blendshape, index) => {
    const point = highlightPoint(blendshape);
    const key = `${point.x}:${point.y}`;
    const occurrence = occurrences.get(key) ?? 0;
    occurrences.set(key, occurrence + 1);
    return {
      ...point,
      x: point.x + offsets[occurrence % offsets.length],
      y: point.y + Math.floor(occurrence / offsets.length) * 5,
      index,
      blendshape,
    };
  });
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
  const selectedMorphsRef = useRef(selectedBlendshapes.map(toFaceCapMorphName));
  const [status, setStatus] = useState('loading');
  const points = highlightPoints(selectedBlendshapes);

  useEffect(() => {
    selectedMorphsRef.current = selectedBlendshapes.map(toFaceCapMorphName);
  }, [selectedKey]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return undefined;

    let disposed = false;
    let animationFrame = 0;
    let resizeObserver = null;
    let loadedScene = null;
    const morphMeshes = [];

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
          if (object.isMesh && object.morphTargetDictionary && object.morphTargetInfluences) {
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

      renderer.render(scene, camera);
      animationFrame = requestAnimationFrame(animate);
    };
    animationFrame = requestAnimationFrame(animate);

    return () => {
      disposed = true;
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
      points.map(point => e('g', {
        key:`${point.blendshape}:${point.index}`,
        className:'blendshape-rank-marker',
      },
        e('text', {
          x:point.x,
          y:point.y,
          dy:'0.35em',
          textAnchor:'middle',
        }, String(point.index + 1)),
      )),
    ),
    status === 'loading'
      ? e('div', { className: 'blendshape-face-status' }, 'Loading face...')
      : null,
    status === 'error'
      ? e('div', { className: 'blendshape-face-status blendshape-face-error' }, 'Face preview unavailable')
      : null,
  );
}

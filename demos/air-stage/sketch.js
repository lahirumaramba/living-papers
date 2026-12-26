import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  HAND_CONNECTIONS,
  createPinchTracker,
  synthesizeHandLandmarks
} from './pinch-tracker.js';
import { createOpticalHands3D } from './hand-rig-3d.js';
import { createHoloDeskBackdrop } from './holodesk-backdrop.js';
import { createLightTableScene } from './scenes/light-table.js';
import { createFloatingIslandScene } from './scenes/floating-island.js';
import { createBlownGlassScene } from './scenes/blown-glass.js';

// --- DOM Elements ---
const canvas = document.getElementById('stage');
const videoEl = document.getElementById('webcam');
const photoInput = document.getElementById('photo-input');
const dropVeil = document.getElementById('drop-veil');

const statusPill = document.getElementById('status-pill');
const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');
const hintEl = document.getElementById('hint');
const sceneBadgeTitle = document.getElementById('scene-badge-title');

const pipCard = document.getElementById('pip-card');
const pipHeader = document.getElementById('pip-header');
const pipCanvas = document.getElementById('pip-canvas');
const pipCtx = pipCanvas.getContext('2d');
const pipTitle = document.getElementById('pip-title');
const pipFps = document.getElementById('pip-fps');

const inspectPill = document.getElementById('inspect-pill');
const inspectReadout = document.getElementById('inspect-readout');

const btnCamera = document.getElementById('btn-camera');
const btnFinish = document.getElementById('btn-finish');
const btnUndo = document.getElementById('btn-undo');
const btnTime = document.getElementById('btn-time');
const btnPhoto = document.getElementById('btn-photo');
const btnBackdrop = document.getElementById('btn-backdrop');
const btnReset = document.getElementById('btn-reset');
const btnReplay = document.getElementById('btn-replay');
const btnInspect = document.getElementById('btn-inspect');

const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

// Map desired normalized viewport coordinates (0..1) into default comfort box
const toCamX = (vx) => 0.14 + vx * 0.72;
const toCamY = (vy) => 0.19 + vy * 0.70;

/**
 * 3-Act Blown Glass Ribbon Sculptor Demo (9.0s):
 *   1. 1-hand pinches and sweeps a fresh glowing calligraphic ribbon arc in 3D space
 *   2. 2-hand pinch grabs the entire sculpture, enlarges & orbits it smoothly in 3D
 *   3. 1-hand sweeps a second weaving ribbon across the newly rotated angle
 */
function buildBlownGlassDemoClip() {
  const durationMs = 9000;
  const fps = 60;
  const totalFrames = Math.floor((durationMs / 1000) * fps);
  const frames = [];

  for (let i = 0; i <= totalFrames; i++) {
    const tMs = Math.round((i / fps) * 1000);
    const sec = tMs / 1000;

    if (sec < 3.1) {
      // Act 1: 1-hand graceful calligraphic sweep curving in X, Y, and Z depth
      const u = sec / 3.1;
      const pinched = u > 0.12 && u < 0.88;
      const ph = Math.max(0, Math.min(1, (u - 0.12) / 0.76));
      const ang = (ph - 0.5) * Math.PI * 1.65;
      const vx = 0.50 + Math.sin(ang) * 0.25;
      const vy = 0.48 - Math.cos(ang * 1.4) * 0.18 + Math.sin(ang * 2.2) * 0.06;

      frames.push({
        t: tMs,
        landmarks: [
          synthesizeHandLandmarks({
            mirroredX: toCamX(vx),
            mirroredY: toCamY(vy),
            pinchAperture: pinched ? 0.16 : 0.54,
            palmScale: 0.168 + Math.sin(ph * Math.PI) * 0.022,
            rollRad: ang * 0.65,
            isRightHand: true
          })
        ],
        handedness: [[{ categoryName: 'Left' }]]
      });
    } else if (sec < 6.1) {
      // Act 2: 2-hand pinch grabs the floating sculpture, enlarges & orbits it in 3D!
      const u = (sec - 3.1) / 3.0;
      const pinched = u > 0.12 && u < 0.88;
      const ph = Math.max(0, Math.min(1, (u - 0.12) / 0.76));
      const zoomBell = Math.sin(ph * Math.PI * 0.82);
      const span = 0.11 + zoomBell * 0.075;
      const rot = Math.sin(ph * Math.PI) * 0.24;
      const cx = 0.44 + ph * 0.15;
      const cy = 0.50 + Math.sin(ph * Math.PI) * 0.04;
      const dx = Math.cos(rot) * span;
      const dy = Math.sin(rot) * span;

      const leftLm = synthesizeHandLandmarks({
        mirroredX: toCamX(cx - dx),
        mirroredY: toCamY(cy - dy),
        pinchAperture: pinched ? 0.16 : 0.52,
        palmScale: 0.166 + Math.sin(ph * Math.PI) * 0.02,
        rollRad: rot * 0.4,
        isRightHand: false
      });
      const rightLm = synthesizeHandLandmarks({
        mirroredX: toCamX(cx + dx),
        mirroredY: toCamY(cy + dy),
        pinchAperture: pinched ? 0.16 : 0.52,
        palmScale: 0.166 - Math.sin(ph * Math.PI) * 0.02,
        rollRad: rot * 0.4,
        isRightHand: true
      });
      frames.push({
        t: tMs,
        landmarks: [leftLm, rightLm],
        handedness: [[{ categoryName: 'Right' }], [{ categoryName: 'Left' }]]
      });
    } else {
      // Act 3: 1-hand weaves a counter-arcing infinity ribbon in the newly rotated space
      const u = (sec - 6.1) / 2.9;
      const pinched = u > 0.12 && u < 0.88;
      const ph = Math.max(0, Math.min(1, (u - 0.12) / 0.76));
      const t = ph * Math.PI * 1.8;
      const vx = 0.50 + Math.cos(t) * 0.22;
      const vy = 0.50 + Math.sin(t * 2) * 0.14;

      frames.push({
        t: tMs,
        landmarks: [
          synthesizeHandLandmarks({
            mirroredX: toCamX(vx),
            mirroredY: toCamY(vy),
            pinchAperture: pinched ? 0.16 : 0.54,
            palmScale: 0.164 - Math.sin(ph * Math.PI) * 0.018,
            rollRad: -t * 0.55,
            isRightHand: false
          })
        ],
        handedness: [[{ categoryName: 'Right' }]]
      });
    }
  }

  return {
    name: 'Blown Glass demo',
    durationMs,
    frameCount: frames.length,
    isBuiltIn: true,
    frames
  };
}

/**
 * 3-Act Floating Island Hands-Free Demo (9.2s):
 *   1. Spin the floating island smoothly in 3D with one pinched hand
 *   2. Reach up-left to grab the glowing Sun Orb and sweep it into golden sunset & moonlit firefly night
 *   3. Two-hand pinch-to-zoom right up close into the glowing night cottage, waterfall & fireflies!
 */
function buildFloatingIslandDemoClip() {
  const durationMs = 9200;
  const fps = 60;
  const totalFrames = Math.floor((durationMs / 1000) * fps);
  const frames = [];

  for (let i = 0; i <= totalFrames; i++) {
    const tMs = Math.round((i / fps) * 1000);
    const sec = tMs / 1000;

    if (sec < 2.6) {
      // Act 1: 1-hand pinch & spin the island to showcase waterfall, cottage & rocky underside
      const u = sec / 2.6;
      const pinched = u > 0.14 && u < 0.86;
      const ph = Math.max(0, Math.min(1, (u - 0.14) / 0.72));
      const ease = 0.5 - 0.5 * Math.cos(ph * Math.PI);
      const vx = 0.44 + ease * 0.22;
      const vy = 0.50 + Math.sin(ph * Math.PI) * 0.05;

      frames.push({
        t: tMs,
        landmarks: [
          synthesizeHandLandmarks({
            mirroredX: toCamX(vx),
            mirroredY: toCamY(vy),
            pinchAperture: pinched ? 0.17 : 0.53,
            palmScale: 0.168,
            rollRad: 0,
            isRightHand: true
          })
        ],
        handedness: [[{ categoryName: 'Left' }]]
      });
    } else if (sec < 5.6) {
      // Act 2: Grab the Sun Orb at upper-left (0.29, 0.28) and drag it along the sky arc to dusk/night!
      const u = (sec - 2.6) / 3.0;
      const pinched = u > 0.14 && u < 0.88;
      const ph = Math.max(0, Math.min(1, (u - 0.14) / 0.74));
      const ease = 0.5 - 0.5 * Math.cos(ph * Math.PI);
      const arcAng = (1 - ease) * 2.02 + ease * 0.16; // sweeps from high afternoon -> glowing moonlight!
      const vx = 0.50 + Math.cos(arcAng) * 0.31;
      const vy = 0.49 - Math.sin(arcAng) * 0.27;

      frames.push({
        t: tMs,
        landmarks: [
          synthesizeHandLandmarks({
            mirroredX: toCamX(vx),
            mirroredY: toCamY(vy),
            pinchAperture: pinched ? 0.17 : 0.53,
            palmScale: 0.168,
            rollRad: 0,
            isRightHand: true
          })
        ],
        handedness: [[{ categoryName: 'Left' }]]
      });
    } else {
      // Act 3: Two-hand pinch-to-zoom smoothly into the glowing moonlit cottage, waterfall & fireflies!
      const u = (sec - 5.6) / 3.6;
      const pinched = u > 0.12 && u < 0.88;
      const ph = Math.max(0, Math.min(1, (u - 0.12) / 0.76));
      const zoomCurve = Math.sin(ph * Math.PI * 0.78);
      const span = 0.10 + zoomCurve * 0.095;
      const rot = Math.sin(ph * Math.PI) * 0.12;
      const depthTilt = Math.sin(ph * Math.PI * 1.1) * 0.02;
      const cx = 0.50;
      const cy = 0.50;
      const dx = Math.cos(rot) * span;
      const dy = Math.sin(rot) * span;

      const leftLm = synthesizeHandLandmarks({
        mirroredX: toCamX(cx - dx),
        mirroredY: toCamY(cy - dy),
        pinchAperture: pinched ? 0.17 : 0.52,
        palmScale: 0.166 + depthTilt,
        rollRad: rot * 0.35,
        isRightHand: false
      });
      const rightLm = synthesizeHandLandmarks({
        mirroredX: toCamX(cx + dx),
        mirroredY: toCamY(cy + dy),
        pinchAperture: pinched ? 0.17 : 0.52,
        palmScale: 0.166 - depthTilt,
        rollRad: rot * 0.35,
        isRightHand: true
      });
      frames.push({
        t: tMs,
        landmarks: [leftLm, rightLm],
        handedness: [[{ categoryName: 'Right' }], [{ categoryName: 'Left' }]]
      });
    }
  }

  return {
    name: 'Floating Island demo',
    durationMs,
    frameCount: frames.length,
    isBuiltIn: true,
    frames
  };
}

/**
 * Warm Light Table Photo Gesture Demo (8.6s)
 */
function buildWarmPhotoDemoClip() {
  const durationMs = 8600;
  const fps = 60;
  const totalFrames = Math.floor((durationMs / 1000) * fps);
  const frames = [];

  for (let i = 0; i <= totalFrames; i++) {
    const tMs = Math.round((i / fps) * 1000);
    const sec = tMs / 1000;

    if (sec < 2.8) {
      const u = sec / 2.8;
      const pinched = u > 0.16 && u < 0.86;
      const ph = Math.max(0, Math.min(1, (u - 0.16) / 0.70));
      const ang = ph * Math.PI * 2;
      const amp = Math.sin(ph * Math.PI);
      const vx = 0.49 + Math.cos(ang) * 0.08 * amp;
      const vy = 0.48 + Math.sin(ang) * 0.06 * amp;

      frames.push({
        t: tMs,
        landmarks: [
          synthesizeHandLandmarks({
            mirroredX: toCamX(vx),
            mirroredY: toCamY(vy),
            pinchAperture: pinched ? 0.17 : 0.53,
            palmScale: 0.168 + amp * 0.015,
            rollRad: Math.sin(ang) * 0.14,
            isRightHand: true
          })
        ],
        handedness: [[{ categoryName: 'Left' }]]
      });
    } else if (sec < 6.0) {
      const u = (sec - 2.8) / 3.2;
      const pinched = u > 0.14 && u < 0.86;
      const ph = Math.max(0, Math.min(1, (u - 0.14) / 0.72));
      const zoomWave = Math.sin(ph * Math.PI * 0.82);
      const span = 0.10 + zoomWave * 0.085;
      const rot = Math.sin(ph * Math.PI * 1.1) * 0.16;
      const depthDiff = Math.sin(ph * Math.PI * 1.3) * 0.022;
      const cx = 0.49;
      const cy = 0.48;
      const dx = Math.cos(rot) * span;
      const dy = Math.sin(rot) * span;

      const leftLm = synthesizeHandLandmarks({
        mirroredX: toCamX(cx - dx),
        mirroredY: toCamY(cy - dy),
        pinchAperture: pinched ? 0.17 : 0.52,
        palmScale: 0.166 + depthDiff,
        rollRad: rot * 0.4,
        isRightHand: false
      });
      const rightLm = synthesizeHandLandmarks({
        mirroredX: toCamX(cx + dx),
        mirroredY: toCamY(cy + dy),
        pinchAperture: pinched ? 0.17 : 0.52,
        palmScale: 0.166 - depthDiff,
        rollRad: rot * 0.4,
        isRightHand: true
      });
      frames.push({
        t: tMs,
        landmarks: [leftLm, rightLm],
        handedness: [[{ categoryName: 'Right' }], [{ categoryName: 'Left' }]]
      });
    } else {
      const u = (sec - 6.0) / 2.6;
      const pinched = u > 0.18 && u < 0.84;
      const ph = Math.max(0, Math.min(1, (u - 0.18) / 0.66));
      const ease = 0.5 - 0.5 * Math.cos(ph * Math.PI);
      const vx = 0.77 - ease * 0.16;
      const vy = 0.39 + ease * 0.09;

      frames.push({
        t: tMs,
        landmarks: [
          synthesizeHandLandmarks({
            mirroredX: toCamX(vx),
            mirroredY: toCamY(vy),
            pinchAperture: pinched ? 0.17 : 0.53,
            palmScale: 0.170,
            rollRad: -ease * 0.08,
            isRightHand: true
          })
        ],
        handedness: [[{ categoryName: 'Left' }]]
      });
    }
  }

  return {
    name: 'Photo table demo',
    durationMs,
    frameCount: frames.length,
    isBuiltIn: true,
    frames
  };
}

// --- Three.js Renderer & Camera ---
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance'
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.04;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#161310');

// Subtle physical environment reflections for water, wet rock, glass, and satin prints
const pmremGenerator = new THREE.PMREMGenerator(renderer);
scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.28;

const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 60);
camera.position.set(0, 0.0, 6.35);

// Dedicated overhead lamp lighting for Light Table (toggled off on Floating Island which has its own Sun/Moon sky rig)
const tableLightRig = new THREE.Group();
tableLightRig.add(new THREE.HemisphereLight('#fff3e0', '#231c16', 1.15));
const overheadLamp = new THREE.DirectionalLight('#fff2dc', 1.35);
overheadLamp.position.set(1.8, 3.6, 5.8);
tableLightRig.add(overheadLamp);
const warmFill = new THREE.DirectionalLight('#ffd9a8', 0.45);
warmFill.position.set(-3.2, -1.5, 3.5);
tableLightRig.add(warmFill);
scene.add(tableLightRig);

// --- Pinch Input Layer, Warm Mirror Backdrop & Organic Fingertip Presence ---
const tracker = createPinchTracker({
  videoElement: videoEl,
  defaultClipBuilder: buildFloatingIslandDemoClip
});
tracker.attachPointerSurface(canvas);

const mirrorBackdrop = createHoloDeskBackdrop(scene, videoEl);
const handPresence = createOpticalHands3D(scene);

// --- Multi-Scene Host Registry ---
const sceneRegistry = new Map();
const sceneDemoClips = {
  'blown-glass': buildBlownGlassDemoClip(),
  'floating-island': buildFloatingIslandDemoClip(),
  'light-table': buildWarmPhotoDemoClip()
};

let activeScene = null;
let sceneReplayOverride = null; // Per-scene built-in clip playback

const blownGlassScene = createBlownGlassScene();
const floatingIslandScene = createFloatingIslandScene();
const lightTableScene = createLightTableScene();

sceneRegistry.set(blownGlassScene.id, blownGlassScene);
sceneRegistry.set(floatingIslandScene.id, floatingIslandScene);
sceneRegistry.set(lightTableScene.id, lightTableScene);

const appState = {
  mirrorBackdrop: false,
  inspect: false,
  sceneDemoPlaying: false,
  sceneDemoStartMs: 0
};

function updateCameraForActiveScene() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / Math.max(1, h);
  if (activeScene?.id === 'blown-glass') {
    const narrowPullback = camera.aspect < 1.25 ? (1.25 - camera.aspect) * 3.4 : 0;
    camera.position.z = 5.4 + narrowPullback;
  } else if (activeScene?.id === 'floating-island') {
    const narrowPullback = camera.aspect < 1.25 ? (1.25 - camera.aspect) * 3.8 : 0;
    camera.position.z = 5.85 + narrowPullback;
  } else {
    const narrowPullback = camera.aspect < 1.35 ? (1.35 - camera.aspect) * 5.4 : 0;
    camera.position.z = 6.35 + narrowPullback;
  }
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}

function activateSpatialScene(id) {
  const next = sceneRegistry.get(id);
  if (!next || next === activeScene) return;

  // Stop any running scene demo clip cleanly before switching worlds
  if (appState.sceneDemoPlaying) {
    appState.sceneDemoPlaying = false;
    tracker.setSyntheticHands(null);
  }
  if (tracker.getClipInfo().isReplaying) {
    tracker.toggleReplay(false);
  }

  if (activeScene) scene.remove(activeScene.root);
  activeScene = next;
  scene.add(activeScene.root);
  activeScene.setBackdropDimming?.(appState.mirrorBackdrop);

  tableLightRig.visible = activeScene.id === 'light-table';
  sceneBadgeTitle.textContent = activeScene.title;

  const isGlass = activeScene.id === 'blown-glass';
  const isIsland = activeScene.id === 'floating-island';
  const isTable = activeScene.id === 'light-table';

  btnFinish.hidden = !isGlass;
  btnUndo.hidden = !isGlass;
  btnTime.hidden = !isIsland;
  btnPhoto.hidden = !isTable;
  btnReset.textContent = isGlass
    ? blownGlassScene.strokes.length > 0
      ? 'Clear'
      : 'Starter'
    : isIsland
      ? 'Reset'
      : 'Tidy';

  document.querySelectorAll('.as-scene-tab').forEach((tab) => {
    const selected = tab.dataset.scene === id;
    tab.classList.toggle('active', selected);
    tab.setAttribute('aria-selected', String(selected));
  });

  updateCameraForActiveScene();
  syncChromeVisibility();
}

document.querySelectorAll('.as-scene-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    activateSpatialScene(tab.dataset.scene);
  });
});

window.addEventListener('resize', updateCameraForActiveScene);

// --- Controls & UI State ---
function syncChromeVisibility() {
  const { status } = tracker.getStatus();
  const isStreaming = status === 'streaming';
  const isDemo = appState.sceneDemoPlaying;

  if (isDemo) {
    statusPill.hidden = false;
    statusDot.dataset.state = 'replay';
    statusText.textContent = 'Playing demo';
  } else if (isStreaming) {
    statusPill.hidden = false;
    statusDot.dataset.state = 'streaming';
    statusText.textContent = 'Camera on';
  } else if (status === 'loading') {
    statusPill.hidden = false;
    statusDot.dataset.state = 'loading';
    statusText.textContent = 'Starting camera…';
  } else if (status === 'denied') {
    statusPill.hidden = false;
    statusDot.dataset.state = 'denied';
    statusText.textContent = 'Camera blocked';
  } else {
    statusPill.hidden = true;
  }

  btnCamera.textContent = isStreaming ? 'Camera on' : status === 'loading' ? 'Starting…' : 'Use camera';
  btnCamera.classList.toggle('is-live', isStreaming);
  btnCamera.disabled = status === 'loading';

  btnReplay.textContent = isDemo ? 'Stop demo' : 'Demo';
  btnReplay.classList.toggle('active', isDemo);

  const showPip = appState.inspect || (isStreaming && !appState.mirrorBackdrop);
  pipCard.hidden = !showPip;
  pipCard.classList.toggle('is-inspect', appState.inspect);
  pipHeader.hidden = !appState.inspect;
  inspectPill.hidden = !appState.inspect;

  if (isDemo) {
    hintEl.textContent = 'Watching hands-free gesture demo · Click Stop demo anytime';
  } else if (activeScene?.id === 'blown-glass') {
    hintEl.textContent = isStreaming
      ? 'Pinch 1 hand & sweep to sculpt glass ribbons · Pinch 2 hands to zoom & orbit 360°'
      : 'Click Use camera to sculpt in mid-air · Or drag to draw ribbons, Shift+drag to zoom & spin';
  } else if (activeScene?.id === 'floating-island') {
    hintEl.textContent = isStreaming
      ? 'Pinch the island to spin · Pinch the sun to change time · Pinch both hands to zoom'
      : 'Click Use camera to hold the island in air · Or drag to spin, drag the sun, Shift+drag to zoom';
  } else {
    hintEl.textContent = isStreaming
      ? 'Pinch with one hand to move a photo · Pinch with two hands to enlarge'
      : 'Click Use camera to pinch in the air · Or drag photos directly (Shift+drag to enlarge)';
  }
}

btnCamera.addEventListener('click', async () => {
  if (tracker.getStatus().status === 'streaming') {
    tracker.stopCamera();
  } else {
    if (appState.sceneDemoPlaying) {
      appState.sceneDemoPlaying = false;
      tracker.setSyntheticHands(null);
    }
    await tracker.startCamera();
  }
});

btnFinish.addEventListener('click', () => {
  if (activeScene?.id === 'blown-glass') {
    btnFinish.textContent = blownGlassScene.cycleFinish();
  }
});

btnUndo.addEventListener('click', () => {
  if (activeScene?.id === 'blown-glass') {
    const count = blownGlassScene.undoStroke();
    btnReset.textContent = count > 0 ? 'Clear' : 'Starter';
  }
});

btnTime.addEventListener('click', () => {
  if (activeScene?.id === 'floating-island') {
    const nextLabel = floatingIslandScene.cycleTimeOfDay();
    btnTime.textContent = nextLabel;
  }
});

btnBackdrop.addEventListener('click', () => {
  appState.mirrorBackdrop = !appState.mirrorBackdrop;
  btnBackdrop.classList.toggle('active', appState.mirrorBackdrop);
  mirrorBackdrop.setEnabled(appState.mirrorBackdrop);
  activeScene?.setBackdropDimming?.(appState.mirrorBackdrop);
  tracker.updateConfig({
    mappingMode: appState.mirrorBackdrop ? 'camera' : 'comfort'
  });
  syncChromeVisibility();
});

btnReset.addEventListener('click', () => {
  if (activeScene?.id === 'blown-glass') {
    const count = blownGlassScene.reset();
    btnReset.textContent = count > 0 ? 'Clear' : 'Starter';
  } else {
    activeScene?.reset?.();
    if (activeScene?.id === 'floating-island') {
      btnTime.textContent = floatingIslandScene.getTimeLabel();
    }
  }
});

btnReplay.addEventListener('click', () => {
  appState.sceneDemoPlaying = !appState.sceneDemoPlaying;
  if (appState.sceneDemoPlaying) {
    appState.sceneDemoStartMs = performance.now();
    sceneReplayOverride = sceneDemoClips[activeScene.id] || sceneDemoClips['blown-glass'];
    if (activeScene?.id === 'blown-glass') {
      blownGlassScene.restoreStarter();
      btnReset.textContent = 'Clear';
    } else {
      activeScene?.reset?.();
    }
  } else {
    tracker.setSyntheticHands(null);
  }
  syncChromeVisibility();
});

btnInspect.addEventListener('click', () => {
  appState.inspect = !appState.inspect;
  btnInspect.classList.toggle('active', appState.inspect);
  syncChromeVisibility();
});

// --- Photo Upload & Drag-and-Drop (for Light Table) ---
function loadPhotoFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  if (activeScene?.id !== 'light-table') {
    activateSpatialScene('light-table');
  }
  files.forEach((file) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      lightTableScene.addCustomPhoto(img, file.name);
      URL.revokeObjectURL(url);
    };
    img.src = url;
  });
}

btnPhoto.addEventListener('click', () => photoInput.click());
photoInput.addEventListener('change', (e) => {
  loadPhotoFiles(e.target.files);
  photoInput.value = '';
});

let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (e.dataTransfer?.types?.includes('Files')) {
    e.preventDefault();
    dragDepth++;
    dropVeil.hidden = false;
  }
});
window.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropVeil.hidden = true;
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropVeil.hidden = true;
  if (e.dataTransfer?.files?.length) loadPhotoFiles(e.dataTransfer.files);
});

window.addEventListener('keydown', (e) => {
  if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (e.key === '1') activateSpatialScene('light-table');
  else if (e.key === '2') activateSpatialScene('floating-island');
  else if (e.key === '3') activateSpatialScene('blown-glass');
  else if ((e.key === 'z' || e.key === 'Z') && activeScene?.id === 'blown-glass') btnUndo.click();
  else if (e.key === 'c' || e.key === 'C') btnCamera.click();
  else if (e.key === 'm' || e.key === 'M') btnBackdrop.click();
  else if (e.key === 'l' || e.key === 'L') btnReplay.click();
  else if (e.key === 'i' || e.key === 'I') btnInspect.click();
  else if (e.key === 'r' || e.key === 'R') btnReset.click();
});

tracker.on('status', syncChromeVisibility);
const requestedScene = new URLSearchParams(window.location.search).get('scene');
const initialScene = sceneRegistry.has(requestedScene) ? requestedScene : 'light-table';
activateSpatialScene(initialScene);
tracker.autoResumeIfPermitted();

// --- Corner Mirror Preview (Quiet by default; TAFFI CV overlay only when Inspect is on) ---
function renderMirrorPip(frame) {
  if (pipCard.hidden) return;
  const pw = pipCanvas.width;
  const ph = pipCanvas.height;

  pipCtx.fillStyle = '#14110e';
  pipCtx.fillRect(0, 0, pw, ph);

  const isStreaming = tracker.getStatus().status === 'streaming' && videoEl.readyState >= 2;
  if (isStreaming) {
    const vw = videoEl.videoWidth || 1280;
    const vh = videoEl.videoHeight || 720;
    const s = Math.max(pw / vw, ph / vh);
    const dw = vw * s;
    const dh = vh * s;
    pipCtx.save();
    pipCtx.translate(pw, 0);
    pipCtx.scale(-1, 1);
    pipCtx.drawImage(videoEl, (pw - dw) * 0.5, (ph - dh) * 0.5, dw, dh);
    pipCtx.restore();
  }

  if (!appState.inspect) {
    for (const hand of frame.hands) {
      if (!hand.active) continue;
      const fx = hand.cameraFocal.x * pw;
      const fy = hand.cameraFocal.y * ph;
      pipCtx.beginPath();
      pipCtx.arc(fx, fy, hand.isPinched ? 5.5 : 3.5, 0, Math.PI * 2);
      pipCtx.fillStyle = hand.isPinched ? '#f5bd6e' : 'rgba(250, 246, 239, 0.72)';
      pipCtx.fill();
    }
    return;
  }

  if (isStreaming) {
    pipCtx.fillStyle = 'rgba(14, 11, 9, 0.34)';
    pipCtx.fillRect(0, 0, pw, ph);
  }

  if (tracker.getConfig().mappingMode === 'comfort') {
    const b = frame.comfortBox;
    pipCtx.save();
    pipCtx.strokeStyle = 'rgba(245, 189, 110, 0.32)';
    pipCtx.setLineDash([4, 4]);
    pipCtx.strokeRect(b.minX * pw, b.minY * ph, (b.maxX - b.minX) * pw, (b.maxY - b.minY) * ph);
    pipCtx.restore();
  }

  for (const hand of frame.hands) {
    if (!hand.active) continue;
    const lms = hand.landmarks;
    if (hand.taffi) {
      pipCtx.save();
      pipCtx.beginPath();
      hand.taffi.polygon.forEach((pt, idx) => {
        if (idx === 0) pipCtx.moveTo(pt.x * pw, pt.y * ph);
        else pipCtx.lineTo(pt.x * pw, pt.y * ph);
      });
      pipCtx.closePath();
      pipCtx.fillStyle = hand.isPinched ? 'rgba(245, 189, 110, 0.3)' : 'rgba(250, 246, 239, 0.12)';
      pipCtx.fill();

      pipCtx.translate(hand.taffi.centroid.x * pw, hand.taffi.centroid.y * ph);
      pipCtx.rotate(hand.taffi.angle);
      pipCtx.beginPath();
      pipCtx.ellipse(
        0,
        0,
        Math.max(2.5, hand.taffi.rx * pw),
        Math.max(2.0, hand.taffi.ry * ph),
        0,
        0,
        Math.PI * 2
      );
      pipCtx.strokeStyle = hand.isPinched ? '#f5bd6e' : '#faf6ef';
      pipCtx.lineWidth = 1.6;
      pipCtx.stroke();
      pipCtx.restore();
    }

    pipCtx.save();
    pipCtx.strokeStyle = 'rgba(250, 246, 239, 0.42)';
    pipCtx.lineWidth = 1.1;
    for (const [a, b] of HAND_CONNECTIONS) {
      pipCtx.beginPath();
      pipCtx.moveTo(lms[a].x * pw, lms[a].y * ph);
      pipCtx.lineTo(lms[b].x * pw, lms[b].y * ph);
      pipCtx.stroke();
    }
    pipCtx.restore();
  }

  pipFps.textContent = `${frame.fps || 60} fps`;
  pipTitle.textContent = frame.source === 'webcam' ? 'TAFFI loop (live)' : 'TAFFI loop';
}

function updateInspectReadout(frame) {
  if (!appState.inspect) return;
  const h = frame.hands.find((hd) => hd.active);
  const ratio = h ? `d/L ${h.pinchRatio.toFixed(2)}` : 'd/L —';
  const theta = h?.taffi ? `θ ${Math.round((h.taffi.angle * 180) / Math.PI)}°` : 'θ —';
  const bi = frame.bimanual.active ? `zoom ${frame.bimanual.scale.toFixed(2)}×` : '1H / idle';
  inspectReadout.textContent = `${ratio} · ${theta} · ${bi}`;
}

// --- Main 60fps Loop ---
let prevMs = performance.now();

function animate(nowMs) {
  const dtSec = Math.min(0.1, Math.max(1 / 240, (nowMs - prevMs) * 0.001));
  prevMs = nowMs;
  const reducedMotion = reducedMotionQuery.matches;

  // Drive per-scene choreographed demo clip when Demo is active
  if (appState.sceneDemoPlaying && sceneReplayOverride?.frames?.length) {
    const elapsed = (nowMs - appState.sceneDemoStartMs) % Math.max(100, sceneReplayOverride.durationMs);
    const frames = sceneReplayOverride.frames;
    let chosen = frames[0];
    for (let i = 0; i < frames.length; i++) {
      if (frames[i].t <= elapsed) chosen = frames[i];
      else break;
    }
    tracker.setSyntheticHands({ landmarks: chosen.landmarks, handedness: chosen.handedness });
  }

  const frame = tracker.update(nowMs);
  const isStreaming = tracker.getStatus().status === 'streaming' && videoEl.readyState >= 2;

  mirrorBackdrop.update(camera, dtSec, isStreaming);

  let handHitPoints = [null, null];
  if (activeScene) {
    const res = activeScene.update(frame, dtSec, { camera, nowMs, reducedMotion });
    if (res?.handHitPoints) handHitPoints = res.handHitPoints;
    if (activeScene.id === 'floating-island') {
      const liveTimeLabel = floatingIslandScene.getTimeLabel();
      if (btnTime.textContent !== liveTimeLabel) btnTime.textContent = liveTimeLabel;
    } else if (activeScene.id === 'blown-glass') {
      const nextReset = blownGlassScene.strokes.length > 0 ? 'Clear' : 'Starter';
      if (btnReset.textContent !== nextReset) btnReset.textContent = nextReset;
    }
  }

  handPresence.update(frame, camera, dtSec, {
    inspect: appState.inspect,
    handHitPoints,
    reducedMotion
  });

  renderer.render(scene, camera);
  renderMirrorPip(frame);
  updateInspectReadout(frame);

  requestAnimationFrame(animate);
}

requestAnimationFrame(animate);

window.__airStage = {
  tracker,
  scene,
  camera,
  blownGlassScene,
  floatingIslandScene,
  lightTableScene,
  activateSpatialScene,
  appState
};

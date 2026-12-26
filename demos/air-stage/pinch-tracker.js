/**
 * Pinch Input Layer — Standalone Webcam Hand & Pinch Gesture Engine
 *
 * Inspired by:
 *   - Dr. Andrew D. Wilson (Microsoft Research, UIST 2006),
 *     "Robust computer vision-based detection of pinching for one and two-handed gesture input" (TAFFI)
 *   - Lahiru Priyadarshana Maramba (2009),
 *     "iDisplay: A Computer-Vision Based Solution to Retrofit Existing Flat Displays into Interactive Surfaces"
 *
 * Architecture:
 *   - Zero DOM/UI coupling: works identically with 2D Canvas, DOM UIs, or Three.js / WebGL rAF loops.
 *   - Dual consumption API:
 *       1. Frame-synced polling: `const frame = tracker.update(performance.now())`
 *       2. Event subscriptions: `tracker.on('pinchstart' | 'pinchmove' | 'pinchend' | 'bimanualstart' | 'bimanualmove' | 'bimanualend' | 'status' | 'clipchange', fn)`
 *   - Input sources through one unified pipeline:
 *       1. Live Webcam via MediaPipe HandLandmarker (2 hands, 21 landmarks, GPU w/ CPU fallback)
 *       2. Recorded Gesture Clip Replay (record real webcam landmark clips & loop hands-free while coding)
 *       3. Pointer + Shift-Drag Simulator (mouse drag = 1-hand pinch; Shift+drag = symmetric 2-hand pinch-to-zoom & rotate)
 */

const MEDIAPIPE_VISION_BUNDLE =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs';
const MEDIAPIPE_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm';
const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const CLIP_STORAGE_KEY = 'living_papers_pinch_clip_v1';

export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],         // Thumb
  [0, 5], [5, 6], [6, 7], [7, 8],         // Forefinger (Index)
  [0, 9], [9, 10], [10, 11], [11, 12],    // Middle
  [0, 13], [13, 14], [14, 15], [15, 16],  // Ring
  [0, 17], [17, 18], [18, 19], [19, 20],  // Pinky
  [5, 9], [9, 13], [13, 17]               // Palm arch
];

// Closed thumb-forefinger chain enclosing Andrew D. Wilson's UIST '06 TAFFI aperture loop
export const TAFFI_LOOP_INDICES = [1, 2, 3, 4, 8, 7, 6, 5];

export const DEFAULT_TRACKER_CONFIG = {
  closeRatio: 0.27,          // Schmitt-trigger engage threshold (d / L_palm)
  openRatio: 0.39,           // Schmitt-trigger release threshold (d / L_palm)
  mappingMode: 'comfort',    // 'comfort' | 'camera' | 'relative'
  comfortMarginX: 0.14,      // Horizontal padding trimmed from each side in 'comfort' mode
  comfortMarginY: 0.15,      // Vertical padding trimmed from top/bottom in 'comfort' mode
  comfortCenterY: 0.54,      // Slight downward bias so hands rest comfortably below eye level
  relativeGain: 1.35,        // Cursor movement multiplier in 'relative' clutch mode
  minCutoff: 1.45,           // 1-Euro filter minimum cutoff frequency (Hz) — lower = steadier hover
  beta: 0.05,                // 1-Euro filter speed coefficient — higher = snappier fast sweeps
  dCutoff: 1.0,              // 1-Euro derivative cutoff (Hz)
  thumbAnchorWeight: 0.72,   // Bias focal point toward stationary thumb pad to prevent index-closing aim jump
  occlusionCoastMs: 110,     // Grace period before dropping an active hand on transient motion blur
  pointerSimEnabled: true    // Allow pointer/Shift+drag simulation when webcam & clip replay are inactive
};

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function dist25D(a, b, zWeight = 0.38) {
  return Math.hypot(a.x - b.x, a.y - b.y, ((a.z || 0) - (b.z || 0)) * zWeight);
}

function wrapAngleDelta(delta) {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// --- 1-Euro Adaptive Low-Pass Filter (Casiez, Roussel & Vogel, CHI 2012) ---
class LowPassFilter {
  constructor() {
    this.s = 0;
    this.initialized = false;
  }

  filter(value, alpha) {
    if (!this.initialized) {
      this.initialized = true;
      this.s = value;
      return value;
    }
    this.s = alpha * value + (1 - alpha) * this.s;
    return this.s;
  }

  reset() {
    this.initialized = false;
  }
}

export class OneEuroFilter {
  constructor({ minCutoff = 1.45, beta = 0.05, dCutoff = 1.0 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xFilter = new LowPassFilter();
    this.dxFilter = new LowPassFilter();
    this.lastTime = null;
  }

  setParams({ minCutoff, beta, dCutoff }) {
    if (typeof minCutoff === 'number') this.minCutoff = minCutoff;
    if (typeof beta === 'number') this.beta = beta;
    if (typeof dCutoff === 'number') this.dCutoff = dCutoff;
  }

  alpha(cutoff, dt) {
    const tau = 1.0 / (2 * Math.PI * Math.max(0.05, cutoff));
    return 1.0 / (1.0 + tau / Math.max(1e-4, dt));
  }

  filter(value, timestampSec) {
    if (this.lastTime === null || timestampSec <= this.lastTime) {
      this.lastTime = timestampSec;
      return this.xFilter.filter(value, 1.0);
    }
    const dt = clamp(timestampSec - this.lastTime, 1 / 240, 0.12);
    this.lastTime = timestampSec;

    const prev = this.xFilter.initialized ? this.xFilter.s : value;
    const dx = (value - prev) / dt;
    const edx = this.dxFilter.filter(dx, this.alpha(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    return this.xFilter.filter(value, this.alpha(cutoff, dt));
  }

  reset() {
    this.lastTime = null;
    this.xFilter.reset();
    this.dxFilter.reset();
  }
}

/**
 * Computes Andrew D. Wilson's (UIST 2006) TAFFI closed-loop aperture geometry
 * from the thumb chain (1-2-3-4) and forefinger chain (8-7-6-5) in mirrored camera space [0..1].
 */
export function computeTaffiLoopGeometry(mirroredLandmarks) {
  const pts = TAFFI_LOOP_INDICES.map((idx) => mirroredLandmarks[idx]);
  const n = pts.length;

  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    cx += pts[i].x;
    cy += pts[i].y;
  }
  cx /= n;
  cy /= n;

  // Enclosed loop area via shoelace formula
  let twiceArea = 0;
  for (let i = 0; i < n; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % n];
    twiceArea += p0.x * p1.y - p1.x * p0.y;
  }
  const area = Math.abs(twiceArea) * 0.5;

  // 2x2 second-moment covariance matrix for oriented ellipse fitting
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = pts[i].x - cx;
    const dy = pts[i].y - cy;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  sxx /= n;
  syy /= n;
  sxy /= n;

  const trace = sxx + syy;
  const diff = sxx - syy;
  const disc = Math.sqrt(Math.max(0, diff * diff + 4 * sxy * sxy));
  const lambda1 = Math.max(1e-7, 0.5 * (trace + disc));
  const lambda2 = Math.max(1e-7, 0.5 * (trace - disc));

  return {
    centroid: { x: cx, y: cy },
    area,
    rx: Math.sqrt(lambda1) * 1.16,
    ry: Math.sqrt(lambda2) * 0.94,
    angle: 0.5 * Math.atan2(2 * sxy, diff),
    polygon: pts.map((p) => ({ x: p.x, y: p.y, z: p.z || 0 }))
  };
}

/**
 * Generates an articulated 21-landmark hand pose in unmirrored webcam coordinates
 * for pointer simulation and built-in demo gesture playback.
 */
export function synthesizeHandLandmarks({
  mirroredX,
  mirroredY,
  pinchAperture = 0.52, // d / L_palm ratio (~0.18 pinched, ~0.55 open)
  palmScale = 0.165,
  rollRad = 0,
  isRightHand = true
}) {
  // Remember: tracker mirrors raw x -> (1 - rawX), so unmirrored rawX = 1 - mirroredX
  const sideSign = isRightHand ? 1 : -1;
  const cosR = Math.cos(rollRad);
  const sinR = Math.sin(rollRad);

  function rot(lx, ly) {
    return {
      dx: lx * cosR - ly * sinR,
      dy: lx * sinR + ly * cosR
    };
  }

  // Build hand in mirrored space around desired thumb-biased focal point (mirroredX, mirroredY)
  const sep = clamp(pinchAperture, 0.12, 0.78) * palmScale;
  const thumbOffset = rot(-0.16 * sideSign * sep, 0.28 * sep);
  const indexOffset = rot(0.32 * sideSign * sep, -0.72 * sep);

  const thumbTip = { x: mirroredX + thumbOffset.dx, y: mirroredY + thumbOffset.dy, z: -0.02 };
  const indexTip = { x: mirroredX + indexOffset.dx, y: mirroredY + indexOffset.dy, z: -0.02 };

  const wristOff = rot(-0.18 * sideSign * palmScale, 0.96 * palmScale);
  const wrist = { x: mirroredX + wristOff.dx, y: mirroredY + wristOff.dy, z: 0.01 };

  const lmsMirrored = new Array(21);
  lmsMirrored[0] = wrist;

  // Thumb chain (1..4) arching around loop
  const t1 = rot(-0.34 * sideSign * palmScale, 0.68 * palmScale);
  const t2 = rot(-0.42 * sideSign * palmScale, 0.42 * palmScale);
  const t3 = rot(-0.32 * sideSign * palmScale, 0.20 * palmScale);
  lmsMirrored[1] = { x: mirroredX + t1.dx, y: mirroredY + t1.dy, z: -0.005 };
  lmsMirrored[2] = { x: mirroredX + t2.dx, y: mirroredY + t2.dy, z: -0.012 };
  lmsMirrored[3] = {
    x: 0.45 * (mirroredX + t3.dx) + 0.55 * thumbTip.x,
    y: 0.45 * (mirroredY + t3.dy) + 0.55 * thumbTip.y,
    z: -0.018
  };
  lmsMirrored[4] = thumbTip;

  // Index chain (5..8) arching over loop
  const idxMcp = rot(-0.08 * sideSign * palmScale, 0.08 * palmScale);
  const idxPip = rot(-0.02 * sideSign * palmScale, -0.26 * palmScale);
  lmsMirrored[5] = { x: mirroredX + idxMcp.dx, y: mirroredY + idxMcp.dy, z: 0 };
  lmsMirrored[6] = { x: mirroredX + idxPip.dx, y: mirroredY + idxPip.dy, z: -0.012 };
  lmsMirrored[7] = {
    x: 0.42 * lmsMirrored[6].x + 0.58 * indexTip.x,
    y: 0.42 * lmsMirrored[6].y + 0.58 * indexTip.y,
    z: -0.018
  };
  lmsMirrored[8] = indexTip;

  // Remaining fingers (middle 9..12, ring 13..16, pinky 17..20) fanned cleanly
  const fingerSpecs = [
    { baseIdx: 9, spread: 0.17, len: 1.02 },
    { baseIdx: 13, spread: 0.39, len: 0.94 },
    { baseIdx: 17, spread: 0.59, len: 0.80 }
  ];

  for (const f of fingerSpecs) {
    const mcp = rot(f.spread * sideSign * palmScale, 0.16 * palmScale);
    const pip = rot((f.spread + 0.06) * sideSign * palmScale, -0.22 * f.len * palmScale);
    const dip = rot((f.spread + 0.10) * sideSign * palmScale, -0.48 * f.len * palmScale);
    const tip = rot((f.spread + 0.12) * sideSign * palmScale, -0.68 * f.len * palmScale);
    lmsMirrored[f.baseIdx] = { x: mirroredX + mcp.dx, y: mirroredY + mcp.dy, z: 0.006 };
    lmsMirrored[f.baseIdx + 1] = { x: mirroredX + pip.dx, y: mirroredY + pip.dy, z: 0.004 };
    lmsMirrored[f.baseIdx + 2] = { x: mirroredX + dip.dx, y: mirroredY + dip.dy, z: 0.002 };
    lmsMirrored[f.baseIdx + 3] = { x: mirroredX + tip.dx, y: mirroredY + tip.dy, z: 0 };
  }

  // Convert back to raw unmirrored camera frame (x -> 1 - x) to match MediaPipe output contract
  return lmsMirrored.map((p) => ({
    x: 1.0 - p.x,
    y: p.y,
    z: p.z
  }));
}

/**
 * Generates a built-in 6.5-second realistic 1-hand -> 2-hand pinch-to-zoom & rotate demo clip
 * so developers can test replay & downstream Three.js scenes immediately before recording.
 */
function buildDefaultDemoClip() {
  const durationMs = 6400;
  const fps = 60;
  const totalFrames = Math.floor((durationMs / 1000) * fps);
  const frames = [];

  for (let i = 0; i <= totalFrames; i++) {
    const tMs = Math.round((i / fps) * 1000);
    const u = i / totalFrames; // 0..1

    if (u < 0.42) {
      // Phase 1: Single right hand hovers in, pinches, orbits a full loop back near center, and releases
      const p = u / 0.42;
      const pinched = p > 0.18 && p < 0.86;
      const aperture = pinched ? 0.18 : 0.52;
      const phase = clamp((p - 0.18) / 0.68, 0, 1);
      const angle = phase * Math.PI * 2;
      const radiusX = Math.sin(phase * Math.PI) * 0.11;
      const radiusY = Math.sin(phase * Math.PI) * 0.08;
      const mx = 0.50 + Math.cos(angle) * radiusX;
      const my = 0.51 + Math.sin(angle) * radiusY;
      frames.push({
        t: tMs,
        landmarks: [
          synthesizeHandLandmarks({
            mirroredX: mx,
            mirroredY: my,
            pinchAperture: aperture,
            palmScale: 0.168,
            rollRad: Math.sin(angle) * 0.22,
            isRightHand: true
          })
        ],
        handedness: [[{ categoryName: 'Left' }]] // unmirrored 'Left' -> mirrored 'Right'
      });
    } else {
      // Phase 2: Two hands enter, both pinch, expand apart (zoom in), rotate, then contract & release
      const p = (u - 0.42) / 0.58;
      const pinched = p > 0.15 && p < 0.86;
      const aperture = pinched ? 0.19 : 0.50;
      const phase = clamp((p - 0.15) / 0.71, 0, 1);
      const span = 0.12 + Math.sin(phase * Math.PI) * 0.13;
      const rot = Math.sin(phase * Math.PI * 1.25) * 0.36;
      const cx = 0.50 + Math.sin(phase * Math.PI * 2) * 0.03;
      const cy = 0.52;
      const dx = Math.cos(rot) * span;
      const dy = Math.sin(rot) * span;

      const leftHand = synthesizeHandLandmarks({
        mirroredX: cx - dx,
        mirroredY: cy - dy,
        pinchAperture: aperture,
        palmScale: 0.165 + Math.sin(phase * Math.PI) * 0.015,
        rollRad: rot * 0.5,
        isRightHand: false
      });
      const rightHand = synthesizeHandLandmarks({
        mirroredX: cx + dx,
        mirroredY: cy + dy,
        pinchAperture: aperture,
        palmScale: 0.165 - Math.sin(phase * Math.PI) * 0.012,
        rollRad: rot * 0.5,
        isRightHand: true
      });

      frames.push({
        t: tMs,
        landmarks: [leftHand, rightHand],
        handedness: [[{ categoryName: 'Right' }], [{ categoryName: 'Left' }]]
      });
    }
  }

  return {
    name: 'Built-in 1H + 2H Pinch Demo',
    durationMs,
    frameCount: frames.length,
    isBuiltIn: true,
    frames
  };
}

export function getComfortBoxBounds(config) {
  const mx = clamp(config.comfortMarginX, 0, 0.34);
  const my = clamp(config.comfortMarginY, 0, 0.34);
  const halfH = 0.5 - my;
  const cy = clamp(config.comfortCenterY, halfH, 1 - halfH);
  return {
    minX: mx,
    maxX: 1 - mx,
    minY: cy - halfH,
    maxY: cy + halfH
  };
}

function mapCameraPointToViewport(camX, camY, config) {
  if (config.mappingMode === 'camera') {
    return {
      x: clamp(camX, 0, 1),
      y: clamp(camY, 0, 1)
    };
  }
  const box = getComfortBoxBounds(config);
  const nx = (camX - box.minX) / Math.max(0.1, box.maxX - box.minX);
  const ny = (camY - box.minY) / Math.max(0.1, box.maxY - box.minY);
  return {
    x: clamp(nx, 0, 1),
    y: clamp(ny, 0, 1)
  };
}

class HandSlotState {
  constructor(slotId, config) {
    this.id = slotId;
    this.active = false;
    this.coasting = false;
    this.handedness = slotId === 0 ? 'Left' : 'Right';
    this.lastSeenSec = -100;

    this.landmarkFilters = [];
    this.palmFilter = null;
    this.ratioFilter = null;
    this.angleFilter = null;
    this.rebuildFilters(config);

    this.landmarks = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    this.palmScale = 0.165;
    this.pinchRatio = 1.0;
    this.prevPinchRatio = 1.0;
    this.pinchStrength = 0;

    this.isPinched = false;
    this.justPinched = false;
    this.justReleased = false;
    this.pinchStartTimeSec = 0;

    // Raw mirrored camera focal point [0..1]
    this.cameraFocal = { x: 0.5, y: 0.5 };
    this.prevCameraFocal = { x: 0.5, y: 0.5 };

    // Mapped screen/stage cursor: x,y in [0..1], z in [-1..1] (positive = closer to webcam)
    this.cursor = { x: slotId === 0 ? 0.38 : 0.62, y: 0.5, z: 0 };
    this.prevCursor = { x: slotId === 0 ? 0.38 : 0.62, y: 0.5, z: 0 };
    this.delta = { x: 0, y: 0, z: 0 };
    this.velocity = { x: 0, y: 0, z: 0 };

    // Ghost sensor preview position (useful in 'relative' clutch mode when hand moves unpinched)
    this.sensorPreview = { x: 0.5, y: 0.5 };

    this.twistAngle = 0;
    this.deltaTwist = 0;
    this.prevRawHandAngle = null;
    this.taffi = null;
  }

  rebuildFilters(config) {
    const filterOpts = {
      minCutoff: config.minCutoff,
      beta: config.beta,
      dCutoff: config.dCutoff
    };
    this.landmarkFilters = Array.from({ length: 21 }, () => ({
      x: new OneEuroFilter(filterOpts),
      y: new OneEuroFilter(filterOpts),
      z: new OneEuroFilter({ minCutoff: config.minCutoff * 0.8, beta: config.beta * 0.7, dCutoff: config.dCutoff })
    }));
    this.palmFilter = new OneEuroFilter({ minCutoff: 0.9, beta: 0.02, dCutoff: 1.0 });
    // Dedicated snappy aperture filter: steady while holding, ultra-low latency on rapid pinch taps
    this.ratioFilter = new OneEuroFilter({ minCutoff: 3.4, beta: 2.2, dCutoff: 1.2 });
    this.angleFilter = new OneEuroFilter({ minCutoff: config.minCutoff * 0.9, beta: config.beta * 0.8, dCutoff: 1.0 });
  }

  syncFilterParams(config) {
    for (let i = 0; i < 21; i++) {
      this.landmarkFilters[i].x.setParams(config);
      this.landmarkFilters[i].y.setParams(config);
      this.landmarkFilters[i].z.setParams({
        minCutoff: config.minCutoff * 0.8,
        beta: config.beta * 0.7,
        dCutoff: config.dCutoff
      });
    }
    this.angleFilter.setParams({
      minCutoff: config.minCutoff * 0.9,
      beta: config.beta * 0.8,
      dCutoff: 1.0
    });
  }

  clearEdges() {
    this.justPinched = false;
    this.justReleased = false;
    this.delta.x = 0;
    this.delta.y = 0;
    this.delta.z = 0;
    this.deltaTwist = 0;
  }

  deactivate() {
    const wasPinched = this.isPinched;
    this.active = false;
    this.coasting = false;
    this.isPinched = false;
    this.justPinched = false;
    this.justReleased = wasPinched;
    this.pinchStrength = 0;
    this.pinchRatio = 1.0;
    this.prevPinchRatio = 1.0;
    this.delta = { x: 0, y: 0, z: 0 };
    this.deltaTwist = 0;
    this.prevRawHandAngle = null;

    for (let i = 0; i < 21; i++) {
      this.landmarkFilters[i].x.reset();
      this.landmarkFilters[i].y.reset();
      this.landmarkFilters[i].z.reset();
    }
    this.palmFilter.reset();
    this.ratioFilter.reset();
    this.angleFilter.reset();
  }

  update(rawLandmarks, handednessLabel, nowSec, config) {
    const wasActive = this.active;
    const dt = wasActive && this.lastSeenSec > 0
      ? clamp(nowSec - this.lastSeenSec, 1 / 140, 0.12)
      : 1 / 60;

    this.active = true;
    this.coasting = false;
    this.lastSeenSec = nowSec;
    if (handednessLabel) this.handedness = handednessLabel;

    // 1. Filter all 21 landmarks in mirrored selfie coordinates
    for (let i = 0; i < 21; i++) {
      const raw = rawLandmarks[i];
      const mx = 1.0 - raw.x;
      const my = raw.y;
      const mz = raw.z || 0;
      this.landmarks[i].x = this.landmarkFilters[i].x.filter(mx, nowSec);
      this.landmarks[i].y = this.landmarkFilters[i].y.filter(my, nowSec);
      this.landmarks[i].z = this.landmarkFilters[i].z.filter(mz, nowSec);
    }

    // 2. Rotation-resilient anatomical palm reference length
    const L0 = this.landmarks[0];
    const L5 = this.landmarks[5];
    const L9 = this.landmarks[9];
    const L17 = this.landmarks[17];
    const rawPalm = Math.max(
      0.045,
      dist2D(L0, L9),
      dist2D(L0, L5),
      dist2D(L5, L17) * 1.28
    );
    this.palmScale = this.palmFilter.filter(rawPalm, nowSec);

    // Relative depth z in [-1..+1] derived from apparent palm size against neutral arm distance (~0.165)
    const nextDepthZ = clamp((this.palmScale - 0.165) / 0.095, -1, 1);

    // 3. Scale-invariant pinch aperture & Schmitt-trigger hysteresis
    //    Measure aperture directly from raw landmarks #4 and #8 (avoiding cascaded double-pole lag behind
    //    1.45 Hz cursor smoothing) and filter once through the dedicated fast aperture 1-Euro filter.
    const rawThumbTip = rawLandmarks[4];
    const rawIndexTip = rawLandmarks[8];
    const rawDist = dist25D(rawThumbTip, rawIndexTip, 0.36);
    const rawRatio = rawDist / Math.max(0.045, this.palmScale);

    const thumbTip = this.landmarks[4];
    const indexTip = this.landmarks[8];

    this.prevPinchRatio = wasActive ? this.pinchRatio : rawRatio;
    this.pinchRatio = this.ratioFilter.filter(rawRatio, nowSec);
    const ratioRate = (this.pinchRatio - this.prevPinchRatio) / dt; // negative while fingers are closing

    const closeSpan = Math.max(0.08, config.openRatio + 0.18 - (config.closeRatio - 0.08));
    this.pinchStrength = clamp(1.0 - (this.pinchRatio - (config.closeRatio - 0.08)) / closeSpan, 0, 1);

    this.justPinched = false;
    this.justReleased = false;
    const effectiveOpen = Math.max(config.closeRatio + 0.03, config.openRatio);

    if (!this.isPinched) {
      if (this.pinchRatio <= config.closeRatio) {
        this.isPinched = true;
        this.justPinched = true;
        this.pinchStartTimeSec = nowSec;
      }
    } else if (this.pinchRatio >= effectiveOpen) {
      this.isPinched = false;
      this.justReleased = true;
    }

    // 4. Thumb-weighted focal point + closing-axis stabilization (prevents cursor drop as forefinger closes)
    const wThumb = clamp(config.thumbAnchorWeight, 0.5, 0.9);
    let focalX = wThumb * thumbTip.x + (1 - wThumb) * indexTip.x;
    let focalY = wThumb * thumbTip.y + (1 - wThumb) * indexTip.y;

    if (wasActive && !this.isPinched && ratioRate < -0.35 && this.pinchRatio < effectiveOpen + 0.12) {
      // Dampen transient inward pull along the closing thumb-index vector right before clutch lock
      const damp = clamp((-ratioRate - 0.35) / 2.2, 0, 0.72);
      focalX = this.cameraFocal.x * damp + focalX * (1 - damp);
      focalY = this.cameraFocal.y * damp + focalY * (1 - damp);
    }

    this.prevCameraFocal.x = wasActive ? this.cameraFocal.x : focalX;
    this.prevCameraFocal.y = wasActive ? this.cameraFocal.y : focalY;
    this.cameraFocal.x = focalX;
    this.cameraFocal.y = focalY;

    // 5. Map camera focal point to screen/stage cursor according to active mapping mode
    const absMapped = mapCameraPointToViewport(focalX, focalY, config);
    this.sensorPreview.x = absMapped.x;
    this.sensorPreview.y = absMapped.y;

    this.prevCursor.x = wasActive ? this.cursor.x : absMapped.x;
    this.prevCursor.y = wasActive ? this.cursor.y : absMapped.y;
    this.prevCursor.z = wasActive ? this.cursor.z : nextDepthZ;

    if (config.mappingMode === 'relative') {
      if (this.isPinched && wasActive && !this.justPinched) {
        const dCamX = (this.cameraFocal.x - this.prevCameraFocal.x) * config.relativeGain;
        const dCamY = (this.cameraFocal.y - this.prevCameraFocal.y) * config.relativeGain;
        this.cursor.x = clamp(this.cursor.x + dCamX, 0, 1);
        this.cursor.y = clamp(this.cursor.y + dCamY, 0, 1);
      } else if (!wasActive && !this.isPinched) {
        // Keep persisted cursor where it was; only update depth lightly while pinched
      }
      if (this.isPinched) {
        this.cursor.z = nextDepthZ;
      }
    } else {
      this.cursor.x = absMapped.x;
      this.cursor.y = absMapped.y;
      this.cursor.z = nextDepthZ;
    }

    this.delta.x = wasActive ? this.cursor.x - this.prevCursor.x : 0;
    this.delta.y = wasActive ? this.cursor.y - this.prevCursor.y : 0;
    this.delta.z = wasActive ? this.cursor.z - this.prevCursor.z : 0;

    if (wasActive) {
      const vx = this.delta.x / dt;
      const vy = this.delta.y / dt;
      const vz = this.delta.z / dt;
      this.velocity.x = this.velocity.x * 0.6 + vx * 0.4;
      this.velocity.y = this.velocity.y * 0.6 + vy * 0.4;
      this.velocity.z = this.velocity.z * 0.6 + vz * 0.4;
    } else {
      this.velocity = { x: 0, y: 0, z: 0 };
    }

    // 6. Andrew D. Wilson's UIST '06 TAFFI loop geometry + unwrapped wrist-forefinger roll angle
    this.taffi = computeTaffiLoopGeometry(this.landmarks);

    const rawHandAngle = Math.atan2(L5.y - L0.y, L5.x - L0.x);
    if (this.prevRawHandAngle === null) {
      this.prevRawHandAngle = rawHandAngle;
      this.twistAngle = rawHandAngle;
      this.deltaTwist = 0;
    } else {
      const dAng = wrapAngleDelta(rawHandAngle - this.prevRawHandAngle);
      this.prevRawHandAngle = rawHandAngle;
      const prevFiltered = this.twistAngle;
      this.twistAngle = this.angleFilter.filter(this.twistAngle + dAng, nowSec);
      this.deltaTwist = clamp(this.twistAngle - prevFiltered, -0.25, 0.25);
    }
  }

  snapshot() {
    return {
      id: this.id,
      active: this.active,
      coasting: this.coasting,
      handedness: this.handedness,
      palmScale: this.palmScale,
      pinchRatio: this.pinchRatio,
      pinchStrength: this.pinchStrength,
      isPinched: this.isPinched,
      justPinched: this.justPinched,
      justReleased: this.justReleased,
      cameraFocal: { ...this.cameraFocal },
      sensorPreview: { ...this.sensorPreview },
      cursor: { ...this.cursor },
      delta: { ...this.delta },
      velocity: { ...this.velocity },
      twistAngle: this.twistAngle,
      deltaTwist: this.deltaTwist,
      taffi: this.taffi,
      landmarks: this.landmarks
    };
  }
}

/**
 * Reusable Unimanual <-> Bimanual Object Transform Controller.
 * Cleanly handles:
 *   - 1-hand grab (offset-preserving pan, optional twist, depth push/pull)
 *   - Seamless promotion to 2-hand bimanual pinch-to-zoom, 2D rotation & 3D depth tilt around pinch midpoint
 *   - Seamless demotion back to 1-hand carry when one hand releases first (zero coordinate snap!)
 *   - Inertial momentum glide when all hands release
 */
export function createPinchTransformTarget(initial = {}) {
  const bimanualAnywhere = initial.bimanualAnywhere ?? true;
  const defaults = {
    x: initial.x ?? 0.5,
    y: initial.y ?? 0.5,
    z: initial.z ?? 0,
    scale: initial.scale ?? 1.0,
    rotation: initial.rotation ?? 0,
    tiltX: initial.tiltX ?? 0,
    tiltY: initial.tiltY ?? 0,
    minScale: initial.minScale ?? 0.42,
    maxScale: initial.maxScale ?? 3.4
  };

  const state = {
    ...defaults,
    vx: 0,
    vy: 0,
    vRot: 0,
    mode: 'idle', // 'idle' | 'unimanual' | 'bimanual'
    activeHandId: null,
    grabOffset: { x: 0, y: 0, z: 0 }
  };

  function reset() {
    state.x = defaults.x;
    state.y = defaults.y;
    state.z = defaults.z;
    state.scale = defaults.scale;
    state.rotation = defaults.rotation;
    state.tiltX = defaults.tiltX;
    state.tiltY = defaults.tiltY;
    state.vx = 0;
    state.vy = 0;
    state.vRot = 0;
    state.mode = 'idle';
    state.activeHandId = null;
  }

  function anchorSingleHand(hand) {
    state.mode = 'unimanual';
    state.activeHandId = hand.id;
    state.grabOffset.x = state.x - hand.cursor.x;
    state.grabOffset.y = state.y - hand.cursor.y;
    state.grabOffset.z = state.z - hand.cursor.z;
    state.vx = 0;
    state.vy = 0;
    state.vRot = 0;
  }

  /**
   * @param {object} frame - Frame returned by `tracker.update(nowMs)`
   * @param {number} dtSec - Frame delta time in seconds
   * @param {(nx: number, ny: number, targetState: object) => boolean} hitTestFn - Checks if a newly pinched point hits target
   */
  function update(frame, dtSec, hitTestFn = () => true) {
    const dt = clamp(dtSec || 1 / 60, 1 / 240, 0.1);
    const { hands, bimanual } = frame;

    // 1. Bimanual promotion: engage when both hands pinch (anywhere in open air when bimanualAnywhere is true,
    //    or when hitting target in multi-object scenes)
    if (bimanual.active) {
      const canEngageBimanual =
        state.mode === 'bimanual' ||
        state.mode === 'unimanual' ||
        bimanualAnywhere ||
        (bimanual.justStarted &&
          (hitTestFn(bimanual.handA.x, bimanual.handA.y, state) ||
            hitTestFn(bimanual.handB.x, bimanual.handB.y, state) ||
            hitTestFn(bimanual.midpoint.x, bimanual.midpoint.y, state)));

      if (canEngageBimanual) {
        state.mode = 'bimanual';
        state.activeHandId = null;

        // Pivot zoom & rotation naturally around the bimanual pinch midpoint
        const ds = bimanual.deltaScale;
        const nextScale = clamp(state.scale * ds, state.minScale, state.maxScale);
        const appliedScaleRatio = nextScale / Math.max(1e-4, state.scale);
        const dRot = bimanual.deltaRoll;

        // Translate by midpoint movement, then scale & rotate offset from midpoint
        let rx = state.x + bimanual.deltaMidpoint.x - bimanual.midpoint.x;
        let ry = state.y + bimanual.deltaMidpoint.y - bimanual.midpoint.y;
        rx *= appliedScaleRatio;
        ry *= appliedScaleRatio;

        const cosR = Math.cos(dRot);
        const sinR = Math.sin(dRot);
        const rotX = rx * cosR - ry * sinR;
        const rotY = rx * sinR + ry * cosR;

        state.x = clamp(bimanual.midpoint.x + rotX, 0.06, 0.94);
        state.y = clamp(bimanual.midpoint.y + rotY, 0.08, 0.92);
        state.z = clamp(state.z + bimanual.deltaMidpoint.z * 0.85, -1, 1);
        state.scale = nextScale;
        state.rotation += dRot;
        state.tiltY = clamp(bimanual.depthTilt * 1.15, -0.65, 0.65);
        state.vx = 0;
        state.vy = 0;
        state.vRot = 0;
        return state;
      }
    }

    // 2. Bimanual -> Unimanual seamless demotion when one hand opens while the other remains pinched!
    if (state.mode === 'bimanual' && !bimanual.active) {
      const remaining = hands.find((h) => h.active && h.isPinched);
      if (remaining) {
        anchorSingleHand(remaining);
      } else {
        state.mode = 'idle';
      }
    }

    // 3. Unimanual grab start / continuation / inertial release
    if (state.mode === 'unimanual') {
      const holder = hands.find((h) => h.id === state.activeHandId && h.active && h.isPinched);
      if (holder) {
        state.x = clamp(holder.cursor.x + state.grabOffset.x, 0.06, 0.94);
        state.y = clamp(holder.cursor.y + state.grabOffset.y, 0.08, 0.92);
        state.z = clamp(holder.cursor.z + state.grabOffset.z, -1, 1);
        state.rotation += holder.deltaTwist * 0.42;
        state.tiltY += (0 - state.tiltY) * Math.min(1, dt * 6);
        state.vx = holder.velocity.x;
        state.vy = holder.velocity.y;
        state.vRot = (holder.deltaTwist / dt) * 0.22;
        return state;
      }
      // Holder just released -> transition to inertial coast
      state.mode = 'idle';
      state.activeHandId = null;
    }

    // Check if any hand newly pinched onto the target
    if (state.mode === 'idle') {
      for (const h of hands) {
        if (h.active && h.justPinched && hitTestFn(h.cursor.x, h.cursor.y, state)) {
          anchorSingleHand(h);
          return state;
        }
      }
    }

    // 4. Inertial glide & gentle tilt relaxation while idle
    const damping = Math.exp(-5.4 * dt);
    state.x = clamp(state.x + state.vx * dt, 0.08, 0.92);
    state.y = clamp(state.y + state.vy * dt, 0.10, 0.90);
    state.rotation += state.vRot * dt;
    state.vx *= damping;
    state.vy *= damping;
    state.vRot *= damping;
    state.tiltY *= Math.exp(-4.5 * dt);
    state.tiltX *= Math.exp(-4.5 * dt);
    if (Math.hypot(state.vx, state.vy) < 0.002) {
      state.vx = 0;
      state.vy = 0;
    }
    return state;
  }

  return { state, update, reset };
}

export function createPinchTracker({
  videoElement = null,
  config: initialConfig = {},
  defaultClipBuilder = null
} = {}) {
  const config = { ...DEFAULT_TRACKER_CONFIG, ...initialConfig };
  const video = videoElement || document.createElement('video');
  video.playsInline = true;
  video.muted = true;

  let handLandmarker = null;
  let stream = null;
  let cameraStatus = 'idle'; // 'idle' | 'loading' | 'streaming' | 'denied' | 'error'
  let statusMessage = 'Camera idle · Pointer sim ready';
  let delegateUsed = 'GPU';
  let lastVideoTime = -1;

  // FPS metering
  let fps = 0;
  let lastFrameMs = 0;

  // Event emitter registry
  const listeners = new Map();
  function on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(fn);
    return () => listeners.get(event)?.delete(fn);
  }
  function emit(event, payload) {
    const set = listeners.get(event);
    if (!set) return;
    set.forEach((fn) => {
      try {
        fn(payload);
      } catch (err) {
        console.error(`[PinchTracker] listener error on "${event}":`, err);
      }
    });
  }

  function updateStatus(nextStatus, message) {
    cameraStatus = nextStatus;
    statusMessage = message;
    emit('status', { status: cameraStatus, message: statusMessage, delegateUsed });
  }

  // Persistent hand slots
  const slots = [new HandSlotState(0, config), new HandSlotState(1, config)];

  // Bimanual state
  const bimanual = {
    active: false,
    justStarted: false,
    justEnded: false,
    handA: { x: 0.35, y: 0.5, z: 0 },
    handB: { x: 0.65, y: 0.5, z: 0 },
    cameraA: { x: 0.35, y: 0.5 },
    cameraB: { x: 0.65, y: 0.5 },
    midpoint: { x: 0.5, y: 0.5, z: 0 },
    prevMidpoint: { x: 0.5, y: 0.5, z: 0 },
    deltaMidpoint: { x: 0, y: 0, z: 0 },
    startDistance: 0.25,
    distance: 0.25,
    scale: 1,
    deltaScale: 1,
    roll: 0,
    deltaRoll: 0,
    totalRoll: 0,
    depthTilt: 0,
    deltaDepthTilt: 0
  };

  // --- Gesture Clip Recorder & Loop Replayer ---
  const fallbackClip = typeof defaultClipBuilder === 'function' ? defaultClipBuilder() : buildDefaultDemoClip();
  let savedClip = loadClipFromStorage() || fallbackClip;
  const recorder = {
    isRecording: false,
    isReplaying: false,
    recordStartMs: 0,
    maxRecordMs: 15000,
    buffer: [],
    replayStartMs: 0
  };

  function loadClipFromStorage() {
    try {
      const raw = localStorage.getItem(CLIP_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.frames) && parsed.frames.length > 2) {
        return parsed;
      }
    } catch {
      // Ignore storage access errors
    }
    return null;
  }

  function saveClipToStorage(clip) {
    try {
      localStorage.setItem(CLIP_STORAGE_KEY, JSON.stringify(clip));
    } catch {
      // Ignore quota errors
    }
  }

  function getClipInfo() {
    return {
      isRecording: recorder.isRecording,
      isReplaying: recorder.isReplaying,
      hasCustomClip: Boolean(savedClip && !savedClip.isBuiltIn),
      clipName: savedClip ? savedClip.name : 'None',
      durationMs: savedClip ? savedClip.durationMs : 0,
      frameCount: savedClip ? savedClip.frameCount : 0
    };
  }

  function startRecording() {
    if (cameraStatus !== 'streaming') return false;
    recorder.isReplaying = false;
    recorder.isRecording = true;
    recorder.recordStartMs = performance.now();
    recorder.buffer = [];
    emit('clipchange', getClipInfo());
    return true;
  }

  function stopRecording() {
    if (!recorder.isRecording) return getClipInfo();
    recorder.isRecording = false;
    if (recorder.buffer.length >= 4) {
      const durationMs = Math.max(100, recorder.buffer[recorder.buffer.length - 1].t);
      savedClip = {
        name: `Recorded Clip (${(durationMs / 1000).toFixed(1)}s)`,
        durationMs,
        frameCount: recorder.buffer.length,
        isBuiltIn: false,
        frames: recorder.buffer
      };
      saveClipToStorage(savedClip);
    }
    recorder.buffer = [];
    emit('clipchange', getClipInfo());
    return getClipInfo();
  }

  function toggleReplay(forceState) {
    const next = typeof forceState === 'boolean' ? forceState : !recorder.isReplaying;
    if (recorder.isRecording && next) {
      stopRecording();
    }
    recorder.isReplaying = next;
    recorder.replayStartMs = performance.now();
    slots[0].deactivate();
    slots[1].deactivate();
    bimanual.active = false;
    emit('clipchange', getClipInfo());
    return recorder.isReplaying;
  }

  // --- Pointer + Shift-Drag Simulator ---
  const pointerSim = {
    active: false,
    isDown: false,
    minHoldUntilMs: 0,
    bimanualMode: false,
    x: 0.52,
    y: 0.52,
    anchorX: 0.5,
    anchorY: 0.5,
    rollRad: 0,
    palmScale: 0.165,
    lastMoveMs: -10000
  };

  function attachPointerSurface(element) {
    if (!element) return () => {};

    const toNorm = (e) => {
      const rect = element.getBoundingClientRect();
      return {
        x: clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0.02, 0.98),
        y: clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0.02, 0.98)
      };
    };

    const onPointerDown = (e) => {
      if (e.button !== 0) return;
      if (!config.pointerSimEnabled || cameraStatus === 'streaming' || recorder.isReplaying) return;
      e.preventDefault();
      const pt = toNorm(e);
      pointerSim.active = true;
      pointerSim.isDown = true;
      pointerSim.minHoldUntilMs = performance.now() + 80;
      pointerSim.x = pt.x;
      pointerSim.y = pt.y;
      pointerSim.bimanualMode = Boolean(e.shiftKey);
      if (pointerSim.bimanualMode) {
        // Anchor symmetric twin hand across stage center (or slightly left of pointer)
        pointerSim.anchorX = clamp(0.5, 0.2, 0.8);
        pointerSim.anchorY = clamp(0.5, 0.2, 0.8);
        if (Math.hypot(pt.x - pointerSim.anchorX, pt.y - pointerSim.anchorY) < 0.05) {
          pointerSim.anchorX = clamp(pt.x - 0.12, 0.15, 0.85);
        }
      }
      pointerSim.lastMoveMs = performance.now();
      element.setPointerCapture?.(e.pointerId);
    };

    const onPointerMove = (e) => {
      if (!config.pointerSimEnabled || cameraStatus === 'streaming' || recorder.isReplaying) return;
      const pt = toNorm(e);
      pointerSim.active = true;
      pointerSim.x = pt.x;
      pointerSim.y = pt.y;
      if (pointerSim.isDown && e.shiftKey && !pointerSim.bimanualMode) {
        pointerSim.bimanualMode = true;
        pointerSim.anchorX = clamp(1.0 - pt.x, 0.15, 0.85);
        pointerSim.anchorY = clamp(1.0 - pt.y, 0.15, 0.85);
      } else if (pointerSim.isDown && !e.shiftKey && pointerSim.bimanualMode) {
        pointerSim.bimanualMode = false;
      }
      pointerSim.lastMoveMs = performance.now();
    };

    const onPointerUp = () => {
      pointerSim.isDown = false;
      pointerSim.bimanualMode = false;
    };

    const onPointerLeave = () => {
      if (!pointerSim.isDown) {
        pointerSim.active = false;
      }
    };

    const onWheel = (e) => {
      if (!config.pointerSimEnabled || cameraStatus === 'streaming' || recorder.isReplaying) return;
      e.preventDefault();
      pointerSim.active = true;
      pointerSim.lastMoveMs = performance.now();
      if (e.altKey) {
        pointerSim.rollRad = clamp(pointerSim.rollRad + e.deltaY * 0.004, -1.3, 1.3);
      } else {
        pointerSim.palmScale = clamp(pointerSim.palmScale - e.deltaY * 0.00018, 0.09, 0.25);
      }
    };

    element.addEventListener('pointerdown', onPointerDown);
    element.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    element.addEventListener('pointerleave', onPointerLeave);
    element.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      element.removeEventListener('pointerdown', onPointerDown);
      element.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      element.removeEventListener('pointerleave', onPointerLeave);
      element.removeEventListener('wheel', onWheel);
    };
  }

  // Inverse comfort mapping so pointer sim cursor aligns visually with user mouse pointer
  function viewportToMirroredCamera(vx, vy) {
    if (config.mappingMode === 'camera') {
      return { x: vx, y: vy };
    }
    const box = getComfortBoxBounds(config);
    return {
      x: box.minX + vx * (box.maxX - box.minX),
      y: box.minY + vy * (box.maxY - box.minY)
    };
  }

  // --- MediaPipe Model & Camera Management ---
  async function ensureModelLoaded() {
    if (handLandmarker) return handLandmarker;
    updateStatus('loading', 'Loading MediaPipe HandLandmarker…');

    const { FilesetResolver, HandLandmarker } = await import(MEDIAPIPE_VISION_BUNDLE);
    const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);

    try {
      delegateUsed = 'GPU';
      handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.52,
        minHandPresenceConfidence: 0.52,
        minTrackingConfidence: 0.5
      });
    } catch {
      delegateUsed = 'CPU';
      handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.48
      });
    }
    return handLandmarker;
  }

  async function startCamera() {
    if (cameraStatus === 'loading') return false;
    if (stream && cameraStatus === 'streaming') return true;

    if (!navigator.mediaDevices?.getUserMedia) {
      updateStatus('error', 'Webcam API unavailable — pointer sim & clip replay ready');
      return false;
    }

    try {
      recorder.isReplaying = false;
      emit('clipchange', getClipInfo());
      updateStatus('loading', 'Starting webcam…');

      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: 'user'
        },
        audio: false
      });

      stream = mediaStream;
      video.srcObject = mediaStream;
      await new Promise((resolve) => {
        if (video.readyState >= 2) {
          resolve();
          return;
        }
        video.onloadeddata = () => resolve();
      });
      await video.play().catch(() => {});

      await ensureModelLoaded();
      lastVideoTime = -1;
      slots[0].deactivate();
      slots[1].deactivate();
      updateStatus('streaming', 'Webcam live · 1H grab, 2H zoom');
      return true;
    } catch (err) {
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
        stream = null;
      }
      const isDenied = err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError');
      if (isDenied) {
        updateStatus('denied', 'Camera permission blocked — allow camera or use pointer / replay');
      } else {
        updateStatus('error', 'No webcam available — pointer sim & clip replay ready');
      }
      return false;
    }
  }

  function stopCamera() {
    if (recorder.isRecording) {
      stopRecording();
    }
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    video.srcObject = null;
    slots[0].deactivate();
    slots[1].deactivate();
    bimanual.active = false;
    updateStatus('idle', 'Camera paused · Pointer sim ready');
  }

  async function autoResumeIfPermitted() {
    if (!navigator.permissions?.query) return false;
    try {
      const perm = await navigator.permissions.query({ name: 'camera' });
      if (perm.state === 'granted') {
        return await startCamera();
      }
    } catch {
      // Browsers that don't support 'camera' in permissions.query quietly stay idle until button click
    }
    return false;
  }

  // --- Slot Assignment & Bimanual Gesture Solver ---
  function assignDetections(landmarksList, handednessList, nowSec) {
    slots[0].clearEdges();
    slots[1].clearEdges();

    const detections = (landmarksList || []).slice(0, 2).map((lms, idx) => {
      const rawCat = handednessList?.[idx]?.[0]?.categoryName || '';
      const userHandedness = rawCat === 'Left' ? 'Right' : rawCat === 'Right' ? 'Left' : '';
      return {
        landmarks: lms,
        handedness: userHandedness,
        mirroredWrist: { x: 1.0 - lms[0].x, y: lms[0].y }
      };
    });

    const updated = [false, false];

    if (detections.length === 2) {
      const costDirect =
        (slots[0].active ? dist2D(detections[0].mirroredWrist, slots[0].landmarks[0]) : detections[0].mirroredWrist.x) +
        (slots[1].active ? dist2D(detections[1].mirroredWrist, slots[1].landmarks[0]) : 1 - detections[1].mirroredWrist.x);
      const costSwap =
        (slots[0].active ? dist2D(detections[1].mirroredWrist, slots[0].landmarks[0]) : detections[1].mirroredWrist.x) +
        (slots[1].active ? dist2D(detections[0].mirroredWrist, slots[1].landmarks[0]) : 1 - detections[0].mirroredWrist.x);

      if (costDirect <= costSwap) {
        slots[0].update(detections[0].landmarks, detections[0].handedness || 'Left', nowSec, config);
        slots[1].update(detections[1].landmarks, detections[1].handedness || 'Right', nowSec, config);
      } else {
        slots[0].update(detections[1].landmarks, detections[1].handedness || 'Left', nowSec, config);
        slots[1].update(detections[0].landmarks, detections[0].handedness || 'Right', nowSec, config);
      }
      updated[0] = true;
      updated[1] = true;
    } else if (detections.length === 1) {
      const det = detections[0];
      let target = 0;
      if (slots[0].active && slots[1].active) {
        target =
          dist2D(det.mirroredWrist, slots[0].landmarks[0]) <= dist2D(det.mirroredWrist, slots[1].landmarks[0])
            ? 0
            : 1;
      } else if (slots[0].active) {
        target = dist2D(det.mirroredWrist, slots[0].landmarks[0]) < 0.36 ? 0 : 1;
      } else if (slots[1].active) {
        target = dist2D(det.mirroredWrist, slots[1].landmarks[0]) < 0.36 ? 1 : 0;
      } else {
        target = det.handedness === 'Right' ? 1 : 0;
      }
      slots[target].update(det.landmarks, det.handedness || (target === 0 ? 'Left' : 'Right'), nowSec, config);
      updated[target] = true;
    }

    const coastSec = Math.max(0, config.occlusionCoastMs) * 0.001;
    for (let s = 0; s < 2; s++) {
      if (!updated[s] && slots[s].active) {
        if (nowSec - slots[s].lastSeenSec <= coastSec) {
          slots[s].coasting = true;
        } else {
          slots[s].deactivate();
        }
      }
    }
  }

  function solveBimanual() {
    bimanual.justStarted = false;
    bimanual.justEnded = false;
    bimanual.deltaScale = 1;
    bimanual.deltaMidpoint = { x: 0, y: 0, z: 0 };
    bimanual.deltaRoll = 0;
    bimanual.deltaDepthTilt = 0;

    const bothPinched = slots[0].active && slots[1].active && slots[0].isPinched && slots[1].isPinched;
    if (!bothPinched) {
      if (bimanual.active) {
        bimanual.active = false;
        bimanual.justEnded = true;
      }
      return;
    }

    const pA = slots[0].cursor;
    const pB = slots[1].cursor;
    const bx = pB.x - pA.x;
    const by = pB.y - pA.y;
    const bz = pB.z - pA.z;

    const dist = Math.max(0.035, Math.hypot(bx, by));
    const mid = {
      x: 0.5 * (pA.x + pB.x),
      y: 0.5 * (pA.y + pB.y),
      z: 0.5 * (pA.z + pB.z)
    };
    const roll = Math.atan2(by, bx);
    const depthTilt = Math.atan2(bz * 0.45, Math.max(0.12, dist));

    bimanual.handA = { ...pA };
    bimanual.handB = { ...pB };
    bimanual.cameraA = { ...slots[0].cameraFocal };
    bimanual.cameraB = { ...slots[1].cameraFocal };

    if (!bimanual.active) {
      bimanual.active = true;
      bimanual.justStarted = true;
      bimanual.startDistance = dist;
      bimanual.distance = dist;
      bimanual.scale = 1;
      bimanual.midpoint = { ...mid };
      bimanual.prevMidpoint = { ...mid };
      bimanual.roll = roll;
      bimanual.totalRoll = 0;
      bimanual.depthTilt = depthTilt;
      return;
    }

    const prevDist = bimanual.distance;
    bimanual.distance = dist;
    bimanual.scale = dist / Math.max(0.035, bimanual.startDistance);
    bimanual.deltaScale = clamp(dist / Math.max(0.035, prevDist), 0.84, 1.2);

    bimanual.prevMidpoint = { ...bimanual.midpoint };
    bimanual.midpoint = { ...mid };
    bimanual.deltaMidpoint = {
      x: mid.x - bimanual.prevMidpoint.x,
      y: mid.y - bimanual.prevMidpoint.y,
      z: mid.z - bimanual.prevMidpoint.z
    };

    const dRoll = clamp(wrapAngleDelta(roll - bimanual.roll), -0.28, 0.28);
    bimanual.roll = roll;
    bimanual.deltaRoll = dRoll;
    bimanual.totalRoll += dRoll;

    const dTilt = clamp(depthTilt - bimanual.depthTilt, -0.2, 0.2);
    bimanual.depthTilt = depthTilt;
    bimanual.deltaDepthTilt = dTilt;
  }

  function dispatchGestureEvents(frame) {
    for (const h of frame.hands) {
      if (h.justPinched) emit('pinchstart', { hand: h, frame });
      else if (h.isPinched && (Math.abs(h.delta.x) + Math.abs(h.delta.y) + Math.abs(h.delta.z) > 1e-5)) {
        emit('pinchmove', { hand: h, frame });
      }
      if (h.justReleased) emit('pinchend', { hand: h, frame });
    }

    if (frame.bimanual.justStarted) {
      emit('bimanualstart', { bimanual: frame.bimanual, frame });
    } else if (frame.bimanual.active) {
      const moved =
        Math.abs(frame.bimanual.deltaScale - 1) > 1e-4 ||
        Math.abs(frame.bimanual.deltaRoll) > 1e-4 ||
        Math.abs(frame.bimanual.deltaMidpoint.x) + Math.abs(frame.bimanual.deltaMidpoint.y) > 1e-5;
      if (moved) emit('bimanualmove', { bimanual: frame.bimanual, frame });
    } else if (frame.bimanual.justEnded) {
      emit('bimanualend', { bimanual: frame.bimanual, frame });
    }
  }

  let syntheticOverride = null;

  function update(nowMs = performance.now()) {
    const nowSec = nowMs * 0.001;
    if (lastFrameMs > 0 && nowMs > lastFrameMs) {
      const instFps = 1000 / (nowMs - lastFrameMs);
      fps = fps === 0 ? instFps : fps * 0.88 + instFps * 0.12;
    }
    lastFrameMs = nowMs;

    let source = 'idle';

    if (syntheticOverride) {
      source = 'synthetic';
      assignDetections(syntheticOverride.landmarks, syntheticOverride.handedness, nowSec);
      solveBimanual();
    } else if (recorder.isReplaying && savedClip?.frames?.length) {
      source = 'replay';
      const elapsed = (nowMs - recorder.replayStartMs) % Math.max(100, savedClip.durationMs);
      // Binary/linear scan for current clip frame
      const frames = savedClip.frames;
      let chosen = frames[0];
      for (let i = 0; i < frames.length; i++) {
        if (frames[i].t <= elapsed) chosen = frames[i];
        else break;
      }
      assignDetections(chosen.landmarks, chosen.handedness, nowSec);
      solveBimanual();
    } else if (cameraStatus === 'streaming' && handLandmarker && video.readyState >= 2) {
      source = 'webcam';
      if (video.currentTime !== lastVideoTime) {
        lastVideoTime = video.currentTime;
        const result = handLandmarker.detectForVideo(video, nowMs);
        const lms = result.landmarks || [];
        const hds = result.handednesses || result.handedness || [];

        if (recorder.isRecording) {
          const recElapsed = Math.round(nowMs - recorder.recordStartMs);
          recorder.buffer.push({
            t: recElapsed,
            landmarks: lms.map((hand) =>
              hand.map((pt) => ({
                x: Number(pt.x.toFixed(4)),
                y: Number(pt.y.toFixed(4)),
                z: Number((pt.z || 0).toFixed(4))
              }))
            ),
            handedness: hds.map((h) => [{ categoryName: h?.[0]?.categoryName || '' }])
          });
          if (recElapsed >= recorder.maxRecordMs) {
            stopRecording();
          }
        }

        assignDetections(lms, hds, nowSec);
        solveBimanual();
      } else {
        // High-refresh monitor tick between webcam frames: clear single-frame edges so events fire once
        slots[0].clearEdges();
        slots[1].clearEdges();
        bimanual.justStarted = false;
        bimanual.justEnded = false;
        bimanual.deltaScale = 1;
        bimanual.deltaMidpoint = { x: 0, y: 0, z: 0 };
        bimanual.deltaRoll = 0;
        bimanual.deltaDepthTilt = 0;
      }
    } else if (config.pointerSimEnabled && pointerSim.active) {
      source = 'pointer';
      const camPt = viewportToMirroredCamera(pointerSim.x, pointerSim.y);
      const isPinchDown = pointerSim.isDown || nowMs < pointerSim.minHoldUntilMs;
      const aperture = isPinchDown ? Math.min(0.16, config.closeRatio * 0.65) : Math.max(0.52, config.openRatio + 0.14);

      if (isPinchDown && pointerSim.bimanualMode) {
        const dx = pointerSim.x - pointerSim.anchorX;
        const dy = pointerSim.y - pointerSim.anchorY;
        const twinVx = clamp(pointerSim.anchorX - dx, 0.03, 0.97);
        const twinVy = clamp(pointerSim.anchorY - dy, 0.03, 0.97);
        const camTwin = viewportToMirroredCamera(twinVx, twinVy);

        const leftLm = synthesizeHandLandmarks({
          mirroredX: camTwin.x,
          mirroredY: camTwin.y,
          pinchAperture: aperture,
          palmScale: pointerSim.palmScale,
          rollRad: pointerSim.rollRad,
          isRightHand: false
        });
        const rightLm = synthesizeHandLandmarks({
          mirroredX: camPt.x,
          mirroredY: camPt.y,
          pinchAperture: aperture,
          palmScale: pointerSim.palmScale,
          rollRad: pointerSim.rollRad,
          isRightHand: true
        });
        assignDetections(
          [leftLm, rightLm],
          [[{ categoryName: 'Right' }], [{ categoryName: 'Left' }]],
          nowSec
        );
      } else {
        const singleLm = synthesizeHandLandmarks({
          mirroredX: camPt.x,
          mirroredY: camPt.y,
          pinchAperture: aperture,
          palmScale: pointerSim.palmScale,
          rollRad: pointerSim.rollRad,
          isRightHand: true
        });
        assignDetections([singleLm], [[{ categoryName: 'Left' }]], nowSec);
      }
      solveBimanual();
    } else {
      slots[0].clearEdges();
      slots[1].clearEdges();
      if (slots[0].active) slots[0].deactivate();
      if (slots[1].active) slots[1].deactivate();
      if (bimanual.active) {
        bimanual.active = false;
        bimanual.justEnded = true;
      } else {
        bimanual.justEnded = false;
      }
    }

    const frame = {
      timestamp: nowMs,
      fps: Math.round(fps),
      source,
      cameraStatus,
      hands: [slots[0].snapshot(), slots[1].snapshot()],
      activeHandCount: (slots[0].active ? 1 : 0) + (slots[1].active ? 1 : 0),
      pinchedHandCount:
        (slots[0].active && slots[0].isPinched ? 1 : 0) +
        (slots[1].active && slots[1].isPinched ? 1 : 0),
      bimanual: {
        ...bimanual,
        handA: { ...bimanual.handA },
        handB: { ...bimanual.handB },
        cameraA: { ...bimanual.cameraA },
        cameraB: { ...bimanual.cameraB },
        midpoint: { ...bimanual.midpoint },
        deltaMidpoint: { ...bimanual.deltaMidpoint }
      },
      comfortBox: getComfortBoxBounds(config)
    };

    dispatchGestureEvents(frame);
    return frame;
  }

  function updateConfig(partial = {}) {
    Object.assign(config, partial);
    if (config.openRatio <= config.closeRatio + 0.02) {
      config.openRatio = Number((config.closeRatio + 0.04).toFixed(2));
    }
    slots[0].syncFilterParams(config);
    slots[1].syncFilterParams(config);
    return { ...config };
  }

  return {
    videoElement: video,
    startCamera,
    stopCamera,
    autoResumeIfPermitted,
    attachPointerSurface,
    update,
    on,
    getConfig: () => ({ ...config }),
    updateConfig,
    getStatus: () => ({ status: cameraStatus, message: statusMessage, delegateUsed }),
    // Clip recorder & replay controls
    startRecording,
    stopRecording,
    toggleReplay,
    getClipInfo,
    // Programmatic/test injection hook
    setSyntheticHands(payload) {
      syntheticOverride = payload;
      if (!payload) {
        slots[0].deactivate();
        slots[1].deactivate();
        bimanual.active = false;
      }
    }
  };
}

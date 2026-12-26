import {
  HAND_CONNECTIONS,
  createPinchTracker,
  createPinchTransformTarget
} from './pinch-tracker.js';

const stageCanvas = document.getElementById('stage');
const ctx = stageCanvas.getContext('2d');

const pipCard = document.getElementById('pip-card');
const pipCanvas = document.getElementById('pip-canvas');
const pipCtx = pipCanvas.getContext('2d');
const pipTitle = document.getElementById('pip-title');
const pipFps = document.getElementById('pip-fps');

const videoEl = document.getElementById('webcam');
const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');
const hintEl = document.getElementById('hint');

const btnCamera = document.getElementById('btn-camera');
const btnView = document.getElementById('btn-view');
const btnMode = document.getElementById('btn-mode');
const btnRecord = document.getElementById('btn-record');
const btnReplay = document.getElementById('btn-replay');
const btnTune = document.getElementById('btn-tune');
const btnReset = document.getElementById('btn-reset');
const tuningDrawer = document.getElementById('tuning-drawer');
const btnCloseDrawer = document.getElementById('btn-close-drawer');

const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

// --- Initialize Standalone Pinch Input Engine ---
const tracker = createPinchTracker({ videoElement: videoEl });
tracker.attachPointerSurface(stageCanvas);

// Transformable 2D Spatial Specimen Card (uses the exact reusable controller future 3D objects can use)
const specimen = createPinchTransformTarget({
  x: 0.5,
  y: 0.5,
  z: 0,
  scale: 1.0,
  rotation: 0,
  minScale: 0.45,
  maxScale: 3.2
});

// Separate discrete Air-Tap Target Disc to test stationary pinch-click accuracy (zero index-close drift)
const tapTarget = {
  nx: 0.16,
  ny: 0.24,
  radiusPx: 34,
  count: 0,
  pulse: 0
};

const VIEW_MODES = ['pip', 'backdrop', 'hidden'];
const VIEW_LABELS = { pip: 'View: PIP', backdrop: 'View: Backdrop', hidden: 'View: Hidden' };

const MAPPING_MODES = ['comfort', 'camera', 'relative'];
const MAPPING_LABELS = {
  comfort: 'Map: Comfort',
  camera: 'Map: 1:1 Cam',
  relative: 'Map: Relative'
};

const uiState = {
  viewIndex: 0,
  viewMode: 'pip',
  mappingIndex: 0,
  lastEventLabel: 'waiting',
  ripples: []
};

let viewW = window.innerWidth;
let viewH = window.innerHeight;
let dpr = 1;

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  viewW = window.innerWidth;
  viewH = window.innerHeight;
  stageCanvas.width = Math.floor(viewW * dpr);
  stageCanvas.height = Math.floor(viewH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

window.addEventListener('resize', resize);
resize();

// --- Hit-testing for Specimen Card & Discrete Tap Target ---
function getCardBaseSize() {
  const baseW = Math.min(340, Math.max(230, viewW * 0.26));
  const baseH = baseW * 0.66;
  return { baseW, baseH };
}

function hitTestTapTarget(nx, ny) {
  const px = nx * viewW;
  const py = ny * viewH;
  const tx = tapTarget.nx * viewW;
  const ty = tapTarget.ny * viewH;
  return Math.hypot(px - tx, py - ty) <= tapTarget.radiusPx + 10;
}

function hitTestSpecimenCard(nx, ny, cardState) {
  if (hitTestTapTarget(nx, ny)) return false;
  const { baseW, baseH } = getCardBaseSize();
  const cx = cardState.x * viewW;
  const cy = cardState.y * viewH;
  const dx = nx * viewW - cx;
  const dy = ny * viewH - cy;
  const cosR = Math.cos(-cardState.rotation);
  const sinR = Math.sin(-cardState.rotation);
  const lx = (dx * cosR - dy * sinR) / cardState.scale;
  const ly = (dx * sinR + dy * cosR) / cardState.scale;
  const pad = 18;
  return Math.abs(lx) <= baseW * 0.5 + pad && Math.abs(ly) <= baseH * 0.5 + pad;
}

// --- Event Subscriptions from PinchTracker ---
function spawnRipple(nx, ny, color, inward = false) {
  if (reducedMotionQuery.matches) return;
  uiState.ripples.push({
    x: nx * viewW,
    y: ny * viewH,
    color,
    inward,
    age: 0,
    duration: 0.38
  });
}

tracker.on('pinchstart', ({ hand }) => {
  uiState.lastEventLabel = `pinchstart (${hand.handedness})`;
  spawnRipple(hand.cursor.x, hand.cursor.y, '#efb35b', false);

  if (hitTestTapTarget(hand.cursor.x, hand.cursor.y)) {
    tapTarget.count += 1;
    tapTarget.pulse = 1.0;
    uiState.lastEventLabel = `air-tap #${tapTarget.count}`;
  }
});

tracker.on('pinchend', ({ hand }) => {
  uiState.lastEventLabel = `pinchend (${hand.handedness})`;
  spawnRipple(hand.cursor.x, hand.cursor.y, hand.id === 0 ? '#4fd1d9' : '#a58cf5', true);
});

tracker.on('bimanualstart', () => {
  uiState.lastEventLabel = 'bimanualstart (2H lock)';
});

tracker.on('bimanualmove', ({ bimanual }) => {
  const deg = Math.round((bimanual.totalRoll * 180) / Math.PI);
  uiState.lastEventLabel = `2H ${bimanual.scale.toFixed(2)}× · ${deg >= 0 ? '+' : ''}${deg}°`;
});

tracker.on('bimanualend', () => {
  uiState.lastEventLabel = 'bimanualend';
});

function syncStatusChrome() {
  const { status, message } = tracker.getStatus();
  const clip = tracker.getClipInfo();

  if (clip.isReplaying) {
    statusDot.dataset.state = 'replay';
    statusText.textContent = `Looping: ${clip.clipName}`;
  } else {
    statusDot.dataset.state = status;
    statusText.textContent = message;
  }

  const isLive = status === 'streaming';
  btnCamera.textContent = isLive ? 'Stop camera' : status === 'loading' ? 'Starting…' : 'Start camera';
  btnCamera.classList.toggle('is-live', isLive);
  btnCamera.disabled = status === 'loading';

  btnRecord.disabled = !isLive;
  btnRecord.textContent = clip.isRecording ? 'Stop rec' : 'Record clip';
  btnRecord.classList.toggle('is-recording', clip.isRecording);

  btnReplay.textContent = clip.isReplaying
    ? 'Stop replay'
    : clip.hasCustomClip
      ? 'Replay clip'
      : 'Replay demo';
  btnReplay.classList.toggle('active', clip.isReplaying);

  if (clip.isReplaying) {
    hintEl.textContent = 'Replaying gesture stream hands-free · Adjust Tune sliders live or click Stop replay';
  } else if (isLive) {
    hintEl.textContent = 'Pinch 1 hand to grab specimen or tap disc · Pinch 2 hands to zoom, rotate & tilt';
  } else {
    hintEl.textContent = 'Start camera to pinch in air · Or drag with mouse (hold Shift to simulate 2-hand pinch-zoom)';
  }
}

tracker.on('status', syncStatusChrome);
tracker.on('clipchange', syncStatusChrome);

// --- Toolbar & Keyboard Controls ---
btnCamera.addEventListener('click', async () => {
  const { status } = tracker.getStatus();
  if (status === 'streaming') {
    tracker.stopCamera();
  } else {
    await tracker.startCamera();
  }
});

function cycleViewMode() {
  uiState.viewIndex = (uiState.viewIndex + 1) % VIEW_MODES.length;
  uiState.viewMode = VIEW_MODES[uiState.viewIndex];
  btnView.textContent = VIEW_LABELS[uiState.viewMode];
  pipCard.hidden = uiState.viewMode !== 'pip';
}
btnView.addEventListener('click', cycleViewMode);

function cycleMappingMode() {
  uiState.mappingIndex = (uiState.mappingIndex + 1) % MAPPING_MODES.length;
  const mode = MAPPING_MODES[uiState.mappingIndex];
  tracker.updateConfig({ mappingMode: mode });
  btnMode.textContent = MAPPING_LABELS[mode];
}
btnMode.addEventListener('click', cycleMappingMode);

btnRecord.addEventListener('click', () => {
  const clip = tracker.getClipInfo();
  if (clip.isRecording) {
    tracker.stopRecording();
  } else {
    tracker.startRecording();
  }
});

btnReplay.addEventListener('click', () => {
  tracker.toggleReplay();
});

function setDrawerOpen(open) {
  tuningDrawer.hidden = !open;
  document.body.classList.toggle('pw-drawer-open', open);
  btnTune.classList.toggle('active', open);
  btnTune.setAttribute('aria-expanded', String(open));
}

btnTune.addEventListener('click', () => {
  setDrawerOpen(tuningDrawer.hidden);
});

btnCloseDrawer.addEventListener('click', () => {
  setDrawerOpen(false);
});

// --- Sliders & Telemetry DOM References ---
const inpClose = document.getElementById('inp-close');
const inpOpen = document.getElementById('inp-open');
const inpMargin = document.getElementById('inp-margin');
const inpCutoff = document.getElementById('inp-cutoff');
const inpBeta = document.getElementById('inp-beta');

const outClose = document.getElementById('out-close');
const outOpen = document.getElementById('out-open');
const outMargin = document.getElementById('out-margin');
const outCutoff = document.getElementById('out-cutoff');
const outBeta = document.getElementById('out-beta');

const meterEls = [0, 1].map((i) => ({
  readout: document.getElementById(`h${i}-readout`),
  zone: document.getElementById(`h${i}-zone`),
  fill: document.getElementById(`h${i}-fill`),
  tickClose: document.getElementById(`h${i}-tick-close`),
  tickOpen: document.getElementById(`h${i}-tick-open`)
}));

const telCursor = document.getElementById('tel-cursor');
const telLoop = document.getElementById('tel-loop');
const telBimanual = document.getElementById('tel-bimanual');
const telEvent = document.getElementById('tel-event');

function syncSlidersFromConfig() {
  const cfg = tracker.getConfig();
  inpClose.value = cfg.closeRatio.toFixed(2);
  inpOpen.value = cfg.openRatio.toFixed(2);
  inpMargin.value = cfg.comfortMarginX.toFixed(2);
  inpCutoff.value = cfg.minCutoff.toFixed(2);
  inpBeta.value = cfg.beta.toFixed(3);

  outClose.textContent = cfg.closeRatio.toFixed(2);
  outOpen.textContent = cfg.openRatio.toFixed(2);
  outMargin.textContent = `${Math.round(cfg.comfortMarginX * 100)}%`;
  outCutoff.textContent = `${cfg.minCutoff.toFixed(2)} Hz`;
  outBeta.textContent = cfg.beta.toFixed(3);
}

inpClose.addEventListener('input', () => {
  const closeRatio = Number(inpClose.value);
  const updated = tracker.updateConfig({ closeRatio });
  inpOpen.value = updated.openRatio.toFixed(2);
  syncSlidersFromConfig();
});

inpOpen.addEventListener('input', () => {
  const openRatio = Number(inpOpen.value);
  const closeRatio = Number(inpClose.value);
  if (openRatio <= closeRatio + 0.02) {
    tracker.updateConfig({ closeRatio: Math.max(0.16, openRatio - 0.04), openRatio });
  } else {
    tracker.updateConfig({ openRatio });
  }
  syncSlidersFromConfig();
});

inpMargin.addEventListener('input', () => {
  const m = Number(inpMargin.value);
  tracker.updateConfig({ comfortMarginX: m, comfortMarginY: Math.min(0.3, m + 0.01) });
  syncSlidersFromConfig();
});

inpCutoff.addEventListener('input', () => {
  tracker.updateConfig({ minCutoff: Number(inpCutoff.value) });
  syncSlidersFromConfig();
});

inpBeta.addEventListener('input', () => {
  tracker.updateConfig({ beta: Number(inpBeta.value) });
  syncSlidersFromConfig();
});

btnReset.addEventListener('click', () => {
  specimen.reset();
  tapTarget.count = 0;
  tapTarget.pulse = 0;
  tracker.updateConfig({
    closeRatio: 0.27,
    openRatio: 0.39,
    comfortMarginX: 0.14,
    comfortMarginY: 0.15,
    minCutoff: 1.45,
    beta: 0.05
  });
  syncSlidersFromConfig();
  uiState.lastEventLabel = 'reset';
});

window.addEventListener('keydown', (e) => {
  if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) {
    if (e.key === 'Escape') setDrawerOpen(false);
    return;
  }
  if (e.key === 'Escape' && !tuningDrawer.hidden) {
    setDrawerOpen(false);
  } else if (e.key === 'c' || e.key === 'C') {
    btnCamera.click();
  } else if (e.key === 'v' || e.key === 'V') {
    cycleViewMode();
  } else if (e.key === 'm' || e.key === 'M') {
    cycleMappingMode();
  } else if (e.key === 'l' || e.key === 'L') {
    btnReplay.click();
  } else if (e.key === 't' || e.key === 'T') {
    setDrawerOpen(tuningDrawer.hidden);
  } else if (e.key === 'r' || e.key === 'R') {
    btnReset.click();
  }
});

syncSlidersFromConfig();
syncStatusChrome();
tracker.autoResumeIfPermitted();

// --- Drawing Helpers: Camera Frame, Skeleton & Wilson's UIST '06 TAFFI Loop Ellipse ---
function drawMirroredVideoCover(targetCtx, w, h, alpha = 1) {
  if (tracker.getStatus().status !== 'streaming' || videoEl.readyState < 2) return false;
  const vw = videoEl.videoWidth || 1280;
  const vh = videoEl.videoHeight || 720;
  const scale = Math.max(w / vw, h / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  const dx = (w - dw) * 0.5;
  const dy = (h - dh) * 0.5;

  targetCtx.save();
  targetCtx.globalAlpha = alpha;
  targetCtx.translate(w, 0);
  targetCtx.scale(-1, 1);
  targetCtx.drawImage(videoEl, dx, dy, dw, dh);
  targetCtx.restore();
  return true;
}

function drawHandSensorOverlay(targetCtx, w, h, frame, showComfortBox = true) {
  const cfg = tracker.getConfig();

  // Comfort zone mapping box
  if (showComfortBox && cfg.mappingMode === 'comfort') {
    const b = frame.comfortBox;
    const bx = b.minX * w;
    const by = b.minY * h;
    const bw = (b.maxX - b.minX) * w;
    const bh = (b.maxY - b.minY) * h;

    targetCtx.save();
    targetCtx.strokeStyle = 'rgba(79, 209, 217, 0.34)';
    targetCtx.lineWidth = 1;
    targetCtx.setLineDash([4, 4]);
    targetCtx.strokeRect(bx, by, bw, bh);
    targetCtx.setLineDash([]);
    targetCtx.restore();
  }

  // Draw each active hand's 21-point skeleton & TAFFI thumb-index aperture ellipse
  for (const hand of frame.hands) {
    if (!hand.active) continue;
    const baseColor = hand.id === 0 ? '#4fd1d9' : '#a58cf5';
    const accent = hand.isPinched ? '#efb35b' : baseColor;
    const lms = hand.landmarks;

    // 1. Wilson's UIST '06 TAFFI closed-loop polygon [1..4, 8..5] & fitted covariance ellipse
    if (hand.taffi) {
      const poly = hand.taffi.polygon;
      targetCtx.save();
      targetCtx.beginPath();
      poly.forEach((pt, idx) => {
        const px = pt.x * w;
        const py = pt.y * h;
        if (idx === 0) targetCtx.moveTo(px, py);
        else targetCtx.lineTo(px, py);
      });
      targetCtx.closePath();
      targetCtx.fillStyle = hand.isPinched
        ? 'rgba(239, 179, 91, 0.28)'
        : 'rgba(79, 209, 217, 0.12)';
      targetCtx.fill();

      // Oriented covariance ellipse inside the thumb-forefinger hole
      const cx = hand.taffi.centroid.x * w;
      const cy = hand.taffi.centroid.y * h;
      const rx = Math.max(2.5, hand.taffi.rx * w);
      const ry = Math.max(2.0, hand.taffi.ry * h);

      targetCtx.translate(cx, cy);
      targetCtx.rotate(hand.taffi.angle);
      targetCtx.beginPath();
      targetCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      targetCtx.strokeStyle = hand.isPinched ? '#efb35b' : 'rgba(243, 241, 235, 0.72)';
      targetCtx.lineWidth = hand.isPinched ? 1.8 : 1.15;
      targetCtx.stroke();

      // Principal axis crosshairs of the TAFFI ellipse
      targetCtx.strokeStyle = 'rgba(239, 179, 91, 0.55)';
      targetCtx.lineWidth = 1;
      targetCtx.beginPath();
      targetCtx.moveTo(-rx, 0);
      targetCtx.lineTo(rx, 0);
      targetCtx.moveTo(0, -ry);
      targetCtx.lineTo(0, ry);
      targetCtx.stroke();
      targetCtx.restore();
    }

    // 2. 21-landmark skeleton bones
    targetCtx.save();
    targetCtx.strokeStyle = hand.isPinched ? 'rgba(239, 179, 91, 0.75)' : 'rgba(243, 241, 235, 0.42)';
    targetCtx.lineWidth = 1.3;
    for (const [a, b] of HAND_CONNECTIONS) {
      targetCtx.beginPath();
      targetCtx.moveTo(lms[a].x * w, lms[a].y * h);
      targetCtx.lineTo(lms[b].x * w, lms[b].y * h);
      targetCtx.stroke();
    }

    // Highlight thumb tip (#4) and forefinger tip (#8)
    for (let i = 0; i < 21; i++) {
      const isPinchTip = i === 4 || i === 8;
      targetCtx.beginPath();
      targetCtx.arc(lms[i].x * w, lms[i].y * h, isPinchTip ? 3.4 : 1.8, 0, Math.PI * 2);
      targetCtx.fillStyle = isPinchTip ? accent : 'rgba(243, 241, 235, 0.78)';
      targetCtx.fill();
    }
    targetCtx.restore();
  }
}

function renderPipMonitor(frame) {
  if (uiState.viewMode !== 'pip') return;
  const pw = pipCanvas.width;
  const ph = pipCanvas.height;

  pipCtx.fillStyle = '#06090f';
  pipCtx.fillRect(0, 0, pw, ph);

  const drewVideo = drawMirroredVideoCover(pipCtx, pw, ph, 0.86);
  if (!drewVideo) {
    // Subtle dark calibration crosshair grid when running in pointer sim or clip replay
    pipCtx.strokeStyle = 'rgba(243, 241, 235, 0.06)';
    pipCtx.lineWidth = 1;
    const step = 30;
    for (let x = step; x < pw; x += step) {
      pipCtx.beginPath();
      pipCtx.moveTo(x, 0);
      pipCtx.lineTo(x, ph);
      pipCtx.stroke();
    }
    for (let y = step; y < ph; y += step) {
      pipCtx.beginPath();
      pipCtx.moveTo(0, y);
      pipCtx.lineTo(pw, y);
      pipCtx.stroke();
    }
  } else {
    pipCtx.fillStyle = 'rgba(6, 9, 15, 0.26)';
    pipCtx.fillRect(0, 0, pw, ph);
  }

  drawHandSensorOverlay(pipCtx, pw, ph, frame, true);

  pipFps.textContent = `${frame.fps || 60} fps`;
  pipTitle.textContent =
    frame.source === 'webcam'
      ? 'Webcam + TAFFI loop'
      : frame.source === 'replay'
        ? 'Recorded clip loop'
        : 'Synthetic hand preview';
}

function drawOpticalBenchBackground(frame) {
  ctx.fillStyle = '#080c13';
  ctx.fillRect(0, 0, viewW, viewH);

  if (uiState.viewMode === 'backdrop') {
    const drew = drawMirroredVideoCover(ctx, viewW, viewH, 0.3);
    if (drew) {
      ctx.fillStyle = 'rgba(8, 12, 19, 0.48)';
      ctx.fillRect(0, 0, viewW, viewH);
    }
    drawHandSensorOverlay(ctx, viewW, viewH, frame, true);
  }

  // Subtle radial optical stage glow
  const grad = ctx.createRadialGradient(
    viewW * 0.5,
    viewH * 0.48,
    20,
    viewW * 0.5,
    viewH * 0.48,
    Math.max(viewW, viewH) * 0.62
  );
  grad.addColorStop(0, 'rgba(30, 52, 82, 0.20)');
  grad.addColorStop(1, 'rgba(8, 12, 19, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, viewW, viewH);

  // Fine calibration grid ticks
  const spacing = 64;
  ctx.fillStyle = 'rgba(243, 241, 235, 0.11)';
  for (let x = spacing; x < viewW; x += spacing) {
    for (let y = spacing; y < viewH; y += spacing) {
      ctx.fillRect(x - 0.5, y - 0.5, 1.2, 1.2);
    }
  }
}

function drawTapTargetDisc(frame, dtSec) {
  tapTarget.pulse = Math.max(0, tapTarget.pulse - dtSec * 2.4);
  const tx = tapTarget.nx * viewW;
  const ty = tapTarget.ny * viewH;
  const r = tapTarget.radiusPx;

  const isHovered = frame.hands.some(
    (h) => h.active && hitTestTapTarget(h.cursor.x, h.cursor.y)
  );

  ctx.save();
  if (tapTarget.pulse > 0) {
    const ringR = r + (1 - tapTarget.pulse) * 26;
    ctx.beginPath();
    ctx.arc(tx, ty, ringR, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(239, 179, 91, ${tapTarget.pulse * 0.7})`;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(tx, ty, r, 0, Math.PI * 2);
  ctx.fillStyle = isHovered ? 'rgba(79, 209, 217, 0.16)' : 'rgba(15, 22, 34, 0.76)';
  ctx.fill();
  ctx.lineWidth = isHovered ? 1.8 : 1.1;
  ctx.strokeStyle = isHovered ? '#4fd1d9' : 'rgba(243, 241, 235, 0.18)';
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#f3f1eb';
  ctx.font = '500 11.5px "Inter", sans-serif';
  ctx.fillText('Tap test', tx, ty - 3);
  ctx.fillStyle = '#efb35b';
  ctx.font = '500 11px "JetBrains Mono", monospace';
  ctx.fillText(`${tapTarget.count}`, tx, ty + 13);
  ctx.restore();
}

function roundRectPath(c, x, y, w, h, radius) {
  const r = Math.min(radius, w * 0.5, h * 0.5);
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function drawSpecimenCard(frame) {
  const s = specimen.state;
  const { baseW, baseH } = getCardBaseSize();
  const cx = s.x * viewW;
  const cy = s.y * viewH;

  const isHovered =
    s.mode !== 'idle' ||
    frame.hands.some((h) => h.active && hitTestSpecimenCard(h.cursor.x, h.cursor.y, s));

  // Subtle foreshortening & drop-shadow shift from 2.5D depth (z) and bimanual depthTilt (tiltY)
  const tiltScaleX = Math.cos(s.tiltY * 0.75);
  const depthLift = 1 + s.z * 0.08;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(s.rotation);
  ctx.scale(s.scale * tiltScaleX * depthLift, s.scale * depthLift);

  // Depth-reactive shadow
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.52)';
  ctx.shadowBlur = 28 + Math.max(0, s.z) * 18;
  ctx.shadowOffsetX = -s.tiltY * 22;
  ctx.shadowOffsetY = 14 + Math.max(0, s.z) * 10;

  roundRectPath(ctx, -baseW * 0.5, -baseH * 0.5, baseW, baseH, 16);
  ctx.fillStyle =
    s.mode === 'bimanual'
      ? 'rgba(20, 26, 40, 0.90)'
      : s.mode === 'unimanual'
        ? 'rgba(18, 25, 38, 0.88)'
        : 'rgba(14, 19, 30, 0.82)';
  ctx.fill();
  ctx.restore();

  // Crisp optical border
  roundRectPath(ctx, -baseW * 0.5, -baseH * 0.5, baseW, baseH, 16);
  ctx.lineWidth = (s.mode !== 'idle' ? 1.9 : isHovered ? 1.5 : 1.1) / Math.max(0.55, s.scale);
  ctx.strokeStyle =
    s.mode === 'bimanual'
      ? '#a58cf5'
      : s.mode === 'unimanual'
        ? '#efb35b'
        : isHovered
          ? 'rgba(79, 209, 217, 0.62)'
          : 'rgba(243, 241, 235, 0.18)';
  ctx.stroke();

  // Corner registration ticks inside specimen plate
  const inset = 13;
  const tick = 8;
  ctx.strokeStyle = 'rgba(239, 179, 91, 0.45)';
  ctx.lineWidth = 1 / Math.max(0.6, s.scale);
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const px = sx * (baseW * 0.5 - inset);
      const py = sy * (baseH * 0.5 - inset);
      ctx.beginPath();
      ctx.moveTo(px - sx * tick, py);
      ctx.lineTo(px, py);
      ctx.lineTo(px, py - sy * tick);
      ctx.stroke();
    }
  }

  // Central TAFFI reference motif inside the specimen card
  ctx.beginPath();
  ctx.ellipse(0, -6, 36, 22, s.tiltY * 0.4, 0, Math.PI * 2);
  ctx.strokeStyle = s.mode === 'idle' ? 'rgba(79, 209, 217, 0.35)' : 'rgba(239, 179, 91, 0.65)';
  ctx.lineWidth = 1.2 / Math.max(0.6, s.scale);
  ctx.stroke();

  // Editorial typography on specimen card
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f3f1eb';
  ctx.font = '400 22px "Instrument Serif", Georgia, serif';
  ctx.fillText('TAFFI Spatial Specimen', 0, -baseH * 0.5 + 34);

  const modeBadge =
    s.mode === 'bimanual'
      ? '2-hand pinch-zoom & rotate'
      : s.mode === 'unimanual'
        ? '1-hand clutch active'
        : 'Pinch to grab · Pinch both hands to scale';
  ctx.fillStyle = s.mode === 'idle' ? '#a4a096' : '#efb35b';
  ctx.font = '400 11.5px "Inter", sans-serif';
  ctx.fillText(modeBadge, 0, baseH * 0.5 - 38);

  const deg = Math.round((s.rotation * 180) / Math.PI);
  ctx.fillStyle = 'rgba(243, 241, 235, 0.82)';
  ctx.font = '400 11px "JetBrains Mono", monospace';
  ctx.fillText(
    `${s.scale.toFixed(2)}×   ${deg >= 0 ? '+' : ''}${deg}°   z ${s.z >= 0 ? '+' : ''}${s.z.toFixed(2)}`,
    0,
    baseH * 0.5 - 19
  );

  ctx.restore();
}

function drawRipples(dtSec) {
  for (let i = uiState.ripples.length - 1; i >= 0; i--) {
    const r = uiState.ripples[i];
    r.age += dtSec;
    if (r.age >= r.duration) {
      uiState.ripples.splice(i, 1);
      continue;
    }
    const p = r.age / r.duration;
    const radius = r.inward ? 28 - p * 16 : 12 + p * 28;
    const alpha = (1 - p) * 0.65;
    ctx.save();
    ctx.beginPath();
    ctx.arc(r.x, r.y, Math.max(2, radius), 0, Math.PI * 2);
    ctx.strokeStyle = r.color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }
}

function drawBimanualBaseline(bimanual) {
  if (!bimanual.active) return;

  const ax = bimanual.handA.x * viewW;
  const ay = bimanual.handA.y * viewH;
  const bx = bimanual.handB.x * viewW;
  const by = bimanual.handB.y * viewH;
  const mx = bimanual.midpoint.x * viewW;
  const my = bimanual.midpoint.y * viewH;

  ctx.save();

  // Elastic baseline beam
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.strokeStyle = 'rgba(239, 179, 91, 0.72)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Measurement ticks along baseline
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const steps = Math.min(16, Math.max(4, Math.floor(len / 36)));
  ctx.strokeStyle = 'rgba(239, 179, 91, 0.45)';
  ctx.lineWidth = 1;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const tx = ax + dx * t;
    const ty = ay + dy * t;
    const tickHalf = i % 2 === 0 ? 6 : 3.5;
    ctx.beginPath();
    ctx.moveTo(tx - nx * tickHalf, ty - ny * tickHalf);
    ctx.lineTo(tx + nx * tickHalf, ty + ny * tickHalf);
    ctx.stroke();
  }

  // Midpoint gimbal ring & live readout pill
  ctx.beginPath();
  ctx.arc(mx, my, 15, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(13, 18, 28, 0.88)';
  ctx.fill();
  ctx.strokeStyle = '#a58cf5';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  const deg = Math.round((bimanual.totalRoll * 180) / Math.PI);
  const label = `${bimanual.scale.toFixed(2)}× · ${deg >= 0 ? '+' : ''}${deg}°`;
  ctx.font = '500 11px "JetBrains Mono", monospace';
  const textW = ctx.measureText(label).width + 16;
  roundRectPath(ctx, mx - textW * 0.5, my - 38, textW, 20, 10);
  ctx.fillStyle = 'rgba(13, 18, 28, 0.9)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(239, 179, 91, 0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#efb35b';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, mx, my - 28);

  ctx.restore();
}

function drawAirCursors(frame) {
  const cfg = tracker.getConfig();

  for (const hand of frame.hands) {
    if (!hand.active) continue;

    const baseColor = hand.id === 0 ? '#4fd1d9' : '#a58cf5';
    const color = hand.isPinched ? '#efb35b' : baseColor;
    const cx = hand.cursor.x * viewW;
    const cy = hand.cursor.y * viewH;

    ctx.save();

    // In 'relative' clutch mode, show ghost sensor anchor when moving open-handed
    if (cfg.mappingMode === 'relative' && !hand.isPinched) {
      const gx = hand.sensorPreview.x * viewW;
      const gy = hand.sensorPreview.y * viewH;
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = 'rgba(243, 241, 235, 0.16)';
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(cx, cy);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.arc(gx, gy, 5, 0, Math.PI * 2);
      ctx.strokeStyle = baseColor;
      ctx.globalAlpha = 0.45;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Outer caliper ring radius tightens smoothly as thumb & forefinger close together
    const openRadius = 25 - hand.pinchStrength * 9;
    ctx.beginPath();
    ctx.arc(cx, cy, openRadius, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(243, 241, 235, 0.18)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Active proximity / clutch arc
    if (hand.pinchStrength > 0.02) {
      ctx.beginPath();
      ctx.arc(
        cx,
        cy,
        openRadius,
        -Math.PI * 0.5,
        -Math.PI * 0.5 + Math.PI * 2 * (hand.isPinched ? 1 : hand.pinchStrength)
      );
      ctx.strokeStyle = color;
      ctx.lineWidth = hand.isPinched ? 2.6 : 2.0;
      ctx.stroke();
    }

    // TAFFI loop orientation tick mark
    const orient = hand.taffi ? hand.taffi.angle : hand.twistAngle;
    const ox = Math.cos(orient);
    const oy = Math.sin(orient);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(cx + ox * (openRadius + 2), cy + oy * (openRadius + 2));
    ctx.lineTo(cx + ox * (openRadius + 8), cy + oy * (openRadius + 8));
    ctx.stroke();

    // Center focal dot
    ctx.beginPath();
    ctx.arc(cx, cy, hand.isPinched ? 5.5 : 3.5, 0, Math.PI * 2);
    ctx.fillStyle = hand.isPinched ? '#efb35b' : '#f3f1eb';
    ctx.fill();

    // Compact cursor tag
    ctx.font = '500 10.5px "JetBrains Mono", monospace';
    ctx.fillStyle = 'rgba(243, 241, 235, 0.72)';
    const tag = `${hand.handedness[0]} ${hand.pinchRatio.toFixed(2)}`;
    ctx.fillText(tag, cx + openRadius + 8, cy + 4);

    ctx.restore();
  }
}

function updateTelemetryDrawer(frame) {
  if (tuningDrawer.hidden) return;
  const cfg = tracker.getConfig();
  const maxMeterRatio = 0.70;

  const closePct = Math.min(100, (cfg.closeRatio / maxMeterRatio) * 100);
  const openPct = Math.min(100, (cfg.openRatio / maxMeterRatio) * 100);

  for (let i = 0; i < 2; i++) {
    const h = frame.hands[i];
    const m = meterEls[i];
    m.tickClose.style.left = `${closePct}%`;
    m.tickOpen.style.left = `${openPct}%`;
    m.zone.style.left = `${closePct}%`;
    m.zone.style.width = `${Math.max(0, openPct - closePct)}%`;

    if (!h.active) {
      m.readout.textContent = 'idle';
      m.fill.style.width = '0%';
      m.fill.classList.remove('is-pinched');
    } else {
      const pct = Math.min(100, (h.pinchRatio / maxMeterRatio) * 100);
      m.fill.style.width = `${pct}%`;
      m.fill.classList.toggle('is-pinched', h.isPinched);
      m.readout.textContent = `${h.handedness} · d/L ${h.pinchRatio.toFixed(2)} ${h.isPinched ? '● PINCH' : ''}`;
    }
  }

  const primary = frame.hands.find((h) => h.active);
  if (primary) {
    const { x, y, z } = primary.cursor;
    telCursor.textContent = `${x.toFixed(2)}, ${y.toFixed(2)}, ${z >= 0 ? '+' : ''}${z.toFixed(2)}`;
    const deg = primary.taffi ? Math.round((primary.taffi.angle * 180) / Math.PI) : 0;
    telLoop.textContent = `${deg >= 0 ? '+' : ''}${deg}°`;
  } else {
    telCursor.textContent = '—';
    telLoop.textContent = '—';
  }

  if (frame.bimanual.active) {
    const bDeg = Math.round((frame.bimanual.totalRoll * 180) / Math.PI);
    telBimanual.textContent = `${frame.bimanual.scale.toFixed(2)}× · ${bDeg >= 0 ? '+' : ''}${bDeg}°`;
  } else {
    telBimanual.textContent = `${specimen.state.scale.toFixed(2)}× (idle)`;
  }

  telEvent.textContent = uiState.lastEventLabel;
}

// --- Main 60fps Workbench Loop ---
let prevMs = performance.now();

function tick(nowMs) {
  const dtSec = Math.min(0.1, Math.max(1 / 240, (nowMs - prevMs) * 0.001));
  prevMs = nowMs;

  const frame = tracker.update(nowMs);
  specimen.update(frame, dtSec, hitTestSpecimenCard);

  drawOpticalBenchBackground(frame);
  drawTapTargetDisc(frame, dtSec);
  drawSpecimenCard(frame);
  drawBimanualBaseline(frame.bimanual);
  drawRipples(dtSec);
  drawAirCursors(frame);

  renderPipMonitor(frame);
  updateTelemetryDrawer(frame);

  requestAnimationFrame(tick);
}

requestAnimationFrame(tick);

// Expose clean debug/integration handle on window for console testing & automated checks
window.__pinchWorkbench = {
  tracker,
  specimen,
  tapTarget,
  uiState
};

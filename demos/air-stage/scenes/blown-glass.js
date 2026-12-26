import * as THREE from 'three';
import { projectCursorToWorldPlane } from '../hand-rig-3d.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

const FINISHES = [
  {
    id: 'amber',
    label: 'Amber Glass',
    color: '#f2a447',
    emissive: '#5a2204',
    emissiveIntensity: 0.34,
    roughness: 0.08,
    metalness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    iridescence: 0.72,
    iridescenceIOR: 1.42,
    transmission: 0.0,
    opacity: 0.94,
    sparkColor: '#ffca78'
  },
  {
    id: 'pearl',
    label: 'Pearl Silk',
    color: '#f5ede6',
    emissive: '#2b2028',
    emissiveIntensity: 0.22,
    roughness: 0.14,
    metalness: 0.08,
    clearcoat: 0.95,
    clearcoatRoughness: 0.08,
    iridescence: 1.0,
    iridescenceIOR: 1.56,
    transmission: 0.0,
    opacity: 0.95,
    sparkColor: '#fff1e4'
  },
  {
    id: 'cobalt',
    label: 'Cobalt Glass',
    color: '#3c80f5',
    emissive: '#091f52',
    emissiveIntensity: 0.42,
    roughness: 0.07,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    iridescence: 0.88,
    iridescenceIOR: 1.48,
    transmission: 0.0,
    opacity: 0.94,
    sparkColor: '#88c8ff'
  },
  {
    id: 'gold',
    label: 'Brushed Gold',
    color: '#f0c56c',
    emissive: '#3d2806',
    emissiveIntensity: 0.22,
    roughness: 0.22,
    metalness: 0.92,
    clearcoat: 0.55,
    clearcoatRoughness: 0.16,
    iridescence: 0.25,
    iridescenceIOR: 1.3,
    transmission: 0.0,
    opacity: 1.0,
    sparkColor: '#ffe09c'
  }
];

function createStudioBackdropDome() {
  const uniforms = {
    uOpacity: { value: 1.0 }
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    transparent: true,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        // Warm Venetian glassworks gallery studio gradient (obsidian espresso -> soft warm kiln halo)
        vec3 base = mix(vec3(0.055, 0.048, 0.052), vec3(0.105, 0.086, 0.092), clamp(d.y * 0.5 + 0.5, 0.0, 1.0));
        float kilnGlow = exp(-length(d.xy - vec2(0.0, 0.08)) * 2.1);
        vec3 col = base + vec3(0.14, 0.095, 0.068) * kilnGlow * 0.72;
        gl_FragColor = vec4(col, uOpacity);
      }
    `
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(22, 28, 20), mat);
  mesh.renderOrder = -10;
  return { mesh, uniforms };
}

function createSparkTex() {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size * 0.5, size * 0.5, 1, size * 0.5, size * 0.5, size * 0.5);
  g.addColorStop(0.0, 'rgba(255, 248, 224, 1.0)');
  g.addColorStop(0.35, 'rgba(255, 198, 110, 0.65)');
  g.addColorStop(1.0, 'rgba(255, 165, 70, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Volumetric 3D Sculpted Ribbon Stroke
 * Extrudes an 8-point smooth lenticular calligraphy-nib cross-section along a 3D spine
 * using twist-free parallel transport + live hand/TAFFI twist angle!
 */
const RING_VERTS = 8;
const MAX_RIBBON_RINGS = 320;

class VolumetricRibbonStroke {
  constructor(finish) {
    this.finish = finish;
    this.samples = []; // { pos: THREE.Vector3, width: number, twist: number, bornMs: number }
    this.finished = false;
    this.ringCount = 0;

    // Pre-allocate dynamic GPU buffers for silky 60fps real-time extrusion (zero GC churn while sculpting!)
    const maxVerts = MAX_RIBBON_RINGS * RING_VERTS;
    const maxIndices = (MAX_RIBBON_RINGS - 1) * RING_VERTS * 6;

    this.positions = new Float32Array(maxVerts * 3);
    this.normals = new Float32Array(maxVerts * 3);
    this.colors = new Float32Array(maxVerts * 3);
    this.indices = new Uint16Array(maxIndices);

    // Pre-build triangle strip index topology for all possible rings
    let ptr = 0;
    for (let r = 0; r < MAX_RIBBON_RINGS - 1; r++) {
      const a0 = r * RING_VERTS;
      const b0 = (r + 1) * RING_VERTS;
      for (let j = 0; j < RING_VERTS; j++) {
        const jNext = (j + 1) % RING_VERTS;
        this.indices[ptr++] = a0 + j;
        this.indices[ptr++] = b0 + j;
        this.indices[ptr++] = b0 + jNext;

        this.indices[ptr++] = a0 + j;
        this.indices[ptr++] = b0 + jNext;
        this.indices[ptr++] = a0 + jNext;
      }
    }

    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.normAttr = new THREE.BufferAttribute(this.normals, 3);
    this.colAttr = new THREE.BufferAttribute(this.colors, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.normAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);

    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('normal', this.normAttr);
    this.geometry.setAttribute('color', this.colAttr);
    this.geometry.setIndex(new THREE.BufferAttribute(this.indices, 1));
    this.geometry.setDrawRange(0, 0);

    this.material = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#ffffff'),
      vertexColors: true,
      emissive: new THREE.Color(finish.emissive),
      emissiveIntensity: finish.emissiveIntensity,
      roughness: finish.roughness,
      metalness: finish.metalness,
      clearcoat: finish.clearcoat,
      clearcoatRoughness: finish.clearcoatRoughness,
      iridescence: finish.iridescence,
      iridescenceIOR: finish.iridescenceIOR,
      transparent: finish.opacity < 0.99,
      opacity: finish.opacity,
      side: THREE.DoubleSide
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;

    this._baseColor = new THREE.Color(finish.color);
    this._moltenColor = new THREE.Color('#ffd99a');
    this._tmpColor = new THREE.Color();
    this._tangent = new THREE.Vector3();
    this._normal = new THREE.Vector3();
    this._binormal = new THREE.Vector3();
    this._prevTangent = new THREE.Vector3();
    this._prevNormal = new THREE.Vector3(0, 1, 0);
    this._rotQuat = new THREE.Quaternion();
    this._axis = new THREE.Vector3();
    this._vNormal = new THREE.Vector3();
  }

  addSample(localPos, width, twistRad, nowMs) {
    if (this.samples.length >= MAX_RIBBON_RINGS) return false;
    if (this.samples.length > 0) {
      const prev = this.samples[this.samples.length - 1];
      if (prev.pos.distanceTo(localPos) < 0.028) return false;
    }
    this.samples.push({
      pos: localPos.clone(),
      width,
      twist: twistRad,
      bornMs: nowMs
    });
    this.rebuildGeometry(nowMs);
    return true;
  }

  finishStroke(nowMs) {
    this.finished = true;
    this.rebuildGeometry(nowMs);
  }

  rebuildGeometry(nowMs) {
    const n = this.samples.length;
    if (n < 2) {
      this.geometry.setDrawRange(0, 0);
      return;
    }

    this._prevNormal.set(0, 1, 0);

    for (let i = 0; i < n; i++) {
      const curr = this.samples[i];
      if (i === 0) {
        this._tangent.subVectors(this.samples[1].pos, curr.pos).normalize();
      } else if (i === n - 1) {
        this._tangent.subVectors(curr.pos, this.samples[i - 1].pos).normalize();
      } else {
        this._tangent.subVectors(this.samples[i + 1].pos, this.samples[i - 1].pos).normalize();
      }

      if (this._tangent.lengthSq() < 1e-6) this._tangent.set(1, 0, 0);

      // Parallel-transport frame along the 3D curve so ribbon never kinks or flips abruptly
      if (i === 0) {
        this._normal.set(0, 1, 0);
        if (Math.abs(this._tangent.dot(this._normal)) > 0.92) {
          this._normal.set(0, 0, 1);
        }
        this._binormal.crossVectors(this._tangent, this._normal).normalize();
        this._normal.crossVectors(this._binormal, this._tangent).normalize();
      } else {
        this._axis.crossVectors(this._prevTangent, this._tangent);
        const sinA = this._axis.length();
        if (sinA > 1e-5) {
          this._axis.divideScalar(sinA);
          const cosA = clamp(this._prevTangent.dot(this._tangent), -1, 1);
          this._rotQuat.setFromAxisAngle(this._axis, Math.acos(cosA));
          this._normal.copy(this._prevNormal).applyQuaternion(this._rotQuat);
        } else {
          this._normal.copy(this._prevNormal);
        }
        // Gram-Schmidt orthogonalize
        this._normal.addScaledVector(this._tangent, -this._normal.dot(this._tangent)).normalize();
        this._binormal.crossVectors(this._tangent, this._normal).normalize();
      }

      this._prevTangent.copy(this._tangent);
      this._prevNormal.copy(this._normal);

      // Apply calligraphic hand/TAFFI twist angle around curve tangent
      const cosTw = Math.cos(curr.twist);
      const sinTw = Math.sin(curr.twist);
      const rx = this._binormal.x * cosTw + this._normal.x * sinTw;
      const ry = this._binormal.y * cosTw + this._normal.y * sinTw;
      const rz = this._binormal.z * cosTw + this._normal.z * sinTw;

      const ux = -this._binormal.x * sinTw + this._normal.x * cosTw;
      const uy = -this._binormal.y * sinTw + this._normal.y * cosTw;
      const uz = -this._binormal.z * sinTw + this._normal.z * cosTw;

      // Graceful tapered head & tail tips
      const headTaper = smoothstep(0, Math.min(5, n * 0.35), i);
      const tailTaper = this.finished
        ? smoothstep(0, Math.min(6, n * 0.35), n - 1 - i)
        : smoothstep(0, 2.5, n - 1 - i) * 0.72 + 0.28;
      const halfW = curr.width * (0.14 + 0.86 * headTaper * tailTaper);
      const halfT = halfW * 0.23; // Sculpted elliptical blown-glass thickness

      // Subtle incandescent molten glow while fresh (< 0.9s), cooling smoothly into glass hue
      const ageSec = Math.max(0, (nowMs - curr.bornMs) * 0.001);
      const moltenGlow = curr.bornMs > 0 ? Math.exp(-ageSec * 2.4) * 0.55 : 0;

      for (let j = 0; j < RING_VERTS; j++) {
        const phi = (j / RING_VERTS) * Math.PI * 2;
        const cp = Math.cos(phi);
        const sp = Math.sin(phi);

        const ox = rx * (cp * halfW) + ux * (sp * halfT);
        const oy = ry * (cp * halfW) + uy * (sp * halfT);
        const oz = rz * (cp * halfW) + uz * (sp * halfT);

        const vIdx = (i * RING_VERTS + j) * 3;
        this.positions[vIdx] = curr.pos.x + ox;
        this.positions[vIdx + 1] = curr.pos.y + oy;
        this.positions[vIdx + 2] = curr.pos.z + oz;

        // Smooth elliptical surface normal
        const nx = rx * (cp / Math.max(1e-4, halfW)) + ux * (sp / Math.max(1e-4, halfT));
        const ny = ry * (cp / Math.max(1e-4, halfW)) + uy * (sp / Math.max(1e-4, halfT));
        const nz = rz * (cp / Math.max(1e-4, halfW)) + uz * (sp / Math.max(1e-4, halfT));
        const nLen = Math.hypot(nx, ny, nz) || 1;
        this.normals[vIdx] = nx / nLen;
        this.normals[vIdx + 1] = ny / nLen;
        this.normals[vIdx + 2] = nz / nLen;

        // Subtle rim-to-center sculptural tonal variation + cooling molten warmth
        const rimHighlight = 0.86 + Math.abs(cp) * 0.22;
        this._tmpColor.copy(this._baseColor).multiplyScalar(rimHighlight).lerp(this._moltenColor, moltenGlow);
        this.colors[vIdx] = this._tmpColor.r;
        this.colors[vIdx + 1] = this._tmpColor.g;
        this.colors[vIdx + 2] = this._tmpColor.b;
      }
    }

    this.ringCount = n;
    this.posAttr.needsUpdate = true;
    this.normAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.geometry.setDrawRange(0, (n - 1) * RING_VERTS * 6);
  }

  refreshCooling(nowMs) {
    if (this.samples.length < 2) return;
    const newest = this.samples[this.samples.length - 1];
    if (newest.bornMs > 0 && nowMs - newest.bornMs < 2400) {
      this.rebuildGeometry(nowMs);
    }
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}

export function createBlownGlassScene() {
  const root = new THREE.Group();
  root.name = 'scene-blown-glass';

  // Studio darkroom dome & gallery lighting
  const studioDome = createStudioBackdropDome();
  root.add(studioDome.mesh);

  const studioHemi = new THREE.HemisphereLight('#fff2e2', '#1d171c', 0.95);
  root.add(studioHemi);

  const keyLight = new THREE.DirectionalLight('#fff5e6', 2.0);
  keyLight.position.set(3.2, 4.4, 4.8);
  root.add(keyLight);

  const rimCyan = new THREE.DirectionalLight('#93c5fd', 0.95);
  rimCyan.position.set(-4.2, 1.8, -2.5);
  root.add(rimCyan);

  const rimWarm = new THREE.DirectionalLight('#f8b46b', 0.85);
  rimWarm.position.set(2.8, -2.4, -2.8);
  root.add(rimWarm);

  // Sculptable 3D glass ribbon container (zooms, pans, and 360°-orbits on 2-hand pinch!)
  const sculptureGroup = new THREE.Group();
  root.add(sculptureGroup);

  // Subtle molten ember sparks emitted while actively extruding glass in mid-air
  const sparkCount = 44;
  const sparkPos = new Float32Array(sparkCount * 3);
  const sparks = Array.from({ length: sparkCount }, () => ({
    x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0,
    age: 10, maxAge: 1
  }));
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
  const sparkMat = new THREE.PointsMaterial({
    map: createSparkTex(),
    color: '#ffd28e',
    size: 0.085,
    transparent: true,
    opacity: 0.82,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const sparkPoints = new THREE.Points(sparkGeo, sparkMat);
  root.add(sparkPoints);
  let sparkCursor = 0;

  function emitSpark(worldPt, colorHex) {
    const sp = sparks[sparkCursor % sparkCount];
    sparkCursor++;
    sp.x = worldPt.x + (Math.random() - 0.5) * 0.05;
    sp.y = worldPt.y + (Math.random() - 0.5) * 0.05;
    sp.z = worldPt.z + (Math.random() - 0.5) * 0.05;
    sp.vx = (Math.random() - 0.5) * 0.35;
    sp.vy = 0.14 + Math.random() * 0.32;
    sp.vz = (Math.random() - 0.5) * 0.25;
    sp.age = 0;
    sp.maxAge = 0.55 + Math.random() * 0.55;
    sparkMat.color.set(colorHex);
  }

  const strokes = [];
  let finishIndex = 0;

  // Build an inspiring gallery-grade starter Venetian glass ribbon sculpture on load!
  function seedStarterSculpture() {
    const starterSpecs = [
      {
        finish: FINISHES[0], // Amber Glass sweeping trefoil ribbon
        points: 110,
        fn: (u) => {
          const t = (u - 0.5) * Math.PI * 2.15;
          const x = Math.sin(t) * 1.18 + Math.sin(t * 2) * 0.28;
          const y = Math.cos(t * 1.5) * 0.72 + Math.sin(t * 0.5) * 0.18;
          const z = Math.cos(t) * 0.62 - Math.sin(t * 2) * 0.22;
          return { pos: new THREE.Vector3(x, y, z), width: 0.14 + Math.sin(u * Math.PI) * 0.06, twist: t * 0.85 };
        }
      },
      {
        finish: FINISHES[1], // Pearl Silk counter-arcing ribbon
        points: 96,
        fn: (u) => {
          const t = (u - 0.5) * Math.PI * 1.85;
          const x = -Math.cos(t * 1.1) * 1.05 + Math.sin(t * 2) * 0.22;
          const y = Math.sin(t * 1.35) * 0.84;
          const z = Math.sin(t * 1.1) * 0.58;
          return { pos: new THREE.Vector3(x, y, z), width: 0.12 + Math.sin(u * Math.PI) * 0.05, twist: -t * 1.1 + 0.6 };
        }
      },
      {
        finish: FINISHES[2], // Cobalt Glass inner harmonic swirl
        points: 84,
        fn: (u) => {
          const t = (u - 0.5) * Math.PI * 2.35;
          const x = Math.sin(t * 1.2 + 0.8) * 0.68;
          const y = Math.cos(t * 1.2 + 0.8) * 0.52 + (u - 0.5) * 0.48;
          const z = Math.sin(t * 2.1) * 0.44;
          return { pos: new THREE.Vector3(x, y, z), width: 0.095 + Math.sin(u * Math.PI) * 0.04, twist: t * 1.4 };
        }
      }
    ];

    for (const spec of starterSpecs) {
      const stroke = new VolumetricRibbonStroke(spec.finish);
      for (let i = 0; i < spec.points; i++) {
        const u = i / (spec.points - 1);
        const s = spec.fn(u);
        stroke.addSample(s.pos, s.width, s.twist, 0);
      }
      stroke.finishStroke(0);
      sculptureGroup.add(stroke.mesh);
      strokes.push(stroke);
    }
  }

  seedStarterSculpture();

  // Interactive transform & sculpting state
  const state = {
    x: 0,
    y: 0.04,
    scale: 1.0,
    rotX: 0.14,
    rotY: 0.18,
    rotZ: 0.0,
    vRotY: 0,
    vRotX: 0,
    isBimanual: false,
    // Pending 1-hand draw buffer prevents stray dots when transitioning into a 2-hand pinch-zoom!
    drawHandId: null,
    pendingPoints: [],
    activeStroke: null,
    lastDrawWorld: new THREE.Vector3()
  };

  function cycleFinish() {
    finishIndex = (finishIndex + 1) % FINISHES.length;
    return FINISHES[finishIndex].label;
  }

  function getFinishLabel() {
    return FINISHES[finishIndex].label;
  }

  function undoStroke() {
    if (state.activeStroke) {
      sculptureGroup.remove(state.activeStroke.mesh);
      state.activeStroke.dispose();
      state.activeStroke = null;
      state.drawHandId = null;
      state.pendingPoints = [];
      return strokes.length;
    }
    const last = strokes.pop();
    if (last) {
      sculptureGroup.remove(last.mesh);
      last.dispose();
    }
    return strokes.length;
  }

  function clearOrRestore({ forceStarter = false } = {}) {
    if (state.activeStroke) {
      sculptureGroup.remove(state.activeStroke.mesh);
      state.activeStroke.dispose();
      state.activeStroke = null;
    }
    state.drawHandId = null;
    state.pendingPoints = [];

    const hadStrokes = strokes.length > 0;
    while (strokes.length > 0) {
      const st = strokes.pop();
      sculptureGroup.remove(st.mesh);
      st.dispose();
    }

    state.x = 0;
    state.y = 0.04;
    state.scale = 1.0;
    state.rotX = 0.14;
    state.rotY = 0.18;
    state.rotZ = 0.0;
    state.vRotX = 0;
    state.vRotY = 0;

    if (forceStarter || !hadStrokes) {
      seedStarterSculpture();
    }
    return strokes.length;
  }

  function setBackdropDimming(mirrorActive) {
    studioDome.uniforms.uOpacity.value = mirrorActive ? 0.34 : 1.0;
  }

  const _worldPt = new THREE.Vector3();
  const _localPt = new THREE.Vector3();

  function handToDrawWorld(hand, camera, outVec) {
    const drawZ = 0.35 + hand.cursor.z * 0.95;
    return projectCursorToWorldPlane(hand.cursor.x, hand.cursor.y, drawZ, camera, outVec);
  }

  function update(frame, dtSec, { camera, nowMs, reducedMotion = false }) {
    const dt = clamp(dtSec, 1 / 240, 0.1);
    const nowSec = nowMs * 0.001;
    const handHitPoints = [null, null];

    // 1. Two-Hand Bimanual Pinch: Cancel any pending micro-stroke & Zoom / 360° Orbit the Sculpture!
    if (frame.bimanual.active) {
      if (state.pendingPoints.length) {
        state.pendingPoints = [];
      }
      if (state.activeStroke) {
        state.activeStroke.finishStroke(nowMs);
        strokes.push(state.activeStroke);
        state.activeStroke = null;
      }
      state.drawHandId = null;
      state.isBimanual = true;
      state.vRotX = 0;
      state.vRotY = 0;

      state.scale = clamp(state.scale * frame.bimanual.deltaScale, 0.42, 3.1);
      state.rotZ -= frame.bimanual.deltaRoll * 0.72;
      state.rotY += frame.bimanual.deltaMidpoint.x * 3.1 + frame.bimanual.deltaDepthTilt * 1.7;
      state.rotX = clamp(state.rotX + frame.bimanual.deltaMidpoint.y * 2.1, -1.1, 1.1);
      state.x = clamp(state.x + frame.bimanual.deltaMidpoint.x * 2.4, -1.8, 1.8);
      state.y = clamp(state.y - frame.bimanual.deltaMidpoint.y * 1.7, -1.1, 1.1);
    } else {
      state.isBimanual = false;

      // 2. One-Hand Pinch: Extrude Sculpted 3D Venetian Glass Ribbon in Mid-Air!
      if (state.drawHandId !== null) {
        const h = frame.hands.find((hd) => hd.id === state.drawHandId && hd.active && hd.isPinched);
        if (!h) {
          // Pinch released -> finish ribbon cleanly with a tapered calligraphic tail!
          if (state.activeStroke) {
            state.activeStroke.finishStroke(nowMs);
            if (state.activeStroke.samples.length >= 3) {
              strokes.push(state.activeStroke);
            } else {
              sculptureGroup.remove(state.activeStroke.mesh);
              state.activeStroke.dispose();
            }
            state.activeStroke = null;
          }
          state.drawHandId = null;
          state.pendingPoints = [];
        } else {
          handToDrawWorld(h, camera, _worldPt);
          handHitPoints[h.id] = _worldPt.clone();

          // Convert world coordinate into the sculpture's local frame so strokes stay locked across 360° orbits!
          sculptureGroup.updateMatrixWorld(true);
          _localPt.copy(_worldPt);
          sculptureGroup.worldToLocal(_localPt);

          const speed = Math.hypot(h.velocity.x, h.velocity.y, h.velocity.z * 0.5);
          // Calligraphic speed-to-width response: slow deliberate sweep = lush wide ribbon; fast flick = sleek taper
          const ribbonWidth = clamp(0.165 - speed * 0.055, 0.055, 0.175) / Math.max(0.55, state.scale);
          // Use unwrapped continuous hand twist angle so ribbons never kink across 90°/180° boundaries
          let twistRad = h.twistAngle * 0.85;
          if (state.activeStroke && state.activeStroke.samples.length > 0) {
            const prevTwist = state.activeStroke.samples[state.activeStroke.samples.length - 1].twist;
            twistRad = prevTwist + clamp(twistRad - prevTwist, -0.16, 0.16);
          }

          if (!state.activeStroke) {
            state.pendingPoints.push({
              local: _localPt.clone(),
              world: _worldPt.clone(),
              width: ribbonWidth,
              twist: twistRad,
              t: nowMs
            });
            const origin = state.pendingPoints[0].world;
            const movedDist = origin.distanceTo(_worldPt);
            // Commit stroke once user intentionally sweeps > 0.09 world units (avoids accidental dots on 2H start)
            if (movedDist > 0.09) {
              const finish = FINISHES[finishIndex];
              state.activeStroke = new VolumetricRibbonStroke(finish);
              sculptureGroup.add(state.activeStroke.mesh);
              for (const pt of state.pendingPoints) {
                state.activeStroke.addSample(pt.local, pt.width, pt.twist, pt.t);
              }
              state.pendingPoints = [];
              state.lastDrawWorld.copy(_worldPt);
            }
          } else {
            const added = state.activeStroke.addSample(_localPt, ribbonWidth, twistRad, nowMs);
            if (added && !reducedMotion && Math.random() < 0.65) {
              emitSpark(_worldPt, state.activeStroke.finish.sparkColor);
            }
            state.lastDrawWorld.copy(_worldPt);
          }
        }
      } else {
        // Watch for new 1-hand pinch to start a fresh glass ribbon
        for (let s = 0; s < 2; s++) {
          const h = frame.hands[s];
          if (h.active && h.justPinched) {
            state.drawHandId = s;
            state.pendingPoints = [];
            handToDrawWorld(h, camera, _worldPt);
            sculptureGroup.updateMatrixWorld(true);
            _localPt.copy(_worldPt);
            sculptureGroup.worldToLocal(_localPt);
            state.pendingPoints.push({
              local: _localPt.clone(),
              world: _worldPt.clone(),
              width: 0.13 / Math.max(0.55, state.scale),
              twist: h.taffi ? h.taffi.angle * 1.35 : h.twistAngle,
              t: nowMs
            });
            break;
          }
        }
      }
    }

    // 3. Gentle Idle Gallery Turntable & Molten Glass Cooling Update
    if (!state.isBimanual && state.drawHandId === null && !reducedMotion) {
      state.rotY += dt * 0.14;
    }

    const follow = Math.min(1, dt * 15);
    sculptureGroup.position.x += (state.x - sculptureGroup.position.x) * follow;
    sculptureGroup.position.y += (state.y + (reducedMotion ? 0 : Math.sin(nowSec * 1.0) * 0.035) - sculptureGroup.position.y) * follow;
    sculptureGroup.scale.setScalar(sculptureGroup.scale.x + (state.scale - sculptureGroup.scale.x) * follow);
    sculptureGroup.rotation.x += (state.rotX - sculptureGroup.rotation.x) * follow;
    sculptureGroup.rotation.y += (state.rotY - sculptureGroup.rotation.y) * follow;
    sculptureGroup.rotation.z += (state.rotZ - sculptureGroup.rotation.z) * follow;

    // Cool down freshly extruded ribbons
    if (state.activeStroke) state.activeStroke.refreshCooling(nowMs);
    for (let i = Math.max(0, strokes.length - 3); i < strokes.length; i++) {
      strokes[i].refreshCooling(nowMs);
    }

    // Update rising kiln ember sparks
    const sArr = sparkGeo.attributes.position.array;
    for (let i = 0; i < sparkCount; i++) {
      const sp = sparks[i];
      if (sp.age < sp.maxAge) {
        sp.age += dt;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.z += sp.vz * dt;
        sp.vx *= Math.exp(-2.2 * dt);
        sArr[i * 3] = sp.x;
        sArr[i * 3 + 1] = sp.y;
        sArr[i * 3 + 2] = sp.z;
      } else {
        sArr[i * 3] = 999;
        sArr[i * 3 + 1] = 999;
        sArr[i * 3 + 2] = 999;
      }
    }
    sparkGeo.attributes.position.needsUpdate = true;

    return { handHitPoints };
  }

  return {
    id: 'blown-glass',
    title: 'Blown Glass',
    root,
    sculptureGroup,
    strokes,
    state,
    update,
    cycleFinish,
    getFinishLabel,
    undoStroke,
    reset: () => clearOrRestore({ forceStarter: false }),
    restoreStarter: () => clearOrRestore({ forceStarter: true }),
    setBackdropDimming
  };
}

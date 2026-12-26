import * as THREE from 'three';
import { projectCursorToWorldPlane } from '../hand-rig-3d.js';
import {
  createGrassPBRTextures,
  createLeafClusterTexture,
  createLunarSurfaceTexture,
  createRockPBRTextures,
  createStuccoPBRTextures,
  createTerracottaTileTextures,
  createVolumetricCloudTexture,
  createWoodPBRTextures
} from './island-textures.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function hillNoise(x, z) {
  return (
    Math.sin(x * 1.55 + 0.4) * Math.cos(z * 1.38 - 0.3) * 0.50 +
    Math.sin((x + z) * 2.35 + 1.1) * 0.28 +
    Math.cos(x * 3.1 - z * 2.2 + 0.7) * 0.16 +
    Math.sin(x * 5.2 + z * 4.7) * 0.06
  );
}

function getCoastWarp(angle) {
  return (
    1.0 +
    0.10 * Math.sin(angle * 3.0 + 0.4) +
    0.055 * Math.cos(angle * 5.0 - 0.8) +
    0.025 * Math.sin(angle * 8.0 + 1.2)
  );
}

function createSoftGlowSpriteTex(innerRgba, midRgba, outerRgba) {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size * 0.5, size * 0.5, 2, size * 0.5, size * 0.5, size * 0.5);
  g.addColorStop(0.0, innerRgba);
  g.addColorStop(0.32, midRgba);
  g.addColorStop(1.0, outerRgba);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Evaluates terrain elevation on top of the floating island crown
 */
function getPlateauHeight(x, z) {
  const angle = Math.atan2(z, x);
  const rNorm = Math.hypot(x, z) / (1.48 * getCoastWarp(angle));
  const edgeFade = 1.0 - smoothstep(0.70, 1.04, rNorm);

  // Higher sunlit knoll for the cottage (-0.34, -0.22)
  const cottageKnoll = Math.exp(-((x + 0.34) ** 2 + (z + 0.22) ** 2) * 1.45) * 0.28;
  // Carved mountain spring pond & stream channel toward cliff rim (+1.02, +0.68)
  const pondDip = Math.exp(-((x - 0.34) ** 2 + (z - 0.16) ** 2) * 3.6) * 0.20;
  const streamDist = Math.abs((x - 0.34) * 0.56 - (z - 0.16) * 0.83);
  const streamMask = smoothstep(0.18, 0.98, x * 0.72 + z * 0.55) * (1.0 - smoothstep(0.08, 0.28, streamDist));
  const streamDip = streamMask * 0.16;

  const base = 0.08 + hillNoise(x, z) * 0.14 + cottageKnoll - pondDip - streamDip;
  return base * edgeFade;
}

/**
 * Dynamic Photoreal Sky Dome (Afternoon -> Golden Sunset -> Starry Sapphire Moonlight)
 */
function createAtmosphereSky() {
  const uniforms = {
    uZenith: { value: new THREE.Color('#2c62a6') },
    uHorizon: { value: new THREE.Color('#e6d9c5') },
    uLower: { value: new THREE.Color('#2d415a') },
    uSunDir: { value: new THREE.Vector3(-0.5, 0.55, -0.45).normalize() },
    uSunColor: { value: new THREE.Color('#ffe0a8') },
    uNightFactor: { value: 0.0 },
    uTime: { value: 0.0 },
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
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uLower;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uNightFactor;
      uniform float uTime;
      uniform float uOpacity;
      varying vec3 vDir;

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      void main() {
        vec3 d = normalize(vDir);
        vec3 col;
        if (d.y >= -0.06) {
          float t = pow(clamp((d.y + 0.06) / 0.96, 0.0, 1.0), 0.58);
          col = mix(uHorizon, uZenith, t);
        } else {
          float t = clamp((-d.y - 0.06) / 0.65, 0.0, 1.0);
          col = mix(uHorizon, uLower, t);
        }

        // Subtle atmospheric horizon scattering haze + solar/lunar glow
        float horizonBand = exp(-abs(d.y + 0.02) * 7.5);
        col += uSunColor * horizonBand * (0.12 * (1.0 - uNightFactor * 0.8));

        float sunDot = max(0.0, dot(d, normalize(uSunDir)));
        col += uSunColor * (pow(sunDot, 7.0) * 0.24 + pow(sunDot, 42.0) * 0.34);

        // Delicate twinkling circular pinpoint stars + faint Milky Way band at night
        if (uNightFactor > 0.02 && d.y > -0.14) {
          float milky = exp(-pow(d.x * 0.65 + d.y * 0.55 - 0.18, 2.0) * 14.0) * smoothstep(-0.1, 0.3, d.y);
          col += vec3(0.08, 0.13, 0.22) * milky * uNightFactor;

          vec3 scaled = d * 82.0;
          vec3 cell = floor(scaled);
          vec3 local = fract(scaled) - 0.5;
          float r = hash31(cell);
          if (r > 0.966) {
            vec3 jitter = vec3(fract(r * 17.3), fract(r * 43.1), fract(r * 91.7)) - 0.5;
            float dist = length(local - jitter * 0.44);
            float pinpoint = smoothstep(0.15, 0.018, dist);
            float twinkle = 0.62 + 0.38 * sin(uTime * (1.6 + fract(r * 57.0) * 2.5) + r * 80.0);
            float starVis = smoothstep(-0.10, 0.20, d.y) * uNightFactor * twinkle * pinpoint;
            vec3 starTint = mix(vec3(0.84, 0.91, 1.0), vec3(1.0, 0.92, 0.78), fract(r * 31.0));
            col += starTint * starVis * 1.15;
          }
        }

        gl_FragColor = vec4(col, uOpacity);
      }
    `
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(26, 36, 24), mat);
  mesh.renderOrder = -10;
  return { mesh, uniforms, mat };
}

/**
 * Smooth High-Res Normal-Mapped Stratified Floating Island Landmass + Hanging Vines + Boulders
 */
function buildRealisticLandmass(pbr) {
  const group = new THREE.Group();

  // 1. Lush undulating meadow crown (smooth normals + grass PBR normal map + organic vertex colors)
  const topGeo = new THREE.CylinderGeometry(1.48, 1.40, 0.26, 72, 10, false);
  const topPos = topGeo.attributes.position;
  const topCols = new Float32Array(topPos.count * 3);

  const grassSun = new THREE.Color('#6f9f49');
  const grassMid = new THREE.Color('#477538');
  const grassMoss = new THREE.Color('#34582e');
  const pondBank = new THREE.Color('#4b5d4c');
  const earthRim = new THREE.Color('#68523d');
  const tmpC = new THREE.Color();

  for (let i = 0; i < topPos.count; i++) {
    let x = topPos.getX(i);
    let y = topPos.getY(i);
    let z = topPos.getZ(i);
    const angle = Math.atan2(z, x);
    const warp = getCoastWarp(angle);
    x *= warp;
    z *= warp;

    const plateauY = getPlateauHeight(x, z);
    if (y > 0) {
      y = plateauY + 0.055;
    } else {
      y = plateauY * 0.25 - 0.14 - Math.abs(hillNoise(x * 1.5, z * 1.5)) * 0.08;
    }
    topPos.setXYZ(i, x, y, z);

    const pondDist = Math.hypot(x - 0.34, z - 0.16);
    const rNorm = Math.hypot(x, z) / (1.48 * warp);
    if (y < 0.0) {
      tmpC.copy(earthRim).lerp(grassMoss, 0.35);
    } else if (pondDist < 0.50) {
      tmpC.copy(pondBank).lerp(grassMid, smoothstep(0.24, 0.50, pondDist));
    } else {
      const sunPatch = clamp((y - 0.04) * 2.3 + hillNoise(x * 2.2, z * 2.2) * 0.32, 0, 1);
      tmpC.copy(grassMid).lerp(grassSun, sunPatch);
      if (rNorm > 0.82) tmpC.lerp(grassMoss, smoothstep(0.82, 1.0, rNorm) * 0.52);
    }
    topCols[i * 3] = tmpC.r;
    topCols[i * 3 + 1] = tmpC.g;
    topCols[i * 3 + 2] = tmpC.b;
  }
  topGeo.setAttribute('color', new THREE.BufferAttribute(topCols, 3));
  topGeo.computeVertexNormals();

  const topMat = new THREE.MeshStandardMaterial({
    map: pbr.grass.map,
    normalMap: pbr.grass.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0
  });
  const topMesh = new THREE.Mesh(topGeo, topMat);
  topMesh.castShadow = true;
  topMesh.receiveShadow = true;
  group.add(topMesh);

  // 2. High-Resolution Smooth + Stratified Normal-Mapped Cliff Rock Underside
  const rockGeo = new THREE.ConeGeometry(1.44, 1.72, 64, 24, false);
  rockGeo.rotateX(Math.PI);
  rockGeo.translate(0, -0.88, 0);

  const rPos = rockGeo.attributes.position;
  const rCols = new Float32Array(rPos.count * 3);
  const rockLimestone = new THREE.Color('#9c866d');
  const rockBasalt = new THREE.Color('#6a625d');
  const rockCrevice = new THREE.Color('#3b3c46');
  const rockMoss = new THREE.Color('#476b3b');

  for (let i = 0; i < rPos.count; i++) {
    let x = rPos.getX(i);
    let y = rPos.getY(i);
    let z = rPos.getZ(i);
    const angle = Math.atan2(z, x);
    const depth = clamp(-y / 1.75, 0, 1);
    const warp = getCoastWarp(angle);

    // Multi-frequency geological rock ledges & weathered vertical fluting
    const strataLedge = Math.sin(depth * 19.0 + Math.sin(angle * 3.0) * 1.4) * 0.055 * (1 - depth * 0.35);
    const cragWave =
      Math.sin(angle * 6.0 + depth * 5.0) * 0.095 +
      Math.cos(angle * 11.0 - depth * 7.5) * 0.045;
    const bulge = depth < 0.93 ? Math.min(1.26, Math.pow(1.0 - depth, 0.68) / Math.max(0.06, 1.0 - depth)) : 1.0;

    const radialMult = warp * (1.0 + strataLedge + cragWave * (1 - depth * 0.3)) * bulge;
    x *= radialMult;
    z *= radialMult;
    if (depth > 0.78) {
      x += Math.pow((depth - 0.78) / 0.22, 1.5) * 0.16;
    }
    rPos.setXYZ(i, x, y, z);

    // Crevice AO + wet darkened zone directly behind the waterfall (+1.0, +0.68)
    const wetRock = Math.exp(-((x - 1.02) ** 2 + (z - 0.68) ** 2) * 5.5);
    tmpC.copy(rockLimestone).lerp(rockBasalt, smoothstep(0.12, 0.58, depth));
    tmpC.lerp(rockCrevice, smoothstep(0.50, 0.98, depth) * 0.75 + Math.max(0, -cragWave * 3.2) * 0.4);
    if (depth < 0.22 && hillNoise(x * 2.4, z * 2.4) > -0.12) {
      tmpC.lerp(rockMoss, (1 - depth / 0.22) * 0.62);
    }
    if (wetRock > 0.1) {
      tmpC.multiplyScalar(1 - wetRock * 0.42);
    }

    rCols[i * 3] = tmpC.r;
    rCols[i * 3 + 1] = tmpC.g;
    rCols[i * 3 + 2] = tmpC.b;
  }
  rockGeo.setAttribute('color', new THREE.BufferAttribute(rCols, 3));
  rockGeo.computeVertexNormals();

  const rockMat = new THREE.MeshStandardMaterial({
    map: pbr.rock.map,
    normalMap: pbr.rock.normalMap,
    normalScale: new THREE.Vector2(1.75, 1.75),
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02
  });
  const rockMesh = new THREE.Mesh(rockGeo, rockMat);
  rockMesh.castShadow = true;
  rockMesh.receiveShadow = true;
  group.add(rockMesh);

  // 3. Organic Craggy Floating Satellite Boulders (smooth normal-mapped rock)
  const shards = [];
  const shardSpecs = [
    { pos: [-1.18, -0.78, 0.66], s: 0.17, phase: 0.4 },
    { pos: [1.10, -0.94, -0.48], s: 0.15, phase: 1.9 },
    { pos: [-0.46, -1.58, -0.62], s: 0.13, phase: 3.1 },
    { pos: [0.62, -1.42, 0.80], s: 0.12, phase: 4.5 },
    { pos: [0.14, -1.94, 0.10], s: 0.095, phase: 5.4 },
    { pos: [-0.90, -1.22, -0.84], s: 0.11, phase: 2.6 }
  ];

  const baseBoulderGeo = new THREE.IcosahedronGeometry(1, 2);
  const bp = baseBoulderGeo.attributes.position;
  for (let i = 0; i < bp.count; i++) {
    const vx = bp.getX(i);
    const vy = bp.getY(i);
    const vz = bp.getZ(i);
    const n = 1.0 + hillNoise(vx * 2.1, vz * 2.1 + vy) * 0.24;
    bp.setXYZ(i, vx * n, vy * n * 1.15, vz * n);
  }
  baseBoulderGeo.computeVertexNormals();

  const boulderMat = new THREE.MeshStandardMaterial({
    map: pbr.rock.map,
    normalMap: pbr.rock.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    color: '#7a6c5e',
    roughness: 0.92
  });

  for (const sp of shardSpecs) {
    const m = new THREE.Mesh(baseBoulderGeo, boulderMat);
    m.position.set(...sp.pos);
    m.scale.set(sp.s * 1.1, sp.s * 1.25, sp.s * 0.9);
    m.rotation.set(sp.phase, sp.phase * 1.3, 0.4);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    shards.push({ mesh: m, baseY: sp.pos[1], phase: sp.phase });
  }

  // 4. Mossy limestone rim boulders nestled along the meadow cliff edge (organic transition to stratified rock)
  const vines = [];
  for (let v = 0; v < 14; v++) {
    const ang = (v / 14) * Math.PI * 2 + 0.18;
    if (ang > 0.38 && ang < 0.86) continue; // keep waterfall outlet open
    const r = 1.38 * getCoastWarp(ang);
    const rx = Math.cos(ang) * r;
    const rz = Math.sin(ang) * r;
    const sc = 0.09 + hash1(v * 17) * 0.10;
    const rimRock = new THREE.Mesh(baseBoulderGeo, boulderMat);
    rimRock.position.set(rx, -0.05 - hash1(v * 23) * 0.04, rz);
    rimRock.scale.set(sc * 1.35, sc * 0.72, sc * 1.1);
    rimRock.rotation.set(0.2, ang, 0.15);
    rimRock.castShadow = true;
    rimRock.receiveShadow = true;
    group.add(rimRock);
  }

  // 5. Shoreline River Stones & Curved Flagstone Garden Path
  const stonePositions = [];
  // Pond rim river pebbles
  for (let s = 0; s < 22; s++) {
    const a = (s / 22) * Math.PI * 2;
    if (a > 0.3 && a < 1.05) continue; // opening for waterfall outlet
    const rx = 0.34 + Math.cos(a) * (0.39 + hash1(s * 7) * 0.08);
    const rz = 0.16 + Math.sin(a) * (0.36 + hash1(s * 11) * 0.08);
    stonePositions.push({
      x: rx,
      y: getPlateauHeight(rx, rz) + 0.04,
      z: rz,
      sx: 0.045 + hash1(s * 3) * 0.045,
      sy: 0.025 + hash1(s * 5) * 0.022,
      sz: 0.04 + hash1(s * 9) * 0.04,
      ry: a
    });
  }
  // Curved warm flagstone stepping path from cottage front door to footbridge
  for (let p = 0; p < 9; p++) {
    const u = p / 8;
    const px = lerp(-0.14, 0.48, u) + Math.sin(u * Math.PI) * 0.06;
    const pz = lerp(0.02, 0.56, u) + Math.sin(u * Math.PI) * 0.10;
    stonePositions.push({
      x: px,
      y: getPlateauHeight(px, pz) + 0.056,
      z: pz,
      sx: 0.065,
      sy: 0.014,
      sz: 0.052,
      ry: u * 1.4
    });
  }

  const stoneInst = new THREE.InstancedMesh(baseBoulderGeo, boulderMat, stonePositions.length);
  stoneInst.castShadow = true;
  stoneInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  stonePositions.forEach((st, idx) => {
    dummy.position.set(st.x, st.y, st.z);
    dummy.rotation.set(0, st.ry, 0);
    dummy.scale.set(st.sx, st.sy, st.sz);
    dummy.updateMatrix();
    stoneInst.setMatrixAt(idx, dummy.matrix);
  });
  stoneInst.instanceMatrix.needsUpdate = true;
  group.add(stoneInst);

  return { group, shards, vines };
}

/**
 * 1,100 Instanced Wind-Swaying Meadow Grass Tufts (1 draw call + GPU vertex wind wave!)
 */
function buildInstancedMeadowGrass() {
  // Curved 3-blade grass tuft cluster geometry
  const bladePositions = [];
  const bladeNormals = [];
  const angles = [0, 2.09, 4.18];
  for (const a of angles) {
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const w = 0.011;
    const h = 0.088;
    const bend = 0.022;
    const px = -sa * w;
    const pz = ca * w;
    // Lower quad (2 triangles) + tapered curved tip (1 triangle)
    const p0 = [-px, 0, -pz];
    const p1 = [px, 0, pz];
    const p2 = [-px * 0.55 + ca * bend * 0.4, h * 0.55, -pz * 0.55 + sa * bend * 0.4];
    const p3 = [px * 0.55 + ca * bend * 0.4, h * 0.55, pz * 0.55 + sa * bend * 0.4];
    const p4 = [ca * bend, h, sa * bend];

    const tris = [p0, p1, p3, p0, p3, p2, p2, p3, p4];
    for (const v of tris) {
      bladePositions.push(v[0], v[1], v[2]);
      bladeNormals.push(ca * 0.25, 0.94, sa * 0.25);
    }
  }
  const tuftGeo = new THREE.BufferGeometry();
  tuftGeo.setAttribute('position', new THREE.Float32BufferAttribute(bladePositions, 3));
  tuftGeo.setAttribute('normal', new THREE.Float32BufferAttribute(bladeNormals, 3));

  const windUniform = { value: 0 };
  const grassMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.78,
    metalness: 0.0,
    side: THREE.DoubleSide
  });
  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windUniform;
    shader.vertexShader = `uniform float uWindTime;\n` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       vec4 instOrigin = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
       float swayAmt = clamp(position.y / 0.088, 0.0, 1.0);
       float wave = sin(uWindTime * 2.1 + instOrigin.x * 3.6 + instOrigin.z * 2.8) * 0.024 * swayAmt * swayAmt;
       transformed.x += wave;
       transformed.z += wave * 0.55;`
    );
  };

  const placements = [];
  for (let i = 0; i < 1450; i++) {
    const a = hash1(i * 19.3) * Math.PI * 2;
    const r = Math.sqrt(hash1(i * 31.7)) * 1.34 * getCoastWarp(a);
    const gx = Math.cos(a) * r;
    const gz = Math.sin(a) * r;

    // Exclude pond, stream outlet, and cottage foundation footprint
    if (Math.hypot(gx - 0.34, gz - 0.16) < 0.44) continue;
    if (Math.hypot(gx + 0.34, gz + 0.22) < 0.38) continue;
    const streamDist = Math.abs((gx - 0.34) * 0.56 - (gz - 0.16) * 0.83);
    if (gx > 0.32 && gz > 0.12 && streamDist < 0.22) continue;

    placements.push({
      x: gx,
      y: getPlateauHeight(gx, gz) + 0.048,
      z: gz,
      rotY: hash1(i * 7.1) * Math.PI * 2,
      scale: 0.65 + hash1(i * 13.7) * 0.78,
      tone: hash1(i * 23.9)
    });
  }

  const inst = new THREE.InstancedMesh(tuftGeo, grassMat, placements.length);
  inst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const cA = new THREE.Color('#477837');
  const cB = new THREE.Color('#7ca84b');
  const cC = new THREE.Color('#3a6130');
  const tmpC = new THREE.Color();

  placements.forEach((p, idx) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, p.rotY, 0);
    dummy.scale.set(p.scale, p.scale, p.scale);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);

    tmpC.copy(cA).lerp(p.tone > 0.35 ? cB : cC, Math.abs(p.tone - 0.35) * 1.3);
    inst.setColorAt(idx, tmpC);
  });
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;

  return { mesh: inst, windUniform };
}

/**
 * Realistic Rippling Fresnel Mountain Pond + Cascading Waterfall + Droplet Spray & Mist
 */
function buildRealisticWater() {
  const group = new THREE.Group();

  const pondUniforms = {
    uTime: { value: 0 },
    uSkyColor: { value: new THREE.Color('#7eb7d9') },
    uDeepColor: { value: new THREE.Color('#134d59') },
    uShallowColor: { value: new THREE.Color('#4ab5b6') },
    uSunColor: { value: new THREE.Color('#fff0cf') }
  };

  const pondMat = new THREE.ShaderMaterial({
    uniforms: pondUniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSkyColor;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSunColor;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      void main() {
        vec2 c = vUv - 0.5;
        float r = length(c) * 2.0;
        if (r > 1.0) discard;

        // Animated ripples + caustic shimmer
        float rip1 = sin(r * 24.0 - uTime * 2.8) * 0.5 + 0.5;
        float rip2 = sin(c.x * 32.0 + c.y * 22.0 + uTime * 2.1) * 0.5 + 0.5;
        float ripple = rip1 * 0.55 + rip2 * 0.45;

        vec3 waterCol = mix(uDeepColor, uShallowColor, smoothstep(0.15, 0.92, r));
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(0.0, viewDir.y), 2.4);
        waterCol = mix(waterCol, uSkyColor, clamp(fresnel * 0.62 + 0.12, 0.0, 0.78));

        // Subtle sparkling specular highlights & shore foam
        float glint = smoothstep(0.76, 0.98, ripple) * 0.42;
        float shoreFoam = smoothstep(0.84, 0.98, r) * (0.45 + 0.55 * rip2);
        waterCol += uSunColor * glint + vec3(0.95, 0.98, 1.0) * shoreFoam * 0.35;

        float edgeAlpha = (1.0 - smoothstep(0.86, 1.0, r)) * 0.88;
        gl_FragColor = vec4(waterCol, edgeAlpha);
      }
    `
  });

  const pondMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 0.84), pondMat);
  pondMesh.rotation.x = -Math.PI * 0.5;
  pondMesh.position.set(0.34, 0.032, 0.16);
  group.add(pondMesh);

  // Flowing stream channel connecting pond to waterfall lip
  const streamUniforms = {
    uTime: { value: 0 },
    uTint: { value: new THREE.Color('#5ec7cc') },
    uSunColor: { value: new THREE.Color('#fff2d4') }
  };

  const streamMat = new THREE.ShaderMaterial({
    uniforms: streamUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uTint;
      uniform vec3 uSunColor;
      varying vec2 vUv;

      void main() {
        float flow = vUv.y * 5.5 + uTime * 3.1;
        float s1 = sin(vUv.x * 24.0 + sin(flow * 1.5)) * 0.5 + 0.5;
        float s2 = sin(vUv.x * 46.0 - flow * 2.4) * 0.5 + 0.5;
        float foam = smoothstep(0.54, 0.90, s1 * 0.55 + s2 * 0.45);
        float lip = smoothstep(0.84, 0.99, vUv.y);
        vec3 col = mix(uTint, uSunColor * 0.4 + vec3(0.62, 0.66, 0.70), clamp(foam * 0.72 + lip * 0.85, 0.0, 1.0));
        float sideFade = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
        float bottomFade = smoothstep(0.0, 0.44, vUv.y);
        gl_FragColor = vec4(col, (0.62 + foam * 0.30) * sideFade * bottomFade);
      }
    `
  });

  const streamMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.88), streamMat);
  streamMesh.rotation.x = -Math.PI * 0.5;
  streamMesh.rotation.z = -0.62;
  streamMesh.position.set(0.75, 0.025, 0.47);
  group.add(streamMesh);

  // Curved cascading waterfall ribbon plunging into vapor mist
  const fallWidth = 0.36;
  const fallHeight = 2.04;
  const fallGeo = new THREE.PlaneGeometry(fallWidth, fallHeight, 8, 28);
  const fp = fallGeo.attributes.position;
  for (let i = 0; i < fp.count; i++) {
    const x = fp.getX(i);
    const y = fp.getY(i);
    const t = (fallHeight * 0.5 - y) / fallHeight;
    const archOut = Math.pow(t, 0.52) * 0.30;
    const widen = 1.0 + t * 0.42;
    fp.setXYZ(i, x * widen, -t * fallHeight, archOut);
  }
  fallGeo.computeVertexNormals();
  const fallMesh = new THREE.Mesh(fallGeo, streamMat);
  fallMesh.position.set(1.04, 0.015, 0.68);
  fallMesh.rotation.y = 0.96;
  group.add(fallMesh);

  // Billowing waterfall mist puffs + glistening spray droplets
  const mistTex = createSoftGlowSpriteTex(
    'rgba(248, 252, 255, 0.56)',
    'rgba(220, 238, 248, 0.22)',
    'rgba(220, 238, 248, 0.0)'
  );
  const mistPuffs = [];
  for (let i = 0; i < 16; i++) {
    const mat = new THREE.SpriteMaterial({
      map: mistTex,
      transparent: true,
      opacity: 0.45,
      depthWrite: false
    });
    const sp = new THREE.Sprite(mat);
    group.add(sp);
    mistPuffs.push({ sprite: sp, mat, phase: i / 16 });
  }

  function updateWater(nowSec, nightFactor, duskFactor) {
    pondUniforms.uTime.value = nowSec;
    streamUniforms.uTime.value = nowSec;

    pondUniforms.uSkyColor.value
      .set('#89c2e3')
      .lerp(new THREE.Color('#f0a272'), duskFactor * 0.85)
      .lerp(new THREE.Color('#274068'), nightFactor * 0.9);
    pondUniforms.uSunColor.value
      .set('#fff2d6')
      .lerp(new THREE.Color('#ffad66'), duskFactor)
      .lerp(new THREE.Color('#b6d0f5'), nightFactor);
    streamUniforms.uTint.value
      .set('#5ec8ce')
      .lerp(new THREE.Color('#6991a8'), duskFactor * 0.45)
      .lerp(new THREE.Color('#2a5578'), nightFactor * 0.78);
    streamUniforms.uSunColor.value.copy(pondUniforms.uSunColor.value);

    for (const mp of mistPuffs) {
      const life = (nowSec * 0.42 + mp.phase) % 1.0;
      const sx = Math.sin(mp.phase * 19.0 + nowSec * 0.8) * 0.18 * life;
      const sz = Math.cos(mp.phase * 13.0 + nowSec * 0.6) * 0.18 * life;
      mp.sprite.position.set(
        1.20 + sx + life * 0.22,
        -0.25 - life * 1.48,
        0.81 + sz + life * 0.14
      );
      const sc = 0.22 + life * 0.56;
      mp.sprite.scale.set(sc, sc, 1);
      mp.mat.opacity = Math.sin(life * Math.PI) * (0.48 - nightFactor * 0.20);
    }
  }

  return { group, updateWater };
}

/**
 * Detailed Storybook Stone-and-Timber Cottage with Shingle Roof, Mullioned Windows, Shutters & Footbridge
 */
function buildDetailedCottageAndBridge(pbr) {
  const group = new THREE.Group();

  const cottage = new THREE.Group();
  const cx = -0.34;
  const cz = -0.22;
  const cy = getPlateauHeight(cx, cz) + 0.015;
  cottage.position.set(cx, cy, cz);
  cottage.rotation.y = 0.48;
  group.add(cottage);

  // Stone foundation masonry nested deeply into the hillside
  const stoneMat = new THREE.MeshStandardMaterial({
    map: pbr.rock.map,
    normalMap: pbr.rock.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    color: '#8f8476',
    roughness: 0.94
  });
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.24, 0.42), stoneMat);
  plinth.position.y = -0.06;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  cottage.add(plinth);

  // Textured lime-plaster stucco walls
  const stuccoMat = new THREE.MeshStandardMaterial({
    map: pbr.stucco.map,
    normalMap: pbr.stucco.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.88
  });
  const walls = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.30, 0.36), stuccoMat);
  walls.position.y = 0.18;
  walls.castShadow = true;
  walls.receiveShadow = true;
  cottage.add(walls);

  // Weathered oak half-timber posts, horizontal belt beam & eaves
  const woodMat = new THREE.MeshStandardMaterial({
    map: pbr.wood.map,
    normalMap: pbr.wood.normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 0.86
  });
  for (const bx of [-0.222, 0.222]) {
    for (const bz of [-0.182, 0.182]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.31, 0.032), woodMat);
      post.position.set(bx, 0.18, bz);
      post.castShadow = true;
      cottage.add(post);
    }
  }
  // Horizontal timber stringcourse
  const belt = new THREE.Mesh(new THREE.BoxGeometry(0.455, 0.024, 0.375), woodMat);
  belt.position.y = 0.32;
  cottage.add(belt);

  // Layered Terracotta Shingle Pitched Roof (separate left & right tiled planes for crisp UVs + ridge cap!)
  const tileMat = new THREE.MeshStandardMaterial({
    map: pbr.tiles.map,
    normalMap: pbr.tiles.normalMap,
    normalScale: new THREE.Vector2(1.5, 1.5),
    roughness: 0.76
  });

  // Gable attic fill triangles under the eaves
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-0.225, 0);
  gableShape.lineTo(0, 0.23);
  gableShape.lineTo(0.225, 0);
  gableShape.closePath();
  const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: 0.355, bevelEnabled: false });
  gableGeo.translate(0, 0, -0.1775);
  const gableMesh = new THREE.Mesh(gableGeo, stuccoMat);
  gableMesh.position.y = 0.325;
  gableMesh.castShadow = true;
  gableMesh.receiveShadow = true;
  cottage.add(gableMesh);

  // Overhanging tiled roof slopes
  const slopeLen = 0.36;
  const roofDepth = 0.48;
  const slopeGeo = new THREE.BoxGeometry(slopeLen, 0.026, roofDepth);
  const slopeAngle = 0.78;
  const leftSlope = new THREE.Mesh(slopeGeo, tileMat);
  leftSlope.position.set(-0.135, 0.445, 0);
  leftSlope.rotation.z = slopeAngle;
  leftSlope.castShadow = true;
  leftSlope.receiveShadow = true;
  cottage.add(leftSlope);

  const rightSlope = new THREE.Mesh(slopeGeo, tileMat);
  rightSlope.position.set(0.135, 0.445, 0);
  rightSlope.rotation.z = -slopeAngle;
  rightSlope.castShadow = true;
  rightSlope.receiveShadow = true;
  cottage.add(rightSlope);

  // Clay ridge cap beam along roof apex
  const ridgeCap = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, roofDepth + 0.015, 8), tileMat);
  ridgeCap.rotation.x = Math.PI * 0.5;
  ridgeCap.position.set(0, 0.57, 0);
  cottage.add(ridgeCap);

  // Stone chimney with capstone collar
  const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.24, 0.082), stoneMat);
  chimney.position.set(-0.12, 0.50, -0.06);
  chimney.castShadow = true;
  cottage.add(chimney);

  const chimneyCap = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.025, 0.105), stoneMat);
  chimneyCap.position.set(-0.12, 0.625, -0.06);
  cottage.add(chimneyCap);

  // Recessed Oak Front Door + Stone Step + Small Roof Awning
  const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.175, 0.024), woodMat);
  doorFrame.position.set(-0.08, 0.12, 0.18);
  cottage.add(doorFrame);

  const doorPanel = new THREE.Mesh(
    new THREE.BoxGeometry(0.086, 0.155, 0.028),
    new THREE.MeshStandardMaterial({ map: pbr.wood.map, color: '#845938', roughness: 0.8 })
  );
  doorPanel.position.set(-0.08, 0.115, 0.184);
  cottage.add(doorPanel);

  const doorstep = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.032, 0.09), stoneMat);
  doorstep.position.set(-0.08, 0.045, 0.22);
  cottage.add(doorstep);

  // Warm Glowing Mullioned Windows with Wooden Shutters & Geranium Flowerboxes
  const windowGlassMat = new THREE.MeshStandardMaterial({
    color: '#ffe8b6',
    emissive: new THREE.Color('#ffaa38'),
    emissiveIntensity: 0.45,
    roughness: 0.15,
    metalness: 0.08
  });
  const shutterMat = new THREE.MeshStandardMaterial({ color: '#456858', roughness: 0.82 });
  const bloomMat = new THREE.MeshStandardMaterial({ color: '#d8584a', roughness: 0.8 });

  function addMullionedWindow(x, y, z, rotY, hasFlowerbox = false) {
    const wg = new THREE.Group();
    wg.position.set(x, y, z);
    wg.rotation.y = rotY;
    cottage.add(wg);

    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.116, 0.11, 0.02), woodMat);
    wg.add(frame);

    const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.092, 0.086), windowGlassMat);
    glass.position.z = 0.011;
    wg.add(glass);

    // Cross muntin bars
    const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.09, 0.014), woodMat);
    vBar.position.z = 0.012;
    wg.add(vBar);
    const hBar = new THREE.Mesh(new THREE.BoxGeometry(0.096, 0.008, 0.014), woodMat);
    hBar.position.z = 0.012;
    wg.add(hBar);

    // Louvered wooden shutters
    for (const sx of [-0.075, 0.075]) {
      const sh = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.105, 0.014), shutterMat);
      sh.position.set(sx, 0, 0.008);
      wg.add(sh);
    }

    if (hasFlowerbox) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.028, 0.036), woodMat);
      box.position.set(0, -0.068, 0.02);
      wg.add(box);
      for (const fx of [-0.035, 0, 0.035]) {
        const fl = new THREE.Mesh(new THREE.SphereGeometry(0.016, 7, 6), bloomMat);
        fl.position.set(fx, -0.048, 0.024);
        wg.add(fl);
      }
    }
  }

  addMullionedWindow(0.09, 0.185, 0.182, 0, true);
  addMullionedWindow(0.222, 0.185, 0.0, Math.PI * 0.5, true);
  addMullionedWindow(0.0, 0.185, -0.182, Math.PI, false);

  const cottageGlowLight = new THREE.PointLight('#ffaa42', 0.35, 2.8, 1.5);
  cottageGlowLight.position.set(0.16, 0.22, 0.38);
  cottage.add(cottageGlowLight);

  // Soft curling chimney smoke wisps
  const smokeTex = createSoftGlowSpriteTex(
    'rgba(248, 244, 238, 0.38)',
    'rgba(226, 222, 216, 0.14)',
    'rgba(226, 222, 216, 0.0)'
  );
  const smokePuffs = [];
  for (let i = 0; i < 10; i++) {
    const mat = new THREE.SpriteMaterial({
      map: smokeTex,
      transparent: true,
      opacity: 0.28,
      depthWrite: false
    });
    const sp = new THREE.Sprite(mat);
    cottage.add(sp);
    smokePuffs.push({ sprite: sp, mat, phase: i / 10 });
  }

  // --- Arched Timber & Stone Footbridge spanning the Waterfall Stream ---
  const bridge = new THREE.Group();
  bridge.position.set(0.68, 0.085, 0.42);
  bridge.rotation.y = 0.96;
  group.add(bridge);

  for (let p = -4; p <= 4; p++) {
    const u = p / 4;
    const archY = (1 - u * u) * 0.075;
    const plank = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.02, 0.042), woodMat);
    plank.position.set(0, archY, u * 0.22);
    plank.rotation.x = u * 0.32;
    plank.castShadow = true;
    plank.receiveShadow = true;
    bridge.add(plank);
  }
  for (const sx of [-0.105, 0.105]) {
    const railCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx, 0.11, -0.22),
      new THREE.Vector3(sx, 0.19, 0),
      new THREE.Vector3(sx, 0.11, 0.22)
    ]);
    const rail = new THREE.Mesh(new THREE.TubeGeometry(railCurve, 12, 0.009, 6, false), woodMat);
    rail.castShadow = true;
    bridge.add(rail);
    for (const sz of [-0.20, 0, 0.20]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.12, 0.018), woodMat);
      post.position.set(sx, 0.06 + (sz === 0 ? 0.05 : 0), sz);
      post.castShadow = true;
      bridge.add(post);
    }
  }

  // Warm iron-and-glass garden lantern post beside the footpath
  const ironMat = new THREE.MeshStandardMaterial({ color: '#2b2d32', roughness: 0.45, metalness: 0.72 });
  const lanternPost = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.014, 0.26, 8), ironMat);
  lanternPost.position.set(0.22, 0.14, 0.56);
  lanternPost.castShadow = true;
  group.add(lanternPost);

  const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.035, 6), ironMat);
  lanternCap.position.set(0.22, 0.295, 0.56);
  group.add(lanternCap);

  const lanternGlassMat = new THREE.MeshStandardMaterial({
    color: '#fff2c8',
    emissive: new THREE.Color('#ffae38'),
    emissiveIntensity: 0.75,
    roughness: 0.18
  });
  const lanternGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.020, 0.045, 6), lanternGlassMat);
  lanternGlass.position.set(0.22, 0.26, 0.56);
  group.add(lanternGlass);

  const lanternLight = new THREE.PointLight('#ffb142', 0.35, 2.2, 1.7);
  lanternLight.position.set(0.22, 0.27, 0.56);
  group.add(lanternLight);

  function updateCottage(nowSec, nightFactor, duskFactor) {
    const warmth = clamp(nightFactor * 1.0 + duskFactor * 0.62, 0, 1);
    windowGlassMat.emissiveIntensity = lerp(0.25, 2.6, warmth);
    cottageGlowLight.intensity = lerp(0.18, 2.5, warmth);
    lanternGlassMat.emissiveIntensity = lerp(0.35, 2.8, warmth);
    lanternLight.intensity = lerp(0.12, 1.85, warmth);

    for (const sp of smokePuffs) {
      const life = (nowSec * 0.22 + sp.phase) % 1.0;
      sp.sprite.position.set(
        -0.12 + Math.sin(nowSec * 0.85 + sp.phase * 8) * 0.055 * life + life * 0.16,
        0.66 + life * 0.68,
        -0.06 - life * 0.09
      );
      const sc = 0.075 + life * 0.24;
      sp.sprite.scale.set(sc, sc, 1);
      sp.mat.opacity = Math.sin(life * Math.PI) * 0.30;
    }
  }

  return { group, updateCottage };
}

/**
 * Realistic Branching Organic Trees (with Layered Botanical Leaf-Cluster Cards casting Dappled Shadows!)
 * + Soft Volumetric Sky Clouds + Evening Fireflies
 */
function buildBotanicalTreesCloudsAndFireflies(pbr) {
  const floraGroup = new THREE.Group();
  const trunkMat = new THREE.MeshStandardMaterial({
    map: pbr.wood.map,
    normalMap: pbr.wood.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    color: '#6e523c',
    roughness: 0.92
  });

  const treeSpecs = [
    { x: -0.94, z: -0.44, s: 1.15 },
    { x: -0.78, z: -0.88, s: 0.92 },
    { x: -0.18, z: -0.94, s: 1.08 },
    { x: 0.44, z: -0.84, s: 1.00 },
    { x: 0.94, z: -0.46, s: 0.92 },
    { x: -1.06, z: 0.24, s: 0.96 },
    { x: -0.78, z: 0.70, s: 0.82 },
    { x: -0.24, z: 0.96, s: 0.72 },
    { x: 1.02, z: -0.04, s: 0.78 }
  ];

  const leafInstances = [];

  for (let i = 0; i < treeSpecs.length; i++) {
    const sp = treeSpecs[i];
    const baseY = getPlateauHeight(sp.x, sp.z) + 0.03;
    const h = 0.34 * sp.s;

    // Curved organic main trunk
    const leanX = (hash1(i * 11) - 0.5) * 0.08 * sp.s;
    const leanZ = (hash1(i * 17) - 0.5) * 0.08 * sp.s;
    const trunkCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sp.x, baseY - 0.02, sp.z),
      new THREE.Vector3(sp.x + leanX * 0.5, baseY + h * 0.5, sp.z + leanZ * 0.5),
      new THREE.Vector3(sp.x + leanX, baseY + h, sp.z + leanZ)
    ]);
    const trunkMesh = new THREE.Mesh(
      new THREE.TubeGeometry(trunkCurve, 8, 0.028 * sp.s, 7, false),
      trunkMat
    );
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    floraGroup.add(trunkMesh);

    const crownOrigin = new THREE.Vector3(sp.x + leanX, baseY + h, sp.z + leanZ);

    // 3 spreading organic wooden boughs + lush clustered botanical foliage cards around each tip
    for (let b = 0; b < 3; b++) {
      const bAng = (b / 3) * Math.PI * 2 + i * 0.7;
      const bReach = (0.11 + hash1(i * 7 + b) * 0.07) * sp.s;
      const bLift = (0.09 + hash1(i * 13 + b) * 0.07) * sp.s;
      const tip = new THREE.Vector3(
        crownOrigin.x + Math.cos(bAng) * bReach,
        crownOrigin.y + bLift,
        crownOrigin.z + Math.sin(bAng) * bReach
      );
      const bCurve = new THREE.LineCurve3(crownOrigin, tip);
      const bMesh = new THREE.Mesh(new THREE.TubeGeometry(bCurve, 4, 0.013 * sp.s, 5, false), trunkMat);
      bMesh.castShadow = true;
      floraGroup.add(bMesh);

      // Arrange 15 feathery botanical leaf-cluster cards spherically around each branch tip!
      for (let c = 0; c < 15; c++) {
        const seed = i * 97 + b * 31 + c * 7;
        const theta = hash1(seed) * Math.PI * 2;
        const phi = Math.acos(2 * hash1(seed + 1) - 1);
        const rad = (0.03 + Math.pow(hash1(seed + 2), 0.6) * 0.14) * sp.s;
        const lx = tip.x + Math.sin(phi) * Math.cos(theta) * rad;
        const ly = tip.y + Math.cos(phi) * rad * 0.85 + 0.02 * sp.s;
        const lz = tip.z + Math.sin(phi) * Math.sin(theta) * rad;

        leafInstances.push({
          x: lx,
          y: ly,
          z: lz,
          rx: (hash1(seed + 3) - 0.5) * Math.PI,
          ry: hash1(seed + 4) * Math.PI * 2,
          rz: (hash1(seed + 5) - 0.5) * Math.PI,
          scale: (0.13 + hash1(seed + 6) * 0.09) * sp.s,
          sunBoost: clamp((ly - crownOrigin.y) / (0.24 * sp.s), 0, 1)
        });
      }
    }
  }

  // Render all ~405 botanical leaf clusters in ONE instanced draw call (with alphaTest shadows + GPU wind!)
  const leafCardGeo = new THREE.PlaneGeometry(1, 1);
  const leafWindUniform = { value: 0 };
  const leafMat = new THREE.MeshStandardMaterial({
    map: pbr.leaves,
    alphaTest: 0.42,
    roughness: 0.82,
    metalness: 0.0,
    side: THREE.DoubleSide
  });
  leafMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = leafWindUniform;
    shader.vertexShader = `uniform float uWindTime;\n` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       vec4 wOrig = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
       float flutter = sin(uWindTime * 1.9 + wOrig.x * 4.5 + wOrig.z * 3.8) * 0.018;
       transformed.x += flutter;
       transformed.y += flutter * 0.35;`
    );
  };

  const leafInst = new THREE.InstancedMesh(leafCardGeo, leafMat, leafInstances.length);
  leafInst.castShadow = true;
  leafInst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const cDeep = new THREE.Color('#4c7542');
  const cSunlit = new THREE.Color('#95b864');
  const tmpC = new THREE.Color();

  leafInstances.forEach((lf, idx) => {
    dummy.position.set(lf.x, lf.y, lf.z);
    dummy.rotation.set(lf.rx, lf.ry, lf.rz);
    dummy.scale.setScalar(lf.scale);
    dummy.updateMatrix();
    leafInst.setMatrixAt(idx, dummy.matrix);

    tmpC.copy(cDeep).lerp(cSunlit, lf.sunBoost * 0.78 + hash1(idx * 5) * 0.22);
    leafInst.setColorAt(idx, tmpC);
  });
  leafInst.instanceMatrix.needsUpdate = true;
  if (leafInst.instanceColor) leafInst.instanceColor.needsUpdate = true;
  floraGroup.add(leafInst);

  // Soft Volumetric Sky Clouds (drifting in the upper sky behind/around the island so they never obscure the cliff)
  const clouds = [];
  const cloudSprites = [];
  const cloudSpecs = [
    { radius: 2.85, angle: 3.65, y: 1.05, speed: 0.022, scale: 1.05 },
    { radius: 3.10, angle: 5.55, y: 0.92, speed: 0.018, scale: 0.95 },
    { radius: 2.95, angle: 4.55, y: 1.36, speed: 0.015, scale: 0.88 }
  ];

  for (const cs of cloudSpecs) {
    const cg = new THREE.Group();
    const puffs = [
      [0, 0, 0, 1.15, 0.62],
      [-0.42, -0.05, 0.06, 0.82, 0.50],
      [0.44, -0.04, -0.05, 0.86, 0.52],
      [0.10, 0.16, 0.04, 0.78, 0.48],
      [-0.18, 0.12, -0.06, 0.72, 0.46]
    ];
    for (const [px, py, pz, sx, sy] of puffs) {
      const sm = new THREE.SpriteMaterial({
        map: pbr.cloud,
        color: '#fff9f0',
        transparent: true,
        opacity: 0.68,
        depthWrite: false
      });
      const sp = new THREE.Sprite(sm);
      sp.position.set(px, py, pz);
      sp.scale.set(sx, sy, 1);
      cg.add(sp);
      cloudSprites.push(sm);
    }
    cg.scale.setScalar(cs.scale);
    floraGroup.add(cg);
    clouds.push({ group: cg, ...cs });
  }

  // Evening fireflies hovering gently over the meadow & pond
  const fireflyCount = 42;
  const fireflyPos = new Float32Array(fireflyCount * 3);
  const fireflySeeds = [];
  for (let i = 0; i < fireflyCount; i++) {
    const a = hash1(i * 41) * Math.PI * 2;
    const r = 0.22 + hash1(i * 53) * 1.12;
    fireflySeeds.push({
      bx: Math.cos(a) * r,
      by: 0.22 + hash1(i * 61) * 0.58,
      bz: Math.sin(a) * r,
      phase: hash1(i * 67) * Math.PI * 2,
      speed: 0.65 + hash1(i * 71) * 0.85
    });
  }
  const ffGeo = new THREE.BufferGeometry();
  ffGeo.setAttribute('position', new THREE.BufferAttribute(fireflyPos, 3));
  const ffTex = createSoftGlowSpriteTex(
    'rgba(255, 244, 178, 1.0)',
    'rgba(255, 196, 86, 0.62)',
    'rgba(255, 178, 56, 0.0)'
  );
  const ffMat = new THREE.PointsMaterial({
    map: ffTex,
    size: 0.11,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const fireflies = new THREE.Points(ffGeo, ffMat);
  floraGroup.add(fireflies);

  const cCloudTarget = new THREE.Color();

  function updateAmbient(nowSec, nightFactor, duskFactor, reducedMotion) {
    if (!reducedMotion) {
      leafWindUniform.value = nowSec;
    }

    cCloudTarget
      .set('#fffbf4')
      .lerp(new THREE.Color('#ffbd96'), duskFactor * 0.82)
      .lerp(new THREE.Color('#425b85'), nightFactor * 0.88);
    const cloudAlpha = lerp(0.68, 0.42, nightFactor);
    for (const sm of cloudSprites) {
      sm.color.copy(cCloudTarget);
      sm.opacity = cloudAlpha;
    }

    for (const c of clouds) {
      const ang = c.angle + (reducedMotion ? 0 : nowSec * c.speed);
      c.group.position.set(
        Math.cos(ang) * c.radius,
        c.y + (reducedMotion ? 0 : Math.sin(nowSec * 0.55 + c.angle) * 0.05),
        -Math.abs(Math.sin(ang) * c.radius * 0.65) - 0.65
      );
    }

    const ffVisibility = clamp(nightFactor * 0.95 + duskFactor * 0.42, 0, 1);
    ffMat.opacity = ffVisibility;
    fireflies.visible = ffVisibility > 0.02;
    if (fireflies.visible) {
      const arr = ffGeo.attributes.position.array;
      for (let i = 0; i < fireflyCount; i++) {
        const s = fireflySeeds[i];
        const t = nowSec * s.speed + s.phase;
        arr[i * 3] = s.bx + Math.sin(t * 0.9) * 0.12;
        arr[i * 3 + 1] = s.by + Math.sin(t * 1.35) * 0.085;
        arr[i * 3 + 2] = s.bz + Math.cos(t * 0.8) * 0.12;
      }
      ffGeo.attributes.position.needsUpdate = true;
    }
  }

  return { group: floraGroup, updateAmbient };
}

/**
 * Realistic Pinchable Celestial Sun / Cratered Moon Orb
 */
function buildRealisticCelestialOrb(lunarTex) {
  const group = new THREE.Group();

  // Cratered Moon sphere (visible during Moonlight)
  const moonMat = new THREE.MeshStandardMaterial({
    map: lunarTex,
    color: '#e8eef8',
    emissive: new THREE.Color('#c8dcf8'),
    emissiveMap: lunarTex,
    emissiveIntensity: 0.95,
    roughness: 0.95,
    metalness: 0.0
  });
  const moonMesh = new THREE.Mesh(new THREE.SphereGeometry(0.205, 32, 24), moonMat);
  group.add(moonMesh);

  // Pure luminous solar disc (smoothly fades over the Moon during Afternoon & Sunset — zero craters on the Sun!)
  const sunMat = new THREE.MeshBasicMaterial({
    color: '#fff6d8',
    transparent: true,
    opacity: 1.0
  });
  const sunMesh = new THREE.Mesh(new THREE.SphereGeometry(0.212, 32, 24), sunMat);
  group.add(sunMesh);

  const haloTex = createSoftGlowSpriteTex(
    'rgba(255, 246, 218, 0.95)',
    'rgba(255, 198, 110, 0.36)',
    'rgba(255, 170, 75, 0.0)'
  );
  const haloMat = new THREE.SpriteMaterial({
    map: haloTex,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const halo = new THREE.Sprite(haloMat);
  halo.scale.setScalar(1.38);
  group.add(halo);

  const hitMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.44, 14, 12),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  group.add(hitMesh);

  return { group, moonMesh, moonMat, sunMesh, sunMat, haloMat, halo, hitMesh };
}

export function createFloatingIslandScene() {
  const root = new THREE.Group();
  root.name = 'scene-floating-island';

  // Generate procedural PBR texture atlas once on scene build
  const pbr = {
    rock: createRockPBRTextures(),
    grass: createGrassPBRTextures(),
    stucco: createStuccoPBRTextures(),
    tiles: createTerracottaTileTextures(),
    wood: createWoodPBRTextures(),
    leaves: createLeafClusterTexture(),
    cloud: createVolumetricCloudTexture(),
    lunar: createLunarSurfaceTexture()
  };

  // Dynamic sky & shadow-casting Sun/Moon lighting rig
  const sky = createAtmosphereSky();
  root.add(sky.mesh);

  const skyHemi = new THREE.HemisphereLight('#d6ecff', '#423629', 0.85);
  root.add(skyHemi);

  const sunLight = new THREE.DirectionalLight('#fff2d8', 2.0);
  sunLight.position.set(-3.5, 4.5, 3.5);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.width = 1024;
  sunLight.shadow.mapSize.height = 1024;
  sunLight.shadow.camera.near = 1.0;
  sunLight.shadow.camera.far = 14.0;
  sunLight.shadow.camera.left = -2.6;
  sunLight.shadow.camera.right = 2.6;
  sunLight.shadow.camera.top = 2.6;
  sunLight.shadow.camera.bottom = -2.6;
  sunLight.shadow.bias = -0.0008;
  sunLight.shadow.normalBias = 0.025;
  root.add(sunLight);

  const rimBounce = new THREE.DirectionalLight('#8ac0e6', 0.38);
  rimBounce.position.set(3.5, -2.5, -2.0);
  root.add(rimBounce);

  // Main manipulable Floating Island assembly
  const islandRig = new THREE.Group();
  root.add(islandRig);

  const { group: landmass, shards, vines } = buildRealisticLandmass(pbr);
  islandRig.add(landmass);

  const { mesh: meadowGrass, windUniform: grassWindUniform } = buildInstancedMeadowGrass();
  islandRig.add(meadowGrass);

  const { group: waterGroup, updateWater } = buildRealisticWater();
  islandRig.add(waterGroup);

  const { group: cottageGroup, updateCottage } = buildDetailedCottageAndBridge(pbr);
  islandRig.add(cottageGroup);

  const { group: floraGroup, updateAmbient } = buildBotanicalTreesCloudsAndFireflies(pbr);
  islandRig.add(floraGroup);

  const islandHitMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.62, 18, 14),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  islandHitMesh.position.set(0, -0.22, 0);
  islandRig.add(islandHitMesh);

  const celestial = buildRealisticCelestialOrb(pbr.lunar);
  root.add(celestial.group);

  // Interactive transform & celestial state (hero angle frames cottage front, pond, bridge & waterfall!)
  const state = {
    x: 0,
    y: 0.14,
    scale: 1.0,
    rotX: 0.30,
    rotY: -0.34,
    rotZ: 0.0,
    vRotX: 0,
    vRotY: 0,
    sunProgress: 0.82,
    targetSunProgress: 0.82,
    heldMode: 'idle',
    heldHandId: null,
    lastCursor: { x: 0.5, y: 0.5 }
  };

  const TIME_PRESETS = [
    { label: 'Afternoon', progress: 0.82 },
    { label: 'Sunset', progress: 0.35 },
    { label: 'Moonlight', progress: 0.04 }
  ];
  let timePresetIdx = 0;

  function cycleTimeOfDay() {
    timePresetIdx = (timePresetIdx + 1) % TIME_PRESETS.length;
    state.targetSunProgress = TIME_PRESETS[timePresetIdx].progress;
    return TIME_PRESETS[timePresetIdx].label;
  }

  function getTimeLabel() {
    if (state.sunProgress < 0.18) return 'Moonlight';
    if (state.sunProgress < 0.54) return 'Sunset';
    return 'Afternoon';
  }

  function reset() {
    state.x = 0;
    state.y = 0.14;
    state.scale = 1.0;
    state.rotX = 0.30;
    state.rotY = -0.34;
    state.rotZ = 0.0;
    state.vRotX = 0;
    state.vRotY = 0;
    state.targetSunProgress = 0.82;
    state.heldMode = 'idle';
    state.heldHandId = null;
    timePresetIdx = 0;
  }

  function setBackdropDimming(mirrorActive) {
    sky.uniforms.uOpacity.value = mirrorActive ? 0.34 : 1.0;
  }

  const cDayZenith = new THREE.Color('#3572b8');
  const cDayHorizon = new THREE.Color('#dfe8f0');
  const cDayLower = new THREE.Color('#4a6684');

  const cDuskZenith = new THREE.Color('#242b54');
  const cDuskHorizon = new THREE.Color('#e88b5a');
  const cDuskLower = new THREE.Color('#221c2c');

  const cNightZenith = new THREE.Color('#080f22');
  const cNightHorizon = new THREE.Color('#182a4a');
  const cNightLower = new THREE.Color('#070b16');

  const raycaster = new THREE.Raycaster();
  const _ndc = new THREE.Vector2();
  const _worldPt = new THREE.Vector3();

  function raycastTarget(nx, ny, camera) {
    _ndc.set(nx * 2 - 1, 1 - ny * 2);
    raycaster.setFromCamera(_ndc, camera);
    const sunHits = raycaster.intersectObject(celestial.hitMesh, false);
    if (sunHits.length) return { kind: 'sun', point: sunHits[0].point.clone() };
    const islandHits = raycaster.intersectObject(islandHitMesh, false);
    if (islandHits.length) return { kind: 'island', point: islandHits[0].point.clone() };
    return null;
  }

  function applyAtmosphere(nowSec) {
    const p = clamp(state.sunProgress, 0, 1);
    const duskFactor = Math.exp(-((p - 0.36) ** 2) / 0.020);
    const nightFactor = 1.0 - smoothstep(0.08, 0.32, p);
    const dayFactor = smoothstep(0.36, 0.72, p);

    const arcAngle = lerp(0.16, Math.PI * 0.79, p);
    const arcX = Math.cos(arcAngle) * 1.92;
    const arcY = Math.sin(arcAngle) * 1.48 + 0.32;
    const arcZ = -1.15;
    celestial.group.position.set(arcX, arcY, arcZ);

    sky.uniforms.uZenith.value
      .copy(cNightZenith)
      .lerp(cDuskZenith, clamp(duskFactor + dayFactor, 0, 1))
      .lerp(cDayZenith, dayFactor);
    sky.uniforms.uHorizon.value
      .copy(cNightHorizon)
      .lerp(cDuskHorizon, clamp(duskFactor + dayFactor, 0, 1))
      .lerp(cDayHorizon, dayFactor);
    sky.uniforms.uLower.value
      .copy(cNightLower)
      .lerp(cDuskLower, clamp(duskFactor + dayFactor, 0, 1))
      .lerp(cDayLower, dayFactor);

    sky.uniforms.uSunDir.value.set(arcX, arcY + 0.15, -3.5).normalize();
    sky.uniforms.uSunColor.value
      .set('#8db0e6')
      .lerp(new THREE.Color('#ff9d5c'), duskFactor)
      .lerp(new THREE.Color('#ffe6b0'), dayFactor);
    sky.uniforms.uNightFactor.value = nightFactor;
    sky.uniforms.uTime.value = nowSec;

    // Cratered Moon at night -> pure blazing solar disc by day/sunset (zero craters on the Sun!)
    celestial.moonMesh.rotation.y = 0.6 + nowSec * 0.015;
    const sunVis = clamp(1.0 - nightFactor * 1.15, 0, 1);
    celestial.sunMesh.visible = sunVis > 0.01;
    celestial.sunMat.opacity = sunVis;
    celestial.sunMat.color
      .set('#ffba73')
      .lerp(new THREE.Color('#fff7dc'), dayFactor);
    celestial.haloMat.color
      .set('#7fa8e2')
      .lerp(new THREE.Color('#ff8e47'), duskFactor)
      .lerp(new THREE.Color('#ffd88a'), dayFactor);
    celestial.halo.scale.setScalar(
      state.heldMode === 'sun' ? 1.6 : lerp(0.92, 1.42, dayFactor + duskFactor * 0.5)
    );

    // Shadow-casting Sun/Moon directional light sweeps shadows across the island live!
    sunLight.position.set(arcX * 2.4, Math.max(1.4, arcY * 2.8 + 1.5), 3.4);
    sunLight.color
      .set('#7aa4de')
      .lerp(new THREE.Color('#ff9b58'), duskFactor)
      .lerp(new THREE.Color('#fff2d6'), dayFactor);
    sunLight.intensity = lerp(0.62, 2.05, dayFactor) + duskFactor * 0.8;

    skyHemi.color
      .set('#375280')
      .lerp(new THREE.Color('#f5b288'), duskFactor)
      .lerp(new THREE.Color('#d2ebff'), dayFactor);
    skyHemi.groundColor
      .set('#131926')
      .lerp(new THREE.Color('#4a372a'), duskFactor + dayFactor * 0.6);
    skyHemi.intensity = lerp(0.45, 0.92, dayFactor) + duskFactor * 0.22;

    return { nightFactor, duskFactor, dayFactor };
  }

  function update(frame, dtSec, { camera, nowMs, reducedMotion = false }) {
    const dt = clamp(dtSec, 1 / 240, 0.1);
    const nowSec = nowMs * 0.001;

    const handHits = [null, null];
    const handHitPoints = [null, null];
    for (let s = 0; s < 2; s++) {
      const h = frame.hands[s];
      if (!h.active) continue;
      const hit = raycastTarget(h.cursor.x, h.cursor.y, camera);
      if (hit) {
        handHits[s] = hit;
        handHitPoints[s] = hit.point;
      }
    }

    if (frame.bimanual.active) {
      state.heldMode = 'bimanual';
      state.heldHandId = null;
      state.vRotX = 0;
      state.vRotY = 0;

      state.scale = clamp(state.scale * frame.bimanual.deltaScale, 0.52, 2.75);
      state.rotZ = clamp(state.rotZ - frame.bimanual.deltaRoll * 0.55, -0.55, 0.55);
      state.rotY += frame.bimanual.deltaMidpoint.x * 2.2 + frame.bimanual.deltaDepthTilt * 1.45;
      state.rotX = clamp(state.rotX + frame.bimanual.deltaMidpoint.y * 1.4, -0.58, 0.88);
      state.x = clamp(state.x + frame.bimanual.deltaMidpoint.x * 2.2, -1.65, 1.65);
      state.y = clamp(state.y - frame.bimanual.deltaMidpoint.y * 1.5, -0.95, 1.05);
    } else {
      if (state.heldMode === 'bimanual') {
        const remaining = frame.hands.find((h) => h.active && h.isPinched);
        if (remaining) {
          state.heldMode = 'island';
          state.heldHandId = remaining.id;
          state.lastCursor = { x: remaining.cursor.x, y: remaining.cursor.y };
        } else {
          state.heldMode = 'idle';
        }
      }

      if (state.heldMode === 'sun' || state.heldMode === 'island') {
        const holder = frame.hands.find((h) => h.id === state.heldHandId && h.active && h.isPinched);
        if (!holder) {
          state.heldMode = 'idle';
          state.heldHandId = null;
        } else if (state.heldMode === 'sun') {
          projectCursorToWorldPlane(holder.cursor.x, holder.cursor.y, -1.15, camera, _worldPt);
          const ang = Math.atan2(_worldPt.y - 0.32, _worldPt.x);
          const norm = clamp((ang - 0.16) / (Math.PI * 0.79 - 0.16), 0.0, 1.0);
          state.targetSunProgress = norm;
          state.sunProgress += (norm - state.sunProgress) * Math.min(1, dt * 16);
        } else {
          const dx = holder.cursor.x - state.lastCursor.x;
          const dy = holder.cursor.y - state.lastCursor.y;
          state.lastCursor = { x: holder.cursor.x, y: holder.cursor.y };

          const dRotY = dx * 4.8;
          const dRotX = dy * 3.1;
          state.rotY += dRotY;
          state.rotX = clamp(state.rotX + dRotX, -0.58, 0.92);
          state.vRotY = state.vRotY * 0.55 + (dRotY / dt) * 0.45;
          state.vRotX = state.vRotX * 0.55 + (dRotX / dt) * 0.45;
        }
      } else {
        for (let s = 0; s < 2; s++) {
          const h = frame.hands[s];
          if (h.active && h.justPinched) {
            const hit = handHits[s];
            state.heldMode = hit?.kind === 'sun' ? 'sun' : 'island';
            state.heldHandId = s;
            state.lastCursor = { x: h.cursor.x, y: h.cursor.y };
            state.vRotX = 0;
            state.vRotY = 0;
            break;
          }
        }
      }
    }

    if (state.heldMode === 'idle') {
      const damp = Math.exp(-3.2 * dt);
      state.rotY += state.vRotY * dt;
      state.rotX = clamp(state.rotX + state.vRotX * dt, -0.55, 0.88);
      state.vRotY *= damp;
      state.vRotX *= damp;
      state.rotZ *= Math.exp(-4.0 * dt);

      if (!reducedMotion && Math.abs(state.vRotY) < 0.04) {
        // Gentle breathing sky sway around hero vista instead of spinning around to the back wall
        state.rotY += Math.sin(nowSec * 0.35) * dt * 0.045;
      }
    }

    if (state.heldMode !== 'sun') {
      state.sunProgress += (state.targetSunProgress - state.sunProgress) * Math.min(1, dt * 4.5);
    }

    const hoverBob = reducedMotion ? 0 : Math.sin(nowSec * 1.1) * 0.05;
    islandRig.position.set(state.x, state.y + hoverBob, 0);
    islandRig.rotation.set(state.rotX, state.rotY, state.rotZ);
    islandRig.scale.setScalar(islandRig.scale.x + (state.scale - islandRig.scale.x) * Math.min(1, dt * 14));

    if (!reducedMotion) {
      grassWindUniform.value = nowSec;
      for (const sh of shards) {
        sh.mesh.position.y = sh.baseY + Math.sin(nowSec * 1.45 + sh.phase) * 0.045;
      }
      for (const v of vines) {
        v.mesh.rotation.z = Math.sin(nowSec * 1.6 + v.phase) * 0.08;
        v.mesh.rotation.x = Math.cos(nowSec * 1.2 + v.phase) * 0.05;
      }
    }

    const { nightFactor, duskFactor } = applyAtmosphere(nowSec);
    updateWater(nowSec, nightFactor, duskFactor);
    updateCottage(nowSec, nightFactor, duskFactor);
    updateAmbient(nowSec, nightFactor, duskFactor, reducedMotion);

    return { handHitPoints };
  }

  return {
    id: 'floating-island',
    title: 'Floating Island',
    root,
    state,
    update,
    reset,
    cycleTimeOfDay,
    getTimeLabel,
    setBackdropDimming
  };
}

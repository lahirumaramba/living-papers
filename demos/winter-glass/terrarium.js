import * as THREE from 'three';

/**
 * Builds a photorealistic 3D Winter Botanical Bell-Jar Terrarium vignette in Three.js:
 *  - Weathered dark timber window-ledge with organic snow drift accumulation
 *  - Turned dark walnut & aged-brass cloche base plinth
 *  - Sculpted mossy forest mound + fractured wet slate stones
 *  - Gnarled bark branches with ~280 instanced 3D spruce needles,
 *    glossy crimson Ilex winterberries, nodding white snowdrop blossoms,
 *    and a warm coiled-tungsten ember filament casting real 3D soft shadows
 *  - Conformal (u, v) hand-blown glass bell-jar dome + solid clear glass finial knob
 */

function seededRandom(seed = 42) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function makeWoodTextures() {
  const w = 512, h = 256;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = w; colCanvas.height = h;
  const ctx = colCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w; bumpCanvas.height = h;
  const bctx = bumpCanvas.getContext('2d');

  ctx.fillStyle = '#4e3524';
  ctx.fillRect(0, 0, w, h);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, w, h);

  const rand = seededRandom(101);
  // Rich fibrous dark walnut grain streaks & pores
  for (let i = 0; i < 420; i++) {
    const y = rand() * h;
    const thickness = 0.6 + rand() * 2.4;
    const dark = rand() > 0.42;
    ctx.strokeStyle = dark
      ? `rgba(26, 16, 10, ${(0.18 + rand() * 0.28).toFixed(2)})`
      : `rgba(112, 78, 54, ${(0.14 + rand() * 0.22).toFixed(2)})`;
    ctx.lineWidth = thickness;
    ctx.beginPath();
    bctx.strokeStyle = dark ? 'rgba(85,85,85,0.35)' : 'rgba(168,168,168,0.28)';
    bctx.lineWidth = thickness;
    bctx.beginPath();

    const waveAmp = 1.5 + rand() * 4.5;
    const waveFreq = 0.012 + rand() * 0.02;
    const phase = rand() * Math.PI * 2;
    for (let x = 0; x <= w; x += 16) {
      const yy = y + Math.sin(x * waveFreq + phase) * waveAmp;
      if (x === 0) { ctx.moveTo(x, yy); bctx.moveTo(x, yy); }
      else { ctx.lineTo(x, yy); bctx.lineTo(x, yy); }
    }
    ctx.stroke();
    bctx.stroke();
  }

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;

  return { map, bumpMap };
}

function makeMossTextures() {
  const size = 512;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size; colCanvas.height = size;
  const ctx = colCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size; bumpCanvas.height = size;
  const bctx = bumpCanvas.getContext('2d');

  ctx.fillStyle = '#1b2814';
  ctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#505050';
  bctx.fillRect(0, 0, size, size);

  const rand = seededRandom(307);
  // Thousands of fine botanical moss micro-fronds & soil flecks
  for (let i = 0; i < 4800; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 1.0 + rand() * 3.2;
    const pick = rand();
    if (pick < 0.16) {
      // Rich dark peat soil fleck
      ctx.fillStyle = `rgba(24, 18, 13, ${(0.35 + rand() * 0.4).toFixed(2)})`;
      bctx.fillStyle = 'rgba(40, 40, 40, 0.45)';
    } else if (pick < 0.72) {
      // Deep forest emerald moss tuft
      const g = Math.floor(52 + rand() * 44);
      ctx.fillStyle = `rgba(${Math.floor(g * 0.58)}, ${g}, ${Math.floor(g * 0.36)}, 0.55)`;
      bctx.fillStyle = `rgba(185, 185, 185, ${(0.25 + rand() * 0.35).toFixed(2)})`;
    } else {
      // Olive-gold moss tip + occasional tiny frost crystal Dust
      const bright = rand() > 0.93;
      ctx.fillStyle = bright ? 'rgba(210, 224, 232, 0.38)' : 'rgba(92, 118, 46, 0.45)';
      bctx.fillStyle = 'rgba(235, 235, 235, 0.45)';
    }
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    bctx.beginPath();
    bctx.arc(x, y, r * 0.85, 0, Math.PI * 2);
    bctx.fill();
  }

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);

  return { map, bumpMap };
}

function makeBarkBumpTexture() {
  const w = 256, h = 256;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#787878';
  ctx.fillRect(0, 0, w, h);
  const rand = seededRandom(999);
  for (let i = 0; i < 600; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const len = 8 + rand() * 34;
    ctx.strokeStyle = rand() > 0.5 ? 'rgba(220,220,220,0.35)' : 'rgba(30,30,30,0.42)';
    ctx.lineWidth = 0.8 + rand() * 2.0;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 5, y + len);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 6);
  return tex;
}

/**
 * Builds the conformal (u, v) Bell-Jar Cloche geometry + metric scale lookup for frostSim.
 */
function buildClocheDomeGeometry(segU = 128, segV = 96) {
  // Hand-blown apothecary bell-jar profile: subtle bottom lip -> vertical bell skirt -> smooth dome shoulder
  function sampleClocheProfile(t) {
    // t in [0, 1]: y from -0.915 (resting in brass groove) up to +0.885 (base of glass finial knob)
    const split = 0.50;
    if (t <= split) {
      const s = t / split;
      const y = -0.915 + s * 1.025; // -0.915 -> +0.11
      // Gentle hand-blown glass lip flare right at the bottom rim + subtle organic waist
      const lip = 0.016 * Math.exp(-s * 24.0);
      const organic = 0.006 * Math.sin(s * Math.PI * 2.0);
      return { r: 0.775 + lip + organic, y };
    }
    const s = (t - split) / (1.0 - split);
    const phi = s * (Math.PI * 0.472); // stops cleanly at r ~ 0.068 where solid glass finial meets dome
    const r = 0.775 * Math.cos(phi);
    const y = 0.11 + 0.785 * Math.sin(phi);
    return { r: Math.max(0.065, r), y };
  }

  // Arc-length reparameterization so v in [0, 1] has uniform physical spacing
  const N = 320;
  const raw = [];
  let acc = 0;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const p = sampleClocheProfile(t);
    if (i > 0) acc += Math.hypot(p.r - raw[i - 1].r, p.y - raw[i - 1].y);
    raw.push({ r: p.r, y: p.y, s: acc });
  }
  const totalLen = acc || 1;
  for (const pt of raw) pt.v = pt.s / totalLen;

  function evalAtV(v) {
    const vc = Math.max(0, Math.min(1, v));
    let lo = 0, hi = raw.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (raw[mid].v <= vc) lo = mid;
      else hi = mid;
    }
    const a = raw[lo], b = raw[hi];
    const f = b.v > a.v ? (vc - a.v) / (b.v - a.v) : 0;
    return { r: a.r + (b.r - a.r) * f, y: a.y + (b.y - a.y) * f };
  }

  const metricSteps = 64;
  const metricScaleU = new Float32Array(metricSteps);
  for (let k = 0; k < metricSteps; k++) {
    const { r } = evalAtV(k / (metricSteps - 1));
    // Exact isometric conformal ratio for a 2:1 (SIM_W = 2 * SIM_H) grid:
    // physical dS_v = totalLen / SIM_H, physical dS_u = (2 * PI * r) / (2 * SIM_H) = (PI * r) / SIM_H
    // => su = dS_v / dS_u = totalLen / (PI * r)
    const exactSu = totalLen / (Math.PI * Math.max(0.08, r));
    metricScaleU[k] = Math.max(0.75, Math.min(4.8, exactSu));
  }

  const positions = [];
  const normals = [];
  const tangents = [];
  const uvs = [];
  const indices = [];

  const eps = 1.0 / N;
  for (let j = 0; j <= segV; j++) {
    const v = j / segV;
    const { r, y } = evalAtV(v);
    const p0 = evalAtV(Math.max(0, v - eps));
    const p1 = evalAtV(Math.min(1, v + eps));
    let dr = p1.r - p0.r;
    let dy = p1.y - p0.y;
    const dLen = Math.hypot(dr, dy) || 1;
    dr /= dLen; dy /= dLen;

    for (let i = 0; i <= segU; i++) {
      const u = i / segU;
      const theta = u * Math.PI * 2.0;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      positions.push(r * cosT, y, r * sinT);

      // Outward unit normal
      let nx = dy * cosT;
      let ny = -dr;
      let nz = dy * sinT;
      const nl = Math.hypot(nx, ny, nz) || 1;
      normals.push(nx / nl, ny / nl, nz / nl);

      // Tangent along +u (vec4 with handedness w = -1 or +1 for Three.js normalMap)
      // Wait: T_u = (-sinT, 0, cosT), T_v = (dr cosT, dy, dr sinT), N = (dy cosT, -dr, dy sinT)
      // In Three.js: bitangent B = cross(N, T.xyz) * T.w.
      // At theta=0: N=(1,0,0), T=(0,0,1) -> cross(N, T) = (0,-1,0) = -Y, whereas +v is +Y!
      // Setting T.w = -1.0 makes B = +Y (+v), matching our simulation texture's +v direction 100%!
      tangents.push(-sinT, 0, cosT, -1.0);
      uvs.push(u, v);
    }
  }

  const stride = segU + 1;
  for (let j = 0; j < segV; j++) {
    for (let i = 0; i < segU; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = (j + 1) * stride + i;
      const d = c + 1;
      // Outward CCW triangle winding
      indices.push(a, c, b, b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('tangent', new THREE.Float32BufferAttribute(tangents, 4));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);

  return {
    geometry: geom,
    simData: {
      glass: {
        positions: new Float32Array(positions),
        normals: new Float32Array(normals),
        uvs: new Float32Array(uvs),
        indices: new Uint32Array(indices)
      },
      metricScaleU,
      isPeriodicV: false
    }
  };
}

function buildTaperedBranchGeometry(curve, tubularSegments, baseR, tipR, radialSegments = 10) {
  const geom = new THREE.TubeGeometry(curve, tubularSegments, 1.0, radialSegments, false);
  const pos = geom.attributes.position;
  const norm = geom.attributes.normal;
  const ringStride = radialSegments + 1;

  const center = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    curve.getPointAt(t, center);
    // Natural gnarled taper with subtle organic knot swellings
    const radius = baseR * Math.pow(1.0 - t * 0.82, 1.25) + tipR * t + 0.003 * Math.sin(t * 22.0);
    for (let j = 0; j < ringStride; j++) {
      const idx = i * ringStride + j;
      v.fromBufferAttribute(pos, idx).sub(center).multiplyScalar(radius).add(center);
      pos.setXYZ(idx, v.x, v.y, v.z);
    }
  }
  geom.computeVertexNormals();
  norm.needsUpdate = true;
  return geom;
}

export function createTerrariumScene(scene) {
  const root = new THREE.Group();
  scene.add(root);

  const rand = seededRandom(2026);
  const woodTex = makeWoodTextures();
  const mossTex = makeMossTextures();
  const barkBump = makeBarkBumpTexture();

  // --- 1. Grounded Round Frost-Weathered Limestone Garden Pedestal & Organic Overhanging Snow Drift ---
  const stonePedestalMat = new THREE.MeshStandardMaterial({
    bumpMap: barkBump,
    bumpScale: 0.028,
    roughness: 0.86,
    metalness: 0.02,
    color: new THREE.Color('#7b8ba1')
  });

  const pedProfile = [
    new THREE.Vector2(0.0, -1.75),
    new THREE.Vector2(1.18, -1.75),
    new THREE.Vector2(1.22, -1.42),
    new THREE.Vector2(1.36, -1.26),
    new THREE.Vector2(1.39, -1.15),
    new THREE.Vector2(1.34, -1.125),
    new THREE.Vector2(0.0, -1.125)
  ];
  const sillMesh = new THREE.Mesh(new THREE.LatheGeometry(pedProfile, 96), stonePedestalMat);
  sillMesh.receiveShadow = true;
  root.add(sillMesh);

  // Sculpted natural winter snow drift settled over the stone pedestal with organic wavy snow cornice overhang!
  const snowCapGeom = new THREE.RingGeometry(0.88, 1.43, 112, 22);
  snowCapGeom.rotateX(-Math.PI / 2);
  const sPos = snowCapGeom.attributes.position;
  for (let i = 0; i < sPos.count; i++) {
    let x = sPos.getX(i);
    let z = sPos.getZ(i);
    const r = Math.hypot(x, z);
    const ang = Math.atan2(z, x);
    const t = Math.max(0, Math.min(1, (r - 0.88) / (1.43 - 0.88)));

    // Organic irregular outer snow cornice contour resting cleanly over the weathered limestone rim
    const rimWave = 1.0 + t * (0.024 * Math.sin(ang * 5.0 + 0.7) + 0.015 * Math.cos(ang * 9.0 - 1.2));
    x *= rimWave;
    z *= rimWave;

    const pillow = Math.sin(Math.pow(t, 0.75) * Math.PI);
    const windDrift = 0.80 + 0.20 * Math.sin(x * 3.4 + z * 3.9) + 0.10 * Math.cos(x * 8.3 - z * 6.8);
    const corniceDrop = t > 0.82 ? -Math.pow((t - 0.82) / 0.18, 1.5) * 0.042 : 0.0;
    sPos.setXYZ(i, x, pillow * 0.065 * windDrift + corniceDrop, z);
  }
  snowCapGeom.computeVertexNormals();

  const snowMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#c9d8ec'),
    bumpMap: mossTex.bumpMap,
    bumpScale: 0.008,
    roughness: 0.84,
    metalness: 0.0,
    sheen: 0.55,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color('#e8f2ff')
  });
  const snowDriftMesh = new THREE.Mesh(snowCapGeom, snowMat);
  snowDriftMesh.position.set(0, -1.123, 0);
  snowDriftMesh.receiveShadow = true;
  root.add(snowDriftMesh);

  // --- 2. Turned Dark Walnut Plinth & Brushed Aged-Brass Cloche Channel ---
  const walnutProfile = [
    new THREE.Vector2(0.0, -1.13),
    new THREE.Vector2(0.95, -1.13),
    new THREE.Vector2(0.96, -1.08),
    new THREE.Vector2(0.91, -1.02),
    new THREE.Vector2(0.88, -0.96),
    new THREE.Vector2(0.83, -0.92),
    new THREE.Vector2(0.79, -0.92),
    new THREE.Vector2(0.79, -0.955),
    new THREE.Vector2(0.755, -0.955),
    new THREE.Vector2(0.755, -0.92),
    new THREE.Vector2(0.0, -0.92)
  ];
  const plinthGeom = new THREE.LatheGeometry(walnutProfile, 96);
  const walnutMat = new THREE.MeshPhysicalMaterial({
    map: woodTex.map,
    bumpMap: woodTex.bumpMap,
    bumpScale: 0.010,
    color: new THREE.Color('#dfbda4'),
    roughness: 0.38,
    metalness: 0.02,
    clearcoat: 0.42,
    clearcoatRoughness: 0.28
  });
  const plinthMesh = new THREE.Mesh(plinthGeom, walnutMat);
  plinthMesh.castShadow = true;
  plinthMesh.receiveShadow = true;
  root.add(plinthMesh);

  // Aged brushed-brass seating ring where the glass bell jar meets the walnut base
  const brassMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#b58e52'),
    roughness: 0.34,
    metalness: 0.88
  });
  const brassRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.782, 0.018, 16, 96),
    brassMat
  );
  brassRing.rotation.x = Math.PI / 2;
  brassRing.position.y = -0.922;
  brassRing.receiveShadow = true;
  root.add(brassRing);

  // --- 3. Interior Mossy Forest Floor & Fractured Wet Slate Stones ---
  const mossGeom = new THREE.CylinderGeometry(0.73, 0.74, 0.08, 64, 18);
  const mPos = mossGeom.attributes.position;
  for (let i = 0; i < mPos.count; i++) {
    const x = mPos.getX(i);
    const y = mPos.getY(i);
    const z = mPos.getZ(i);
    if (y > 0) {
      const r = Math.hypot(x, z) / 0.74;
      const dome = Math.max(0, 1.0 - r * r) * 0.17;
      const hummock = 0.035 * Math.sin(x * 6.5 + 0.5) * Math.cos(z * 5.8 - 0.4)
                    + 0.018 * Math.sin(x * 13.0 - z * 11.0);
      mPos.setY(i, y + (dome + hummock) * THREE.MathUtils.smoothstep(1.02, 0.75, r));
    }
  }
  mossGeom.computeVertexNormals();

  const mossMat = new THREE.MeshPhysicalMaterial({
    map: mossTex.map,
    bumpMap: mossTex.bumpMap,
    bumpScale: 0.022,
    roughness: 0.92,
    metalness: 0.0,
    sheen: 0.65,
    sheenRoughness: 0.75,
    sheenColor: new THREE.Color('#6f8f46')
  });
  const mossMesh = new THREE.Mesh(mossGeom, mossMat);
  mossMesh.position.y = -0.94;
  mossMesh.receiveShadow = true;
  mossMesh.castShadow = true;
  root.add(mossMesh);

  // 3 fractured dark slate stones nestled in the moss
  const slateMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#2a2f36'),
    bumpMap: barkBump,
    bumpScale: 0.012,
    roughness: 0.58,
    metalness: 0.08,
    flatShading: true
  });
  const stoneSpecs = [
    { pos: [-0.22, -0.78, 0.12], scale: [0.22, 0.14, 0.17], rot: [0.2, 0.6, -0.15] },
    { pos: [0.25, -0.81, -0.16], scale: [0.18, 0.11, 0.15], rot: [-0.1, 1.4, 0.2] },
    { pos: [-0.04, -0.83, -0.26], scale: [0.14, 0.09, 0.12], rot: [0.3, -0.8, 0.1] }
  ];
  for (const st of stoneSpecs) {
    const sg = new THREE.DodecahedronGeometry(1.0, 1);
    const sp = sg.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const vx = sp.getX(i), vy = sp.getY(i), vz = sp.getZ(i);
      const n = 0.84 + 0.24 * Math.sin(vx * 4.1 + vy * 5.3 + vz * 3.7);
      sp.setXYZ(i, vx * n, vy * n, vz * n);
    }
    sg.computeVertexNormals();
    const stone = new THREE.Mesh(sg, slateMat);
    stone.position.set(...st.pos);
    stone.scale.set(...st.scale);
    stone.rotation.set(...st.rot);
    stone.castShadow = true;
    stone.receiveShadow = true;
    root.add(stone);
  }

  // --- 4. Gnarled Winter Branch, Evergreen Spruce Needles & Crimson Winterberries ---
  const barkMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#2d2018'),
    bumpMap: barkBump,
    bumpScale: 0.018,
    roughness: 0.86,
    metalness: 0.02
  });

  const mainTrunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.08, -0.82, -0.06),
    new THREE.Vector3(-0.15, -0.52, 0.04),
    new THREE.Vector3(-0.04, -0.18, 0.08),
    new THREE.Vector3(0.11, 0.16, -0.02),
    new THREE.Vector3(0.03, 0.46, -0.08),
    new THREE.Vector3(-0.08, 0.63, 0.02)
  ]);

  const branchCurves = [
    { curve: mainTrunkCurve, r0: 0.046, r1: 0.008, segs: 44 },
    {
      curve: new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.11, -0.40, 0.06),
        new THREE.Vector3(-0.26, -0.22, 0.18),
        new THREE.Vector3(-0.38, -0.04, 0.22),
        new THREE.Vector3(-0.44, 0.08, 0.16)
      ]),
      r0: 0.024, r1: 0.006, segs: 24
    },
    {
      curve: new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.05, -0.02, 0.04),
        new THREE.Vector3(0.24, 0.10, 0.16),
        new THREE.Vector3(0.37, 0.24, 0.12),
        new THREE.Vector3(0.43, 0.34, 0.02)
      ]),
      r0: 0.022, r1: 0.005, segs: 24
    },
    {
      curve: new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.08, 0.22, -0.03),
        new THREE.Vector3(-0.10, 0.34, -0.16),
        new THREE.Vector3(-0.24, 0.46, -0.22)
      ]),
      r0: 0.017, r1: 0.005, segs: 18
    },
    {
      curve: new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.14, -0.52, 0.04),
        new THREE.Vector3(0.08, -0.44, -0.06),
        new THREE.Vector3(0.26, -0.33, -0.14)
      ]),
      r0: 0.021, r1: 0.006, segs: 20
    }
  ];

  for (const b of branchCurves) {
    const bg = buildTaperedBranchGeometry(b.curve, b.segs, b.r0, b.r1, 10);
    const bm = new THREE.Mesh(bg, barkMat);
    bm.castShadow = true;
    bm.receiveShadow = true;
    root.add(bm);
  }

  // ~300 Instanced 3D Evergreen Spruce Needles arranged in botanical spiral phyllotaxis
  const needleGeom = new THREE.ConeGeometry(0.0085, 0.115, 5);
  needleGeom.translate(0, 0.0575, 0);
  const needleMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#27522e'),
    roughness: 0.42,
    metalness: 0.02,
    clearcoat: 0.32,
    clearcoatRoughness: 0.30,
    sheen: 0.45,
    sheenColor: new THREE.Color('#6ba368')
  });

  const needleTransforms = [];
  const dummy = new THREE.Object3D();
  const pt = new THREE.Vector3();
  const tang = new THREE.Vector3();
  const upVec = new THREE.Vector3(0, 1, 0);
  const radial = new THREE.Vector3();
  const needleDir = new THREE.Vector3();

  // Populate needles along the side sprigs and upper crown
  for (let bIdx = 1; bIdx < branchCurves.length; bIdx++) {
    const { curve } = branchCurves[bIdx];
    const count = 68;
    for (let k = 0; k < count; k++) {
      const t = 0.14 + 0.84 * (k / count);
      curve.getPointAt(t, pt);
      curve.getTangentAt(t, tang).normalize();

      // Golden-angle phyllotaxis spiral around twig!
      const goldenAngle = k * 2.399963 + bIdx * 1.7;
      radial.crossVectors(tang, upVec);
      if (radial.lengthSq() < 1e-4) radial.set(1, 0, 0);
      radial.normalize().applyAxisAngle(tang, goldenAngle);

      // Angle needle forward ~42 deg along twig growth direction
      needleDir.copy(tang).multiplyScalar(0.72).addScaledVector(radial, 0.69).normalize();

      dummy.position.copy(pt);
      dummy.quaternion.setFromUnitVectors(upVec, needleDir);
      const sc = (0.72 + 0.42 * rand()) * (1.0 - 0.32 * t);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      needleTransforms.push(dummy.matrix.clone());
    }
  }

  const needleMesh = new THREE.InstancedMesh(needleGeom, needleMat, needleTransforms.length);
  needleTransforms.forEach((mat, idx) => needleMesh.setMatrixAt(idx, mat));
  needleMesh.castShadow = true;
  needleMesh.receiveShadow = true;
  root.add(needleMesh);

  // Glossy Crimson Ilex Winterberries clustered at branch nodes (stunning red focal points behind frost!)
  const berryGeom = new THREE.SphereGeometry(0.035, 18, 14);
  const berryMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#c81926'),
    emissive: new THREE.Color('#280306'),
    emissiveIntensity: 0.45,
    roughness: 0.14,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.07,
    sheen: 0.35,
    sheenColor: new THREE.Color('#ff707a')
  });

  const berryTransforms = [];
  const clusterAnchors = [
    { curveIdx: 0, t: 0.46, count: 6 },
    { curveIdx: 0, t: 0.72, count: 5 },
    { curveIdx: 0, t: 0.90, count: 4 },
    { curveIdx: 1, t: 0.58, count: 5 },
    { curveIdx: 2, t: 0.52, count: 6 },
    { curveIdx: 2, t: 0.82, count: 4 },
    { curveIdx: 3, t: 0.65, count: 4 }
  ];

  for (const cl of clusterAnchors) {
    const { curve } = branchCurves[cl.curveIdx];
    curve.getPointAt(cl.t, pt);
    for (let m = 0; m < cl.count; m++) {
      const ang1 = rand() * Math.PI * 2;
      const ang2 = (rand() - 0.35) * Math.PI * 0.8;
      const dist = 0.024 + rand() * 0.026;
      dummy.position.set(
        pt.x + Math.cos(ang1) * Math.cos(ang2) * dist,
        pt.y + Math.sin(ang2) * dist,
        pt.z + Math.sin(ang1) * Math.cos(ang2) * dist
      );
      dummy.rotation.set(rand() * 3, rand() * 3, rand() * 3);
      const bs = 0.78 + rand() * 0.42;
      dummy.scale.set(bs, bs * 0.95, bs);
      dummy.updateMatrix();
      berryTransforms.push(dummy.matrix.clone());
    }
  }

  const berryMesh = new THREE.InstancedMesh(berryGeom, berryMat, berryTransforms.length);
  berryTransforms.forEach((mat, idx) => berryMesh.setMatrixAt(idx, mat));
  berryMesh.castShadow = true;
  berryMesh.receiveShadow = true;
  root.add(berryMesh);

  // --- 5. Two Delicate Nodding Porcelain-White Winter Snowdrops (Galanthus) ---
  const stemMat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#2c4d27'), roughness: 0.55 });
  const petalMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#f4f6f8'),
    roughness: 0.32,
    transmission: 0.22,
    thickness: 0.04,
    sheen: 0.4,
    sheenColor: new THREE.Color('#ffffff'),
    side: THREE.DoubleSide
  });

  const snowdropSpecs = [
    { base: [0.16, -0.78, 0.22], apex: [0.24, -0.44, 0.26], drop: [0.29, -0.49, 0.29] },
    { base: [-0.28, -0.77, -0.06], apex: [-0.34, -0.50, 0.02], drop: [-0.38, -0.55, 0.06] }
  ];
  for (const sd of snowdropSpecs) {
    const sc = new THREE.CatmullRomCurve3([
      new THREE.Vector3(...sd.base),
      new THREE.Vector3(
        (sd.base[0] + sd.apex[0]) * 0.5,
        (sd.base[1] + sd.apex[1]) * 0.5 + 0.06,
        (sd.base[2] + sd.apex[2]) * 0.5
      ),
      new THREE.Vector3(...sd.apex),
      new THREE.Vector3(...sd.drop)
    ]);
    const stem = new THREE.Mesh(buildTaperedBranchGeometry(sc, 18, 0.008, 0.004, 7), stemMat);
    stem.castShadow = true;
    root.add(stem);

    const head = new THREE.Group();
    head.position.set(...sd.drop);
    head.rotation.z = sd.drop[0] > 0 ? -0.35 : 0.35;
    for (let k = 0; k < 3; k++) {
      const petalGeom = new THREE.SphereGeometry(0.024, 12, 10);
      petalGeom.scale(0.52, 1.65, 0.22);
      petalGeom.translate(0, -0.032, 0.012);
      const petal = new THREE.Mesh(petalGeom, petalMat);
      petal.rotation.y = (k * Math.PI * 2) / 3;
      petal.rotation.x = 0.24;
      petal.castShadow = true;
      head.add(petal);
    }
    root.add(head);
  }

  // --- 6. Miniature Warm Vintage Amber Filament Ember Nestled in the Moss ---
  const emberPos = new THREE.Vector3(0.05, -0.66, 0.14);

  const socketMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.036, 0.044, 0.06, 20),
    brassMat
  );
  socketMesh.position.set(emberPos.x, emberPos.y - 0.075, emberPos.z);
  socketMesh.castShadow = true;
  root.add(socketMesh);

  // Glowing coiled tungsten filament (opaque emissive so it renders crisply inside Three.js transmission pass!)
  const filamentMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#2a1405'),
    emissive: new THREE.Color('#ff9b38'),
    emissiveIntensity: 5.5,
    roughness: 0.3
  });
  const filamentCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.014, -0.045, 0),
    new THREE.Vector3(-0.018, 0.015, 0.005),
    new THREE.Vector3(0.0, 0.038, 0),
    new THREE.Vector3(0.018, 0.015, -0.005),
    new THREE.Vector3(0.014, -0.045, 0)
  ]);
  const filamentMesh = new THREE.Mesh(new THREE.TubeGeometry(filamentCurve, 24, 0.0042, 8, false), filamentMat);
  filamentMesh.position.copy(emberPos);
  root.add(filamentMesh);

  // Soft warm core aura sphere inside the mini filament bulb
  const bulbCoreMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#ffb866')
  });
  const bulbCore = new THREE.Mesh(new THREE.SphereGeometry(0.016, 12, 10), bulbCoreMat);
  bulbCore.position.set(emberPos.x, emberPos.y + 0.006, emberPos.z);
  root.add(bulbCore);

  // Real 3D shadow-casting warm interior filament PointLight (tight physical falloff so it warms
  // the moss, snowdrops, and branches without blasting an artificial specular cone onto the upper glass!)
  const emberLight = new THREE.PointLight('#ffa648', 3.4, 1.55, 2.0);
  emberLight.position.set(emberPos.x, emberPos.y + 0.06, emberPos.z);
  emberLight.castShadow = true;
  emberLight.shadow.mapSize.set(512, 512);
  emberLight.shadow.bias = -0.002;
  emberLight.shadow.radius = 3.5;
  root.add(emberLight);

  // Delicate warm copper-wire micro-embers tucked among the berry branches
  const fairySpots = [
    [-0.18, -0.14, 0.15],
    [0.21, 0.11, 0.13],
    [0.05, 0.34, -0.05],
    [-0.12, 0.37, -0.15]
  ];
  for (const fp of fairySpots) {
    const dew = new THREE.Mesh(new THREE.SphereGeometry(0.009, 10, 8), bulbCoreMat);
    dew.position.set(...fp);
    root.add(dew);
  }

  // --- 7. Hand-Blown Conformal Glass Bell Jar (Cloche Dome + Solid Glass Finial Knob) ---
  const { geometry: clocheGeometry, simData } = buildClocheDomeGeometry(128, 96);

  // Top solid blown-glass finial knob (pure clear refractive crown glass!)
  const finialProfile = [
    new THREE.Vector2(0.072, 0.880),
    new THREE.Vector2(0.052, 0.915),
    new THREE.Vector2(0.095, 0.975),
    new THREE.Vector2(0.112, 1.035),
    new THREE.Vector2(0.082, 1.095),
    new THREE.Vector2(0.032, 1.125),
    new THREE.Vector2(0.0, 1.132)
  ];
  const finialGeom = new THREE.LatheGeometry(finialProfile, 64);
  const finialGlassMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#f7fbff'),
    transmission: 1.0,
    ior: 1.515,
    thickness: 0.08,
    roughness: 0.025,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    attenuationColor: new THREE.Color('#e4f3fa'),
    attenuationDistance: 2.6,
    envMapIntensity: 2.1
  });
  const finialMesh = new THREE.Mesh(finialGeom, finialGlassMat);
  root.add(finialMesh);

  return {
    root,
    clocheGeometry,
    simData,
    emberLight,
    emberPos,
    filamentMat,
    snowDriftMesh
  };
}

import * as THREE from 'three';

// Fast deterministic 2D value noise & fBm for procedural PBR material synthesis
function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function noise2D(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x, y, octaves = 4) {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    value += amp * noise2D(x * freq, y * freq);
    freq *= 2.02;
    amp *= 0.5;
  }
  return value;
}

/**
 * Converts a scalar height buffer (0..1) into a tangent-space normal map CanvasTexture.
 */
function heightFieldToNormalTexture(heights, size, strength = 2.6, repeat = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      d[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  return tex;
}

function finalizeColorTex(canvas, repeatX = 1, repeatY = repeatX) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  return tex;
}

/**
 * 1. Stratified Limestone & Basalt Cliff Rock PBR Set (albedo + normal + roughness)
 */
export function createRockPBRTextures() {
  const size = 256;
  const heights = new Float32Array(size * size);
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // Horizontal sedimentary strata warped by geological noise + sharp fissure cracks
      const warp = fbm2D(u * 4.5, v * 4.5, 3) * 0.18;
      const strata = Math.sin((v * 11.0 + warp * 9.0) * Math.PI * 2) * 0.5 + 0.5;
      const detail = fbm2D(u * 14.0, v * 14.0, 4);
      const crackRaw = Math.abs(fbm2D(u * 8.0 + 3.1, v * 8.0 + 1.7, 3) - 0.5) * 2.0;
      const crack = Math.min(1, crackRaw * 5.2);

      const h = Math.max(0, Math.min(1, (strata * 0.38 + detail * 0.62) * (0.45 + 0.55 * crack)));
      heights[y * size + x] = h;

      // Subtle warm-ochre limestone to cool slate mineral variation (blends with vertex colors)
      const shade = 0.62 + h * 0.44;
      const mossPatch = Math.max(0, fbm2D(u * 6.5 + 9.2, v * 6.5 + 4.1, 3) - 0.62) * 2.2;
      const idx = (y * size + x) * 4;
      d[idx] = Math.min(255, Math.round((215 * shade * (1 - mossPatch * 0.35))));
      d[idx + 1] = Math.min(255, Math.round((204 * shade * (1 + mossPatch * 0.08))));
      d[idx + 2] = Math.min(255, Math.round((192 * shade * (1 - mossPatch * 0.4))));
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  return {
    map: finalizeColorTex(c, 3, 2),
    normalMap: heightFieldToNormalTexture(heights, size, 4.2, 3)
  };
}

/**
 * 2. Lush Organic Meadow Turf & Moss PBR Set
 */
export function createGrassPBRTextures() {
  const size = 256;
  const heights = new Float32Array(size * size);
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const macro = fbm2D(u * 7, v * 7, 3);
      const bladeGrain = fbm2D(u * 28, v * 28, 3);
      const h = macro * 0.45 + bladeGrain * 0.55;
      heights[y * size + x] = h;

      const idx = (y * size + x) * 4;
      const l = 0.72 + h * 0.36;
      d[idx] = Math.min(255, Math.round(192 * l));
      d[idx + 1] = Math.min(255, Math.round(218 * l));
      d[idx + 2] = Math.min(255, Math.round(176 * l));
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  return {
    map: finalizeColorTex(c, 4, 4),
    normalMap: heightFieldToNormalTexture(heights, size, 2.4, 4)
  };
}

/**
 * 3. Weathered Lime-Plaster Stucco & Stone Foundation PBR Set
 */
export function createStuccoPBRTextures() {
  const size = 256;
  const heights = new Float32Array(size * size);
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const plaster = fbm2D(u * 10, v * 10, 4);
      const fine = noise2D(u * 42, v * 42);
      const weather = Math.max(0, (v - 0.65) * 1.1) * fbm2D(u * 8 + 2, v * 8, 2);
      const h = plaster * 0.7 + fine * 0.3;
      heights[y * size + x] = h;

      const idx = (y * size + x) * 4;
      const base = 0.88 + h * 0.14 - weather * 0.22;
      d[idx] = Math.min(255, Math.round(244 * base));
      d[idx + 1] = Math.min(255, Math.round(234 * base));
      d[idx + 2] = Math.min(255, Math.round(216 * base));
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  return {
    map: finalizeColorTex(c, 1, 1),
    normalMap: heightFieldToNormalTexture(heights, size, 1.8, 1)
  };
}

/**
 * 4. Layered Scalloped Terracotta Clay Roof Shingles PBR Set
 */
export function createTerracottaTileTextures() {
  const size = 256;
  const heights = new Float32Array(size * size);
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const cols = 10;
  const rows = 12;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const row = Math.floor(v * rows);
      const stagger = (row % 2) * 0.5;
      const tx = (u * cols + stagger) % 1.0;
      const ty = (v * rows) % 1.0;
      const tileId = Math.floor(u * cols + stagger) + row * 19;

      // Arched barrel-tile relief + overlapping bottom shadow lip
      const arch = Math.sin(tx * Math.PI);
      const seamX = Math.min(1, Math.min(tx, 1 - tx) * 14.0);
      const lipY = ty < 0.14 ? ty / 0.14 : 1.0;
      const tileJitter = hash2(tileId, row) * 0.22 - 0.11;
      const clayGrain = fbm2D(u * 22, v * 22, 3) * 0.14;

      const h = Math.max(0, Math.min(1, (0.35 + arch * 0.55) * seamX * lipY + clayGrain));
      heights[y * size + x] = h;

      // Warm Mediterranean clay palette with slight moss specks on weathered shingles
      const moss = Math.max(0, fbm2D(u * 9 + 5, v * 9 + 2, 3) - 0.66) * 2.4;
      const lit = 0.68 + h * 0.38 + tileJitter;
      const idx = (y * size + x) * 4;
      d[idx] = Math.max(0, Math.min(255, Math.round((192 * lit) * (1 - moss * 0.45))));
      d[idx + 1] = Math.max(0, Math.min(255, Math.round((88 * lit) * (1 + moss * 0.45))));
      d[idx + 2] = Math.max(0, Math.min(255, Math.round((62 * lit) * (1 - moss * 0.35))));
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  return {
    map: finalizeColorTex(c, 2, 2),
    normalMap: heightFieldToNormalTexture(heights, size, 3.6, 2)
  };
}

/**
 * 5. Aged Warm Oak Wood Grain PBR Set
 */
export function createWoodPBRTextures() {
  const size = 128;
  const heights = new Float32Array(size * size);
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const grain = Math.sin((u * 18 + fbm2D(u * 4, v * 12, 3) * 2.6) * Math.PI) * 0.5 + 0.5;
      const h = grain * 0.65 + noise2D(u * 32, v * 8) * 0.35;
      heights[y * size + x] = h;

      const idx = (y * size + x) * 4;
      const l = 0.68 + h * 0.38;
      d[idx] = Math.min(255, Math.round(122 * l));
      d[idx + 1] = Math.min(255, Math.round(86 * l));
      d[idx + 2] = Math.min(255, Math.round(58 * l));
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  return {
    map: finalizeColorTex(c, 1, 2),
    normalMap: heightFieldToNormalTexture(heights, size, 2.0, 1)
  };
}

/**
 * 6. Botanical Leaf-Cluster Alpha Card Texture (renders feathery organic tree foliage!)
 */
export function createLeafClusterTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const leafCount = 46;
  for (let i = 0; i < leafCount; i++) {
    const a = (i / leafCount) * Math.PI * 2 + hash2(i, 3) * 0.5;
    const dist = Math.sqrt(hash2(i, 7)) * (size * 0.33);
    const lx = size * 0.5 + Math.cos(a) * dist;
    const ly = size * 0.5 + Math.sin(a) * dist;
    const rot = a + (hash2(i, 11) - 0.5) * 1.1;
    const rx = 18 + hash2(i, 17) * 15;
    const ry = 10 + hash2(i, 23) * 8;

    // Depth-layered botanical shading (darker deeper inside cluster, brighter sunlit outer tips)
    const bright = 0.62 + (dist / (size * 0.36)) * 0.42 + (hash2(i, 29) - 0.5) * 0.16;
    const r = Math.min(255, Math.round(98 * bright));
    const g = Math.min(255, Math.round(154 * bright));
    const b = Math.min(255, Math.round(74 * bright));

    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.fill();

    // Fine central leaf vein highlight
    ctx.strokeStyle = `rgba(220, 240, 175, 0.28)`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-rx * 0.7, 0);
    ctx.lineTo(rx * 0.7, 0);
    ctx.stroke();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 7. Soft Volumetric Painterly Cloud Puff Texture (replaces faceted low-poly cloud balls!)
 */
export function createVolumetricCloudTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * 2 - 1;
      const ny = (y / size) * 2 - 1;
      const radial = Math.hypot(nx * 1.04, ny * 1.24);
      const wisp = fbm2D(nx * 2.4 + 4.2, ny * 2.4 + 1.8, 4);
      const edgeMask = Math.max(0, Math.min(1, (0.94 - Math.hypot(nx, ny)) / 0.36));
      const density = Math.max(0, 1.0 - radial * 1.08 + (wisp - 0.48) * 0.58) * edgeMask;
      const alpha = Math.pow(Math.min(1, density * 1.55), 1.65);

      // Subtle vertical cloud shading: sunlit bright cream crest, softly shaded belly
      const lightTop = Math.max(0, Math.min(1, 0.78 - ny * 0.28 + (wisp - 0.5) * 0.18));
      const idx = (y * size + x) * 4;
      d[idx] = Math.round(255 * (0.82 + 0.18 * lightTop));
      d[idx + 1] = Math.round(250 * (0.80 + 0.20 * lightTop));
      d[idx + 2] = Math.round(244 * (0.78 + 0.22 * lightTop));
      d[idx + 3] = Math.round(alpha * 228);
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 8. Realistic Cratered Lunar Surface Texture (for the Moon Orb at night!)
 */
export function createLunarSurfaceTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const craters = [
    { x: 0.34, y: 0.36, r: 0.14 },
    { x: 0.62, y: 0.44, r: 0.11 },
    { x: 0.48, y: 0.66, r: 0.16 },
    { x: 0.28, y: 0.58, r: 0.08 },
    { x: 0.70, y: 0.28, r: 0.09 },
    { x: 0.54, y: 0.30, r: 0.07 }
  ];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const mare = fbm2D(u * 4.2 + 1.1, v * 4.2 + 2.3, 4);
      let l = 0.78 + (mare - 0.5) * 0.42;
      for (const cr of craters) {
        const dist = Math.hypot(u - cr.x, v - cr.y);
        if (dist < cr.r) {
          l -= (1 - dist / cr.r) * 0.16;
        } else if (dist < cr.r * 1.18) {
          l += 0.06;
        }
      }
      l = Math.max(0.45, Math.min(1.0, l));
      const idx = (y * size + x) * 4;
      d[idx] = Math.round(238 * l);
      d[idx + 1] = Math.round(240 * l);
      d[idx + 2] = Math.round(246 * l);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

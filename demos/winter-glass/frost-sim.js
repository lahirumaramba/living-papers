import * as THREE from 'three';

/**
 * Three.js-native GPU Polycrystalline Dendritic Frost & Thermal Breath Solver
 *
 * Grounded in:
 *  - Janko Gravner & David Griffeath (2008), "Modeling snow crystal growth II:
 *    A mesoscopic lattice map with plausible dynamics", Physica D, 237, 385-404.
 *  - Theodore Kim & Ming C. Lin (2003), "Visual Simulation of Ice Crystal Growth",
 *    ACM SIGGRAPH / Eurographics Symposium on Computer Animation (SCA '03).
 *
 * Smoothness & Realism Architecture:
 *  - Exact 3D conformal surface metric (su = totalLen / (PI * r)) + 3D world-space curl swirl
 *    so frost ferns curve organically across the entire dome with zero UV seam or crown striping.
 *  - HalfFloat ping-pong PBR accumulation buffer exponentially eases newly attached crystal tips
 *    on every 60Hz / 120Hz display frame (tau ~ 0.14s growth unfurl, tau ~ 0.03s instant breath melt)
 *    so slow Natural pace is 100% free of discrete cellular-automaton choppiness.
 */

const SIM_VERT = `precision highp float;
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const INIT_THERMAL_FRAG = `precision highp float;
in vec2 vUv;
uniform sampler2D uPosTex;
uniform sampler2D uGeomTex;
uniform float uSeedOffset;
uniform vec3 uWindDir;
uniform vec3 uEmberPos;
out vec4 fragColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec3 pos = texture(uPosTex, vUv).xyz;
  vec3 normal = normalize(texture(uGeomTex, vUv).xyz);

  float windChill = max(0.0, dot(normal, -normalize(uWindDir)));
  float emberDist = length(pos - uEmberPos);
  float emberWarmth = 0.22 / (0.55 + emberDist * emberDist * 2.2);
  float rimCold = 0.14 * (1.0 - smoothstep(-0.91, -0.55, pos.y));
  float baseT = clamp(0.18 - 0.22 * windChill - rimCold + emberWarmth, -0.22, 0.72);

  float seedGrain = hash12(floor(vUv * 72.0) + uSeedOffset);
  fragColor = vec4(baseT, 0.0, 0.0, seedGrain);
}
`;

const INIT_FROST_FRAG = `precision highp float;
in vec2 vUv;
uniform sampler2D uPosTex;
uniform sampler2D uGeomTex;
uniform float uSeedOffset;
uniform vec3 uWindDir;
out vec4 fragColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

void main() {
  vec3 worldPos = texture(uPosTex, vUv).xyz;
  vec3 normal = normalize(texture(uGeomTex, vUv).xyz);

  float windChill = max(0.0, dot(normal, -normalize(uWindDir)));
  float bottomRim = 1.0 - smoothstep(-0.91, -0.52, worldPos.y);
  float domeCrown = smoothstep(0.45, 0.86, worldPos.y);

  float rho = clamp(0.68 + 0.09 * windChill + 0.06 * (bottomRim + domeCrown), 0.60, 0.84);

  float crystal = 0.0;
  float theta0 = hash12(floor(vUv * vec2(1024.0, 512.0)) + uSeedOffset);

  // 360-degree heterogeneous nucleation around bottom brass rim (0..8) and cold upper dome shoulders (9..13)
  for (int i = 0; i < 14; i++) {
    float fi = float(i);
    vec2 rnd = hash22(vec2(fi * 19.31 + uSeedOffset, fi * 47.17 + uSeedOffset * 1.3));
    float seedU;
    float seedV;
    if (i < 9) {
      seedU = fract((fi + 0.16 + 0.68 * rnd.x) / 9.0);
      seedV = 0.015 + 0.036 * rnd.y;
    } else {
      float slot = float(i - 9);
      seedU = fract((slot + 0.18 + 0.64 * rnd.x) / 5.0);
      seedV = 0.57 + 0.21 * rnd.y;
    }
    vec2 seedUv = vec2(seedU, seedV);
    vec3 seedPos = texture(uPosTex, seedUv).xyz;

    float d3 = length(worldPos - seedPos);
    if (d3 < 0.016) {
      crystal = 1.42;
      rho = 0.0;
      theta0 = fract(0.09 + fi * 0.618034 + hash12(vec2(fi * 83.9, uSeedOffset * 11.7)) * 0.22);
    }
  }

  fragColor = vec4(crystal, rho, 0.0, theta0);
}
`;

const THERMAL_STEP_FRAG = `precision highp float;
in vec2 vUv;

uniform sampler2D uPrevThermal;
uniform sampler2D uFrost;
uniform sampler2D uPosTex;
uniform sampler2D uGeomTex;

uniform vec2 uTexel;
uniform vec3 uWindDir;
uniform vec3 uEmberPos;

uniform int uBrushMode; // 0 = none, 1 = warm breath, 2 = scratch crystal seed
uniform vec3 uBrushA;
uniform vec3 uBrushB;
uniform float uBrushRadius;
uniform float uBrushStrength;
uniform float uBrushGrain;

out vec4 fragColor;

float segDist3D(vec3 p, vec3 a, vec3 b) {
  vec3 ab = b - a;
  float l2 = dot(ab, ab);
  if (l2 < 1e-7) return length(p - a);
  float t = clamp(dot(p - a, ab) / l2, 0.0, 1.0);
  return length(p - (a + t * ab));
}

vec4 sampleT(vec2 uv) {
  return texture(uPrevThermal, vec2(fract(uv.x), clamp(uv.y, 0.001, 0.999)));
}

void main() {
  vec4 cur = sampleT(vUv);
  float T = cur.r;
  float moisture = cur.g;
  float scratch = cur.b;
  float scratchGrain = cur.a;

  vec3 pos = texture(uPosTex, vUv).xyz;
  vec4 geom = texture(uGeomTex, vUv);
  vec3 normal = normalize(geom.xyz);
  float su = geom.w;

  vec2 du = vec2(uTexel.x * su, 0.0);
  vec2 dv = vec2(0.0, uTexel.y);
  float avgT = 0.25 * (sampleT(vUv + du).r + sampleT(vUv - du).r + sampleT(vUv + dv).r + sampleT(vUv - dv).r);
  T = mix(T, avgT, 0.14);

  float windChill = max(0.0, dot(normal, -normalize(uWindDir)));
  float emberDist = length(pos - uEmberPos);
  float emberWarmth = 0.48 / (0.16 + emberDist * emberDist * 4.2);
  float rimCold = 0.16 * (1.0 - smoothstep(-0.91, -0.55, pos.y));
  float targetT = clamp(0.10 - 0.20 * windChill - rimCold + emberWarmth, -0.25, 0.76);

  T += (targetT - T) * 0.018;

  vec4 frost = texture(uFrost, vUv);
  if (frost.r < 0.5 && frost.b > 0.25) {
    T += frost.b * 0.008;
  }

  if (frost.r > 0.5) {
    moisture *= 0.88;
  } else {
    moisture *= 0.993;
  }

  if (uBrushMode == 1) {
    float d3 = segDist3D(pos, uBrushA, uBrushB);
    float plume = exp(-(d3 * d3) / max(1e-5, uBrushRadius * uBrushRadius * 0.48));
    if (plume > 0.003) {
      T = max(T, mix(T, 2.08, clamp(plume * uBrushStrength * 0.95, 0.0, 1.0)));
      moisture = clamp(moisture + plume * uBrushStrength * 0.48, 0.0, 1.0);
    }
  } else if (uBrushMode == 2) {
    float d3 = segDist3D(pos, uBrushA, uBrushB);
    float groove = 1.0 - smoothstep(uBrushRadius * 0.15, uBrushRadius, d3);
    if (groove > scratch) {
      scratch = groove;
      scratchGrain = uBrushGrain;
    }
    if (d3 < uBrushRadius * 1.2) {
      T = min(T, -0.05);
    }
  }

  fragColor = vec4(clamp(T, -0.35, 2.2), moisture, scratch, scratchGrain);
}
`;

const FROST_STEP_FRAG = `precision highp float;
in vec2 vUv;

uniform sampler2D uFrost;
uniform sampler2D uThermal;
uniform sampler2D uPosTex;
uniform sampler2D uGeomTex;

uniform vec2 uTexel;
uniform float uTime;
uniform vec3 uWindDir;
uniform int uAllowGrowth;

uniform int uBrushMode;
uniform vec3 uBrushA;
uniform vec3 uBrushB;
uniform float uBrushRadius;
uniform float uBrushGrain;

out vec4 fragColor;

const float PI_OVER_3 = 1.0471975512;

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = hash13(i);
  float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

// 3D world-space director swirl (matches clocheGlassMat 1:1 with zero UV seam or polar pinch!)
float crystalSwirl3D(vec3 p) {
  float f1 = vnoise3(p * 2.55 + vec3(3.1, 7.4, 1.9));
  float f2 = vnoise3(p * 5.60 + vec3(11.3, 2.7, 8.5));
  float macro = (0.64 * f1 + 0.36 * f2 - 0.5) * 2.75;
  float micro = (vnoise3(p * 14.5 + vec3(5.7, 13.1, 4.2)) - 0.5) * 0.72;
  return macro + micro;
}

float segDist3D(vec3 p, vec3 a, vec3 b) {
  vec3 ab = b - a;
  float l2 = dot(ab, ab);
  if (l2 < 1e-7) return length(p - a);
  float t = clamp(dot(p - a, ab) / l2, 0.0, 1.0);
  return length(p - (a + t * ab));
}

vec4 sampleFrost(vec2 uv) {
  return texture(uFrost, vec2(fract(uv.x), clamp(uv.y, 0.001, 0.999)));
}

vec4 fetchFrostCell(ivec2 ij, ivec2 dim) {
  int wx = ((ij.x % dim.x) + dim.x) % dim.x;
  int cy = clamp(ij.y, 0, dim.y - 1);
  return texelFetch(uFrost, ivec2(wx, cy), 0);
}

void main() {
  ivec2 dim = textureSize(uFrost, 0);
  ivec2 cellIJ = ivec2(gl_FragCoord.xy);
  vec4 cur = fetchFrostCell(cellIJ, dim);
  float c = cur.r;
  float rho = cur.g;
  float b = cur.b;
  float theta0 = cur.a;

  vec4 therm = texture(uThermal, vUv);
  float T = therm.r;
  float moisture = therm.g;
  float scratch = therm.b;

  vec3 pos = texture(uPosTex, vUv).xyz;
  vec4 geom = texture(uGeomTex, vUv);
  vec3 normal = normalize(geom.xyz);
  float su = geom.w;

  if (uBrushMode == 2) {
    float d3 = segDist3D(pos, uBrushA, uBrushB);
    if (d3 < uBrushRadius * 0.72) {
      c = max(c, 1.42);
      rho = 0.0;
      b = 0.0;
      theta0 = uBrushGrain;
    }
  }

  if (T > 0.68) {
    float melt = (T - 0.68) * 0.54;
    if (c > 0.0) {
      float melted = min(c, melt);
      c -= melted;
      rho = clamp(rho + melted * 0.44, 0.0, 0.86);
      if (c < 0.30) c = 0.0;
    }
    b = max(0.0, b - melt * 0.82);
    fragColor = vec4(c, rho, b, theta0);
    return;
  }

  if (uAllowGrowth == 0) {
    fragColor = vec4(c, rho, b, theta0);
    return;
  }

  if (vUv.y > 0.955) {
    fragColor = vec4(0.0, rho * 0.99, 0.0, theta0);
    return;
  }

  // Fast early-out 1: Already-frozen crystal ridge gradual thickening
  if (c >= 0.5) {
    float thicken = min(0.015, rho * 0.06);
    c = clamp(c + thicken, 1.32, 1.98);
    rho = max(0.0, rho - thicken);
    fragColor = vec4(c, rho, 0.0, theta0);
    return;
  }

  // Discrete polycrystalline grain orientation inheritance
  float bestIce = c;
  float bestTheta = theta0;
  const ivec2 offs[8] = ivec2[8](
    ivec2(1, 0), ivec2(-1, 0), ivec2(0, 1), ivec2(0, -1),
    ivec2(1, 1), ivec2(-1, 1), ivec2(1, -1), ivec2(-1, -1)
  );
  for (int k = 0; k < 8; k++) {
    vec4 nb = fetchFrostCell(cellIJ + offs[k], dim);
    if (nb.r > bestIce) {
      bestIce = nb.r;
      bestTheta = nb.a;
    }
  }
  if (bestIce >= 0.5) {
    theta0 = bestTheta;
  }

  float windChill = max(0.0, dot(normal, -normalize(uWindDir)));
  float coldDrive = clamp(0.68 - T, 0.16, 0.92);
  float stepSu = clamp(su, 0.82, 1.48);

  // Fast early-out 2: Far from any crystal front (~85% of glass pixels)
  vec4 cE2 = sampleFrost(vUv + vec2(uTexel.x * stepSu * 2.0, 0.0));
  vec4 cW2 = sampleFrost(vUv - vec2(uTexel.x * stepSu * 2.0, 0.0));
  vec4 cN2 = sampleFrost(vUv + vec2(0.0, uTexel.y * 2.0));
  vec4 cS2 = sampleFrost(vUv - vec2(0.0, uTexel.y * 2.0));
  float nearMax = max(bestIce, max(max(cE2.r, cW2.r), max(cN2.r, cS2.r)));

  if (nearMax < 0.10) {
    float diffused = (rho * 2.0 + cE2.g + cW2.g + cN2.g + cS2.g) / 6.0;
    float breathSupply = 0.0052 * moisture * coldDrive;
    float ambientSupply = 0.00020 * windChill * coldDrive;
    rho = clamp(diffused + breathSupply + ambientSupply + b * 0.12, 0.0, 0.86);
    b *= 0.88;

    float n = hash13(vec3(vec2(cellIJ), fract(uTime * 1.71)));
    if (scratch > 0.45 && T < 0.32 && n > 0.976) {
      c = 1.40;
      theta0 = therm.a;
    }
    fragColor = vec4(c, rho, b, theta0);
    return;
  }

  float grainRad = (theta0 + crystalSwirl3D(pos)) * PI_OVER_3;

  int iceNeighbors = 0;
  int ring2Ice = 0;
  float vaporSum = rho;
  float spineAlign = 0.0;

  // Mature attached cells have c >= 1.34 -> 30/60-deg bilinear sample is 0.498 * 1.34 = 0.667 >> 0.36,
  // so threshold 0.36 propagates isotropically at ALL 360-deg crystal angles using 1 fast texture() tap!
  for (int k = 0; k < 6; k++) {
    float ang = grainRad + float(k) * PI_OVER_3;
    vec2 dir = vec2(cos(ang), sin(ang));
    vec2 stepUv = vec2(dir.x * uTexel.x * stepSu, dir.y * uTexel.y) * 1.12;
    vec4 nb1 = sampleFrost(vUv + stepUv);
    vec4 nb2 = sampleFrost(vUv + stepUv * 2.0);
    if (nb2.r >= 0.36) ring2Ice++;

    if (nb1.r >= 0.36) {
      iceNeighbors++;
      vec4 nb3 = sampleFrost(vUv + stepUv * 3.0);
      if (nb2.r >= 0.36) {
        spineAlign = max(spineAlign, nb3.r >= 0.36 ? 1.0 : 0.72);
      }
    } else {
      vaporSum += nb1.g;
    }
  }

  if (iceNeighbors == 0) {
    float diffused = vaporSum / 7.0;
    float breathSupply = 0.0052 * moisture * coldDrive;
    float ambientSupply = (ring2Ice == 0 ? 0.00020 : 0.0) * windChill * coldDrive;
    rho = clamp(diffused + breathSupply + ambientSupply + b * 0.12, 0.0, 0.86);
    b *= 0.88;

    float n = hash13(vec3(vec2(cellIJ), fract(uTime * 1.71)));
    if (scratch > 0.45 && T < 0.32 && n > 0.976) {
      c = 1.40;
      theta0 = therm.a;
    }
    fragColor = vec4(c, rho, b, theta0);
    return;
  }

  int freeCount = 7 - iceNeighbors;
  float localVapor = vaporSum / float(max(1, freeCount));

  // Seamless 3D world-space feathery side-branching
  float frondNoise = vnoise3(pos * 30.0);
  float staticQuench = hash13(floor(pos * 380.0) + vec3(17.1, 31.7, 53.3));
  float kappa = (0.20 + 0.10 * coldDrive + 0.18 * scratch) * (0.82 + 0.38 * spineAlign);
  float absorbed = localVapor * kappa;
  b += absorbed * (0.82 + 0.55 * spineAlign);
  rho = localVapor * (1.0 - kappa);

  bool attach = false;
  if (iceNeighbors == 1) {
    float sidePinnaGate = (spineAlign > 0.55)
      ? (0.04 * staticQuench)
      : (0.12 + 0.22 * frondNoise + 0.10 * staticQuench);
    float betaTip = 0.28 + sidePinnaGate - 0.08 * spineAlign - 0.12 * scratch;
    attach = (b >= betaTip) && (ring2Ice <= 3 || spineAlign > 0.65);
  } else if (iceNeighbors == 2) {
    float betaFork = 0.72 + 0.20 * staticQuench - 0.14 * scratch;
    attach = (b >= betaFork) && (localVapor > 0.44) && (ring2Ice <= 3);
  }

  if (attach && T < 0.60) {
    c = clamp(1.34 + b * 0.30 + 0.34 * spineAlign, 1.34, 1.98);
    b = 0.0;
    rho = 0.0;
  } else {
    float mu = (iceNeighbors >= 2) ? 0.16 : (0.038 + 0.04 * max(0.0, T));
    rho = clamp(rho + b * mu, 0.0, 0.86);
    b *= (1.0 - mu);
  }

  fragColor = vec4(c, rho, b, theta0);
}
`;

// HalfFloat ping-pong PBR pack with 3D world-space feather curl & 60/120Hz exponential crystal unfurling!
const PBR_PACK_FRAG = `precision highp float;
in vec2 vUv;
uniform sampler2D uFrost;
uniform sampler2D uPrevPbr;
uniform sampler2D uThermal;
uniform sampler2D uPosTex;
uniform sampler2D uGeomTex;
uniform vec2 uTexel;
uniform float uFrameDt;
uniform float uGrowSmoothRate;
out vec4 fragColor;

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float nx00 = mix(hash13(i), hash13(i + vec3(1.0, 0.0, 0.0)), u.x);
  float nx10 = mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), u.x);
  float nx01 = mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), u.x);
  float nx11 = mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

vec4 sampleF(vec2 uv) {
  return texture(uFrost, vec2(fract(uv.x), clamp(uv.y, 0.001, 0.999)));
}

void main() {
  vec3 pos = texture(uPosTex, vUv).xyz;
  float su = clamp(texture(uGeomTex, vUv).w, 0.82, 1.85);

  // Seamless 3D world-space sub-texel curl dissolves Cartesian grid alignment into organic ice feathers
  vec2 curl3D = vec2(
    vnoise3(pos * 26.0 + vec3(4.1, 1.7, 8.3)) - 0.5,
    vnoise3(pos * 26.0 + vec3(9.4, 6.2, 2.5)) - 0.5
  );
  vec2 uv = vec2(
    fract(vUv.x + curl3D.x * uTexel.x * su * 1.85),
    clamp(vUv.y + curl3D.y * uTexel.y * 1.85, 0.001, 0.999)
  );
  vec2 d = vec2(uTexel.x * su * 0.78, uTexel.y * 0.78);

  vec4 c0 = sampleF(uv);
  float c1 = sampleF(uv + vec2(d.x, d.y)).r;
  float c2 = sampleF(uv + vec2(-d.x, d.y)).r;
  float c3 = sampleF(uv + vec2(d.x, -d.y)).r;
  float c4 = sampleF(uv + vec2(-d.x, -d.y)).r;

  float softPlume = (c0.r * 1.9 + (c1 + c2 + c3 + c4) * 0.525) / 4.0;
  float spineAge = smoothstep(1.34, 1.92, c0.r);
  float apexFade = 1.0 - smoothstep(0.89, 0.96, vUv.y);
  float targetIce = clamp(smoothstep(0.20, 1.24, softPlume) * (0.48 + 0.52 * spineAge) * apexFade, 0.0, 1.0);

  // Continuous 60/120Hz temporal crystal emergence:
  // Newly nucleated crystal fronds unfurl smoothly over ~0.28s (~34 frames at 120Hz!) instead of
  // popping in at 5.4Hz, while warm-breath melting clears instantaneously (rate 34.0)!
  vec4 prevPbr = texture(uPrevPbr, vUv);
  float prevIce = prevPbr.r;
  float smoothIce;
  if (uFrameDt >= 5.0) {
    smoothIce = targetIce;
  } else if (targetIce >= prevIce) {
    float alpha = 1.0 - exp(-uFrameDt * uGrowSmoothRate);
    smoothIce = mix(prevIce, targetIce, alpha);
  } else {
    float alpha = 1.0 - exp(-uFrameDt * 34.0);
    smoothIce = mix(prevIce, targetIce, alpha);
  }

  vec4 t = texture(uThermal, vUv);
  float moisture = clamp(t.g, 0.0, 1.0);
  float scratch = clamp(t.b, 0.0, 1.0);

  float clearWarmCore = smoothstep(0.72, 1.16, t.r);
  float dewyRim = moisture * (1.0 - clearWarmCore * 0.96);

  float frostMask = smoothstep(0.03, 0.32, smoothIce);
  // Glassy prismatic ice roughness (0.09..0.40) so steep facet normals refract colorful interior flora!
  float roughness = 0.002
                  + dewyRim * (1.0 - frostMask) * 0.19
                  + frostMask * (0.09 + 0.31 * smoothIce)
                  + scratch * (1.0 - frostMask) * 0.14;

  float grain = (uFrameDt >= 5.0 || c0.r > 0.05) ? c0.a : prevPbr.b;
  float normT = clamp((t.r + 0.25) / 1.85, 0.0, 1.0);
  fragColor = vec4(smoothIce, clamp(roughness, 0.001, 0.65), grain, normT);
}
`;

// Conformal Three.js tangent-space normalMap (steep 3D crystal prism bevels + breath rim micro-droplets)
const NORMAL_PACK_FRAG = `precision highp float;
in vec2 vUv;
uniform sampler2D uPbrTex;
uniform sampler2D uThermal;
uniform sampler2D uGeomTex;
uniform vec2 uTexel;
out vec4 fragColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 dropletSlope(vec2 uv, float su, float moisture) {
  if (moisture < 0.05) return vec2(0.0);
  vec2 grid = vec2(uv.x * (360.0 / max(0.85, su * 0.65)), uv.y * 180.0);
  vec2 cell = floor(grid);
  vec2 f = fract(grid) - 0.5;
  vec2 jitter = vec2(hash12(cell), hash12(cell + 19.7)) - 0.5;
  vec2 d = f - jitter * 0.44;

  float maxR = (0.14 + 0.24 * hash12(cell + 73.1)) * smoothstep(0.05, 0.46, moisture);
  float r = length(d);
  if (r >= maxR || maxR < 0.02) return vec2(0.0);

  float mask = 1.0 - smoothstep(maxR * 0.52, maxR, r);
  return -(d / maxR) * mask * 1.05;
}

void main() {
  float su = clamp(texture(uGeomTex, vUv).w, 0.82, 1.85);
  float dx = uTexel.x * su;
  float dy = uTexel.y;

  vec4 sC = texture(uPbrTex, vUv);
  float hC = sC.r;
  float hE = texture(uPbrTex, vec2(fract(vUv.x + dx), vUv.y)).r;
  float hW = texture(uPbrTex, vec2(fract(vUv.x - dx), vUv.y)).r;
  float hN = texture(uPbrTex, vec2(vUv.x, min(0.999, vUv.y + dy))).r;
  float hS = texture(uPbrTex, vec2(vUv.x, max(0.001, vUv.y - dy))).r;

  vec2 macroSlope = vec2(hE - hW, hN - hS) * 6.2;

  vec4 therm = texture(uThermal, vUv);
  float clearWarmCore = smoothstep(0.72, 1.16, therm.r);
  float dewyRim = therm.g * (1.0 - clearWarmCore * 0.96);
  float frostMask = smoothstep(0.03, 0.32, hC);
  vec2 dropSlope = dropletSlope(vUv, su, dewyRim * (1.0 - frostMask * 0.85));

  float scE = texture(uThermal, vec2(fract(vUv.x + dx), vUv.y)).b;
  float scN = texture(uThermal, vec2(vUv.x, min(0.999, vUv.y + dy))).b;
  vec2 scratchSlope = vec2(scE - therm.b, scN - therm.b) * 2.6;

  vec2 totalSlope = macroSlope + dropSlope + scratchSlope;
  vec3 n = normalize(vec3(-totalSlope.x, -totalSlope.y, 1.0));
  fragColor = vec4(n * 0.5 + 0.5, 1.0);
}
`;

const COPY_PBR_FRAG = `precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
out vec4 fragColor;
void main() {
  fragColor = texture(uSrc, vUv);
}
`;

export function createThreeFrostSimulator(renderer, { simWidth = 1024, simHeight = 512 } = {}) {
  const SIM_W = simWidth;
  const SIM_H = simHeight;

  const simScene = new THREE.Scene();
  const simCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeom = new THREE.PlaneGeometry(2, 2);
  const quadMesh = new THREE.Mesh(quadGeom, null);
  simScene.add(quadMesh);

  function makeSimTarget(floatType = true, linear = false) {
    return new THREE.WebGLRenderTarget(SIM_W, SIM_H, {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      minFilter: linear ? THREE.LinearFilter : THREE.NearestFilter,
      magFilter: linear ? THREE.LinearFilter : THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: floatType ? THREE.HalfFloatType : THREE.UnsignedByteType,
      depthBuffer: false,
      stencilBuffer: false
    });
  }

  const frostRT = [makeSimTarget(true, true), makeSimTarget(true, true)];
  const thermalRT = [makeSimTarget(true, true), makeSimTarget(true, true)];
  // HalfFloat ping-pong PBR accumulation + stable output target for clocheGlassMat.roughnessMap
  const pbrAccumRT = [makeSimTarget(true, true), makeSimTarget(true, true)];
  const pbrOutTarget = makeSimTarget(true, true);
  const normalTarget = makeSimTarget(false, true);

  let posTex = null;
  let geomTex = null;
  let frostPing = 0;
  let thermalPing = 0;
  let pbrPing = 0;
  let seedCounter = 1.37;
  let growthAccumulator = 0;

  const initThermalMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SIM_VERT,
    fragmentShader: INIT_THERMAL_FRAG,
    uniforms: {
      uPosTex: { value: null },
      uGeomTex: { value: null },
      uSeedOffset: { value: 1.0 },
      uWindDir: { value: new THREE.Vector3(-0.62, 0.25, -0.74) },
      uEmberPos: { value: new THREE.Vector3(0.05, -0.66, 0.14) }
    }
  });

  const initFrostMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SIM_VERT,
    fragmentShader: INIT_FROST_FRAG,
    uniforms: {
      uPosTex: { value: null },
      uGeomTex: { value: null },
      uSeedOffset: { value: 1.0 },
      uWindDir: { value: new THREE.Vector3(-0.62, 0.25, -0.74) }
    }
  });

  const thermalStepMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SIM_VERT,
    fragmentShader: THERMAL_STEP_FRAG,
    uniforms: {
      uPrevThermal: { value: null },
      uFrost: { value: null },
      uPosTex: { value: null },
      uGeomTex: { value: null },
      uTexel: { value: new THREE.Vector2(1 / SIM_W, 1 / SIM_H) },
      uWindDir: { value: new THREE.Vector3(-0.62, 0.25, -0.74) },
      uEmberPos: { value: new THREE.Vector3(0.05, -0.66, 0.14) },
      uBrushMode: { value: 0 },
      uBrushA: { value: new THREE.Vector3() },
      uBrushB: { value: new THREE.Vector3() },
      uBrushRadius: { value: 0.22 },
      uBrushStrength: { value: 1.0 },
      uBrushGrain: { value: 0.3 }
    }
  });

  const frostStepMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SIM_VERT,
    fragmentShader: FROST_STEP_FRAG,
    uniforms: {
      uFrost: { value: null },
      uThermal: { value: null },
      uPosTex: { value: null },
      uGeomTex: { value: null },
      uTexel: { value: new THREE.Vector2(1 / SIM_W, 1 / SIM_H) },
      uTime: { value: 0 },
      uWindDir: { value: new THREE.Vector3(-0.62, 0.25, -0.74) },
      uAllowGrowth: { value: 1 },
      uBrushMode: { value: 0 },
      uBrushA: { value: new THREE.Vector3() },
      uBrushB: { value: new THREE.Vector3() },
      uBrushRadius: { value: 0.03 },
      uBrushGrain: { value: 0.3 }
    }
  });

  const pbrPackMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SIM_VERT,
    fragmentShader: PBR_PACK_FRAG,
    uniforms: {
      uFrost: { value: null },
      uPrevPbr: { value: null },
      uThermal: { value: null },
      uPosTex: { value: null },
      uGeomTex: { value: null },
      uTexel: { value: new THREE.Vector2(1 / SIM_W, 1 / SIM_H) },
      uFrameDt: { value: 10.0 },
      uGrowSmoothRate: { value: 7.5 }
    }
  });

  const copyPbrMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SIM_VERT,
    fragmentShader: COPY_PBR_FRAG,
    uniforms: {
      uSrc: { value: null }
    }
  });

  const normalPackMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SIM_VERT,
    fragmentShader: NORMAL_PACK_FRAG,
    uniforms: {
      uPbrTex: { value: pbrOutTarget.texture },
      uThermal: { value: null },
      uGeomTex: { value: null },
      uTexel: { value: new THREE.Vector2(1 / SIM_W, 1 / SIM_H) }
    }
  });

  function renderPass(mat, target) {
    quadMesh.material = mat;
    renderer.setRenderTarget(target);
    renderer.render(simScene, simCam);
  }

  function bakeSurfaceMaps(simData) {
    const { glass, metricScaleU } = simData;
    let segU = 0;
    while (segU + 1 < glass.uvs.length / 2 && glass.uvs[(segU + 1) * 2 + 1] === glass.uvs[1]) {
      segU++;
    }
    const stride = segU + 1;
    const segV = Math.round(glass.uvs.length / 2 / stride) - 1;

    const posBuf = new Float32Array(SIM_W * SIM_H * 4);
    const geomBuf = new Float32Array(SIM_W * SIM_H * 4);

    for (let y = 0; y < SIM_H; y++) {
      const v = (y + 0.5) / SIM_H;
      const vf = v * segV;
      const j0 = Math.min(segV - 1, Math.max(0, Math.floor(vf)));
      const j1 = j0 + 1;
      const fy = vf - j0;

      const mf = v * (metricScaleU.length - 1);
      const m0 = Math.min(metricScaleU.length - 2, Math.max(0, Math.floor(mf)));
      const su = metricScaleU[m0] + (metricScaleU[m0 + 1] - metricScaleU[m0]) * (mf - m0);

      for (let x = 0; x < SIM_W; x++) {
        const u = (x + 0.5) / SIM_W;
        const uf = u * segU;
        const i0 = Math.min(segU - 1, Math.max(0, Math.floor(uf)));
        const i1 = i0 + 1;
        const fx = uf - i0;

        const idx00 = (j0 * stride + i0) * 3;
        const idx10 = (j0 * stride + i1) * 3;
        const idx01 = (j1 * stride + i0) * 3;
        const idx11 = (j1 * stride + i1) * 3;

        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;

        const px = glass.positions[idx00] * w00 + glass.positions[idx10] * w10 + glass.positions[idx01] * w01 + glass.positions[idx11] * w11;
        const py = glass.positions[idx00 + 1] * w00 + glass.positions[idx10 + 1] * w10 + glass.positions[idx01 + 1] * w01 + glass.positions[idx11 + 1] * w11;
        const pz = glass.positions[idx00 + 2] * w00 + glass.positions[idx10 + 2] * w10 + glass.positions[idx01 + 2] * w01 + glass.positions[idx11 + 2] * w11;

        let nx = glass.normals[idx00] * w00 + glass.normals[idx10] * w10 + glass.normals[idx01] * w01 + glass.normals[idx11] * w11;
        let ny = glass.normals[idx00 + 1] * w00 + glass.normals[idx10 + 1] * w10 + glass.normals[idx01 + 1] * w01 + glass.normals[idx11 + 1] * w11;
        let nz = glass.normals[idx00 + 2] * w00 + glass.normals[idx10 + 2] * w10 + glass.normals[idx01 + 2] * w01 + glass.normals[idx11 + 2] * w11;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;

        const outIdx = (y * SIM_W + x) * 4;
        posBuf[outIdx] = px; posBuf[outIdx + 1] = py; posBuf[outIdx + 2] = pz; posBuf[outIdx + 3] = 1.0;
        geomBuf[outIdx] = nx; geomBuf[outIdx + 1] = ny; geomBuf[outIdx + 2] = nz; geomBuf[outIdx + 3] = su;
      }
    }

    if (posTex) posTex.dispose();
    if (geomTex) geomTex.dispose();

    posTex = new THREE.DataTexture(posBuf, SIM_W, SIM_H, THREE.RGBAFormat, THREE.FloatType);
    posTex.wrapS = THREE.RepeatWrapping;
    posTex.wrapT = THREE.ClampToEdgeWrapping;
    posTex.needsUpdate = true;

    geomTex = new THREE.DataTexture(geomBuf, SIM_W, SIM_H, THREE.RGBAFormat, THREE.FloatType);
    geomTex.wrapS = THREE.RepeatWrapping;
    geomTex.wrapT = THREE.ClampToEdgeWrapping;
    geomTex.needsUpdate = true;

    for (const m of [initThermalMat, initFrostMat, thermalStepMat, frostStepMat, pbrPackMat, normalPackMat]) {
      if (m.uniforms.uPosTex) m.uniforms.uPosTex.value = posTex;
      if (m.uniforms.uGeomTex) m.uniforms.uGeomTex.value = geomTex;
    }
  }

  function updatePbrOutputs(frameDt = 10.0, growSmoothRate = 7.5) {
    pbrPackMat.uniforms.uFrost.value = frostRT[frostPing].texture;
    pbrPackMat.uniforms.uPrevPbr.value = pbrAccumRT[pbrPing].texture;
    pbrPackMat.uniforms.uThermal.value = thermalRT[thermalPing].texture;
    pbrPackMat.uniforms.uFrameDt.value = frameDt;
    pbrPackMat.uniforms.uGrowSmoothRate.value = growSmoothRate;

    const nextPbr = 1 - pbrPing;
    renderPass(pbrPackMat, pbrAccumRT[nextPbr]);
    pbrPing = nextPbr;

    copyPbrMat.uniforms.uSrc.value = pbrAccumRT[pbrPing].texture;
    renderPass(copyPbrMat, pbrOutTarget);

    normalPackMat.uniforms.uThermal.value = thermalRT[thermalPing].texture;
    renderPass(normalPackMat, normalTarget);

    renderer.setRenderTarget(null);
  }

  function reset({ windDir = new THREE.Vector3(-0.62, 0.25, -0.74), emberPos = new THREE.Vector3(0.05, -0.66, 0.14), prewarmSteps = 10 } = {}) {
    seedCounter += 1.61803;
    growthAccumulator = 0;

    initThermalMat.uniforms.uSeedOffset.value = seedCounter;
    initThermalMat.uniforms.uWindDir.value.copy(windDir);
    initThermalMat.uniforms.uEmberPos.value.copy(emberPos);
    renderPass(initThermalMat, thermalRT[thermalPing]);

    initFrostMat.uniforms.uSeedOffset.value = seedCounter;
    initFrostMat.uniforms.uWindDir.value.copy(windDir);
    renderPass(initFrostMat, frostRT[frostPing]);

    for (let i = 0; i < prewarmSteps; i++) {
      frostStepMat.uniforms.uFrost.value = frostRT[frostPing].texture;
      frostStepMat.uniforms.uThermal.value = thermalRT[thermalPing].texture;
      frostStepMat.uniforms.uTime.value = i * 0.05;
      frostStepMat.uniforms.uWindDir.value.copy(windDir);
      frostStepMat.uniforms.uAllowGrowth.value = 1;
      frostStepMat.uniforms.uBrushMode.value = 0;
      const nextF = 1 - frostPing;
      renderPass(frostStepMat, frostRT[nextF]);
      frostPing = nextF;
    }

    // Snap initial PBR state cleanly on reset
    updatePbrOutputs(10.0, 10.0);
  }

  function update({
    dtSec,
    timeSec,
    growthStepsPerSec = 5.6,
    windDir = new THREE.Vector3(-0.62, 0.25, -0.74),
    emberPos = new THREE.Vector3(0.05, -0.66, 0.14),
    brush = null,
    skipPbrSync = false,
    instantPbr = false
  }) {
    const clampedDt = Math.min(0.1, Math.max(0.0, dtSec));
    const physicalScale = SIM_H / 512.0;
    growthAccumulator += clampedDt * growthStepsPerSec * physicalScale;
    const growthSubsteps = Math.min(4, Math.floor(growthAccumulator));
    growthAccumulator -= growthSubsteps;

    const hasActiveBrush = Boolean(brush && brush.mode > 0);
    // Smooth emergence rate scales gently with pace (0 when paused so Paused freezes cleanly!)
    const growSmoothRate = growthStepsPerSec <= 0.001 ? 0.0 : Math.max(6.8, growthStepsPerSec * 1.25);

    if (growthSubsteps === 0 && !hasActiveBrush) {
      if (!skipPbrSync) {
        updatePbrOutputs(instantPbr ? 10.0 : clampedDt, growSmoothRate);
      }
      return;
    }

    // 1. Update thermal & breath condensation field
    thermalStepMat.uniforms.uPrevThermal.value = thermalRT[thermalPing].texture;
    thermalStepMat.uniforms.uFrost.value = frostRT[frostPing].texture;
    thermalStepMat.uniforms.uWindDir.value.copy(windDir);
    thermalStepMat.uniforms.uEmberPos.value.copy(emberPos);

    if (hasActiveBrush) {
      thermalStepMat.uniforms.uBrushMode.value = brush.mode;
      thermalStepMat.uniforms.uBrushA.value.copy(brush.a);
      thermalStepMat.uniforms.uBrushB.value.copy(brush.b);
      thermalStepMat.uniforms.uBrushRadius.value = brush.radius;
      thermalStepMat.uniforms.uBrushStrength.value = brush.strength;
      thermalStepMat.uniforms.uBrushGrain.value = brush.grain ?? 0.35;
    } else {
      thermalStepMat.uniforms.uBrushMode.value = 0;
    }

    const nextT = 1 - thermalPing;
    renderPass(thermalStepMat, thermalRT[nextT]);
    thermalPing = nextT;

    // 2. Step frost
    const totalPasses = Math.max(1, growthSubsteps);
    frostStepMat.uniforms.uThermal.value = thermalRT[thermalPing].texture;
    frostStepMat.uniforms.uWindDir.value.copy(windDir);

    for (let s = 0; s < totalPasses; s++) {
      frostStepMat.uniforms.uFrost.value = frostRT[frostPing].texture;
      frostStepMat.uniforms.uTime.value = timeSec + s * 0.037;
      frostStepMat.uniforms.uAllowGrowth.value = s < growthSubsteps ? 1 : 0;

      if (hasActiveBrush && brush.mode === 2 && s === 0) {
        frostStepMat.uniforms.uBrushMode.value = 2;
        frostStepMat.uniforms.uBrushA.value.copy(brush.a);
        frostStepMat.uniforms.uBrushB.value.copy(brush.b);
        frostStepMat.uniforms.uBrushRadius.value = brush.radius;
        frostStepMat.uniforms.uBrushGrain.value = brush.grain ?? 0.35;
      } else {
        frostStepMat.uniforms.uBrushMode.value = 0;
      }

      const nextF = 1 - frostPing;
      renderPass(frostStepMat, frostRT[nextF]);
      frostPing = nextF;
    }

    if (!skipPbrSync) {
      updatePbrOutputs(instantPbr ? 10.0 : clampedDt, hasActiveBrush ? 24.0 : growSmoothRate);
    } else {
      renderer.setRenderTarget(null);
    }
  }

  return {
    bakeSurfaceMaps,
    reset,
    update,
    pbrTexture: pbrOutTarget.texture,
    normalTexture: normalTarget.texture
  };
}

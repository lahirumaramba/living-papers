import * as THREE from 'three';
import { OrbitControls } from './lib/OrbitControls.js';
import { createTerrariumScene } from './terrarium.js';
import { createThreeFrostSimulator } from './frost-sim.js';

const canvas = document.getElementById('stage');

// Detect software WebGL (headless SwiftShader/llvmpipe) vs hardware GPU
const probeGl = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' });
if (!probeGl) {
  document.getElementById('hint').textContent = 'WebGL 2 is required to view Winter Glass.';
  throw new Error('WebGL 2 unavailable');
}
const dbg = probeGl.getExtension('WEBGL_debug_renderer_info');
const gpuStr = dbg ? String(probeGl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
const isSoftwareGL = /swiftshader|llvmpipe|software/i.test(gpuStr);

const urlParams = new URLSearchParams(window.location.search);
const isStillCapture = urlParams.get('still') === '1';

const renderer = new THREE.WebGLRenderer({
  canvas,
  context: probeGl,
  antialias: !isSoftwareGL || isStillCapture,
  preserveDrawingBuffer: isStillCapture,
  powerPreference: 'high-performance'
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, (isSoftwareGL && !isStillCapture) ? 0.6 : 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = !isSoftwareGL || isStillCapture;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
if (isSoftwareGL && !isStillCapture) {
  renderer.transmissionResolutionScale = 0.4;
}

const scene = new THREE.Scene();
scene.background = new THREE.Color('#121d30');
scene.fog = new THREE.FogExp2('#101a2b', 0.032);

const camera = new THREE.PerspectiveCamera(35, window.innerWidth / window.innerHeight, 0.12, 65);
const initOrbitDeg = parseFloat(urlParams.get('orbit') || '0');
if (!Number.isNaN(initOrbitDeg) && initOrbitDeg !== 0) {
  const rad = (initOrbitDeg * Math.PI) / 180;
  const r = Math.hypot(0.66, 4.62);
  const baseAng = Math.atan2(0.66, 4.62);
  camera.position.set(Math.sin(baseAng + rad) * r, 0.24, Math.cos(baseAng + rad) * r);
} else {
  camera.position.set(0.66, 0.24, 4.62);
}

const controls = new OrbitControls(camera, canvas);
controls.target.set(0, -0.06, 0);
controls.enableDamping = true;
controls.dampingFactor = 0.065;
controls.enablePan = false;
controls.minDistance = 1.75;
controls.maxDistance = 6.2;
controls.minPolarAngle = 0.25;
controls.maxPolarAngle = Math.PI * 0.505;
controls.autoRotate = !isStillCapture;
controls.autoRotateSpeed = 0.58; // serene ~103s full 360-deg gallery orbit (frame-rate independent via dtSec)
controls.update();

// --- Supplemental Crisp Moon Rim Light, Camera-Tracking Twilight Fill & Soft Sky Hemisphere ---
const moonLight = new THREE.DirectionalLight('#c4dcff', 1.65);
moonLight.position.set(-2.6, 3.4, -2.2);
moonLight.castShadow = true;
moonLight.shadow.mapSize.set(1024, 1024);
moonLight.shadow.camera.near = 0.5;
moonLight.shadow.camera.far = 12;
const sc = 2.2;
moonLight.shadow.camera.left = -sc;
moonLight.shadow.camera.right = sc;
moonLight.shadow.camera.top = sc;
moonLight.shadow.camera.bottom = -sc;
moonLight.shadow.bias = -0.0015;
scene.add(moonLight);

// Soft cool-blue winter twilight fill that gently tracks the viewing hemisphere during 360-deg auto-orbit
const frontTwilightFill = new THREE.DirectionalLight('#a8c9f8', 1.18);
frontTwilightFill.position.set(1.8, 1.6, 3.5);
scene.add(frontTwilightFill);

const hemiFill = new THREE.HemisphereLight('#a2c6f5', '#4a3626', 1.08);
scene.add(hemiFill);

// --- 3D Refractive Shallow-DoF Sky-Dome Sphere ---
const skyDomeGeom = new THREE.SphereGeometry(24, 64, 32);
const skyDomeMat = new THREE.MeshBasicMaterial({
  color: new THREE.Color('#ffffff'),
  side: THREE.BackSide,
  fog: false,
  depthWrite: false
});
const skyDomeMesh = new THREE.Mesh(skyDomeGeom, skyDomeMat);
skyDomeMesh.rotation.y = 2.76;
skyDomeMesh.renderOrder = -10;
skyDomeMesh.visible = false;
scene.add(skyDomeMesh);

// --- Photographic HDR-Expanded Winter Twilight Environment (PMREM IBL + Shallow-DoF 3D Sky-Dome) ---
function loadPhotographicWinterEnvironment(url) {
  const loader = new THREE.TextureLoader();
  loader.load(url, (jpgTex) => {
    const img = jpgTex.image;
    const bw = 2048, bh = 1024;
    const dofCanvas = document.createElement('canvas');
    dofCanvas.width = bw;
    dofCanvas.height = bh;
    const dctx = dofCanvas.getContext('2d');
    dctx.filter = 'blur(1.4px)';
    dctx.drawImage(img, -bw, 0, bw, bh);
    dctx.drawImage(img, 0, 0, bw, bh);
    dctx.drawImage(img, bw, 0, bw, bh);
    dctx.filter = 'none';

    const mistGrad = dctx.createLinearGradient(0, bh * 0.24, 0, bh * 0.72);
    mistGrad.addColorStop(0.0, 'rgba(130, 165, 215, 0.04)');
    mistGrad.addColorStop(0.48, 'rgba(155, 188, 232, 0.20)');
    mistGrad.addColorStop(0.75, 'rgba(165, 195, 235, 0.14)');
    mistGrad.addColorStop(1.0, 'rgba(130, 160, 205, 0.02)');
    dctx.fillStyle = mistGrad;
    dctx.fillRect(0, 0, bw, bh);

    const dofTex = new THREE.CanvasTexture(dofCanvas);
    dofTex.colorSpace = THREE.SRGBColorSpace;
    dofTex.wrapS = THREE.RepeatWrapping;
    dofTex.wrapT = THREE.ClampToEdgeWrapping;
    dofTex.repeat.set(-1, 1);
    dofTex.offset.set(1, 0);
    dofTex.minFilter = THREE.LinearMipmapLinearFilter;
    dofTex.magFilter = THREE.LinearFilter;
    dofTex.needsUpdate = true;

    skyDomeMat.map = dofTex;
    skyDomeMat.color.setScalar(1.14);
    skyDomeMat.needsUpdate = true;
    skyDomeMesh.visible = true;

    const rawTex = jpgTex.clone();
    rawTex.colorSpace = THREE.NoColorSpace;
    rawTex.wrapS = THREE.RepeatWrapping;
    rawTex.wrapT = THREE.ClampToEdgeWrapping;
    rawTex.needsUpdate = true;

    const w = 1024, h = 512;
    const hdrTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false
    });
    hdrTarget.texture.mapping = THREE.EquirectangularReflectionMapping;

    const expandScene = new THREE.Scene();
    const expandCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const expandMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: `
        precision highp float;
        in vec3 position;
        in vec2 uv;
        out vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `
        precision highp float;
        in vec2 vUv;
        uniform sampler2D uMap;
        out vec4 fragColor;
        vec3 toLinear(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }
        void main() {
          vec3 c0 = toLinear(texture(uMap, vUv).rgb);
          float seamWeight = smoothstep(0.96, 1.0, vUv.x);
          vec3 cWrap = toLinear(texture(uMap, vec2(vUv.x - 1.0 + 0.04, vUv.y)).rgb);
          vec3 lin = mix(c0, cWrap, seamWeight * 0.5);

          float lum = dot(lin, vec3(0.2126, 0.7152, 0.0722));
          float lampHighlight = smoothstep(0.32, 0.92, lum);
          vec3 hdr = lin * (1.45 + 8.0 * lampHighlight * lampHighlight);
          fragColor = vec4(hdr, 1.0);
        }`,
      uniforms: { uMap: { value: rawTex } }
    });

    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), expandMat);
    expandScene.add(quad);
    renderer.setRenderTarget(hdrTarget);
    renderer.render(expandScene, expandCam);
    renderer.setRenderTarget(null);

    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envRT = pmrem.fromEquirectangular(hdrTarget.texture);

    scene.environment = envRT.texture;
    scene.environmentIntensity = 1.65;
    scene.environmentRotation.y = 2.76;

    pmrem.dispose();
    hdrTarget.dispose();
    rawTex.dispose();
    jpgTex.dispose();
    expandMat.dispose();
    quad.geometry.dispose();

    if (isStillCapture) {
      const frostSec = parseFloat(urlParams.get('frost') || '0');
      const doBreath = urlParams.get('breath') === '1';
      const initInspect = parseInt(urlParams.get('inspect') || '0', 10);
      if (initInspect > 0 && initInspect < inspectModes.length) {
        glassInspectUniforms.uInspectMode.value = initInspect;
      }
      setTimeout(async () => {
        await window.advanceWinterGlass({
          frostSeconds: frostSec,
          breathLine: doBreath ? [window.innerWidth * 0.46, window.innerHeight * 0.69, window.innerWidth * 0.55, window.innerHeight * 0.43] : null
        });
        window.__hdriReady = true;
      }, 30);
    }
  });
}

loadPhotographicWinterEnvironment('./assets/winter-twilight.jpg');

// --- Build Detailed 3D Botanical Bell-Jar Terrarium ---
const terrarium = createTerrariumScene(scene);

// --- Initialize GPU Polycrystalline Frost Solver (1024x512 on hardware GPU, 672x336 on software GL) ---
const frostSim = createThreeFrostSimulator(renderer, {
  simWidth: isSoftwareGL ? 672 : 1024,
  simHeight: isSoftwareGL ? 336 : 512
});
const windDir = new THREE.Vector3(-0.62, 0.24, -0.75);
frostSim.bakeSurfaceMaps(terrarium.simData);
frostSim.reset({
  windDir,
  emberPos: terrarium.emberPos,
  prewarmSteps: 10
});

// --- Shared GLSL 3D Noise & Acicular Crystal Fiber Helpers ---
const CRYSTAL_MICRO_GLSL = `
  float wgHash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec3 wgHash33(vec3 p3) {
    p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yxz + 33.33);
    return fract((p3.xxy + p3.yxx) * p3.zyx);
  }

  float wgVnoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = wgHash13(i);
    float n100 = wgHash13(i + vec3(1.0, 0.0, 0.0));
    float n010 = wgHash13(i + vec3(0.0, 1.0, 0.0));
    float n110 = wgHash13(i + vec3(1.0, 1.0, 0.0));
    float n001 = wgHash13(i + vec3(0.0, 0.0, 1.0));
    float n101 = wgHash13(i + vec3(1.0, 0.0, 1.0));
    float n011 = wgHash13(i + vec3(0.0, 1.0, 1.0));
    float n111 = wgHash13(i + vec3(1.0, 1.0, 1.0));
    float nx00 = mix(n000, n100, u.x);
    float nx10 = mix(n010, n110, u.x);
    float nx01 = mix(n001, n101, u.x);
    float nx11 = mix(n011, n111, u.x);
    return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
  }

  // Matches FROST_STEP_FRAG crystalSwirl3D(pos) 1:1 so Retina micro-needles align with curved macro ferns!
  float wgCrystalSwirl3D(vec3 p) {
    float f1 = wgVnoise3(p * 2.55 + vec3(3.1, 7.4, 1.9));
    float f2 = wgVnoise3(p * 5.60 + vec3(11.3, 2.7, 8.5));
    float macro = (0.64 * f1 + 0.36 * f2 - 0.5) * 2.75;
    float micro = (wgVnoise3(p * 14.5 + vec3(5.7, 13.1, 4.2)) - 0.5) * 0.72;
    return macro + micro;
  }

  // 3D Line-Integral-Convolved (LIC) hexagonal acicular ice fibers on the curved glass tangent plane:
  // Synthesizes sub-millimeter 0-deg primary needles + +/-60-deg herringbone barbs at Retina resolution!
  vec2 wgHexNeedleField(vec3 worldPos, vec3 geomN, float theta0) {
    vec3 upRef = abs(geomN.y) < 0.992 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 tanU = normalize(cross(upRef, geomN));
    vec3 tanV = cross(geomN, tanU);

    float ang0 = (theta0 + wgCrystalSwirl3D(worldPos)) * 1.04719755;
    float ang1 = ang0 + 1.04719755;
    float ang2 = ang0 - 1.04719755;

    vec3 d0 = cos(ang0) * tanU + sin(ang0) * tanV;
    vec3 d1 = cos(ang1) * tanU + sin(ang1) * tanV;
    vec3 d2 = cos(ang2) * tanU + sin(ang2) * tanV;

    // Primary needle LIC streak (long, crisp acicular ice fibers)
    vec3 pA = worldPos * 168.0 + theta0 * 19.7;
    float lic0 = (
      wgVnoise3(pA - d0 * 2.15) * 0.22 +
      wgVnoise3(pA - d0 * 0.95) * 0.28 +
      wgVnoise3(pA + d0 * 0.35) * 0.28 +
      wgVnoise3(pA + d0 * 1.85) * 0.22
    );

    // +/-60-deg feathery herringbone side-barbs
    vec3 pB = worldPos * 225.0 + theta0 * 31.3;
    float barb1 = 0.52 * wgVnoise3(pB) + 0.48 * wgVnoise3(pB + d1 * 1.65);
    float barb2 = 0.52 * wgVnoise3(pB + vec3(7.1, 3.4, 5.9)) + 0.48 * wgVnoise3(pB + vec3(7.1, 3.4, 5.9) + d2 * 1.65);
    float barbs = max(barb1, barb2);

    float fiber = clamp((lic0 * 0.56 + barbs * 0.44 - 0.36) * 3.25, 0.0, 1.0);
    // Transverse prism bevel gradient across the primary needle
    vec3 perp0 = -sin(ang0) * tanU + cos(ang0) * tanV;
    float crossDiff = wgVnoise3(pA + perp0 * 0.55) - wgVnoise3(pA - perp0 * 0.55);
    return vec2(fiber, crossDiff);
  }
`;

const glassInspectUniforms = {
  uInspectMode: { value: 0 },
  uNormalTex: { value: frostSim.normalTexture },
  uKeyFillDir: { value: new THREE.Vector3(0.42, 0.45, 0.78).normalize() }
};

// --- Subtle Far-Wall (BackSide) Frost Parallax Shell ---
// Rendered inside transmissionRenderTarget so the front glass refracts out-of-focus far-wall frost
// moving in opposite 3D parallax behind the tree & winterberries during Auto-Orbit!
const backFrostMat = new THREE.ShaderMaterial({
  uniforms: {
    uPbrMap: { value: frostSim.pbrTexture },
    uInspectMode: glassInspectUniforms.uInspectMode
  },
  vertexShader: `
    varying vec2 vUv;
    varying vec3 vWorldPos;
    varying vec3 vWorldNormal;
    void main() {
      vUv = uv;
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      vWorldNormal = normalize(mat3(modelMatrix) * normal);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: `
    uniform sampler2D uPbrMap;
    uniform int uInspectMode;
    varying vec2 vUv;
    varying vec3 vWorldPos;
    varying vec3 vWorldNormal;
    ${CRYSTAL_MICRO_GLSL}
    void main() {
      if (uInspectMode > 0) discard;
      vec4 f = texture2D(uPbrMap, vUv);
      float rawIce = f.r;
      if (rawIce < 0.03) discard;

      vec3 geomN = normalize(vWorldNormal);
      vec2 nf = wgHexNeedleField(vWorldPos, geomN, f.b);
      float ridge = smoothstep(0.26, 0.74, nf.x);
      float eLow = 0.04 + (1.0 - ridge) * 0.30;
      float eroded = smoothstep(eLow, eLow + 0.28, rawIce);
      if (eroded < 0.01) discard;

      vec3 viewDir = normalize(cameraPosition - vWorldPos);
      float rim = pow(1.0 - clamp(abs(dot(geomN, viewDir)), 0.0, 1.0), 1.6);
      float emberDist = length(vWorldPos - vec3(0.05, -0.58, 0.14));
      float warmGlow = 1.0 / (0.55 + emberDist * emberDist * 2.0);

      vec3 iceCol = vec3(0.76, 0.87, 0.99) * (0.68 + 0.55 * rim)
                  + vec3(1.0, 0.68, 0.34) * (warmGlow * 0.38);
      // Strictly delicate dielectric scatter (max 0.20 alpha) so background pines & cabin stay luminous!
      float alpha = clamp(eroded * (0.06 + 0.14 * rim) * (0.55 + 0.45 * rawIce), 0.0, 0.20);
      gl_FragColor = vec4(iceCol, alpha);
    }
  `,
  side: THREE.BackSide,
  transparent: true,
  depthWrite: false
});

const clocheBackFrostMesh = new THREE.Mesh(terrarium.clocheGeometry, backFrostMat);
clocheBackFrostMesh.renderOrder = 1;
scene.add(clocheBackFrostMesh);

// --- Physically-Based Frosted Crown Glass Material (Lossless Dielectric Ice + Retina Micro-Needles) ---
const clocheGlassMat = new THREE.MeshPhysicalMaterial({
  color: new THREE.Color('#f6faff'),
  transmission: 1.0,
  ior: 1.515,
  thickness: 0.14,
  dispersion: isSoftwareGL ? 0.0 : 0.05,
  roughness: 1.0,
  roughnessMap: frostSim.pbrTexture,     // .g: 0.002 clear glass -> 0.10..0.38 glassy prismatic crystal veins!
  normalMap: frostSim.normalTexture,
  normalScale: new THREE.Vector2(2.05, 2.05), // steep crystal prism facets bend background light!
  metalness: 0.0,
  attenuationColor: new THREE.Color('#eef7fc'),
  attenuationDistance: 5.2,
  clearcoat: 0.26,
  clearcoatRoughness: 0.05,
  envMapIntensity: 1.58,
  side: THREE.FrontSide
});

clocheGlassMat.onBeforeCompile = (shader) => {
  shader.uniforms.uInspectMode = glassInspectUniforms.uInspectMode;
  shader.uniforms.uNormalTex = glassInspectUniforms.uNormalTex;
  shader.uniforms.uKeyFillDir = glassInspectUniforms.uKeyFillDir;

  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <common>',
    `#include <common>
     uniform int uInspectMode;
     uniform sampler2D uNormalTex;
     uniform vec3 uKeyFillDir;
     vec3 wgHsv2rgb(vec3 c) {
       vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
       vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
       return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
     }
     ${CRYSTAL_MICRO_GLSL}`
  );

  // Retina-resolution acicular 60-deg ice needles + lossless dielectric scattering + diamond-dust glints!
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <transmission_fragment>',
    `#include <transmission_fragment>
     {
       vec4 wgFrost = texture2D( roughnessMap, vRoughnessMapUv );
       float wgRawIce = wgFrost.r;
       if (wgRawIce > 0.015) {
         vec3 wgView = normalize( cameraPosition - vWorldPosition );
         vec3 wgPerturbedN = inverseTransformDirection( normal, viewMatrix );
         vec3 wgGeomN = normalize( inverseTransformDirection( geometryNormal, viewMatrix ) );

         // 1. Evaluate Retina-sharp 60-deg acicular ice fibers & serrated plume boundary
         vec2 wgNF = wgHexNeedleField( vWorldPosition, wgGeomN, wgFrost.b );
         float wgFiber = wgNF.x;
         float wgCrossSlope = wgNF.y;

         float wgSpine = smoothstep(0.42, 0.92, wgRawIce);
         float wgRidge = smoothstep(0.18, 0.78, wgFiber);
         // Gossamer translucent rime veil inside fronds + crisp serrated 60-deg needle tips at the frontier!
         float wgEdgeStart = 0.02 + (1.0 - wgRidge) * 0.20;
         float wgFeatheredTip = smoothstep(wgEdgeStart, wgEdgeStart + 0.28, wgRawIce);
         float wgGossamerRime = smoothstep(0.04, 0.48, wgRawIce) * 0.46;
         float wgVeinStructure = wgFeatheredTip * mix(0.42 + 0.58 * wgRidge, 0.78 + 0.22 * wgRidge, wgSpine);
         float wgNeedleMask = clamp(max(wgGossamerRime, wgVeinStructure), 0.0, 1.0);

         if (wgNeedleMask > 0.002) {
           float wgGrazing = pow( 1.0 - saturate( dot( wgGeomN, wgView ) ), 1.75 );

           // Combine macro normal-map bevel with Retina micro-needle prism tilt
           vec3 wgUpRef = abs(wgGeomN.y) < 0.992 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
           vec3 wgTanU = normalize(cross(wgUpRef, wgGeomN));
           vec3 wgPrismN = normalize(wgPerturbedN + wgTanU * (wgCrossSlope * 0.72));
           float wgFacetTilt = clamp( length( wgPrismN - wgGeomN ), 0.0, 1.35 );

           // Broad crystalline sheen across needle prism bevels
           vec3 wgMoonDir = normalize( vec3(-0.55, 0.72, -0.42) );
           vec3 wgCabinDir = normalize( vec3(0.76, 0.18, -0.45) );
           vec3 wgMoonH = normalize( wgMoonDir + wgView );
           vec3 wgFillH = normalize( uKeyFillDir + wgView );
           vec3 wgCabinH = normalize( wgCabinDir + wgView );

           float wgMoonSheen = pow( saturate( dot( wgPrismN, wgMoonH ) ), 28.0 );
           float wgFillSheen = pow( saturate( dot( wgPrismN, wgFillH ) ), 20.0 );
           float wgCabinSheen = pow( saturate( dot( wgPrismN, wgCabinH ) ), 24.0 );

           // 2. Discrete quantized micro-facet "diamond-dust" sparkles (twinkle alive during Auto-Orbit!)
           vec3 wgSparkCell = floor( vWorldPosition * 250.0 + wgFrost.b * 41.0 );
           vec3 wgRnd = wgHash33( wgSparkCell ) - 0.5;
           vec3 wgMicroN = normalize( wgPrismN + wgRnd * 0.78 );
           float wgDiamondSpark = pow( saturate( dot( wgMicroN, wgMoonH ) ), 135.0 ) * 2.2
                                + pow( saturate( dot( wgMicroN, wgFillH ) ), 120.0 ) * 1.7;
           float wgWarmSpark = pow( saturate( dot( wgMicroN, wgCabinH ) ), 115.0 ) * 1.6;

           float wgSkyUp = 0.45 + 0.55 * wgPrismN.y;
           float wgEmberDist = length( vWorldPosition - vec3(0.05, -0.58, 0.14) );
           float wgWarmSubsurface = 1.0 / ( 0.38 + wgEmberDist * wgEmberDist * 1.60 );

           // 3. Lossless dielectric ice optics:
           // Pure water ice does NOT absorb light into muddy grey! It transmits & bends background light
           // while adding crisp Fresnel rim luminescence, subsurface amber glow, and pinpoint diamond glints.
           vec3 wgRefractedIce = totalDiffuse * mix( vec3(1.0), vec3(0.91, 0.96, 1.03), wgNeedleMask * 0.65 );

           vec3 wgIceScatter = vec3(0.76, 0.87, 0.99) * (0.18 + 0.26 * wgSkyUp + 0.54 * wgGrazing + 0.32 * wgFacetTilt + 0.24 * wgSpine)
                             + vec3(1.00, 0.68, 0.34) * (wgWarmSubsurface * 0.36 + wgCabinSheen * 0.42 + wgWarmSpark)
                             + vec3(0.97, 0.99, 1.04) * (wgMoonSheen * 0.82 + wgFillSheen * 0.65 + wgDiamondSpark);

           // Head-on frost stays glassy & translucent; curved dome edges & thick spines catch luminous ice light
           float wgScatterWeight = clamp( wgNeedleMask * (0.24 + 0.36 * wgSpine + 0.34 * wgGrazing), 0.0, 0.74 );
           totalDiffuse = wgRefractedIce * (1.0 - 0.20 * wgScatterWeight) + wgIceScatter * wgScatterWeight;
         }
       }
     }`
  );

  // Optional X-Ray Inspect views rendered directly on the 3D bell-jar dome
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <opaque_fragment>',
    `#include <opaque_fragment>
     if (uInspectMode > 0) {
       vec4 fData = texture2D( roughnessMap, vRoughnessMapUv );
       float ice = fData.r;
       float grain = fData.b;
       float tempN = fData.a;
       float edge = smoothstep(0.04, 0.24, ice) * (1.0 - smoothstep(0.42, 0.88, ice));
       if (uInspectMode == 1) {
         vec3 gCol = wgHsv2rgb(vec3(fract(grain * 1.618 + 0.08), 0.74, 0.92));
         vec3 base = gl_FragColor.rgb * 0.25 + vec3(0.03, 0.05, 0.09);
         gl_FragColor.rgb = mix(base, gCol * (0.48 + 0.65 * ice), smoothstep(0.06, 0.28, ice)) + vec3(0.95, 0.9, 0.75) * edge * 0.5;
       } else if (uInspectMode == 2) {
         float t = clamp(tempN * 1.65, 0.0, 1.35);
         vec3 cCold = vec3(0.04, 0.14, 0.40);
         vec3 cMid  = vec3(0.10, 0.48, 0.65);
         vec3 cWarm = vec3(0.95, 0.52, 0.14);
         vec3 cHot  = vec3(1.35, 0.28, 0.18);
         vec3 tCol = t < 0.45 ? mix(cCold, cMid, t / 0.45)
                   : (t < 0.85 ? mix(cMid, cWarm, (t - 0.45) / 0.40)
                               : mix(cWarm, cHot, clamp((t - 0.85) / 0.45, 0.0, 1.0)));
         gl_FragColor.rgb = tCol + vec3(0.35, 0.5, 0.7) * smoothstep(0.06, 0.36, ice) * 0.25;
       } else if (uInspectMode == 3) {
         vec3 nVis = texture2D( uNormalTex, vRoughnessMapUv ).rgb;
         gl_FragColor.rgb = mix(nVis * 0.38, nVis, smoothstep(0.04, 0.24, ice + (fData.g - 0.015) * 2.5));
       }
     }`
  );
};

const clocheFrontMesh = new THREE.Mesh(terrarium.clocheGeometry, clocheGlassMat);
clocheFrontMesh.renderOrder = 2;
scene.add(clocheFrontMesh);

// --- Gentle 3D Falling Winter Snowflakes Outside the Cloche ---
const snowCount = isSoftwareGL ? 160 : 320;
const snowPositions = new Float32Array(snowCount * 3);
const snowSpeeds = new Float32Array(snowCount);
for (let i = 0; i < snowCount; i++) {
  let x = 0, y = 0, z = 0;
  do {
    x = (Math.random() - 0.5) * 6.0;
    y = -1.0 + Math.random() * 3.8;
    z = (Math.random() - 0.5) * 5.0;
  } while (Math.hypot(x, z) < 1.05 && y < 1.25);
  snowPositions[i * 3] = x;
  snowPositions[i * 3 + 1] = y;
  snowPositions[i * 3 + 2] = z;
  snowSpeeds[i] = 0.22 + Math.random() * 0.35;
}
const snowGeom = new THREE.BufferGeometry();
snowGeom.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));

const flakeCanvas = document.createElement('canvas');
flakeCanvas.width = 32; flakeCanvas.height = 32;
const fctx = flakeCanvas.getContext('2d');
const grad = fctx.createRadialGradient(16, 16, 0, 16, 16, 16);
grad.addColorStop(0, 'rgba(240, 246, 255, 0.85)');
grad.addColorStop(0.45, 'rgba(215, 230, 250, 0.35)');
grad.addColorStop(1, 'rgba(200, 220, 250, 0)');
fctx.fillStyle = grad;
fctx.fillRect(0, 0, 32, 32);

const snowPoints = new THREE.Points(
  snowGeom,
  new THREE.PointsMaterial({
    size: 0.042,
    map: new THREE.CanvasTexture(flakeCanvas),
    transparent: true,
    depthWrite: false,
    opacity: 0.65,
    blending: THREE.AdditiveBlending
  })
);
scene.add(snowPoints);

// --- Direct 3D Bell-Jar Raycast Interaction (Warm Breath, Crystal Scratching & Auto-Orbit) ---
const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();

// HalfFloat 60/120Hz exponential crystal unfurling makes slow Natural (~52s) butter-smooth
// with zero discrete cellular-automaton stepping, and calms Timelapse (~25s) so it never rushes!
const paces = [
  { label: 'Pace: Natural', stepsPerSec: 5.4 },
  { label: 'Pace: Timelapse', stepsPerSec: 11.2 },
  { label: 'Pace: Paused', stepsPerSec: 0.0 }
];

const inspectModes = [
  { id: 0, label: 'Inspect', name: '', formula: '' },
  { id: 1, label: 'Inspect: Grains', name: 'POLYCRYSTALLINE GRAINS', formula: 'eₖ(θ₀) = (cos(θ₀ + kπ/3), sin(θ₀ + kπ/3))' },
  { id: 2, label: 'Inspect: Thermal', name: 'THERMAL & BREATH MELT', formula: 'T > Tₘ → Δc = −γ(T − Tₘ), Δw > 0' },
  { id: 3, label: 'Inspect: Facets', name: '3D ICE & DROPLET NORMALS', formula: 'n = normalize(−∂H/∂u, −∂H/∂v, 1)' }
];

const uiState = {
  tool: 'breath',
  autoOrbit: !isStillCapture,
  manualOrbiting: false,
  resumeAutoOrbitAt: 0,
  paceIndex: 0,
  inspectIndex: 0,
  drawingOnGlass: false,
  prevHit: null,
  currHit: null,
  strokeGrain: 0.35,
  pendingBrush: null
};

controls.addEventListener('start', () => {
  uiState.manualOrbiting = true;
});
controls.addEventListener('end', () => {
  uiState.manualOrbiting = false;
  uiState.resumeAutoOrbitAt = performance.now() * 0.001 + 1.4;
});

function hitBellJar(clientX, clientY) {
  pointerNdc.x = (clientX / window.innerWidth) * 2 - 1;
  pointerNdc.y = -(clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointerNdc, camera);
  const hits = raycaster.intersectObject(clocheFrontMesh, false);
  return hits.length > 0 ? hits[0].point.clone() : null;
}

// Use capture phase so touching the glass intercepts before OrbitControls rotates
canvas.addEventListener('pointerdown', (e) => {
  const forceOrbit = uiState.tool === 'orbit' || e.button !== 0 || e.altKey || e.metaKey;
  if (forceOrbit) {
    controls.enabled = true;
    uiState.drawingOnGlass = false;
    return;
  }

  const hitPt = hitBellJar(e.clientX, e.clientY);
  if (hitPt) {
    controls.enabled = false;
    uiState.drawingOnGlass = true;
    uiState.prevHit = hitPt;
    uiState.currHit = hitPt;
    uiState.strokeGrain = Math.random();
    const mode = e.shiftKey || uiState.tool === 'scratch' ? 2 : 1;
    uiState.pendingBrush = {
      mode,
      a: hitPt.clone(),
      b: hitPt.clone(),
      radius: mode === 1 ? 0.22 : 0.028,
      strength: mode === 1 ? 1.35 : 1.0,
      grain: uiState.strokeGrain
    };
  } else {
    controls.enabled = true;
    uiState.drawingOnGlass = false;
  }
}, { capture: true });

window.addEventListener('pointermove', (e) => {
  if (!uiState.drawingOnGlass) return;
  const hitPt = hitBellJar(e.clientX, e.clientY);
  if (!hitPt) return;

  const prev = uiState.prevHit || hitPt;
  const mode = e.shiftKey || uiState.tool === 'scratch' ? 2 : 1;
  uiState.pendingBrush = {
    mode,
    a: prev.clone(),
    b: hitPt.clone(),
    radius: mode === 1 ? 0.22 : 0.026,
    strength: mode === 1 ? 1.35 : 1.0,
    grain: uiState.strokeGrain
  };
  uiState.prevHit = hitPt;
  uiState.currHit = hitPt;
});

window.addEventListener('pointerup', () => {
  if (uiState.drawingOnGlass) {
    uiState.resumeAutoOrbitAt = performance.now() * 0.001 + 1.4;
  }
  uiState.drawingOnGlass = false;
  uiState.prevHit = null;
  uiState.currHit = null;
  controls.enabled = true;
});

// --- HUD Wiring ---
const toolButtons = [...document.querySelectorAll('[data-tool]')];
const hintEl = document.getElementById('hint');

toolButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    uiState.tool = btn.dataset.tool;
    toolButtons.forEach((b) => b.classList.toggle('active', b === btn));
    if (uiState.tool === 'breath') {
      hintEl.textContent = 'Drag bell jar to breathe warmth & clear frost · Drag outside to orbit · Scroll to zoom';
    } else if (uiState.tool === 'scratch') {
      hintEl.textContent = 'Drag bell jar to scratch & seed new frost veins · Drag outside to orbit';
    } else {
      hintEl.textContent = 'Drag anywhere to orbit around the winter terrarium · Scroll to zoom';
    }
  });
});

const btnAutoOrbit = document.getElementById('btn-autoorbit');
if (btnAutoOrbit) {
  btnAutoOrbit.classList.toggle('active', uiState.autoOrbit);
  btnAutoOrbit.addEventListener('click', () => {
    uiState.autoOrbit = !uiState.autoOrbit;
    if (uiState.autoOrbit) uiState.resumeAutoOrbitAt = 0;
    btnAutoOrbit.classList.toggle('active', uiState.autoOrbit);
  });
}

const btnPace = document.getElementById('btn-pace');
btnPace.addEventListener('click', () => {
  uiState.paceIndex = (uiState.paceIndex + 1) % paces.length;
  btnPace.textContent = paces[uiState.paceIndex].label;
});

const btnInspect = document.getElementById('btn-inspect');
const readoutEl = document.getElementById('pass-readout');
const passNameEl = document.getElementById('pass-name');
const passFormulaEl = document.getElementById('pass-formula');

btnInspect.addEventListener('click', () => {
  uiState.inspectIndex = (uiState.inspectIndex + 1) % inspectModes.length;
  const m = inspectModes[uiState.inspectIndex];
  glassInspectUniforms.uInspectMode.value = m.id;
  btnInspect.textContent = m.label;
  btnInspect.classList.toggle('active', m.id > 0);
  if (m.id === 0) {
    readoutEl.hidden = true;
  } else {
    readoutEl.hidden = false;
    passNameEl.textContent = m.name;
    passFormulaEl.textContent = m.formula;
  }
});

document.getElementById('btn-reset').addEventListener('click', () => {
  frostSim.reset({
    windDir,
    emberPos: terrarium.emberPos,
    prewarmSteps: 10
  });
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const fillOffsetVec = new THREE.Vector3();
function syncViewFillLight() {
  // Keep gentle blue-hour window fill offset 25 deg from camera so 360-deg orbit always illuminates berries & facets
  const camAz = Math.atan2(camera.position.x, camera.position.z);
  fillOffsetVec.set(Math.sin(camAz + 0.42) * 3.8, 1.65, Math.cos(camAz + 0.42) * 3.8);
  frontTwilightFill.position.copy(fillOffsetVec);
  glassInspectUniforms.uKeyFillDir.value.copy(fillOffsetVec).normalize();
}
syncViewFillLight();

// --- Main Loop (Strict Wall-Clock Delta Time) ---
let prevTimeSec = performance.now() * 0.001;

function animate(nowMs) {
  const timeSec = nowMs * 0.001;
  const dtSec = Math.min(0.1, Math.max(0.001, timeSec - prevTimeSec));
  prevTimeSec = timeSec;

  controls.autoRotate = Boolean(
    !isStillCapture &&
    uiState.autoOrbit &&
    !uiState.drawingOnGlass &&
    !uiState.manualOrbiting &&
    timeSec >= uiState.resumeAutoOrbitAt
  );
  controls.update(dtSec);
  syncViewFillLight();

  // Gentle warm tungsten filament breathing pulse
  const pulse = 0.94 + 0.06 * Math.sin(timeSec * 3.4) + 0.03 * Math.cos(timeSec * 7.9);
  terrarium.emberLight.intensity = 3.4 * pulse;
  terrarium.filamentMat.emissiveIntensity = 5.5 * pulse;

  // Drift outdoor snow particles gently
  const sArr = snowGeom.attributes.position.array;
  for (let i = 0; i < snowCount; i++) {
    const idx = i * 3;
    sArr[idx + 1] -= snowSpeeds[i] * dtSec;
    sArr[idx] += Math.sin(timeSec * 0.9 + i) * 0.08 * dtSec;
    if (sArr[idx + 1] < -1.1) {
      sArr[idx + 1] = 2.6;
    }
  }
  snowGeom.attributes.position.needsUpdate = true;

  // Sustain warm breath while holding pointer on a spot on the bell jar
  let brush = uiState.pendingBrush;
  if (!brush && uiState.drawingOnGlass && uiState.currHit) {
    const mode = uiState.tool === 'scratch' ? 2 : 1;
    brush = {
      mode,
      a: uiState.currHit,
      b: uiState.currHit,
      radius: mode === 1 ? 0.22 : 0.025,
      strength: mode === 1 ? 1.15 : 0.85,
      grain: uiState.strokeGrain
    };
  }
  uiState.pendingBrush = null;

  frostSim.update({
    dtSec,
    timeSec,
    growthStepsPerSec: paces[uiState.paceIndex].stepsPerSec,
    windDir,
    emberPos: terrarium.emberPos,
    brush
  });

  renderer.render(scene, camera);
  if (isStillCapture) {
    return;
  }
  if (isSoftwareGL) {
    probeGl.finish();
    setTimeout(() => requestAnimationFrame(animate), 320);
  } else {
    requestAnimationFrame(animate);
  }
}

// Deterministic async frame stepper for visual inspection & high-res still capture
window.advanceWinterGlass = async ({ frostSeconds = 0, breathLine = null } = {}) => {
  controls.autoRotate = false;
  controls.update();
  syncViewFillLight();
  if (frostSeconds > 0) {
    const chunks = Math.max(1, Math.ceil(frostSeconds / 0.08));
    const dt = frostSeconds / chunks;
    for (let i = 0; i < chunks; i++) {
      const isLast = (i === chunks - 1) && !breathLine;
      frostSim.update({
        dtSec: dt,
        timeSec: i * dt,
        growthStepsPerSec: paces[uiState.paceIndex].stepsPerSec,
        windDir,
        emberPos: terrarium.emberPos,
        brush: null,
        skipPbrSync: !isLast,
        instantPbr: true
      });
      if (isSoftwareGL && i % 16 === 15) {
        probeGl.finish();
        await new Promise((r) => setTimeout(r, 12));
      }
    }
  }
  if (breathLine) {
    const [x1, y1, x2, y2] = breathLine;
    const steps = 10;
    let prev = null;
    for (let k = 0; k <= steps; k++) {
      const f = k / steps;
      const hit = hitBellJar(x1 + (x2 - x1) * f, y1 + (y2 - y1) * f);
      if (hit) {
        frostSim.update({
          dtSec: 0.016,
          timeSec: 10 + k * 0.05,
          growthStepsPerSec: 0,
          windDir,
          emberPos: terrarium.emberPos,
          brush: { mode: 1, a: prev || hit, b: hit, radius: 0.22, strength: 1.45 },
          skipPbrSync: k < steps,
          instantPbr: true
        });
        prev = hit;
      }
    }
    frostSim.update({
      dtSec: 0,
      timeSec: 11,
      growthStepsPerSec: 0,
      windDir,
      emberPos: terrarium.emberPos,
      brush: null,
      skipPbrSync: false,
      instantPbr: true
    });
  }
  renderer.render(scene, camera);
  probeGl.finish();
  return true;
};

requestAnimationFrame(animate);

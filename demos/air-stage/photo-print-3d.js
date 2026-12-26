import * as THREE from 'three';

function makeRoundedRectShape(w, h, r) {
  const shape = new THREE.Shape();
  const hw = w * 0.5;
  const hh = h * 0.5;
  const cr = Math.min(r, hw * 0.25, hh * 0.25);
  shape.moveTo(-hw + cr, -hh);
  shape.lineTo(hw - cr, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + cr);
  shape.lineTo(hw, hh - cr);
  shape.quadraticCurveTo(hw, hh, hw - cr, hh);
  shape.lineTo(-hw + cr, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - cr);
  shape.lineTo(-hw, -hh + cr);
  shape.quadraticCurveTo(-hw, -hh, -hw + cr, -hh);
  return shape;
}

let cachedShadowTexture = null;
function getSoftShadowTexture() {
  if (cachedShadowTexture) return cachedShadowTexture;
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  // Soft feathered rounded-rectangle drop shadow
  ctx.clearRect(0, 0, w, h);
  ctx.filter = 'blur(22px)';
  ctx.fillStyle = 'rgba(10, 7, 4, 0.85)';
  ctx.beginPath();
  ctx.roundRect(38, 38, w - 76, h - 76, 22);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  cachedShadowTexture = tex;
  return tex;
}

/**
 * Renders the warm archival paper stock face (off-white matte frame + quiet serif caption
 * on the lower margin) so the print looks and feels like real darkroom / exhibition paper.
 */
function createPaperMountTexture(caption, aspect) {
  const h = 640;
  const w = Math.round(h * aspect);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  // Warm archival cotton-rag tone (#faf6ef) with subtle natural paper warmth gradient
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#fcf9f3');
  grad.addColorStop(1, '#f4ede1');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Delicate inner debossed rule around the photo window
  const sidePad = Math.round(h * 0.055);
  const topPad = Math.round(h * 0.055);
  const bottomPad = Math.round(h * 0.135);
  ctx.strokeStyle = 'rgba(120, 106, 90, 0.16)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(sidePad - 1, topPad - 1, w - sidePad * 2 + 2, h - topPad - bottomPad + 2);

  if (caption) {
    ctx.fillStyle = '#5e554b';
    ctx.font = 'italic 400 23px "Instrument Serif", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(caption, w * 0.5, h - bottomPad * 0.48);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createWarmPlaceholderTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 48;
  const ctx = canvas.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 64, 48);
  g.addColorStop(0, '#3b332c');
  g.addColorStop(1, '#26201b');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 48);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds a tactile 3D physical photographic print:
 *   - Chamfered matte archival paper board (#faf6ef) with subtle thickness
 *   - Satin-gloss clearcoated photograph emulsion inset that catches warm lamp reflections as you tilt it
 *   - Height-reactive soft contact shadow underneath
 */
export function createPhotoPrint3D({
  id,
  caption = '',
  imageUrl = null,
  imageElement = null,
  aspect = 4 / 3,
  baseHeight = 1.36
}) {
  const clampedAspect = Math.max(0.74, Math.min(1.82, aspect));
  const paperH = baseHeight;
  const paperW = baseHeight * clampedAspect;
  const thickness = 0.018;

  // Margins matching createPaperMountTexture (wider bottom margin like a real archival print)
  const sideMargin = paperH * 0.055;
  const topMargin = paperH * 0.055;
  const bottomMargin = paperH * 0.135;
  const photoW = paperW - sideMargin * 2;
  const photoH = paperH - topMargin - bottomMargin;
  const photoOffsetY = (bottomMargin - topMargin) * 0.5;

  const group = new THREE.Group();
  group.name = `print-${id}`;

  // 1. Soft height-reactive drop shadow plane behind the print
  const shadowMat = new THREE.MeshBasicMaterial({
    map: getSoftShadowTexture(),
    transparent: true,
    opacity: 0.44,
    depthWrite: false
  });
  const shadowMesh = new THREE.Mesh(new THREE.PlaneGeometry(paperW * 1.24, paperH * 1.24), shadowMat);
  shadowMesh.position.set(0.03, -0.04, -0.035);
  group.add(shadowMesh);

  // 2. Physical matte cotton-rag paper board
  const cardShape = makeRoundedRectShape(paperW, paperH, 0.024);
  const cardGeo = new THREE.ExtrudeGeometry(cardShape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 2,
    curveSegments: 10
  });
  cardGeo.translate(0, 0, -thickness * 0.5);

  const paperFaceTex = createPaperMountTexture(caption, clampedAspect);
  // Normalize extruded front-face UVs from [-paperW/2..paperW/2] -> [0..1]
  const uvAttr = cardGeo.attributes.uv;
  const posAttr = cardGeo.attributes.position;
  for (let i = 0; i < uvAttr.count; i++) {
    const u = (posAttr.getX(i) + paperW * 0.5) / paperW;
    const v = (posAttr.getY(i) + paperH * 0.5) / paperH;
    uvAttr.setXY(i, u, v);
  }
  uvAttr.needsUpdate = true;

  const paperMat = new THREE.MeshStandardMaterial({
    map: paperFaceTex,
    color: new THREE.Color('#ffffff'),
    roughness: 0.76,
    metalness: 0.0,
    emissive: new THREE.Color('#f5bd6e'),
    emissiveIntensity: 0.0
  });
  const cardMesh = new THREE.Mesh(cardGeo, paperMat);
  group.add(cardMesh);

  // 3. Satin-gloss photograph emulsion inset (catches warm studio light sheen when tilted in 3D!)
  const photoMat = new THREE.MeshPhysicalMaterial({
    map: createWarmPlaceholderTexture(),
    roughness: 0.24,
    metalness: 0.01,
    clearcoat: 0.65,
    clearcoatRoughness: 0.2
  });
  const photoMesh = new THREE.Mesh(new THREE.PlaneGeometry(photoW, photoH), photoMat);
  photoMesh.position.set(0, photoOffsetY, thickness * 0.5 + 0.0055);
  group.add(photoMesh);

  function applyImageTexture(tex) {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    photoMat.map = tex;
    photoMat.needsUpdate = true;
  }

  if (imageElement) {
    const tex = new THREE.Texture(imageElement);
    tex.needsUpdate = true;
    applyImageTexture(tex);
  } else if (imageUrl) {
    const loader = new THREE.TextureLoader();
    loader.load(imageUrl, (tex) => {
      applyImageTexture(tex);
    });
  }

  // 4. Generous invisible raycast collider so pinching near edges feels natural & forgiving
  const hitMesh = new THREE.Mesh(
    new THREE.BoxGeometry(paperW + 0.14, paperH + 0.14, 0.12),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  group.add(hitMesh);

  /**
   * Adjusts drop-shadow spread, offset, and subtle warm hover rim based on elevation & touch state.
   */
  function updatePhysicalFeel({ liftHeight = 0, hoverAmount = 0, isHeld = false }) {
    const h = Math.max(0, liftHeight);
    shadowMesh.position.set(0.025 + h * 0.085, -0.035 - h * 0.11, -0.032 - h * 0.14);
    const spread = 1 + h * 0.16;
    shadowMesh.scale.set(spread, spread, 1);
    shadowMat.opacity = Math.max(0.18, 0.46 - h * 0.18);

    // Subtle warm sunlight glow on the paper border when hovered or held
    paperMat.emissiveIntensity = isHeld ? 0.09 : hoverAmount * 0.05;
  }

  return {
    id,
    caption,
    kind: 'print',
    width: paperW,
    height: paperH,
    group,
    hitMesh,
    paperMat,
    photoMat,
    updatePhysicalFeel
  };
}

import * as THREE from 'three';
import { HAND_CONNECTIONS, TAFFI_LOOP_INDICES } from './pinch-tracker.js';

const UP = new THREE.Vector3(0, 1, 0);
const COLOR_OPEN_A = new THREE.Color('#f5efe6');
const COLOR_OPEN_B = new THREE.Color('#e9e2f8');
const COLOR_PINCH = new THREE.Color('#f5bd6e');

/**
 * Projects normalized screen cursor (nx, ny in [0..1]) onto a 3D plane z = targetZ
 * along the perspective camera ray so fingertip light aligns naturally with the prints beneath.
 */
export function projectCursorToWorldPlane(nx, ny, targetZ, camera, outVec = new THREE.Vector3()) {
  const ndcX = nx * 2 - 1;
  const ndcY = 1 - ny * 2;
  const distFromCam = camera.position.z - targetZ;
  const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * distFromCam;
  const halfW = halfH * camera.aspect;
  outVec.set(ndcX * halfW, ndcY * halfH, targetZ);
  return outVec;
}

function createSoftHaloTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const g = ctx.createRadialGradient(size * 0.5, size * 0.5, 2, size * 0.5, size * 0.5, size * 0.5);
  g.addColorStop(0.0, 'rgba(255, 252, 245, 1.0)');
  g.addColorStop(0.22, 'rgba(255, 238, 208, 0.78)');
  g.addColorStop(0.55, 'rgba(245, 190, 112, 0.22)');
  g.addColorStop(1.0, 'rgba(245, 190, 112, 0.0)');

  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

class SingleHandPresence3D {
  constructor(slotId, haloTex) {
    this.slotId = slotId;
    this.openColor = slotId === 0 ? COLOR_OPEN_A : COLOR_OPEN_B;
    this.group = new THREE.Group();
    this.group.visible = false;

    // --- Default Organic Presence: Soft Thumb & Forefinger Light Pearls ---
    this.thumbSpriteMat = new THREE.SpriteMaterial({
      map: haloTex,
      color: this.openColor,
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false
    });
    this.thumbSprite = new THREE.Sprite(this.thumbSpriteMat);
    this.thumbSprite.scale.setScalar(0.22);
    this.thumbSprite.renderOrder = 20;
    this.group.add(this.thumbSprite);

    this.indexSpriteMat = new THREE.SpriteMaterial({
      map: haloTex,
      color: this.openColor,
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false
    });
    this.indexSprite = new THREE.Sprite(this.indexSpriteMat);
    this.indexSprite.scale.setScalar(0.22);
    this.indexSprite.renderOrder = 20;
    this.group.add(this.indexSprite);

    // Merged warm golden pearl + delicate ring when pinched
    this.pearlMat = new THREE.SpriteMaterial({
      map: haloTex,
      color: COLOR_PINCH,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false
    });
    this.pearlSprite = new THREE.Sprite(this.pearlMat);
    this.pearlSprite.scale.setScalar(0.36);
    this.pearlSprite.renderOrder = 21;
    this.group.add(this.pearlSprite);

    this.ringMat = new THREE.MeshBasicMaterial({
      color: this.openColor,
      transparent: true,
      opacity: 0.35,
      depthTest: false
    });
    this.focusRing = new THREE.Mesh(new THREE.RingGeometry(0.068, 0.078, 40), this.ringMat);
    this.focusRing.renderOrder = 21;
    this.group.add(this.focusRing);

    // Gentle water-like ripple on pinch contact
    this.rippleMat = new THREE.MeshBasicMaterial({
      color: COLOR_PINCH,
      transparent: true,
      opacity: 0,
      depthTest: false
    });
    this.rippleRing = new THREE.Mesh(new THREE.RingGeometry(0.07, 0.082, 44), this.rippleMat);
    this.rippleRing.renderOrder = 19;
    this.rippleAge = 10;
    this.group.add(this.rippleRing);

    // Warm studio point light cast onto the satin photo paper below your fingers
    this.light = new THREE.PointLight(COLOR_PINCH, 0, 3.6, 1.5);
    this.group.add(this.light);

    // --- Inspect-Only Technical Geometry (Hidden unless Inspect is toggled on) ---
    this.inspectGroup = new THREE.Group();
    this.inspectGroup.visible = false;
    this.group.add(this.inspectGroup);

    const jointGeo = new THREE.SphereGeometry(0.016, 10, 8);
    const boneGeo = new THREE.CylinderGeometry(0.007, 0.009, 1, 8, 1);
    this.boneMat = new THREE.MeshBasicMaterial({
      color: '#d8cfc2',
      transparent: true,
      opacity: 0.34
    });
    this.jointMat = new THREE.MeshBasicMaterial({
      color: '#f5bd6e',
      transparent: true,
      opacity: 0.6
    });

    this.joints = Array.from({ length: 21 }, () => {
      const m = new THREE.Mesh(jointGeo, this.jointMat);
      this.inspectGroup.add(m);
      return m;
    });
    this.bones = HAND_CONNECTIONS.map(() => {
      const m = new THREE.Mesh(boneGeo, this.boneMat);
      this.inspectGroup.add(m);
      return m;
    });

    this.taffiGeo = new THREE.BufferGeometry();
    this.taffiGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6 * 3 * 3), 3));
    this.taffiMat = new THREE.MeshBasicMaterial({
      color: COLOR_PINCH,
      transparent: true,
      opacity: 0.25,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.taffiMesh = new THREE.Mesh(this.taffiGeo, this.taffiMat);
    this.inspectGroup.add(this.taffiMesh);

    this.rayGeo = new THREE.BufferGeometry();
    this.rayGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.rayMat = new THREE.LineBasicMaterial({
      color: COLOR_PINCH,
      transparent: true,
      opacity: 0.5
    });
    this.rayLine = new THREE.Line(this.rayGeo, this.rayMat);
    this.inspectGroup.add(this.rayLine);

    this.focalWorld = new THREE.Vector3();
    this.jointPositions = Array.from({ length: 21 }, () => new THREE.Vector3());
    this._tmpDir = new THREE.Vector3();
    this._tmpColor = new THREE.Color();
  }

  update(hand, camera, dtSec, { inspect = false, hitPoint = null, reducedMotion = false } = {}) {
    if (!hand.active) {
      this.group.visible = false;
      this.light.intensity = 0;
      return;
    }

    this.group.visible = true;

    const handPlaneZ = 1.15 + hand.cursor.z * 0.45;
    projectCursorToWorldPlane(hand.cursor.x, hand.cursor.y, handPlaneZ, camera, this.focalWorld);

    const invPalm = 1.0 / Math.max(0.06, hand.palmScale);
    const handScale = 0.56;

    for (let i = 0; i < 21; i++) {
      const lm = hand.landmarks[i];
      const dx = (lm.x - hand.cameraFocal.x) * invPalm * handScale;
      const dy = -(lm.y - hand.cameraFocal.y) * invPalm * handScale;
      const dz = -(lm.z || 0) * invPalm * 0.28;
      this.jointPositions[i].set(
        this.focalWorld.x + dx,
        this.focalWorld.y + dy,
        this.focalWorld.z + dz
      );
    }

    // Smoothly pull the two fingertip motes into the exact pinch focal pearl as pinch closes
    const thumbPos = this.jointPositions[4];
    const indexPos = this.jointPositions[8];
    const merge = hand.isPinched ? 0.92 : Math.pow(hand.pinchStrength, 1.8) * 0.55;

    this.thumbSprite.position.lerpVectors(thumbPos, this.focalWorld, merge);
    this.indexSprite.position.lerpVectors(indexPos, this.focalWorld, merge);

    this._tmpColor.copy(this.openColor).lerp(COLOR_PINCH, hand.isPinched ? 1 : hand.pinchStrength * 0.75);
    this.thumbSpriteMat.color.copy(this._tmpColor);
    this.indexSpriteMat.color.copy(this._tmpColor);

    const moteAlpha = hand.isPinched ? 0.35 : 0.68;
    this.thumbSpriteMat.opacity = moteAlpha;
    this.indexSpriteMat.opacity = moteAlpha;

    this.pearlSprite.position.copy(this.focalWorld);
    this.pearlMat.opacity = hand.isPinched ? 0.92 : hand.pinchStrength * 0.28;
    const pearlScale = hand.isPinched ? 0.34 : 0.22 + hand.pinchStrength * 0.1;
    this.pearlSprite.scale.setScalar(pearlScale);

    // Subtle breathing ring around focal point
    this.focusRing.position.copy(this.focalWorld);
    const ringScale = hand.isPinched ? 0.72 : 1.15 - hand.pinchStrength * 0.32;
    this.focusRing.scale.setScalar(ringScale);
    this.ringMat.color.copy(this._tmpColor);
    this.ringMat.opacity = hand.isPinched ? 0.72 : 0.2 + hand.pinchStrength * 0.28;

    // Gentle contact ripple
    if (hand.justPinched && !reducedMotion) {
      this.rippleAge = 0;
    }
    if (this.rippleAge < 0.45) {
      this.rippleAge += dtSec;
      const p = Math.min(1, this.rippleAge / 0.45);
      this.rippleRing.visible = true;
      this.rippleRing.position.copy(this.focalWorld);
      this.rippleRing.scale.setScalar(0.85 + p * 2.1);
      this.rippleMat.opacity = (1 - p) * 0.55;
    } else {
      this.rippleRing.visible = false;
    }

    // Warm candlelight-like illumination over hovered/held prints
    this.light.position.copy(this.focalWorld);
    this.light.color.copy(this._tmpColor);
    this.light.intensity = hand.isPinched ? 1.85 : 0.55 + hand.pinchStrength * 0.65;

    // Inspect-only CV overlays (strictly hidden during normal play)
    this.inspectGroup.visible = inspect;
    if (inspect) {
      for (let i = 0; i < 21; i++) {
        this.joints[i].position.copy(this.jointPositions[i]);
      }
      for (let b = 0; b < HAND_CONNECTIONS.length; b++) {
        const [iA, iB] = HAND_CONNECTIONS[b];
        const pA = this.jointPositions[iA];
        const pB = this.jointPositions[iB];
        const bone = this.bones[b];
        bone.position.lerpVectors(pA, pB, 0.5);
        this._tmpDir.subVectors(pB, pA);
        const len = Math.max(1e-4, this._tmpDir.length());
        this._tmpDir.divideScalar(len);
        bone.quaternion.setFromUnitVectors(UP, this._tmpDir);
        bone.scale.set(1, len, 1);
      }

      const attr = this.taffiGeo.attributes.position;
      const arr = attr.array;
      const p0 = this.jointPositions[TAFFI_LOOP_INDICES[0]];
      let ptr = 0;
      for (let t = 1; t < TAFFI_LOOP_INDICES.length - 1; t++) {
        const p1 = this.jointPositions[TAFFI_LOOP_INDICES[t]];
        const p2 = this.jointPositions[TAFFI_LOOP_INDICES[t + 1]];
        arr[ptr++] = p0.x; arr[ptr++] = p0.y; arr[ptr++] = p0.z;
        arr[ptr++] = p1.x; arr[ptr++] = p1.y; arr[ptr++] = p1.z;
        arr[ptr++] = p2.x; arr[ptr++] = p2.y; arr[ptr++] = p2.z;
      }
      attr.needsUpdate = true;

      if (hitPoint) {
        this.rayLine.visible = true;
        const rArr = this.rayGeo.attributes.position.array;
        rArr[0] = this.focalWorld.x; rArr[1] = this.focalWorld.y; rArr[2] = this.focalWorld.z;
        rArr[3] = hitPoint.x; rArr[4] = hitPoint.y; rArr[5] = hitPoint.z;
        this.rayGeo.attributes.position.needsUpdate = true;
      } else {
        this.rayLine.visible = false;
      }
    }
  }
}

export function createOpticalHands3D(scene) {
  const root = new THREE.Group();
  scene.add(root);

  const haloTex = createSoftHaloTexture();
  const handRigs = [new SingleHandPresence3D(0, haloTex), new SingleHandPresence3D(1, haloTex)];
  root.add(handRigs[0].group, handRigs[1].group);

  // Subtle gossamer golden light thread connecting both hands during 2-hand pinch-to-zoom (no CAD numbers!)
  const threadGeo = new THREE.BufferGeometry();
  threadGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
  const threadMat = new THREE.LineBasicMaterial({
    color: COLOR_PINCH,
    transparent: true,
    opacity: 0.36,
    depthTest: false
  });
  const threadLine = new THREE.Line(threadGeo, threadMat);
  threadLine.renderOrder = 19;
  threadLine.visible = false;
  root.add(threadLine);

  function update(frame, camera, dtSec, { inspect = false, handHitPoints = [null, null], reducedMotion = false } = {}) {
    handRigs[0].update(frame.hands[0], camera, dtSec, {
      inspect,
      hitPoint: handHitPoints[0],
      reducedMotion
    });
    handRigs[1].update(frame.hands[1], camera, dtSec, {
      inspect,
      hitPoint: handHitPoints[1],
      reducedMotion
    });

    if (frame.bimanual.active && handRigs[0].group.visible && handRigs[1].group.visible) {
      threadLine.visible = true;
      const pA = handRigs[0].focalWorld;
      const pB = handRigs[1].focalWorld;
      const arr = threadGeo.attributes.position.array;
      arr[0] = pA.x; arr[1] = pA.y; arr[2] = pA.z;
      arr[3] = pB.x; arr[4] = pB.y; arr[5] = pB.z;
      threadGeo.attributes.position.needsUpdate = true;
    } else {
      threadLine.visible = false;
    }
  }

  return {
    root,
    handRigs,
    update
  };
}

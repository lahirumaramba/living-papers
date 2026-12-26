import * as THREE from 'three';
import { projectCursorToWorldPlane } from '../hand-rig-3d.js';
import { createPhotoPrint3D } from '../photo-print-3d.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

const CURATED_PRINTS = [
  {
    id: 'coastal-cove',
    caption: 'Sandstone Cove at Noon',
    url: './photos/coastal-cove.jpg',
    homePos: [-1.52, -0.78],
    homeRotZ: -0.075,
    homeScale: 0.94
  },
  {
    id: 'ceramic-tea',
    caption: 'Morning Tea & Sunlight',
    url: './photos/ceramic-tea.jpg',
    homePos: [-1.86, 0.48],
    homeRotZ: 0.088,
    homeScale: 0.96
  },
  {
    id: 'kyoto-lanterns',
    caption: 'Kyoto Rain & Lanterns',
    url: './photos/kyoto-lanterns.jpg',
    homePos: [1.84, 0.46],
    homeRotZ: -0.082,
    homeScale: 0.96
  },
  {
    id: 'alpine-meadow',
    caption: 'Dolomites Golden Meadow',
    url: './photos/alpine-meadow.jpg',
    homePos: [1.50, -0.76],
    homeRotZ: 0.068,
    homeScale: 0.95
  },
  {
    id: 'ella-train',
    caption: 'Nine-Arch Viaduct, Ella',
    url: './photos/ella-train.jpg',
    homePos: [-0.06, 0.08],
    homeRotZ: -0.038,
    homeScale: 1.08
  }
];

function createWarmLightboxSurface() {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  // Warm backlit frosted-glass & studio desk glow
  const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, 24, w * 0.5, h * 0.5, w * 0.52);
  grad.addColorStop(0.0, '#3a3128');
  grad.addColorStop(0.48, '#28221c');
  grad.addColorStop(0.85, '#1a1613');
  grad.addColorStop(1.0, '#14110e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: 0.92,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(15, 10), mat);
  mesh.position.set(0, 0, -0.36);
  mesh.renderOrder = -2;
  return { mesh, mat };
}

export function createLightTableScene() {
  const root = new THREE.Group();
  root.name = 'scene-light-table';

  const lightbox = createWarmLightboxSurface();
  root.add(lightbox.mesh);

  const tableGroup = new THREE.Group();
  root.add(tableGroup);

  const prints = [];
  let customCount = 0;

  const tableTransform = {
    x: 0,
    y: 0,
    scale: 1,
    rotZ: 0,
    rotY: 0
  };

  function promoteToTopOfStack(targetEntry) {
    const idx = prints.indexOf(targetEntry);
    if (idx >= 0 && idx !== prints.length - 1) {
      prints.splice(idx, 1);
      prints.push(targetEntry);
    }
    prints.forEach((p, stackIdx) => {
      p.stackZ = stackIdx * 0.034;
    });
  }

  function registerPrint(visual, homeXY, homeRotZ = 0, homeScale = 1) {
    const stackIdx = prints.length;
    const stackZ = stackIdx * 0.034;
    const entry = {
      ...visual,
      homeX: homeXY[0],
      homeY: homeXY[1],
      homeRotZ,
      homeScale,
      stackZ,
      pos: new THREE.Vector3(homeXY[0], homeXY[1], stackZ),
      targetTidy: false,
      vel: new THREE.Vector2(0, 0),
      rotX: 0,
      rotY: 0,
      rotZ: homeRotZ,
      vRotZ: 0,
      scale: homeScale,
      hoverAmount: 0,
      liftOffset: 0,
      heldByHand: null,
      isBimanual: false,
      isFocused: false,
      grabOffset: new THREE.Vector3(),
      grabAnchorHandZ: 0,
      grabStartMs: 0,
      grabStartPos: new THREE.Vector2()
    };
    visual.hitMesh.userData.printEntry = entry;
    visual.group.position.copy(entry.pos);
    visual.group.rotation.set(0, 0, homeRotZ);
    visual.group.scale.setScalar(homeScale);
    tableGroup.add(visual.group);
    prints.push(entry);
    return entry;
  }

  for (const spec of CURATED_PRINTS) {
    const visual = createPhotoPrint3D({
      id: spec.id,
      caption: spec.caption,
      imageUrl: spec.url,
      aspect: 4 / 3
    });
    registerPrint(visual, spec.homePos, spec.homeRotZ, spec.homeScale);
  }

  let bimanualTarget = null; // printEntry | 'table' | null
  const raycaster = new THREE.Raycaster();
  const _ndc = new THREE.Vector2();
  const _worldPt = new THREE.Vector3();

  function raycastPrints(nx, ny, camera) {
    _ndc.set(nx * 2 - 1, 1 - ny * 2);
    raycaster.setFromCamera(_ndc, camera);
    const hitMeshes = prints.map((p) => p.hitMesh);
    const hits = raycaster.intersectObjects(hitMeshes, false);
    if (!hits.length) return null;
    return {
      item: hits[0].object.userData.printEntry,
      point: hits[0].point.clone()
    };
  }

  function worldToTableLocal(worldVec, out = new THREE.Vector3()) {
    out.copy(worldVec);
    return tableGroup.worldToLocal(out);
  }

  function beginSingleHandGrab(print, hand, camera, nowMs) {
    promoteToTopOfStack(print);
    print.isBimanual = false;
    print.targetTidy = false;
    print.heldByHand = hand.id;
    print.vel.set(0, 0);
    print.vRotZ = 0;
    print.grabAnchorHandZ = hand.cursor.z;
    print.grabStartMs = nowMs;
    print.grabStartPos.set(print.pos.x, print.pos.y);

    const worldPos = print.group.getWorldPosition(new THREE.Vector3());
    projectCursorToWorldPlane(hand.cursor.x, hand.cursor.y, worldPos.z, camera, _worldPt);
    const localPt = worldToTableLocal(_worldPt, new THREE.Vector3());
    print.grabOffset.set(print.pos.x - localPt.x, print.pos.y - localPt.y, 0);
  }

  function tidySpread() {
    bimanualTarget = null;
    tableTransform.x = 0;
    tableTransform.y = 0;
    tableTransform.scale = 1;
    tableTransform.rotZ = 0;
    tableTransform.rotY = 0;

    prints.forEach((p, idx) => {
      p.heldByHand = null;
      p.isBimanual = false;
      p.isFocused = false;
      p.targetTidy = true;
      p.stackZ = idx * 0.034;
      p.vel.set(0, 0);
      p.vRotZ = 0;
    });
  }

  function addCustomPhoto(img, filename) {
    customCount += 1;
    const aspect = (img.naturalWidth || img.width || 4) / Math.max(1, img.naturalHeight || img.height || 3);
    const cleanCaption = String(filename || '')
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim()
      .slice(0, 28);

    const visual = createPhotoPrint3D({
      id: `custom-${Date.now()}-${customCount}`,
      caption: cleanCaption || 'Personal Print',
      imageElement: img,
      aspect
    });

    const jitterX = ((customCount - 1) % 3 - 1) * 0.48;
    const jitterY = ((customCount % 2) - 0.5) * 0.28;
    const rot = ((customCount % 5) - 2) * 0.035;
    const entry = registerPrint(visual, [jitterX, jitterY], rot, 1.05);
    promoteToTopOfStack(entry);
    // Gently drop onto table from slightly lifted height
    entry.liftOffset = 0.42;
    return entry;
  }

  function setBackdropDimming(mirrorActive) {
    lightbox.mat.opacity = mirrorActive ? 0.34 : 0.94;
  }

  function update(frame, dtSec, { camera, nowMs, reducedMotion = false }) {
    const dt = clamp(dtSec, 1 / 240, 0.1);

    // 1. Raycast both hands for hover & Inspect ray points
    const handHits = [null, null];
    const handHitPoints = [null, null];

    for (let s = 0; s < 2; s++) {
      const h = frame.hands[s];
      if (!h.active) continue;
      const held = prints.find((p) => p.heldByHand === s);
      if (held) {
        const pt = held.group.getWorldPosition(new THREE.Vector3());
        handHits[s] = { item: held, point: pt };
        handHitPoints[s] = pt;
      } else {
        const hit = raycastPrints(h.cursor.x, h.cursor.y, camera);
        if (hit) {
          handHits[s] = hit;
          handHitPoints[s] = hit.point;
        }
      }
    }

    const held0 = prints.find((p) => p.heldByHand === 0);
    const held1 = prints.find((p) => p.heldByHand === 1);

    // 2. Two-Hand Pinch-to-Zoom & 3D Tilt
    if (frame.bimanual.active) {
      if (!bimanualTarget) {
        let targetPrint =
          held0 ||
          held1 ||
          handHits[0]?.item ||
          handHits[1]?.item ||
          raycastPrints(frame.bimanual.midpoint.x, frame.bimanual.midpoint.y, camera)?.item ||
          null;

        if (targetPrint) {
          promoteToTopOfStack(targetPrint);
          targetPrint.heldByHand = null;
          targetPrint.isBimanual = true;
          targetPrint.targetTidy = false;
          bimanualTarget = targetPrint;
        } else {
          bimanualTarget = 'table';
        }
      }

      if (bimanualTarget === 'table') {
        tableTransform.scale = clamp(tableTransform.scale * frame.bimanual.deltaScale, 0.62, 2.2);
        tableTransform.rotZ -= frame.bimanual.deltaRoll * 0.65;
        tableTransform.rotY = clamp(tableTransform.rotY + frame.bimanual.deltaDepthTilt * 0.9, -0.55, 0.55);
        tableTransform.x = clamp(tableTransform.x + frame.bimanual.deltaMidpoint.x * 3.2, -2.0, 2.0);
        tableTransform.y = clamp(tableTransform.y - frame.bimanual.deltaMidpoint.y * 2.2, -1.4, 1.4);
      } else if (bimanualTarget) {
        const p = bimanualTarget;
        p.scale = clamp(p.scale * frame.bimanual.deltaScale, 0.55, 3.05);
        p.rotZ -= frame.bimanual.deltaRoll;
        p.rotY = clamp(p.rotY + frame.bimanual.deltaDepthTilt * 1.65, -0.65, 0.65);
        p.rotX = clamp((frame.bimanual.midpoint.y - 0.5) * 0.35, -0.38, 0.38);

        const worldPos = p.group.getWorldPosition(new THREE.Vector3());
        projectCursorToWorldPlane(
          frame.bimanual.midpoint.x,
          frame.bimanual.midpoint.y,
          worldPos.z,
          camera,
          _worldPt
        );
        const localMid = worldToTableLocal(_worldPt, new THREE.Vector3());
        p.pos.x += (localMid.x - p.pos.x) * Math.min(1, dt * 15);
        p.pos.y += (localMid.y - p.pos.y) * Math.min(1, dt * 15);
        p.vel.set(0, 0);
      }
    } else if (bimanualTarget) {
      if (bimanualTarget !== 'table') {
        const p = bimanualTarget;
        p.isBimanual = false;
        const remaining = frame.hands.find((h) => h.active && h.isPinched);
        if (remaining) {
          beginSingleHandGrab(p, remaining, camera, nowMs);
        }
      }
      bimanualTarget = null;
    }

    // 3. One-Hand Pickup, Drag, Quick-Tap Focus & Tabletop Glide
    if (!bimanualTarget) {
      for (let s = 0; s < 2; s++) {
        const h = frame.hands[s];
        const held = prints.find((p) => p.heldByHand === s);

        if (held) {
          if (!h.active || !h.isPinched) {
            const duration = nowMs - held.grabStartMs;
            const travel = Math.hypot(held.pos.x - held.grabStartPos.x, held.pos.y - held.grabStartPos.y);
            if (duration < 230 && travel < 0.14) {
              // Quick tap toggles bring-to-center inspection vs returning to spot
              held.isFocused = !held.isFocused;
              if (!held.isFocused) held.targetTidy = true;
              held.vel.set(0, 0);
            }
            held.heldByHand = null;
          } else {
            held.isFocused = false;
            const worldPos = held.group.getWorldPosition(new THREE.Vector3());
            projectCursorToWorldPlane(h.cursor.x, h.cursor.y, worldPos.z, camera, _worldPt);
            const localTarget = worldToTableLocal(_worldPt, new THREE.Vector3());
            const nextX = localTarget.x + held.grabOffset.x;
            const nextY = localTarget.y + held.grabOffset.y;

            const prevX = held.pos.x;
            const prevY = held.pos.y;
            const follow = 1 - Math.exp(-22 * dt);
            held.pos.x += (nextX - held.pos.x) * follow;
            held.pos.y += (nextY - held.pos.y) * follow;

            const instVx = (held.pos.x - prevX) / dt;
            const instVy = (held.pos.y - prevY) / dt;
            held.vel.x = held.vel.x * 0.55 + instVx * 0.45;
            held.vel.y = held.vel.y * 0.55 + instVy * 0.45;

            held.rotZ -= h.deltaTwist * 0.42;
            held.vRotZ = (-h.deltaTwist / dt) * 0.18;

            // Gentle tilt into movement catches warm lamp reflections on the satin photo surface
            const bankY = clamp(held.vel.x * 0.075, -0.35, 0.35);
            const bankX = clamp(-held.vel.y * 0.065, -0.28, 0.28);
            held.rotY += (bankY - held.rotY) * Math.min(1, dt * 8);
            held.rotX += (bankX - held.rotX) * Math.min(1, dt * 8);
          }
        } else if (h.active && h.justPinched && handHits[s]?.item) {
          const candidate = handHits[s].item;
          if (candidate.heldByHand === null && !candidate.isBimanual) {
            beginSingleHandGrab(candidate, h, camera, nowMs);
          }
        }
      }
    }

    // 4. Smooth Table Transform & Per-Print Physical Settling
    const tFollow = Math.min(1, dt * 13);
    tableGroup.position.x += (tableTransform.x - tableGroup.position.x) * tFollow;
    tableGroup.position.y += (tableTransform.y - tableGroup.position.y) * tFollow;
    tableGroup.scale.setScalar(tableGroup.scale.x + (tableTransform.scale - tableGroup.scale.x) * tFollow);
    tableGroup.rotation.z += (tableTransform.rotZ - tableGroup.rotation.z) * tFollow;
    tableGroup.rotation.y += (tableTransform.rotY - tableGroup.rotation.y) * tFollow;

    for (const p of prints) {
      const isHovered = handHits[0]?.item === p || handHits[1]?.item === p;
      const isHeld = p.heldByHand !== null || p.isBimanual;

      if (!isHeld) {
        if (p.isFocused) {
          const spring = 1 - Math.exp(-10 * dt);
          p.pos.x += (0 - p.pos.x) * spring;
          p.pos.y += (0.06 - p.pos.y) * spring;
          p.rotZ += (0 - p.rotZ) * spring;
          p.scale += (1.36 - p.scale) * spring;
        } else if (p.targetTidy) {
          const spring = 1 - Math.exp(-9 * dt);
          p.pos.x += (p.homeX - p.pos.x) * spring;
          p.pos.y += (p.homeY - p.pos.y) * spring;
          p.rotZ += (p.homeRotZ - p.rotZ) * spring;
          p.scale += (p.homeScale - p.scale) * spring;
          if (
            Math.hypot(p.pos.x - p.homeX, p.pos.y - p.homeY) < 0.004 &&
            Math.abs(p.scale - p.homeScale) < 0.004
          ) {
            p.targetTidy = false;
          }
        } else {
          // Silky tabletop friction glide
          const damp = Math.exp(-5.2 * dt);
          p.pos.x += p.vel.x * dt;
          p.pos.y += p.vel.y * dt;
          p.rotZ += p.vRotZ * dt;
          p.vel.multiplyScalar(damp);
          p.vRotZ *= damp;

          const boundX = 3.0;
          const boundY = 1.68;
          if (Math.abs(p.pos.x) > boundX) {
            p.pos.x = Math.sign(p.pos.x) * boundX;
            p.vel.x *= -0.4;
          }
          if (Math.abs(p.pos.y) > boundY) {
            p.pos.y = Math.sign(p.pos.y) * boundY;
            p.vel.y *= -0.4;
          }
        }

        // Gently settle tilt back flat onto the table when released
        const flatEase = 1 - Math.exp(-7.5 * dt);
        p.rotX += (0 - p.rotX) * flatEase;
        p.rotY += (0 - p.rotY) * flatEase;
      }

      // Vertical lift off the table: held photos float up in the air, casting a wider soft shadow below!
      let desiredLift = 0;
      if (p.isBimanual) {
        desiredLift = 0.48;
      } else if (p.heldByHand !== null) {
        const hand = frame.hands[p.heldByHand];
        const depthDelta = hand ? (hand.cursor.z - p.grabAnchorHandZ) * 0.65 : 0;
        desiredLift = clamp(0.32 + depthDelta, 0.14, 0.72);
      } else if (p.isFocused) {
        desiredLift = 0.36;
      } else if (isHovered && !reducedMotion) {
        desiredLift = 0.065;
      }

      p.liftOffset += (desiredLift - p.liftOffset) * (1 - Math.exp(-14 * dt));
      p.pos.z = p.stackZ + p.liftOffset;

      const targetHover = isHeld ? 1.0 : isHovered ? 0.7 : 0.0;
      p.hoverAmount += (targetHover - p.hoverAmount) * Math.min(1, dt * 12);

      p.group.position.copy(p.pos);
      p.group.rotation.set(p.rotX, p.rotY, p.rotZ);
      p.group.scale.setScalar(p.scale);

      p.updatePhysicalFeel({
        liftHeight: p.liftOffset,
        hoverAmount: p.hoverAmount,
        isHeld
      });
    }

    return { handHitPoints };
  }

  return {
    id: 'light-table',
    title: 'Light Table',
    root,
    prints,
    tableTransform,
    update,
    reset: tidySpread,
    addCustomPhoto,
    setBackdropDimming
  };
}

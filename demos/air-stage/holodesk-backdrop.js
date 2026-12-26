import * as THREE from 'three';

/**
 * Warm Studio Glass Mirror Backdrop
 * Optional soft, warm darkroom-toned mirror reflection behind the light table.
 */
export function createHoloDeskBackdrop(scene, videoElement) {
  const videoTexture = new THREE.VideoTexture(videoElement);
  videoTexture.colorSpace = THREE.SRGBColorSpace;
  videoTexture.minFilter = THREE.LinearFilter;
  videoTexture.magFilter = THREE.LinearFilter;

  const uniforms = {
    uVideo: { value: videoTexture },
    uOpacity: { value: 0.0 },
    uPlaneAspect: { value: 16 / 9 },
    uVideoAspect: { value: 16 / 9 }
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uVideo;
      uniform float uOpacity;
      uniform float uPlaneAspect;
      uniform float uVideoAspect;
      varying vec2 vUv;

      void main() {
        vec2 uv = vec2(1.0 - vUv.x, vUv.y) - 0.5;
        if (uPlaneAspect > uVideoAspect) {
          uv.y *= uVideoAspect / uPlaneAspect;
        } else {
          uv.x *= uPlaneAspect / uVideoAspect;
        }
        uv += 0.5;

        vec3 raw = texture2D(uVideo, clamp(uv, 0.001, 0.999)).rgb;
        float luma = dot(raw, vec3(0.299, 0.587, 0.114));

        // Warm evening studio reflection: soft walnut shadows + gentle warm amber highlights
        vec3 warmShadow = vec3(0.085, 0.072, 0.062);
        vec3 warmTone = mix(vec3(luma), raw, 0.55) * vec3(1.04, 0.96, 0.86);
        vec3 color = mix(warmShadow, warmTone * 0.56, 0.82);

        vec2 centered = vUv - 0.5;
        float vig = smoothstep(0.78, 0.18, length(centered));
        gl_FragColor = vec4(color * (0.45 + 0.55 * vig), uOpacity * (0.45 + 0.55 * vig));
      }
    `
  });

  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  mesh.position.set(0, 0, -2.6);
  mesh.visible = false;
  mesh.renderOrder = -5;
  scene.add(mesh);

  let targetOpacity = 0;

  function setEnabled(enabled) {
    targetOpacity = enabled ? 0.72 : 0.0;
  }

  function update(camera, dtSec, isStreaming) {
    const desired = isStreaming ? targetOpacity : 0.0;
    uniforms.uOpacity.value += (desired - uniforms.uOpacity.value) * Math.min(1, dtSec * 8);
    mesh.visible = uniforms.uOpacity.value > 0.01;
    if (!mesh.visible) return;

    const dist = camera.position.z - mesh.position.z;
    const h = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * dist;
    const w = h * camera.aspect;
    mesh.scale.set(w * 1.04, h * 1.04, 1);

    uniforms.uPlaneAspect.value = camera.aspect;
    if (videoElement.videoWidth > 0 && videoElement.videoHeight > 0) {
      uniforms.uVideoAspect.value = videoElement.videoWidth / videoElement.videoHeight;
    }
  }

  return { mesh, setEnabled, update };
}

import type { FisheyeMode } from '../core/types';

/**
 * Fullscreen post-process Fisheye & Lens Distortion shader for EffectComposer.
 * Modes:
 *  0 = rectilinear (bypass)
 *  1 = barrel distortion
 *  2 = equidistant fisheye (r = f * theta)
 *  3 = stereographic fisheye (r = 2f * tan(theta / 2))
 */
export const FisheyeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uMode: { value: 0 }, // 0=rectilinear, 1=barrel, 2=equidistant, 3=stereographic
    uStrength: { value: 0.6 },
    uAspect: { value: 1.777 },
    uCircular: { value: 0 }, // 0=full-frame, 1=circular crop
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform int uMode;
    uniform float uStrength;
    uniform float uAspect;
    uniform int uCircular;
    varying vec2 vUv;

    const float PI = 3.14159265359;

    void main() {
      if (uMode == 0 || uStrength <= 0.001) {
        gl_FragColor = texture2D(tDiffuse, vUv);
        return;
      }

      // Centered aspect-corrected coordinates: y in [-1, 1], x in [-aspect, aspect]
      vec2 p = vec2((vUv.x * 2.0 - 1.0) * uAspect, vUv.y * 2.0 - 1.0);
      float r = length(p);

      // Circular fisheye crop mask
      if (uCircular == 1 && r > 1.0) {
        gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
      }

      vec2 srcP = p;
      float k = max(uStrength, 0.001);

      if (uMode == 1) {
        // Barrel radial distortion
        float factor = 1.0 + k * 0.75 * r * r;
        srcP = p * factor;
      } else if (uMode == 2) {
        // Equidistant fisheye: r = f * theta => theta = r * k
        float theta = r * k * 1.1;
        if (theta >= PI * 0.485) {
          gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
          return;
        }
        float rSrc = (r > 1e-5) ? (tan(theta) / (k * 1.1)) : 0.0;
        srcP = (r > 1e-5) ? (p * (rSrc / r)) : vec2(0.0);
      } else if (uMode == 3) {
        // Stereographic fisheye: r = 2f * tan(theta / 2) => theta = 2 * atan(r * k / 2)
        float theta = 2.0 * atan(r * k * 0.65);
        if (theta >= PI * 0.485) {
          gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
          return;
        }
        float rSrc = (r > 1e-5) ? (tan(theta) / (k * 1.3)) : 0.0;
        srcP = (r > 1e-5) ? (p * (rSrc / r)) : vec2(0.0);
      }

      vec2 srcUv = vec2((srcP.x / uAspect + 1.0) * 0.5, (srcP.y + 1.0) * 0.5);

      if (srcUv.x < 0.0 || srcUv.x > 1.0 || srcUv.y < 0.0 || srcUv.y > 1.0) {
        gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
      }

      // Subtle anti-aliased edge vignette in circular mode
      vec4 col = texture2D(tDiffuse, srcUv);
      if (uCircular == 1) {
        float edgeMask = 1.0 - smoothstep(0.985, 1.0, r);
        col.rgb *= edgeMask;
      }
      gl_FragColor = col;
    }
  `,
};

export function fisheyeModeToInt(mode: FisheyeMode): number {
  switch (mode) {
    case 'barrel':
      return 1;
    case 'equidistant':
      return 2;
    case 'stereographic':
      return 3;
    default:
      return 0;
  }
}

/**
 * Inverse distortion mapping for raycasting & pointer interaction:
 * Given a screen NDC coordinate (x, y in [-1, 1]), returns the corresponding
 * rectilinear NDC coordinate in the un-warped camera projection.
 */
export function unwarpFisheyeNDC(
  ndcX: number,
  ndcY: number,
  aspect: number,
  mode: FisheyeMode,
  strength: number
): { x: number; y: number; valid: boolean } {
  if (mode === 'rectilinear' || strength <= 0.001) {
    return { x: ndcX, y: ndcY, valid: true };
  }

  const px = ndcX * aspect;
  const py = ndcY;
  const r = Math.hypot(px, py);
  if (r < 1e-6) return { x: 0, y: 0, valid: true };

  const k = Math.max(strength, 0.001);
  let rSrc = r;

  if (mode === 'barrel') {
    rSrc = r * (1.0 + k * 0.75 * r * r);
  } else if (mode === 'equidistant') {
    const theta = r * k * 1.1;
    if (theta >= Math.PI * 0.485) return { x: ndcX, y: ndcY, valid: false };
    rSrc = Math.tan(theta) / (k * 1.1);
  } else if (mode === 'stereographic') {
    const theta = 2.0 * Math.atan(r * k * 0.65);
    if (theta >= Math.PI * 0.485) return { x: ndcX, y: ndcY, valid: false };
    rSrc = Math.tan(theta) / (k * 1.3);
  }

  const scale = rSrc / r;
  const srcX = (px * scale) / aspect;
  const srcY = py * scale;
  const valid = srcX >= -1 && srcX <= 1 && srcY >= -1 && srcY <= 1;
  return { x: srcX, y: srcY, valid };
}

/**
 * Forward mapping from rectilinear NDC to fisheye-warped screen NDC
 * (used for projecting OpenPose keypoints or 2D overlays when fisheye is active).
 */
export function warpNDCToFisheye(
  rectX: number,
  rectY: number,
  aspect: number,
  mode: FisheyeMode,
  strength: number
): { x: number; y: number; visible: boolean } {
  if (mode === 'rectilinear' || strength <= 0.001) {
    return { x: rectX, y: rectY, visible: true };
  }

  const px = rectX * aspect;
  const py = rectY;
  const rSrc = Math.hypot(px, py);
  if (rSrc < 1e-6) return { x: 0, y: 0, visible: true };

  const k = Math.max(strength, 0.001);
  let rOut = rSrc;

  if (mode === 'barrel') {
    // Solve r * (1 + c * r^2) = rSrc via 5 Newton iterations
    const c = k * 0.75;
    let r = rSrc;
    for (let i = 0; i < 5; i++) {
      const f = r * (1 + c * r * r) - rSrc;
      const df = 1 + 3 * c * r * r;
      r = Math.max(0, r - f / df);
    }
    rOut = r;
  } else if (mode === 'equidistant') {
    const theta = Math.atan(rSrc * k * 1.1);
    rOut = theta / (k * 1.1);
  } else if (mode === 'stereographic') {
    const theta = Math.atan(rSrc * k * 1.3);
    rOut = Math.tan(theta * 0.5) / (k * 0.65);
  }

  const scale = rOut / rSrc;
  return {
    x: (px * scale) / aspect,
    y: py * scale,
    visible: true,
  };
}

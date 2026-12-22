import * as THREE from 'three';

/**
 * Skinned-mesh-safe normal + linear view-space depth material for real geometric SSAO.
 * Outputs:
 *   rgb = encoded view-space normal (N * 0.5 + 0.5)
 *   a   = positive normalized linear view depth (1.0 .. near, 0.001 .. far)
 * Background is cleared to alpha = 0.0 so AO strictly NEVER darkens the background or floor edges.
 */
export function createNormalDepthMaterial(maxDepth = 18.0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMaxDepth: { value: maxDepth },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <skinning_pars_vertex>
      varying vec3 vViewNormal;
      varying float vViewZ;
      void main() {
        #include <skinbase_vertex>
        #include <beginnormal_vertex>
        #include <skinnormal_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        vec4 mvPos = modelViewMatrix * vec4(transformed, 1.0);
        vViewZ = -mvPos.z;
        vViewNormal = normalize(normalMatrix * objectNormal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uMaxDepth;
      varying vec3 vViewNormal;
      varying float vViewZ;
      void main() {
        vec3 n = normalize(vViewNormal);
        if (!gl_FrontFacing) n = -n;
        float d = clamp(vViewZ / max(uMaxDepth, 0.5), 0.004, 1.0);
        gl_FragColor = vec4(n * 0.5 + 0.5, d);
      }
    `,
    side: THREE.DoubleSide,
    depthTest: true,
    depthWrite: true,
    transparent: false,
  });
}

/**
 * Depth- & Normal-aware Screen-Space Ambient Occlusion (SSAO) + View Mode Color Grading pass.
 * Strictly masks out background pixels (alpha == 0 in tNormalDepth) and skips background neighbors
 * so there is ZERO background darkening and ZERO dark halo around silhouettes.
 */
export const StudioPostFXShader = {
  uniforms: {
    tDiffuse: { value: null },
    tNormalDepth: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uMaxDepth: { value: 18.0 },
    uAOEnabled: { value: 0 },
    uAOIntensity: { value: 0.52 },
    uAORadius: { value: 1.5 },
    uExposure: { value: 1.0 },
    uContrast: { value: 1.0 },
    uSaturation: { value: 1.0 },
    uBrightness: { value: 1.0 },
    uDepthMode: { value: 0 },
    uDepthGamma: { value: 1.0 },
    uDepthInvert: { value: 0 },
    uNormalMode: { value: 0 },
    uNormalContrast: { value: 1.0 },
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
    uniform sampler2D tNormalDepth;
    uniform vec2 uResolution;
    uniform float uMaxDepth;
    uniform int uAOEnabled;
    uniform float uAOIntensity;
    uniform float uAORadius;
    uniform float uExposure;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uBrightness;
    uniform int uDepthMode;
    uniform float uDepthGamma;
    uniform int uDepthInvert;
    uniform int uNormalMode;
    uniform float uNormalContrast;
    varying vec2 vUv;

    float luma(vec3 c) {
      return dot(c, vec3(0.299, 0.587, 0.114));
    }

    vec3 applySaturation(vec3 c, float sat) {
      float l = luma(c);
      return mix(vec3(l), c, sat);
    }

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 col = base.rgb;

      if (uDepthMode == 1) {
        float d = clamp(col.r, 0.0, 1.0);
        if (uDepthInvert == 1) d = 1.0 - d;
        d = pow(max(d, 0.0), max(uDepthGamma, 0.15));
        gl_FragColor = vec4(vec3(d), 1.0);
        return;
      }

      if (uNormalMode == 1) {
        col = clamp((col - 0.5) * uNormalContrast + 0.5, 0.0, 1.0);
        gl_FragColor = vec4(col, 1.0);
        return;
      }

      // Real geometric SSAO using foreground normal + linear depth buffer
      if (uAOEnabled == 1 && uAOIntensity > 0.001) {
        vec4 centerND = texture2D(tNormalDepth, vUv);

        // Strictly skip background / sky / floor-less pixels -> zero background darkening
        if (centerND.a > 0.002) {
          float centerZ = centerND.a * uMaxDepth;
          vec3 centerN = normalize(centerND.rgb * 2.0 - 1.0);

          // Scale pixel radius inversely with distance so AO stays consistent up close & far away
          float distScale = clamp(2.6 / max(centerZ, 0.7), 0.5, 1.9);
          vec2 texel = (uAORadius * 5.2 * distScale) / max(uResolution, vec2(1.0));

          // Per-pixel rotation angle reduces visible ringing patterns
          float angle = hash12(vUv * uResolution) * 6.2831853;
          float ca = cos(angle);
          float sa = sin(angle);
          mat2 rot = mat2(ca, -sa, sa, ca);

          // 12 Poisson-like directions across 2 radii
          vec2 kernel[12];
          kernel[0]  = vec2( 0.35,  0.00);
          kernel[1]  = vec2(-0.35,  0.00);
          kernel[2]  = vec2( 0.00,  0.35);
          kernel[3]  = vec2( 0.00, -0.35);
          kernel[4]  = vec2( 0.58,  0.58);
          kernel[5]  = vec2(-0.58,  0.58);
          kernel[6]  = vec2( 0.58, -0.58);
          kernel[7]  = vec2(-0.58, -0.58);
          kernel[8]  = vec2( 0.96,  0.22);
          kernel[9]  = vec2(-0.96, -0.22);
          kernel[10] = vec2(-0.22,  0.96);
          kernel[11] = vec2( 0.22, -0.96);

          float occ = 0.0;
          float weightSum = 0.0;
          float maxRange = clamp(0.18 + uAORadius * 0.14, 0.16, 0.65);
          float bias = 0.012 + centerZ * 0.003;

          for (int i = 0; i < 12; i++) {
            vec2 off = rot * kernel[i];
            vec2 sUv = vUv + off * texel;
            vec4 sND = texture2D(tNormalDepth, sUv);

            // Ignore background samples completely -> prevents dark silhouette halos
            if (sND.a <= 0.002) continue;

            float sZ = sND.a * uMaxDepth;
            vec3 sN = normalize(sND.rgb * 2.0 - 1.0);

            // Positive dz means neighbor is CLOSER to the camera than current surface pixel
            float dz = centerZ - sZ;
            float rangeCheck = smoothstep(maxRange, maxRange * 0.15, abs(dz));

            // Geometric occlusion: closer neighbor OR strong inward normal fold
            float depthOcc = smoothstep(bias, bias + 0.09, dz) * rangeCheck;
            float normalBend = max(0.0, 1.0 - max(0.0, dot(centerN, sN)));
            // Subtle crease contribution only when depth difference is small (same form fold)
            float creaseOcc = normalBend * smoothstep(0.18, 0.01, abs(dz)) * 0.34;

            float w = 1.0 - length(off) * 0.25;
            occ += clamp(depthOcc * 0.85 + creaseOcc, 0.0, 1.0) * w;
            weightSum += w;
          }

          if (weightSum > 0.001) {
            float aoRaw = clamp(occ / weightSum, 0.0, 1.0);
            // Smooth curve preserves clean bright surfaces while enriching deep crevices
            float aoDarken = pow(aoRaw, 1.15) * clamp(uAOIntensity * 1.15, 0.0, 1.0);
            float aoFactor = 1.0 - clamp(aoDarken, 0.0, 0.72);
            // Slightly cooler neutral shadow tint matches studio bounce lighting
            vec3 shadowTint = mix(vec3(aoFactor), vec3(aoFactor * 0.96, aoFactor * 0.97, aoFactor * 1.01), 0.35);
            col *= clamp(shadowTint, 0.28, 1.0);
          }
        }
      }

      // Color grading controls for shaded/unlit
      col *= uExposure * uBrightness;
      col = (col - 0.5) * uContrast + 0.5;
      col = applySaturation(col, uSaturation);
      col = max(col, vec3(0.0));

      gl_FragColor = vec4(col, base.a);
    }
  `,
};

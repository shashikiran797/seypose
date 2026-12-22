import * as THREE from 'three';

/**
 * Post-process Sobel Edge / Toon Outline / Artist Inked Line-Art + Cross-Hatching shader.
 * When `uLineArtOnly == 1`, expects view-space normals encoded in `(N * 0.5 + 0.5)` from
 * `MeshNormalMaterial` with background cleared to `(0.5, 0.5, 1.0)` (or alpha < 0.5).
 * Produces crisp silhouette & crease ink lines plus directional cross-hatching shadows
 * driven by the real scene key light direction and optional warm paper grain.
 */
export const EdgeLineArtShader = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uThickness: { value: 1.25 },
    uOutlineColor: { value: new THREE.Color('#17161a') },
    uPaperColor: { value: new THREE.Color('#f7f3eb') },
    uLineArtOnly: { value: 0 }, // 0 = outline composite, 1 = ink-on-paper line-art + hatching
    uThreshold: { value: 0.22 },
    uKeyLightDir: { value: new THREE.Vector3(0.45, 0.65, 0.62).normalize() },
    uHatchDensity: { value: 1.15 },
    uHatchStrength: { value: 0.72 },
    uShadowThreshold: { value: 0.56 },
    uHatchAngle: { value: 42.0 },
    uPaperGrain: { value: 0.18 },
    uAOEnabled: { value: 0 },
    uAOIntensity: { value: 0.45 },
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
    uniform vec2 uResolution;
    uniform float uThickness;
    uniform vec3 uOutlineColor;
    uniform vec3 uPaperColor;
    uniform int uLineArtOnly;
    uniform float uThreshold;
    uniform vec3 uKeyLightDir;
    uniform float uHatchDensity;
    uniform float uHatchStrength;
    uniform float uShadowThreshold;
    uniform float uHatchAngle;
    uniform float uPaperGrain;
    uniform int uAOEnabled;
    uniform float uAOIntensity;
    varying vec2 vUv;

    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    float valueNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }

    bool isBackgroundNormal(vec3 c) {
      // Background is cleared to flat neutral front normal rgb(0.5, 0.5, 1.0)
      return length(c - vec3(0.5, 0.5, 1.0)) < 0.025;
    }

    // Organic hand-inked hatch line mask rotated to angleDeg
    float hatchPattern(vec2 px, float spacing, float angleDeg, float lineWidth, float wobble) {
      float rad = radians(angleDeg);
      float ca = cos(rad);
      float sa = sin(rad);
      vec2 rp = vec2(px.x * ca - px.y * sa, px.x * sa + px.y * ca);
      // Gentle hand-drawn wobble along the stroke direction
      float n = valueNoise(vec2(rp.x * 0.028, rp.y * 0.06)) - 0.5;
      float band = abs(fract((rp.y + n * wobble) / max(spacing, 2.0)) - 0.5) * 2.0;
      return 1.0 - smoothstep(lineWidth - 0.14, lineWidth + 0.16, band);
    }

    void main() {
      vec2 res = max(uResolution, vec2(1.0));
      vec2 texel = uThickness / res;
      vec4 center = texture2D(tDiffuse, vUv);

      vec3 cTL = texture2D(tDiffuse, vUv + vec2(-texel.x,  texel.y)).rgb;
      vec3 cT  = texture2D(tDiffuse, vUv + vec2(     0.0,  texel.y)).rgb;
      vec3 cTR = texture2D(tDiffuse, vUv + vec2( texel.x,  texel.y)).rgb;
      vec3 cL  = texture2D(tDiffuse, vUv + vec2(-texel.x,      0.0)).rgb;
      vec3 cR  = texture2D(tDiffuse, vUv + vec2( texel.x,      0.0)).rgb;
      vec3 cBL = texture2D(tDiffuse, vUv + vec2(-texel.x, -texel.y)).rgb;
      vec3 cB  = texture2D(tDiffuse, vUv + vec2(     0.0, -texel.y)).rgb;
      vec3 cBR = texture2D(tDiffuse, vUv + vec2( texel.x, -texel.y)).rgb;

      if (uLineArtOnly == 0) {
        // Composite outline mode over regular shaded/clay renders
        vec3 gx = -cTL - 2.0 * cL - cBL + cTR + 2.0 * cR + cBR;
        vec3 gy = -cTL - 2.0 * cT - cTR + cBL + 2.0 * cB + cBR;
        float edge = length(gx) + length(gy);
        float edgeFactor = smoothstep(uThreshold, uThreshold + 0.18, edge);
        vec3 col = mix(center.rgb, uOutlineColor, edgeFactor * 0.9);
        gl_FragColor = vec4(col, center.a);
        return;
      }

      // === Artist Inked Line-Art + Cross-Hatching Shadow Mode ===
      vec2 px = vUv * res;
      float grain = (valueNoise(px * 0.35) - 0.5) * 0.08 + (hash21(px * 0.9) - 0.5) * 0.05;
      vec3 paper = clamp(uPaperColor + grain * uPaperGrain, 0.0, 1.0);

      bool centerBg = isBackgroundNormal(center.rgb);

      // Multi-scale Sobel on normal buffer catches sharp creases + outer silhouettes
      vec3 gx = -cTL - 2.0 * cL - cBL + cTR + 2.0 * cR + cBR;
      vec3 gy = -cTL - 2.0 * cT - cTR + cBL + 2.0 * cB + cBR;
      float grad = length(gx) + length(gy);

      // Count background neighbors for bold outer contour line
      float bgDiff = 0.0;
      if (isBackgroundNormal(cT))  bgDiff += 1.0;
      if (isBackgroundNormal(cB))  bgDiff += 1.0;
      if (isBackgroundNormal(cL))  bgDiff += 1.0;
      if (isBackgroundNormal(cR))  bgDiff += 1.0;
      if (isBackgroundNormal(cTL)) bgDiff += 0.7;
      if (isBackgroundNormal(cTR)) bgDiff += 0.7;
      if (isBackgroundNormal(cBL)) bgDiff += 0.7;
      if (isBackgroundNormal(cBR)) bgDiff += 0.7;

      float outerSilhouette = centerBg ? 0.0 : smoothstep(0.35, 1.6, bgDiff);
      float outerHalo = centerBg ? smoothstep(1.2, 4.8, 6.8 - bgDiff) * 0.85 : 0.0;

      // Normal-angle dot crease detector for subtle anatomical form lines
      vec3 nC = normalize(center.rgb * 2.0 - 1.0);
      vec3 nR = normalize(cR * 2.0 - 1.0);
      vec3 nL = normalize(cL * 2.0 - 1.0);
      vec3 nT = normalize(cT * 2.0 - 1.0);
      vec3 nB = normalize(cB * 2.0 - 1.0);
      float crease = max(
        max(1.0 - dot(nC, nR), 1.0 - dot(nC, nL)),
        max(1.0 - dot(nC, nT), 1.0 - dot(nC, nB))
      );

      float fineLine = smoothstep(uThreshold * 0.75, uThreshold * 0.75 + 0.36, grad * 0.85 + crease * 1.4);
      float contour = max(outerSilhouette, outerHalo);
      float inkLine = centerBg ? contour : clamp(max(contour, fineLine * 0.92), 0.0, 1.0);

      // Subtle dip-pen pressure modulation
      float nibVar = 0.88 + 0.16 * valueNoise(px * 0.045);
      inkLine = clamp(inkLine * nibVar, 0.0, 1.0);

      float hatchInk = 0.0;
      if (!centerBg && uHatchStrength > 0.005) {
        // Compute directional Lambertian illumination from real scene key light (view space)
        vec3 lightDir = normalize(uKeyLightDir);
        float ndl = dot(nC, lightDir);
        // Wrap lighting slightly for softer sculptural shadow transitions
        float lit = clamp(ndl * 0.58 + 0.44, 0.0, 1.0);

        // Gentle grazing rim darkening & normal-cavity AO accent
        float facing = clamp(nC.z, 0.0, 1.0);
        if (uAOEnabled == 1) {
          float cavity = smoothstep(0.03, 0.34, crease * 2.2 + (1.0 - facing) * 0.25);
          lit -= cavity * uAOIntensity * 0.38;
        }

        // Follow subtle curvature bias so hatch wraps around rounded forms
        vec2 curvedPx = px + nC.xy * 18.0;
        float spacing = mix(13.5, 4.6, clamp((uHatchDensity - 0.3) / 1.9, 0.0, 1.0));
        float shadowCut = uShadowThreshold;

        // Tier 1: Midtone parallel hatch strokes
        if (lit < shadowCut) {
          float t1 = smoothstep(shadowCut, shadowCut - 0.22, lit);
          float h1 = hatchPattern(curvedPx, spacing, uHatchAngle, mix(0.16, 0.32, t1), 2.1);
          hatchInk = max(hatchInk, h1 * t1 * 0.72);
        }

        // Tier 2: Shadow cross-hatch strokes
        if (lit < shadowCut - 0.16) {
          float t2 = smoothstep(shadowCut - 0.16, shadowCut - 0.36, lit);
          float h2 = hatchPattern(curvedPx, spacing * 0.92, uHatchAngle + 68.0, mix(0.18, 0.36, t2), 2.4);
          hatchInk = max(hatchInk, h2 * t2 * 0.85);
        }

        // Tier 3: Deep core shadow tight diagonal weave + soft ink wash
        if (lit < shadowCut - 0.32) {
          float t3 = smoothstep(shadowCut - 0.32, shadowCut - 0.52, lit);
          float h3 = hatchPattern(curvedPx, spacing * 0.65, uHatchAngle - 46.0, mix(0.22, 0.42, t3), 1.6);
          hatchInk = max(hatchInk, max(h3 * 0.9, t3 * 0.32));
        }

        // Soft tooth break-up so strokes feel drawn on textured paper
        float tooth = mix(1.0, 0.72 + 0.42 * valueNoise(px * 0.22), uPaperGrain);
        hatchInk = clamp(hatchInk * uHatchStrength * tooth, 0.0, 0.92);
      }

      // Blend hatching first, then crisp primary ink contour on top
      float totalInk = max(inkLine, hatchInk);
      vec3 col = mix(paper, uOutlineColor, totalInk);
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

/**
 * Clean linear depth material for artist depth-reference & ControlNet depth exports.
 * Outputs near=white (1.0) to far=black (0.0) in linear camera view depth.
 */
export function createCleanDepthMaterial(near = 0.6, far = 9.0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uNear: { value: near },
      uFar: { value: far },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <skinning_pars_vertex>
      varying float vViewZ;
      void main() {
        #include <skinbase_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        vec4 mvPos = modelViewMatrix * vec4(transformed, 1.0);
        vViewZ = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uNear;
      uniform float uFar;
      varying float vViewZ;
      void main() {
        float d = 1.0 - clamp((vViewZ - uNear) / max(uFar - uNear, 0.001), 0.0, 1.0);
        gl_FragColor = vec4(vec3(d), 1.0);
      }
    `,
  });
}

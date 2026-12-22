import * as THREE from 'three';

export interface BlendedFloorUniforms {
  uFadeStart: { value: number };
  uFadeEnd: { value: number };
}

/**
 * Patches a MeshStandardMaterial or ShadowMaterial with a smooth radial alpha fade
 * in world XZ space so the studio floor and shadows melt into any background
 * (solid, gradient, or transparent) with zero visible rectangular or circular edge.
 */
export function applyRadialFloorFade(
  material: THREE.MeshStandardMaterial | THREE.ShadowMaterial,
  uniforms: BlendedFloorUniforms
): void {
  material.transparent = true;
  material.depthWrite = false;
  const cacheTag = material instanceof THREE.ShadowMaterial ? 'studio_shadow_fade_v1' : 'studio_floor_fade_v1';
  material.customProgramCacheKey = () => cacheTag;

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFadeStart = uniforms.uFadeStart;
    shader.uniforms.uFadeEnd = uniforms.uFadeEnd;

    shader.vertexShader =
      `varying vec3 vFloorWorldPos;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vFloorWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader =
      `uniform float uFadeStart;\nuniform float uFadeEnd;\nvarying vec3 vFloorWorldPos;\n` +
      shader.fragmentShader.replace(
        '#include <premultiplied_alpha_fragment>',
        `float floorDist = length(vFloorWorldPos.xz);
         float floorFade = 1.0 - smoothstep(uFadeStart, uFadeEnd, floorDist);
         gl_FragColor.a *= floorFade * floorFade;
         #include <premultiplied_alpha_fragment>`
      );
  };
  material.needsUpdate = true;
}

/**
 * Creates an anti-aliased infinite-look procedural studio grid with major (1m)
 * and minor (0.5m) lines that fade smoothly with distance so no square corners ever show.
 */
export function createBlendedGridMaterial(
  fadeUniforms: BlendedFloorUniforms
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uFadeStart: fadeUniforms.uFadeStart,
      uFadeEnd: fadeUniforms.uFadeEnd,
      uMinorColor: { value: new THREE.Color('#2c3342') },
      uMajorColor: { value: new THREE.Color('#475269') },
      uAxisXColor: { value: new THREE.Color('#8a4b4f') },
      uAxisZColor: { value: new THREE.Color('#4b6c94') },
      uOpacity: { value: 0.55 },
    },
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uFadeStart;
      uniform float uFadeEnd;
      uniform vec3 uMinorColor;
      uniform vec3 uMajorColor;
      uniform vec3 uAxisXColor;
      uniform vec3 uAxisZColor;
      uniform float uOpacity;
      varying vec3 vWorldPos;

      float gridLine(vec2 coord, float stepSize) {
        vec2 p = coord / stepSize;
        vec2 grid = abs(fract(p - 0.5) - 0.5) / max(fwidth(p), vec2(1e-4));
        float line = min(grid.x, grid.y);
        return 1.0 - min(line, 1.0);
      }

      void main() {
        float dist = length(vWorldPos.xz);
        float radial = 1.0 - smoothstep(uFadeStart * 0.45, uFadeEnd * 0.92, dist);
        radial = radial * radial;
        if (radial < 0.002) discard;

        float minor = gridLine(vWorldPos.xz, 0.5);
        float major = gridLine(vWorldPos.xz, 1.0);

        // Subtle origin axes
        vec2 fw = max(fwidth(vWorldPos.xz), vec2(1e-4));
        float axisX = 1.0 - min(abs(vWorldPos.z) / (fw.y * 1.35), 1.0);
        float axisZ = 1.0 - min(abs(vWorldPos.x) / (fw.x * 1.35), 1.0);

        vec3 color = mix(uMinorColor, uMajorColor, major);
        float alpha = max(minor * 0.36, major * 0.68);

        if (axisX > 0.01) {
          color = mix(color, uAxisXColor, axisX * 0.85);
          alpha = max(alpha, axisX * 0.72);
        }
        if (axisZ > 0.01) {
          color = mix(color, uAxisZColor, axisZ * 0.85);
          alpha = max(alpha, axisZ * 0.72);
        }

        gl_FragColor = vec4(color, alpha * radial * uOpacity);
      }
    `,
  });
}

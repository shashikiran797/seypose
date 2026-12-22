import * as THREE from 'three';
import type { HumanoidRig, SkinWeightHighlightUniformBinding } from './types';

const PREFERRED_CHILD_SLOT: Record<string, string> = {
  Hips: 'Spine',
  Spine: 'Spine1',
  Spine1: 'Spine2',
  Spine2: 'Neck',
  Neck: 'Head',
  LeftShoulder: 'LeftArm',
  LeftArm: 'LeftForeArm',
  LeftForeArm: 'LeftHand',
  RightShoulder: 'RightArm',
  RightArm: 'RightForeArm',
  RightForeArm: 'RightHand',
  LeftUpLeg: 'LeftLeg',
  LeftLeg: 'LeftFoot',
  LeftFoot: 'LeftToeBase',
  RightUpLeg: 'RightLeg',
  RightLeg: 'RightFoot',
  RightFoot: 'RightToeBase',
};

export interface SkinWeightPickResult {
  bone: THREE.Bone;
  slot: string | null;
  weight: number;
  hitPoint: THREE.Vector3;
  characterId: string;
  distance: number;
}

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _localPt = new THREE.Vector3();
const _invMat = new THREE.Matrix4();
const _bary = new THREE.Vector3();

/**
 * Returns true if a bone is a twist/roll/helper/end-nub bone that should be
 * ignored during skin-weight picking (mapping up to its parent canonical bone instead).
 */
export function isTwistOrHelperBone(boneName: string, humanoidRig: HumanoidRig): boolean {
  if (/twist|roll|helper|dummy|nub|control|ctrl|ik_|_ik/i.test(boneName)) {
    return true;
  }
  const slot = humanoidRig.boneToSlot.get(boneName);
  if (slot && /_end$/i.test(slot)) {
    return true;
  }
  if (!slot && /_end$|end$/i.test(boneName)) {
    return true;
  }
  return false;
}

/**
 * Maps a raw skeleton bone to a canonical HumanoidRig bone/slot, walking up parents
 * to skip twist/helper bones.
 */
export function mapBoneToHumanoidSlotBone(
  rawBone: THREE.Bone,
  humanoidRig: HumanoidRig
): { bone: THREE.Bone; slot: string | null } {
  let cursor: THREE.Object3D | null = rawBone;
  while (cursor) {
    if ((cursor as THREE.Bone).isBone) {
      const b = cursor as THREE.Bone;
      const slot = humanoidRig.boneToSlot.get(b.name) ?? null;
      if (slot && !isTwistOrHelperBone(b.name, humanoidRig)) {
        return { bone: humanoidRig.getBone(slot) ?? b, slot };
      }
      if (!isTwistOrHelperBone(b.name, humanoidRig) && cursor === rawBone) {
        // Preserve any real anatomical bone (e.g., Jaw, Eye, UpperChest, Metacarpals, custom bones)
        return { bone: b, slot: null };
      }
    }
    cursor = cursor.parent;
  }
  return { bone: rawBone, slot: humanoidRig.boneToSlot.get(rawBone.name) ?? null };
}

/**
 * Resolves Shift+click (parent bone) and Alt+click (child bone) modifiers.
 */
export function resolveModifierBoneSelection(
  pickedBone: THREE.Bone,
  humanoidRig: HumanoidRig,
  modifiers: { shiftKey?: boolean; altKey?: boolean },
  currentSelectedBone?: THREE.Bone | null
): { bone: THREE.Bone; slot: string | null } {
  const base =
    currentSelectedBone && (modifiers.shiftKey || modifiers.altKey) && currentSelectedBone === pickedBone
      ? currentSelectedBone
      : pickedBone;

  if (modifiers.shiftKey) {
    let p = base.parent;
    while (p) {
      if ((p as THREE.Bone).isBone) {
        const pb = p as THREE.Bone;
        if (!isTwistOrHelperBone(pb.name, humanoidRig)) {
          return { bone: pb, slot: humanoidRig.boneToSlot.get(pb.name) ?? null };
        }
      }
      p = p.parent;
    }
  }

  if (modifiers.altKey) {
    const baseSlot = humanoidRig.boneToSlot.get(base.name);
    const preferredChildSlot = baseSlot ? PREFERRED_CHILD_SLOT[baseSlot] : undefined;
    const preferredChild = preferredChildSlot ? humanoidRig.getBone(preferredChildSlot) : undefined;
    if (preferredChild) {
      return { bone: preferredChild, slot: preferredChildSlot ?? null };
    }
    const firstChild = base.children.find(
      (c) => (c as THREE.Bone).isBone && !isTwistOrHelperBone(c.name, humanoidRig)
    ) as THREE.Bone | undefined;
    if (firstChild) {
      return { bone: firstChild, slot: humanoidRig.boneToSlot.get(firstChild.name) ?? null };
    }
  }

  return mapBoneToHumanoidSlotBone(pickedBone, humanoidRig);
}

/**
 * Refreshes CPU-skinned bounding spheres on SkinnedMeshes so Three.js's built-in
 * `SkinnedMesh.raycast()` never early-outs on stale rest-pose bounds after posing.
 */
export function refreshSkinnedMeshBoundsForRaycast(meshes: THREE.Mesh[]): void {
  for (const m of meshes) {
    const sm = m as THREE.SkinnedMesh;
    if (sm.isSkinnedMesh) {
      sm.skeleton?.update();
      sm.computeBoundingBox();
      sm.computeBoundingSphere();
    }
  }
}

function resolveBoneForMeshHit(
  hit: THREE.Intersection,
  getHumanoidRig: (characterId: string) => HumanoidRig | undefined
): SkinWeightPickResult | null {
  const mesh = hit.object as THREE.Mesh;
  const charId = (mesh.userData.characterId as string) || '';
  const humanoidRig = getHumanoidRig(charId);
  if (!humanoidRig) return null;

  const sm = mesh as THREE.SkinnedMesh;
  if (sm.isSkinnedMesh && sm.skeleton && hit.face) {
    const skinIdxAttr = sm.geometry.getAttribute('skinIndex');
    const skinWeightAttr = sm.geometry.getAttribute('skinWeight');
    if (skinIdxAttr && skinWeightAttr) {
      const { a, b, c } = hit.face;

      if ((hit as THREE.Intersection & { barycoord?: THREE.Vector3 }).barycoord) {
        _bary.copy((hit as THREE.Intersection & { barycoord: THREE.Vector3 }).barycoord);
      } else {
        sm.getVertexPosition(a, _vA);
        sm.getVertexPosition(b, _vB);
        sm.getVertexPosition(c, _vC);
        _invMat.copy(sm.matrixWorld).invert();
        _localPt.copy(hit.point).applyMatrix4(_invMat);
        THREE.Triangle.getBarycoord(_localPt, _vA, _vB, _vC, _bary);
      }
      if (
        !Number.isFinite(_bary.x) ||
        !Number.isFinite(_bary.y) ||
        !Number.isFinite(_bary.z) ||
        _bary.x + _bary.y + _bary.z <= 1e-6
      ) {
        _bary.set(1 / 3, 1 / 3, 1 / 3);
      }

      const weightsPerBone = new Map<number, number>();
      const verts: Array<[number, number]> = [
        [a, _bary.x],
        [b, _bary.y],
        [c, _bary.z],
      ];
      const itemSize = Math.min(skinIdxAttr.itemSize, skinWeightAttr.itemSize, 4);

      for (const [vIdx, bw] of verts) {
        if (bw <= 0) continue;
        for (let k = 0; k < itemSize; k++) {
          const boneIdx =
            k === 0
              ? skinIdxAttr.getX(vIdx)
              : k === 1
                ? skinIdxAttr.getY(vIdx)
                : k === 2
                  ? skinIdxAttr.getZ(vIdx)
                  : skinIdxAttr.getW(vIdx);
          const sw =
            k === 0
              ? skinWeightAttr.getX(vIdx)
              : k === 1
                ? skinWeightAttr.getY(vIdx)
                : k === 2
                  ? skinWeightAttr.getZ(vIdx)
                  : skinWeightAttr.getW(vIdx);
          if (sw > 0 && boneIdx >= 0 && boneIdx < sm.skeleton.bones.length) {
            weightsPerBone.set(boneIdx, (weightsPerBone.get(boneIdx) ?? 0) + sw * bw);
          }
        }
      }

      const ranked = Array.from(weightsPerBone.entries()).sort((x, y) => y[1] - x[1]);

      // First pass: prefer non-twist/non-helper bone directly
      for (const [boneIdx, totalWeight] of ranked) {
        const rawBone = sm.skeleton.bones[boneIdx];
        if (!rawBone || isTwistOrHelperBone(rawBone.name, humanoidRig)) continue;
        const mapped = mapBoneToHumanoidSlotBone(rawBone, humanoidRig);
        return {
          bone: mapped.bone,
          slot: mapped.slot,
          weight: totalWeight,
          hitPoint: hit.point.clone(),
          characterId: charId,
          distance: hit.distance,
        };
      }

      // Second pass: if triangle is purely weighted to a twist/helper bone, map up to parent slot
      if (ranked.length > 0) {
        const [topIdx, totalWeight] = ranked[0];
        const rawBone = sm.skeleton.bones[topIdx];
        if (rawBone) {
          const mapped = mapBoneToHumanoidSlotBone(rawBone, humanoidRig);
          return {
            bone: mapped.bone,
            slot: mapped.slot,
            weight: totalWeight,
            hitPoint: hit.point.clone(),
            characterId: charId,
            distance: hit.distance,
          };
        }
      }
    }
  }

  // Fallback for non-skinned meshes: check direct Bone ancestor first (e.g. rigid segmented limbs)
  let ancestor: THREE.Object3D | null = mesh.parent;
  while (ancestor) {
    if ((ancestor as THREE.Bone).isBone) {
      const mapped = mapBoneToHumanoidSlotBone(ancestor as THREE.Bone, humanoidRig);
      return {
        bone: mapped.bone,
        slot: mapped.slot,
        weight: 1,
        hitPoint: hit.point.clone(),
        characterId: charId,
        distance: hit.distance,
      };
    }
    ancestor = ancestor.parent;
  }

  // Final fallback: nearest bone in character
  let bestBone: THREE.Bone | null = null;
  let bestDist = Infinity;
  for (const bone of Object.values(humanoidRig.slots)) {
    bone.getWorldPosition(_vA);
    const d = _vA.distanceToSquared(hit.point);
    if (d < bestDist) {
      bestDist = d;
      bestBone = bone;
    }
  }
  if (!bestBone) return null;
  return {
    bone: bestBone,
    slot: humanoidRig.boneToSlot.get(bestBone.name) ?? null,
    weight: 1,
    hitPoint: hit.point.clone(),
    characterId: charId,
    distance: hit.distance,
  };
}

/**
 * Raycasts CPU-skinned meshes and returns ALL distinct bones hit along the ray in ascending
 * depth order (ignoring duplicate entry/exit hits on the same bone), enabling click-through
 * selection of body parts and characters occluded behind a front mesh.
 */
export function pickAllBonesBySkinWeights(
  raycaster: THREE.Raycaster,
  meshes: THREE.Mesh[],
  getHumanoidRig: (characterId: string) => HumanoidRig | undefined,
  options?: { skipBoundsRefresh?: boolean }
): SkinWeightPickResult[] {
  if (!options?.skipBoundsRefresh) {
    refreshSkinnedMeshBoundsForRaycast(meshes);
  }
  const hits = raycaster.intersectObjects(meshes, false);
  if (hits.length === 0) return [];

  const results: SkinWeightPickResult[] = [];
  const seenBones = new Set<string>();

  for (const h of hits) {
    const hm = h.object as THREE.Mesh;
    if (!hm.visible) continue;
    const mat = Array.isArray(hm.material) ? hm.material[0] : hm.material;
    if (mat && mat.transparent && mat.opacity <= 0.01) continue;
    const resolved = resolveBoneForMeshHit(h, getHumanoidRig);
    if (!resolved) continue;
    const key = `${resolved.characterId}:${resolved.bone.name}`;
    if (seenBones.has(key)) continue;
    seenBones.add(key);
    results.push(resolved);
  }

  return results;
}

/**
 * Raycasts CPU-skinned meshes, interpolates the 4 skinIndex/skinWeight pairs across
 * the hit triangle via barycentric coordinates, ignores twist/helper bones, and
 * returns the highest-weight HumanoidRig bone.
 */
export function pickBoneBySkinWeights(
  raycaster: THREE.Raycaster,
  meshes: THREE.Mesh[],
  getHumanoidRig: (characterId: string) => HumanoidRig | undefined,
  options?: { skipBoundsRefresh?: boolean }
): SkinWeightPickResult | null {
  return pickAllBonesBySkinWeights(raycaster, meshes, getHumanoidRig, options)[0] ?? null;
}

/**
 * Patches a MeshStandardMaterial or MeshBasicMaterial via `onBeforeCompile` so it renders
 * a customizable color/opacity skin-weight highlight over the hovered or selected bone.
 */
export function patchMaterialForSkinWeightHighlight<T extends THREE.Material>(
  material: T,
  uniforms: SkinWeightHighlightUniformBinding['uniforms']
): T {
  const mat = material.clone();
  mat.customProgramCacheKey = () => 'figurestudio-skinweight-highlight-v5';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHoverBoneIndex = uniforms.uHoverBoneIndex;
    shader.uniforms.uHoverStrength = uniforms.uHoverStrength;
    shader.uniforms.uSelectBoneIndex = uniforms.uSelectBoneIndex;
    shader.uniforms.uSelectStrength = uniforms.uSelectStrength;
    shader.uniforms.uHoverColor = uniforms.uHoverColor;
    shader.uniforms.uSelectColor = uniforms.uSelectColor;

    shader.vertexShader =
      `
uniform float uHoverBoneIndex;
uniform float uSelectBoneIndex;
varying float vHoverWeight;
varying float vSelectWeight;
float fsComputeBoneInfluence(float targetIdx) {
  #ifdef USE_SKINNING
    if (targetIdx < -0.5) return 0.0;
    float w = 0.0;
    if (abs(float(skinIndex.x) - targetIdx) < 0.25) w += skinWeight.x;
    if (abs(float(skinIndex.y) - targetIdx) < 0.25) w += skinWeight.y;
    if (abs(float(skinIndex.z) - targetIdx) < 0.25) w += skinWeight.z;
    if (abs(float(skinIndex.w) - targetIdx) < 0.25) w += skinWeight.w;
    return clamp(w, 0.0, 1.0);
  #else
    return 0.0;
  #endif
}
` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
#include <begin_vertex>
vHoverWeight = fsComputeBoneInfluence(uHoverBoneIndex);
vSelectWeight = fsComputeBoneInfluence(uSelectBoneIndex);
`
      );

    shader.fragmentShader =
      `
uniform float uHoverStrength;
uniform float uSelectStrength;
uniform vec3 uHoverColor;
uniform vec3 uSelectColor;
varying float vHoverWeight;
varying float vSelectWeight;
` +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
#include <color_fragment>
float fsH = smoothstep(0.02, 0.96, vHoverWeight) * uHoverStrength;
float fsS = smoothstep(0.02, 0.96, vSelectWeight) * uSelectStrength;
vec3 fsHoverTint = mix(vec3(1.0), uHoverColor, 0.45 + 0.55 * pow(clamp(vHoverWeight, 0.0, 1.0), 0.7));
vec3 fsSelectTint = mix(vec3(1.0), uSelectColor, 0.35 + 0.65 * pow(clamp(vSelectWeight, 0.0, 1.0), 0.55));
diffuseColor.rgb = mix(diffuseColor.rgb, fsHoverTint, clamp(fsH * 0.7, 0.0, 0.85));
diffuseColor.rgb = mix(diffuseColor.rgb, fsSelectTint, clamp(fsS, 0.0, 0.95));
`
      ).replace(
        '#include <dithering_fragment>',
        `
float fsGlowH = smoothstep(0.04, 0.95, vHoverWeight) * uHoverStrength * 0.14;
float fsGlowS = smoothstep(0.04, 0.95, vSelectWeight) * uSelectStrength * 0.22;
gl_FragColor.rgb += uHoverColor * fsGlowH + uSelectColor * fsGlowS;
#include <dithering_fragment>
`
      );
  };

  mat.needsUpdate = true;
  return mat;
}

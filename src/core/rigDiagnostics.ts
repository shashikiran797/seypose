import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createProceduralMannequin } from './mannequin';
import {
  computeLimbPlaneHingeWorld,
  extractWorldRotationQuat,
  type ScaleInspectionFlags,
} from './rigAdapter';
import {
  ALL_MIXAMO_SLOTS,
  buildHumanoidRig,
  getMirrorSlot,
  MIXAMO_CORE_BONES,
  MIXAMO_REQUIRED_BONES,
  validateRigBones,
  XBOT_MIXAMO_BONE_MAP,
} from './rigSchema';
import type {
  BoneOrientationDiagnostic,
  BoneOrientationEntry,
  BoneOrientationSideBySideRow,
  CharacterData,
  CharacterRuntime,
  HumanoidRig,
  IKTargetKey,
  LiveFKTestReport,
  LiveFKTestSingleResult,
} from './types';

function roundArr(arr: number[], digits = 6): number[] {
  const f = Math.pow(10, digits);
  return arr.map((n) => (Number.isFinite(n) ? Math.round(n * f) / f : n));
}

function vec3Arr(v: THREE.Vector3): [number, number, number] {
  return [
    Number(v.x.toFixed(6)),
    Number(v.y.toFixed(6)),
    Number(v.z.toFixed(6)),
  ];
}

function quatArr(q: THREE.Quaternion): [number, number, number, number] {
  return [
    Number(q.x.toFixed(6)),
    Number(q.y.toFixed(6)),
    Number(q.z.toFixed(6)),
    Number(q.w.toFixed(6)),
  ];
}

export interface SceneGraphNodeReport {
  name: string;
  type: string;
  uuid: string;
  localPosition: [number, number, number];
  localQuaternion: [number, number, number, number];
  localScale: [number, number, number];
  visible: boolean;
  children?: SceneGraphNodeReport[];
  truncatedChildrenCount?: number;
}

function buildSceneGraphTree(
  obj: THREE.Object3D,
  depth = 0,
  maxDepth = 12
): SceneGraphNodeReport {
  const node: SceneGraphNodeReport = {
    name: obj.name || '(unnamed)',
    type: obj.type,
    uuid: obj.uuid,
    localPosition: vec3Arr(obj.position),
    localQuaternion: quatArr(obj.quaternion),
    localScale: vec3Arr(obj.scale),
    visible: obj.visible,
  };
  if (obj.children.length > 0) {
    if (depth < maxDepth) {
      node.children = obj.children.map((c) => buildSceneGraphTree(c, depth + 1, maxDepth));
    } else {
      node.truncatedChildrenCount = obj.children.length;
    }
  }
  return node;
}

function collectSkinnedMeshes(root: THREE.Object3D): THREE.SkinnedMesh[] {
  const list: THREE.SkinnedMesh[] = [];
  root.traverse((obj) => {
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      list.push(obj as THREE.SkinnedMesh);
    }
  });
  return list;
}

/**
 * Tests rotating a single THREE.Bone by 60° around local X and measuring whether
 * the 20 nearest vertices on the SkinnedMesh actually displace in world space.
 * Restores the bone rotation and skeleton matrices afterwards.
 */
function testSingleBoneOnSkinnedMesh(
  method: LiveFKTestSingleResult['method'],
  bone: THREE.Bone | undefined,
  skinnedMesh: THREE.SkinnedMesh | undefined,
  characterRoot: THREE.Object3D
): LiveFKTestSingleResult {
  if (!bone) {
    return {
      method,
      boneFound: false,
      boneName: null,
      boneUuid: null,
      sameObjectAsSkeletonBone: false,
      skeletonBoneIndex: -1,
      skinnedMeshName: skinnedMesh?.name ?? null,
      verticesSampled: 0,
      maxDisplacementMeters: 0,
      maxDisplacementCm: 0,
      meanDisplacementCm: 0,
      passed: false,
      reason: 'LeftArm bone was not found via this lookup method.',
    };
  }

  if (!skinnedMesh || !skinnedMesh.skeleton) {
    return {
      method,
      boneFound: true,
      boneName: bone.name,
      boneUuid: bone.uuid,
      sameObjectAsSkeletonBone: false,
      skeletonBoneIndex: -1,
      skinnedMeshName: skinnedMesh?.name ?? null,
      verticesSampled: 0,
      maxDisplacementMeters: 0,
      maxDisplacementCm: 0,
      meanDisplacementCm: 0,
      passed: false,
      reason: 'No SkinnedMesh with an active skeleton found on character.',
    };
  }

  const skeleton = skinnedMesh.skeleton;
  const skelIdx = skeleton.bones.indexOf(bone);
  const sameObjectAsSkeletonBone = skelIdx !== -1 && skeleton.bones[skelIdx] === bone;

  characterRoot.updateMatrixWorld(true);
  skeleton.update();

  const posAttr = skinnedMesh.geometry.getAttribute('position');
  const vertCount = posAttr?.count ?? 0;
  if (!posAttr || vertCount === 0) {
    return {
      method,
      boneFound: true,
      boneName: bone.name,
      boneUuid: bone.uuid,
      sameObjectAsSkeletonBone,
      skeletonBoneIndex: skelIdx,
      skinnedMeshName: skinnedMesh.name || '(unnamed SkinnedMesh)',
      verticesSampled: 0,
      maxDisplacementMeters: 0,
      maxDisplacementCm: 0,
      meanDisplacementCm: 0,
      passed: false,
      reason: 'SkinnedMesh geometry has 0 position vertices.',
    };
  }

  const boneWorldPos = new THREE.Vector3();
  bone.getWorldPosition(boneWorldPos);

  // Collect skeleton indices for `bone` and its descendant bones so we sample vertices
  // actually skinned to the moving subtree (falling back to all vertices if none are weighted).
  const subtreeBoneIndices = new Set<number>();
  bone.traverse((child) => {
    if ((child as THREE.Bone).isBone) {
      const idx = skeleton.bones.indexOf(child as THREE.Bone);
      if (idx !== -1) subtreeBoneIndices.add(idx);
    }
  });
  if (skelIdx !== -1) subtreeBoneIndices.add(skelIdx);

  const skinIdxAttr = skinnedMesh.geometry.getAttribute('skinIndex');
  const skinWeightAttr = skinnedMesh.geometry.getAttribute('skinWeight');

  const isVertexWeightedToSubtree = (vIdx: number): boolean => {
    if (!skinIdxAttr || !skinWeightAttr || subtreeBoneIndices.size === 0) return false;
    const itemSize = Math.min(skinIdxAttr.itemSize, skinWeightAttr.itemSize, 4);
    for (let k = 0; k < itemSize; k++) {
      const bIdx =
        k === 0
          ? skinIdxAttr.getX(vIdx)
          : k === 1
            ? skinIdxAttr.getY(vIdx)
            : k === 2
              ? skinIdxAttr.getZ(vIdx)
              : skinIdxAttr.getW(vIdx);
      const w =
        k === 0
          ? skinWeightAttr.getX(vIdx)
          : k === 1
            ? skinWeightAttr.getY(vIdx)
            : k === 2
              ? skinWeightAttr.getZ(vIdx)
              : skinWeightAttr.getW(vIdx);
      if (w > 0.001 && subtreeBoneIndices.has(bIdx)) {
        return true;
      }
    }
    return false;
  };

  const vLocal = new THREE.Vector3();
  const vWorld = new THREE.Vector3();

  // Find 20 nearest vertices in current skinned world space
  const collectNearest = (onlyWeighted: boolean) => {
    const list: Array<{ idx: number; distSq: number; before: THREE.Vector3 }> = [];
    for (let i = 0; i < vertCount; i++) {
      if (onlyWeighted && !isVertexWeightedToSubtree(i)) continue;
      skinnedMesh.getVertexPosition(i, vLocal);
      vWorld.copy(vLocal).applyMatrix4(skinnedMesh.matrixWorld);
      if (!Number.isFinite(vWorld.x) || !Number.isFinite(vWorld.y) || !Number.isFinite(vWorld.z)) {
        continue;
      }
      const distSq = vWorld.distanceToSquared(boneWorldPos);
      if (list.length < 20) {
        list.push({ idx: i, distSq, before: vWorld.clone() });
        if (list.length === 20) {
          list.sort((a, b) => a.distSq - b.distSq);
        }
      } else if (distSq < list[19].distSq) {
        list[19] = { idx: i, distSq, before: vWorld.clone() };
        list.sort((a, b) => a.distSq - b.distSq);
      }
    }
    return list;
  };

  let candidates = collectNearest(true);
  if (candidates.length === 0) {
    candidates = collectNearest(false);
  }

  if (candidates.length === 0) {
    return {
      method,
      boneFound: true,
      boneName: bone.name,
      boneUuid: bone.uuid,
      sameObjectAsSkeletonBone,
      skeletonBoneIndex: skelIdx,
      skinnedMeshName: skinnedMesh.name || '(unnamed SkinnedMesh)',
      verticesSampled: 0,
      maxDisplacementMeters: 0,
      maxDisplacementCm: 0,
      meanDisplacementCm: 0,
      passed: false,
      reason: 'All vertex positions evaluated to non-finite (NaN/Inf) values.',
    };
  }

  // Save current quaternion, rotate 60 deg around local X, update matrices + skeleton
  const savedQuat = bone.quaternion.clone();
  const deltaRot = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    THREE.MathUtils.degToRad(60)
  );
  bone.quaternion.multiply(deltaRot).normalize();
  characterRoot.updateMatrixWorld(true);
  skeleton.update();

  let maxDisp = 0;
  let sumDisp = 0;
  let hasNaN = false;
  for (const c of candidates) {
    skinnedMesh.getVertexPosition(c.idx, vLocal);
    vWorld.copy(vLocal).applyMatrix4(skinnedMesh.matrixWorld);
    if (!Number.isFinite(vWorld.x) || !Number.isFinite(vWorld.y) || !Number.isFinite(vWorld.z)) {
      hasNaN = true;
      continue;
    }
    const d = vWorld.distanceTo(c.before);
    sumDisp += d;
    if (d > maxDisp) maxDisp = d;
  }

  // Revert pose immediately
  bone.quaternion.copy(savedQuat);
  characterRoot.updateMatrixWorld(true);
  skeleton.update();

  const meanDisp = sumDisp / candidates.length;
  const maxCm = maxDisp * 100;
  const meanCm = meanDisp * 100;
  const passed = !hasNaN && maxDisp > 0.01; // > 1 cm

  let reason = passed
    ? `Vertices displaced up to ${maxCm.toFixed(2)} cm (> 1.00 cm threshold).`
    : `Max displacement was only ${maxCm.toFixed(4)} cm (threshold > 1.00 cm).`;

  if (!passed) {
    if (!sameObjectAsSkeletonBone) {
      reason +=
        ' CRITICAL: Bone object rotated is NOT the same instance (===) as any bone in skeleton.bones!';
    } else if (hasNaN) {
      reason += ' NaN detected in skinned vertex positions.';
    } else {
      const skinWeight = skinnedMesh.geometry.getAttribute('skinWeight');
      const skinIndex = skinnedMesh.geometry.getAttribute('skinIndex');
      if (!skinWeight || !skinIndex) {
        reason += ' Geometry is missing skinIndex or skinWeight attributes.';
      } else {
        reason += ` Bone "${bone.name}" (skeleton index ${skelIdx}) may have 0 vertex weights on "${skinnedMesh.name}".`;
      }
    }
  }

  return {
    method,
    boneFound: true,
    boneName: bone.name,
    boneUuid: bone.uuid,
    sameObjectAsSkeletonBone,
    skeletonBoneIndex: skelIdx,
    skinnedMeshName: skinnedMesh.name || '(unnamed SkinnedMesh)',
    verticesSampled: candidates.length,
    maxDisplacementMeters: Number(maxDisp.toFixed(6)),
    maxDisplacementCm: Number(maxCm.toFixed(3)),
    meanDisplacementCm: Number(meanCm.toFixed(3)),
    passed,
    reason,
  };
}

/**
 * Live FK Self-Test:
 * Rotates LeftArm by 60° locally using BOTH `HumanoidRig.getBone('LeftArm')` and
 * `skeleton.getBoneByName(...)`, checking 20 nearest vertices on the SkinnedMesh.
 */
export function runLiveFKSelfTest(
  runtime: CharacterRuntime,
  char: CharacterData
): LiveFKTestReport {
  runtime.rootGroup.updateMatrixWorld(true);
  const skinnedMeshes = collectSkinnedMeshes(runtime.characterRoot);
  // Prefer the mesh with the most vertices (often body vs joints), and specifically one bound to LeftArm if present
  const mappedLeftArmName =
    char.rig.slotToBoneName['LeftArm'] ??
    runtime.humanoidRig.getBone('LeftArm')?.name ??
    'LeftArm';

  const sortedMeshes = [...skinnedMeshes].sort((a, b) => {
    const aHas = a.skeleton?.getBoneByName(mappedLeftArmName) ? 1 : 0;
    const bHas = b.skeleton?.getBoneByName(mappedLeftArmName) ? 1 : 0;
    if (aHas !== bHas) return bHas - aHas;
    const aVerts = a.geometry.getAttribute('position')?.count ?? 0;
    const bVerts = b.geometry.getAttribute('position')?.count ?? 0;
    return bVerts - aVerts;
  });

  const primaryMesh = sortedMeshes[0];
  const rigBone = runtime.humanoidRig.getBone('LeftArm');
  const skelBone = primaryMesh?.skeleton?.getBoneByName(mappedLeftArmName);

  const humanoidRigResult = testSingleBoneOnSkinnedMesh(
    'HumanoidRig.getBone',
    rigBone,
    primaryMesh,
    runtime.rootGroup
  );
  const skeletonLookupResult = testSingleBoneOnSkinnedMesh(
    'skeleton.getBoneByName',
    skelBone,
    primaryMesh,
    runtime.rootGroup
  );

  const allMeshesResults = sortedMeshes.map((sm) => {
    const rRes = testSingleBoneOnSkinnedMesh('HumanoidRig.getBone', rigBone, sm, runtime.rootGroup);
    const sBone = sm.skeleton?.getBoneByName(mappedLeftArmName);
    const sRes = testSingleBoneOnSkinnedMesh('skeleton.getBoneByName', sBone, sm, runtime.rootGroup);
    return {
      meshName: sm.name || sm.uuid,
      rigPassed: rRes.passed,
      rigMaxCm: rRes.maxDisplacementCm,
      skelPassed: sRes.passed,
      skelMaxCm: sRes.maxDisplacementCm,
    };
  });

  const passed = humanoidRigResult.passed && skeletonLookupResult.passed;
  const oneLineSummary = passed
    ? `PASS · LeftArm 60° FK deformed "${primaryMesh?.name || 'SkinnedMesh'}" by ${humanoidRigResult.maxDisplacementCm.toFixed(2)} cm (HumanoidRig) / ${skeletonLookupResult.maxDisplacementCm.toFixed(2)} cm (skeleton.getBoneByName)`
    : `FAIL · HumanoidRig: ${humanoidRigResult.passed ? 'PASS' : 'FAIL'} (${humanoidRigResult.maxDisplacementCm.toFixed(2)} cm) | skeleton.getBoneByName: ${skeletonLookupResult.passed ? 'PASS' : 'FAIL'} (${skeletonLookupResult.maxDisplacementCm.toFixed(2)} cm) — ${!humanoidRigResult.passed ? humanoidRigResult.reason : skeletonLookupResult.reason}`;

  console.groupCollapsed(`[FigureStudio Live FK Self-Test] ${passed ? 'PASS' : 'FAIL'} · ${char.name}`);
  console.info(oneLineSummary);
  console.info('HumanoidRig.getBone("LeftArm"):', humanoidRigResult);
  console.info(`skeleton.getBoneByName("${mappedLeftArmName}"):`, skeletonLookupResult);
  console.table(allMeshesResults);
  console.groupEnd();

  return {
    timestamp: new Date().toLocaleTimeString(),
    passed,
    oneLineSummary,
    humanoidRigResult,
    skeletonLookupResult,
    allMeshesResults,
  };
}

const DIAGNOSTIC_SLOTS_22: readonly string[] = [...MIXAMO_CORE_BONES];

const DIAGNOSTIC_PREFERRED_CHILD: Record<string, string> = {
  Hips: 'Spine',
  Spine: 'Spine1',
  Spine1: 'Spine2',
  Spine2: 'Neck',
  Neck: 'Head',
  Head: 'HeadTop_End',
  LeftShoulder: 'LeftArm',
  LeftArm: 'LeftForeArm',
  LeftForeArm: 'LeftHand',
  LeftHand: 'LeftHandMiddle1',
  RightShoulder: 'RightArm',
  RightArm: 'RightForeArm',
  RightForeArm: 'RightHand',
  RightHand: 'RightHandMiddle1',
  LeftUpLeg: 'LeftLeg',
  LeftLeg: 'LeftFoot',
  LeftFoot: 'LeftToeBase',
  RightUpLeg: 'RightLeg',
  RightLeg: 'RightFoot',
  RightFoot: 'RightToeBase',
};

function reflectVectorAcrossPlane(v: THREE.Vector3, planeNormal: THREE.Vector3): THREE.Vector3 {
  return v.clone().addScaledVector(planeNormal, -2 * v.dot(planeNormal));
}

function angleBetweenDeg(a: THREE.Vector3, b: THREE.Vector3): number {
  const lenA = a.length();
  const lenB = b.length();
  if (lenA < 1e-8 || lenB < 1e-8) return 0;
  const dot = THREE.MathUtils.clamp(a.dot(b) / (lenA * lenB), -1, 1);
  return Number(THREE.MathUtils.radToDeg(Math.acos(dot)).toFixed(2));
}

export function collectBoneOrientationEntries(
  rig: HumanoidRig
): BoneOrientationEntry[] {
  const fwd = rig.restForwardWorld.clone().normalize();
  if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, 1);
  const charLeft = rig.rigAdapter?.charLeftWorld.clone().normalize() ??
    new THREE.Vector3(0, 1, 0).cross(fwd).normalize();
  if (charLeft.lengthSq() < 1e-6) charLeft.set(1, 0, 0);

  const tmpPos = new THREE.Vector3();
  const tmpChildPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const scaleFlags: ScaleInspectionFlags = {
    hasNonUniformScale: false,
    hasNegativeScale: false,
    worldScale: [1, 1, 1],
  };

  // Pass 1: collect world axes and angles per slot
  const entries = DIAGNOSTIC_SLOTS_22.map((slot): BoneOrientationEntry => {
    const bone = rig.getBone(slot);
    if (!bone) {
      return {
        slot,
        boneName: null,
        present: false,
        restLocalQuat: [0, 0, 0, 1],
        restWorldQuat: [0, 0, 0, 1],
        localAxesWorld: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] },
        childSlot: null,
        angleLocalYToChildDeg: null,
        hingeAxisLocal: null,
        mirrorAxisDots: null,
        hasNonUniformScale: false,
        hasNegativeScale: false,
        worldScale: [1, 1, 1],
      };
    }

    const rest = rig.restPose.get(bone.name);
    const frame = rig.rigAdapter?.getSlotFrame(slot);
    const localQ = rest ? rest.localQuaternion : bone.quaternion;
    const worldQ = frame
      ? frame.boneRestWorldQuat.clone()
      : extractWorldRotationQuat(bone, tmpQuat, scaleFlags).clone();

    extractWorldRotationQuat(bone, tmpQuat, scaleFlags);

    const localXWorld = new THREE.Vector3(1, 0, 0).applyQuaternion(worldQ).normalize();
    const localYWorld = new THREE.Vector3(0, 1, 0).applyQuaternion(worldQ).normalize();
    const localZWorld = new THREE.Vector3(0, 0, 1).applyQuaternion(worldQ).normalize();

    const prefChild = DIAGNOSTIC_PREFERRED_CHILD[slot] ?? null;
    const childBone =
      (prefChild ? rig.getBone(prefChild) : undefined) ??
      (bone.children.find((c) => (c as THREE.Bone).isBone) as THREE.Bone | undefined);

    let angleLocalYToChildDeg: number | null = null;
    let resolvedChildSlot: string | null = prefChild && rig.getBone(prefChild) ? prefChild : null;

    if (childBone) {
      if (rest) tmpPos.copy(rest.worldPosition);
      else bone.getWorldPosition(tmpPos);
      const childRest = rig.restPose.get(childBone.name);
      if (childRest) tmpChildPos.copy(childRest.worldPosition);
      else childBone.getWorldPosition(tmpChildPos);

      const childDir = tmpChildPos.clone().sub(tmpPos);
      if (childDir.lengthSq() > 1e-7) {
        childDir.normalize();
        angleLocalYToChildDeg = angleBetweenDeg(localYWorld, childDir);
        if (!resolvedChildSlot) {
          resolvedChildSlot = rig.boneToSlot.get(childBone.name) ?? childBone.name;
        }
      }
    }

    let hingeAxisLocalVec: THREE.Vector3 | null = frame?.hingeAxisLocal
      ? frame.hingeAxisLocal.clone()
      : null;
    if (!hingeAxisLocalVec) {
      const hingeWorld = computeLimbPlaneHingeWorld(slot, rig.slots, fwd);
      if (hingeWorld) {
        hingeAxisLocalVec = hingeWorld
          .clone()
          .applyQuaternion(worldQ.clone().invert())
          .normalize();
      }
    }

    return {
      slot,
      boneName: bone.name,
      present: true,
      restLocalQuat: quatArr(localQ),
      restWorldQuat: quatArr(worldQ),
      localAxesWorld: {
        x: vec3Arr(localXWorld),
        y: vec3Arr(localYWorld),
        z: vec3Arr(localZWorld),
      },
      childSlot: resolvedChildSlot,
      angleLocalYToChildDeg,
      hingeAxisLocal: hingeAxisLocalVec ? vec3Arr(hingeAxisLocalVec) : null,
      mirrorAxisDots: null,
      hasNonUniformScale: frame?.hasNonUniformScale ?? scaleFlags.hasNonUniformScale,
      hasNegativeScale: frame?.hasNegativeScale ?? scaleFlags.hasNegativeScale,
      worldScale: [
        Number(scaleFlags.worldScale[0].toFixed(4)),
        Number(scaleFlags.worldScale[1].toFixed(4)),
        Number(scaleFlags.worldScale[2].toFixed(4)),
      ],
    };
  });

  // Pass 2: compute sagittal mirror dot products between Left* and Right* entries
  const bySlot = new Map(entries.map((e) => [e.slot, e]));
  for (const entry of entries) {
    if (!entry.present) continue;
    const oppSlot = getMirrorSlot(entry.slot);
    if (!oppSlot) continue;
    const opp = bySlot.get(oppSlot);
    if (!opp || !opp.present) continue;

    // Reflect Left axis across sagittal plane (charLeftWorld normal) when comparing Left <-> Right
    const leftEntry = entry.slot.startsWith('Left') ? entry : opp;
    const rightEntry = entry.slot.startsWith('Left') ? opp : entry;

    const lxR = reflectVectorAcrossPlane(new THREE.Vector3(...leftEntry.localAxesWorld.x), charLeft);
    const lyR = reflectVectorAcrossPlane(new THREE.Vector3(...leftEntry.localAxesWorld.y), charLeft);
    const lzR = reflectVectorAcrossPlane(new THREE.Vector3(...leftEntry.localAxesWorld.z), charLeft);

    const rx = new THREE.Vector3(...rightEntry.localAxesWorld.x);
    const ry = new THREE.Vector3(...rightEntry.localAxesWorld.y);
    const rz = new THREE.Vector3(...rightEntry.localAxesWorld.z);

    const xDot = Number(lxR.dot(rx).toFixed(4));
    const yDot = Number(lyR.dot(ry).toFixed(4));
    const zDot = Number(lzR.dot(rz).toFixed(4));

    entry.mirrorAxisDots = {
      counterpartSlot: oppSlot,
      xDot,
      yDot,
      zDot,
      isMirrored:
        Math.abs(xDot) > 0.9 &&
        Math.abs(yDot) > 0.9 &&
        Math.abs(zDot) > 0.9 &&
        yDot > 0.9,
    };
  }

  return entries;
}

let cachedMannequinEntries: BoneOrientationEntry[] | null = null;

export function getReferenceMannequinOrientationEntries(): BoneOrientationEntry[] {
  if (cachedMannequinEntries) return cachedMannequinEntries;
  const manRoot = createProceduralMannequin();
  const bones: THREE.Bone[] = [];
  manRoot.traverse((o) => {
    if ((o as THREE.Bone).isBone) bones.push(o as THREE.Bone);
  });
  const validation = validateRigBones(bones);
  const rig = buildHumanoidRig(manRoot, bones, validation.slotToBoneName);
  cachedMannequinEntries = collectBoneOrientationEntries(rig);
  return cachedMannequinEntries;
}

export function generateBoneOrientationDiagnostic(
  runtime: CharacterRuntime,
  rigName = runtime.debugInfo.sourceFileName
): BoneOrientationDiagnostic {
  const mannequinEntries = getReferenceMannequinOrientationEntries();
  const loadedEntries = collectBoneOrientationEntries(runtime.humanoidRig);
  const loadedBySlot = new Map(loadedEntries.map((e) => [e.slot, e]));

  let differingSlotCount = 0;
  let scaleAnomalyCount = 0;

  const sideBySide: BoneOrientationSideBySideRow[] = mannequinEntries.map((man) => {
    const loaded = loadedBySlot.get(man.slot) ?? {
      ...man,
      boneName: null,
      present: false,
    };

    const mismatchReasons: string[] = [];
    let maxAxisAngleDiffDeg = 0;

    if (!loaded.present) {
      mismatchReasons.push('Slot missing on loaded rig');
      maxAxisAngleDiffDeg = 180;
    } else {
      const dx = angleBetweenDeg(
        new THREE.Vector3(...man.localAxesWorld.x),
        new THREE.Vector3(...loaded.localAxesWorld.x)
      );
      const dy = angleBetweenDeg(
        new THREE.Vector3(...man.localAxesWorld.y),
        new THREE.Vector3(...loaded.localAxesWorld.y)
      );
      const dz = angleBetweenDeg(
        new THREE.Vector3(...man.localAxesWorld.z),
        new THREE.Vector3(...loaded.localAxesWorld.z)
      );
      maxAxisAngleDiffDeg = Number(Math.max(dx, dy, dz).toFixed(2));
      if (maxAxisAngleDiffDeg > 5.0) {
        mismatchReasons.push(
          `Axes rotated vs Mannequin (max ${maxAxisAngleDiffDeg.toFixed(1)}°)`
        );
      }
      if (
        man.angleLocalYToChildDeg !== null &&
        loaded.angleLocalYToChildDeg !== null &&
        Math.abs(man.angleLocalYToChildDeg - loaded.angleLocalYToChildDeg) > 10.0
      ) {
        mismatchReasons.push(
          `∠+Y→Child ${loaded.angleLocalYToChildDeg.toFixed(1)}° (Mannequin ${man.angleLocalYToChildDeg.toFixed(1)}°)`
        );
      }
      if (loaded.hasNonUniformScale) {
        mismatchReasons.push(
          `Non-uniform scale [${loaded.worldScale.join(', ')}]`
        );
      }
      if (loaded.hasNegativeScale) {
        mismatchReasons.push('Negative scale (det < 0)');
      }
    }

    if (loaded.hasNonUniformScale || loaded.hasNegativeScale) {
      scaleAnomalyCount++;
    }

    const differsFromMannequin =
      !loaded.present ||
      maxAxisAngleDiffDeg > 5.0 ||
      loaded.hasNonUniformScale ||
      loaded.hasNegativeScale;
    if (differsFromMannequin) differingSlotCount++;

    return {
      slot: man.slot,
      differsFromMannequin,
      maxAxisAngleDiffDeg,
      mismatchReasons,
      mannequin: man,
      loaded,
    };
  });

  return {
    rigName,
    differingSlotCount,
    totalComparedSlots: sideBySide.length,
    scaleAnomalyCount,
    mannequinEntries,
    loadedEntries,
    sideBySide,
  };
}

/**
 * Creates an offscreen CharacterRuntime equivalent to a Mixamo X Bot FBX import:
 * - Armature scaled at 0.01 (cm bone translations -> 1.75m world height)
 * - Every bone's local +Y points toward its child bone (angle ≈ 0°)
 * - Left and Right limbs have distinct Mixamo axial rolls / mirrored local axes
 * - Slight anatomical rest bend at knees & elbows (~4°)
 * - Real SkinnedMesh + Skeleton for full IK + FK verification
 */
export function createSyntheticMixamoXBotRuntime(): {
  runtime: CharacterRuntime;
  charData: CharacterData;
} {
  const rootGroup = new THREE.Group();
  rootGroup.name = 'CharacterRoot_XBotSynth';
  const characterRoot = new THREE.Group();
  characterRoot.name = 'XBot_CharacterRoot';
  rootGroup.add(characterRoot);

  const armature = new THREE.Group();
  armature.name = 'Armature';
  armature.scale.setScalar(0.01); // Classic Mixamo FBX cm->m scale
  characterRoot.add(armature);

  // Build desired rest pose in world meters first, then convert each bone to Mixamo local +Y-to-child orientation
  const bones: THREE.Bone[] = [];
  const slotToBone = new Map<string, THREE.Bone>();

  const targetWorldPos: Record<string, THREE.Vector3> = {
    Hips: new THREE.Vector3(0, 0.96, 0),
    Spine: new THREE.Vector3(0, 1.07, 0.005),
    Spine1: new THREE.Vector3(0, 1.21, -0.005),
    Spine2: new THREE.Vector3(0, 1.36, 0.005),
    Neck: new THREE.Vector3(0, 1.50, 0),
    Head: new THREE.Vector3(0, 1.60, 0.01),

    LeftShoulder: new THREE.Vector3(0.055, 1.465, 0),
    LeftArm: new THREE.Vector3(0.18, 1.465, 0),
    LeftForeArm: new THREE.Vector3(0.45, 1.465, -0.018), // subtle rest elbow bend (~4 deg)
    LeftHand: new THREE.Vector3(0.69, 1.465, 0.005),

    RightShoulder: new THREE.Vector3(-0.055, 1.465, 0),
    RightArm: new THREE.Vector3(-0.18, 1.465, 0),
    RightForeArm: new THREE.Vector3(-0.45, 1.465, -0.018),
    RightHand: new THREE.Vector3(-0.69, 1.465, 0.005),

    LeftUpLeg: new THREE.Vector3(0.095, 0.92, 0),
    LeftLeg: new THREE.Vector3(0.095, 0.50, 0.025), // subtle rest knee bend (~3.5 deg)
    LeftFoot: new THREE.Vector3(0.095, 0.09, -0.005),
    LeftToeBase: new THREE.Vector3(0.095, 0.02, 0.11),

    RightUpLeg: new THREE.Vector3(-0.095, 0.92, 0),
    RightLeg: new THREE.Vector3(-0.095, 0.50, 0.025),
    RightFoot: new THREE.Vector3(-0.095, 0.09, -0.005),
    RightToeBase: new THREE.Vector3(-0.095, 0.02, 0.11),
  };

  // Mixamo world orientations: bone +Y aims toward child, with realistic Mixamo axial rolls!
  const desiredBoneWorldQuat: Record<string, THREE.Quaternion> = {};
  const aimY = (yDir: THREE.Vector3, zHint: THREE.Vector3, rollDeg = 0): THREE.Quaternion => {
    const y = yDir.clone().normalize();
    const x = new THREE.Vector3().crossVectors(y, zHint).normalize();
    const z = new THREE.Vector3().crossVectors(x, y).normalize();
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    if (Math.abs(rollDeg) > 1e-4) {
      q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(rollDeg)));
    }
    return q.normalize();
  };

  const dirBetween = (a: string, b: string) =>
    targetWorldPos[b].clone().sub(targetWorldPos[a]).normalize();

  desiredBoneWorldQuat.Hips = aimY(dirBetween('Hips', 'Spine'), new THREE.Vector3(0, 0, 1), 0);
  desiredBoneWorldQuat.Spine = aimY(dirBetween('Spine', 'Spine1'), new THREE.Vector3(0, 0, 1), 2);
  desiredBoneWorldQuat.Spine1 = aimY(dirBetween('Spine1', 'Spine2'), new THREE.Vector3(0, 0, 1), -2);
  desiredBoneWorldQuat.Spine2 = aimY(dirBetween('Spine2', 'Neck'), new THREE.Vector3(0, 0, 1), 1);
  desiredBoneWorldQuat.Neck = aimY(dirBetween('Neck', 'Head'), new THREE.Vector3(0, 0, 1), 0);
  desiredBoneWorldQuat.Head = aimY(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), 0);

  // Mixamo Left/Right arm bones have +Y toward hand AND ~85°/-90° rolled X/Z (palms down/back)
  desiredBoneWorldQuat.LeftShoulder = aimY(dirBetween('LeftShoulder', 'LeftArm'), new THREE.Vector3(0, 1, 0), 15);
  desiredBoneWorldQuat.LeftArm = aimY(dirBetween('LeftArm', 'LeftForeArm'), new THREE.Vector3(0, 0, -1), 85);
  desiredBoneWorldQuat.LeftForeArm = aimY(dirBetween('LeftForeArm', 'LeftHand'), new THREE.Vector3(0, 0, -1), 88);
  desiredBoneWorldQuat.LeftHand = aimY(dirBetween('LeftForeArm', 'LeftHand'), new THREE.Vector3(0, 1, 0), 12);

  desiredBoneWorldQuat.RightShoulder = aimY(dirBetween('RightShoulder', 'RightArm'), new THREE.Vector3(0, 1, 0), -15);
  desiredBoneWorldQuat.RightArm = aimY(dirBetween('RightArm', 'RightForeArm'), new THREE.Vector3(0, 0, 1), -85);
  desiredBoneWorldQuat.RightForeArm = aimY(dirBetween('RightForeArm', 'RightHand'), new THREE.Vector3(0, 0, 1), -88);
  desiredBoneWorldQuat.RightHand = aimY(dirBetween('RightForeArm', 'RightHand'), new THREE.Vector3(0, 1, 0), -12);

  // Mixamo Legs have +Y downward toward knee/foot and Z flipped backward (-Z) with asymmetric L/R roll!
  desiredBoneWorldQuat.LeftUpLeg = aimY(dirBetween('LeftUpLeg', 'LeftLeg'), new THREE.Vector3(0, 0, -1), 8);
  desiredBoneWorldQuat.LeftLeg = aimY(dirBetween('LeftLeg', 'LeftFoot'), new THREE.Vector3(0, 0, -1), 5);
  desiredBoneWorldQuat.LeftFoot = aimY(dirBetween('LeftFoot', 'LeftToeBase'), new THREE.Vector3(0, 1, 0), 0);
  desiredBoneWorldQuat.LeftToeBase = aimY(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), 0);

  desiredBoneWorldQuat.RightUpLeg = aimY(dirBetween('RightUpLeg', 'RightLeg'), new THREE.Vector3(0, 0, -1), -8);
  desiredBoneWorldQuat.RightLeg = aimY(dirBetween('RightLeg', 'RightFoot'), new THREE.Vector3(0, 0, -1), -5);
  desiredBoneWorldQuat.RightFoot = aimY(dirBetween('RightFoot', 'RightToeBase'), new THREE.Vector3(0, 1, 0), 0);
  desiredBoneWorldQuat.RightToeBase = aimY(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), 0);

  const hierarchy: Array<[string, string | null]> = [
    ['Hips', null],
    ['Spine', 'Hips'],
    ['Spine1', 'Spine'],
    ['Spine2', 'Spine1'],
    ['Neck', 'Spine2'],
    ['Head', 'Neck'],
    ['LeftShoulder', 'Spine2'],
    ['LeftArm', 'LeftShoulder'],
    ['LeftForeArm', 'LeftArm'],
    ['LeftHand', 'LeftForeArm'],
    ['RightShoulder', 'Spine2'],
    ['RightArm', 'RightShoulder'],
    ['RightForeArm', 'RightArm'],
    ['RightHand', 'RightForeArm'],
    ['LeftUpLeg', 'Hips'],
    ['LeftLeg', 'LeftUpLeg'],
    ['LeftFoot', 'LeftLeg'],
    ['LeftToeBase', 'LeftFoot'],
    ['RightUpLeg', 'Hips'],
    ['RightLeg', 'RightUpLeg'],
    ['RightFoot', 'RightLeg'],
    ['RightToeBase', 'RightFoot'],
  ];

  rootGroup.updateMatrixWorld(true);
  for (const [slot, parentSlot] of hierarchy) {
    const bone = new THREE.Bone();
    bone.name = XBOT_MIXAMO_BONE_MAP[slot as keyof typeof XBOT_MIXAMO_BONE_MAP] ?? `mixamorig${slot}`;
    const parentObj: THREE.Object3D = parentSlot ? slotToBone.get(parentSlot)! : armature;
    parentObj.add(bone);
    parentObj.updateMatrixWorld(true);

    const localPos = targetWorldPos[slot].clone();
    parentObj.worldToLocal(localPos);
    bone.position.copy(localPos);

    const parentWorldQ = new THREE.Quaternion();
    extractWorldRotationQuat(parentObj, parentWorldQ);
    bone.quaternion.copy(parentWorldQ.invert().multiply(desiredBoneWorldQuat[slot])).normalize();
    bone.updateMatrixWorld(true);

    bones.push(bone);
    slotToBone.set(slot, bone);
  }

  rootGroup.updateMatrixWorld(true);

  // Build simple rigid-bound SkinnedMesh capsules for each bone so skeleton + skinning tests work
  const segGeos: THREE.BufferGeometry[] = [];
  bones.forEach((b, bIdx) => {
    const g = new THREE.BoxGeometry(8, 8, 8).toNonIndexed();
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    }
    const wp = b.getWorldPosition(new THREE.Vector3()).multiplyScalar(100);
    g.translate(wp.x, wp.y, wp.z);
    const cnt = g.attributes.position.count;
    const si = new Uint16Array(cnt * 4);
    const sw = new Float32Array(cnt * 4);
    for (let i = 0; i < cnt; i++) {
      si[i * 4] = bIdx;
      sw[i * 4] = 1;
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    segGeos.push(g);
  });
  const merged = mergeGeometries(segGeos, false);
  segGeos.forEach((g) => g.dispose());
  const mesh = new THREE.SkinnedMesh(merged, new THREE.MeshStandardMaterial());
  mesh.name = 'XBot_Body';
  const skeleton = new THREE.Skeleton(bones);
  armature.add(mesh);
  mesh.bind(skeleton);

  const rigValidation = validateRigBones(bones);
  const humanoidRig = buildHumanoidRig(characterRoot, bones, rigValidation.slotToBoneName);
  const bonesByName = new Map<string, THREE.Bone>(bones.map((b) => [b.name, b]));
  const slotBones = new Map<string, THREE.Bone>(Object.entries(humanoidRig.slots));

  const restPose = new Map<
    string,
    {
      quaternion: THREE.Quaternion;
      position: THREE.Vector3;
      scale: THREE.Vector3;
      worldPosition: THREE.Vector3;
      worldQuaternion: THREE.Quaternion;
    }
  >();
  for (const [k, v] of humanoidRig.restPose) {
    restPose.set(k, {
      quaternion: v.localQuaternion.clone(),
      position: v.localPosition.clone(),
      scale: v.localScale.clone(),
      worldPosition: v.worldPosition.clone(),
      worldQuaternion: v.worldQuaternion.clone(),
    });
  }

  const lFootY = humanoidRig.getBone('LeftFoot')?.getWorldPosition(new THREE.Vector3()).y ?? 0.09;
  const rFootY = humanoidRig.getBone('RightFoot')?.getWorldPosition(new THREE.Vector3()).y ?? 0.09;
  const lToeY = humanoidRig.getBone('LeftToeBase')?.getWorldPosition(new THREE.Vector3()).y ?? 0.02;
  const rToeY = humanoidRig.getBone('RightToeBase')?.getWorldPosition(new THREE.Vector3()).y ?? 0.02;

  const emptyTargets: Record<IKTargetKey, [number, number, number]> = {
    hips: [0, 0.96, 0],
    chest: [0, 1.36, 0],
    head: [0, 1.6, 0.55],
    leftHand: [0.69, 1.465, 0.005],
    rightHand: [-0.69, 1.465, 0.005],
    leftFoot: [0.095, 0.09, -0.005],
    rightFoot: [-0.095, 0.09, -0.005],
    leftElbowPole: [0.45, 1.465, -0.36],
    rightElbowPole: [-0.45, 1.465, -0.36],
    leftKneePole: [0.095, 0.5, 0.37],
    rightKneePole: [-0.095, 0.5, 0.37],
  };

  const runtime: CharacterRuntime = {
    id: 'synthetic_xbot',
    rootGroup,
    characterRoot,
    modelRoot: armature,
    bonesByName,
    slotBones,
    humanoidRig,
    debugInfo: {
      sourceFileName: 'XBot_Mixamo_Synth.fbx',
      loaderUsed: 'FBXLoader',
      skinnedMeshCount: 1,
      skeletonCount: 1,
      armatureScale: [0.01, 0.01, 0.01],
      hipsWorldPos: [0, 0.96, 0],
      characterRootScale: 1,
      rawModelHeight: 175,
      animationClipsFound: [],
    },
    restPose,
    originalMaterials: new Map(),
    meshes: [mesh],
    skeletonHelper: null,
    jointHandlesGroup: new THREE.Group(),
    jointHandleMeshes: new Map(),
    ikHandlesRoot: new THREE.Group(),
    ikHandleMeshes: new Map(),
    poleLines: new Map(),
    footToeBoxes: new Map(),
    rootHandleGroup: new THREE.Group(),
    rootHandleMesh: new THREE.Mesh(),
    fingerCurlMeshes: new Map(),
    fingerTipLines: new Map(),
    handSpreadMeshes: new Map(),
    handSpreadTethers: new Map(),
    palmBoxMeshes: new Map(),
    palmBoneMeshes: new Map(),
    boundsDirty: false,
    restFootClearance: {
      leftAnkleY: lFootY,
      leftToeY: lToeY,
      rightAnkleY: rFootY,
      rightToeY: rToeY,
    },
    comIndicatorGroup: new THREE.Group(),
    comDotMesh: new THREE.Mesh(),
    comPlumbLine: new THREE.Line(),
    supportPolyLine: new THREE.LineLoop(),
    hoveredBoneName: null,
    skinWeightHighlightBindings: [],
  };

  const charData: CharacterData = {
    id: 'synthetic_xbot',
    name: 'XBot Mixamo (Synth)',
    visible: true,
    sourceType: 'fbx',
    rig: rigValidation,
    ik: {
      enabled: true,
      limbBlend: { leftArm: 1, rightArm: 1, leftLeg: 1, rightLeg: 1 },
      pinned: { leftHand: false, rightHand: false, leftFoot: true, rightFoot: true },
      targets: emptyTargets,
      effectorRotations: {
        leftHand: [0, 0, 0, 1],
        rightHand: [0, 0, 0, 1],
        leftFoot: [0, 0, 0, 1],
        rightFoot: [0, 0, 0, 1],
      },
      spineAdjust: { bend: 0, twist: 0, lean: 0 },
      spineStiffness: 0.35,
      hipsFollow: 0.5,
      floorContact: true,
    },
    proportions: {
      height: 1,
      headSize: 1,
      shoulderWidth: 1,
      armLength: 1,
      legLength: 1,
      torsoLength: 1,
    },
    clayOverride: false,
    clayColor: '#d5d0c8',
    clayRoughness: 0.62,
    hands: {
      left: {
        curl: { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 },
        spread: { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 },
      },
      right: {
        curl: { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 },
        spread: { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 },
      },
    },
    rootPosition: [0, 0, 0],
    rootRotation: [0, 0, 0, 1],
    boneRotations: {},
    hipsPosition: [0, 96, 0],
  };

  return { runtime, charData };
}

/**
 * Generates the comprehensive `rig_debug_report.json` payload covering:
 * - Model / scene graph (depth <= 12), wrapper & armature world scales, clips & mixer state
 * - Skeleton / bones, bindMatrices, boneInverses, rest vs live deltas, object-identity checks (===)
 * - Mapping tables & active figurestudio.bonemap JSON
 * - Skin weight & skinIndex distribution / NaN / bounding-box checks
 * - Runtime flags & state-overwrite audit + live FK self-test
 */
export function generateRigDebugReport(
  runtime: CharacterRuntime,
  char: CharacterData,
  liveFKTest?: LiveFKTestReport | null
) {
  runtime.rootGroup.updateMatrixWorld(true);

  const skinnedMeshes = collectSkinnedMeshes(runtime.characterRoot);

  // Count duplicate bone names in characterRoot hierarchy
  const boneNameCounts = new Map<string, number>();
  runtime.characterRoot.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) {
      boneNameCounts.set(obj.name, (boneNameCounts.get(obj.name) ?? 0) + 1);
    }
  });

  // Find armature object for world scale
  let armatureObj: THREE.Object3D | null = null;
  runtime.characterRoot.traverse((child) => {
    if (!armatureObj && child !== runtime.characterRoot) {
      const isArm =
        /armature|mixamo|rig|skeleton|root/i.test(child.name) ||
        child.children.some((c) => (c as THREE.Bone).isBone);
      if (isArm) armatureObj = child;
    }
  });

  const charRootWorldScale = new THREE.Vector3();
  runtime.characterRoot.getWorldScale(charRootWorldScale);
  const armatureWorldScale = new THREE.Vector3(1, 1, 1);
  if (armatureObj) (armatureObj as THREE.Object3D).getWorldScale(armatureWorldScale);

  const skinnedMeshesWorldScale = skinnedMeshes.map((sm) => {
    const ws = new THREE.Vector3();
    sm.getWorldScale(ws);
    return {
      name: sm.name || '(unnamed)',
      uuid: sm.uuid,
      localScale: vec3Arr(sm.scale),
      worldScale: vec3Arr(ws),
    };
  });

  // Collect Skeleton / Bones reports
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const tmpRestInv = new THREE.Quaternion();
  const tmpDeltaQ = new THREE.Quaternion();

  const skinnedMeshReports = skinnedMeshes.map((sm) => {
    const skel = sm.skeleton;
    const posAttr = sm.geometry.getAttribute('position');
    const skinIdxAttr = sm.geometry.getAttribute('skinIndex');
    const skinWeightAttr = sm.geometry.getAttribute('skinWeight');
    const matSummary = Array.isArray(sm.material)
      ? sm.material.map((m) => ({
          type: m.type,
          name: m.name,
          transparent: m.transparent,
          opacity: m.opacity,
          visible: m.visible,
        }))
      : {
          type: sm.material.type,
          name: sm.material.name,
          transparent: sm.material.transparent,
          opacity: sm.material.opacity,
          visible: sm.material.visible,
        };

    const bones = skel
      ? skel.bones.map((b, index) => {
          b.getWorldPosition(tmpPos);
          b.getWorldQuaternion(tmpQuat);
          b.getWorldScale(tmpScale);
          const rest = runtime.humanoidRig.restPose.get(b.name) ?? runtime.restPose.get(b.name);

          let storedRest: Record<string, unknown> | null = null;
          let deltaFromRest: Record<string, unknown> | null = null;
          if (rest) {
            const restLocalQ =
              'localQuaternion' in rest ? rest.localQuaternion : rest.quaternion;
            const restLocalP =
              'localPosition' in rest ? rest.localPosition : rest.position;
            const restLocalS = 'localScale' in rest ? rest.localScale : rest.scale;

            tmpRestInv.copy(restLocalQ).invert();
            tmpDeltaQ.copy(tmpRestInv).multiply(b.quaternion).normalize();
            const dot = THREE.MathUtils.clamp(Math.abs(tmpDeltaQ.w), 0, 1);
            const rotAngleDeg = THREE.MathUtils.radToDeg(2 * Math.acos(dot));

            storedRest = {
              localPosition: vec3Arr(restLocalP),
              localQuaternion: quatArr(restLocalQ),
              localScale: vec3Arr(restLocalS),
              worldPosition: vec3Arr(rest.worldPosition),
              worldQuaternion: quatArr(rest.worldQuaternion),
            };
            deltaFromRest = {
              positionDelta: vec3Arr(b.position.clone().sub(restLocalP)),
              scaleDelta: vec3Arr(b.scale.clone().sub(restLocalS)),
              quaternionDelta: quatArr(tmpDeltaQ),
              rotationAngleDeg: Number(rotAngleDeg.toFixed(4)),
            };
          }

          return {
            index,
            name: b.name,
            uuid: b.uuid,
            parentName: b.parent ? b.parent.name || b.parent.type : null,
            localPosition: vec3Arr(b.position),
            localQuaternion: quatArr(b.quaternion),
            localScale: vec3Arr(b.scale),
            worldPosition: vec3Arr(tmpPos),
            worldQuaternion: quatArr(tmpQuat),
            worldScale: vec3Arr(tmpScale),
            boneInverse: skel.boneInverses[index]
              ? roundArr(Array.from(skel.boneInverses[index].elements), 6)
              : null,
            restPose: storedRest,
            deltaFromRest,
          };
        })
      : [];

    return {
      name: sm.name || '(unnamed)',
      uuid: sm.uuid,
      vertexCount: posAttr?.count ?? 0,
      bindMode: sm.bindMode,
      bindMatrix: roundArr(Array.from(sm.bindMatrix.elements), 6),
      bindMatrixInverse: roundArr(Array.from(sm.bindMatrixInverse.elements), 6),
      skeletonUuid: skel?.uuid ?? null,
      skeletonBonesLength: skel?.bones.length ?? 0,
      skinIndex: {
        exists: Boolean(skinIdxAttr),
        itemSize: skinIdxAttr?.itemSize ?? 0,
        count: skinIdxAttr?.count ?? 0,
      },
      skinWeight: {
        exists: Boolean(skinWeightAttr),
        itemSize: skinWeightAttr?.itemSize ?? 0,
        count: skinWeightAttr?.count ?? 0,
      },
      material: matSummary,
      bones,
    };
  });

  // Per-slot object identity check (===)
  const slotIdentityCheck = ALL_MIXAMO_SLOTS.map((slot) => {
    const mappedName = char.rig.slotToBoneName[slot] ?? null;
    const humanoidBone = runtime.humanoidRig.getBone(slot);
    const appRotatingBone = mappedName ? runtime.bonesByName.get(mappedName) : undefined;

    let skelBone: THREE.Bone | undefined;
    let skelIdx = -1;
    let skelMeshName: string | null = null;
    for (const sm of skinnedMeshes) {
      if (!sm.skeleton) continue;
      const found = mappedName ? sm.skeleton.getBoneByName(mappedName) : undefined;
      if (found) {
        skelBone = found;
        skelIdx = sm.skeleton.bones.indexOf(found);
        skelMeshName = sm.name || sm.uuid;
        break;
      }
    }

    const skeletonBoneEqualsHumanoidRig = Boolean(
      skelBone && humanoidBone && skelBone === humanoidBone
    );
    const skeletonBoneEqualsAppRotatingBone = Boolean(
      skelBone && appRotatingBone && skelBone === appRotatingBone
    );
    const humanoidRigEqualsAppRotatingBone = Boolean(
      humanoidBone && appRotatingBone && humanoidBone === appRotatingBone
    );

    return {
      slot,
      required: (MIXAMO_REQUIRED_BONES as readonly string[]).includes(slot),
      mappedBoneName: mappedName,
      skinnedMeshChecked: skelMeshName,
      skeletonBoneIndex: skelIdx,
      skeletonBoneUuid: skelBone?.uuid ?? null,
      humanoidRigBoneUuid: humanoidBone?.uuid ?? null,
      appRotatingBoneUuid: appRotatingBone?.uuid ?? null,
      skeletonBoneEqualsHumanoidRig,
      skeletonBoneEqualsAppRotatingBone,
      humanoidRigEqualsAppRotatingBone,
      allThreeSameObject:
        skeletonBoneEqualsHumanoidRig && skeletonBoneEqualsAppRotatingBone,
      duplicateNameCountInHierarchy: mappedName ? boneNameCounts.get(mappedName) ?? 0 : 0,
    };
  });

  // Mapping section
  const primarySkel = skinnedMeshes[0]?.skeleton;
  const matchedBoneNames = new Set(Object.values(char.rig.slotToBoneName).filter(Boolean));
  const slotTable = ALL_MIXAMO_SLOTS.map((slot) => {
    const boneName = char.rig.slotToBoneName[slot] ?? null;
    const bone = boneName ? runtime.bonesByName.get(boneName) : undefined;
    const skelIdx =
      primarySkel && bone ? primarySkel.bones.indexOf(bone) : -1;
    return {
      slot,
      required: (MIXAMO_REQUIRED_BONES as readonly string[]).includes(slot),
      boneName,
      boneUuid: bone?.uuid ?? null,
      skeletonBoneIndex: skelIdx,
    };
  });

  const unmatchedRequiredSlots = MIXAMO_REQUIRED_BONES.filter(
    (slot) => !char.rig.slotToBoneName[slot]
  );

  const unmatchedSkeletonBones: Array<{
    meshName: string;
    index: number;
    boneName: string;
    uuid: string;
  }> = [];
  const seenUnmatchedUuid = new Set<string>();
  for (const sm of skinnedMeshes) {
    if (!sm.skeleton) continue;
    sm.skeleton.bones.forEach((b, idx) => {
      if (!matchedBoneNames.has(b.name) && !seenUnmatchedUuid.has(b.uuid)) {
        seenUnmatchedUuid.add(b.uuid);
        unmatchedSkeletonBones.push({
          meshName: sm.name || sm.uuid,
          index: idx,
          boneName: b.name,
          uuid: b.uuid,
        });
      }
    });
  }

  // Skin weights check per SkinnedMesh
  const skinWeightsCheck = skinnedMeshes.map((sm) => {
    const skel = sm.skeleton;
    const bonesLen = skel?.bones.length ?? 0;
    const posAttr = sm.geometry.getAttribute('position');
    const skinIdxAttr = sm.geometry.getAttribute('skinIndex');
    const skinWeightAttr = sm.geometry.getAttribute('skinWeight');
    const vertCount = posAttr?.count ?? 0;

    const boneVertCount = new Int32Array(bonesLen);
    const boneWeightSum = new Float64Array(bonesLen);
    let verticesTotalWeightNotApprox1 = 0;
    let verticesWithNaNWeights = 0;
    let minIdx = Infinity;
    let maxIdx = -Infinity;
    let outOfRangeIndicesCount = 0;

    if (skinIdxAttr && skinWeightAttr && vertCount > 0) {
      const itemSize = Math.min(skinIdxAttr.itemSize, skinWeightAttr.itemSize, 4);
      for (let v = 0; v < vertCount; v++) {
        let totalW = 0;
        let vertHasNaN = false;
        const seenBoneInVert = new Set<number>();

        for (let k = 0; k < itemSize; k++) {
          const bIdx =
            k === 0
              ? skinIdxAttr.getX(v)
              : k === 1
                ? skinIdxAttr.getY(v)
                : k === 2
                  ? skinIdxAttr.getZ(v)
                  : skinIdxAttr.getW(v);
          const w =
            k === 0
              ? skinWeightAttr.getX(v)
              : k === 1
                ? skinWeightAttr.getY(v)
                : k === 2
                  ? skinWeightAttr.getZ(v)
                  : skinWeightAttr.getW(v);

          if (!Number.isFinite(w)) {
            vertHasNaN = true;
            continue;
          }
          totalW += w;

          if (bIdx < minIdx) minIdx = bIdx;
          if (bIdx > maxIdx) maxIdx = bIdx;
          if (w > 0 && (bIdx < 0 || bIdx >= bonesLen || !Number.isInteger(bIdx))) {
            outOfRangeIndicesCount++;
          } else if (w > 0 && bIdx >= 0 && bIdx < bonesLen) {
            boneWeightSum[bIdx] += w;
            if (!seenBoneInVert.has(bIdx)) {
              seenBoneInVert.add(bIdx);
              boneVertCount[bIdx]++;
            }
          }
        }

        if (vertHasNaN) verticesWithNaNWeights++;
        if (Math.abs(totalW - 1) > 0.01) verticesTotalWeightNotApprox1++;
      }
    }

    const perBone = Array.from({ length: bonesLen }, (_, i) => ({
      boneIndex: i,
      boneName: skel.bones[i]?.name ?? '(missing)',
      verticesInfluenced: boneVertCount[i],
      weightSum: Number(boneWeightSum[i].toFixed(3)),
    }));

    const top10Bones = [...perBone]
      .sort((a, b) => b.verticesInfluenced - a.verticesInfluenced)
      .slice(0, 10);
    const zeroVertexBones = perBone.filter((b) => b.verticesInfluenced === 0);

    if (!sm.geometry.boundingBox) sm.geometry.computeBoundingBox();
    const rawBox = sm.geometry.boundingBox;
    const rawSize = rawBox ? rawBox.getSize(new THREE.Vector3()) : new THREE.Vector3();
    const worldBox = new THREE.Box3().setFromObject(sm);
    const worldSize = worldBox.getSize(new THREE.Vector3());

    return {
      meshName: sm.name || '(unnamed)',
      meshUuid: sm.uuid,
      vertexCount: vertCount,
      skeletonBonesLength: bonesLen,
      top10InfluencedBones: top10Bones,
      zeroVertexBonesCount: zeroVertexBones.length,
      zeroVertexBones,
      verticesTotalWeightNotApprox1,
      verticesWithNaNWeights,
      skinIndexMin: Number.isFinite(minIdx) ? minIdx : null,
      skinIndexMax: Number.isFinite(maxIdx) ? maxIdx : null,
      outOfRangeIndicesCount,
      hasOutOfRangeSkinIndex: outOfRangeIndicesCount > 0,
      worldBoundingBox: {
        min: vec3Arr(worldBox.min),
        max: vec3Arr(worldBox.max),
        size: vec3Arr(worldSize),
      },
      rawGeometryBoundingBox: rawBox
        ? {
            min: vec3Arr(rawBox.min),
            max: vec3Arr(rawBox.max),
            size: vec3Arr(rawSize),
          }
        : null,
    };
  });

  // Runtime state audit
  const meshVisibilityFlags = runtime.meshes.map((m) => ({
    name: m.name || m.uuid,
    isSkinnedMesh: Boolean((m as THREE.SkinnedMesh).isSkinnedMesh),
    visible: m.visible,
    frustumCulled: m.frustumCulled,
    matrixAutoUpdate: m.matrixAutoUpdate,
    matrixWorldAutoUpdate: m.matrixWorldAutoUpdate,
  }));

  const boneMatrixAutoUpdateFalse: Array<{
    name: string;
    uuid: string;
    visible: boolean;
    matrixAutoUpdate: boolean;
    matrixWorldAutoUpdate: boolean;
  }> = [];
  for (const b of runtime.bonesByName.values()) {
    if (!b.matrixAutoUpdate || !b.matrixWorldAutoUpdate || !b.visible) {
      boneMatrixAutoUpdateFalse.push({
        name: b.name,
        uuid: b.uuid,
        visible: b.visible,
        matrixAutoUpdate: b.matrixAutoUpdate,
        matrixWorldAutoUpdate: b.matrixWorldAutoUpdate,
      });
    }
  }

  return {
    schema: 'figurestudio.rig_debug_report',
    version: 1,
    generatedAt: new Date().toISOString(),
    modelScene: {
      fileName: runtime.debugInfo.sourceFileName,
      loaderUsed: runtime.debugInfo.loaderUsed,
      threeVersion: THREE.REVISION,
      characterRootTransform: {
        localPosition: vec3Arr(runtime.characterRoot.position),
        localQuaternion: quatArr(runtime.characterRoot.quaternion),
        localScale: vec3Arr(runtime.characterRoot.scale),
        worldScale: vec3Arr(charRootWorldScale),
      },
      rootGroupTransform: {
        localPosition: vec3Arr(runtime.rootGroup.position),
        localQuaternion: quatArr(runtime.rootGroup.quaternion),
        localScale: vec3Arr(runtime.rootGroup.scale),
      },
      armatureScale: runtime.debugInfo.armatureScale,
      armatureWorldScale: vec3Arr(armatureWorldScale),
      skinnedMeshesWorldScale,
      rawModelHeight: runtime.debugInfo.rawModelHeight,
      animationClipsFound: runtime.debugInfo.animationClipsFound,
      animationMixer: {
        exists: false,
        running: false,
        note: 'No AnimationMixer exists in the app; imported AnimationClips are stripped during normalizeImportedModel().',
      },
      sceneGraphTree: buildSceneGraphTree(runtime.characterRoot, 0, 12),
    },
    skeletonAndBones: {
      skinnedMeshCount: skinnedMeshes.length,
      skeletonCount: new Set(skinnedMeshes.map((m) => m.skeleton).filter(Boolean)).size,
      skinnedMeshes: skinnedMeshReports,
      slotIdentityCheck,
    },
    mapping: {
      rigStatus: char.rig.status,
      requiredMatched: char.rig.requiredMatched,
      requiredTotal: char.rig.requiredTotal,
      hasFingers: char.rig.hasFingers,
      slotTable,
      unmatchedRequiredSlots,
      unmatchedSkeletonBones,
      activeBoneMap: {
        schema: 'figurestudio.bonemap',
        version: 1,
        mapping: { ...char.rig.slotToBoneName },
      },
    },
    skinWeightsCheck,
    runtimeState: {
      skeletonUpdateNotes:
        'Three.js WebGLRenderer automatically calls skeleton.update() each frame for every visible SkinnedMesh rendered in the pass. Runtime matrices require matrixAutoUpdate=true and matrixWorldAutoUpdate=true on bones and parent groups.',
      meshVisibilityFlags,
      boneMatrixAutoUpdateAnomalies: boneMatrixAutoUpdateFalse,
      ikState: {
        enabled: char.ik.enabled,
        limbBlend: char.ik.limbBlend,
        pinned: char.ik.pinned,
      },
      functionsWritingBoneTransforms: [
        {
          fn: 'SceneManager.handleTransformObjectChange (sel.kind === "bone")',
          when: 'Fires during TransformControls Gizmo drag on a selected bone.',
        },
        {
          fn: 'SceneManager.handleTransformObjectChange (sel.kind === "ik") -> solveCharacterIK / solveHeadLookAtIK',
          when: 'Fires during TransformControls Gizmo drag on an IK target handle.',
        },
        {
          fn: 'SceneManager.syncAllCharactersState -> applyCharacterProportions / applyHandPoseToSkeleton / solveCharacterIK',
          when: 'Fires when toggling IK, pinning targets, changing proportions/hands, toggling handles, undo/redo, or restoring scene.',
        },
        {
          fn: 'SceneManager.applySpineSliders -> applySpineAdjust + solveCharacterIK',
          when: 'Fires when moving Spine Bend/Twist/Lean sliders.',
        },
        {
          fn: 'poseService.resetCharacterPose / resetBoneOrLimb / mirrorFullPose / mirrorBoneLive / applyPoseJSONToRuntime / restoreBoneTransforms',
          when: 'Fires on explicit Reset Pose, Mirror, Pose JSON load, or Undo/Redo.',
        },
      ],
      zustandRenderOverwriteCheck: {
        overwritesEveryRender: false,
        note: 'React components only read char.boneRotations for UI display; Three.js bone objects are mutated directly via SceneManager and only synced back to Zustand in commitActiveDragToStore() / snapshotBoneTransforms().',
      },
    },
    boneOrientationDiagnostics: generateBoneOrientationDiagnostic(runtime),
    scaleAnomalies: runtime.humanoidRig.rigAdapter?.scaleAnomalies ?? [],
    liveFKTest: liveFKTest ?? null,
  };
}

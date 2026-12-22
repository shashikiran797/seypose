import * as THREE from 'three';
import { createRigAdapter } from './rigAdapter';
import type {
  BoneRestTransform,
  CharacterProportions,
  HumanoidRig,
  IKLimb,
  LimbSegmentLengths,
  RigValidationInfo,
} from './types';

/**
 * Required Mixamo humanoid skeleton slots for IK.
 * Fingers, toes, and HeadTop_End are optional and MUST NOT block IK.
 */
export const MIXAMO_REQUIRED_BONES = [
  'Hips',
  'Spine',
  'Spine1',
  'Spine2',
  'Neck',
  'Head',
  'LeftShoulder',
  'LeftArm',
  'LeftForeArm',
  'LeftHand',
  'RightShoulder',
  'RightArm',
  'RightForeArm',
  'RightHand',
  'LeftUpLeg',
  'LeftLeg',
  'LeftFoot',
  'RightUpLeg',
  'RightLeg',
  'RightFoot',
] as const;

export const MIXAMO_CORE_BONES = [
  ...MIXAMO_REQUIRED_BONES,
  'LeftToeBase',
  'RightToeBase',
] as const;

export const MIXAMO_FINGER_BONES = [
  'LeftHandThumb1',
  'LeftHandThumb2',
  'LeftHandThumb3',
  'LeftHandIndex1',
  'LeftHandIndex2',
  'LeftHandIndex3',
  'LeftHandMiddle1',
  'LeftHandMiddle2',
  'LeftHandMiddle3',
  'LeftHandRing1',
  'LeftHandRing2',
  'LeftHandRing3',
  'LeftHandPinky1',
  'LeftHandPinky2',
  'LeftHandPinky3',
  'RightHandThumb1',
  'RightHandThumb2',
  'RightHandThumb3',
  'RightHandIndex1',
  'RightHandIndex2',
  'RightHandIndex3',
  'RightHandMiddle1',
  'RightHandMiddle2',
  'RightHandMiddle3',
  'RightHandRing1',
  'RightHandRing2',
  'RightHandRing3',
  'RightHandPinky1',
  'RightHandPinky2',
  'RightHandPinky3',
] as const;

export const MIXAMO_OPTIONAL_END_BONES = ['HeadTop_End'] as const;

export const ALL_MIXAMO_SLOTS = [
  ...MIXAMO_CORE_BONES,
  ...MIXAMO_FINGER_BONES,
] as const;

export type MixamoSlot = (typeof ALL_MIXAMO_SLOTS)[number];

/**
 * Built-in ground truth X Bot / Mixamo bone map (after Three.js FBXLoader colon stripping).
 */
export const XBOT_MIXAMO_BONE_MAP: Record<MixamoSlot, string> = {
  Hips: 'mixamorigHips',
  Spine: 'mixamorigSpine',
  Spine1: 'mixamorigSpine1',
  Spine2: 'mixamorigSpine2',
  Neck: 'mixamorigNeck',
  Head: 'mixamorigHead',
  RightShoulder: 'mixamorigRightShoulder',
  RightArm: 'mixamorigRightArm',
  RightForeArm: 'mixamorigRightForeArm',
  RightHand: 'mixamorigRightHand',
  RightHandThumb1: 'mixamorigRightHandThumb1',
  RightHandThumb2: 'mixamorigRightHandThumb2',
  RightHandThumb3: 'mixamorigRightHandThumb3',
  RightHandIndex1: 'mixamorigRightHandIndex1',
  RightHandIndex2: 'mixamorigRightHandIndex2',
  RightHandIndex3: 'mixamorigRightHandIndex3',
  RightHandMiddle1: 'mixamorigRightHandMiddle1',
  RightHandMiddle2: 'mixamorigRightHandMiddle2',
  RightHandMiddle3: 'mixamorigRightHandMiddle3',
  RightHandRing1: 'mixamorigRightHandRing1',
  RightHandRing2: 'mixamorigRightHandRing2',
  RightHandRing3: 'mixamorigRightHandRing3',
  RightHandPinky1: 'mixamorigRightHandPinky1',
  RightHandPinky2: 'mixamorigRightHandPinky2',
  RightHandPinky3: 'mixamorigRightHandPinky3',
  RightUpLeg: 'mixamorigRightUpLeg',
  RightLeg: 'mixamorigRightLeg',
  RightFoot: 'mixamorigRightFoot',
  RightToeBase: 'mixamorigRightToeBase',
  LeftShoulder: 'mixamorigLeftShoulder',
  LeftArm: 'mixamorigLeftArm',
  LeftForeArm: 'mixamorigLeftForeArm',
  LeftHand: 'mixamorigLeftHand',
  LeftHandThumb1: 'mixamorigLeftHandThumb1',
  LeftHandThumb2: 'mixamorigLeftHandThumb2',
  LeftHandThumb3: 'mixamorigLeftHandThumb3',
  LeftHandIndex1: 'mixamorigLeftHandIndex1',
  LeftHandIndex2: 'mixamorigLeftHandIndex2',
  LeftHandIndex3: 'mixamorigLeftHandIndex3',
  LeftHandMiddle1: 'mixamorigLeftHandMiddle1',
  LeftHandMiddle2: 'mixamorigLeftHandMiddle2',
  LeftHandMiddle3: 'mixamorigLeftHandMiddle3',
  LeftHandRing1: 'mixamorigLeftHandRing1',
  LeftHandRing2: 'mixamorigLeftHandRing2',
  LeftHandRing3: 'mixamorigLeftHandRing3',
  LeftHandPinky1: 'mixamorigLeftHandPinky1',
  LeftHandPinky2: 'mixamorigLeftHandPinky2',
  LeftHandPinky3: 'mixamorigLeftHandPinky3',
  LeftUpLeg: 'mixamorigLeftUpLeg',
  LeftLeg: 'mixamorigLeftLeg',
  LeftFoot: 'mixamorigLeftFoot',
  LeftToeBase: 'mixamorigLeftToeBase',
};

/**
 * Normalizes a bone name:
 * 1. lowercases
 * 2. removes trailing ".001"-style numeric suffixes
 * 3. strips leading "mixamorig\d*[:_]?" and separatorless "mixamorig\d*"
 * 4. removes remaining colons, underscores, spaces, and dots
 */
export function normalizeBoneName(raw: string): string {
  let name = raw.trim().toLowerCase();
  if (name.includes('|')) {
    name = name.split('|').pop() ?? name;
  }
  // Remove trailing ".001"-style suffixes before removing dots
  name = name.replace(/\.\d+$/, '');
  // Strip mixamorig prefixes with or without separator (mixamorig:, mixamorig1:, mixamorig_, mixamorigHips)
  name = name.replace(/^mixamorig\d*[:_]?/, '');
  name = name.replace(/^mixamorig\d*/, '');
  // Remove remaining colons, underscores, spaces, dots, and hyphens
  return name.replace(/[:_.\s-]+/g, '');
}

const NORMALIZED_SLOT_MAP = new Map<string, string>([
  ...ALL_MIXAMO_SLOTS.map((slot) => [slot.toLowerCase(), slot] as [string, string]),
  ...MIXAMO_OPTIONAL_END_BONES.map(
    (slot) => [normalizeBoneName(slot), slot] as [string, string]
  ),
]);

// Common alternative humanoid bone aliases for fallback matching
const ALIAS_MAP: Record<string, string> = {
  pelvis: 'Hips',
  root: 'Hips',
  hip: 'Hips',
  spine01: 'Spine',
  spine02: 'Spine1',
  spine03: 'Spine2',
  chest: 'Spine1',
  upperchest: 'Spine2',

  // Left Upper Body
  claviclel: 'LeftShoulder',
  lclavicle: 'LeftShoulder',
  leftclavicle: 'LeftShoulder',
  shoulderl: 'LeftShoulder',
  lshoulder: 'LeftShoulder',
  upperarml: 'LeftArm',
  lupperarm: 'LeftArm',
  leftupperarm: 'LeftArm',
  arml: 'LeftArm',
  larm: 'LeftArm',
  lowerarml: 'LeftForeArm',
  llowerarm: 'LeftForeArm',
  leftlowerarm: 'LeftForeArm',
  forearml: 'LeftForeArm',
  lforearm: 'LeftForeArm',
  handl: 'LeftHand',
  lhand: 'LeftHand',

  // Right Upper Body
  clavicler: 'RightShoulder',
  rclavicle: 'RightShoulder',
  rightclavicle: 'RightShoulder',
  shoulderr: 'RightShoulder',
  rshoulder: 'RightShoulder',
  upperarmr: 'RightArm',
  rupperarm: 'RightArm',
  rightupperarm: 'RightArm',
  armr: 'RightArm',
  rarm: 'RightArm',
  lowerarmr: 'RightForeArm',
  rlowerarm: 'RightForeArm',
  rightlowerarm: 'RightForeArm',
  forearmr: 'RightForeArm',
  rforearm: 'RightForeArm',
  handr: 'RightHand',
  rhand: 'RightHand',

  // Left Lower Body
  thighl: 'LeftUpLeg',
  lthigh: 'LeftUpLeg',
  leftthigh: 'LeftUpLeg',
  uplegl: 'LeftUpLeg',
  lupleg: 'LeftUpLeg',
  calfl: 'LeftLeg',
  lcalf: 'LeftLeg',
  leftcalf: 'LeftLeg',
  shinl: 'LeftLeg',
  lshin: 'LeftLeg',
  leftshin: 'LeftLeg',
  lowerlegl: 'LeftLeg',
  llowerleg: 'LeftLeg',
  leftlowerleg: 'LeftLeg',
  legl: 'LeftLeg',
  lleg: 'LeftLeg',
  footl: 'LeftFoot',
  lfoot: 'LeftFoot',
  toel: 'LeftToeBase',
  ltoe: 'LeftToeBase',
  lefttoe: 'LeftToeBase',
  toebasel: 'LeftToeBase',
  ltoebase: 'LeftToeBase',

  // Right Lower Body
  thighr: 'RightUpLeg',
  rthigh: 'RightUpLeg',
  rightthigh: 'RightUpLeg',
  uplegr: 'RightUpLeg',
  rupleg: 'RightUpLeg',
  calfr: 'RightLeg',
  rcalf: 'RightLeg',
  rightcalf: 'RightLeg',
  shinr: 'RightLeg',
  rshin: 'RightLeg',
  rightshin: 'RightLeg',
  lowerlegr: 'RightLeg',
  rlowerleg: 'RightLeg',
  rightlowerleg: 'RightLeg',
  legr: 'RightLeg',
  rleg: 'RightLeg',
  footr: 'RightFoot',
  rfoot: 'RightFoot',
  toer: 'RightToeBase',
  rtoe: 'RightToeBase',
  righttoe: 'RightToeBase',
  toebaser: 'RightToeBase',
  rtoebase: 'RightToeBase',
};

/**
 * Resolves side-marked aliases like "L_UpperArm", "UpperArm.L", "UpperArm_l", "Right_Thigh".
 */
function resolveAliasSlot(rawName: string): string | undefined {
  const norm = normalizeBoneName(rawName);
  if (ALIAS_MAP[norm]) return ALIAS_MAP[norm];

  // Also check explicit token boundaries before punctuation stripping
  const cleaned = rawName.trim().toLowerCase().replace(/\.\d+$/, '');
  const isLeft =
    /(^|[._\s-])(l|left)($|[._\s-])/i.test(cleaned) || cleaned.includes('left');
  const isRight =
    /(^|[._\s-])(r|right)($|[._\s-])/i.test(cleaned) || cleaned.includes('right');

  if (isLeft && !isRight) {
    const core = cleaned
      .replace(/(^|[._\s-])(l|left)($|[._\s-])/gi, '')
      .replace(/[:_.\s-]+/g, '');
    return ALIAS_MAP[`left${core}`] ?? ALIAS_MAP[`${core}l`];
  }
  if (isRight && !isLeft) {
    const core = cleaned
      .replace(/(^|[._\s-])(r|right)($|[._\s-])/gi, '')
      .replace(/[:_.\s-]+/g, '');
    return ALIAS_MAP[`right${core}`] ?? ALIAS_MAP[`${core}r`];
  }
  return undefined;
}

/**
 * Validates all bones in a Three.js object against the Mixamo humanoid rig.
 * Required IK bones exclude fingers, toes, and HeadTop_End.
 */
export function validateRigBones(bones: THREE.Bone[]): RigValidationInfo {
  const slotToBoneName: Record<string, string> = {};
  const availableBoneNames = bones.map((b) => b.name);
  const usedBoneNames = new Set<string>();

  // Pass 1: Exact canonical normalized Mixamo matches
  for (const bone of bones) {
    const norm = normalizeBoneName(bone.name);
    const exactSlot = NORMALIZED_SLOT_MAP.get(norm);
    if (exactSlot && !slotToBoneName[exactSlot]) {
      slotToBoneName[exactSlot] = bone.name;
      usedBoneNames.add(bone.name);
    }
  }

  // Pass 2: Fallback alias matching for non-Mixamo conventions (UpperArm, Thigh, Calf, Shin, Clavicle, L_/R_)
  for (const bone of bones) {
    if (usedBoneNames.has(bone.name)) continue;
    const aliasSlot = resolveAliasSlot(bone.name);
    if (aliasSlot && !slotToBoneName[aliasSlot]) {
      slotToBoneName[aliasSlot] = bone.name;
      usedBoneNames.add(bone.name);
    }
  }

  const missingRequiredBones = MIXAMO_REQUIRED_BONES.filter((slot) => !slotToBoneName[slot]);
  const missingAll = ALL_MIXAMO_SLOTS.filter((slot) => !slotToBoneName[slot]);
  const requiredMatched = MIXAMO_REQUIRED_BONES.length - missingRequiredBones.length;
  const hasFingers = MIXAMO_FINGER_BONES.some((slot) => Boolean(slotToBoneName[slot]));

  let status: RigValidationInfo['status'] = 'unknown';
  if (missingRequiredBones.length === 0) {
    status = 'mixamo';
  } else if (requiredMatched >= 8) {
    status = 'partial';
  }

  return {
    status,
    matchedCount: ALL_MIXAMO_SLOTS.length - missingAll.length,
    totalExpected: ALL_MIXAMO_SLOTS.length,
    missingBones: [...missingRequiredBones],
    missingRequiredBones: [...missingRequiredBones],
    requiredMatched,
    requiredTotal: MIXAMO_REQUIRED_BONES.length,
    hasFingers,
    slotToBoneName,
    availableBoneNames,
  };
}

/**
 * Suggests a mapping from canonical Mixamo slots to available bone names
 * using normalized string matching, aliases, and token similarity.
 */
export function suggestBoneMapping(availableBoneNames: string[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  const usedBones = new Set<string>();

  // Pass 1: exact normalized matches
  for (const boneName of availableBoneNames) {
    const norm = normalizeBoneName(boneName);
    const exact = NORMALIZED_SLOT_MAP.get(norm);
    if (exact && !mapping[exact]) {
      mapping[exact] = boneName;
      usedBones.add(boneName);
    }
  }

  // Pass 2: alias matches
  for (const boneName of availableBoneNames) {
    if (usedBones.has(boneName)) continue;
    const alias = resolveAliasSlot(boneName);
    if (alias && !mapping[alias]) {
      mapping[alias] = boneName;
      usedBones.add(boneName);
    }
  }

  // Pass 3: fuzzy substring similarity for remaining slots
  for (const slot of ALL_MIXAMO_SLOTS) {
    if (mapping[slot]) continue;
    const slotLower = slot.toLowerCase();
    const isLeft = slotLower.includes('left');
    const isRight = slotLower.includes('right');

    let bestScore = 0;
    let bestBone = '';

    for (const boneName of availableBoneNames) {
      if (usedBones.has(boneName)) continue;
      const norm = normalizeBoneName(boneName);
      if (isLeft && (norm.includes('right') || norm.endsWith('r'))) continue;
      if (isRight && (norm.includes('left') || norm.endsWith('l'))) continue;

      let score = 0;
      if (norm.includes(slotLower)) score += 10;
      const coreToken = slotLower.replace('left', '').replace('right', '');
      if (coreToken.length >= 3 && norm.includes(coreToken)) score += 5;
      if (isLeft && (norm.includes('left') || norm.endsWith('l'))) score += 2;
      if (isRight && (norm.includes('right') || norm.endsWith('r'))) score += 2;

      if (score > bestScore && score >= 5) {
        bestScore = score;
        bestBone = boneName;
      }
    }

    if (bestBone) {
      mapping[slot] = bestBone;
      usedBones.add(bestBone);
    }
  }

  return mapping;
}

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _qA = new THREE.Quaternion();

/**
 * Measures live world-space limb segment lengths from current bone positions.
 */
export function measureLimbLengthsFromSlots(
  slots: Record<string, THREE.Bone>
): Record<IKLimb, LimbSegmentLengths> {
  const measurePair = (s0: string, s1: string, s2: string, defUpper: number, defLower: number): LimbSegmentLengths => {
    const b0 = slots[s0];
    const b1 = slots[s1];
    const b2 = slots[s2];
    if (!b0 || !b1 || !b2) return { upper: defUpper, lower: defLower };
    b0.getWorldPosition(_vA);
    b1.getWorldPosition(_vB);
    const upper = _vA.distanceTo(_vB);
    b2.getWorldPosition(_vA);
    const lower = _vB.distanceTo(_vA);
    return {
      upper: upper > 1e-4 ? upper : defUpper,
      lower: lower > 1e-4 ? lower : defLower,
    };
  };

  return {
    leftArm: measurePair('LeftArm', 'LeftForeArm', 'LeftHand', 0.27, 0.24),
    rightArm: measurePair('RightArm', 'RightForeArm', 'RightHand', 0.27, 0.24),
    leftLeg: measurePair('LeftUpLeg', 'LeftLeg', 'LeftFoot', 0.42, 0.41),
    rightLeg: measurePair('RightUpLeg', 'RightLeg', 'RightFoot', 0.42, 0.41),
  };
}

/**
 * Measures rest segment lengths along Spine -> Spine1 -> Spine2 -> Neck -> Head.
 */
export function measureSpineChainLengths(slots: Record<string, THREE.Bone>): number[] {
  const chainSlots = ['Spine', 'Spine1', 'Spine2', 'Neck', 'Head'];
  const bones = chainSlots.map((s) => slots[s]).filter(Boolean) as THREE.Bone[];
  const lengths: number[] = [];
  for (let i = 0; i < bones.length - 1; i++) {
    bones[i].getWorldPosition(_vA);
    bones[i + 1].getWorldPosition(_vB);
    lengths.push(Math.max(0.02, _vA.distanceTo(_vB)));
  }
  return lengths;
}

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

/**
 * Builds the unified HumanoidRig descriptor after import normalization and matrix update.
 * Captures exact local + world rest transforms and precomputes segment lengths.
 */
export function buildHumanoidRig(
  characterRoot: THREE.Object3D,
  bones: THREE.Bone[],
  slotToBoneName: Record<string, string>
): HumanoidRig {
  characterRoot.updateMatrixWorld(true);

  const bonesByName = new Map<string, THREE.Bone>();
  for (const b of bones) {
    if (!bonesByName.has(b.name)) {
      bonesByName.set(b.name, b);
    }
  }

  const slots: Record<string, THREE.Bone> = {};
  const boneToSlot = new Map<string, string>();
  for (const [slot, boneName] of Object.entries(slotToBoneName)) {
    const b = bonesByName.get(boneName);
    if (b) {
      slots[slot] = b;
      boneToSlot.set(b.name, slot);
    }
  }

  // Derive character rest Left (+X) and Forward (+Z) in world space from shoulders/hips if available
  const charLeftWorld = new THREE.Vector3(1, 0, 0);
  if (slots.LeftUpLeg && slots.RightUpLeg) {
    slots.LeftUpLeg.getWorldPosition(_vA);
    slots.RightUpLeg.getWorldPosition(_vB);
    const diff = _vA.clone().sub(_vB);
    diff.y = 0;
    if (diff.lengthSq() > 1e-5) {
      charLeftWorld.copy(diff.normalize());
    }
  }
  const worldUp = new THREE.Vector3(0, 1, 0);
  const restForwardWorld = new THREE.Vector3().crossVectors(charLeftWorld, worldUp).normalize();
  if (restForwardWorld.lengthSq() < 1e-5) {
    restForwardWorld.set(0, 0, 1);
  }

  const restPose = new Map<string, BoneRestTransform>();
  for (const bone of bones) {
    // Rest poses are keyed by name. If a rig contains same-named shadow bones (e.g. Mixamo "Joints" mesh
    // skeleton), the first (real) bone wins and later copies must never overwrite its rest pose.
    if (restPose.has(bone.name)) continue;
    const worldPosition = new THREE.Vector3();
    const worldQuaternion = new THREE.Quaternion();
    bone.getWorldPosition(worldPosition);
    bone.getWorldQuaternion(worldQuaternion);

    const slot = boneToSlot.get(bone.name);
    const preferredChildSlot = slot ? PREFERRED_CHILD_SLOT[slot] : undefined;
    const childBone =
      (preferredChildSlot ? slots[preferredChildSlot] : undefined) ??
      (bone.children.find((c) => (c as THREE.Bone).isBone) as THREE.Bone | undefined);

    // Twist axis: direction toward primary child bone in bone-local space
    const twistAxisLocal = new THREE.Vector3(0, 1, 0);
    if (childBone) {
      childBone.getWorldPosition(_vA);
      _vA.sub(worldPosition);
      if (_vA.lengthSq() > 1e-7) {
        _vA.normalize().applyQuaternion(_qA.copy(worldQuaternion).invert());
        twistAxisLocal.copy(_vA).normalize();
      }
    }

    // Flex axis in bone-local space: charLeft for vertical bones, worldUp for horizontal arm bones
    const twistWorld = twistAxisLocal.clone().applyQuaternion(worldQuaternion).normalize();
    const refWorld =
      Math.abs(twistWorld.dot(charLeftWorld)) < 0.82 ? charLeftWorld : worldUp;
    const flexWorld = refWorld
      .clone()
      .addScaledVector(twistWorld, -refWorld.dot(twistWorld));
    if (flexWorld.lengthSq() < 1e-6) {
      flexWorld.set(0, 0, 1).addScaledVector(twistWorld, -twistWorld.z);
    }
    flexWorld.normalize();
    const flexAxisLocal = flexWorld
      .clone()
      .applyQuaternion(_qA.copy(worldQuaternion).invert())
      .normalize();

    restPose.set(bone.name, {
      localPosition: bone.position.clone(),
      localQuaternion: bone.quaternion.clone(),
      localScale: bone.scale.clone(),
      worldPosition,
      worldQuaternion,
      twistAxisLocal,
      flexAxisLocal,
    });
  }

  // Compute Head local forward vector from rest pose
  const headLocalForward = new THREE.Vector3(0, 0, 1);
  if (slots.Head) {
    const headRest = restPose.get(slots.Head.name);
    if (headRest) {
      headLocalForward
        .copy(restForwardWorld)
        .applyQuaternion(_qA.copy(headRest.worldQuaternion).invert())
        .normalize();
    }
  }

  const restLimbLengths = measureLimbLengthsFromSlots(slots);
  const activeLimbLengths: Record<IKLimb, LimbSegmentLengths> = {
    leftArm: { ...restLimbLengths.leftArm },
    rightArm: { ...restLimbLengths.rightArm },
    leftLeg: { ...restLimbLengths.leftLeg },
    rightLeg: { ...restLimbLengths.rightLeg },
  };
  const restSpineLengths = measureSpineChainLengths(slots);
  const hasFingers = MIXAMO_FINGER_BONES.some((s) => Boolean(slots[s]));
  const rigAdapter = createRigAdapter(
    characterRoot,
    slots,
    restPose,
    restForwardWorld,
    charLeftWorld
  );

  return {
    slots,
    boneToSlot,
    restPose,
    restLimbLengths,
    activeLimbLengths,
    restSpineLengths,
    restForwardWorld,
    headLocalForward,
    hasFingers,
    rigAdapter,
    getBone: (slot: string) => slots[slot],
    getMirrorBone: (slot: string) => {
      const mirror = getMirrorSlot(slot);
      return mirror ? slots[mirror] : undefined;
    },
  };
}

/**
 * Swing-twist anatomical limits in degrees relative to stored rest pose.
 * - flex (around flexAxisLocal): sagittal flexion/extension
 * - side (around twistAxis x flexAxis): lateral abduction/adduction
 * - twist (around twistAxisLocal): axial roll
 */
export interface SwingTwistLimitDeg {
  minFlex: number;
  maxFlex: number;
  minSide: number;
  maxSide: number;
  minTwist: number;
  maxTwist: number;
}

export const SWING_TWIST_LIMITS: Record<string, SwingTwistLimitDeg> = {
  Spine: { minFlex: -35, maxFlex: 45, minSide: -28, maxSide: 28, minTwist: -35, maxTwist: 35 },
  Spine1: { minFlex: -30, maxFlex: 40, minSide: -25, maxSide: 25, minTwist: -35, maxTwist: 35 },
  Spine2: { minFlex: -25, maxFlex: 35, minSide: -22, maxSide: 22, minTwist: -30, maxTwist: 30 },
  Neck: { minFlex: -45, maxFlex: 50, minSide: -35, maxSide: 35, minTwist: -50, maxTwist: 50 },
  Head: { minFlex: -45, maxFlex: 50, minSide: -35, maxSide: 35, minTwist: -70, maxTwist: 70 },

  LeftShoulder: { minFlex: -30, maxFlex: 30, minSide: -20, maxSide: 35, minTwist: -25, maxTwist: 25 },
  RightShoulder: { minFlex: -30, maxFlex: 30, minSide: -20, maxSide: 35, minTwist: -25, maxTwist: 25 },

  LeftArm: { minFlex: -145, maxFlex: 65, minSide: -100, maxSide: 170, minTwist: -100, maxTwist: 100 },
  RightArm: { minFlex: -65, maxFlex: 145, minSide: -100, maxSide: 170, minTwist: -100, maxTwist: 100 },

  LeftForeArm: { minFlex: -150, maxFlex: 6, minSide: -14, maxSide: 14, minTwist: -90, maxTwist: 90 },
  RightForeArm: { minFlex: -6, maxFlex: 150, minSide: -14, maxSide: 14, minTwist: -90, maxTwist: 90 },

  LeftHand: { minFlex: -80, maxFlex: 80, minSide: -55, maxSide: 55, minTwist: -45, maxTwist: 45 },
  RightHand: { minFlex: -80, maxFlex: 80, minSide: -55, maxSide: 55, minTwist: -45, maxTwist: 45 },

  LeftUpLeg: { minFlex: -135, maxFlex: 55, minSide: -38, maxSide: 80, minTwist: -60, maxTwist: 60 },
  RightUpLeg: { minFlex: -135, maxFlex: 55, minSide: -80, maxSide: 38, minTwist: -60, maxTwist: 60 },

  LeftLeg: { minFlex: -6, maxFlex: 152, minSide: -14, maxSide: 14, minTwist: -25, maxTwist: 25 },
  RightLeg: { minFlex: -6, maxFlex: 152, minSide: -14, maxSide: 14, minTwist: -25, maxTwist: 25 },

  LeftFoot: { minFlex: -55, maxFlex: 68, minSide: -32, maxSide: 32, minTwist: -30, maxTwist: 30 },
  RightFoot: { minFlex: -55, maxFlex: 68, minSide: -32, maxSide: 32, minTwist: -30, maxTwist: 30 },

  LeftToeBase: { minFlex: -45, maxFlex: 65, minSide: -15, maxSide: 15, minTwist: -15, maxTwist: 15 },
  RightToeBase: { minFlex: -45, maxFlex: 65, minSide: -15, maxSide: 15, minTwist: -15, maxTwist: 15 },
};

const _restInv = new THREE.Quaternion();
const _deltaQ = new THREE.Quaternion();
const _qTwist = new THREE.Quaternion();
const _qSwing = new THREE.Quaternion();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _u = new THREE.Vector3();
const _swingAxis = new THREE.Vector3();
const _clampedSwingVec = new THREE.Vector3();

function decomposeSwingTwist(
  deltaQ: THREE.Quaternion,
  twistAxis: THREE.Vector3,
  flexAxis: THREE.Vector3
): { twistAngleDeg: number; flexAngleDeg: number; sideAngleDeg: number } {
  _u.copy(twistAxis).normalize();
  _e1.copy(flexAxis).addScaledVector(_u, -flexAxis.dot(_u)).normalize();
  if (_e1.lengthSq() < 1e-6) _e1.set(1, 0, 0);
  _e2.crossVectors(_u, _e1).normalize();

  // Ensure shortest hemisphere
  const q = deltaQ.clone().normalize();
  if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);

  // Project onto twist axis: qTwist = normalize(proj * u, w)
  const proj = q.x * _u.x + q.y * _u.y + q.z * _u.z;
  _qTwist.set(_u.x * proj, _u.y * proj, _u.z * proj, q.w);
  if (_qTwist.lengthSq() < 1e-10) {
    _qTwist.identity();
  } else {
    _qTwist.normalize();
  }

  // qSwing = q * qTwist^-1
  _qSwing.copy(q).multiply(_qTwist.clone().invert()).normalize();
  if (_qSwing.w < 0) _qSwing.set(-_qSwing.x, -_qSwing.y, -_qSwing.z, -_qSwing.w);

  const twistRad = 2 * Math.atan2(_qTwist.x * _u.x + _qTwist.y * _u.y + _qTwist.z * _u.z, _qTwist.w);
  const swingSinHalf = Math.hypot(_qSwing.x, _qSwing.y, _qSwing.z);
  const swingRad = 2 * Math.atan2(swingSinHalf, _qSwing.w);

  let flexRad = 0;
  let sideRad = 0;
  if (swingSinHalf > 1e-6) {
    _swingAxis.set(_qSwing.x / swingSinHalf, _qSwing.y / swingSinHalf, _qSwing.z / swingSinHalf);
    flexRad = swingRad * _swingAxis.dot(_e1);
    sideRad = swingRad * _swingAxis.dot(_e2);
  }

  return {
    twistAngleDeg: THREE.MathUtils.radToDeg(twistRad),
    flexAngleDeg: THREE.MathUtils.radToDeg(flexRad),
    sideAngleDeg: THREE.MathUtils.radToDeg(sideRad),
  };
}

/**
 * Clamps a bone's local quaternion relative to its stored rest pose using
 * gimbal-free Swing-Twist decomposition. Returns true if limits were hit.
 */
export function clampBoneToAnatomicalLimit(
  bone: THREE.Bone,
  slotName: string | undefined,
  restQuaternion: THREE.Quaternion,
  twistAxisLocal?: THREE.Vector3,
  flexAxisLocal?: THREE.Vector3
): boolean {
  if (!slotName) return false;
  const limit = SWING_TWIST_LIMITS[slotName];
  if (!limit) return false;

  _restInv.copy(restQuaternion).invert();
  _deltaQ.copy(_restInv).multiply(bone.quaternion).normalize();

  const twistAxis = twistAxisLocal ?? _u.set(0, 1, 0);
  const flexAxis = flexAxisLocal ?? _e1.set(1, 0, 0);

  const { twistAngleDeg, flexAngleDeg, sideAngleDeg } = decomposeSwingTwist(
    _deltaQ,
    twistAxis,
    flexAxis
  );

  const clampedFlex = THREE.MathUtils.clamp(flexAngleDeg, limit.minFlex, limit.maxFlex);
  const clampedSide = THREE.MathUtils.clamp(sideAngleDeg, limit.minSide, limit.maxSide);
  const clampedTwist = THREE.MathUtils.clamp(twistAngleDeg, limit.minTwist, limit.maxTwist);

  const hitLimit =
    Math.abs(clampedFlex - flexAngleDeg) > 0.35 ||
    Math.abs(clampedSide - sideAngleDeg) > 0.35 ||
    Math.abs(clampedTwist - twistAngleDeg) > 0.35;

  if (hitLimit) {
    _u.copy(twistAxis).normalize();
    _e1.copy(flexAxis).addScaledVector(_u, -flexAxis.dot(_u)).normalize();
    _e2.crossVectors(_u, _e1).normalize();

    _clampedSwingVec
      .set(0, 0, 0)
      .addScaledVector(_e1, THREE.MathUtils.degToRad(clampedFlex))
      .addScaledVector(_e2, THREE.MathUtils.degToRad(clampedSide));

    const swingAngle = _clampedSwingVec.length();
    if (swingAngle > 1e-6) {
      _qSwing.setFromAxisAngle(_clampedSwingVec.divideScalar(swingAngle), swingAngle);
    } else {
      _qSwing.identity();
    }

    _qTwist.setFromAxisAngle(_u, THREE.MathUtils.degToRad(clampedTwist));
    _deltaQ.copy(_qSwing).multiply(_qTwist).normalize();
    bone.quaternion.copy(restQuaternion).multiply(_deltaQ).normalize();
  }

  return hitLimit;
}

/**
 * Checks if a bone is currently near/at its anatomical limit without mutating it.
 */
export function isBoneAtAnatomicalLimit(
  bone: THREE.Bone,
  slotName: string | undefined,
  restQuaternion: THREE.Quaternion,
  twistAxisLocal?: THREE.Vector3,
  flexAxisLocal?: THREE.Vector3
): boolean {
  if (!slotName) return false;
  const limit = SWING_TWIST_LIMITS[slotName];
  if (!limit) return false;

  _restInv.copy(restQuaternion).invert();
  _deltaQ.copy(_restInv).multiply(bone.quaternion).normalize();

  const twistAxis = twistAxisLocal ?? _u.set(0, 1, 0);
  const flexAxis = flexAxisLocal ?? _e1.set(1, 0, 0);

  const { twistAngleDeg, flexAngleDeg, sideAngleDeg } = decomposeSwingTwist(
    _deltaQ,
    twistAxis,
    flexAxis
  );

  const eps = 1.0;
  return (
    flexAngleDeg <= limit.minFlex + eps ||
    flexAngleDeg >= limit.maxFlex - eps ||
    sideAngleDeg <= limit.minSide + eps ||
    sideAngleDeg >= limit.maxSide - eps ||
    twistAngleDeg <= limit.minTwist + eps ||
    twistAngleDeg >= limit.maxTwist - eps
  );
}

/**
 * Mirrors a local delta quaternion across the YZ plane (Left <-> Right symmetry).
 */
export function mirrorDeltaQuaternion(q: THREE.Quaternion): THREE.Quaternion {
  return new THREE.Quaternion(q.x, -q.y, -q.z, q.w).normalize();
}

export function getMirrorSlot(slot: string): string | null {
  if (slot.startsWith('Left')) return 'Right' + slot.slice(4);
  if (slot.startsWith('Right')) return 'Left' + slot.slice(5);
  return null;
}

export const DEFAULT_PROPORTIONS: CharacterProportions = {
  height: 1.0,
  headSize: 1.0,
  shoulderWidth: 1.0,
  armLength: 1.0,
  legLength: 1.0,
  torsoLength: 1.0,
  adultChild: 0.0,
  limbThickness: 1.0,
  upperArmThickness: 1.0,
  lowerArmThickness: 1.0,
  handScale: 1.0,
  thighThickness: 1.0,
  lowerLegThickness: 1.0,
};

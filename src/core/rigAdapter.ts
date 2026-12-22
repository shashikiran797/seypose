import * as THREE from 'three';
import type {
  BoneRestTransform,
  CanonicalSlotFrame,
  RigAdapterLike,
} from './types';

export interface CanonicalLimitDeg {
  minFlex: number;
  maxFlex: number;
  minAbduct: number;
  maxAbduct: number;
  minTwist: number;
  maxTwist: number;
  isHinge?: boolean;
}

/**
 * Symmetric anatomical limits defined in the canonical frame relative to rest:
 * - flex: rotation around canonical +X (or rest-pose hinge axis for elbows/knees)
 *         (+ = forward/flexion for spine, arms, elbows, hips, knees, foot dorsiflexion)
 * - abduct: lateral abduction * sideSign (+ = outward/upward away from sagittal plane)
 * - twist: rotation around canonical +Y (longitudinal bone axis)
 *
 * Because RigAdapter normalizes every bone to the canonical frame, Left and Right
 * pairs use IDENTICAL limit numbers regardless of rig axis or roll conventions.
 */
export const CANONICAL_JOINT_LIMITS: Record<string, CanonicalLimitDeg> = {
  Spine: { minFlex: -35, maxFlex: 45, minAbduct: -28, maxAbduct: 28, minTwist: -35, maxTwist: 35 },
  Spine1: { minFlex: -30, maxFlex: 40, minAbduct: -25, maxAbduct: 25, minTwist: -35, maxTwist: 35 },
  Spine2: { minFlex: -25, maxFlex: 35, minAbduct: -22, maxAbduct: 22, minTwist: -30, maxTwist: 30 },
  Neck: { minFlex: -45, maxFlex: 50, minAbduct: -35, maxAbduct: 35, minTwist: -50, maxTwist: 50 },
  Head: { minFlex: -45, maxFlex: 50, minAbduct: -35, maxAbduct: 35, minTwist: -70, maxTwist: 70 },

  LeftShoulder: { minFlex: -30, maxFlex: 30, minAbduct: -20, maxAbduct: 35, minTwist: -25, maxTwist: 25 },
  RightShoulder: { minFlex: -30, maxFlex: 30, minAbduct: -20, maxAbduct: 35, minTwist: -25, maxTwist: 25 },

  LeftArm: { minFlex: -65, maxFlex: 145, minAbduct: -105, maxAbduct: 165, minTwist: -100, maxTwist: 100 },
  RightArm: { minFlex: -65, maxFlex: 145, minAbduct: -105, maxAbduct: 165, minTwist: -100, maxTwist: 100 },

  LeftForeArm: { minFlex: -6, maxFlex: 150, minAbduct: -1.5, maxAbduct: 1.5, minTwist: -90, maxTwist: 90, isHinge: true },
  RightForeArm: { minFlex: -6, maxFlex: 150, minAbduct: -1.5, maxAbduct: 1.5, minTwist: -90, maxTwist: 90, isHinge: true },

  LeftHand: { minFlex: -80, maxFlex: 80, minAbduct: -55, maxAbduct: 55, minTwist: -45, maxTwist: 45 },
  RightHand: { minFlex: -80, maxFlex: 80, minAbduct: -55, maxAbduct: 55, minTwist: -45, maxTwist: 45 },

  LeftUpLeg: { minFlex: -55, maxFlex: 135, minAbduct: -38, maxAbduct: 80, minTwist: -60, maxTwist: 60 },
  RightUpLeg: { minFlex: -55, maxFlex: 135, minAbduct: -38, maxAbduct: 80, minTwist: -60, maxTwist: 60 },

  LeftLeg: { minFlex: -6, maxFlex: 152, minAbduct: -1.5, maxAbduct: 1.5, minTwist: -25, maxTwist: 25, isHinge: true },
  RightLeg: { minFlex: -6, maxFlex: 152, minAbduct: -1.5, maxAbduct: 1.5, minTwist: -25, maxTwist: 25, isHinge: true },

  LeftFoot: { minFlex: -55, maxFlex: 68, minAbduct: -32, maxAbduct: 32, minTwist: -30, maxTwist: 30 },
  RightFoot: { minFlex: -55, maxFlex: 68, minAbduct: -32, maxAbduct: 32, minTwist: -30, maxTwist: 30 },

  LeftToeBase: { minFlex: -45, maxFlex: 65, minAbduct: -15, maxAbduct: 15, minTwist: -15, maxTwist: 15 },
  RightToeBase: { minFlex: -45, maxFlex: 65, minAbduct: -15, maxAbduct: 15, minTwist: -15, maxTwist: 15 },
};

const PREFERRED_CHILD_SLOT: Record<string, string> = {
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

const _cx = new THREE.Vector3();
const _cy = new THREE.Vector3();
const _cz = new THREE.Vector3();
const _ux = new THREE.Vector3();
const _uy = new THREE.Vector3();
const _uz = new THREE.Vector3();
const _cross = new THREE.Vector3();
const _basisMat = new THREE.Matrix4();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _qTmp = new THREE.Quaternion();
const _qTmp2 = new THREE.Quaternion();
const _qParent = new THREE.Quaternion();
const _qBoneW = new THREE.Quaternion();
const _qParentW = new THREE.Quaternion();
const _qDelta = new THREE.Quaternion();
const _qTwist = new THREE.Quaternion();
const _qSwing = new THREE.Quaternion();
const _qDecomp = new THREE.Quaternion();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _u = new THREE.Vector3();
const _swingAxis = new THREE.Vector3();
const _clampedSwingVec = new THREE.Vector3();

export interface ScaleInspectionFlags {
  hasNonUniformScale: boolean;
  hasNegativeScale: boolean;
  worldScale: [number, number, number];
}

/**
 * Extracts a clean, strictly right-handed orthonormal rotation quaternion from `obj.matrixWorld`.
 * Guards against non-uniform scale, zero scale, and negative-scale reflections (`det < 0`)
 * where Three.js's Matrix4.decompose() can flip axes or yield invalid quaternions.
 */
export function extractWorldRotationQuat(
  obj: THREE.Object3D,
  outQuat: THREE.Quaternion,
  outFlags?: ScaleInspectionFlags
): THREE.Quaternion {
  const e = obj.matrixWorld.elements;
  _cx.set(e[0], e[1], e[2]);
  _cy.set(e[4], e[5], e[6]);
  _cz.set(e[8], e[9], e[10]);

  const sx = _cx.length();
  const sy = _cy.length();
  const sz = _cz.length();

  _cross.crossVectors(_cy, _cz);
  const det = _cx.dot(_cross);
  const hasNegativeScale =
    det < -1e-9 || obj.scale.x < 0 || obj.scale.y < 0 || obj.scale.z < 0;

  const minS = Math.min(sx, sy, sz);
  const maxS = Math.max(sx, sy, sz);
  const hasNonUniformScale = minS < 1e-6 || maxS / Math.max(minS, 1e-9) > 1.02;

  if (outFlags) {
    outFlags.hasNegativeScale = hasNegativeScale;
    outFlags.hasNonUniformScale = hasNonUniformScale;
    outFlags.worldScale = [sx, sy, sz];
  }

  // Orthonormalize columns via Gram-Schmidt -> proper SO(3) rotation (det = +1)
  if (sx > 1e-10) {
    _ux.copy(_cx).divideScalar(sx);
  } else {
    _ux.set(1, 0, 0);
  }

  _uy.copy(_cy).addScaledVector(_ux, -_cy.dot(_ux));
  if (_uy.lengthSq() > 1e-10) {
    _uy.normalize();
  } else {
    _uy.set(0, 1, 0).addScaledVector(_ux, -_ux.y);
    if (_uy.lengthSq() < 1e-6) {
      _uy.set(0, 0, 1).addScaledVector(_ux, -_ux.z);
    }
    _uy.normalize();
  }

  _uz.crossVectors(_ux, _uy).normalize();
  _basisMat.makeBasis(_ux, _uy, _uz);
  outQuat.setFromRotationMatrix(_basisMat);
  if (
    !Number.isFinite(outQuat.x) ||
    !Number.isFinite(outQuat.y) ||
    !Number.isFinite(outQuat.z) ||
    !Number.isFinite(outQuat.w) ||
    outQuat.lengthSq() < 1e-12
  ) {
    outQuat.identity();
  } else {
    outQuat.normalize();
  }
  return outQuat;
}

/**
 * Builds the right-handed canonical world basis for a bone slot:
 *   Y = toward child bone (`yDirWorld`)
 *   Z = character forward (orthogonalized against Y)
 *   X = Y cross Z (right-handed, identical world convention on Left and Right)
 */
export function buildCanonicalBasisQuat(
  yDirWorld: THREE.Vector3,
  forwardWorld: THREE.Vector3,
  outQuat: THREE.Quaternion
): THREE.Quaternion {
  if (yDirWorld.lengthSq() < 1e-10) {
    _uy.set(0, 1, 0);
  } else {
    _uy.copy(yDirWorld).normalize();
  }

  _ux.crossVectors(_uy, forwardWorld);
  if (_ux.lengthSq() < 1e-4) {
    _vA.set(0, 1, 0);
    _ux.crossVectors(_uy, _vA);
    if (_ux.lengthSq() < 1e-4) {
      _vA.set(1, 0, 0);
      _ux.crossVectors(_uy, _vA);
    }
  }
  _ux.normalize();
  _uz.crossVectors(_ux, _uy).normalize();

  _basisMat.makeBasis(_ux, _uy, _uz);
  outQuat.setFromRotationMatrix(_basisMat).normalize();
  return outQuat;
}

function resolveSlotChildDirectionWorld(
  slot: string,
  bone: THREE.Bone,
  slots: Record<string, THREE.Bone>,
  forwardWorld: THREE.Vector3
): THREE.Vector3 {
  bone.getWorldPosition(_vA);

  const prefSlot = PREFERRED_CHILD_SLOT[slot];
  let childBone: THREE.Bone | undefined = prefSlot ? slots[prefSlot] : undefined;

  // Finger phalanx progression: 1 -> 2 -> 3
  if (!childBone && /Hand(Thumb|Index|Middle|Ring|Pinky)[12]$/.test(slot)) {
    const num = Number(slot.slice(-1));
    childBone = slots[`${slot.slice(0, -1)}${num + 1}`];
  }

  if (!childBone) {
    childBone = bone.children.find((c) => (c as THREE.Bone).isBone) as THREE.Bone | undefined;
  }

  if (childBone) {
    childBone.getWorldPosition(_vB);
    _vB.sub(_vA);
    if (_vB.lengthSq() > 1e-7) {
      return _vB.normalize();
    }
  }

  // Deterministic fallbacks for terminal bones without child bones
  if (slot === 'LeftHand' && slots.LeftForeArm) {
    slots.LeftForeArm.getWorldPosition(_vB);
    _vA.sub(_vB);
    if (_vA.lengthSq() > 1e-7) return _vA.clone().normalize();
  }
  if (slot === 'RightHand' && slots.RightForeArm) {
    slots.RightForeArm.getWorldPosition(_vB);
    _vA.sub(_vB);
    if (_vA.lengthSq() > 1e-7) return _vA.clone().normalize();
  }
  if (/Hand(Thumb|Index|Middle|Ring|Pinky)3$/.test(slot) && bone.parent) {
    bone.parent.getWorldPosition(_vB);
    _vA.sub(_vB);
    if (_vA.lengthSq() > 1e-7) return _vA.clone().normalize();
  }
  if (slot === 'LeftFoot' || slot === 'RightFoot') {
    return new THREE.Vector3(forwardWorld.x, -0.55, forwardWorld.z).normalize();
  }
  if (slot === 'LeftToeBase' || slot === 'RightToeBase') {
    return forwardWorld.clone().normalize();
  }

  return new THREE.Vector3(0, 1, 0);
}

/**
 * Computes the knee or elbow hinge axis from the rest-pose limb plane (`upperDir x lowerDir`),
 * falling back to the anatomical flexion plane normal when straight at rest.
 * Returned vector is in WORLD space aligned with positive anatomical flexion.
 */
export function computeLimbPlaneHingeWorld(
  slot: string,
  slots: Record<string, THREE.Bone>,
  forwardWorld: THREE.Vector3
): THREE.Vector3 | null {
  let rootSlot: string | null = null;
  let midSlot: string | null = null;
  let endSlot: string | null = null;
  let isKnee = false;

  if (slot === 'LeftArm' || slot === 'LeftForeArm') {
    rootSlot = 'LeftArm';
    midSlot = 'LeftForeArm';
    endSlot = 'LeftHand';
  } else if (slot === 'RightArm' || slot === 'RightForeArm') {
    rootSlot = 'RightArm';
    midSlot = 'RightForeArm';
    endSlot = 'RightHand';
  } else if (slot === 'LeftUpLeg' || slot === 'LeftLeg') {
    rootSlot = 'LeftUpLeg';
    midSlot = 'LeftLeg';
    endSlot = 'LeftFoot';
    isKnee = true;
  } else if (slot === 'RightUpLeg' || slot === 'RightLeg') {
    rootSlot = 'RightUpLeg';
    midSlot = 'RightLeg';
    endSlot = 'RightFoot';
    isKnee = true;
  }

  if (!rootSlot || !midSlot || !endSlot) return null;
  const bRoot = slots[rootSlot];
  const bMid = slots[midSlot];
  const bEnd = slots[endSlot];
  if (!bRoot || !bMid || !bEnd) return null;

  bRoot.getWorldPosition(_vA);
  bMid.getWorldPosition(_vB);
  bEnd.getWorldPosition(_vC);

  const upperDir = _vB.clone().sub(_vA);
  const lowerDir = _vC.clone().sub(_vB);
  if (upperDir.lengthSq() < 1e-8 || lowerDir.lengthSq() < 1e-8) return null;
  upperDir.normalize();
  lowerDir.normalize();

  // Reference positive-flexion axis perpendicular to upperDir and forward:
  // - Elbow bends forward (+fwd) -> axis = upperDir x (+fwd)
  // - Knee bends backward (-fwd) -> axis = upperDir x (-fwd)
  const flexTargetDir = isKnee ? forwardWorld.clone().negate() : forwardWorld.clone();
  const anatRef = new THREE.Vector3().crossVectors(upperDir, flexTargetDir);
  if (anatRef.lengthSq() < 1e-6) {
    anatRef.set(1, 0, 0);
  } else {
    anatRef.normalize();
  }

  const limbCross = new THREE.Vector3().crossVectors(upperDir, lowerDir);
  // Use real rest-pose limb plane normal whenever limb has > 0.5 deg bend at rest
  if (limbCross.length() > 0.0087) {
    limbCross.normalize();
    if (limbCross.dot(anatRef) < 0) limbCross.negate();
    return limbCross;
  }
  return anatRef;
}

function decomposeSwingTwistCanonical(
  deltaQ: THREE.Quaternion,
  twistAxis: THREE.Vector3,
  flexAxis: THREE.Vector3
): { twistAngleDeg: number; flexAngleDeg: number; sideAngleDeg: number } {
  _u.copy(twistAxis).normalize();
  _e1.copy(flexAxis).addScaledVector(_u, -flexAxis.dot(_u));
  if (_e1.lengthSq() < 1e-6) _e1.set(1, 0, 0);
  else _e1.normalize();
  _e2.crossVectors(_u, _e1).normalize();

  const q = _qDecomp.copy(deltaQ).normalize();
  if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);

  const proj = q.x * _u.x + q.y * _u.y + q.z * _u.z;
  _qTwist.set(_u.x * proj, _u.y * proj, _u.z * proj, q.w);
  if (_qTwist.lengthSq() < 1e-10) {
    _qTwist.identity();
  } else {
    _qTwist.normalize();
  }

  _qSwing.copy(q).multiply(_qTmp.copy(_qTwist).invert()).normalize();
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
 * Creates a RigAdapter from a character's rest pose so that IK, joint limits,
 * and mirroring operate identically in world space & a unified canonical frame
 * across both the procedural mannequin and arbitrary Mixamo/FBX/GLB skeletons.
 */
export function createRigAdapter(
  characterRoot: THREE.Object3D,
  slots: Record<string, THREE.Bone>,
  restPose: Map<string, BoneRestTransform>,
  restForwardWorld: THREE.Vector3,
  charLeftWorldInput?: THREE.Vector3
): RigAdapterLike {
  characterRoot.updateMatrixWorld(true);

  const forwardWorld = restForwardWorld.clone().normalize();
  if (forwardWorld.lengthSq() < 1e-6) forwardWorld.set(0, 0, 1);

  const charLeftWorld = charLeftWorldInput
    ? charLeftWorldInput.clone().normalize()
    : new THREE.Vector3(0, 1, 0).cross(forwardWorld).normalize();
  if (charLeftWorld.lengthSq() < 1e-6) charLeftWorld.set(1, 0, 0);

  const frames = new Map<string, CanonicalSlotFrame>();
  const scaleAnomalies: RigAdapterLike['scaleAnomalies'] = [];
  const scaleFlags: ScaleInspectionFlags = {
    hasNonUniformScale: false,
    hasNegativeScale: false,
    worldScale: [1, 1, 1],
  };

  for (const [slot, bone] of Object.entries(slots)) {
    const childDirWorld = resolveSlotChildDirectionWorld(slot, bone, slots, forwardWorld);

    const canonicalRestWorldQuat = new THREE.Quaternion();
    buildCanonicalBasisQuat(childDirWorld, forwardWorld, canonicalRestWorldQuat);

    const boneRestWorldQuat = new THREE.Quaternion();
    extractWorldRotationQuat(bone, boneRestWorldQuat, scaleFlags);

    const parentRestWorldQuat = new THREE.Quaternion();
    if (bone.parent) {
      extractWorldRotationQuat(bone.parent, parentRestWorldQuat);
    }

    if (scaleFlags.hasNonUniformScale || scaleFlags.hasNegativeScale) {
      scaleAnomalies.push({
        slot,
        boneName: bone.name,
        hasNonUniformScale: scaleFlags.hasNonUniformScale,
        hasNegativeScale: scaleFlags.hasNegativeScale,
        worldScale: [...scaleFlags.worldScale],
      });
    }

    // restOffset[slot] = inverse(canonicalWorldQuat) * boneRestWorldQuat
    const restOffset = canonicalRestWorldQuat.clone().invert().multiply(boneRestWorldQuat).normalize();

    const hingeWorld = computeLimbPlaneHingeWorld(slot, slots, forwardWorld);
    let hingeAxisLocal: THREE.Vector3 | null = null;
    let hingeAxisCanonical: THREE.Vector3 | null = null;
    if (hingeWorld) {
      hingeAxisLocal = hingeWorld
        .clone()
        .applyQuaternion(_qTmp.copy(boneRestWorldQuat).invert())
        .normalize();
      hingeAxisCanonical = hingeWorld
        .clone()
        .applyQuaternion(_qTmp.copy(canonicalRestWorldQuat).invert())
        .normalize();
    }

    frames.set(slot, {
      slot,
      canonicalRestWorldQuat,
      restOffset,
      boneRestWorldQuat,
      parentRestWorldQuat,
      childDirWorld,
      hingeAxisLocal,
      hingeAxisCanonical,
      hasNonUniformScale: scaleFlags.hasNonUniformScale,
      hasNegativeScale: scaleFlags.hasNegativeScale,
    });

    // Keep restPose.worldQuaternion synchronized to orthonormalized scale-safe rotation
    const rPose = restPose.get(bone.name);
    if (rPose) {
      rPose.worldQuaternion.copy(boneRestWorldQuat);
    }
  }

  const getCanonicalWorldQuaternion = (
    slot: string,
    bone: THREE.Bone,
    out = new THREE.Quaternion()
  ): THREE.Quaternion => {
    const frame = frames.get(slot);
    extractWorldRotationQuat(bone, _qBoneW);
    if (!frame) return out.copy(_qBoneW);
    return out.copy(_qBoneW).multiply(_qTmp.copy(frame.restOffset).invert()).normalize();
  };

  const setBoneFromCanonicalWorldQuaternion = (
    slot: string,
    bone: THREE.Bone,
    canonicalWorldQuat: THREE.Quaternion
  ): void => {
    const frame = frames.get(slot);
    if (frame) {
      _qBoneW.copy(canonicalWorldQuat).multiply(frame.restOffset).normalize();
    } else {
      _qBoneW.copy(canonicalWorldQuat).normalize();
    }

    if (bone.parent) {
      bone.parent.updateWorldMatrix(true, false);
      extractWorldRotationQuat(bone.parent, _qParentW);
      bone.quaternion.copy(_qParentW.invert().multiply(_qBoneW)).normalize();
    } else {
      bone.quaternion.copy(_qBoneW).normalize();
    }
  };

  const evaluateOrClampCanonicalLimit = (
    slot: string,
    bone: THREE.Bone,
    mutate: boolean
  ): boolean => {
    const limit = CANONICAL_JOINT_LIMITS[slot];
    const frame = frames.get(slot);
    if (!limit || !frame) return false;

    bone.parent?.updateWorldMatrix(true, false);
    bone.updateWorldMatrix(true, false);

    extractWorldRotationQuat(bone, _qBoneW);
    if (bone.parent) {
      extractWorldRotationQuat(bone.parent, _qParentW);
    } else {
      _qParentW.identity();
    }

    // Relative rotation delta expressed in canonical frame of `slot`
    // parentWorldDelta = parentWorld * inv(parentRestWorld)
    const parentWorldDelta = _qTmp
      .copy(_qParentW)
      .multiply(_qTmp2.copy(frame.parentRestWorldQuat).invert())
      .normalize();
    // boneWorldDelta = boneWorld * inv(boneRestWorld)
    const boneWorldDelta = _qParent
      .copy(_qBoneW)
      .multiply(_qTmp2.copy(frame.boneRestWorldQuat).invert())
      .normalize();
    // relWorldDelta = inv(parentWorldDelta) * boneWorldDelta
    const relWorldDelta = _qTmp.invert().multiply(boneWorldDelta).normalize();
    // canonDelta = inv(canonRest) * relWorldDelta * canonRest
    _qDelta
      .copy(frame.canonicalRestWorldQuat)
      .invert()
      .multiply(relWorldDelta)
      .multiply(frame.canonicalRestWorldQuat)
      .normalize();

    const twistAxis = _u.set(0, 1, 0);
    const flexAxis =
      limit.isHinge && frame.hingeAxisCanonical
        ? _e1.copy(frame.hingeAxisCanonical)
        : _e1.set(1, 0, 0);

    const { twistAngleDeg, flexAngleDeg, sideAngleDeg } = decomposeSwingTwistCanonical(
      _qDelta,
      twistAxis,
      flexAxis
    );

    const sideSign = slot.startsWith('Right') ? -1 : 1;
    const abductDeg = sideAngleDeg * sideSign;

    const clampedFlex = THREE.MathUtils.clamp(flexAngleDeg, limit.minFlex, limit.maxFlex);
    const clampedAbduct = THREE.MathUtils.clamp(abductDeg, limit.minAbduct, limit.maxAbduct);
    const clampedSide = clampedAbduct * sideSign;
    const clampedTwist = THREE.MathUtils.clamp(twistAngleDeg, limit.minTwist, limit.maxTwist);

    const eps = mutate ? 1e-4 : 1.0;
    const hitLimit =
      Math.abs(clampedFlex - flexAngleDeg) > eps ||
      Math.abs(clampedSide - sideAngleDeg) > eps ||
      Math.abs(clampedTwist - twistAngleDeg) > eps;

    if (mutate && hitLimit) {
      _u.set(0, 1, 0);
      _e1.copy(
        limit.isHinge && frame.hingeAxisCanonical ? frame.hingeAxisCanonical : _vA.set(1, 0, 0)
      );
      _e1.addScaledVector(_u, -_e1.dot(_u)).normalize();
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
      _qDelta.copy(_qSwing).multiply(_qTwist).normalize();

      // Reconstruct world quaternion:
      // relWorldDelta' = canonRest * clampedCanonDelta * inv(canonRest)
      // canonWorld' = parentWorldDelta * relWorldDelta' * canonRest = parentWorldDelta * canonRest * clampedCanonDelta
      const parentDeltaRebuilt = _qTmp
        .copy(_qParentW)
        .multiply(_qTmp2.copy(frame.parentRestWorldQuat).invert())
        .normalize();
      const targetCanonWorld = parentDeltaRebuilt
        .multiply(frame.canonicalRestWorldQuat)
        .multiply(_qDelta)
        .normalize();

      setBoneFromCanonicalWorldQuaternion(slot, bone, targetCanonWorld);
    }

    return hitLimit;
  };

  // Reflection quaternion transform across character sagittal plane (charLeftWorld normal):
  // Char frame: X = charLeftWorld, Y = worldUp, Z = forwardWorld
  const charBasisMat = new THREE.Matrix4().makeBasis(
    charLeftWorld,
    new THREE.Vector3(0, 1, 0),
    forwardWorld
  );
  const charBasisQ = new THREE.Quaternion().setFromRotationMatrix(charBasisMat).normalize();
  const charBasisQInv = charBasisQ.clone().invert();

  const computeMirroredSlotLocalQuaternion = (
    srcSlot: string,
    dstSlot: string,
    srcBone: THREE.Bone
  ): THREE.Quaternion | null => {
    const srcFrame = frames.get(srcSlot);
    const dstFrame = frames.get(dstSlot);
    if (!srcFrame || !dstFrame) return null;

    srcBone.parent?.updateWorldMatrix(true, false);
    srcBone.updateWorldMatrix(true, false);

    extractWorldRotationQuat(srcBone, _qBoneW);
    if (srcBone.parent) {
      extractWorldRotationQuat(srcBone.parent, _qParentW);
    } else {
      _qParentW.identity();
    }

    // Relative world delta of srcBone from its parent (in world rotation coordinates)
    const srcParentDelta = _qTmp
      .copy(_qParentW)
      .multiply(_qTmp2.copy(srcFrame.parentRestWorldQuat).invert())
      .normalize();
    const srcBoneWorldDelta = _qDelta
      .copy(_qBoneW)
      .multiply(_qTmp2.copy(srcFrame.boneRestWorldQuat).invert())
      .normalize();
    const relWorldDelta = srcParentDelta.invert().multiply(srcBoneWorldDelta).normalize();

    // Express in character rest basis (X = charLeft, Y = up, Z = forward) and reflect across sagittal plane (YZ)
    const charSpaceDelta = _qDelta
      .copy(charBasisQInv)
      .multiply(relWorldDelta)
      .multiply(charBasisQ)
      .normalize();
    charSpaceDelta
      .set(charSpaceDelta.x, -charSpaceDelta.y, -charSpaceDelta.z, charSpaceDelta.w)
      .normalize();
    const mirroredRelWorldDelta = _qTmp
      .copy(charBasisQ)
      .multiply(charSpaceDelta)
      .multiply(charBasisQInv)
      .normalize();

    // Parent-order-independent local quaternion in dst rest axes:
    // L_dst = inv(dstParentRestWorld) * mirroredRelWorldDelta * dstBoneRestWorld
    return dstFrame.parentRestWorldQuat
      .clone()
      .invert()
      .multiply(mirroredRelWorldDelta)
      .multiply(dstFrame.boneRestWorldQuat)
      .normalize();
  };

  const mirrorSlotPoseCanonical = (
    srcSlot: string,
    dstSlot: string,
    srcBone: THREE.Bone,
    dstBone: THREE.Bone
  ): boolean => {
    const q = computeMirroredSlotLocalQuaternion(srcSlot, dstSlot, srcBone);
    if (!q) return false;
    dstBone.quaternion.copy(q);
    return true;
  };

  return {
    restForwardWorld: forwardWorld,
    charLeftWorld,
    scaleAnomalies,
    getSlotFrame: (slot: string) => frames.get(slot),
    getCanonicalWorldQuaternion,
    setBoneFromCanonicalWorldQuaternion,
    clampSlotInCanonicalFrame: (slot: string, bone: THREE.Bone) =>
      evaluateOrClampCanonicalLimit(slot, bone, true),
    isSlotAtCanonicalLimit: (slot: string, bone: THREE.Bone) =>
      evaluateOrClampCanonicalLimit(slot, bone, false),
    computeMirroredSlotLocalQuaternion,
    mirrorSlotPoseCanonical,
  };
}

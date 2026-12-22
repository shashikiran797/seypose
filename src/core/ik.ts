import * as THREE from 'three';
import { createProceduralMannequin } from './mannequin';
import { extractWorldRotationQuat } from './rigAdapter';
import { ensureQuaternionHemisphere } from './poseState';
import type { PolePlaneStabilizer } from './dragSession';
import {
  buildHumanoidRig,
  clampBoneToAnatomicalLimit,
  measureLimbLengthsFromSlots,
  validateRigBones,
} from './rigSchema';
import { createSyntheticMixamoXBotRuntime } from './rigDiagnostics';
import type {
  CharacterData,
  CharacterProportions,
  CharacterRuntime,
  HoldStabilityItem,
  IKLimb,
  IKTargetKey,
  ProgressiveLayerResult,
  RigHoldVerificationResult,
  SelfTestCheckItem,
  SelfTestReport,
} from './types';

// Pre-allocated scratch math objects (zero GC in render/solve loop)
const _posA = new THREE.Vector3();
const _posB = new THREE.Vector3();
const _posC = new THREE.Vector3();
const _target = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _dirAT = new THREE.Vector3();
const _poleOrtho = new THREE.Vector3();
const _bNew = new THREE.Vector3();
const _curDir1 = new THREE.Vector3();
const _desDir1 = new THREE.Vector3();
const _curDir2 = new THREE.Vector3();
const _desDir2 = new THREE.Vector3();
const _perpCur = new THREE.Vector3();
const _perpDes = new THREE.Vector3();
const _crossTmp = new THREE.Vector3();
const _nudgeDir = new THREE.Vector3();
const _perpAxis = new THREE.Vector3();
const _fromN = new THREE.Vector3();
const _toN = new THREE.Vector3();
const _basisX = new THREE.Vector3();
const _basisY = new THREE.Vector3();
const _basisZ = new THREE.Vector3();
const _hingeWorld = new THREE.Vector3();
const _hingeAlignFrom = new THREE.Vector3();
const _hingeAlignTo = new THREE.Vector3();
const _basisMat = new THREE.Matrix4();
const _parentWorldQ = new THREE.Quaternion();
const _worldQ = new THREE.Quaternion();
const _canonQ = new THREE.Quaternion();
const _alignQ = new THREE.Quaternion();
const _deltaQ = new THREE.Quaternion();
const _fkRootQ = new THREE.Quaternion();
const _fkMidQ = new THREE.Quaternion();
const _fkEndQ = new THREE.Quaternion();
const _effWorldQ = new THREE.Quaternion();
const _targetWorldQ = new THREE.Quaternion();
const _charForward = new THREE.Vector3();
const _prevRootQ = new THREE.Quaternion();
const _prevMidQ = new THREE.Quaternion();
const _prevEndQ = new THREE.Quaternion();
const _bendDeltaQ = new THREE.Quaternion();
const _twistDeltaQ = new THREE.Quaternion();
const _identityQ = new THREE.Quaternion();
const _stabDesiredPole = new THREE.Vector3();
const _stabPoleDir = new THREE.Vector3();

/**
 * Safely computes the minimal rotation quaternion from unit direction `from` to `to`,
 * guarding against zero-length vectors and antiparallel vectors (dot < -0.9999).
 */
export function safeSetFromUnitVectors(
  from: THREE.Vector3,
  to: THREE.Vector3,
  out: THREE.Quaternion
): THREE.Quaternion {
  const fLenSq = from.lengthSq();
  const tLenSq = to.lengthSq();
  if (fLenSq < 1e-10 || tLenSq < 1e-10) {
    return out.identity();
  }

  _fromN.copy(from).divideScalar(Math.sqrt(fLenSq));
  _toN.copy(to).divideScalar(Math.sqrt(tLenSq));

  const dot = _fromN.dot(_toN);
  if (dot > 0.999999) {
    return out.identity();
  }
  if (dot < -0.9999) {
    // Antiparallel: pick any perpendicular axis to rotate 180 deg
    _perpAxis.set(1, 0, 0).cross(_fromN);
    if (_perpAxis.lengthSq() < 1e-6) {
      _perpAxis.set(0, 1, 0).cross(_fromN);
    }
    _perpAxis.normalize();
    return out.setFromAxisAngle(_perpAxis, Math.PI);
  }
  return out.setFromUnitVectors(_fromN, _toN);
}

function sanitizeQuaternion(q: THREE.Quaternion, fallback?: THREE.Quaternion): void {
  if (
    !Number.isFinite(q.x) ||
    !Number.isFinite(q.y) ||
    !Number.isFinite(q.z) ||
    !Number.isFinite(q.w) ||
    q.lengthSq() < 1e-12
  ) {
    if (fallback) {
      q.copy(fallback);
    } else {
      q.identity();
    }
  } else {
    q.normalize();
  }
}

/**
 * Writes a desired world-space proper rotation quaternion onto a bone using
 * rotation-only parent world decomposition (never Euler angles / bone.rotation).
 */
function setBoneWorldQuaternionScaleSafe(
  bone: THREE.Bone,
  worldQuat: THREE.Quaternion
): void {
  if (bone.parent) {
    bone.parent.updateWorldMatrix(true, false);
    extractWorldRotationQuat(bone.parent, _parentWorldQ);
    bone.quaternion.copy(_parentWorldQ.invert().multiply(worldQuat)).normalize();
  } else {
    bone.quaternion.copy(worldQuat).normalize();
  }
}

/**
 * Applies non-destructive bone proportion scaling relative to the stored HumanoidRig restPose,
 * and updates active limb segment lengths so IK stays exact.
 */
export function applyCharacterProportions(
  runtime: CharacterRuntime,
  proportions: CharacterProportions
): void {
  const { humanoidRig, rootGroup } = runtime;

  // Adult (0) <-> Child (1) anatomical ratio preset blending
  const child = THREE.MathUtils.clamp(proportions.adultChild ?? 0, 0, 1);
  const effHeight = proportions.height * THREE.MathUtils.lerp(1.0, 0.72, child);
  const effHeadSize = proportions.headSize * THREE.MathUtils.lerp(1.0, 1.46, child);
  const effTorso = proportions.torsoLength * THREE.MathUtils.lerp(1.0, 0.9, child);
  const effShoulders = proportions.shoulderWidth * THREE.MathUtils.lerp(1.0, 0.84, child);
  const effArmLen = proportions.armLength * THREE.MathUtils.lerp(1.0, 0.88, child);
  const effLegLen = proportions.legLength * THREE.MathUtils.lerp(1.0, 0.78, child);

  const legacyThick = proportions.limbThickness ?? 1.0;
  const childFullness = THREE.MathUtils.lerp(1.0, 1.1, child);
  const effUpperArmThick = THREE.MathUtils.clamp(
    (proportions.upperArmThickness ?? legacyThick) * childFullness,
    0.55,
    1.8
  );
  const effLowerArmThick = THREE.MathUtils.clamp(
    (proportions.lowerArmThickness ?? legacyThick) * childFullness,
    0.55,
    1.8
  );
  const effHandScale = THREE.MathUtils.clamp(proportions.handScale ?? 1.0, 0.55, 1.7);
  const effThighThick = THREE.MathUtils.clamp(
    (proportions.thighThickness ?? legacyThick) * childFullness,
    0.55,
    1.8
  );
  const effLowerLegThick = THREE.MathUtils.clamp(
    (proportions.lowerLegThickness ?? legacyThick) * childFullness,
    0.55,
    1.8
  );

  // Overall height scales the placement rootGroup uniformly
  rootGroup.scale.setScalar(effHeight);

  // Track the exact applied relative scale multiplier on every slot so child bones
  // counter-scale accurately and NEVER compound distortion or drift apart.
  const applied = new Map<string, THREE.Vector3>();
  const ONE = new THREE.Vector3(1, 1, 1);

  const resetPosAndScale = (slot: string) => {
    const bone = humanoidRig.getBone(slot);
    if (!bone) return;
    const rest = humanoidRig.restPose.get(bone.name);
    if (!rest) return;
    bone.position.copy(rest.localPosition);
    bone.scale.copy(rest.localScale);
  };

  // Detect the dominant local axis along which a bone extends toward its primary child
  const getLongitudinalAxis = (bone: THREE.Bone, childSlot?: string): 0 | 1 | 2 => {
    const childBone = childSlot ? humanoidRig.getBone(childSlot) : undefined;
    const refChild =
      childBone ?? (bone.children.find((c) => c instanceof THREE.Bone) as THREE.Bone | undefined);
    const rest = refChild ? humanoidRig.restPose.get(refChild.name) : undefined;
    const p = rest?.localPosition ?? refChild?.position;
    if (!p) return 1;
    const ax = Math.abs(p.x);
    const ay = Math.abs(p.y);
    const az = Math.abs(p.z);
    if (ax >= ay && ax >= az) return 0;
    if (az >= ax && az >= ay) return 2;
    return 1;
  };

  // Apply desired world-relative scale along longitudinal & radial axes while keeping
  // bone.position anchored at rest so mesh segments stretch seamlessly with ZERO gaps.
  const applySegmentScale = (
    slot: string,
    childSlot: string | undefined,
    parentSlot: string | null,
    lengthFactor: number,
    radialFactor: number
  ): THREE.Vector3 => {
    const bone = humanoidRig.getBone(slot);
    const rest = bone ? humanoidRig.restPose.get(bone.name) : undefined;
    const pScale = (parentSlot ? applied.get(parentSlot) : undefined) ?? ONE;
    if (!bone || !rest) {
      applied.set(slot, pScale.clone());
      return pScale.clone();
    }
    bone.position.copy(rest.localPosition);
    const axis = getLongitudinalAxis(bone, childSlot);
    const desired = new THREE.Vector3(
      axis === 0 ? lengthFactor : radialFactor,
      axis === 1 ? lengthFactor : radialFactor,
      axis === 2 ? lengthFactor : radialFactor
    );
    bone.scale.set(
      (rest.localScale.x * desired.x) / Math.max(pScale.x, 0.2),
      (rest.localScale.y * desired.y) / Math.max(pScale.y, 0.2),
      (rest.localScale.z * desired.z) / Math.max(pScale.z, 0.2)
    );
    applied.set(slot, desired);
    return desired;
  };

  const applyUniformEndScale = (
    slot: string,
    parentSlot: string | null,
    uniformFactor: number
  ): void => {
    const bone = humanoidRig.getBone(slot);
    const rest = bone ? humanoidRig.restPose.get(bone.name) : undefined;
    const pScale = (parentSlot ? applied.get(parentSlot) : undefined) ?? ONE;
    if (!bone || !rest) return;
    bone.position.copy(rest.localPosition);
    bone.scale.set(
      (rest.localScale.x * uniformFactor) / Math.max(pScale.x, 0.2),
      (rest.localScale.y * uniformFactor) / Math.max(pScale.y, 0.2),
      (rest.localScale.z * uniformFactor) / Math.max(pScale.z, 0.2)
    );
    applied.set(slot, new THREE.Vector3(uniformFactor, uniformFactor, uniformFactor));
  };

  // Ensure Hips stays at rest scale (translation is pose data)
  const hipsBone = humanoidRig.getBone('Hips');
  if (hipsBone) {
    const hipsRest = humanoidRig.restPose.get(hipsBone.name);
    if (hipsRest) hipsBone.scale.copy(hipsRest.localScale);
  }
  applied.set('Hips', ONE.clone());

  // Torso chain: seamless stretch along each spine bone, neck compactness for child ratio
  applySegmentScale('Spine', 'Spine1', 'Hips', effTorso, 1.0);
  applySegmentScale('Spine1', 'Spine2', 'Spine', effTorso, 1.0);
  applySegmentScale('Spine2', 'Neck', 'Spine1', effTorso, 1.0);
  applySegmentScale('Neck', 'Head', 'Spine2', effTorso * THREE.MathUtils.lerp(1.0, 0.86, child), 1.0);
  applyUniformEndScale('Head', 'Neck', effHeadSize);

  // Shoulders & Arms (zero gap stretching!)
  for (const side of ['Left', 'Right'] as const) {
    const shSlot = `${side}Shoulder`;
    const upArmSlot = `${side}Arm`;
    const foreSlot = `${side}ForeArm`;
    const handSlot = `${side}Hand`;
    const hasShoulder = Boolean(humanoidRig.getBone(shSlot));
    if (hasShoulder) {
      applySegmentScale(shSlot, upArmSlot, 'Spine2', effShoulders, 1.0);
    } else {
      resetPosAndScale(shSlot);
    }
    const armParent = hasShoulder ? shSlot : 'Spine2';
    applySegmentScale(upArmSlot, foreSlot, armParent, effArmLen, effUpperArmThick);
    applySegmentScale(foreSlot, handSlot, upArmSlot, effArmLen, effLowerArmThick);
    applyUniformEndScale(handSlot, foreSlot, effHandScale);
  }

  // Legs: Thighs (upper legs) & Lower legs (zero gap stretching!)
  for (const side of ['Left', 'Right'] as const) {
    const thighSlot = `${side}UpLeg`;
    const legSlot = `${side}Leg`;
    const footSlot = `${side}Foot`;
    applySegmentScale(thighSlot, legSlot, 'Hips', effLegLen, effThighThick);
    applySegmentScale(legSlot, footSlot, thighSlot, effLegLen, effLowerLegThick);
    applyUniformEndScale(footSlot, legSlot, 1.0);
  }

  rootGroup.updateMatrixWorld(true);

  // Update cached limb lengths to match live proportioned bone offsets
  humanoidRig.activeLimbLengths = measureLimbLengthsFromSlots(humanoidRig.slots);
}

/**
 * Analytic Two-Bone IK solver operating exclusively in world space and RigAdapter's
 * canonical frame, with scale-safe rotation extraction, rest-pose hinge alignment,
 * FK<->IK blend, and canonical swing-twist limits. Never reads/writes local Eulers.
 */
export function solveTwoBoneIK(
  rootBone: THREE.Bone,
  midBone: THREE.Bone,
  endBone: THREE.Bone,
  upperLen: number,
  lowerLen: number,
  targetWorldPos: THREE.Vector3,
  poleWorldPos: THREE.Vector3,
  effectorWorldQuat: THREE.Quaternion | null,
  blend: number,
  anatomicalLimits: boolean,
  slots: [string, string, string],
  runtime: CharacterRuntime,
  limitHitBones: Set<string>,
  poleStabilizer?: PolePlaneStabilizer
): void {
  if (blend <= 0.001) return;
  if (upperLen < 1e-4 || lowerLen < 1e-4) return;

  // Save current FK local rotations for blending, hemisphere continuity & NaN recovery
  _fkRootQ.copy(rootBone.quaternion);
  _fkMidQ.copy(midBone.quaternion);
  _fkEndQ.copy(endBone.quaternion);
  _prevRootQ.copy(rootBone.quaternion);
  _prevMidQ.copy(midBone.quaternion);
  _prevEndQ.copy(endBone.quaternion);

  // Update world transforms before reading positions
  rootBone.parent?.updateWorldMatrix(true, false);
  rootBone.updateWorldMatrix(true, true);

  rootBone.getWorldPosition(_posA);
  midBone.getWorldPosition(_posB);
  endBone.getWorldPosition(_posC);

  _curDir1.subVectors(_posB, _posA);
  _curDir2.subVectors(_posC, _posB);
  if (_curDir1.lengthSq() < 1e-10 || _curDir2.lengthSq() < 1e-10) return;
  _curDir1.normalize();
  _curDir2.normalize();

  _target.copy(targetWorldPos);
  _pole.copy(poleWorldPos);

  // Handle target directly on rootBone
  const rawDistSq = _posA.distanceToSquared(_target);
  if (rawDistSq < 1e-8) {
    _dirAT.copy(_curDir1);
    _target.copy(_posA).addScaledVector(_dirAT, 0.02);
  } else {
    _dirAT.subVectors(_target, _posA).normalize();
  }

  // Orthogonal component of pole vector relative to root->target
  const fwd = computeCharacterForwardWorld(runtime, _charForward);
  if (poleStabilizer) {
    const limbKey: IKLimb =
      slots[1] === 'LeftLeg'
        ? 'leftLeg'
        : slots[1] === 'RightLeg'
          ? 'rightLeg'
          : slots[1] === 'LeftForeArm'
            ? 'leftArm'
            : 'rightArm';
    _stabDesiredPole.subVectors(_pole, _posA);
    poleStabilizer.stabilize(limbKey, _dirAT, _stabDesiredPole, fwd, _stabPoleDir);
    _poleOrtho.copy(_stabPoleDir);
  } else {
    _poleOrtho.subVectors(_pole, _posA);
    _poleOrtho.addScaledVector(_dirAT, -_poleOrtho.dot(_dirAT));
    if (_poleOrtho.lengthSq() < 1e-6) {
      const isKneeFallback = slots[1] === 'LeftLeg' || slots[1] === 'RightLeg';
      _poleOrtho.copy(fwd).multiplyScalar(isKneeFallback ? 1 : -1);
      _poleOrtho.addScaledVector(_dirAT, -_poleOrtho.dot(_dirAT));
      if (_poleOrtho.lengthSq() < 1e-6) {
        _poleOrtho.set(0, 1, 0).addScaledVector(_dirAT, -_dirAT.y);
        if (_poleOrtho.lengthSq() < 1e-6) {
          _poleOrtho.set(1, 0, 0).addScaledVector(_dirAT, -_dirAT.x);
        }
      }
    }
    _poleOrtho.normalize();
  }

  // Clamp distance to reachable [|upper - lower| + eps, upper + lower - eps]
  const minReach = Math.max(Math.abs(upperLen - lowerLen) + 0.004, 0.015);
  const maxReach = upperLen + lowerLen - 0.0015;
  const dist = THREE.MathUtils.clamp(_posA.distanceTo(_target), minReach, maxReach);

  // Law of cosines for elbow/knee world position
  const cosAlpha = THREE.MathUtils.clamp(
    (upperLen * upperLen + dist * dist - lowerLen * lowerLen) / (2 * upperLen * dist),
    -1,
    1
  );
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

  _bNew
    .copy(_posA)
    .addScaledVector(_dirAT, upperLen * cosAlpha)
    .addScaledVector(_poleOrtho, upperLen * sinAlpha);

  _desDir1.subVectors(_bNew, _posA).normalize();
  _desDir2.subVectors(_target, _bNew);
  if (_desDir2.lengthSq() < 1e-8) {
    _desDir2.copy(_dirAT);
  } else {
    _desDir2.normalize();
  }

  const rigAdapter = runtime.humanoidRig.rigAdapter;
  const rootFrame = rigAdapter?.getSlotFrame(slots[0]);
  const midFrame = rigAdapter?.getSlotFrame(slots[1]);

  if (rigAdapter && rootFrame && midFrame) {
    // Closed-form, state-independent canonical frame solve:
    // Both upper & lower directions lie in plane (dirAT, poleOrtho), so hinge plane normal is exact.
    const isKnee = slots[1] === 'LeftLeg' || slots[1] === 'RightLeg';
    _hingeWorld.crossVectors(_poleOrtho, _dirAT);
    if (isKnee) _hingeWorld.negate();
    if (_hingeWorld.lengthSq() < 1e-8) {
      _hingeWorld.set(1, 0, 0);
    } else {
      _hingeWorld.normalize();
    }

    // Upper bone canonical orientation: Y = _desDir1, X = _hingeWorld, Z = X x Y
    _basisX.copy(_hingeWorld);
    _basisY.copy(_desDir1);
    _basisZ.crossVectors(_basisX, _basisY).normalize();
    _basisMat.makeBasis(_basisX, _basisY, _basisZ);
    _canonQ.setFromRotationMatrix(_basisMat).normalize();

    rigAdapter.setBoneFromCanonicalWorldQuaternion(slots[0], rootBone, _canonQ);
    rootBone.updateWorldMatrix(true, true);

    // Mid bone canonical orientation: Y = _desDir2, X = _hingeWorld (aligned to rest limb-plane hinge)
    _basisX.copy(_hingeWorld);
    _basisY.copy(_desDir2);
    _basisZ.crossVectors(_basisX, _basisY).normalize();
    _basisMat.makeBasis(_basisX, _basisY, _basisZ);
    _canonQ.setFromRotationMatrix(_basisMat).normalize();

    // If rest limb-plane hinge axis differs slightly around canonical Y from (+1,0,0)/(-1,0,0),
    // rotate around canonical Y so the physical rest hinge axis matches the bend plane normal.
    if (midFrame.hingeAxisCanonical) {
      _hingeAlignFrom.set(midFrame.hingeAxisCanonical.x, 0, midFrame.hingeAxisCanonical.z);
      if (_hingeAlignFrom.lengthSq() > 1e-6) {
        _hingeAlignFrom.normalize();
        _hingeAlignTo.set(isKnee ? -1 : 1, 0, 0);
        safeSetFromUnitVectors(_hingeAlignFrom, _hingeAlignTo, _alignQ);
        _canonQ.multiply(_alignQ).normalize();
      }
    }

    rigAdapter.setBoneFromCanonicalWorldQuaternion(slots[1], midBone, _canonQ);
    midBone.updateWorldMatrix(true, true);
  } else {
    // Fallback for partial rigs missing RigAdapter canonical frames
    if (Math.abs(_curDir1.dot(_curDir2)) > 0.996) {
      _nudgeDir.copy(_curDir1).addScaledVector(_poleOrtho, -0.22).normalize();
      safeSetFromUnitVectors(_curDir2, _nudgeDir, _deltaQ);
      extractWorldRotationQuat(midBone, _worldQ);
      _worldQ.premultiply(_deltaQ);
      setBoneWorldQuaternionScaleSafe(midBone, _worldQ);
      rootBone.updateWorldMatrix(true, true);
      midBone.getWorldPosition(_posB);
      endBone.getWorldPosition(_posC);
      _curDir1.subVectors(_posB, _posA).normalize();
      _curDir2.subVectors(_posC, _posB).normalize();
    }

    safeSetFromUnitVectors(_curDir1, _desDir1, _deltaQ);
    extractWorldRotationQuat(rootBone, _worldQ);
    _worldQ.premultiply(_deltaQ);
    setBoneWorldQuaternionScaleSafe(rootBone, _worldQ);
    rootBone.updateWorldMatrix(true, true);

    midBone.getWorldPosition(_posB);
    endBone.getWorldPosition(_posC);
    _curDir2.subVectors(_posC, _posB);
    _desDir2.subVectors(_target, _posB);
    if (_curDir2.lengthSq() > 1e-8 && _desDir2.lengthSq() > 1e-8) {
      _curDir2.normalize();
      _desDir2.normalize();
      _perpCur.copy(_curDir2).addScaledVector(_desDir1, -_curDir2.dot(_desDir1));
      _perpDes.copy(_desDir2).addScaledVector(_desDir1, -_desDir2.dot(_desDir1));
      if (_perpCur.lengthSq() > 1e-6 && _perpDes.lengthSq() > 1e-6) {
        _perpCur.normalize();
        _perpDes.normalize();
        const dot = THREE.MathUtils.clamp(_perpCur.dot(_perpDes), -1, 1);
        let angle = Math.acos(dot);
        _crossTmp.crossVectors(_perpCur, _perpDes);
        if (_crossTmp.dot(_desDir1) < 0) angle = -angle;
        _deltaQ.setFromAxisAngle(_desDir1, angle);
        extractWorldRotationQuat(rootBone, _worldQ);
        _worldQ.premultiply(_deltaQ);
        setBoneWorldQuaternionScaleSafe(rootBone, _worldQ);
        rootBone.updateWorldMatrix(true, true);
      }
    }

    midBone.getWorldPosition(_posB);
    endBone.getWorldPosition(_posC);
    _curDir2.subVectors(_posC, _posB);
    _desDir2.subVectors(_target, _posB);
    if (_desDir2.lengthSq() < 1e-8) _desDir2.copy(_dirAT);
    safeSetFromUnitVectors(_curDir2, _desDir2, _deltaQ);
    extractWorldRotationQuat(midBone, _worldQ);
    _worldQ.premultiply(_deltaQ);
    setBoneWorldQuaternionScaleSafe(midBone, _worldQ);
    midBone.updateWorldMatrix(true, true);
  }

  // Step 4: Match end effector world rotation (hand / foot) cleanly without Euler/scale corruption
  if (effectorWorldQuat) {
    setBoneWorldQuaternionScaleSafe(endBone, effectorWorldQuat);
  }

  // Step 5: FK <-> IK blend
  if (blend < 0.999) {
    rootBone.quaternion.slerpQuaternions(_fkRootQ, rootBone.quaternion, blend).normalize();
    midBone.quaternion.slerpQuaternions(_fkMidQ, midBone.quaternion, blend).normalize();
    if (effectorWorldQuat) {
      endBone.quaternion.slerpQuaternions(_fkEndQ, endBone.quaternion, blend).normalize();
    }
    rootBone.updateWorldMatrix(true, true);
  }

  // Step 6: Post-solve canonical Swing-Twist anatomical joint limits (hinge-aware for elbows & knees)
  if (anatomicalLimits) {
    if (rigAdapter) {
      if (rigAdapter.clampSlotInCanonicalFrame(slots[0], rootBone)) {
        limitHitBones.add(rootBone.name);
      }
      rootBone.updateWorldMatrix(true, true);
      if (rigAdapter.clampSlotInCanonicalFrame(slots[1], midBone)) {
        limitHitBones.add(midBone.name);
      }
      midBone.updateWorldMatrix(true, true);
      if (rigAdapter.clampSlotInCanonicalFrame(slots[2], endBone)) {
        limitHitBones.add(endBone.name);
      }
    } else {
      const { restPose } = runtime.humanoidRig;
      const r0 = restPose.get(rootBone.name);
      const r1 = restPose.get(midBone.name);
      const r2 = restPose.get(endBone.name);
      if (r0 && clampBoneToAnatomicalLimit(rootBone, slots[0], r0.localQuaternion, r0.twistAxisLocal, r0.flexAxisLocal)) {
        limitHitBones.add(rootBone.name);
      }
      if (r1 && clampBoneToAnatomicalLimit(midBone, slots[1], r1.localQuaternion, r1.twistAxisLocal, r1.flexAxisLocal)) {
        limitHitBones.add(midBone.name);
      }
      if (r2 && clampBoneToAnatomicalLimit(endBone, slots[2], r2.localQuaternion, r2.twistAxisLocal, r2.flexAxisLocal)) {
        limitHitBones.add(endBone.name);
      }
    }
  }

  // Step 7: Guard against any NaN quaternions and preserve hemisphere continuity
  sanitizeQuaternion(rootBone.quaternion, _fkRootQ);
  sanitizeQuaternion(midBone.quaternion, _fkMidQ);
  sanitizeQuaternion(endBone.quaternion, _fkEndQ);
  ensureQuaternionHemisphere(
    rootBone.quaternion,
    _prevRootQ.x,
    _prevRootQ.y,
    _prevRootQ.z,
    _prevRootQ.w
  );
  ensureQuaternionHemisphere(
    midBone.quaternion,
    _prevMidQ.x,
    _prevMidQ.y,
    _prevMidQ.z,
    _prevMidQ.w
  );
  ensureQuaternionHemisphere(
    endBone.quaternion,
    _prevEndQ.x,
    _prevEndQ.y,
    _prevEndQ.z,
    _prevEndQ.w
  );

  rootBone.updateWorldMatrix(true, true);
}

/**
 * Weighted CCD + Look-At solver across Spine -> Spine1 -> Spine2 -> Neck -> Head.
 * Respects `spineStiffness` (0..1) and clamps in canonical frame via RigAdapter.
 */
export function solveHeadLookAtIK(
  runtime: CharacterRuntime,
  headTargetWorld: THREE.Vector3,
  anatomicalLimits: boolean,
  limitHitBones: Set<string>,
  spineStiffness = 0.35
): void {
  const { humanoidRig } = runtime;
  const head = humanoidRig.getBone('Head');
  if (!head) return;

  const spineFlexFactor = THREE.MathUtils.clamp(1 - spineStiffness * 0.88, 0.08, 1);

  const chainSpecs: Array<{ slot: string; baseWeight: number; isHead?: boolean }> = [
    { slot: 'Spine', baseWeight: 0.2 * spineFlexFactor },
    { slot: 'Spine1', baseWeight: 0.3 * spineFlexFactor },
    { slot: 'Spine2', baseWeight: 0.3 * spineFlexFactor },
    { slot: 'Neck', baseWeight: 0.2 + 0.25 * (1 - spineFlexFactor) },
    { slot: 'Head', baseWeight: 0.85, isHead: true },
  ];

  const activeChain = chainSpecs
    .map((spec) => ({ ...spec, bone: humanoidRig.getBone(spec.slot) }))
    .filter((item): item is typeof item & { bone: THREE.Bone } => Boolean(item.bone));

  if (activeChain.length === 0) return;

  const localForward = humanoidRig.headLocalForward;
  const rigAdapter = humanoidRig.rigAdapter;

  for (let iter = 0; iter < 12; iter++) {
    let maxStepRad = 0;
    for (const item of activeChain) {
      const { bone, slot, baseWeight, isHead } = item;
      bone.parent?.updateWorldMatrix(true, false);
      bone.updateWorldMatrix(true, true);

      // Always aim Head's gaze vector from Head position toward headTargetWorld
      // so Spine2, Neck, and Head share one consistent goal without CCD fighting.
      head.getWorldPosition(_posA);
      _desDir1.subVectors(headTargetWorld, _posA);
      if (_desDir1.lengthSq() < 1e-5) continue;
      _desDir1.normalize();

      extractWorldRotationQuat(isHead ? bone : head, _worldQ);
      _curDir1.copy(localForward).applyQuaternion(_worldQ).normalize();

      const errCos = THREE.MathUtils.clamp(_curDir1.dot(_desDir1), -1, 1);
      const errAngle = Math.acos(errCos);
      if (errAngle < 1e-4) continue;

      safeSetFromUnitVectors(_curDir1, _desDir1, _deltaQ);
      extractWorldRotationQuat(bone, _worldQ);
      _targetWorldQ.copy(_deltaQ).multiply(_worldQ).normalize();
      const weight = THREE.MathUtils.clamp(baseWeight * (iter === 0 ? 0.72 : 0.6), 0.02, 0.95);
      _worldQ.slerp(_targetWorldQ, weight);
      maxStepRad = Math.max(maxStepRad, errAngle * weight);

      setBoneWorldQuaternionScaleSafe(bone, _worldQ);

      if (anatomicalLimits) {
        if (rigAdapter) {
          if (rigAdapter.clampSlotInCanonicalFrame(slot, bone)) {
            limitHitBones.add(bone.name);
          }
        } else {
          const rest = humanoidRig.restPose.get(bone.name);
          if (rest && clampBoneToAnatomicalLimit(bone, slot, rest.localQuaternion, rest.twistAxisLocal, rest.flexAxisLocal)) {
            limitHitBones.add(bone.name);
          }
        }
      }

      sanitizeQuaternion(bone.quaternion);
      bone.updateWorldMatrix(true, true);
    }
    if (maxStepRad < 1e-4) break;
  }
}

/**
 * Computes live character facing (+Z in character space) in world coordinates
 * using scale-safe rotation extraction.
 */
export function computeCharacterForwardWorld(
  runtime: CharacterRuntime,
  out = new THREE.Vector3()
): THREE.Vector3 {
  const { humanoidRig } = runtime;
  out.copy(humanoidRig.restForwardWorld);
  const hipsBone = humanoidRig.getBone('Hips');
  const hipsRest = humanoidRig.restPose.get(hipsBone?.name ?? '');
  const hipsFrame = humanoidRig.rigAdapter?.getSlotFrame('Hips');
  if (hipsBone && (hipsFrame || hipsRest)) {
    extractWorldRotationQuat(hipsBone, _worldQ);
    const restWorldQ = hipsFrame ? hipsFrame.boneRestWorldQuat : hipsRest!.worldQuaternion;
    _deltaQ.copy(_worldQ).multiply(_parentWorldQ.copy(restWorldQ).invert());
    out.applyQuaternion(_deltaQ);
    out.y = 0;
    if (out.lengthSq() > 1e-5) {
      return out.normalize();
    }
  }
  extractWorldRotationQuat(runtime.rootGroup, _worldQ);
  out.copy(humanoidRig.restForwardWorld).applyQuaternion(_worldQ);
  out.y = 0;
  if (out.lengthSq() < 1e-5) out.set(0, 0, 1);
  return out.normalize();
}

/**
 * Computes a pole target 0.35 units from the elbow/knee joint along the current bend
 * direction (used for initial handle placement & sync from skeleton).
 */
export function computePoleTargetPosition(
  runtime: CharacterRuntime,
  limb: IKLimb,
  charForwardWorld?: THREE.Vector3
): [number, number, number] {
  const { humanoidRig } = runtime;
  const spec: Record<IKLimb, { slots: [string, string, string]; isKnee: boolean }> = {
    leftArm: { slots: ['LeftArm', 'LeftForeArm', 'LeftHand'], isKnee: false },
    rightArm: { slots: ['RightArm', 'RightForeArm', 'RightHand'], isKnee: false },
    leftLeg: { slots: ['LeftUpLeg', 'LeftLeg', 'LeftFoot'], isKnee: true },
    rightLeg: { slots: ['RightUpLeg', 'RightLeg', 'RightFoot'], isKnee: true },
  };
  const { slots, isKnee } = spec[limb];
  const rootB = humanoidRig.getBone(slots[0]);
  const midB = humanoidRig.getBone(slots[1]);
  const endB = humanoidRig.getBone(slots[2]);

  if (!midB) return [0, 1, 0];
  midB.getWorldPosition(_posB);

  const fwd = charForwardWorld
    ? _charForward.copy(charForwardWorld)
    : computeCharacterForwardWorld(runtime, _charForward);

  const dirSign = isKnee ? 1 : -1;

  if (rootB && endB) {
    rootB.getWorldPosition(_posA);
    endB.getWorldPosition(_posC);
    _dirAT.subVectors(_posC, _posA);
    const lenSq = _dirAT.lengthSq();
    if (lenSq > 1e-6) {
      _dirAT.divideScalar(Math.sqrt(lenSq));
      _curDir1.subVectors(_posB, _posA);
      const projScalar = _curDir1.dot(_dirAT);
      _poleOrtho.copy(_curDir1).addScaledVector(_dirAT, -projScalar);

      if (_poleOrtho.lengthSq() > 0.015 * 0.015) {
        _poleOrtho.normalize();
        _posB.addScaledVector(_poleOrtho, 0.35);
        return [_posB.x, _posB.y, _posB.z];
      }

      _poleOrtho.copy(fwd).multiplyScalar(dirSign);
      _poleOrtho.addScaledVector(_dirAT, -_poleOrtho.dot(_dirAT));
      if (_poleOrtho.lengthSq() > 1e-5) {
        _poleOrtho.normalize();
        _posB.addScaledVector(_poleOrtho, 0.35);
        return [_posB.x, _posB.y, _posB.z];
      }
    }
  }

  _posB.addScaledVector(fwd, 0.35 * dirSign);
  return [_posB.x, _posB.y, _posB.z];
}

/**
 * Computes a state-independent anatomical pole position for IK solving when the user is
 * not directly dragging a pole handle. Depends ONLY on root bone position, target position,
 * and Hips character-forward (never on mutable midBone), eliminating 100% of hold feedback jitter.
 */
function computeStableAnatomicalPole(
  runtime: CharacterRuntime,
  limb: IKLimb,
  rootBone: THREE.Bone,
  targetWorldPos: THREE.Vector3,
  outPole: THREE.Vector3
): THREE.Vector3 {
  rootBone.getWorldPosition(_posA);
  _dirAT.subVectors(targetWorldPos, _posA);
  if (_dirAT.lengthSq() < 1e-8) {
    _dirAT.set(0, -1, 0);
  } else {
    _dirAT.normalize();
  }

  const fwd = computeCharacterForwardWorld(runtime, _charForward);
  const isKnee = limb === 'leftLeg' || limb === 'rightLeg';
  const dirSign = isKnee ? 1 : -1;

  _poleOrtho.copy(fwd).multiplyScalar(dirSign);
  _poleOrtho.addScaledVector(_dirAT, -_poleOrtho.dot(_dirAT));
  if (_poleOrtho.lengthSq() < 1e-4) {
    // When kicking/reaching parallel to character forward, knees go UP (+Y), elbows go DOWN (-Y)
    _poleOrtho.set(0, isKnee ? 1 : -1, 0);
    _poleOrtho.addScaledVector(_dirAT, -_poleOrtho.dot(_dirAT));
    if (_poleOrtho.lengthSq() < 1e-4) {
      _poleOrtho.set(limb.startsWith('left') ? 1 : -1, 0, 0);
      _poleOrtho.addScaledVector(_dirAT, -_poleOrtho.dot(_dirAT));
    }
  }
  _poleOrtho.normalize();

  outPole.copy(_posA).lerp(targetWorldPos, 0.5).addScaledVector(_poleOrtho, 0.5);
  return outPole;
}

/**
 * Computes default IK targets & pole vectors directly from each HumanoidRig slot's
 * world position (never mirrored, swapped, or hardcoded offset).
 */
export function captureIKTargetsFromSkeleton(
  runtime: CharacterRuntime
): Record<IKTargetKey, [number, number, number]> {
  runtime.rootGroup.updateMatrixWorld(true);
  const { humanoidRig } = runtime;

  const worldOf = (slot: string, fallback: [number, number, number]): [number, number, number] => {
    const bone = humanoidRig.getBone(slot);
    if (!bone) return fallback;
    bone.getWorldPosition(_posA);
    return [_posA.x, _posA.y, _posA.z];
  };

  const fwd = computeCharacterForwardWorld(runtime, _charForward).clone();

  const hips = worldOf('Hips', [0, 0.96, 0]);
  const chest = worldOf('Spine2', worldOf('Spine1', [0, 1.32, 0]));
  const headPos = worldOf('Head', [0, 1.6, 0]);
  const leftHand = worldOf('LeftHand', [0.65, 1.4, 0]);
  const rightHand = worldOf('RightHand', [-0.65, 1.4, 0]);
  const leftFoot = worldOf('LeftFoot', [0.1, 0.06, 0]);
  const rightFoot = worldOf('RightFoot', [-0.1, 0.06, 0]);

  return {
    hips,
    chest,
    head: [headPos[0] + fwd.x * 0.55, headPos[1] + 0.05, headPos[2] + fwd.z * 0.55],
    leftHand,
    rightHand,
    leftFoot,
    rightFoot,
    leftElbowPole: computePoleTargetPosition(runtime, 'leftArm', fwd),
    rightElbowPole: computePoleTargetPosition(runtime, 'rightArm', fwd),
    leftKneePole: computePoleTargetPosition(runtime, 'leftLeg', fwd),
    rightKneePole: computePoleTargetPosition(runtime, 'rightLeg', fwd),
  };
}

/**
 * Re-syncs unpinned effectors, chest/hips, and non-dragged poles from live skeleton.
 */
export function syncUnpinnedIKTargetsFromSkeleton(
  runtime: CharacterRuntime,
  ik: CharacterData['ik'],
  skipPoleKey?: IKTargetKey
): Pick<CharacterData['ik'], 'targets' | 'effectorRotations'> {
  const freshTargets = captureIKTargetsFromSkeleton(runtime);
  const freshEff = captureEffectorRotationsFromSkeleton(runtime);
  const nextTargets = { ...freshTargets };
  const nextEff = { ...freshEff };

  const limbs: Array<{
    limb: IKLimb;
    target: 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot';
    pole: 'leftElbowPole' | 'rightElbowPole' | 'leftKneePole' | 'rightKneePole';
  }> = [
    { limb: 'leftArm', target: 'leftHand', pole: 'leftElbowPole' },
    { limb: 'rightArm', target: 'rightHand', pole: 'rightElbowPole' },
    { limb: 'leftLeg', target: 'leftFoot', pole: 'leftKneePole' },
    { limb: 'rightLeg', target: 'rightFoot', pole: 'rightKneePole' },
  ];

  for (const l of limbs) {
    const isIK = ik.enabled && (ik.limbBlend[l.limb] ?? 1) > 0.001;
    if (isIK && ik.pinned[l.target]) {
      nextTargets[l.target] = [...ik.targets[l.target]];
      nextEff[l.target] = [...ik.effectorRotations[l.target]];
    }
    if (skipPoleKey === l.pole) {
      nextTargets[l.pole] = [...ik.targets[l.pole]];
    }
  }

  return { targets: nextTargets, effectorRotations: nextEff };
}

/**
 * Captures end-effector world quaternions (scale-safe rotation-only) from current skeleton.
 */
export function captureEffectorRotationsFromSkeleton(
  runtime: CharacterRuntime
): CharacterData['ik']['effectorRotations'] {
  const { humanoidRig } = runtime;
  const quatOf = (slot: string): [number, number, number, number] => {
    const bone = humanoidRig.getBone(slot);
    if (!bone) return [0, 0, 0, 1];
    extractWorldRotationQuat(bone, _worldQ);
    return [_worldQ.x, _worldQ.y, _worldQ.z, _worldQ.w];
  };
  return {
    leftHand: quatOf('LeftHand'),
    rightHand: quatOf('RightHand'),
    leftFoot: quatOf('LeftFoot'),
    rightFoot: quatOf('RightFoot'),
  };
}

export interface SpineDragSnapshot {
  hipsBone: THREE.Bone | null;
  hipsLocalPos: THREE.Vector3;
  hipsLocalQuat: THREE.Quaternion;
  hipsWorldPos: THREE.Vector3;
  hipsWorldQuat: THREE.Quaternion;
  chestWorldPos: THREE.Vector3;
  chestWorldQuat: THREE.Quaternion;
  spineBaseWorldPos: THREE.Vector3;
  spineBones: Array<{
    slot: string;
    bone: THREE.Bone;
    localQuat: THREE.Quaternion;
  }>;
}

/**
 * Captures the exact drag-start pose of Hips + Spine chain so spine IK dragging
 * is 100% deterministic, zero-drift, and reversible back to the starting pose.
 */
export function captureSpineDragSnapshot(runtime: CharacterRuntime): SpineDragSnapshot {
  runtime.rootGroup.updateMatrixWorld(true);
  const { humanoidRig } = runtime;
  const hipsBone = humanoidRig.getBone('Hips') ?? null;
  const spine = humanoidRig.getBone('Spine');
  const spine1 = humanoidRig.getBone('Spine1');
  const spine2 = humanoidRig.getBone('Spine2') ?? spine1;
  const baseBone = spine ?? hipsBone;

  const hipsWorldPos = new THREE.Vector3();
  const hipsWorldQuat = new THREE.Quaternion();
  if (hipsBone) {
    hipsBone.getWorldPosition(hipsWorldPos);
    extractWorldRotationQuat(hipsBone, hipsWorldQuat);
  }

  const chestWorldPos = new THREE.Vector3();
  const chestWorldQuat = new THREE.Quaternion();
  if (spine2) {
    spine2.getWorldPosition(chestWorldPos);
    extractWorldRotationQuat(spine2, chestWorldQuat);
  }

  const spineBaseWorldPos = new THREE.Vector3();
  if (baseBone) {
    baseBone.getWorldPosition(spineBaseWorldPos);
  }

  const spineBones: SpineDragSnapshot['spineBones'] = [];
  if (spine) spineBones.push({ slot: 'Spine', bone: spine, localQuat: spine.quaternion.clone() });
  if (spine1 && spine1 !== spine2) {
    spineBones.push({ slot: 'Spine1', bone: spine1, localQuat: spine1.quaternion.clone() });
  }
  if (spine2) {
    spineBones.push({ slot: 'Spine2', bone: spine2, localQuat: spine2.quaternion.clone() });
  }

  return {
    hipsBone,
    hipsLocalPos: hipsBone ? hipsBone.position.clone() : new THREE.Vector3(),
    hipsLocalQuat: hipsBone ? hipsBone.quaternion.clone() : new THREE.Quaternion(),
    hipsWorldPos,
    hipsWorldQuat,
    chestWorldPos,
    chestWorldQuat,
    spineBaseWorldPos,
    spineBones,
  };
}

/**
 * Computes normalized incremental slice weights summing to exact 1.0 for N spine segments.
 */
function computeSpineWeights(count: number, mode: 'bend' | 'twist'): number[] {
  if (count <= 0) return [];
  if (count === 1) return [1.0];
  if (count === 2) return mode === 'bend' ? [0.45, 0.55] : [0.40, 0.60];
  // 3+ segments: smooth quadratic arc peaking through mid/upper thoracic spine
  return mode === 'bend' ? [0.26, 0.40, 0.34] : [0.22, 0.36, 0.42];
}

/**
 * Smooth Spline Spine IK:
 * Curves and twists Spine -> Spine1 -> Spine2 along a smooth spline arc
 * between the Lower Spine (Hips) and Upper Spine (Chest target position + optional rotation).
 * When a drag snapshot is provided, solves deterministically from drag-start state
 * (zero cumulative drift, 100% reversible, never resets Neck/Head or FK poses).
 */
export function solveChestSpineChainIK(
  runtime: CharacterRuntime,
  chestTargetWorld: THREE.Vector3,
  anatomicalLimits: boolean,
  limitHitBones: Set<string>,
  chestTargetWorldQuat?: THREE.Quaternion | null,
  snapshot?: SpineDragSnapshot | null
): void {
  const { humanoidRig } = runtime;
  const hipsBone = humanoidRig.getBone('Hips');
  const spine = humanoidRig.getBone('Spine');
  const spine1 = humanoidRig.getBone('Spine1');
  const spine2 = humanoidRig.getBone('Spine2') ?? spine1;
  if (!hipsBone || !spine2) return;

  const segments: Array<{ slot: string; bone: THREE.Bone }> = [];
  if (spine) segments.push({ slot: 'Spine', bone: spine });
  if (spine1 && spine1 !== spine2) segments.push({ slot: 'Spine1', bone: spine1 });
  if (spine2) segments.push({ slot: 'Spine2', bone: spine2 });
  if (segments.length === 0) return;

  const bendWeights = computeSpineWeights(segments.length, 'bend');
  const twistWeights = computeSpineWeights(segments.length, 'twist');
  const rigAdapter = humanoidRig.rigAdapter;

  // Restore drag-start spine rotations before solving so repeated calls never accumulate drift
  if (snapshot) {
    for (let i = 0; i < snapshot.spineBones.length; i++) {
      const entry = snapshot.spineBones[i];
      entry.bone.quaternion.copy(entry.localQuat);
    }
    (spine ?? hipsBone).parent?.updateWorldMatrix(true, false);
    (spine ?? hipsBone).updateWorldMatrix(true, true);
  }

  // Measure spine base -> chest chord (using drag-start reference when available so bends never compound)
  const baseBone = spine ?? hipsBone;
  if (snapshot) {
    _posA.copy(snapshot.spineBaseWorldPos);
    _curDir1.subVectors(snapshot.chestWorldPos, snapshot.spineBaseWorldPos);
  } else {
    baseBone.getWorldPosition(_posA);
    spine2.getWorldPosition(_posB);
    _curDir1.subVectors(_posB, _posA);
  }
  _desDir1.subVectors(chestTargetWorld, _posA);

  _bendDeltaQ.identity();
  if (_curDir1.lengthSq() > 1e-6 && _desDir1.lengthSq() > 1e-6) {
    safeSetFromUnitVectors(_curDir1, _desDir1, _bendDeltaQ);
    // Softly cap extreme single-drag bend so pulling past the body doesn't flip the torso upside down
    const maxBendRad = Math.PI * 0.52;
    const dot = THREE.MathUtils.clamp(_bendDeltaQ.w, -1, 1);
    const angle = 2 * Math.acos(Math.abs(dot));
    if (angle > maxBendRad) {
      const t = maxBendRad / angle;
      _bendDeltaQ.slerp(_identityQ, 1 - t).normalize();
    }
  }

  // Optional Upper Spine rotation delta relative to drag-start chest orientation (or current when no snapshot)
  _twistDeltaQ.identity();
  const hasTwist = Boolean(chestTargetWorldQuat);
  if (hasTwist && chestTargetWorldQuat) {
    if (snapshot) {
      _worldQ.copy(snapshot.chestWorldQuat);
    } else {
      extractWorldRotationQuat(spine2, _worldQ);
    }
    _twistDeltaQ.copy(chestTargetWorldQuat).multiply(_worldQ.invert()).normalize();
  }

  // Apply smooth spline bend & twist deterministically down the hierarchy (parent motion propagates cleanly)
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const bW = bendWeights[i] ?? 1 / segments.length;
    const tW = twistWeights[i] ?? 1 / segments.length;

    seg.bone.parent?.updateWorldMatrix(true, false);
    seg.bone.updateWorldMatrix(true, false);
    _prevRootQ.copy(seg.bone.quaternion);
    extractWorldRotationQuat(seg.bone, _worldQ);

    _targetWorldQ.copy(_worldQ);
    if (_bendDeltaQ.w < 0.999999) {
      _deltaQ.identity().slerp(_bendDeltaQ, bW);
      _targetWorldQ.premultiply(_deltaQ).normalize();
    }
    if (hasTwist && _twistDeltaQ.w < 0.999999) {
      _deltaQ.identity().slerp(_twistDeltaQ, tW);
      _targetWorldQ.premultiply(_deltaQ).normalize();
    }

    setBoneWorldQuaternionScaleSafe(seg.bone, _targetWorldQ);

    if (anatomicalLimits) {
      if (rigAdapter) {
        if (rigAdapter.clampSlotInCanonicalFrame(seg.slot, seg.bone)) {
          limitHitBones.add(seg.bone.name);
        }
      } else {
        const rest = humanoidRig.restPose.get(seg.bone.name);
        if (
          rest &&
          clampBoneToAnatomicalLimit(
            seg.bone,
            seg.slot,
            rest.localQuaternion,
            rest.twistAxisLocal,
            rest.flexAxisLocal
          )
        ) {
          limitHitBones.add(seg.bone.name);
        }
      }
    }
    sanitizeQuaternion(seg.bone.quaternion, _prevRootQ);
    ensureQuaternionHemisphere(
      seg.bone.quaternion,
      _prevRootQ.x,
      _prevRootQ.y,
      _prevRootQ.z,
      _prevRootQ.w
    );
    seg.bone.updateWorldMatrix(true, true);
  }
}

/**
 * Light Neck+Head look-at that preserves already-solved Spine/Chest curvature.
 */
function solveNeckHeadLookAt(
  runtime: CharacterRuntime,
  headTargetWorld: THREE.Vector3,
  anatomicalLimits: boolean,
  limitHitBones: Set<string>
): void {
  const { humanoidRig } = runtime;
  const head = humanoidRig.getBone('Head');
  if (!head) return;

  const chain: Array<{ slot: string; bone: THREE.Bone; weight: number }> = [];
  const neck = humanoidRig.getBone('Neck');
  if (neck) chain.push({ slot: 'Neck', bone: neck, weight: 0.4 });
  chain.push({ slot: 'Head', bone: head, weight: 0.85 });

  const localForward = humanoidRig.headLocalForward;
  const rigAdapter = humanoidRig.rigAdapter;

  for (let iter = 0; iter < 12; iter++) {
    let maxStepRad = 0;
    for (const item of chain) {
      item.bone.parent?.updateWorldMatrix(true, false);
      item.bone.updateWorldMatrix(true, true);

      // Measure gaze vector from Head so Neck and Head agree on the exact same look-at ray
      head.getWorldPosition(_posA);
      _desDir1.subVectors(headTargetWorld, _posA);
      if (_desDir1.lengthSq() < 1e-5) continue;
      _desDir1.normalize();

      extractWorldRotationQuat(head, _worldQ);
      _curDir1.copy(localForward).applyQuaternion(_worldQ).normalize();

      const errCos = THREE.MathUtils.clamp(_curDir1.dot(_desDir1), -1, 1);
      const errAngle = Math.acos(errCos);
      if (errAngle < 1e-4) continue;

      safeSetFromUnitVectors(_curDir1, _desDir1, _deltaQ);
      extractWorldRotationQuat(item.bone, _worldQ);
      _targetWorldQ.copy(_deltaQ).multiply(_worldQ).normalize();
      const stepW = item.weight * 0.8;
      _worldQ.slerp(_targetWorldQ, stepW).normalize();
      maxStepRad = Math.max(maxStepRad, errAngle * stepW);

      setBoneWorldQuaternionScaleSafe(item.bone, _worldQ);

      if (anatomicalLimits) {
        if (rigAdapter) {
          if (rigAdapter.clampSlotInCanonicalFrame(item.slot, item.bone)) {
            limitHitBones.add(item.bone.name);
          }
        } else {
          const rest = humanoidRig.restPose.get(item.bone.name);
          if (
            rest &&
            clampBoneToAnatomicalLimit(
              item.bone,
              item.slot,
              rest.localQuaternion,
              rest.twistAxisLocal,
              rest.flexAxisLocal
            )
          ) {
            limitHitBones.add(item.bone.name);
          }
        }
      }
      sanitizeQuaternion(item.bone.quaternion);
      item.bone.updateWorldMatrix(true, true);
    }
    if (maxStepRad < 1e-4) break;
  }
}

/**
 * Ensures lowest foot/toe bone respects floor contact (y >= 0) by raising Hips if needed.
 * Returns the vertical lift applied in meters.
 */
export function enforceFloorContact(runtime: CharacterRuntime): number {
  runtime.rootGroup.updateMatrixWorld(true);
  const { humanoidRig, restFootClearance } = runtime;
  const checks: Array<{ slot: string; clearance: number }> = [
    { slot: 'LeftFoot', clearance: restFootClearance.leftAnkleY },
    { slot: 'LeftToeBase', clearance: restFootClearance.leftToeY },
    { slot: 'RightFoot', clearance: restFootClearance.rightAnkleY },
    { slot: 'RightToeBase', clearance: restFootClearance.rightToeY },
  ];

  let minSoleY = Infinity;
  for (const c of checks) {
    const b = humanoidRig.getBone(c.slot);
    if (!b) continue;
    b.getWorldPosition(_posA);
    const soleY = _posA.y - c.clearance;
    if (soleY < minSoleY) minSoleY = soleY;
  }

  if (Number.isFinite(minSoleY) && minSoleY < -0.0005) {
    const lift = -minSoleY;
    const hips = humanoidRig.getBone('Hips');
    if (hips && hips.parent) {
      hips.getWorldPosition(_posA);
      _posA.y += lift;
      hips.parent.worldToLocal(_posA);
      hips.position.copy(_posA);
      runtime.rootGroup.updateMatrixWorld(true);
      return lift;
    }
  }
  return 0;
}

/**
 * Computes minimum foot target Y so both Ankle and ToeBase respect floor contact (y >= 0)
 * under the target effector orientation, preventing Hips vs pinned-foot lift oscillation.
 */
function computeFloorSafeFootTargetY(
  runtime: CharacterRuntime,
  targetKey: 'leftFoot' | 'rightFoot',
  rawY: number,
  effWorldQ: THREE.Quaternion | null
): number {
  const isLeft = targetKey === 'leftFoot';
  const footSlot = isLeft ? 'LeftFoot' : 'RightFoot';
  const toeSlot = isLeft ? 'LeftToeBase' : 'RightToeBase';
  const minAnkleY = isLeft
    ? runtime.restFootClearance.leftAnkleY
    : runtime.restFootClearance.rightAnkleY;
  const minToeY = isLeft
    ? runtime.restFootClearance.leftToeY
    : runtime.restFootClearance.rightToeY;

  let safeY = Math.max(rawY, minAnkleY);

  const footBone = runtime.humanoidRig.getBone(footSlot);
  const toeBone = runtime.humanoidRig.getBone(toeSlot);
  if (footBone && toeBone) {
    footBone.getWorldPosition(_posB);
    toeBone.getWorldPosition(_posC);
    if (effWorldQ) {
      extractWorldRotationQuat(footBone, _worldQ);
      _deltaQ.copy(effWorldQ).multiply(_parentWorldQ.copy(_worldQ).invert()).normalize();
      _posC.sub(_posB).applyQuaternion(_deltaQ);
    } else {
      _posC.sub(_posB);
    }
    const minFootYForToe = minToeY - _posC.y;
    if (minFootYForToe > safeY) safeY = minFootYForToe;
  }

  return safeY;
}

/**
 * Solves active IK chains for a character via HumanoidRig & RigAdapter.
 * Respects pinned state vs active dragged target, stable anatomical poles, and floor contact.
 */
export function solveCharacterIK(
  runtime: CharacterRuntime,
  char: CharacterData,
  anatomicalLimits: boolean,
  options?: {
    onlyPinned?: boolean;
    activeTarget?: IKTargetKey;
    solveHead?: boolean;
    /** When true, solve only the limb matching activeTarget (and optional mirrorTarget). */
    onlyTarget?: boolean;
    /** Optional mirrored target key to solve alongside activeTarget when mirrorMode is on. */
    mirrorTarget?: IKTargetKey;
    /** When false, skip enforceFloorContact so limb drags never move Hips. Defaults to true. */
    allowHipsMove?: boolean;
  }
): Set<string> {
  const limitHitBones = new Set<string>();
  if (!char.ik.enabled) return limitHitBones;
  if (char.rig.status === 'unknown') return limitHitBones;

  const { humanoidRig } = runtime;
  const { targets, limbBlend, effectorRotations, pinned } = char.ik;
  const onlyPinned = options?.onlyPinned ?? false;
  const onlyTarget = options?.onlyTarget ?? false;
  const activeTarget = options?.activeTarget;
  const mirrorTarget = options?.mirrorTarget;
  const allowHipsMove = options?.allowHipsMove ?? true;

  const solveLimb = (
    limb: IKLimb,
    slots: [string, string, string],
    targetKey: 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot',
    poleKey: 'leftElbowPole' | 'rightElbowPole' | 'leftKneePole' | 'rightKneePole',
    effRot: [number, number, number, number] | null
  ) => {
    const blend = limbBlend[limb] ?? 1;
    if (blend <= 0.001) return;

    const isTargetActive =
      activeTarget === targetKey ||
      activeTarget === poleKey ||
      mirrorTarget === targetKey ||
      mirrorTarget === poleKey;
    if (onlyTarget && !isTargetActive) {
      return;
    }
    if (onlyPinned && !pinned[targetKey] && !isTargetActive) {
      return;
    }

    const b0 = humanoidRig.getBone(slots[0]);
    const b1 = humanoidRig.getBone(slots[1]);
    const b2 = humanoidRig.getBone(slots[2]);
    if (!b0 || !b1 || !b2) return;

    let effQ: THREE.Quaternion | null = null;
    if (effRot) {
      _effWorldQ.set(effRot[0], effRot[1], effRot[2], effRot[3]);
      sanitizeQuaternion(_effWorldQ);
      effQ = _effWorldQ;
    }

    const lengths = humanoidRig.activeLimbLengths[limb];
    const t = targets[targetKey];
    _target.set(t[0], t[1], t[2]);

    if (char.ik.floorContact && (targetKey === 'leftFoot' || targetKey === 'rightFoot')) {
      _target.y = computeFloorSafeFootTargetY(runtime, targetKey, _target.y, effQ);
    }

    if (activeTarget === poleKey || mirrorTarget === poleKey) {
      const p = targets[poleKey];
      _pole.set(p[0], p[1], p[2]);
    } else {
      computeStableAnatomicalPole(runtime, limb, b0, _target, _pole);
    }

    solveTwoBoneIK(
      b0,
      b1,
      b2,
      lengths.upper,
      lengths.lower,
      _target,
      _pole,
      effQ,
      blend,
      anatomicalLimits,
      slots,
      runtime,
      limitHitBones
    );
  };

  solveLimb('leftLeg', ['LeftUpLeg', 'LeftLeg', 'LeftFoot'], 'leftFoot', 'leftKneePole', effectorRotations.leftFoot);
  solveLimb('rightLeg', ['RightUpLeg', 'RightLeg', 'RightFoot'], 'rightFoot', 'rightKneePole', effectorRotations.rightFoot);
  solveLimb('leftArm', ['LeftArm', 'LeftForeArm', 'LeftHand'], 'leftHand', 'leftElbowPole', effectorRotations.leftHand);
  solveLimb('rightArm', ['RightArm', 'RightForeArm', 'RightHand'], 'rightHand', 'rightElbowPole', effectorRotations.rightHand);

  if (options?.solveHead && targets.head) {
    _target.set(targets.head[0], targets.head[1], targets.head[2]);
    solveNeckHeadLookAt(runtime, _target, anatomicalLimits, limitHitBones);
  }

  if (allowHipsMove && char.ik.floorContact) {
    const lift = enforceFloorContact(runtime);
    if (lift > 0.0005) {
      solveLimb('leftLeg', ['LeftUpLeg', 'LeftLeg', 'LeftFoot'], 'leftFoot', 'leftKneePole', effectorRotations.leftFoot);
      solveLimb('rightLeg', ['RightUpLeg', 'RightLeg', 'RightFoot'], 'rightFoot', 'rightKneePole', effectorRotations.rightFoot);
    }
  }

  return limitHitBones;
}

/**
 * Full-body Chest/Pelvis Smooth Spline IK solve:
 * (1) gently follows hips (hipsFollow) relative to rest, bounded by floor contact,
 * (2) solves smooth spline curve & twist across Spine -> Spine1 -> Spine2 WITHOUT resetting Neck/Head or FK poses,
 * (3) solves only pinned limbs so unpinned hands/feet keep their posed angles cleanly.
 */
export function solveFullBodyChestIK(
  runtime: CharacterRuntime,
  char: CharacterData,
  chestTargetWorld: THREE.Vector3,
  anatomicalLimits: boolean,
  chestTargetWorldQuat?: THREE.Quaternion | null,
  snapshot?: SpineDragSnapshot | null
): Set<string> {
  const limitHitBones = new Set<string>();
  const { humanoidRig } = runtime;
  const hipsBone = humanoidRig.getBone('Hips');
  const spine2 = humanoidRig.getBone('Spine2') ?? humanoidRig.getBone('Spine1');
  const hipsFollow = THREE.MathUtils.clamp(char.ik.hipsFollow ?? 0.5, 0, 1);

  // Restore exact drag-start hips & spine transforms so every drag frame is drift-free & reversible
  if (snapshot) {
    if (snapshot.hipsBone) {
      snapshot.hipsBone.position.copy(snapshot.hipsLocalPos);
      snapshot.hipsBone.quaternion.copy(snapshot.hipsLocalQuat);
    }
    for (const s of snapshot.spineBones) {
      s.bone.quaternion.copy(s.localQuat);
    }
  }

  runtime.rootGroup.updateMatrixWorld(true);

  if (hipsBone && hipsBone.parent && spine2 && hipsFollow > 0.001) {
    if (snapshot) {
      // Deterministic gentle pelvis follow relative to the POSED drag-start hips & chest (never T-pose rest)
      _posB.copy(snapshot.hipsWorldPos);
      _dirAT.subVectors(chestTargetWorld, snapshot.chestWorldPos);
      const fwd = computeCharacterForwardWorld(runtime, _charForward);
      const downward = Math.max(0, -_dirAT.y);

      _posB.x += _dirAT.x * hipsFollow * 0.45;
      _posB.y += _dirAT.y * hipsFollow * 0.72;
      _posB.z += _dirAT.z * hipsFollow * 0.30;
      _posB.addScaledVector(fwd, -downward * hipsFollow * 0.22);

      if (char.ik.floorContact) {
        const minHipsY = Math.max(runtime.restFootClearance.leftAnkleY, 0.18);
        if (_posB.y < minHipsY) _posB.y = minHipsY;
      }

      hipsBone.parent.worldToLocal(_posB);
      hipsBone.position.copy(_posB);
    } else {
      const hipsRest = humanoidRig.restPose.get(hipsBone.name);
      const sp2Rest = humanoidRig.restPose.get(spine2.name);
      if (hipsRest && sp2Rest) {
        _posB.copy(hipsRest.localPosition);
        hipsBone.parent.localToWorld(_posB);

        extractWorldRotationQuat(runtime.rootGroup, _worldQ);
        const hScale = (char.proportions?.height ?? 1) * (char.proportions?.torsoLength ?? 1);
        _curDir1
          .subVectors(sp2Rest.worldPosition, hipsRest.worldPosition)
          .multiplyScalar(hScale)
          .applyQuaternion(_worldQ);
        _posA.copy(_posB).add(_curDir1);

        _dirAT.subVectors(chestTargetWorld, _posA);
        const fwd = computeCharacterForwardWorld(runtime, _charForward);
        const downward = Math.max(0, -_dirAT.y);

        _posB.x += _dirAT.x * hipsFollow * 0.45;
        _posB.y += _dirAT.y * hipsFollow * 0.72;
        _posB.z += _dirAT.z * hipsFollow * 0.30;
        _posB.addScaledVector(fwd, -downward * hipsFollow * 0.22);

        if (char.ik.floorContact) {
          const minHipsY = Math.max(runtime.restFootClearance.leftAnkleY, 0.18);
          if (_posB.y < minHipsY) _posB.y = minHipsY;
        }

        hipsBone.parent.worldToLocal(_posB);
        hipsBone.position.copy(_posB);
      }
    }
  }

  runtime.rootGroup.updateMatrixWorld(true);

  solveChestSpineChainIK(
    runtime,
    chestTargetWorld,
    anatomicalLimits,
    limitHitBones,
    chestTargetWorldQuat,
    snapshot
  );

  const limbHits = solveCharacterIK(runtime, char, anatomicalLimits, {
    onlyPinned: true,
    activeTarget: 'chest',
    solveHead: false,
  });
  limbHits.forEach((h) => limitHitBones.add(h));

  return limitHitBones;
}

/**
 * Computes approximate whole-body Center of Mass in world space from HumanoidRig segments.
 */
export function computeCharacterCenterOfMass(
  runtime: CharacterRuntime,
  out = new THREE.Vector3()
): THREE.Vector3 {
  const { humanoidRig } = runtime;
  const weights: Array<[string, number]> = [
    ['Hips', 0.16],
    ['Spine', 0.14],
    ['Spine1', 0.16],
    ['Spine2', 0.16],
    ['Head', 0.08],
    ['LeftArm', 0.03],
    ['RightArm', 0.03],
    ['LeftForeArm', 0.02],
    ['RightForeArm', 0.02],
    ['LeftUpLeg', 0.06],
    ['RightUpLeg', 0.06],
    ['LeftLeg', 0.03],
    ['RightLeg', 0.03],
    ['LeftFoot', 0.01],
    ['RightFoot', 0.01],
  ];

  out.set(0, 0, 0);
  let totalW = 0;
  for (const [slot, w] of weights) {
    const b = humanoidRig.getBone(slot);
    if (!b) continue;
    b.getWorldPosition(_posA);
    out.addScaledVector(_posA, w);
    totalW += w;
  }
  if (totalW > 0) out.divideScalar(totalW);
  return out;
}

/**
 * Computes the convex hull support polygon on y = 0.004 from the feet & toes.
 */
export function computeSupportPolygonPoints(runtime: CharacterRuntime): THREE.Vector3[] {
  const { humanoidRig } = runtime;
  const pts: Array<{ x: number; z: number }> = [];
  const addFoot = (footSlot: string, toeSlot: string) => {
    const f = humanoidRig.getBone(footSlot);
    if (!f) return;
    f.getWorldPosition(_posA);
    const t = humanoidRig.getBone(toeSlot);
    if (t) {
      t.getWorldPosition(_posB);
    } else {
      const fwd = computeCharacterForwardWorld(runtime, _charForward);
      _posB.copy(_posA).addScaledVector(fwd, 0.12);
    }
    _dirAT.subVectors(_posB, _posA);
    _dirAT.y = 0;
    if (_dirAT.lengthSq() < 1e-6) _dirAT.set(0, 0, 1);
    _dirAT.normalize();
    const sideX = -_dirAT.z * 0.045;
    const sideZ = _dirAT.x * 0.045;
    pts.push(
      { x: _posA.x + sideX, z: _posA.z + sideZ },
      { x: _posA.x - sideX, z: _posA.z - sideZ },
      { x: _posB.x + sideX, z: _posB.z + sideZ },
      { x: _posB.x - sideX, z: _posB.z - sideZ }
    );
  };
  addFoot('LeftFoot', 'LeftToeBase');
  addFoot('RightFoot', 'RightToeBase');

  if (pts.length < 3) return [];

  pts.sort((a, b) => (a.x !== b.x ? a.x - b.x : a.z - b.z));
  const cross = (
    o: { x: number; z: number },
    a: { x: number; z: number },
    b: { x: number; z: number }
  ) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);

  const lower: typeof pts = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: typeof pts = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  const hull = lower.concat(upper);
  return hull.map((p) => new THREE.Vector3(p.x, 0.004, p.z));
}

export function isPointInsideSupportPolygon(x: number, z: number, hull: THREE.Vector3[]): boolean {
  if (hull.length < 3) return false;
  let inside = false;
  for (let i = 0, j = hull.length - 1; i < hull.length; j = i++) {
    const xi = hull[i].x;
    const zi = hull[i].z;
    const xj = hull[j].x;
    const zj = hull[j].z;
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Applies Spine/Chest bend, twist, and lean adjustments cleanly in RigAdapter's
 * canonical frame relative to stored rest pose (never assuming local bone Euler axes).
 */
export function applySpineAdjust(
  runtime: CharacterRuntime,
  bendDeg: number,
  twistDeg: number,
  leanDeg: number
): void {
  const { humanoidRig } = runtime;
  const rigAdapter = humanoidRig.rigAdapter;
  const spineSlots = ['Spine', 'Spine1', 'Spine2'];
  const count = spineSlots.length;
  const rx = THREE.MathUtils.degToRad(bendDeg / count);
  const ry = THREE.MathUtils.degToRad(twistDeg / count);
  const rz = THREE.MathUtils.degToRad(leanDeg / count);

  const euler = new THREE.Euler(rx, ry, rz, 'YXZ');
  const canonDelta = new THREE.Quaternion().setFromEuler(euler);

  for (const slot of spineSlots) {
    const bone = humanoidRig.getBone(slot);
    if (!bone) continue;
    if (rigAdapter) {
      const frame = rigAdapter.getSlotFrame(slot);
      if (frame) {
        bone.parent?.updateWorldMatrix(true, false);
        const parentWorldQ = new THREE.Quaternion();
        if (bone.parent) {
          extractWorldRotationQuat(bone.parent, parentWorldQ);
        }
        const parentDelta = parentWorldQ
          .clone()
          .multiply(frame.parentRestWorldQuat.clone().invert())
          .normalize();
        const targetCanonWorld = parentDelta
          .multiply(frame.canonicalRestWorldQuat)
          .multiply(canonDelta)
          .normalize();
        rigAdapter.setBoneFromCanonicalWorldQuaternion(slot, bone, targetCanonWorld);
        bone.updateWorldMatrix(true, true);
        continue;
      }
    }
    const rest = humanoidRig.restPose.get(bone.name);
    if (!rest) continue;
    bone.quaternion.copy(rest.localQuaternion).multiply(canonDelta).normalize();
  }
  runtime.rootGroup.updateMatrixWorld(true);
}

/**
 * Builds an offscreen CharacterRuntime from the untouched procedural mannequin for Step 3 verification.
 */
function createVerificationMannequinRuntime(): {
  runtime: CharacterRuntime;
  charData: CharacterData;
} {
  const rootGroup = new THREE.Group();
  const characterRoot = createProceduralMannequin();
  rootGroup.add(characterRoot);
  rootGroup.updateMatrixWorld(true);

  const bones: THREE.Bone[] = [];
  characterRoot.traverse((o) => {
    if ((o as THREE.Bone).isBone) bones.push(o as THREE.Bone);
  });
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
  const lToeY = humanoidRig.getBone('LeftToeBase')?.getWorldPosition(new THREE.Vector3()).y ?? 0.025;
  const rToeY = humanoidRig.getBone('RightToeBase')?.getWorldPosition(new THREE.Vector3()).y ?? 0.025;

  const runtime: CharacterRuntime = {
    id: 'verify_mannequin',
    rootGroup,
    characterRoot,
    modelRoot: characterRoot,
    bonesByName,
    slotBones,
    humanoidRig,
    debugInfo: {
      sourceFileName: 'ProceduralMannequin',
      loaderUsed: 'Procedural',
      skinnedMeshCount: 2,
      skeletonCount: 1,
      armatureScale: [1, 1, 1],
      hipsWorldPos: [0, 0.96, 0],
      characterRootScale: 1,
      rawModelHeight: 1.75,
      animationClipsFound: [],
    },
    restPose,
    originalMaterials: new Map(),
    meshes: [],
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

  const targets = captureIKTargetsFromSkeleton(runtime);
  const effRots = captureEffectorRotationsFromSkeleton(runtime);

  const charData: CharacterData = {
    id: 'verify_mannequin',
    name: 'Procedural Mannequin',
    visible: true,
    sourceType: 'procedural',
    rig: rigValidation,
    ik: {
      enabled: true,
      limbBlend: { leftArm: 1, rightArm: 1, leftLeg: 1, rightLeg: 1 },
      pinned: { leftHand: false, rightHand: false, leftFoot: true, rightFoot: true },
      targets,
      effectorRotations: effRots,
      spineAdjust: { bend: 0, twist: 0, lean: 0 },
      spineStiffness: 0.35,
      hipsFollow: 0.5,
      floorContact: true,
    },
    proportions: { height: 1, headSize: 1, shoulderWidth: 1, armLength: 1, legLength: 1, torsoLength: 1 },
    clayOverride: false,
    clayColor: '#d5d0c8',
    clayRoughness: 0.62,
    hands: {
      left: { curl: { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 }, spread: { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 } },
      right: { curl: { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 }, spread: { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 } },
    },
    rootPosition: [0, 0, 0],
    rootRotation: [0, 0, 0, 1],
    boneRotations: {},
    hipsPosition: [0, 0.96, 0],
  };

  return { runtime, charData };
}

/**
 * Step 3 Verification: Runs a 5-second (300-frame @ 60Hz) hold stability test
 * across all 4 limbs × 6 directions (+X,-X,+Y,-Y,+Z,-Z) + a 4-stage progressive
 * feature re-enable sweep on a single rig.
 */
export function runRigHoldAndProgressiveVerification(
  runtime: CharacterRuntime,
  char: CharacterData,
  rigLabel: string,
  holdFrames = 300
): RigHoldVerificationResult {
  const { humanoidRig, bonesByName } = runtime;
  const savedQuats = new Map<string, THREE.Quaternion>();
  const savedPos = new Map<string, THREE.Vector3>();
  for (const [name, bone] of bonesByName) {
    savedQuats.set(name, bone.quaternion.clone());
    savedPos.set(name, bone.position.clone());
  }

  const restoreRest = () => {
    for (const [name, bone] of bonesByName) {
      const r = humanoidRig.restPose.get(name);
      if (r) {
        bone.quaternion.copy(r.localQuaternion);
        bone.position.copy(r.localPosition);
      }
    }
    runtime.rootGroup.updateMatrixWorld(true);
  };

  const measureFrameDeltaDeg = (prevQuats: Map<string, THREE.Quaternion>): number => {
    let maxDeg = 0;
    for (const [name, bone] of bonesByName) {
      const pq = prevQuats.get(name);
      if (!pq) continue;
      const dot = THREE.MathUtils.clamp(Math.abs(pq.dot(bone.quaternion)), 0, 1);
      const deg = THREE.MathUtils.radToDeg(2 * Math.acos(dot));
      if (deg > maxDeg) maxDeg = deg;
    }
    return maxDeg;
  };

  const snapshotQuats = (): Map<string, THREE.Quaternion> => {
    const m = new Map<string, THREE.Quaternion>();
    for (const [name, bone] of bonesByName) {
      m.set(name, bone.quaternion.clone());
    }
    return m;
  };

  restoreRest();
  const baseTargets = captureIKTargetsFromSkeleton(runtime);
  const baseEffRots = captureEffectorRotationsFromSkeleton(runtime);

  const limbSpecs: Array<{
    limb: IKLimb;
    slots: [string, string, string];
    targetKey: 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot';
  }> = [
    { limb: 'leftArm', slots: ['LeftArm', 'LeftForeArm', 'LeftHand'], targetKey: 'leftHand' },
    { limb: 'rightArm', slots: ['RightArm', 'RightForeArm', 'RightHand'], targetKey: 'rightHand' },
    { limb: 'leftLeg', slots: ['LeftUpLeg', 'LeftLeg', 'LeftFoot'], targetKey: 'leftFoot' },
    { limb: 'rightLeg', slots: ['RightUpLeg', 'RightLeg', 'RightFoot'], targetKey: 'rightFoot' },
  ];

  const directions: Array<{ label: string; offset: [number, number, number] }> = [
    { label: '+X', offset: [0.3, 0, 0] },
    { label: '-X', offset: [-0.3, 0, 0] },
    { label: '+Y', offset: [0, 0.3, 0] },
    { label: '-Y', offset: [0, -0.3, 0] },
    { label: '+Z', offset: [0, 0, 0.3] },
    { label: '-Z', offset: [0, 0, -0.3] },
  ];

  const holdItems: HoldStabilityItem[] = [];
  let overallMaxRotDeltaDeg = 0;
  let overallMaxReachErrCm = 0;
  let overallMaxDriftPct = 0;

  for (const spec of limbSpecs) {
    const b0 = humanoidRig.getBone(spec.slots[0]);
    const b1 = humanoidRig.getBone(spec.slots[1]);
    const b2 = humanoidRig.getBone(spec.slots[2]);
    if (!b0 || !b1 || !b2) continue;

    const lengths = humanoidRig.activeLimbLengths[spec.limb];
    const baseT = baseTargets[spec.targetKey];

    for (const dir of directions) {
      restoreRest();

      const tArr: [number, number, number] = [
        baseT[0] + dir.offset[0],
        baseT[1] + dir.offset[1],
        baseT[2] + dir.offset[2],
      ];
      const tVec = new THREE.Vector3(...tArr);
      b0.getWorldPosition(_posA);
      const targetDist = _posA.distanceTo(tVec);
      const minReach = Math.max(Math.abs(lengths.upper - lengths.lower) + 0.005, 0.02);
      const maxReach = lengths.upper + lengths.lower - 0.002;
      const reachable = targetDist >= minReach && targetDist <= maxReach;

      const testChar: CharacterData = {
        ...char,
        ik: {
          ...char.ik,
          enabled: true,
          floorContact: false,
          pinned: { leftHand: false, rightHand: false, leftFoot: false, rightFoot: false },
          limbBlend: { leftArm: 1, rightArm: 1, leftLeg: 1, rightLeg: 1 },
          targets: { ...baseTargets, [spec.targetKey]: tArr },
          effectorRotations: baseEffRots,
        },
      };

      // Frame 0: drag target to new position
      solveCharacterIK(runtime, testChar, true, { activeTarget: spec.targetKey });
      let prevQuats = snapshotQuats();
      let maxDeltaDeg = 0;

      // Frames 1..300 (5 seconds @ 60Hz): hold steady target
      for (let f = 0; f < holdFrames; f++) {
        solveCharacterIK(runtime, testChar, true, { activeTarget: spec.targetKey });
        const dDeg = measureFrameDeltaDeg(prevQuats);
        if (dDeg > maxDeltaDeg) maxDeltaDeg = dDeg;
        prevQuats = snapshotQuats();
      }

      runtime.rootGroup.updateMatrixWorld(true);
      b0.getWorldPosition(_posA);
      b1.getWorldPosition(_posB);
      b2.getWorldPosition(_posC);

      const reachErrorCm = _posC.distanceTo(tVec) * 100;
      const upperDriftPct = (Math.abs(_posA.distanceTo(_posB) - lengths.upper) / lengths.upper) * 100;
      const lowerDriftPct = (Math.abs(_posB.distanceTo(_posC) - lengths.lower) / lengths.lower) * 100;
      const maxDriftPct = Math.max(upperDriftPct, lowerDriftPct);

      let hasNaN = false;
      for (const bone of bonesByName.values()) {
        const q = bone.quaternion;
        if (!Number.isFinite(q.x) || !Number.isFinite(q.y) || !Number.isFinite(q.z) || !Number.isFinite(q.w)) {
          hasNaN = true;
          break;
        }
      }

      if (maxDeltaDeg > overallMaxRotDeltaDeg) overallMaxRotDeltaDeg = maxDeltaDeg;
      if (reachable && reachErrorCm > overallMaxReachErrCm) overallMaxReachErrCm = reachErrorCm;
      if (maxDriftPct > overallMaxDriftPct) overallMaxDriftPct = maxDriftPct;

      const passed =
        !hasNaN &&
        maxDeltaDeg < 0.01 &&
        maxDriftPct < 0.1 &&
        (!reachable || reachErrorCm < 1.0);

      holdItems.push({
        limb: spec.limb,
        direction: dir.label,
        framesSimulated: holdFrames,
        reachable,
        maxPerFrameRotDeltaDeg: Number(maxDeltaDeg.toFixed(5)),
        reachErrorCm: Number(reachErrorCm.toFixed(3)),
        maxLengthDriftPct: Number(maxDriftPct.toFixed(4)),
        hasNaN,
        passed,
      });
    }
  }

  // Progressive 4-stage feature-layer re-enable test
  const stages: Array<{
    stage: ProgressiveLayerResult['stage'];
    label: string;
    runStep: () => { reachErrCm: number; maxDriftPct: number };
  }> = [
    {
      stage: '1_safe_ik',
      label: '1. Safe Two-Bone IK only',
      runStep: () => {
        const lfTarget: [number, number, number] = [baseTargets.leftFoot[0], baseTargets.leftFoot[1] + 0.2, baseTargets.leftFoot[2] + 0.2];
        const testC: CharacterData = {
          ...char,
          ik: {
            ...char.ik,
            enabled: true,
            floorContact: false,
            pinned: { leftHand: false, rightHand: false, leftFoot: false, rightFoot: false },
            limbBlend: { leftArm: 1, rightArm: 1, leftLeg: 1, rightLeg: 1 },
            targets: { ...baseTargets, leftFoot: lfTarget },
            effectorRotations: baseEffRots,
          },
        };
        solveCharacterIK(runtime, testC, true, { activeTarget: 'leftFoot' });
        runtime.rootGroup.updateMatrixWorld(true);
        const l0 = humanoidRig.getBone('LeftUpLeg')!.getWorldPosition(new THREE.Vector3());
        const l1 = humanoidRig.getBone('LeftLeg')!.getWorldPosition(new THREE.Vector3());
        const l2 = humanoidRig.getBone('LeftFoot')!.getWorldPosition(new THREE.Vector3());
        const len = humanoidRig.activeLimbLengths.leftLeg;
        return {
          reachErrCm: l2.distanceTo(new THREE.Vector3(...lfTarget)) * 100,
          maxDriftPct: Math.max(
            (Math.abs(l0.distanceTo(l1) - len.upper) / len.upper) * 100,
            (Math.abs(l1.distanceTo(l2) - len.lower) / len.lower) * 100
          ),
        };
      },
    },
    {
      stage: '2_plus_pins',
      label: '2. + Pinned effectors',
      runStep: () => {
        const lfTarget: [number, number, number] = [baseTargets.leftFoot[0], baseTargets.leftFoot[1] + 0.15, baseTargets.leftFoot[2] + 0.15];
        const rfTarget: [number, number, number] = [...baseTargets.rightFoot];
        const testC: CharacterData = {
          ...char,
          ik: {
            ...char.ik,
            enabled: true,
            floorContact: false,
            pinned: { leftHand: false, rightHand: false, leftFoot: true, rightFoot: true },
            limbBlend: { leftArm: 1, rightArm: 1, leftLeg: 1, rightLeg: 1 },
            targets: { ...baseTargets, leftFoot: lfTarget, rightFoot: rfTarget },
            effectorRotations: baseEffRots,
          },
        };
        solveCharacterIK(runtime, testC, true, { onlyPinned: true, activeTarget: 'leftFoot' });
        runtime.rootGroup.updateMatrixWorld(true);
        const l2 = humanoidRig.getBone('LeftFoot')!.getWorldPosition(new THREE.Vector3());
        const r2 = humanoidRig.getBone('RightFoot')!.getWorldPosition(new THREE.Vector3());
        return {
          reachErrCm: Math.max(
            l2.distanceTo(new THREE.Vector3(...lfTarget)) * 100,
            r2.distanceTo(new THREE.Vector3(...rfTarget)) * 100
          ),
          maxDriftPct: 0,
        };
      },
    },
    {
      stage: '3_plus_hips_spine',
      label: '3. + Hips / Spine follow',
      runStep: () => {
        const chestT = new THREE.Vector3(baseTargets.chest[0] + 0.04, baseTargets.chest[1] - 0.12, baseTargets.chest[2] + 0.06);
        const testC: CharacterData = {
          ...char,
          ik: {
            ...char.ik,
            enabled: true,
            hipsFollow: 0.5,
            floorContact: false,
            pinned: { leftHand: false, rightHand: false, leftFoot: true, rightFoot: true },
            limbBlend: { leftArm: 1, rightArm: 1, leftLeg: 1, rightLeg: 1 },
            targets: { ...baseTargets, chest: [chestT.x, chestT.y, chestT.z] },
            effectorRotations: baseEffRots,
          },
        };
        solveFullBodyChestIK(runtime, testC, chestT, true);
        runtime.rootGroup.updateMatrixWorld(true);
        const l2 = humanoidRig.getBone('LeftFoot')!.getWorldPosition(new THREE.Vector3());
        const r2 = humanoidRig.getBone('RightFoot')!.getWorldPosition(new THREE.Vector3());
        return {
          reachErrCm: Math.max(
            l2.distanceTo(new THREE.Vector3(...baseTargets.leftFoot)) * 100,
            r2.distanceTo(new THREE.Vector3(...baseTargets.rightFoot)) * 100
          ),
          maxDriftPct: 0,
        };
      },
    },
    {
      stage: '4_plus_floor_contact',
      label: '4. + Floor contact (y >= 0)',
      runStep: () => {
        const chestT = new THREE.Vector3(baseTargets.chest[0] + 0.04, baseTargets.chest[1] - 0.12, baseTargets.chest[2] + 0.06);
        const testC: CharacterData = {
          ...char,
          ik: {
            ...char.ik,
            enabled: true,
            hipsFollow: 0.5,
            floorContact: true,
            pinned: { leftHand: false, rightHand: false, leftFoot: true, rightFoot: true },
            limbBlend: { leftArm: 1, rightArm: 1, leftLeg: 1, rightLeg: 1 },
            targets: {
              ...baseTargets,
              leftFoot: [baseTargets.leftFoot[0], Math.max(runtime.restFootClearance.leftAnkleY, baseTargets.leftFoot[1] - 0.04), baseTargets.leftFoot[2]],
              chest: [chestT.x, chestT.y, chestT.z],
            },
            effectorRotations: baseEffRots,
          },
        };
        solveFullBodyChestIK(runtime, testC, chestT, true);
        runtime.rootGroup.updateMatrixWorld(true);
        const l2 = humanoidRig.getBone('LeftFoot')!.getWorldPosition(new THREE.Vector3());
        const r2 = humanoidRig.getBone('RightFoot')!.getWorldPosition(new THREE.Vector3());
        return {
          reachErrCm: Math.max(
            l2.distanceTo(new THREE.Vector3(...testC.ik.targets.leftFoot)) * 100,
            r2.distanceTo(new THREE.Vector3(...testC.ik.targets.rightFoot)) * 100
          ),
          maxDriftPct: 0,
        };
      },
    },
  ];

  const progressiveLayers: ProgressiveLayerResult[] = [];
  let firstJitterLayer: string | null = null;

  for (const st of stages) {
    restoreRest();
    st.runStep(); // Frame 0
    let prevQuats = snapshotQuats();
    let maxRotDeltaDeg = 0;
    let maxReachErrorCm = 0;
    let maxLengthDriftPct = 0;

    for (let f = 0; f < holdFrames; f++) {
      const m = st.runStep();
      const dDeg = measureFrameDeltaDeg(prevQuats);
      if (dDeg > maxRotDeltaDeg) maxRotDeltaDeg = dDeg;
      if (m.reachErrCm > maxReachErrorCm) maxReachErrorCm = m.reachErrCm;
      if (m.maxDriftPct > maxLengthDriftPct) maxLengthDriftPct = m.maxDriftPct;
      prevQuats = snapshotQuats();
    }

    const introducedJitter = maxRotDeltaDeg >= 0.01;
    if (introducedJitter && !firstJitterLayer) {
      firstJitterLayer = st.label;
    }
    const layerPassed = !introducedJitter && maxReachErrorCm < 1.0 && maxLengthDriftPct < 0.1;

    progressiveLayers.push({
      stage: st.stage,
      label: st.label,
      framesSimulated: holdFrames,
      maxPerFrameRotDeltaDeg: Number(maxRotDeltaDeg.toFixed(5)),
      maxReachErrorCm: Number(maxReachErrorCm.toFixed(3)),
      maxLengthDriftPct: Number(maxLengthDriftPct.toFixed(4)),
      introducedJitter,
      passed: layerPassed,
    });
  }

  for (const [name, bone] of bonesByName) {
    const q = savedQuats.get(name);
    const p = savedPos.get(name);
    if (q) bone.quaternion.copy(q);
    if (p) bone.position.copy(p);
  }
  runtime.rootGroup.updateMatrixWorld(true);

  return {
    rigLabel,
    holdFrames,
    maxPerFrameRotDeltaDeg: Number(overallMaxRotDeltaDeg.toFixed(5)),
    maxReachErrorCm: Number(overallMaxReachErrCm.toFixed(3)),
    maxLengthDriftPct: Number(overallMaxDriftPct.toFixed(4)),
    allHoldPassed: holdItems.length > 0 && holdItems.every((i) => i.passed),
    holdItems,
    progressiveLayers,
    firstJitterLayer,
    allLayersPassed: progressiveLayers.every((l) => l.passed),
  };
}

/**
 * Extended non-destructive IK + Handle + Pinning + Weight-Selection +
 * Mannequin vs Mixamo X Bot 5-Second Hold & Progressive Feature Self-Test.
 */
export function runIKSelfTest(
  runtime: CharacterRuntime,
  char: CharacterData,
  pickForeArmFn?: (slot: 'LeftForeArm' | 'RightForeArm') => string | null
): SelfTestReport {
  const { humanoidRig, bonesByName } = runtime;

  const savedQuats = new Map<string, THREE.Quaternion>();
  const savedPos = new Map<string, THREE.Vector3>();
  for (const [name, bone] of bonesByName) {
    savedQuats.set(name, bone.quaternion.clone());
    savedPos.set(name, bone.position.clone());
  }

  const restoreRest = () => {
    for (const [name, bone] of bonesByName) {
      const r = humanoidRig.restPose.get(name);
      if (r) {
        bone.quaternion.copy(r.localQuaternion);
        bone.position.copy(r.localPosition);
      }
    }
    runtime.rootGroup.updateMatrixWorld(true);
  };

  restoreRest();
  const baseTargets = captureIKTargetsFromSkeleton(runtime);

  const limbSpecs: Array<{
    limb: IKLimb;
    slots: [string, string, string];
    targetKey: 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot';
    poleKey: 'leftElbowPole' | 'rightElbowPole' | 'leftKneePole' | 'rightKneePole';
  }> = [
    { limb: 'leftArm', slots: ['LeftArm', 'LeftForeArm', 'LeftHand'], targetKey: 'leftHand', poleKey: 'leftElbowPole' },
    { limb: 'rightArm', slots: ['RightArm', 'RightForeArm', 'RightHand'], targetKey: 'rightHand', poleKey: 'rightElbowPole' },
    { limb: 'leftLeg', slots: ['LeftUpLeg', 'LeftLeg', 'LeftFoot'], targetKey: 'leftFoot', poleKey: 'leftKneePole' },
    { limb: 'rightLeg', slots: ['RightUpLeg', 'RightLeg', 'RightFoot'], targetKey: 'rightFoot', poleKey: 'rightKneePole' },
  ];

  const directions: Array<{ label: string; offset: [number, number, number] }> = [
    { label: '+X', offset: [0.3, 0, 0] },
    { label: '-X', offset: [-0.3, 0, 0] },
    { label: '+Y', offset: [0, 0.3, 0] },
    { label: '-Y', offset: [0, -0.3, 0] },
    { label: '+Z', offset: [0, 0, 0.3] },
    { label: '-Z', offset: [0, 0, -0.3] },
  ];

  const items: SelfTestCheckItem[] = [];
  let maxReachErrorMeters = 0;
  let maxLengthDriftPct = 0;
  let anyNaN = false;
  const dummyHits = new Set<string>();

  for (const spec of limbSpecs) {
    const b0 = humanoidRig.getBone(spec.slots[0]);
    const b1 = humanoidRig.getBone(spec.slots[1]);
    const b2 = humanoidRig.getBone(spec.slots[2]);
    if (!b0 || !b1 || !b2) continue;

    const lengths = humanoidRig.activeLimbLengths[spec.limb];
    const baseT = baseTargets[spec.targetKey];
    const baseP = baseTargets[spec.poleKey];

    for (const dir of directions) {
      restoreRest();

      const tVec = new THREE.Vector3(
        baseT[0] + dir.offset[0],
        baseT[1] + dir.offset[1],
        baseT[2] + dir.offset[2]
      );
      const pVec = new THREE.Vector3(baseP[0], baseP[1], baseP[2]);

      b0.getWorldPosition(_posA);
      const targetDist = _posA.distanceTo(tVec);
      const minReach = Math.max(Math.abs(lengths.upper - lengths.lower) + 0.005, 0.02);
      const maxReach = lengths.upper + lengths.lower - 0.002;
      const reachable = targetDist >= minReach && targetDist <= maxReach;

      solveTwoBoneIK(
        b0,
        b1,
        b2,
        lengths.upper,
        lengths.lower,
        tVec,
        pVec,
        null,
        1.0,
        false,
        spec.slots,
        runtime,
        dummyHits
      );

      runtime.rootGroup.updateMatrixWorld(true);
      b0.getWorldPosition(_posA);
      b1.getWorldPosition(_posB);
      b2.getWorldPosition(_posC);

      const reachErrorMeters = _posC.distanceTo(tVec);
      const measuredUpper = _posA.distanceTo(_posB);
      const measuredLower = _posB.distanceTo(_posC);
      const upperDriftPct = (Math.abs(measuredUpper - lengths.upper) / lengths.upper) * 100;
      const lowerDriftPct = (Math.abs(measuredLower - lengths.lower) / lengths.lower) * 100;

      let hasNaN = false;
      for (const bone of bonesByName.values()) {
        const q = bone.quaternion;
        if (
          !Number.isFinite(q.x) ||
          !Number.isFinite(q.y) ||
          !Number.isFinite(q.z) ||
          !Number.isFinite(q.w)
        ) {
          hasNaN = true;
          anyNaN = true;
          break;
        }
      }

      if (reachable && reachErrorMeters > maxReachErrorMeters) {
        maxReachErrorMeters = reachErrorMeters;
      }
      maxLengthDriftPct = Math.max(maxLengthDriftPct, upperDriftPct, lowerDriftPct);

      const passed =
        !hasNaN &&
        upperDriftPct <= 0.1 &&
        lowerDriftPct <= 0.1 &&
        (!reachable || reachErrorMeters <= 0.01);

      items.push({
        limb: spec.limb,
        direction: dir.label,
        reachable,
        reachErrorMeters,
        upperDriftPct,
        lowerDriftPct,
        hasNaN,
        passed,
      });
    }
  }

  // (a) 4 handle-to-bone placement checks (< 1 mm)
  restoreRest();
  const restTargets = captureIKTargetsFromSkeleton(runtime);
  const effectorSlots: Array<{
    slot: 'LeftHand' | 'RightHand' | 'LeftFoot' | 'RightFoot';
    targetKey: 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot';
  }> = [
    { slot: 'LeftHand', targetKey: 'leftHand' },
    { slot: 'RightHand', targetKey: 'rightHand' },
    { slot: 'LeftFoot', targetKey: 'leftFoot' },
    { slot: 'RightFoot', targetKey: 'rightFoot' },
  ];
  const handlePlacement = effectorSlots.map(({ slot, targetKey }) => {
    const bone = humanoidRig.getBone(slot);
    const tPos = restTargets[targetKey];
    let distanceMm = 9999;
    if (bone && tPos) {
      bone.getWorldPosition(_posA);
      _posB.set(tPos[0], tPos[1], tPos[2]);
      distanceMm = _posA.distanceTo(_posB) * 1000;
    }
    return { slot, targetKey, distanceMm, passed: distanceMm < 1.0 };
  });

  // (b) Pole position vs elbow/knee distance (< 0.5 units) & bend side
  const fwd = computeCharacterForwardWorld(runtime, _charForward).clone();
  const poleSpecs: Array<{
    targetKey: 'leftElbowPole' | 'rightElbowPole' | 'leftKneePole' | 'rightKneePole';
    jointSlot: string;
    expectedSign: 1 | -1;
  }> = [
    { targetKey: 'leftElbowPole', jointSlot: 'LeftForeArm', expectedSign: -1 },
    { targetKey: 'rightElbowPole', jointSlot: 'RightForeArm', expectedSign: -1 },
    { targetKey: 'leftKneePole', jointSlot: 'LeftLeg', expectedSign: 1 },
    { targetKey: 'rightKneePole', jointSlot: 'RightLeg', expectedSign: 1 },
  ];
  const polePlacement = poleSpecs.map((ps) => {
    const jb = humanoidRig.getBone(ps.jointSlot);
    const pArr = restTargets[ps.targetKey];
    let distanceFromJoint = 999;
    let onBendSide = false;
    if (jb && pArr) {
      jb.getWorldPosition(_posA);
      _posB.set(pArr[0], pArr[1], pArr[2]);
      distanceFromJoint = _posA.distanceTo(_posB);
      _dirAT.subVectors(_posB, _posA);
      onBendSide = _dirAT.dot(fwd) * ps.expectedSign > 0.05;
    }
    return {
      targetKey: ps.targetKey,
      jointSlot: ps.jointSlot,
      distanceFromJoint,
      onBendSide,
      passed: distanceFromJoint < 0.5 && onBendSide,
    };
  });

  // (c) Lower hips by 0.30m with pinned feet -> feet drift < 1 cm and knee angle change > 20 deg
  restoreRest();
  const hipsBone = humanoidRig.getBone('Hips');
  const lFoot = humanoidRig.getBone('LeftFoot');
  const rFoot = humanoidRig.getBone('RightFoot');
  const lKnee = humanoidRig.getBone('LeftLeg');
  const rKnee = humanoidRig.getBone('RightLeg');
  let leftFootDriftCm = 999;
  let rightFootDriftCm = 999;
  let leftKneeAngleChangeDeg = 0;
  let rightKneeAngleChangeDeg = 0;

  if (hipsBone && hipsBone.parent && lFoot && rFoot && lKnee && rKnee) {
    const lFootBefore = lFoot.getWorldPosition(new THREE.Vector3());
    const rFootBefore = rFoot.getWorldPosition(new THREE.Vector3());
    const lKneeBeforeQ = lKnee.quaternion.clone();
    const rKneeBeforeQ = rKnee.quaternion.clone();

    const hipsWorld = hipsBone.getWorldPosition(new THREE.Vector3());
    hipsWorld.y -= 0.3;
    hipsBone.parent.worldToLocal(hipsWorld);
    hipsBone.position.copy(hipsWorld);
    runtime.rootGroup.updateMatrixWorld(true);

    const testChar: CharacterData = {
      ...char,
      ik: {
        ...char.ik,
        enabled: true,
        floorContact: true,
        pinned: { ...char.ik.pinned, leftFoot: true, rightFoot: true },
        limbBlend: { leftArm: 1, rightArm: 1, leftLeg: 1, rightLeg: 1 },
        targets: {
          ...restTargets,
          leftFoot: [lFootBefore.x, lFootBefore.y, lFootBefore.z],
          rightFoot: [rFootBefore.x, rFootBefore.y, rFootBefore.z],
        },
      },
    };
    solveCharacterIK(runtime, testChar, false, { onlyPinned: true, activeTarget: 'hips' });
    runtime.rootGroup.updateMatrixWorld(true);

    const lFootAfter = lFoot.getWorldPosition(new THREE.Vector3());
    const rFootAfter = rFoot.getWorldPosition(new THREE.Vector3());
    leftFootDriftCm = lFootBefore.distanceTo(lFootAfter) * 100;
    rightFootDriftCm = rFootBefore.distanceTo(rFootAfter) * 100;
    leftKneeAngleChangeDeg = THREE.MathUtils.radToDeg(
      2 * Math.acos(THREE.MathUtils.clamp(Math.abs(lKnee.quaternion.dot(lKneeBeforeQ)), 0, 1))
    );
    rightKneeAngleChangeDeg = THREE.MathUtils.radToDeg(
      2 * Math.acos(THREE.MathUtils.clamp(Math.abs(rKnee.quaternion.dot(rKneeBeforeQ)), 0, 1))
    );
  }
  const hipsLowerPassed =
    leftFootDriftCm < 1.0 &&
    rightFootDriftCm < 1.0 &&
    leftKneeAngleChangeDeg > 20 &&
    rightKneeAngleChangeDeg > 20;

  // (d) Raycast forearm weight selection check
  restoreRest();
  const leftSlotReturned = pickForeArmFn ? pickForeArmFn('LeftForeArm') : null;
  const rightSlotReturned = pickForeArmFn ? pickForeArmFn('RightForeArm') : null;
  const leftPickOk = leftSlotReturned === 'LeftForeArm';
  const rightPickOk = rightSlotReturned === 'RightForeArm';
  const weightSelectionPassed = pickForeArmFn ? leftPickOk && rightPickOk : true;

  // Restore original pose on active runtime before running isolated Mannequin vs X Bot hold verification
  for (const [name, bone] of bonesByName) {
    const q = savedQuats.get(name);
    const p = savedPos.get(name);
    if (q) bone.quaternion.copy(q);
    if (p) bone.position.copy(p);
  }
  runtime.rootGroup.updateMatrixWorld(true);

  // Step 3: Run identical 5s (300-frame) hold + 4-stage progressive tests on BOTH Mannequin & X Bot
  const manEnv = createVerificationMannequinRuntime();
  const mannequinHold = runRigHoldAndProgressiveVerification(
    manEnv.runtime,
    manEnv.charData,
    'Procedural Mannequin',
    300
  );
  const xbotEnv = createSyntheticMixamoXBotRuntime();
  const xbotHold = runRigHoldAndProgressiveVerification(
    xbotEnv.runtime,
    xbotEnv.charData,
    'Mixamo X Bot (0.01x, Rolled Axes)',
    300
  );
  const loadedRigHold =
    char.sourceType !== 'procedural'
      ? runRigHoldAndProgressiveVerification(runtime, char, char.name, 300)
      : undefined;

  const xbotMatchesMannequin =
    mannequinHold.allHoldPassed &&
    xbotHold.allHoldPassed &&
    mannequinHold.allLayersPassed &&
    xbotHold.allLayersPassed &&
    Math.abs(mannequinHold.maxReachErrorCm - xbotHold.maxReachErrorCm) < 0.25 &&
    xbotHold.maxPerFrameRotDeltaDeg < 0.01 &&
    (loadedRigHold ? loadedRigHold.allHoldPassed && loadedRigHold.allLayersPassed : true);

  const verification = {
    handlePlacement,
    polePlacement,
    hipsLowerPinnedFeet: {
      hipsLoweredMeters: 0.3,
      leftFootDriftCm,
      rightFootDriftCm,
      leftKneeAngleChangeDeg,
      rightKneeAngleChangeDeg,
      passed: hipsLowerPassed,
    },
    weightSelectionForeArms: {
      leftSlotReturned,
      rightSlotReturned,
      leftPassed: leftPickOk,
      rightPassed: rightPickOk,
      passed: weightSelectionPassed,
    },
  };

  const holdVerification = {
    mannequin: mannequinHold,
    xbot: xbotHold,
    loadedRig: loadedRigHold,
    xbotMatchesMannequin,
  };

  const allHandlesOk = handlePlacement.every((h) => h.passed);
  const allPolesOk = polePlacement.every((p) => p.passed);
  const passedChecks = items.filter((i) => i.passed).length;
  const totalChecks = items.length;
  const passed =
    totalChecks > 0 &&
    passedChecks === totalChecks &&
    !anyNaN &&
    allHandlesOk &&
    allPolesOk &&
    hipsLowerPassed &&
    weightSelectionPassed &&
    xbotMatchesMannequin;
  const maxReachErrorCm = maxReachErrorMeters * 100;

  const summary =
    totalChecks === 0
      ? 'No complete IK limbs available to test.'
      : `${passed ? 'PASS' : 'FAIL'} · Reach ${passedChecks}/${totalChecks} (${maxReachErrorCm.toFixed(2)}cm) · Mannequin 5s:${mannequinHold.maxPerFrameRotDeltaDeg.toFixed(4)}° · XBot 5s:${xbotHold.maxPerFrameRotDeltaDeg.toFixed(4)}° · Layers:${xbotHold.allLayersPassed ? 'ALL PASS' : `JITTER @ ${xbotHold.firstJitterLayer}`}`;

  console.group('[FigureStudio Self-Test Verification]');
  console.info('Summary:', summary);
  console.info('Mannequin 5s Hold & Layers:', {
    maxPerFrameRotDeltaDeg: mannequinHold.maxPerFrameRotDeltaDeg,
    maxReachErrorCm: mannequinHold.maxReachErrorCm,
    maxLengthDriftPct: mannequinHold.maxLengthDriftPct,
    allHoldPassed: mannequinHold.allHoldPassed,
    firstJitterLayer: mannequinHold.firstJitterLayer,
    progressiveLayers: mannequinHold.progressiveLayers,
  });
  console.info('XBot 5s Hold & Layers:', {
    maxPerFrameRotDeltaDeg: xbotHold.maxPerFrameRotDeltaDeg,
    maxReachErrorCm: xbotHold.maxReachErrorCm,
    maxLengthDriftPct: xbotHold.maxLengthDriftPct,
    allHoldPassed: xbotHold.allHoldPassed,
    firstJitterLayer: xbotHold.firstJitterLayer,
    progressiveLayers: xbotHold.progressiveLayers,
  });
  console.groupEnd();

  return {
    timestamp: new Date().toLocaleTimeString(),
    passed,
    totalChecks,
    passedChecks,
    maxReachErrorCm,
    maxLengthDriftPct,
    hasNaN: anyNaN,
    items,
    verification,
    holdVerification,
    summary,
  };
}

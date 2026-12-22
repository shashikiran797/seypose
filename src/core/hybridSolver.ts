import * as THREE from 'three';
import type { DragSolveContext, PolePlaneStabilizer } from './dragSession';
import {
  FINGER_CAPITALIZED,
  applyPalmWeightedRotation,
  getFingerChainGeometry,
  solveFingerIKIncremental,
} from './handRigController';
import {
  computeCharacterForwardWorld,
  enforceFloorContact,
  safeSetFromUnitVectors,
  solveTwoBoneIK,
} from './ik';
import { ensureQuaternionHemisphere } from './poseState';
import { extractWorldRotationQuat } from './rigAdapter';
import type { CharacterRuntime, FingerName, HandSide, IKLimb } from './types';

export type HybridChainKind =
  | 'limb'
  | 'pole'
  | 'upperLimb'
  | 'clavicle'
  | 'spine'
  | 'head'
  | 'hips'
  | 'finger'
  | 'palm';

export interface HybridChainDescriptor {
  kind: HybridChainKind;
  grabbedSlot: string;
  anchorSlot: string;
  effectorSlot: string;
  midSlot?: string;
  limb?: IKLimb;
  side?: HandSide;
  finger?: FingerName;
  spineSlots?: string[];
  isMirrorable: boolean;
  mirrorSlot?: string;
  /** World-space distal offset for head/fingertip aim if no child bone exists */
  label: string;
}

export interface HybridSolveOptions {
  anatomicalLimits: boolean;
  mirrorMode: boolean;
  pinnedFeet?: { left: boolean; right: boolean };
  pinnedFootWorldPos?: { left: THREE.Vector3; right: THREE.Vector3 };
  pinnedFootWorldQuat?: { left: THREE.Quaternion; right: THREE.Quaternion };
  /** Captured drag-start local quats for finger/palm solves */
  fingerBaseQuats?: {
    b1: THREE.Quaternion;
    b2: THREE.Quaternion;
    b3: THREE.Quaternion;
  } | null;
  oppFingerBaseQuats?: {
    b1: THREE.Quaternion;
    b2: THREE.Quaternion;
    b3: THREE.Quaternion;
  } | null;
  palmBaseQuats?: Partial<Record<'index' | 'middle' | 'ring' | 'pinky', THREE.Quaternion>> | null;
  /** Reusable scratch set so zero heap allocations occur per frame */
  limitHitBones: Set<string>;
}

// ============================================================================
// Module-level scratch math objects (zero allocations in per-frame solve loop)
// ============================================================================
const _vAnchor = new THREE.Vector3();
const _vMid = new THREE.Vector3();
const _vEff = new THREE.Vector3();
const _vTarget = new THREE.Vector3();
const _vPole = new THREE.Vector3();
const _vCurDir = new THREE.Vector3();
const _vDesDir = new THREE.Vector3();
const _vFwd = new THREE.Vector3();
const _vMirrorTarget = new THREE.Vector3();
const _vMirrorPole = new THREE.Vector3();
const _vToe = new THREE.Vector3();
const _vFoot = new THREE.Vector3();
const _vTmp = new THREE.Vector3();
const _qWorld = new THREE.Quaternion();
const _qParentW = new THREE.Quaternion();
const _qDelta = new THREE.Quaternion();
const _qTargetW = new THREE.Quaternion();
const _qPrevLocal = new THREE.Quaternion();
const _qSavedArmWorld = new THREE.Quaternion();
const _qIdentity = new THREE.Quaternion();
const _qMirrorDelta = new THREE.Quaternion();

const FINGER_SLOT_RE = /^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)([1234]?)$/;

const MIRROR_SLOT_MAP: Record<string, string> = {
  LeftShoulder: 'RightShoulder',
  RightShoulder: 'LeftShoulder',
  LeftArm: 'RightArm',
  RightArm: 'LeftArm',
  LeftForeArm: 'RightForeArm',
  RightForeArm: 'LeftForeArm',
  LeftHand: 'RightHand',
  RightHand: 'LeftHand',
  LeftUpLeg: 'RightUpLeg',
  RightUpLeg: 'LeftUpLeg',
  LeftLeg: 'RightLeg',
  RightLeg: 'LeftLeg',
  LeftFoot: 'RightFoot',
  RightFoot: 'LeftFoot',
  LeftToeBase: 'RightToeBase',
  RightToeBase: 'LeftToeBase',
};

function setBoneWorldQuatScaleSafe(bone: THREE.Bone, desiredWorldQuat: THREE.Quaternion): void {
  if (bone.parent) {
    bone.parent.updateWorldMatrix(true, false);
    extractWorldRotationQuat(bone.parent, _qParentW);
    _qPrevLocal.copy(bone.quaternion);
    bone.quaternion.copy(_qParentW).invert().multiply(desiredWorldQuat).normalize();
    ensureQuaternionHemisphere(
      bone.quaternion,
      _qPrevLocal.x,
      _qPrevLocal.y,
      _qPrevLocal.z,
      _qPrevLocal.w
    );
  } else {
    _qPrevLocal.copy(bone.quaternion);
    bone.quaternion.copy(desiredWorldQuat).normalize();
    ensureQuaternionHemisphere(
      bone.quaternion,
      _qPrevLocal.x,
      _qPrevLocal.y,
      _qPrevLocal.z,
      _qPrevLocal.w
    );
  }
}

/**
 * Resolves a grabbed bone name or canonical slot into a HybridChainDescriptor.
 * - Forearm / Hand -> 2-bone arm IK (shoulder anchored, hand carried rigidly)
 * - UpperArm -> 1-bone shoulder swing toward elbow (elbow bend preserved)
 * - Thigh -> 1-bone hip swing toward knee (knee bend preserved)
 * - Shin / Foot / Toe -> 2-bone leg IK (hip anchored, floor contact enforced)
 * - Hips -> translates body/hips while keeping pinned feet planted
 * - Spine / Spine1 / Spine2 -> spline distribution up to grabbed spine bone
 * - Neck / Head -> smooth aim & tilt
 * - Shoulder (clavicle) -> shrug & forward/back swing
 * - Finger segments -> deterministic fingertip IK
 * - Palm / metacarpals -> weighted metacarpal ray rotation
 */
export function resolveHybridChain(
  runtime: CharacterRuntime,
  boneNameOrSlot: string
): HybridChainDescriptor | null {
  const { humanoidRig } = runtime;
  const slot = humanoidRig.boneToSlot.get(boneNameOrSlot) ?? boneNameOrSlot;

  // Finger segment?
  const fm = FINGER_SLOT_RE.exec(slot);
  if (fm && fm[2]) {
    const side: HandSide = fm[1] === 'Left' ? 'left' : 'right';
    const finger = fm[2].toLowerCase() as FingerName;
    const cap = FINGER_CAPITALIZED[finger];
    const oppPrefix = side === 'left' ? 'RightHand' : 'LeftHand';
    const prefix = side === 'left' ? 'LeftHand' : 'RightHand';
    return {
      kind: 'finger',
      grabbedSlot: slot,
      anchorSlot: `${prefix}${cap}1`,
      effectorSlot: `${prefix}${cap}3`,
      side,
      finger,
      isMirrorable: true,
      mirrorSlot: `${oppPrefix}${cap}${fm[3] || '3'}`,
      label: `${side === 'left' ? 'Left' : 'Right'} ${cap}`,
    };
  }

  // Non-canonical metacarpal / palm bone check
  if (/palm|metacarpal/i.test(boneNameOrSlot)) {
    const isLeft = /left|_l\b|\.l\b/i.test(boneNameOrSlot);
    const side: HandSide = isLeft ? 'left' : 'right';
    return {
      kind: 'palm',
      grabbedSlot: slot,
      anchorSlot: side === 'left' ? 'LeftHand' : 'RightHand',
      effectorSlot: side === 'left' ? 'LeftHandRing1' : 'RightHandRing1',
      side,
      isMirrorable: true,
      mirrorSlot: side === 'left' ? 'RightHand' : 'LeftHand',
      label: `${side === 'left' ? 'Left' : 'Right'} Palm`,
    };
  }

  switch (slot) {
    case 'LeftForeArm':
      if (!humanoidRig.getBone('LeftArm') || !humanoidRig.getBone('LeftForeArm') || !humanoidRig.getBone('LeftHand')) {
        return null;
      }
      return {
        kind: 'pole',
        grabbedSlot: slot,
        anchorSlot: 'LeftArm',
        midSlot: 'LeftForeArm',
        effectorSlot: 'LeftHand',
        limb: 'leftArm',
        side: 'left',
        isMirrorable: true,
        mirrorSlot: 'RightForeArm',
        label: 'Left Elbow Pole',
      };

    case 'LeftHand':
      if (!humanoidRig.getBone('LeftArm') || !humanoidRig.getBone('LeftForeArm') || !humanoidRig.getBone('LeftHand')) {
        return null;
      }
      return {
        kind: 'limb',
        grabbedSlot: slot,
        anchorSlot: 'LeftArm',
        midSlot: 'LeftForeArm',
        effectorSlot: 'LeftHand',
        limb: 'leftArm',
        side: 'left',
        isMirrorable: true,
        mirrorSlot: MIRROR_SLOT_MAP[slot],
        label: 'Left Hand',
      };

    case 'RightForeArm':
      if (!humanoidRig.getBone('RightArm') || !humanoidRig.getBone('RightForeArm') || !humanoidRig.getBone('RightHand')) {
        return null;
      }
      return {
        kind: 'pole',
        grabbedSlot: slot,
        anchorSlot: 'RightArm',
        midSlot: 'RightForeArm',
        effectorSlot: 'RightHand',
        limb: 'rightArm',
        side: 'right',
        isMirrorable: true,
        mirrorSlot: 'LeftForeArm',
        label: 'Right Elbow Pole',
      };

    case 'RightHand':
      if (!humanoidRig.getBone('RightArm') || !humanoidRig.getBone('RightForeArm') || !humanoidRig.getBone('RightHand')) {
        return null;
      }
      return {
        kind: 'limb',
        grabbedSlot: slot,
        anchorSlot: 'RightArm',
        midSlot: 'RightForeArm',
        effectorSlot: 'RightHand',
        limb: 'rightArm',
        side: 'right',
        isMirrorable: true,
        mirrorSlot: MIRROR_SLOT_MAP[slot],
        label: 'Right Hand',
      };

    case 'LeftLeg':
      if (!humanoidRig.getBone('LeftUpLeg') || !humanoidRig.getBone('LeftLeg') || !humanoidRig.getBone('LeftFoot')) {
        return null;
      }
      return {
        kind: 'pole',
        grabbedSlot: slot,
        anchorSlot: 'LeftUpLeg',
        midSlot: 'LeftLeg',
        effectorSlot: 'LeftFoot',
        limb: 'leftLeg',
        side: 'left',
        isMirrorable: true,
        mirrorSlot: 'RightLeg',
        label: 'Left Knee Pole',
      };

    case 'LeftFoot':
    case 'LeftToeBase':
      if (!humanoidRig.getBone('LeftUpLeg') || !humanoidRig.getBone('LeftLeg') || !humanoidRig.getBone('LeftFoot')) {
        return null;
      }
      return {
        kind: 'limb',
        grabbedSlot: slot,
        anchorSlot: 'LeftUpLeg',
        midSlot: 'LeftLeg',
        effectorSlot: 'LeftFoot',
        limb: 'leftLeg',
        side: 'left',
        isMirrorable: true,
        mirrorSlot: MIRROR_SLOT_MAP[slot],
        label: 'Left Foot',
      };

    case 'RightLeg':
      if (!humanoidRig.getBone('RightUpLeg') || !humanoidRig.getBone('RightLeg') || !humanoidRig.getBone('RightFoot')) {
        return null;
      }
      return {
        kind: 'pole',
        grabbedSlot: slot,
        anchorSlot: 'RightUpLeg',
        midSlot: 'RightLeg',
        effectorSlot: 'RightFoot',
        limb: 'rightLeg',
        side: 'right',
        isMirrorable: true,
        mirrorSlot: 'LeftLeg',
        label: 'Right Knee Pole',
      };

    case 'RightFoot':
    case 'RightToeBase':
      if (!humanoidRig.getBone('RightUpLeg') || !humanoidRig.getBone('RightLeg') || !humanoidRig.getBone('RightFoot')) {
        return null;
      }
      return {
        kind: 'limb',
        grabbedSlot: slot,
        anchorSlot: 'RightUpLeg',
        midSlot: 'RightLeg',
        effectorSlot: 'RightFoot',
        limb: 'rightLeg',
        side: 'right',
        isMirrorable: true,
        mirrorSlot: MIRROR_SLOT_MAP[slot],
        label: 'Right Foot',
      };

    case 'LeftArm':
      return {
        kind: 'upperLimb',
        grabbedSlot: slot,
        anchorSlot: 'LeftArm',
        effectorSlot: 'LeftForeArm',
        limb: 'leftArm',
        side: 'left',
        isMirrorable: true,
        mirrorSlot: 'RightArm',
        label: 'Left Upper Arm',
      };

    case 'RightArm':
      return {
        kind: 'upperLimb',
        grabbedSlot: slot,
        anchorSlot: 'RightArm',
        effectorSlot: 'RightForeArm',
        limb: 'rightArm',
        side: 'right',
        isMirrorable: true,
        mirrorSlot: 'LeftArm',
        label: 'Right Upper Arm',
      };

    case 'LeftUpLeg':
      return {
        kind: 'upperLimb',
        grabbedSlot: slot,
        anchorSlot: 'LeftUpLeg',
        effectorSlot: 'LeftLeg',
        limb: 'leftLeg',
        side: 'left',
        isMirrorable: true,
        mirrorSlot: 'RightUpLeg',
        label: 'Left Thigh',
      };

    case 'RightUpLeg':
      return {
        kind: 'upperLimb',
        grabbedSlot: slot,
        anchorSlot: 'RightUpLeg',
        effectorSlot: 'RightLeg',
        limb: 'rightLeg',
        side: 'right',
        isMirrorable: true,
        mirrorSlot: 'LeftUpLeg',
        label: 'Right Thigh',
      };

    case 'LeftShoulder':
      return {
        kind: 'clavicle',
        grabbedSlot: slot,
        anchorSlot: 'LeftShoulder',
        effectorSlot: 'LeftArm',
        side: 'left',
        isMirrorable: true,
        mirrorSlot: 'RightShoulder',
        label: 'Left Shoulder',
      };

    case 'RightShoulder':
      return {
        kind: 'clavicle',
        grabbedSlot: slot,
        anchorSlot: 'RightShoulder',
        effectorSlot: 'RightArm',
        side: 'right',
        isMirrorable: true,
        mirrorSlot: 'LeftShoulder',
        label: 'Right Shoulder',
      };

    case 'Hips':
      return {
        kind: 'hips',
        grabbedSlot: slot,
        anchorSlot: 'Hips',
        effectorSlot: 'Hips',
        isMirrorable: false,
        label: 'Pelvis / Hips',
      };

    case 'Spine': {
      const spineSlots = ['Spine'].filter((s) => Boolean(humanoidRig.getBone(s)));
      if (spineSlots.length === 0) return null;
      return {
        kind: 'spine',
        grabbedSlot: slot,
        anchorSlot: 'Hips',
        effectorSlot: 'Spine',
        spineSlots,
        isMirrorable: false,
        label: 'Lower Torso',
      };
    }

    case 'Spine1': {
      const spineSlots = ['Spine', 'Spine1'].filter((s) => Boolean(humanoidRig.getBone(s)));
      if (spineSlots.length === 0) return null;
      return {
        kind: 'spine',
        grabbedSlot: slot,
        anchorSlot: 'Hips',
        effectorSlot: 'Spine1',
        spineSlots,
        isMirrorable: false,
        label: 'Mid Torso',
      };
    }

    case 'Spine2': {
      const spineSlots = ['Spine', 'Spine1', 'Spine2'].filter((s) => Boolean(humanoidRig.getBone(s)));
      if (spineSlots.length === 0) return null;
      return {
        kind: 'spine',
        grabbedSlot: slot,
        anchorSlot: 'Hips',
        effectorSlot: 'Spine2',
        spineSlots,
        isMirrorable: false,
        label: 'Upper Torso',
      };
    }

    case 'Neck':
    case 'Head': {
      const neckBone = humanoidRig.getBone('Neck');
      const headBone = humanoidRig.getBone('Head');
      if (!headBone && !neckBone) return null;
      return {
        kind: 'head',
        grabbedSlot: slot,
        anchorSlot: neckBone ? 'Neck' : 'Head',
        effectorSlot: headBone ? 'Head' : 'Neck',
        isMirrorable: false,
        label: slot === 'Neck' ? 'Neck' : 'Head',
      };
    }

    default:
      return null;
  }
}

/**
 * Computes the current world-space anchor and effector positions for display
 * (target dot & thin anchor line). Zero heap allocations.
 */
export function computeHybridTargetAndAnchor(
  runtime: CharacterRuntime,
  desc: HybridChainDescriptor,
  outTarget: THREE.Vector3,
  outAnchor: THREE.Vector3
): boolean {
  const { humanoidRig } = runtime;

  if (desc.kind === 'finger' && desc.side && desc.finger) {
    const chain = getFingerChainGeometry(runtime, desc.side, desc.finger);
    if (!chain) return false;
    chain.b1.getWorldPosition(outAnchor);
    outTarget.copy(chain.tipPos);
    return true;
  }

  const anchorBone = humanoidRig.getBone(desc.anchorSlot);
  const effBone = humanoidRig.getBone(desc.effectorSlot);
  if (!anchorBone && !effBone) return false;

  if (anchorBone) {
    anchorBone.getWorldPosition(outAnchor);
  } else if (effBone) {
    effBone.getWorldPosition(outAnchor);
  }

  if (desc.kind === 'pole' && desc.midSlot) {
    const midBone = humanoidRig.getBone(desc.midSlot);
    if (!midBone) return false;
    midBone.getWorldPosition(outTarget);
    if (anchorBone) {
      anchorBone.getWorldPosition(outAnchor);
    } else {
      outAnchor.copy(outTarget);
    }
    return true;
  }

  if (effBone) {
    effBone.getWorldPosition(outTarget);
  } else {
    outTarget.copy(outAnchor);
  }

  // For Head, place the target dot slightly above the head pivot (center of cranium)
  if (desc.kind === 'head' && desc.grabbedSlot === 'Head') {
    const neck = humanoidRig.getBone('Neck');
    if (neck && effBone) {
      neck.getWorldPosition(_vTmp);
      _vCurDir.subVectors(outTarget, _vTmp);
      const len = _vCurDir.length();
      if (len > 1e-4) {
        _vCurDir.divideScalar(len);
        outTarget.addScaledVector(_vCurDir, Math.max(0.11, len * 0.85));
      } else {
        outTarget.y += 0.12;
      }
    } else {
      outTarget.y += 0.12;
    }
  }

  // For Hips, show a subtle short vertical line up from the ground root directly below pelvis
  if (desc.kind === 'hips') {
    outAnchor.set(outTarget.x, runtime.rootGroup.position.y, outTarget.z);
  }

  return true;
}

/**
 * Mirrors a world-space point across the character's sagittal (local YZ) plane.
 */
function mirrorWorldPointAcrossCharacter(
  runtime: CharacterRuntime,
  pointWorld: THREE.Vector3,
  outWorld: THREE.Vector3
): THREE.Vector3 {
  outWorld.copy(pointWorld);
  runtime.rootGroup.worldToLocal(outWorld);
  outWorld.x = -outWorld.x;
  runtime.rootGroup.localToWorld(outWorld);
  return outWorld;
}

/**
 * Computes a natural anatomical pole position in world space from the live limb bones
 * (without allocating). Used as the initial desired pole fed into PolePlaneStabilizer.
 */
function computeDesiredLimbPoleWorld(
  runtime: CharacterRuntime,
  rootBone: THREE.Bone,
  midBone: THREE.Bone,
  endBone: THREE.Bone,
  isKnee: boolean,
  outPole: THREE.Vector3
): THREE.Vector3 {
  rootBone.getWorldPosition(_vAnchor);
  midBone.getWorldPosition(_vMid);
  endBone.getWorldPosition(_vEff);

  // Midpoint along root->end chord
  _vTmp.copy(_vAnchor).add(_vEff).multiplyScalar(0.5);
  outPole.subVectors(_vMid, _vTmp);

  // Always bias slightly toward anatomical knee-forward / elbow-backward direction
  computeCharacterForwardWorld(runtime, _vFwd);
  const sign = isKnee ? 1 : -1;
  if (outPole.lengthSq() < 0.0025) {
    outPole.copy(_vFwd).multiplyScalar(sign * 0.45);
  } else {
    outPole.normalize().multiplyScalar(0.45);
  }
  outPole.add(_vMid);
  return outPole;
}

/**
 * Computes the minimum safe foot ankle Y so neither ankle nor toe penetrates the floor (y >= 0).
 */
function clampFootTargetToFloor(
  runtime: CharacterRuntime,
  side: HandSide,
  targetWorld: THREE.Vector3
): void {
  const isLeft = side === 'left';
  const minAnkleY = isLeft
    ? runtime.restFootClearance.leftAnkleY
    : runtime.restFootClearance.rightAnkleY;
  const minToeY = isLeft
    ? runtime.restFootClearance.leftToeY
    : runtime.restFootClearance.rightToeY;

  let safeY = Math.max(targetWorld.y, minAnkleY);
  const footBone = runtime.humanoidRig.getBone(isLeft ? 'LeftFoot' : 'RightFoot');
  const toeBone = runtime.humanoidRig.getBone(isLeft ? 'LeftToeBase' : 'RightToeBase');
  if (footBone && toeBone) {
    footBone.getWorldPosition(_vFoot);
    toeBone.getWorldPosition(_vToe);
    const toeOffsetY = _vToe.y - _vFoot.y;
    const minFootYForToe = minToeY - toeOffsetY;
    if (minFootYForToe > safeY) safeY = minFootYForToe;
  }
  targetWorld.y = safeY;
}

/**
 * Performs a single 1-bone deterministic aim swing from `startPose` (used for upper arms,
 * thighs, clavicles, and neck/head). Preserves all child local rotations (FK follow-through).
 */
function solveSingleBoneAim(
  runtime: CharacterRuntime,
  boneSlot: string,
  startAnchorWorld: THREE.Vector3,
  startEffectorWorld: THREE.Vector3,
  targetWorld: THREE.Vector3,
  anatomicalLimits: boolean,
  limitHitBones: Set<string>,
  maxAngleRad = Math.PI * 0.92
): void {
  const bone = runtime.humanoidRig.getBone(boneSlot);
  if (!bone) return;

  _vCurDir.subVectors(startEffectorWorld, startAnchorWorld);
  _vDesDir.subVectors(targetWorld, startAnchorWorld);
  if (_vCurDir.lengthSq() < 1e-8 || _vDesDir.lengthSq() < 1e-8) return;

  safeSetFromUnitVectors(_vCurDir, _vDesDir, _qDelta);
  const angle = 2 * Math.acos(THREE.MathUtils.clamp(Math.abs(_qDelta.w), 0, 1));
  if (angle > maxAngleRad && angle > 1e-6) {
    _qDelta.slerp(_qIdentity, 1 - maxAngleRad / angle).normalize();
  }

  extractWorldRotationQuat(bone, _qWorld);
  _qTargetW.copy(_qDelta).multiply(_qWorld).normalize();
  setBoneWorldQuatScaleSafe(bone, _qTargetW);

  if (anatomicalLimits) {
    const adapter = runtime.humanoidRig.rigAdapter;
    if (adapter?.clampSlotInCanonicalFrame(boneSlot, bone)) {
      limitHitBones.add(bone.name);
    }
  }
  bone.updateWorldMatrix(true, true);
}

/**
 * Solves a limb (2-bone IK) from drag-start pose with stabilized pole plane,
 * FK follow-through on the hand/foot, floor contact on legs, and optional mirroring.
 */
function solveHybridLimb(
  runtime: CharacterRuntime,
  limb: IKLimb,
  side: HandSide,
  targetWorld: THREE.Vector3,
  poleStabilizer: PolePlaneStabilizer,
  options: HybridSolveOptions,
  mirror = false
): void {
  const { humanoidRig } = runtime;
  const isLeg = limb === 'leftLeg' || limb === 'rightLeg';
  const slots: [string, string, string] =
    limb === 'leftArm'
      ? ['LeftArm', 'LeftForeArm', 'LeftHand']
      : limb === 'rightArm'
        ? ['RightArm', 'RightForeArm', 'RightHand']
        : limb === 'leftLeg'
          ? ['LeftUpLeg', 'LeftLeg', 'LeftFoot']
          : ['RightUpLeg', 'RightLeg', 'RightFoot'];

  const rootBone = humanoidRig.getBone(slots[0]);
  const midBone = humanoidRig.getBone(slots[1]);
  const endBone = humanoidRig.getBone(slots[2]);
  if (!rootBone || !midBone || !endBone) return;

  const lengths = humanoidRig.activeLimbLengths[limb];
  if (!lengths || lengths.upper < 1e-4 || lengths.lower < 1e-4) return;

  // Save local end-effector rotation for rigid FK follow-through (zero allocations)
  const savedEndX = endBone.quaternion.x;
  const savedEndY = endBone.quaternion.y;
  const savedEndZ = endBone.quaternion.z;
  const savedEndW = endBone.quaternion.w;

  computeDesiredLimbPoleWorld(runtime, rootBone, midBone, endBone, isLeg, _vPole);

  _vTarget.copy(targetWorld);
  if (isLeg) {
    clampFootTargetToFloor(runtime, side, _vTarget);
  }

  // Pass effectorWorldQuat = null so the hand/foot keeps its LOCAL rotation (FK follow-through!)
  solveTwoBoneIK(
    rootBone,
    midBone,
    endBone,
    lengths.upper,
    lengths.lower,
    _vTarget,
    _vPole,
    null,
    1.0,
    options.anatomicalLimits,
    slots,
    runtime,
    options.limitHitBones,
    poleStabilizer
  );

  // Explicitly guarantee FK follow-through local rotation (except when clamping hit end bone limit)
  if (!options.anatomicalLimits) {
    endBone.quaternion.set(savedEndX, savedEndY, savedEndZ, savedEndW);
    endBone.updateWorldMatrix(true, true);
  }

  if (mirror && options.mirrorMode) {
    const oppLimb: IKLimb =
      limb === 'leftArm'
        ? 'rightArm'
        : limb === 'rightArm'
          ? 'leftArm'
          : limb === 'leftLeg'
            ? 'rightLeg'
            : 'leftLeg';
    const oppSide: HandSide = side === 'left' ? 'right' : 'left';
    mirrorWorldPointAcrossCharacter(runtime, _vTarget, _vMirrorTarget);
    mirrorWorldPointAcrossCharacter(runtime, _vPole, _vMirrorPole);

    const oppSlots: [string, string, string] =
      oppLimb === 'leftArm'
        ? ['LeftArm', 'LeftForeArm', 'LeftHand']
        : oppLimb === 'rightArm'
          ? ['RightArm', 'RightForeArm', 'RightHand']
          : oppLimb === 'leftLeg'
            ? ['LeftUpLeg', 'LeftLeg', 'LeftFoot']
            : ['RightUpLeg', 'RightLeg', 'RightFoot'];
    const oRoot = humanoidRig.getBone(oppSlots[0]);
    const oMid = humanoidRig.getBone(oppSlots[1]);
    const oEnd = humanoidRig.getBone(oppSlots[2]);
    const oLen = humanoidRig.activeLimbLengths[oppLimb];
    if (oRoot && oMid && oEnd && oLen && oLen.upper > 1e-4 && oLen.lower > 1e-4) {
      if (isLeg) clampFootTargetToFloor(runtime, oppSide, _vMirrorTarget);
      solveTwoBoneIK(
        oRoot,
        oMid,
        oEnd,
        oLen.upper,
        oLen.lower,
        _vMirrorTarget,
        _vMirrorPole,
        null,
        1.0,
        options.anatomicalLimits,
        oppSlots,
        runtime,
        options.limitHitBones,
        poleStabilizer
      );
    }
  }
}

/**
 * Single deterministic solve pass for any hybrid direct-mesh drag.
 * Caller (`DragSession.step`) has ALREADY restored `ctx.startPose` before calling this.
 * Performs ZERO heap allocations.
 */
export function solveHybridDragFrame(
  ctx: DragSolveContext,
  desc: HybridChainDescriptor,
  options: HybridSolveOptions
): void {
  const { runtime, startTargetWorld, smoothedTargetWorld, totalDeltaWorld, poleStabilizer } = ctx;
  const { humanoidRig } = runtime;
  options.limitHitBones.clear();

  switch (desc.kind) {
    case 'limb': {
      if (!desc.limb || !desc.side) return;
      solveHybridLimb(
        runtime,
        desc.limb,
        desc.side,
        smoothedTargetWorld,
        poleStabilizer,
        options,
        true
      );
      break;
    }

    case 'upperLimb': {
      if (!desc.side) return;
      const anchorBone = humanoidRig.getBone(desc.anchorSlot);
      if (!anchorBone) return;
      anchorBone.getWorldPosition(_vAnchor);
      solveSingleBoneAim(
        runtime,
        desc.anchorSlot,
        _vAnchor,
        startTargetWorld,
        smoothedTargetWorld,
        options.anatomicalLimits,
        options.limitHitBones
      );
      if (desc.limb === 'leftLeg' || desc.limb === 'rightLeg') {
        enforceFloorContact(runtime);
      }
      if (options.mirrorMode && desc.mirrorSlot) {
        const oppAnchor = humanoidRig.getBone(desc.mirrorSlot);
        const oppEffSlot =
          desc.mirrorSlot === 'LeftArm'
            ? 'LeftForeArm'
            : desc.mirrorSlot === 'RightArm'
              ? 'RightForeArm'
              : desc.mirrorSlot === 'LeftUpLeg'
                ? 'LeftLeg'
                : 'RightLeg';
        const oppEff = humanoidRig.getBone(oppEffSlot);
        if (oppAnchor && oppEff) {
          oppAnchor.getWorldPosition(_vAnchor);
          oppEff.getWorldPosition(_vEff);
          mirrorWorldPointAcrossCharacter(runtime, smoothedTargetWorld, _vMirrorTarget);
          solveSingleBoneAim(
            runtime,
            desc.mirrorSlot,
            _vAnchor,
            _vEff,
            _vMirrorTarget,
            options.anatomicalLimits,
            options.limitHitBones
          );
        }
      }
      break;
    }

    case 'pole': {
      if (!desc.limb || !desc.side) return;
      const slots: [string, string, string] =
        desc.limb === 'leftArm'
          ? ['LeftArm', 'LeftForeArm', 'LeftHand']
          : desc.limb === 'rightArm'
            ? ['RightArm', 'RightForeArm', 'RightHand']
            : desc.limb === 'leftLeg'
              ? ['LeftUpLeg', 'LeftLeg', 'LeftFoot']
              : ['RightUpLeg', 'RightLeg', 'RightFoot'];
      const rootBone = humanoidRig.getBone(slots[0]);
      const midBone = humanoidRig.getBone(slots[1]);
      const endBone = humanoidRig.getBone(slots[2]);
      const lengths = humanoidRig.activeLimbLengths[desc.limb];
      if (!rootBone || !midBone || !endBone || !lengths || lengths.upper < 1e-4 || lengths.lower < 1e-4) {
        return;
      }
      // Hold hand/foot anchored at its drag-start world pos & orientation while swiveling the IK pole!
      endBone.getWorldPosition(_vEff);
      extractWorldRotationQuat(endBone, _qWorld);
      _vPole.copy(smoothedTargetWorld);
      solveTwoBoneIK(
        rootBone,
        midBone,
        endBone,
        lengths.upper,
        lengths.lower,
        _vEff,
        _vPole,
        _qWorld,
        1.0,
        options.anatomicalLimits,
        slots,
        runtime,
        options.limitHitBones,
        poleStabilizer
      );
      if (options.mirrorMode) {
        const oppLimb: IKLimb =
          desc.limb === 'leftArm'
            ? 'rightArm'
            : desc.limb === 'rightArm'
              ? 'leftArm'
              : desc.limb === 'leftLeg'
                ? 'rightLeg'
                : 'leftLeg';
        const oppSlots: [string, string, string] =
          oppLimb === 'leftArm'
            ? ['LeftArm', 'LeftForeArm', 'LeftHand']
            : oppLimb === 'rightArm'
              ? ['RightArm', 'RightForeArm', 'RightHand']
              : oppLimb === 'leftLeg'
                ? ['LeftUpLeg', 'LeftLeg', 'LeftFoot']
                : ['RightUpLeg', 'RightLeg', 'RightFoot'];
        const oRoot = humanoidRig.getBone(oppSlots[0]);
        const oMid = humanoidRig.getBone(oppSlots[1]);
        const oEnd = humanoidRig.getBone(oppSlots[2]);
        const oLen = humanoidRig.activeLimbLengths[oppLimb];
        if (oRoot && oMid && oEnd && oLen && oLen.upper > 1e-4 && oLen.lower > 1e-4) {
          oEnd.getWorldPosition(_vMirrorTarget);
          extractWorldRotationQuat(oEnd, _qTargetW);
          mirrorWorldPointAcrossCharacter(runtime, _vPole, _vMirrorPole);
          solveTwoBoneIK(
            oRoot,
            oMid,
            oEnd,
            oLen.upper,
            oLen.lower,
            _vMirrorTarget,
            _vMirrorPole,
            _qTargetW,
            1.0,
            options.anatomicalLimits,
            oppSlots,
            runtime,
            options.limitHitBones,
            poleStabilizer
          );
        }
      }
      break;
    }

    case 'clavicle': {
      const anchorBone = humanoidRig.getBone(desc.anchorSlot);
      if (!anchorBone) return;
      const armSlot = desc.anchorSlot === 'LeftShoulder' ? 'LeftArm' : 'RightArm';
      const armBone = humanoidRig.getBone(armSlot);
      // Save upper arm world orientation so rotating the shoulder doesn't swing the arm (IK-like shoulder)
      if (armBone) {
        armBone.updateWorldMatrix(true, false);
        extractWorldRotationQuat(armBone, _qSavedArmWorld);
      }
      anchorBone.getWorldPosition(_vAnchor);
      solveSingleBoneAim(
        runtime,
        desc.anchorSlot,
        _vAnchor,
        startTargetWorld,
        smoothedTargetWorld,
        options.anatomicalLimits,
        options.limitHitBones,
        THREE.MathUtils.degToRad(40)
      );
      if (armBone) {
        setBoneWorldQuatScaleSafe(armBone, _qSavedArmWorld);
        armBone.updateWorldMatrix(true, true);
      }
      if (options.mirrorMode && desc.mirrorSlot) {
        const oppAnchor = humanoidRig.getBone(desc.mirrorSlot);
        const oppEffSlot = desc.mirrorSlot === 'LeftShoulder' ? 'LeftArm' : 'RightArm';
        const oppEff = humanoidRig.getBone(oppEffSlot);
        if (oppAnchor && oppEff) {
          oppEff.updateWorldMatrix(true, false);
          extractWorldRotationQuat(oppEff, _qSavedArmWorld);
          oppAnchor.getWorldPosition(_vAnchor);
          oppEff.getWorldPosition(_vEff);
          mirrorWorldPointAcrossCharacter(runtime, smoothedTargetWorld, _vMirrorTarget);
          solveSingleBoneAim(
            runtime,
            desc.mirrorSlot,
            _vAnchor,
            _vEff,
            _vMirrorTarget,
            options.anatomicalLimits,
            options.limitHitBones,
            THREE.MathUtils.degToRad(40)
          );
          setBoneWorldQuatScaleSafe(oppEff, _qSavedArmWorld);
          oppEff.updateWorldMatrix(true, true);
        }
      }
      break;
    }

    case 'spine': {
      const spineSlots = desc.spineSlots;
      if (!spineSlots || spineSlots.length === 0) return;
      const baseBone = humanoidRig.getBone('Spine') ?? humanoidRig.getBone('Hips');
      if (!baseBone) return;
      baseBone.getWorldPosition(_vAnchor);

      _vCurDir.subVectors(startTargetWorld, _vAnchor);
      _vDesDir.subVectors(smoothedTargetWorld, _vAnchor);
      if (_vCurDir.lengthSq() < 1e-6 || _vDesDir.lengthSq() < 1e-6) return;

      safeSetFromUnitVectors(_vCurDir, _vDesDir, _qDelta);
      const maxBendRad = Math.PI * 0.5;
      const angle = 2 * Math.acos(THREE.MathUtils.clamp(Math.abs(_qDelta.w), 0, 1));
      if (angle > maxBendRad && angle > 1e-6) {
        _qDelta.slerp(_qIdentity, 1 - maxBendRad / angle).normalize();
      }

      const n = spineSlots.length;
      const adapter = humanoidRig.rigAdapter;
      for (let i = 0; i < n; i++) {
        const sSlot = spineSlots[i];
        const bone = humanoidRig.getBone(sSlot);
        if (!bone) continue;
        // Progressive spline slice summing to 1.0
        const w =
          n === 1 ? 1.0 : n === 2 ? (i === 0 ? 0.45 : 0.55) : i === 0 ? 0.26 : i === 1 ? 0.4 : 0.34;
        bone.parent?.updateWorldMatrix(true, false);
        bone.updateWorldMatrix(true, false);
        extractWorldRotationQuat(bone, _qWorld);
        _qMirrorDelta.copy(_qIdentity).slerp(_qDelta, w);
        _qTargetW.copy(_qMirrorDelta).multiply(_qWorld).normalize();
        setBoneWorldQuatScaleSafe(bone, _qTargetW);
        if (options.anatomicalLimits && adapter?.clampSlotInCanonicalFrame(sSlot, bone)) {
          options.limitHitBones.add(bone.name);
        }
        bone.updateWorldMatrix(true, true);
      }
      break;
    }

    case 'head': {
      const neckBone = humanoidRig.getBone('Neck');
      const headBone = humanoidRig.getBone('Head');
      const baseBone = neckBone ?? headBone;
      if (!baseBone) return;
      baseBone.getWorldPosition(_vAnchor);

      _vCurDir.subVectors(startTargetWorld, _vAnchor);
      _vDesDir.subVectors(smoothedTargetWorld, _vAnchor);
      if (_vCurDir.lengthSq() < 1e-6 || _vDesDir.lengthSq() < 1e-6) return;

      safeSetFromUnitVectors(_vCurDir, _vDesDir, _qDelta);
      const maxHeadRad = THREE.MathUtils.degToRad(75);
      const angle = 2 * Math.acos(THREE.MathUtils.clamp(Math.abs(_qDelta.w), 0, 1));
      if (angle > maxHeadRad && angle > 1e-6) {
        _qDelta.slerp(_qIdentity, 1 - maxHeadRad / angle).normalize();
      }

      const adapter = humanoidRig.rigAdapter;
      if (neckBone && headBone) {
        // 35% Neck, 65% Head for natural anatomical turn/tilt
        extractWorldRotationQuat(neckBone, _qWorld);
        _qMirrorDelta.copy(_qIdentity).slerp(_qDelta, 0.35);
        _qTargetW.copy(_qMirrorDelta).multiply(_qWorld).normalize();
        setBoneWorldQuatScaleSafe(neckBone, _qTargetW);
        if (options.anatomicalLimits && adapter?.clampSlotInCanonicalFrame('Neck', neckBone)) {
          options.limitHitBones.add(neckBone.name);
        }
        neckBone.updateWorldMatrix(true, true);

        extractWorldRotationQuat(headBone, _qWorld);
        _qMirrorDelta.copy(_qIdentity).slerp(_qDelta, 0.65);
        _qTargetW.copy(_qMirrorDelta).multiply(_qWorld).normalize();
        setBoneWorldQuatScaleSafe(headBone, _qTargetW);
        if (options.anatomicalLimits && adapter?.clampSlotInCanonicalFrame('Head', headBone)) {
          options.limitHitBones.add(headBone.name);
        }
        headBone.updateWorldMatrix(true, true);
      } else {
        const slotName = neckBone ? 'Neck' : 'Head';
        extractWorldRotationQuat(baseBone, _qWorld);
        _qTargetW.copy(_qDelta).multiply(_qWorld).normalize();
        setBoneWorldQuatScaleSafe(baseBone, _qTargetW);
        if (options.anatomicalLimits && adapter?.clampSlotInCanonicalFrame(slotName, baseBone)) {
          options.limitHitBones.add(baseBone.name);
        }
        baseBone.updateWorldMatrix(true, true);
      }
      break;
    }

    case 'hips': {
      const hipsBone = humanoidRig.getBone('Hips');
      if (!hipsBone || !hipsBone.parent) return;

      const pinL = Boolean(options.pinnedFeet?.left && options.pinnedFootWorldPos?.left);
      const pinR = Boolean(options.pinnedFeet?.right && options.pinnedFootWorldPos?.right);

      // Translate Hips in world space by totalDeltaWorld from startPose
      hipsBone.getWorldPosition(_vEff);
      _vEff.add(totalDeltaWorld);

      // Softly clamp vertical drop so hips don't slam below floor clearance
      if (_vEff.y < 0.08) _vEff.y = 0.08;

      hipsBone.parent.worldToLocal(_vEff);
      hipsBone.position.copy(_vEff);
      runtime.rootGroup.updateMatrixWorld(true);

      // Keep pinned (or floor-planted) feet locked in world space by bending legs via Two-Bone IK
      const solvePlantedLeg = (
        legSide: HandSide,
        footTarget: THREE.Vector3,
        footQuat?: THREE.Quaternion
      ) => {
        const legLimb: IKLimb = legSide === 'left' ? 'leftLeg' : 'rightLeg';
        const slots: [string, string, string] =
          legSide === 'left'
            ? ['LeftUpLeg', 'LeftLeg', 'LeftFoot']
            : ['RightUpLeg', 'RightLeg', 'RightFoot'];
        const root = humanoidRig.getBone(slots[0]);
        const mid = humanoidRig.getBone(slots[1]);
        const end = humanoidRig.getBone(slots[2]);
        const len = humanoidRig.activeLimbLengths[legLimb];
        if (!root || !mid || !end || !len || len.upper < 1e-4 || len.lower < 1e-4) return;
        computeDesiredLimbPoleWorld(runtime, root, mid, end, true, _vPole);
        _vTarget.copy(footTarget);
        clampFootTargetToFloor(runtime, legSide, _vTarget);
        solveTwoBoneIK(
          root,
          mid,
          end,
          len.upper,
          len.lower,
          _vTarget,
          _vPole,
          footQuat ?? null,
          1.0,
          options.anatomicalLimits,
          slots,
          runtime,
          options.limitHitBones,
          poleStabilizer
        );
      };

      if (pinL && options.pinnedFootWorldPos?.left) {
        solvePlantedLeg('left', options.pinnedFootWorldPos.left, options.pinnedFootWorldQuat?.left);
      }
      if (pinR && options.pinnedFootWorldPos?.right) {
        solvePlantedLeg('right', options.pinnedFootWorldPos.right, options.pinnedFootWorldQuat?.right);
      }

      if (!pinL && !pinR) {
        enforceFloorContact(runtime);
      }
      break;
    }

    case 'finger': {
      if (!desc.side || !desc.finger || !options.fingerBaseQuats) return;
      solveFingerIKIncremental(
        runtime,
        desc.side,
        desc.finger,
        options.fingerBaseQuats,
        smoothedTargetWorld
      );
      if (options.mirrorMode && options.oppFingerBaseQuats) {
        const oppSide: HandSide = desc.side === 'left' ? 'right' : 'left';
        mirrorWorldPointAcrossCharacter(runtime, smoothedTargetWorld, _vMirrorTarget);
        solveFingerIKIncremental(
          runtime,
          oppSide,
          desc.finger,
          options.oppFingerBaseQuats,
          _vMirrorTarget
        );
      }
      break;
    }

    case 'palm': {
      if (!desc.side || !options.palmBaseQuats) return;
      const handBone = humanoidRig.getBone(desc.side === 'left' ? 'LeftHand' : 'RightHand');
      if (!handBone) return;
      handBone.getWorldPosition(_vAnchor);
      _vCurDir.subVectors(startTargetWorld, _vAnchor);
      _vDesDir.subVectors(smoothedTargetWorld, _vAnchor);
      if (_vCurDir.lengthSq() < 1e-6 || _vDesDir.lengthSq() < 1e-6) return;
      safeSetFromUnitVectors(_vCurDir, _vDesDir, _qDelta);
      applyPalmWeightedRotation(
        runtime,
        desc.side,
        options.palmBaseQuats,
        _qDelta,
        options.mirrorMode
      );
      break;
    }
  }
}

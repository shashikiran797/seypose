import * as THREE from 'three';
import {
  captureEffectorRotationsFromSkeleton,
  captureIKTargetsFromSkeleton,
  computeCharacterForwardWorld,
  enforceFloorContact,
} from '../../core/ik';
import { extractWorldRotationQuat } from '../../core/rigAdapter';
import type { AutoposeSettings, CharacterData, CharacterRuntime } from '../../core/types';
import {
  AUTOPOSE_BODY_SLOTS,
  capturePoseSnapshotBuffer,
  createFootStepState,
  createPoseSnapshotBuffer,
  solveAutoposeFrame,
  type AutoposeBodySlot,
  type AutoposePinTarget,
} from './autoposeSolver';

export type AutoposeStarterPoseId =
  | 'stand'
  | 'contrapposto'
  | 'walk'
  | 'run'
  | 'sit'
  | 'crouch'
  | 'reach'
  | 'lunge';

export interface AutoposeStarterPoseMeta {
  id: AutoposeStarterPoseId;
  label: string;
}

export const AUTOPOSE_STARTER_POSES: ReadonlyArray<AutoposeStarterPoseMeta> = [
  { id: 'stand', label: 'Stand' },
  { id: 'contrapposto', label: 'Contrapposto' },
  { id: 'walk', label: 'Walk' },
  { id: 'run', label: 'Run' },
  { id: 'sit', label: 'Sit' },
  { id: 'crouch', label: 'Crouch' },
  { id: 'reach', label: 'Reach' },
  { id: 'lunge', label: 'Lunge' },
];

// Rotation angles in degrees in character world axes:
// x = pitch forward/up relative to rest (around charLeft)
// y = yaw twist around world Up (positive rotates toward character left)
// z = roll side tilt around charForward (positive tilts torso/shoulder right, brings LeftArm down by negative z)
interface SlotEulerDeg {
  x?: number;
  y?: number;
  z?: number;
}

interface StarterPoseSpec {
  hipsDrop?: number; // meters to lower hips from rest
  rotations: Partial<Record<AutoposeBodySlot, SlotEulerDeg>>;
}

const STARTER_POSE_SPECS: Record<AutoposeStarterPoseId, StarterPoseSpec> = {
  stand: {
    hipsDrop: 0.005,
    rotations: {
      Hips: { y: 4 },
      Spine: { x: 2 },
      Spine2: { x: -3, y: -4 },
      Head: { x: 2, y: 3 },
      LeftShoulder: { z: -4 },
      RightShoulder: { z: 4 },
      LeftArm: { x: 6, z: -72 },
      RightArm: { x: 4, z: 72 },
      LeftForeArm: { x: -16 },
      RightForeArm: { x: -14 },
      LeftUpLeg: { x: -3, z: 2 },
      RightUpLeg: { x: -3, z: -2 },
      LeftLeg: { x: 5 },
      RightLeg: { x: 5 },
    },
  },
  contrapposto: {
    hipsDrop: 0.02,
    rotations: {
      Hips: { y: -12, z: 8 },
      Spine: { x: -3, y: 6, z: -6 },
      Spine1: { z: -5 },
      Spine2: { x: 3, y: 8, z: -4 },
      Neck: { y: -5, z: 3 },
      Head: { x: 4, y: -6, z: 3 },
      LeftShoulder: { z: -6 },
      RightShoulder: { z: 4 },
      LeftArm: { x: 8, z: -74 },
      RightArm: { x: -10, z: 68 },
      LeftForeArm: { x: -24 },
      RightForeArm: { x: -16 },
      LeftUpLeg: { x: -12, y: 8, z: 6 },
      LeftLeg: { x: 22 },
      LeftFoot: { x: -8 },
      RightUpLeg: { x: 3, y: -6, z: -5 },
      RightLeg: { x: 4 },
    },
  },
  walk: {
    hipsDrop: 0.035,
    rotations: {
      Hips: { x: 5, y: 12 },
      Spine: { x: 4, y: -6 },
      Spine2: { x: 4, y: -14 },
      Head: { x: -4, y: 6 },
      LeftArm: { x: -24, z: -72 },
      LeftForeArm: { x: -34 },
      RightArm: { x: 28, z: 72 },
      RightForeArm: { x: -22 },
      LeftUpLeg: { x: 26, z: 2 },
      LeftLeg: { x: 44 },
      LeftFoot: { x: 18 },
      RightUpLeg: { x: -28, z: -2 },
      RightLeg: { x: 16 },
      RightFoot: { x: -10 },
    },
  },
  run: {
    hipsDrop: 0.075,
    rotations: {
      Hips: { x: 14, y: 18 },
      Spine: { x: 10, y: -10 },
      Spine2: { x: 10, y: -18 },
      Neck: { x: -8 },
      Head: { x: -12, y: 8 },
      LeftArm: { x: -42, z: -64 },
      LeftForeArm: { x: -86 },
      RightArm: { x: 46, z: 64 },
      RightForeArm: { x: -78 },
      LeftUpLeg: { x: 46, z: 3 },
      LeftLeg: { x: 76 },
      LeftFoot: { x: 24 },
      RightUpLeg: { x: -58, z: -3 },
      RightLeg: { x: 28 },
      RightFoot: { x: -16 },
    },
  },
  sit: {
    hipsDrop: 0.36,
    rotations: {
      Hips: { x: -8 },
      Spine: { x: 10 },
      Spine1: { x: 6 },
      Spine2: { x: 6 },
      Head: { x: -6 },
      LeftArm: { x: 22, z: -68 },
      LeftForeArm: { x: -42 },
      RightArm: { x: 22, z: 68 },
      RightForeArm: { x: -42 },
      LeftUpLeg: { x: -84, z: 8 },
      LeftLeg: { x: 86 },
      LeftFoot: { x: -4 },
      RightUpLeg: { x: -84, z: -8 },
      RightLeg: { x: 86 },
      RightFoot: { x: -4 },
    },
  },
  crouch: {
    hipsDrop: 0.34,
    rotations: {
      Hips: { x: 22 },
      Spine: { x: 16 },
      Spine1: { x: 12 },
      Spine2: { x: 10 },
      Neck: { x: -14 },
      Head: { x: -16 },
      LeftArm: { x: 32, z: -60 },
      LeftForeArm: { x: -58 },
      RightArm: { x: 32, z: 60 },
      RightForeArm: { x: -58 },
      LeftUpLeg: { x: -88, z: 12 },
      LeftLeg: { x: 104 },
      LeftFoot: { x: -16 },
      RightUpLeg: { x: -88, z: -12 },
      RightLeg: { x: 104 },
      RightFoot: { x: -16 },
    },
  },
  reach: {
    hipsDrop: 0.025,
    rotations: {
      Hips: { x: -4, y: -14, z: 6 },
      Spine: { x: -6, y: -8, z: -6 },
      Spine2: { x: -10, y: -14, z: -8 },
      Neck: { x: -12, y: -8 },
      Head: { x: -14, y: -6 },
      RightShoulder: { x: -10, z: 18 },
      RightArm: { x: 118, y: 12, z: 46 },
      RightForeArm: { x: -18 },
      LeftShoulder: { z: -6 },
      LeftArm: { x: -16, z: -68 },
      LeftForeArm: { x: -34 },
      LeftUpLeg: { x: -6, z: 5 },
      LeftLeg: { x: 16 },
      RightUpLeg: { x: 12, z: -4 },
      RightLeg: { x: 12 },
    },
  },
  lunge: {
    hipsDrop: 0.24,
    rotations: {
      Hips: { x: 10, y: 16 },
      Spine: { x: 8, y: -8 },
      Spine2: { x: 6, y: -10 },
      Head: { x: -12, y: -4 },
      LeftArm: { x: -34, z: -62 },
      LeftForeArm: { x: -64 },
      RightArm: { x: 38, z: 66 },
      RightForeArm: { x: -52 },
      LeftUpLeg: { x: -72, z: 4 },
      LeftLeg: { x: 78 },
      LeftFoot: { x: -6 },
      RightUpLeg: { x: 42, z: -4 },
      RightLeg: { x: 44 },
      RightFoot: { x: 26 },
    },
  },
};

const _charFwd = new THREE.Vector3();
const _charUp = new THREE.Vector3(0, 1, 0);
const _charLeft = new THREE.Vector3();
const _qWorldCur = new THREE.Quaternion();
const _qParentWorld = new THREE.Quaternion();
const _qWorldTarget = new THREE.Quaternion();
const _qStep = new THREE.Quaternion();
const _qRot = new THREE.Quaternion();
const _vPos = new THREE.Vector3();

function applyEulerDegInCharFrame(
  bone: THREE.Bone,
  restLocalQuat: THREE.Quaternion,
  euler: SlotEulerDeg | undefined,
  charLeft: THREE.Vector3,
  charUp: THREE.Vector3,
  charFwd: THREE.Vector3
): void {
  bone.quaternion.copy(restLocalQuat);
  if (!euler) return;

  bone.updateWorldMatrix(true, false);
  extractWorldRotationQuat(bone, _qWorldCur);
  _qRot.identity();

  const rad = Math.PI / 180;
  if (euler.y) {
    _qStep.setFromAxisAngle(charUp, euler.y * rad);
    _qRot.premultiply(_qStep);
  }
  if (euler.z) {
    _qStep.setFromAxisAngle(charFwd, euler.z * rad);
    _qRot.premultiply(_qStep);
  }
  if (euler.x) {
    _qStep.setFromAxisAngle(charLeft, euler.x * rad);
    _qRot.premultiply(_qStep);
  }

  _qWorldTarget.copy(_qRot).multiply(_qWorldCur).normalize();
  if (bone.parent) {
    bone.parent.updateWorldMatrix(true, false);
    extractWorldRotationQuat(bone.parent, _qParentWorld);
    bone.quaternion.copy(_qParentWorld.invert()).multiply(_qWorldTarget).normalize();
  } else {
    bone.quaternion.copy(_qWorldTarget).normalize();
  }
}

/**
 * Applies a starter pose across any canonical HumanoidRig (Mannequin, Mixamo X Bot, VRM, custom GLB).
 * Leaves finger bones untouched so existing hand poses persist cleanly.
 */
export function applyAutoposeStarterPose(
  runtime: CharacterRuntime,
  char: CharacterData,
  poseId: AutoposeStarterPoseId,
  anatomicalLimits: boolean
): void {
  const spec = STARTER_POSE_SPECS[poseId];
  const { humanoidRig } = runtime;
  const adapter = humanoidRig.rigAdapter;

  // Compute character frame from rest forward & world up
  computeCharacterForwardWorld(runtime, _charFwd);
  _charLeft.crossVectors(_charUp, _charFwd).normalize();
  if (_charLeft.lengthSq() < 1e-6) _charLeft.set(1, 0, 0);

  // Restore rest body positions & rotations first (never touching fingers)
  const hipsBone = humanoidRig.getBone('Hips');
  const hipsRest = humanoidRig.restPose.get('Hips');
  if (hipsBone && hipsRest) {
    hipsBone.position.copy(hipsRest.localPosition);
    if (spec.hipsDrop && hipsBone.parent) {
      hipsBone.parent.updateWorldMatrix(true, false);
      hipsBone.getWorldPosition(_vPos);
      _vPos.y = Math.max(0.18, _vPos.y - spec.hipsDrop);
      hipsBone.parent.worldToLocal(_vPos);
      hipsBone.position.copy(_vPos);
    }
  }

  runtime.rootGroup.updateMatrixWorld(true);

  for (const slot of AUTOPOSE_BODY_SLOTS) {
    const bone = humanoidRig.getBone(slot);
    if (!bone) continue;
    const rp = humanoidRig.restPose.get(bone.name);
    const restQuat = rp?.localQuaternion ?? new THREE.Quaternion();
    applyEulerDegInCharFrame(bone, restQuat, spec.rotations[slot], _charLeft, _charUp, _charFwd);
    if (adapter && anatomicalLimits) {
      adapter.clampSlotInCanonicalFrame(slot, bone, humanoidRig.slots);
    }
    bone.updateMatrixWorld(true);
  }

  enforceFloorContact(runtime);
  runtime.rootGroup.updateMatrixWorld(true);

  // Re-sync IK target positions for any downstream inspect/sync
  const targets = captureIKTargetsFromSkeleton(runtime);
  const effRots = captureEffectorRotationsFromSkeleton(runtime);
  char.ik.targets = targets;
  char.ik.effectorRotations = effRots;
}

/**
 * Generates an organic subtle pose variation around the current pose and solves under active pins
 * + floor contact + anatomical limits so pinned limbs remain locked.
 */
export function applyAutoposeVariation(
  runtime: CharacterRuntime,
  char: CharacterData,
  settings: AutoposeSettings,
  anatomicalLimits: boolean
): void {
  const { humanoidRig } = runtime;
  const adapter = humanoidRig.rigAdapter;

  computeCharacterForwardWorld(runtime, _charFwd);
  _charLeft.crossVectors(_charUp, _charFwd).normalize();
  if (_charLeft.lengthSq() < 1e-6) _charLeft.set(1, 0, 0);

  const stayCloseRef = createPoseSnapshotBuffer();
  capturePoseSnapshotBuffer(runtime, stayCloseRef);

  // Capture currently pinned targets BEFORE perturbing
  const pinSet = new Set<string>(char.ik.pinnedJoints ?? []);
  if (char.ik.pinned.leftHand) pinSet.add('leftHand');
  if (char.ik.pinned.rightHand) pinSet.add('rightHand');
  if (char.ik.pinned.leftFoot) pinSet.add('leftFoot');
  if (char.ik.pinned.rightFoot) pinSet.add('rightFoot');

  const keyToSlot: Record<string, AutoposeBodySlot> = {
    hips: 'Hips',
    chest: 'Spine2',
    head: 'Head',
    leftHand: 'LeftHand',
    rightHand: 'RightHand',
    leftFoot: 'LeftFoot',
    rightFoot: 'RightFoot',
  };

  const pins: AutoposePinTarget[] = [];
  for (const key of pinSet) {
    const slot = keyToSlot[key] ?? (key as AutoposeBodySlot);
    const b = humanoidRig.getBone(slot);
    if (!b) continue;
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    b.getWorldPosition(p);
    extractWorldRotationQuat(b, q);
    pins.push({
      slot,
      position: p,
      quaternion: q,
      lockOrientation: slot === 'LeftFoot' || slot === 'RightFoot',
    });
  }

  // Apply gentle organic angle perturbation (~2..7 deg) across trunk, head, arms
  const randDeg = (amp: number) => (Math.random() * 2 - 1) * amp;
  const perturbSlots: Array<{ slot: AutoposeBodySlot; ampX: number; ampY: number; ampZ: number }> = [
    { slot: 'Hips', ampX: 2.5, ampY: 6.5, ampZ: 3.5 },
    { slot: 'Spine', ampX: 3.0, ampY: 4.5, ampZ: 3.0 },
    { slot: 'Spine1', ampX: 3.0, ampY: 4.5, ampZ: 3.0 },
    { slot: 'Spine2', ampX: 3.5, ampY: 6.0, ampZ: 3.5 },
    { slot: 'Neck', ampX: 4.0, ampY: 5.0, ampZ: 3.5 },
    { slot: 'Head', ampX: 5.0, ampY: 8.0, ampZ: 4.5 },
    { slot: 'LeftArm', ampX: 6.5, ampY: 5.0, ampZ: 5.0 },
    { slot: 'RightArm', ampX: 6.5, ampY: 5.0, ampZ: 5.0 },
    { slot: 'LeftForeArm', ampX: 6.0, ampY: 0, ampZ: 0 },
    { slot: 'RightForeArm', ampX: 6.0, ampY: 0, ampZ: 0 },
  ];

  const rad = Math.PI / 180;
  for (const item of perturbSlots) {
    if (pins.some((p) => p.slot === item.slot)) continue;
    const bone = humanoidRig.getBone(item.slot);
    if (!bone) continue;

    bone.updateWorldMatrix(true, false);
    extractWorldRotationQuat(bone, _qWorldCur);
    _qRot.identity();
    if (item.ampY > 0) {
      _qStep.setFromAxisAngle(_charUp, randDeg(item.ampY) * rad);
      _qRot.premultiply(_qStep);
    }
    if (item.ampZ > 0) {
      _qStep.setFromAxisAngle(_charFwd, randDeg(item.ampZ) * rad);
      _qRot.premultiply(_qStep);
    }
    if (item.ampX > 0) {
      _qStep.setFromAxisAngle(_charLeft, randDeg(item.ampX) * rad);
      _qRot.premultiply(_qStep);
    }

    _qWorldTarget.copy(_qRot).multiply(_qWorldCur).normalize();
    if (bone.parent) {
      bone.parent.updateWorldMatrix(true, false);
      extractWorldRotationQuat(bone.parent, _qParentWorld);
      bone.quaternion.copy(_qParentWorld.invert()).multiply(_qWorldTarget).normalize();
    } else {
      bone.quaternion.copy(_qWorldTarget).normalize();
    }
    if (adapter && anatomicalLimits) {
      adapter.clampSlotInCanonicalFrame(item.slot, bone, humanoidRig.slots);
    }
  }

  // Project back through full-body solver so pins, floor contact, and balance hold cleanly
  const chestBone = humanoidRig.getBone('Spine2') ?? humanoidRig.getBone('Hips');
  if (chestBone) {
    chestBone.getWorldPosition(_vPos);
    const leftStep = createFootStepState();
    const rightStep = createFootStepState();
    for (let pass = 0; pass < 3; pass++) {
      solveAutoposeFrame({
        runtime,
        settings: { ...settings, allowStepping: false },
        anatomicalLimits,
        drag: {
          draggedSlot: chestBone === humanoidRig.getBone('Hips') ? 'Hips' : 'Spine2',
          targetWorldPos: _vPos,
          targetWorldQuat: null,
          useOrientation: false,
          mirrorSlot: null,
          mirrorTargetWorldPos: _vPos,
          limbOnly: false,
        },
        pins,
        stayCloseRef,
        leftStep,
        rightStep,
        deltaTimeSec: 1 / 60,
      });
    }
  }

  if (settings.floorContact) enforceFloorContact(runtime);
  runtime.rootGroup.updateMatrixWorld(true);
}

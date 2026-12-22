import * as THREE from 'three';
import { computeCharacterForwardWorld, enforceFloorContact, solveTwoBoneIK } from '../../core/ik';
import { extractWorldRotationQuat } from '../../core/rigAdapter';
import type {
  AutoposeSettings,
  CharacterRuntime,
  HumanoidRig,
} from '../../core/types';

/**
 * Canonical ordered body chain slots solved by Autopose.
 * Finger and toe phalanx/toe tip bones are NEVER touched by the solver
 * so finger controllers & hand presets stay completely independent.
 */
export const AUTOPOSE_BODY_SLOTS = [
  'Hips', // 0
  'Spine', // 1
  'Spine1', // 2
  'Spine2', // 3
  'Neck', // 4
  'Head', // 5
  'LeftShoulder', // 6
  'LeftArm', // 7
  'LeftForeArm', // 8
  'LeftHand', // 9
  'RightShoulder', // 10
  'RightArm', // 11
  'RightForeArm', // 12
  'RightHand', // 13
  'LeftUpLeg', // 14
  'LeftLeg', // 15
  'LeftFoot', // 16
  'RightUpLeg', // 17
  'RightLeg', // 18
  'RightFoot', // 19
] as const;

export type AutoposeBodySlot = (typeof AUTOPOSE_BODY_SLOTS)[number];

const SLOT_COUNT = AUTOPOSE_BODY_SLOTS.length; // 20
const MAX_DOFS = 3 + SLOT_COUNT * 3; // 3 Hips trans + 60 rot = 63
const MAX_PIN_ROWS = 28;
const MAX_TASK_ROWS = 44;
const MAX_ITERATIONS = 8;

type StiffnessRegion = 'hips' | 'spine' | 'shoulders' | 'neckHead' | 'arms' | 'legs';

const SLOT_REGION: readonly StiffnessRegion[] = [
  'hips', // 0 Hips
  'spine', // 1 Spine
  'spine', // 2 Spine1
  'spine', // 3 Spine2
  'neckHead', // 4 Neck
  'neckHead', // 5 Head
  'shoulders', // 6 LeftShoulder
  'arms', // 7 LeftArm
  'arms', // 8 LeftForeArm
  'arms', // 9 LeftHand
  'shoulders', // 10 RightShoulder
  'arms', // 11 RightArm
  'arms', // 12 RightForeArm
  'arms', // 13 RightHand
  'legs', // 14 LeftUpLeg
  'legs', // 15 LeftLeg
  'legs', // 16 LeftFoot
  'legs', // 17 RightUpLeg
  'legs', // 18 RightLeg
  'legs', // 19 RightFoot
];

const IS_HINGE_SLOT = new Uint8Array([
  0, 0, 0, 0, 0, 0,
  0, 0, 1, 0,
  0, 0, 1, 0,
  0, 1, 0,
  0, 1, 0,
]);

const COM_SLOT_MASS = new Float64Array([
  0.16, // Hips
  0.14, // Spine
  0.16, // Spine1
  0.16, // Spine2
  0.02, // Neck
  0.08, // Head
  0.015, // LeftShoulder
  0.03, // LeftArm
  0.02, // LeftForeArm
  0.008, // LeftHand
  0.015, // RightShoulder
  0.03, // RightArm
  0.02, // RightForeArm
  0.008, // RightHand
  0.06, // LeftUpLeg
  0.03, // LeftLeg
  0.012, // LeftFoot
  0.06, // RightUpLeg
  0.03, // RightLeg
  0.012, // RightFoot
]);

export interface PoseSnapshotBuffer {
  hipsPosition: THREE.Vector3;
  slotQuats: THREE.Quaternion[]; // length SLOT_COUNT
}

export function createPoseSnapshotBuffer(): PoseSnapshotBuffer {
  const slotQuats: THREE.Quaternion[] = [];
  for (let i = 0; i < SLOT_COUNT; i++) {
    slotQuats.push(new THREE.Quaternion());
  }
  return {
    hipsPosition: new THREE.Vector3(),
    slotQuats,
  };
}

export function capturePoseSnapshotBuffer(
  runtime: CharacterRuntime,
  out: PoseSnapshotBuffer
): void {
  const { humanoidRig } = runtime;
  const hips = humanoidRig.getBone('Hips');
  if (hips) out.hipsPosition.copy(hips.position);
  for (let i = 0; i < SLOT_COUNT; i++) {
    const b = humanoidRig.getBone(AUTOPOSE_BODY_SLOTS[i]);
    if (b) {
      out.slotQuats[i].copy(b.quaternion);
    } else {
      out.slotQuats[i].identity();
    }
  }
}

export function captureRestPoseSnapshotBuffer(
  runtime: CharacterRuntime,
  out: PoseSnapshotBuffer
): void {
  const { humanoidRig } = runtime;
  const hipsRest = humanoidRig.restPose.get('Hips');
  if (hipsRest) out.hipsPosition.copy(hipsRest.localPosition);
  for (let i = 0; i < SLOT_COUNT; i++) {
    const rp = humanoidRig.restPose.get(AUTOPOSE_BODY_SLOTS[i]);
    if (rp) {
      out.slotQuats[i].copy(rp.localQuaternion);
    } else {
      out.slotQuats[i].identity();
    }
  }
}

export function restorePoseSnapshotBuffer(
  runtime: CharacterRuntime,
  buf: PoseSnapshotBuffer
): void {
  const { humanoidRig } = runtime;
  const hips = humanoidRig.getBone('Hips');
  if (hips) hips.position.copy(buf.hipsPosition);
  for (let i = 0; i < SLOT_COUNT; i++) {
    const b = humanoidRig.getBone(AUTOPOSE_BODY_SLOTS[i]);
    if (b) b.quaternion.copy(buf.slotQuats[i]);
  }
  runtime.rootGroup.updateMatrixWorld(true);
}

export function captureFootRestLocalUp(
  runtime: CharacterRuntime,
  footSlot: 'LeftFoot' | 'RightFoot',
  out: THREE.Vector3
): boolean {
  const { humanoidRig } = runtime;
  const footBone = humanoidRig.getBone(footSlot);
  if (!footBone) return false;
  // Accumulate rest-pose world rotation from rootGroup -> ancestors -> footBone
  const qAcc = new THREE.Quaternion();
  const chain: THREE.Object3D[] = [];
  let cur: THREE.Object3D | null = footBone;
  while (cur) {
    chain.push(cur);
    if (cur === runtime.rootGroup) break;
    cur = cur.parent;
  }
  qAcc.identity();
  for (let i = chain.length - 1; i >= 0; i--) {
    const obj = chain[i];
    const slot = humanoidRig.boneToSlot.get(obj.name);
    const rp =
      humanoidRig.restPose.get(obj.name) ?? (slot ? humanoidRig.restPose.get(slot) : undefined);
    if (rp) {
      qAcc.multiply(rp.localQuaternion);
    } else {
      qAcc.multiply(obj.quaternion);
    }
  }
  qAcc.normalize().invert();
  out.set(0, 1, 0).applyQuaternion(qAcc).normalize();
  return out.lengthSq() > 0.5;
}

export interface FootStepState {
  stepping: boolean;
  progress: number; // 0..1
  cooldownSec: number;
  justLanded: boolean;
  isAutoPlanted: boolean;
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromQuat: THREE.Quaternion;
  toQuat: THREE.Quaternion;
  plantedPos: THREE.Vector3;
  plantedQuat: THREE.Quaternion;
  plantedValid: boolean;
  restLocalUp: THREE.Vector3;
  restLocalUpValid: boolean;
}

export function createFootStepState(): FootStepState {
  return {
    stepping: false,
    progress: 0,
    cooldownSec: 0,
    justLanded: false,
    isAutoPlanted: false,
    fromPos: new THREE.Vector3(),
    toPos: new THREE.Vector3(),
    fromQuat: new THREE.Quaternion(),
    toQuat: new THREE.Quaternion(),
    plantedPos: new THREE.Vector3(),
    plantedQuat: new THREE.Quaternion(),
    plantedValid: false,
    restLocalUp: new THREE.Vector3(0, 1, 0),
    restLocalUpValid: false,
  };
}

export interface AutoposePinTarget {
  slot: AutoposeBodySlot;
  position: THREE.Vector3;
  quaternion?: THREE.Quaternion;
  lockOrientation?: boolean;
}

export interface AutoposeDragState {
  draggedSlot: AutoposeBodySlot;
  targetWorldPos: THREE.Vector3;
  targetWorldQuat: THREE.Quaternion | null;
  useOrientation: boolean;
  mirrorSlot: AutoposeBodySlot | null;
  mirrorTargetWorldPos: THREE.Vector3;
  limbOnly: boolean;
}

export interface AutoposeSolveInput {
  runtime: CharacterRuntime;
  settings: AutoposeSettings;
  anatomicalLimits: boolean;
  drag: AutoposeDragState;
  pins: AutoposePinTarget[];
  stayCloseRef: PoseSnapshotBuffer;
  leftStep: FootStepState;
  rightStep: FootStepState;
  deltaTimeSec?: number;
}

export interface AutoposeSolveResult {
  iterationsRun: number;
  moved: boolean;
  balanced: boolean | null;
  dragResidualMeters: number;
  solveTimeMs: number;
}

// ============================================================================
// PRE-ALLOCATED SCRATCH WORKSPACE (Zero per-frame heap allocations inside solve)
// ============================================================================
const slotBonesScratch: (THREE.Bone | null)[] = new Array(SLOT_COUNT).fill(null);
const slotWorldPos: THREE.Vector3[] = Array.from({ length: SLOT_COUNT }, () => new THREE.Vector3());
const slotWorldQuat: THREE.Quaternion[] = Array.from(
  { length: SLOT_COUNT },
  () => new THREE.Quaternion()
);
const slotAncestorMask = new Int32Array(SLOT_COUNT);
const hingeWorldAxes: THREE.Vector3[] = Array.from({ length: SLOT_COUNT }, () => new THREE.Vector3());

// DOF layout scratch
const dofSlotIndex = new Int32Array(MAX_DOFS); // -1 for Hips translation, 0..19 for bone rotation
const dofAxisIndex = new Int32Array(MAX_DOFS); // 0=X, 1=Y, 2=Z

// Linear algebra matrices (flat row-major)
const J_pin = new Float64Array(MAX_PIN_ROWS * MAX_DOFS);
const e_pin = new Float64Array(MAX_PIN_ROWS);
const S_pin = new Float64Array(MAX_PIN_ROWS * MAX_PIN_ROWS);
const S_inv = new Float64Array(MAX_PIN_ROWS * MAX_PIN_ROWS);
const P_pin = new Float64Array(MAX_PIN_ROWS * MAX_DOFS);
const N_proj = new Float64Array(MAX_DOFS * MAX_DOFS);
const u_pin = new Float64Array(MAX_PIN_ROWS);
const dq_pin = new Float64Array(MAX_DOFS);

const J_task = new Float64Array(MAX_TASK_ROWS * MAX_DOFS);
const e_task = new Float64Array(MAX_TASK_ROWS);
const w_task = new Float64Array(MAX_TASK_ROWS);
const JN_task = new Float64Array(MAX_TASK_ROWS * MAX_DOFS);

const e_reg = new Float64Array(MAX_DOFS);
const w_reg = new Float64Array(MAX_DOFS);

const H_mat = new Float64Array(MAX_DOFS * MAX_DOFS);
const g_vec = new Float64Array(MAX_DOFS);
const L_mat = new Float64Array(MAX_DOFS * MAX_DOFS);
const z_vec = new Float64Array(MAX_DOFS);
const dq_total = new Float64Array(MAX_DOFS);

// Gauss-Jordan scratch for small <=28x28 pin system
const augPin = new Float64Array(MAX_PIN_ROWS * MAX_PIN_ROWS * 2);

// Support polygon / CoM scratch
const supPtsX = new Float64Array(16);
const pinColActive = new Uint8Array(MAX_DOFS);
const supPtsZ = new Float64Array(16);
const hullX = new Float64Array(16);
const hullZ = new Float64Array(16);
const supSortIdx = new Int32Array(16);
const comJacobian = new Float64Array(3 * MAX_DOFS);
const prevHipsPosScratch = new THREE.Vector3();
const prevSlotQuatsScratch: THREE.Quaternion[] = Array.from(
  { length: SLOT_COUNT },
  () => new THREE.Quaternion()
);

// Vector / Quat scratch objects
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vD = new THREE.Vector3();
const _ikLimitHitScratch = new Set<string>();
const _ikPoleScratch = new THREE.Vector3();
const _ikStepTargetScratch = new THREE.Vector3();
const _ikStepQuatScratch = new THREE.Quaternion();
const _comWorld = new THREE.Vector3();
const _fwdWorld = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);
const _axis = new THREE.Vector3();

const POLE_CHECKS: ReadonlyArray<{
  proxIdx: number;
  midIdx: number;
  distIdx: number;
  poleSign: number;
}> = [
  { proxIdx: 7, midIdx: 8, distIdx: 9, poleSign: -1 }, // Left elbow backward
  { proxIdx: 11, midIdx: 12, distIdx: 13, poleSign: -1 }, // Right elbow backward
  { proxIdx: 14, midIdx: 15, distIdx: 16, poleSign: 1 }, // Left knee forward
  { proxIdx: 17, midIdx: 18, distIdx: 19, poleSign: 1 }, // Right knee forward
];

const SELF_COLLISION_PAIRS: ReadonlyArray<{ a: number; b: number; minR: number }> = [
  { a: 9, b: 3, minR: 0.19 }, // LeftHand vs Spine2/Chest
  { a: 9, b: 5, minR: 0.17 }, // LeftHand vs Head
  { a: 9, b: 0, minR: 0.16 }, // LeftHand vs Hips
  { a: 13, b: 3, minR: 0.19 }, // RightHand vs Spine2/Chest
  { a: 13, b: 5, minR: 0.17 }, // RightHand vs Head
  { a: 13, b: 0, minR: 0.16 }, // RightHand vs Hips
  { a: 8, b: 3, minR: 0.16 }, // LeftForeArm vs Chest
  { a: 12, b: 3, minR: 0.16 }, // RightForeArm vs Chest
  { a: 9, b: 13, minR: 0.11 }, // LeftHand vs RightHand
  { a: 16, b: 19, minR: 0.11 }, // LeftFoot vs RightFoot
];
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qC = new THREE.Quaternion();
const _qErr = new THREE.Quaternion();

const SLOT_INDEX_MAP = new Map<string, number>();
for (let i = 0; i < SLOT_COUNT; i++) {
  SLOT_INDEX_MAP.set(AUTOPOSE_BODY_SLOTS[i], i);
}

export function getAutoposeSlotIndex(slot: string): number {
  return SLOT_INDEX_MAP.get(slot) ?? -1;
}

/**
 * Populates runtime slot pointers and bitwise ancestor masks (zero heap alloc).
 */
function prepareChainLayout(humanoidRig: HumanoidRig, allowHipsTranslation: boolean): number {
  for (let i = 0; i < SLOT_COUNT; i++) {
    slotBonesScratch[i] = humanoidRig.getBone(AUTOPOSE_BODY_SLOTS[i]) ?? null;
    slotAncestorMask[i] = 0;
  }

  for (let i = 0; i < SLOT_COUNT; i++) {
    const b = slotBonesScratch[i];
    if (!b) continue;
    let mask = 1 << i;
    let cur: THREE.Object3D | null = b.parent;
    while (cur) {
      for (let j = 0; j < SLOT_COUNT; j++) {
        if (slotBonesScratch[j] === cur) {
          mask |= 1 << j;
          break;
        }
      }
      cur = cur.parent;
    }
    slotAncestorMask[i] = mask;
  }

  let numDofs = 0;
  if (allowHipsTranslation && slotBonesScratch[0]) {
    dofSlotIndex[0] = -1;
    dofAxisIndex[0] = 0;
    dofSlotIndex[1] = -1;
    dofAxisIndex[1] = 1;
    dofSlotIndex[2] = -1;
    dofAxisIndex[2] = 2;
    numDofs = 3;
  }

  for (let s = 0; s < SLOT_COUNT; s++) {
    if (!slotBonesScratch[s]) continue;
    if (IS_HINGE_SLOT[s]) {
      dofSlotIndex[numDofs] = s;
      dofAxisIndex[numDofs] = 3; // 1-DOF hinge around hingeWorldAxes[s]
      numDofs++;
    } else {
      for (let ax = 0; ax < 3; ax++) {
        dofSlotIndex[numDofs] = s;
        dofAxisIndex[numDofs] = ax;
        numDofs++;
      }
    }
  }
  return numDofs;
}

function updateSlotWorldTransforms(runtime: CharacterRuntime): void {
  runtime.rootGroup.updateMatrixWorld(true);
  const adapter = runtime.humanoidRig.rigAdapter;
  for (let i = 0; i < SLOT_COUNT; i++) {
    const b = slotBonesScratch[i];
    if (!b) continue;
    b.getWorldPosition(slotWorldPos[i]);
    extractWorldRotationQuat(b, slotWorldQuat[i]);
    if (IS_HINGE_SLOT[i] && adapter) {
      const frame = adapter.getSlotFrame(AUTOPOSE_BODY_SLOTS[i]);
      if (frame?.hingeAxisLocal) {
        hingeWorldAxes[i].copy(frame.hingeAxisLocal).applyQuaternion(slotWorldQuat[i]).normalize();
      } else {
        hingeWorldAxes[i].set(1, 0, 0).applyQuaternion(slotWorldQuat[i]).normalize();
      }
    }
  }
}

/**
 * Computes Center of Mass position and its 3xD world position Jacobian.
 */
function computeComAndJacobian(numDofs: number): void {
  _comWorld.set(0, 0, 0);
  let totalMass = 0;
  for (let k = 0; k < 3 * numDofs; k++) comJacobian[k] = 0;

  for (let s = 0; s < SLOT_COUNT; s++) {
    if (!slotBonesScratch[s]) continue;
    const m = COM_SLOT_MASS[s];
    totalMass += m;
    _comWorld.addScaledVector(slotWorldPos[s], m);
  }
  if (totalMass <= 1e-6) return;
  const invMass = 1 / totalMass;
  _comWorld.multiplyScalar(invMass);

  for (let d = 0; d < numDofs; d++) {
    const dSlot = dofSlotIndex[d];
    const dAx = dofAxisIndex[d];
    if (dSlot < 0) {
      // Hips translation moves whole body 1:1 along world axis dAx
      comJacobian[dAx * numDofs + d] = 1.0;
      continue;
    }

    let jx = 0;
    let jy = 0;
    let jz = 0;
    const bit = 1 << dSlot;
    const px = slotWorldPos[dSlot].x;
    const py = slotWorldPos[dSlot].y;
    const pz = slotWorldPos[dSlot].z;

    const hx = dAx === 3 ? hingeWorldAxes[dSlot].x : 0;
    const hy = dAx === 3 ? hingeWorldAxes[dSlot].y : 0;
    const hz = dAx === 3 ? hingeWorldAxes[dSlot].z : 0;

    for (let s = 0; s < SLOT_COUNT; s++) {
      if (!slotBonesScratch[s]) continue;
      if ((slotAncestorMask[s] & bit) === 0 || s === dSlot) continue;
      const w = COM_SLOT_MASS[s] * invMass;
      const rx = slotWorldPos[s].x - px;
      const ry = slotWorldPos[s].y - py;
      const rz = slotWorldPos[s].z - pz;
      // axis x r
      if (dAx === 0) {
        jy -= rz * w;
        jz += ry * w;
      } else if (dAx === 1) {
        jx += rz * w;
        jz -= rx * w;
      } else if (dAx === 2) {
        jx -= ry * w;
        jy += rx * w;
      } else {
        jx += (hy * rz - hz * ry) * w;
        jy += (hz * rx - hx * rz) * w;
        jz += (hx * ry - hy * rx) * w;
      }
    }

    comJacobian[0 * numDofs + d] = jx;
    comJacobian[1 * numDofs + d] = jy;
    comJacobian[2 * numDofs + d] = jz;
  }
}

/**
 * Computes grounded convex support hull in X/Z plane using only feet near floor (zero allocation).
 * Returns hull vertex count.
 */
function computeGroundedSupportHullXZ(runtime: CharacterRuntime): number {
  const { humanoidRig, restFootClearance } = runtime;
  let ptCount = 0;

  const leftFoot = slotBonesScratch[16];
  const rightFoot = slotBonesScratch[19];
  const leftGrounded =
    leftFoot !== null &&
    slotWorldPos[16].y - restFootClearance.leftAnkleY <= 0.085;
  const rightGrounded =
    rightFoot !== null &&
    slotWorldPos[19].y - restFootClearance.rightAnkleY <= 0.085;

  // Fallback to whichever foot is lower if both feet are off ground
  let useLeft = leftGrounded;
  let useRight = rightGrounded;
  if (!useLeft && !useRight) {
    if (leftFoot && rightFoot) {
      const lClear = slotWorldPos[16].y - restFootClearance.leftAnkleY;
      const rClear = slotWorldPos[19].y - restFootClearance.rightAnkleY;
      useLeft = lClear <= rClear + 0.05;
      useRight = rClear <= lClear + 0.05;
    } else {
      useLeft = Boolean(leftFoot);
      useRight = Boolean(rightFoot);
    }
  }

  computeCharacterForwardWorld(runtime, _fwdWorld);

  const addFootQuad = (footIdx: number, toeSlot: string) => {
    const fPos = slotWorldPos[footIdx];
    const toeBone = humanoidRig.getBone(toeSlot);
    if (toeBone) {
      toeBone.getWorldPosition(_vA);
    } else {
      _vA.copy(fPos).addScaledVector(_fwdWorld, 0.12);
    }
    _vB.subVectors(_vA, fPos);
    _vB.y = 0;
    if (_vB.lengthSq() < 1e-6) _vB.set(0, 0, 1);
    _vB.normalize();
    const sideX = -_vB.z * 0.048;
    const sideZ = _vB.x * 0.048;

    supPtsX[ptCount] = fPos.x + sideX;
    supPtsZ[ptCount++] = fPos.z + sideZ;
    supPtsX[ptCount] = fPos.x - sideX;
    supPtsZ[ptCount++] = fPos.z - sideZ;
    supPtsX[ptCount] = _vA.x + sideX;
    supPtsZ[ptCount++] = _vA.z + sideZ;
    supPtsX[ptCount] = _vA.x - sideX;
    supPtsZ[ptCount++] = _vA.z - sideZ;
  };

  if (useLeft && leftFoot) addFootQuad(16, 'LeftToeBase');
  if (useRight && rightFoot) addFootQuad(19, 'RightToeBase');
  if (ptCount < 3) return 0;

  for (let i = 0; i < ptCount; i++) supSortIdx[i] = i;
  // Simple insertion sort on small N <= 8
  for (let i = 1; i < ptCount; i++) {
    const key = supSortIdx[i];
    let j = i - 1;
    while (
      j >= 0 &&
      (supPtsX[supSortIdx[j]] > supPtsX[key] ||
        (supPtsX[supSortIdx[j]] === supPtsX[key] && supPtsZ[supSortIdx[j]] > supPtsZ[key]))
    ) {
      supSortIdx[j + 1] = supSortIdx[j];
      j--;
    }
    supSortIdx[j + 1] = key;
  }

  // Monotone chain convex hull
  let k = 0;
  for (let i = 0; i < ptCount; i++) {
    const idx = supSortIdx[i];
    const px = supPtsX[idx];
    const pz = supPtsZ[idx];
    while (k >= 2) {
      const c =
        (hullX[k - 1] - hullX[k - 2]) * (pz - hullZ[k - 2]) -
        (hullZ[k - 1] - hullZ[k - 2]) * (px - hullX[k - 2]);
      if (c <= 0) k--;
      else break;
    }
    hullX[k] = px;
    hullZ[k] = pz;
    k++;
  }
  const lowerLen = k + 1;
  for (let i = ptCount - 2; i >= 0; i--) {
    const idx = supSortIdx[i];
    const px = supPtsX[idx];
    const pz = supPtsZ[idx];
    while (k >= lowerLen) {
      const c =
        (hullX[k - 1] - hullX[k - 2]) * (pz - hullZ[k - 2]) -
        (hullZ[k - 1] - hullZ[k - 2]) * (px - hullX[k - 2]);
      if (c <= 0) k--;
      else break;
    }
    hullX[k] = px;
    hullZ[k] = pz;
    k++;
  }
  return Math.max(0, k - 1);
}

/**
 * Checks if (x, z) is inside grounded hull; if outside, finds closest point inside hull.
 * Writes closest point into `_vD.x`, `_vD.z`. Returns true if balanced.
 */
function evaluateBalanceXZ(x: number, z: number, hullCount: number): boolean {
  if (hullCount < 3) return true;
  let inside = false;
  for (let i = 0, j = hullCount - 1; i < hullCount; j = i++) {
    const xi = hullX[i];
    const zi = hullZ[i];
    const xj = hullX[j];
    const zj = hullZ[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi) {
      inside = !inside;
    }
  }
  if (inside) {
    _vD.x = x;
    _vD.z = z;
    return true;
  }

  // Find closest point on hull perimeter + slight inward pull toward hull centroid
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < hullCount; i++) {
    cx += hullX[i];
    cz += hullZ[i];
  }
  cx /= hullCount;
  cz /= hullCount;

  let bestDistSq = Infinity;
  let bestX = cx;
  let bestZ = cz;
  for (let i = 0, j = hullCount - 1; i < hullCount; j = i++) {
    const ax = hullX[j];
    const az = hullZ[j];
    const bx = hullX[i];
    const bz = hullZ[i];
    const abx = bx - ax;
    const abz = bz - az;
    const lenSq = abx * abx + abz * abz;
    let t = 0;
    if (lenSq > 1e-9) {
      t = ((x - ax) * abx + (z - az) * abz) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }
    const px = ax + t * abx;
    const pz = az + t * abz;
    const dSq = (x - px) * (x - px) + (z - pz) * (z - pz);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestX = px;
      bestZ = pz;
    }
  }

  // Inset 1.5 cm toward hull centroid so CoM rests stably inside margin
  const toCx = cx - bestX;
  const toCz = cz - bestZ;
  const cDist = Math.hypot(toCx, toCz);
  if (cDist > 1e-5) {
    const inset = Math.min(0.018, cDist * 0.35) / cDist;
    bestX += toCx * inset;
    bestZ += toCz * inset;
  }

  _vD.x = bestX;
  _vD.z = bestZ;
  return false;
}

/**
 * Adds 3 analytical position rows for world point attached to `slotIdx` moving toward `targetPos`.
 */
function addPositionRows(
  mat: Float64Array,
  rhs: Float64Array,
  weights: Float64Array | null,
  rowOffset: number,
  maxRows: number,
  numDofs: number,
  slotIdx: number,
  curPosX: number,
  curPosY: number,
  curPosZ: number,
  targetX: number,
  targetY: number,
  targetZ: number,
  rowWeight: number
): number {
  if (rowOffset + 3 > maxRows || slotIdx < 0 || !slotBonesScratch[slotIdx]) return rowOffset;
  const r0 = rowOffset;
  const r1 = rowOffset + 1;
  const r2 = rowOffset + 2;

  rhs[r0] = targetX - curPosX;
  rhs[r1] = targetY - curPosY;
  rhs[r2] = targetZ - curPosZ;
  if (weights) {
    weights[r0] = rowWeight;
    weights[r1] = rowWeight;
    weights[r2] = rowWeight;
  }

  const ancMask = slotAncestorMask[slotIdx];
  const base0 = r0 * numDofs;
  const base1 = r1 * numDofs;
  const base2 = r2 * numDofs;

  for (let d = 0; d < numDofs; d++) {
    const dSlot = dofSlotIndex[d];
    const dAx = dofAxisIndex[d];
    if (dSlot < 0) {
      mat[base0 + d] = dAx === 0 ? 1 : 0;
      mat[base1 + d] = dAx === 1 ? 1 : 0;
      mat[base2 + d] = dAx === 2 ? 1 : 0;
      continue;
    }

    if ((ancMask & (1 << dSlot)) === 0 || dSlot === slotIdx) {
      mat[base0 + d] = 0;
      mat[base1 + d] = 0;
      mat[base2 + d] = 0;
      continue;
    }

    const rx = curPosX - slotWorldPos[dSlot].x;
    const ry = curPosY - slotWorldPos[dSlot].y;
    const rz = curPosZ - slotWorldPos[dSlot].z;
    if (dAx === 0) {
      mat[base0 + d] = 0;
      mat[base1 + d] = -rz;
      mat[base2 + d] = ry;
    } else if (dAx === 1) {
      mat[base0 + d] = rz;
      mat[base1 + d] = 0;
      mat[base2 + d] = -rx;
    } else if (dAx === 2) {
      mat[base0 + d] = -ry;
      mat[base1 + d] = rx;
      mat[base2 + d] = 0;
    } else {
      const h = hingeWorldAxes[dSlot];
      mat[base0 + d] = h.y * rz - h.z * ry;
      mat[base1 + d] = h.z * rx - h.x * rz;
      mat[base2 + d] = h.x * ry - h.y * rx;
    }
  }
  return rowOffset + 3;
}

/**
 * Adds a single world-Y row keeping `slotIdx` at `targetY` (used for unilateral floor contact).
 */
function addWorldYRow(
  mat: Float64Array,
  rhs: Float64Array,
  weights: Float64Array | null,
  rowOffset: number,
  maxRows: number,
  numDofs: number,
  slotIdx: number,
  curPosY: number,
  targetY: number,
  rowWeight: number
): number {
  if (rowOffset + 1 > maxRows || slotIdx < 0 || !slotBonesScratch[slotIdx]) return rowOffset;
  const r0 = rowOffset;
  rhs[r0] = targetY - curPosY;
  if (weights) weights[r0] = rowWeight;

  const ancMask = slotAncestorMask[slotIdx];
  const base0 = r0 * numDofs;
  for (let d = 0; d < numDofs; d++) {
    const dSlot = dofSlotIndex[d];
    const dAx = dofAxisIndex[d];
    if (dSlot < 0) {
      mat[base0 + d] = dAx === 1 ? 1 : 0;
      continue;
    }
    if ((ancMask & (1 << dSlot)) === 0 || dSlot === slotIdx) {
      mat[base0 + d] = 0;
      continue;
    }
    const rx = slotWorldPos[slotIdx].x - slotWorldPos[dSlot].x;
    const rz = slotWorldPos[slotIdx].z - slotWorldPos[dSlot].z;
    if (dAx === 0) {
      mat[base0 + d] = -rz;
    } else if (dAx === 1) {
      mat[base0 + d] = 0;
    } else if (dAx === 2) {
      mat[base0 + d] = rx;
    } else {
      const h = hingeWorldAxes[dSlot];
      mat[base0 + d] = h.z * rx - h.x * rz;
    }
  }
  return rowOffset + 1;
}

/**
 * Adds 3 analytical angular orientation rows aligning `slotIdx` toward `targetWorldQuat`.
 */
function addOrientationRows(
  mat: Float64Array,
  rhs: Float64Array,
  weights: Float64Array | null,
  rowOffset: number,
  maxRows: number,
  numDofs: number,
  slotIdx: number,
  targetWorldQuat: THREE.Quaternion,
  rowWeight: number
): number {
  if (rowOffset + 3 > maxRows || slotIdx < 0 || !slotBonesScratch[slotIdx]) return rowOffset;
  _qErr.copy(targetWorldQuat).multiply(_qA.copy(slotWorldQuat[slotIdx]).invert()).normalize();
  if (_qErr.w < 0) _qErr.set(-_qErr.x, -_qErr.y, -_qErr.z, -_qErr.w);
  const sinHalf = Math.hypot(_qErr.x, _qErr.y, _qErr.z);
  let ex = 0;
  let ey = 0;
  let ez = 0;
  if (sinHalf > 1e-6) {
    const ang = 2 * Math.atan2(sinHalf, Math.max(-1, Math.min(1, _qErr.w)));
    const scale = ang / sinHalf;
    ex = _qErr.x * scale;
    ey = _qErr.y * scale;
    ez = _qErr.z * scale;
  }

  const r0 = rowOffset;
  const r1 = rowOffset + 1;
  const r2 = rowOffset + 2;
  rhs[r0] = ex;
  rhs[r1] = ey;
  rhs[r2] = ez;
  if (weights) {
    weights[r0] = rowWeight;
    weights[r1] = rowWeight;
    weights[r2] = rowWeight;
  }

  const ancMask = slotAncestorMask[slotIdx];
  const base0 = r0 * numDofs;
  const base1 = r1 * numDofs;
  const base2 = r2 * numDofs;
  for (let d = 0; d < numDofs; d++) {
    const dSlot = dofSlotIndex[d];
    const dAx = dofAxisIndex[d];
    if (dSlot < 0 || (ancMask & (1 << dSlot)) === 0) {
      mat[base0 + d] = 0;
      mat[base1 + d] = 0;
      mat[base2 + d] = 0;
      continue;
    }
    if (dAx === 3) {
      const h = hingeWorldAxes[dSlot];
      mat[base0 + d] = h.x;
      mat[base1 + d] = h.y;
      mat[base2 + d] = h.z;
    } else {
      mat[base0 + d] = dAx === 0 ? 1 : 0;
      mat[base1 + d] = dAx === 1 ? 1 : 0;
      mat[base2 + d] = dAx === 2 ? 1 : 0;
    }
  }
  return rowOffset + 3;
}

/**
 * Inverts symmetric PD matrix `A_in` (size `n x n` with stride `n`) into `A_inv_out` via Gauss-Jordan.
 * Uses only `augPin` pre-allocated scratch buffer (n <= MAX_PIN_ROWS).
 */
function invertSmallSymmetricPD(
  A_in: Float64Array,
  A_inv_out: Float64Array,
  n: number
): boolean {
  const stride = 2 * n;
  for (let r = 0; r < n; r++) {
    const rowOff = r * stride;
    for (let c = 0; c < n; c++) {
      augPin[rowOff + c] = A_in[r * n + c];
      augPin[rowOff + n + c] = r === c ? 1 : 0;
    }
  }

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(augPin[col * stride + col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(augPin[r * stride + col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-12) return false;
    if (pivotRow !== col) {
      const rA = col * stride;
      const rB = pivotRow * stride;
      for (let c = 0; c < stride; c++) {
        const tmp = augPin[rA + c];
        augPin[rA + c] = augPin[rB + c];
        augPin[rB + c] = tmp;
      }
    }
    const diag = augPin[col * stride + col];
    const invDiag = 1 / diag;
    const cOff = col * stride;
    for (let c = 0; c < stride; c++) augPin[cOff + c] *= invDiag;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = augPin[r * stride + col];
      if (Math.abs(factor) < 1e-14) continue;
      const rOff = r * stride;
      for (let c = 0; c < stride; c++) {
        augPin[rOff + c] -= factor * augPin[cOff + c];
      }
    }
  }

  for (let r = 0; r < n; r++) {
    const srcOff = r * stride + n;
    const dstOff = r * n;
    for (let c = 0; c < n; c++) {
      A_inv_out[dstOff + c] = augPin[srcOff + c];
    }
  }
  return true;
}

/**
 * Solves SPD linear system `H * x = g` via Cholesky decomposition `H = L * L^T` (zero heap alloc).
 */
function solveCholeskySPD(
  H: Float64Array,
  g: Float64Array,
  x: Float64Array,
  n: number
): boolean {
  for (let i = 0; i < n * n; i++) L_mat[i] = 0;

  for (let i = 0; i < n; i++) {
    const iOff = i * n;
    for (let j = 0; j <= i; j++) {
      const jOff = j * n;
      let sum = H[iOff + j];
      for (let k = 0; k < j; k++) {
        sum -= L_mat[iOff + k] * L_mat[jOff + k];
      }
      if (i === j) {
        if (sum <= 1e-12) sum = 1e-12;
        L_mat[iOff + j] = Math.sqrt(sum);
      } else {
        L_mat[iOff + j] = sum / L_mat[jOff + j];
      }
    }
  }

  // Forward substitution L * y = g (store y in x)
  for (let i = 0; i < n; i++) {
    const iOff = i * n;
    let sum = g[i];
    for (let k = 0; k < i; k++) {
      sum -= L_mat[iOff + k] * x[k];
    }
    x[i] = sum / L_mat[iOff + i];
  }

  // Back substitution L^T * x = y
  for (let i = n - 1; i >= 0; i--) {
    let sum = x[i];
    for (let k = i + 1; k < n; k++) {
      sum -= L_mat[k * n + i] * x[k];
    }
    x[i] = sum / L_mat[i * n + i];
  }
  return true;
}

function slotRelatedToDragged(candidateSlot: number, draggedSlot: number): boolean {
  if (candidateSlot === draggedSlot) return true;
  // Arm slots: LeftShoulder(6)..LeftHand(9), RightShoulder(10)..RightHand(13)
  if (draggedSlot >= 6 && draggedSlot <= 9 && candidateSlot >= 6 && candidateSlot <= 9) return true;
  if (draggedSlot >= 10 && draggedSlot <= 13 && candidateSlot >= 10 && candidateSlot <= 13) return true;
  // Leg slots: LeftUpLeg(14)..LeftFoot(16), RightUpLeg(17)..RightFoot(19)
  if (draggedSlot >= 14 && draggedSlot <= 16 && candidateSlot >= 14 && candidateSlot <= 16) return true;
  if (draggedSlot >= 17 && draggedSlot <= 19 && candidateSlot >= 17 && candidateSlot <= 19) return true;
  return false;
}

/**
 * Computes a stable world forward direction projected onto XZ so torso twist/tilt never flips pole planes.
 */
function computeStableHorizontalForwardWorld(
  runtime: CharacterRuntime,
  out: THREE.Vector3
): THREE.Vector3 {
  const adapter = runtime.humanoidRig.rigAdapter;
  if (adapter) {
    out.copy(adapter.restForwardWorld);
    out.y = 0;
    if (out.lengthSq() > 1e-6) {
      out.normalize();
      // Rotate softly by Hips yaw relative to rest pose so stepping faces where pelvis turns
      if (slotBonesScratch[0]) {
        const hipsRest = runtime.humanoidRig.restPose.get('Hips');
        if (hipsRest) {
          _vC.copy(out);
          // Compare current vs rest Hips forward on XZ using Hips world yaw delta via charLeft
          _qA.copy(slotWorldQuat[0]);
          const hipsParent = slotBonesScratch[0]!.parent;
          if (hipsParent) {
            extractWorldRotationQuat(hipsParent, _qB);
            _qC.copy(_qB).multiply(hipsRest.localQuaternion).normalize();
          } else {
            _qC.copy(hipsRest.localQuaternion);
          }
          _qErr.copy(_qA).multiply(_qC.invert()).normalize();
          _vC.applyQuaternion(_qErr);
          _vC.y = 0;
          if (_vC.lengthSq() > 1e-4) {
            return out.copy(_vC.normalize());
          }
        }
      }
      return out;
    }
  }
  computeCharacterForwardWorld(runtime, out);
  out.y = 0;
  if (out.lengthSq() > 1e-6) return out.normalize();
  return out.set(0, 0, 1);
}

/**
 * Levels a foot world quaternion so its rest-pose sole-up axis aligns with world Up (0,1,0),
 * removing pitch & roll tilt while preserving natural yaw on ANY rig (Mannequin, Mixamo, VRM, GLB).
 */
function computeFlatFootWorldQuat(
  curFootWorldQuat: THREE.Quaternion,
  step: FootStepState,
  out: THREE.Quaternion
): THREE.Quaternion {
  if (!step.restLocalUpValid) {
    return out.copy(curFootWorldQuat);
  }
  _vD.copy(step.restLocalUp).applyQuaternion(curFootWorldQuat).normalize();
  if (_vD.y > 0.9999) {
    return out.copy(curFootWorldQuat);
  }
  if (_vD.y < -0.9999) {
    // Inverted foot edge case: flip upright around forward/X
    _axis.set(1, 0, 0);
    _qA.setFromAxisAngle(_axis, Math.PI);
    return out.copy(_qA).multiply(curFootWorldQuat).normalize();
  }
  _qA.setFromUnitVectors(_vD, _worldUp);
  return out.copy(_qA).multiply(curFootWorldQuat).normalize();
}

/**
 * Evaluates and advances foot stepping when `allowStepping` is enabled.
 * Only auto-planted feet (never explicit user pins) may step, with cooldown,
 * single-foot-at-a-time gating, grounded hip projection, and non-crossing stance clearance.
 */
function updateSteppingForFoot(
  footIdx: 16 | 19,
  hipIdx: 14 | 17,
  otherHipIdx: 14 | 17,
  upperLimbKey: 'leftLeg' | 'rightLeg',
  otherLimbKey: 'leftLeg' | 'rightLeg',
  step: FootStepState,
  otherStep: FootStepState,
  runtime: CharacterRuntime,
  draggedSlot: AutoposeBodySlot,
  dt: number
): void {
  step.justLanded = false;
  if (step.cooldownSec > 0) {
    step.cooldownSec = Math.max(0, step.cooldownSec - dt);
  }

  const footSlot = AUTOPOSE_BODY_SLOTS[footIdx];
  if (
    !step.isAutoPlanted ||
    draggedSlot === footSlot ||
    !slotBonesScratch[footIdx] ||
    !slotBonesScratch[hipIdx]
  ) {
    step.stepping = false;
    return;
  }

  const limb = runtime.humanoidRig.activeLimbLengths[upperLimbKey];
  const maxReach = Math.max(0.25, limb.upper + limb.lower);
  const ankleY =
    footIdx === 16 ? runtime.restFootClearance.leftAnkleY : runtime.restFootClearance.rightAnkleY;

  if (!step.plantedValid) {
    step.plantedPos.copy(slotWorldPos[footIdx]);
    step.plantedPos.y = Math.max(ankleY, step.plantedPos.y);
    computeFlatFootWorldQuat(slotWorldQuat[footIdx], step, step.plantedQuat);
    step.plantedValid = true;
  }

  if (step.stepping) {
    // Smooth ~0.30s stride duration with ease-in-out
    step.progress = Math.min(1, step.progress + Math.min(0.18, dt * 3.3));
    if (step.progress >= 1) {
      step.stepping = false;
      step.cooldownSec = 0.28;
      step.justLanded = true;
      step.plantedPos.copy(step.toPos);
      step.plantedPos.y = Math.max(ankleY, step.toPos.y);
      step.plantedQuat.copy(step.toQuat);
    }
    return;
  }

  // Keep at least one foot planted while the other takes a step, and respect landing cooldown
  if (otherStep.stepping || step.cooldownSec > 0) return;

  const dist = slotWorldPos[hipIdx].distanceTo(step.plantedPos);
  const horizDx = slotWorldPos[hipIdx].x - step.plantedPos.x;
  const horizDz = slotWorldPos[hipIdx].z - step.plantedPos.z;
  const horizHipOffset = Math.hypot(horizDx, horizDz);

  // If the other foot is even more overstretched and ready to step, let it step first
  if (otherStep.isAutoPlanted && otherStep.cooldownSec <= 0 && otherStep.plantedValid && slotBonesScratch[otherHipIdx]) {
    const otherLimb = runtime.humanoidRig.activeLimbLengths[otherLimbKey];
    const otherMaxReach = Math.max(0.25, otherLimb.upper + otherLimb.lower);
    const otherDistRatio = slotWorldPos[otherHipIdx].distanceTo(otherStep.plantedPos) / otherMaxReach;
    const myDistRatio = dist / maxReach;
    if (otherDistRatio > myDistRatio + 0.04) {
      return;
    }
  }

  // Only trigger a natural step when hips have actually shifted away from the foot (never at neutral rest stance!)
  const legTaut = horizHipOffset > 0.14 && dist > maxReach * 1.005;
  const overShifted = horizHipOffset > Math.max(0.24, maxReach * 0.30);
  if (!legTaut && !overShifted) return;

  computeStableHorizontalForwardWorld(runtime, _fwdWorld);
  _vA.crossVectors(_worldUp, _fwdWorld).normalize(); // character left
  if (_vA.lengthSq() < 1e-6) _vA.set(1, 0, 0);
  const sideSign = footIdx === 16 ? 1 : -1;

  // Base destination directly under the current hip with natural hip-width lateral stance
  const stanceHalfWidth = Math.max(0.085, Math.min(0.13, maxReach * 0.12));
  let toX = slotWorldPos[hipIdx].x + _vA.x * sideSign * stanceHalfWidth;
  let toZ = slotWorldPos[hipIdx].z + _vA.z * sideSign * stanceHalfWidth;

  // Modest stride lead along horizontal hip displacement (never chasing an airborne hand/head target!)
  if (horizHipOffset > 0.05) {
    const lead = Math.min(0.12, (horizHipOffset - 0.04) * 0.48);
    const invH = 1 / horizHipOffset;
    toX += horizDx * invH * lead;
    toZ += horizDz * invH * lead;
  }

  // Clamp maximum single stride length relative to planted position (<= ~30cm human step)
  const maxStride = Math.max(0.22, Math.min(0.32, maxReach * 0.36));
  const sDx = toX - step.plantedPos.x;
  const sDz = toZ - step.plantedPos.z;
  const sLen = Math.hypot(sDx, sDz);
  if (sLen < 0.06) return; // Don't trigger micro-shuffling steps
  if (sLen > maxStride) {
    const scale = maxStride / sLen;
    toX = step.plantedPos.x + sDx * scale;
    toZ = step.plantedPos.z + sDz * scale;
  }

  // Prevent crossing over the other planted foot
  if (otherStep.plantedValid) {
    const relX = toX - otherStep.plantedPos.x;
    const relZ = toZ - otherStep.plantedPos.z;
    const lateralSep = (relX * _vA.x + relZ * _vA.z) * sideSign;
    const minLateralSep = 0.095;
    if (lateralSep < minLateralSep) {
      const push = minLateralSep - lateralSep;
      toX += _vA.x * sideSign * push;
      toZ += _vA.z * sideSign * push;
    }
  }

  step.stepping = true;
  step.progress = 0.04;
  step.fromPos.copy(step.plantedPos);
  step.fromQuat.copy(slotWorldQuat[footIdx]);
  step.toPos.set(toX, ankleY, toZ);
  computeFlatFootWorldQuat(slotWorldQuat[footIdx], step, step.toQuat);
}

/**
 * Full-body Damped Least Squares Jacobian solver with Null-Space pin projection.
 * Strict priority order:
 *  1. Pinned joints (hard equality constraints via null-space projection)
 *  2. Dragged target (+ mirrored drag if enabled + stepping foot target)
 *  3. Anatomical joint limits (canonical frame clamping + hinge protection after every iter)
 *  4. Floor contact (lowest sole >= Y=0 when enabled)
 *  5. Balance assist (CoM X/Z over grounded support polygon when enabled)
 *  6. Soft pull toward stay-close pose weighted by region stiffness + natural bias
 */
export function solveAutoposeFrame(input: AutoposeSolveInput): AutoposeSolveResult {
  const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const {
    runtime,
    settings,
    anatomicalLimits,
    drag,
    pins,
    stayCloseRef,
    leftStep,
    rightStep,
  } = input;
  const dt = input.deltaTimeSec ?? 1 / 60;
  const { humanoidRig } = runtime;
  const adapter = humanoidRig.rigAdapter;

  // Snapshot initial pose to detect whether anything moved
  const hipsBone = humanoidRig.getBone('Hips');
  if (hipsBone) prevHipsPosScratch.copy(hipsBone.position);

  const draggedIdx = getAutoposeSlotIndex(drag.draggedSlot);
  if (draggedIdx < 0) {
    return {
      iterationsRun: 0,
      moved: false,
      balanced: null,
      dragResidualMeters: 0,
      solveTimeMs: 0,
    };
  }

  // If Limb-Only is active on an extremity, freeze Hips translation & trunk
  const isExtremityDrag = draggedIdx >= 6;
  const allowHipsTrans = !(drag.limbOnly && isExtremityDrag);
  const numDofs = prepareChainLayout(humanoidRig, allowHipsTrans);
  for (let i = 0; i < SLOT_COUNT; i++) {
    const b = slotBonesScratch[i];
    if (b) prevSlotQuatsScratch[i].copy(b.quaternion);
  }
  updateSlotWorldTransforms(runtime);

  // Advance foot stepping state machine if Allow Stepping is active
  if (settings.allowStepping && settings.plantFeet && !drag.limbOnly) {
    updateSteppingForFoot(
      16,
      14,
      17,
      'leftLeg',
      'rightLeg',
      leftStep,
      rightStep,
      runtime,
      drag.draggedSlot,
      dt
    );
    updateSteppingForFoot(
      19,
      17,
      14,
      'rightLeg',
      'leftLeg',
      rightStep,
      leftStep,
      runtime,
      drag.draggedSlot,
      dt
    );
  } else {
    leftStep.stepping = false;
    leftStep.justLanded = false;
    rightStep.stepping = false;
    rightStep.justLanded = false;
  }

  const followNorm = Math.max(0, Math.min(1, settings.bodyFollow / 100));
  const followFactor = 0.12 + (1 - followNorm) * 2.6;
  const natBias = Math.max(0, Math.min(1, settings.naturalBias / 100));
  const balStrength = settings.balanceAssist ? Math.max(0, Math.min(1, settings.balanceStrength / 100)) : 0;

  // When dragging Hips directly with pinned legs, smoothly move Hips toward target clamped within
  // leg reach sphere first, then let solveTwoBoneIK bend the pinned legs cleanly after the DLS pass!
  // This completely eliminates straight-leg vertical singularities and sideways knee buckling.
  const isHipsDirectDrag = draggedIdx === 0 && allowHipsTrans && hipsBone && hipsBone.parent;
  if (isHipsDirectDrag) {
    let targetX = drag.targetWorldPos.x;
    let targetY = drag.targetWorldPos.y;
    let targetZ = drag.targetWorldPos.z;
    if (settings.floorContact && targetY < 0.22) targetY = 0.22;

    // Clamp Hips smoothly inside the reach sphere of every currently pinned (non-stepping) foot
    for (let p = 0; p < pins.length; p++) {
      const pin = pins[p];
      if (pin.slot !== 'LeftFoot' && pin.slot !== 'RightFoot') continue;
      if (pin.slot === 'LeftFoot' && leftStep.stepping) continue;
      if (pin.slot === 'RightFoot' && rightStep.stepping) continue;
      const isLeft = pin.slot === 'LeftFoot';
      const hipIdx = isLeft ? 14 : 17;
      const limbKey = isLeft ? 'leftLeg' : 'rightLeg';
      if (!slotBonesScratch[hipIdx]) continue;
      const limbLen = humanoidRig.activeLimbLengths[limbKey];
      const maxLeg = Math.max(0.25, limbLen.upper + limbLen.lower) * 0.996;
      // Offset from Hips center to this hip socket
      const sockOffX = slotWorldPos[hipIdx].x - slotWorldPos[0].x;
      const sockOffY = slotWorldPos[hipIdx].y - slotWorldPos[0].y;
      const sockOffZ = slotWorldPos[hipIdx].z - slotWorldPos[0].z;
      const sx = targetX + sockOffX - pin.position.x;
      const sy = targetY + sockOffY - pin.position.y;
      const sz = targetZ + sockOffZ - pin.position.z;
      const dist = Math.hypot(sx, sy, sz);
      if (dist > maxLeg && !settings.allowStepping) {
        const s = maxLeg / dist;
        targetX = pin.position.x + sx * s - sockOffX;
        targetY = pin.position.y + sy * s - sockOffY;
        targetZ = pin.position.z + sz * s - sockOffZ;
      }
    }

    // Smooth single-frame lerp toward clamped target
    const stepDx = targetX - slotWorldPos[0].x;
    const stepDy = targetY - slotWorldPos[0].y;
    const stepDz = targetZ - slotWorldPos[0].z;
    const stepDist = Math.hypot(stepDx, stepDy, stepDz);
    const maxHipsFrameStep = 0.085;
    const k = stepDist > maxHipsFrameStep ? maxHipsFrameStep / stepDist : 1.0;
    _vA.set(
      slotWorldPos[0].x + stepDx * k,
      slotWorldPos[0].y + stepDy * k,
      slotWorldPos[0].z + stepDz * k
    );
    hipsBone!.parent!.worldToLocal(_vA);
    hipsBone!.position.copy(_vA);
    updateSlotWorldTransforms(runtime);
  }

  let iterationsRun = 0;
  let lastResidual = Infinity;
  let balancedResult: boolean | null = null;

  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    iterationsRun++;
    updateSlotWorldTransforms(runtime);

    // ------------------------------------------------------------------
    // 1. HARD PINNED ROWS (Null-Space High Priority)
    // ------------------------------------------------------------------
    let pinRows = 0;
    for (let p = 0; p < pins.length; p++) {
      const pin = pins[p];
      if (pin.slot === drag.draggedSlot) continue;
      if (drag.mirrorSlot && pin.slot === drag.mirrorSlot) continue;
      if (pin.slot === 'LeftFoot' && leftStep.stepping) continue;
      if (pin.slot === 'RightFoot' && rightStep.stepping) continue;
      // On direct Hips drags, legs are solved exactly by solveTwoBoneIK after this loop
      // so skip straight-leg foot pins inside DLS (prevents singularity push-back & jitter!)
      if (isHipsDirectDrag && (pin.slot === 'LeftFoot' || pin.slot === 'RightFoot')) continue;

      const pIdx = getAutoposeSlotIndex(pin.slot);
      if (pIdx < 0 || !slotBonesScratch[pIdx]) continue;
      pinRows = addPositionRows(
        J_pin,
        e_pin,
        null,
        pinRows,
        MAX_PIN_ROWS,
        numDofs,
        pIdx,
        slotWorldPos[pIdx].x,
        slotWorldPos[pIdx].y,
        slotWorldPos[pIdx].z,
        pin.position.x,
        pin.position.y,
        pin.position.z,
        1.0
      );
      if (pin.lockOrientation && pin.quaternion) {
        pinRows = addOrientationRows(
          J_pin,
          e_pin,
          null,
          pinRows,
          MAX_PIN_ROWS,
          numDofs,
          pIdx,
          pin.quaternion,
          1.0
        );
      }
    }

    // Limb-only override: pin proximal root of grabbed limb so only grabbed limb bends
    if (drag.limbOnly && isExtremityDrag) {
      let rootPinSlot: AutoposeBodySlot = 'Hips';
      if (draggedIdx >= 6 && draggedIdx <= 9) {
        rootPinSlot = slotBonesScratch[6] ? 'LeftShoulder' : 'Spine2';
      } else if (draggedIdx >= 10 && draggedIdx <= 13) {
        rootPinSlot = slotBonesScratch[10] ? 'RightShoulder' : 'Spine2';
      }
      const rootIdx = getAutoposeSlotIndex(rootPinSlot);
      if (rootIdx >= 0 && slotBonesScratch[rootIdx] && rootIdx !== draggedIdx) {
        pinRows = addPositionRows(
          J_pin,
          e_pin,
          null,
          pinRows,
          MAX_PIN_ROWS,
          numDofs,
          rootIdx,
          slotWorldPos[rootIdx].x,
          slotWorldPos[rootIdx].y,
          slotWorldPos[rootIdx].z,
          slotWorldPos[rootIdx].x,
          slotWorldPos[rootIdx].y,
          slotWorldPos[rootIdx].z,
          1.0
        );
        pinRows = addOrientationRows(
          J_pin,
          e_pin,
          null,
          pinRows,
          MAX_PIN_ROWS,
          numDofs,
          rootIdx,
          slotWorldQuat[rootIdx],
          1.0
        );
      }
    }

    // Build dq_pin and null-space projection N_proj = I - J_pin^+ J_pin
    // Strongly regularized pinDamp (1.5e-3) avoids violent pseudoinverse spikes near full leg extension
    for (let d = 0; d < numDofs; d++) pinColActive[d] = 0;
    let maxPinErr = 0;
    if (pinRows > 0) {
      for (let r = 0; r < pinRows; r++) {
        const ae = Math.abs(e_pin[r]);
        if (ae > maxPinErr) maxPinErr = ae;
        const rOff = r * numDofs;
        for (let d = 0; d < numDofs; d++) {
          if (Math.abs(J_pin[rOff + d]) > 1e-9) pinColActive[d] = 1;
        }
      }
      const pinDamp = 1.5e-3;
      for (let r = 0; r < pinRows; r++) {
        const rOff = r * numDofs;
        for (let c = r; c < pinRows; c++) {
          const cOff = c * numDofs;
          let dot = 0;
          for (let d = 0; d < numDofs; d++) {
            if (pinColActive[d]) dot += J_pin[rOff + d] * J_pin[cOff + d];
          }
          if (r === c) dot += pinDamp;
          S_pin[r * pinRows + c] = dot;
          S_pin[c * pinRows + r] = dot;
        }
      }

      if (invertSmallSymmetricPD(S_pin, S_inv, pinRows)) {
        // u_pin = S_inv * e_pin
        for (let r = 0; r < pinRows; r++) {
          let sum = 0;
          const rOff = r * pinRows;
          for (let c = 0; c < pinRows; c++) sum += S_inv[rOff + c] * e_pin[c];
          u_pin[r] = sum;
        }
        // dq_pin = J_pin^T * u_pin
        let maxPinTrans = 0;
        let maxPinRot = 0;
        for (let d = 0; d < numDofs; d++) {
          if (!pinColActive[d]) {
            dq_pin[d] = 0;
            continue;
          }
          let sum = 0;
          for (let r = 0; r < pinRows; r++) sum += J_pin[r * numDofs + d] * u_pin[r];
          const val = Number.isFinite(sum) ? sum : 0;
          dq_pin[d] = val;
          const av = Math.abs(val);
          if (dofSlotIndex[d] < 0) {
            if (av > maxPinTrans) maxPinTrans = av;
          } else {
            if (av > maxPinRot) maxPinRot = av;
          }
        }
        // Bound dq_pin magnitude so unsolvable pin conflicts never eject the body into the air
        const pTransScale = maxPinTrans > 0.036 ? 0.036 / maxPinTrans : 1.0;
        const pRotScale = maxPinRot > 0.085 ? 0.085 / maxPinRot : 1.0;
        if (pTransScale < 1.0 || pRotScale < 1.0) {
          for (let d = 0; d < numDofs; d++) {
            dq_pin[d] *= dofSlotIndex[d] < 0 ? pTransScale : pRotScale;
          }
        }
        // P_pin = S_inv * J_pin  (pinRows x numDofs)
        for (let r = 0; r < pinRows; r++) {
          const sOff = r * pinRows;
          const pOff = r * numDofs;
          for (let d = 0; d < numDofs; d++) {
            if (!pinColActive[d]) {
              P_pin[pOff + d] = 0;
              continue;
            }
            let sum = 0;
            for (let k = 0; k < pinRows; k++) sum += S_inv[sOff + k] * J_pin[k * numDofs + d];
            P_pin[pOff + d] = sum;
          }
        }
        // N_proj = I - J_pin^T * P_pin
        for (let a = 0; a < numDofs; a++) {
          if (!pinColActive[a]) {
            for (let b = a; b < numDofs; b++) {
              const val = a === b ? 1 : 0;
              N_proj[a * numDofs + b] = val;
              N_proj[b * numDofs + a] = val;
            }
            continue;
          }
          for (let b = a; b < numDofs; b++) {
            if (!pinColActive[b]) {
              N_proj[a * numDofs + b] = 0;
              N_proj[b * numDofs + a] = 0;
              continue;
            }
            let sum = 0;
            for (let r = 0; r < pinRows; r++) {
              sum += J_pin[r * numDofs + a] * P_pin[r * numDofs + b];
            }
            const val = (a === b ? 1 : 0) - sum;
            N_proj[a * numDofs + b] = val;
            N_proj[b * numDofs + a] = val;
          }
        }
      } else {
        pinRows = 0;
      }
    }

    if (pinRows === 0) {
      for (let d = 0; d < numDofs; d++) {
        dq_pin[d] = 0;
        pinColActive[d] = 0;
      }
    }

    // ------------------------------------------------------------------
    // 2. LOWER-PRIORITY TASKS (Dragged target, mirror, step, CoM, gaze, poles, collision)
    // ------------------------------------------------------------------
    let taskRows = 0;

    // 2a. Dragged position goal (clamp foot target Y above floor when floorContact is active)
    let goalX = drag.targetWorldPos.x;
    let goalY = drag.targetWorldPos.y;
    let goalZ = drag.targetWorldPos.z;
    if (settings.floorContact && (draggedIdx === 16 || draggedIdx === 19)) {
      const minFootY =
        draggedIdx === 16
          ? runtime.restFootClearance.leftAnkleY
          : runtime.restFootClearance.rightAnkleY;
      if (goalY < minFootY) goalY = minFootY;
    }

    const dragErrX = goalX - slotWorldPos[draggedIdx].x;
    const dragErrY = goalY - slotWorldPos[draggedIdx].y;
    const dragErrZ = goalZ - slotWorldPos[draggedIdx].z;
    lastResidual = Math.hypot(dragErrX, dragErrY, dragErrZ);

    taskRows = addPositionRows(
      J_task,
      e_task,
      w_task,
      taskRows,
      MAX_TASK_ROWS,
      numDofs,
      draggedIdx,
      slotWorldPos[draggedIdx].x,
      slotWorldPos[draggedIdx].y,
      slotWorldPos[draggedIdx].z,
      goalX,
      goalY,
      goalZ,
      1.0
    );

    if (drag.useOrientation && drag.targetWorldQuat) {
      taskRows = addOrientationRows(
        J_task,
        e_task,
        w_task,
        taskRows,
        MAX_TASK_ROWS,
        numDofs,
        draggedIdx,
        drag.targetWorldQuat,
        0.35
      );
    }

    // 2b. Mirror drag target
    if (settings.mirrorDrag && drag.mirrorSlot) {
      const mIdx = getAutoposeSlotIndex(drag.mirrorSlot);
      if (mIdx >= 0 && slotBonesScratch[mIdx] && mIdx !== draggedIdx) {
        let mGoalY = drag.mirrorTargetWorldPos.y;
        if (settings.floorContact && (mIdx === 16 || mIdx === 19)) {
          const minMY =
            mIdx === 16
              ? runtime.restFootClearance.leftAnkleY
              : runtime.restFootClearance.rightAnkleY;
          if (mGoalY < minMY) mGoalY = minMY;
        }
        taskRows = addPositionRows(
          J_task,
          e_task,
          w_task,
          taskRows,
          MAX_TASK_ROWS,
          numDofs,
          mIdx,
          slotWorldPos[mIdx].x,
          slotWorldPos[mIdx].y,
          slotWorldPos[mIdx].z,
          drag.mirrorTargetWorldPos.x,
          mGoalY,
          drag.mirrorTargetWorldPos.z,
          0.9
        );
      }
    }

    // 2c. Active stepping feet targets (smoothstep horizontal arc + flat-foot orientation slerp)
    if (leftStep.stepping && slotBonesScratch[16]) {
      const p = leftStep.progress;
      const u = p * p * (3 - 2 * p);
      const arcY = Math.sin(p * Math.PI) * 0.065;
      const tx = leftStep.fromPos.x + (leftStep.toPos.x - leftStep.fromPos.x) * u;
      const ty = leftStep.fromPos.y + (leftStep.toPos.y - leftStep.fromPos.y) * u + arcY;
      const tz = leftStep.fromPos.z + (leftStep.toPos.z - leftStep.fromPos.z) * u;
      taskRows = addPositionRows(
        J_task,
        e_task,
        w_task,
        taskRows,
        MAX_TASK_ROWS,
        numDofs,
        16,
        slotWorldPos[16].x,
        slotWorldPos[16].y,
        slotWorldPos[16].z,
        tx,
        ty,
        tz,
        0.95
      );
      _qC.copy(leftStep.fromQuat).slerp(leftStep.toQuat, u);
      taskRows = addOrientationRows(
        J_task,
        e_task,
        w_task,
        taskRows,
        MAX_TASK_ROWS,
        numDofs,
        16,
        _qC,
        0.38
      );
    }
    if (rightStep.stepping && slotBonesScratch[19]) {
      const p = rightStep.progress;
      const u = p * p * (3 - 2 * p);
      const arcY = Math.sin(p * Math.PI) * 0.065;
      const tx = rightStep.fromPos.x + (rightStep.toPos.x - rightStep.fromPos.x) * u;
      const ty = rightStep.fromPos.y + (rightStep.toPos.y - rightStep.fromPos.y) * u + arcY;
      const tz = rightStep.fromPos.z + (rightStep.toPos.z - rightStep.fromPos.z) * u;
      taskRows = addPositionRows(
        J_task,
        e_task,
        w_task,
        taskRows,
        MAX_TASK_ROWS,
        numDofs,
        19,
        slotWorldPos[19].x,
        slotWorldPos[19].y,
        slotWorldPos[19].z,
        tx,
        ty,
        tz,
        0.95
      );
      _qC.copy(rightStep.fromQuat).slerp(rightStep.toQuat, u);
      taskRows = addOrientationRows(
        J_task,
        e_task,
        w_task,
        taskRows,
        MAX_TASK_ROWS,
        numDofs,
        19,
        _qC,
        0.38
      );
    }

    // 2c-bis. Continuous soft unilateral floor contact + flat-foot leveling for unpinned feet
    // (Eliminates hard on/off floor chatter and stops ankles from standing vertically on toes/heels)
    if (settings.floorContact && !drag.limbOnly) {
      for (let fi = 0; fi < 2; fi++) {
        const fIdx = fi === 0 ? 16 : 19;
        const fSlot = fi === 0 ? 'LeftFoot' : 'RightFoot';
        const fStep = fi === 0 ? leftStep : rightStep;
        if (!slotBonesScratch[fIdx] || fStep.stepping) continue;
        let isFootPinned = false;
        for (let p = 0; p < pins.length; p++) {
          if (pins[p].slot === fSlot) {
            isFootPinned = true;
            break;
          }
        }
        const minAnkleY =
          fi === 0 ? runtime.restFootClearance.leftAnkleY : runtime.restFootClearance.rightAnkleY;
        const footClearance = slotWorldPos[fIdx].y - minAnkleY;
        if (!isHipsDirectDrag && !isFootPinned && draggedIdx !== fIdx && footClearance < 0.015) {
          // Smooth ramp weight (0 at +1.5cm, 0.85 at or below floor)
          const ramp = Math.max(0, Math.min(1, (0.015 - footClearance) / 0.02));
          const targetY = Math.max(minAnkleY, slotWorldPos[fIdx].y);
          taskRows = addWorldYRow(
            J_task,
            e_task,
            w_task,
            taskRows,
            MAX_TASK_ROWS,
            numDofs,
            fIdx,
            slotWorldPos[fIdx].y,
            footClearance < 0 ? minAnkleY : targetY,
            ramp * 0.85
          );
        }
        // Gently keep any grounded/dragged-low foot flat to the floor
        if (!isFootPinned && footClearance < 0.065) {
          const levelRamp = Math.max(0, Math.min(1, (0.065 - footClearance) / 0.06));
          computeFlatFootWorldQuat(slotWorldQuat[fIdx], fStep, _qC);
          taskRows = addOrientationRows(
            J_task,
            e_task,
            w_task,
            taskRows,
            MAX_TASK_ROWS,
            numDofs,
            fIdx,
            _qC,
            0.22 * levelRamp
          );
        }
      }
    }

    // 2d. Soft pole / bend-plane stability using stable horizontal forward so torso twists never snap knees
    computeStableHorizontalForwardWorld(runtime, _fwdWorld);
    for (let k = 0; k < POLE_CHECKS.length; k++) {
      const pc = POLE_CHECKS[k];
      if (!slotBonesScratch[pc.proxIdx] || !slotBonesScratch[pc.midIdx] || !slotBonesScratch[pc.distIdx]) {
        continue;
      }
      if (pc.midIdx === draggedIdx) continue;
      _vA.addVectors(slotWorldPos[pc.proxIdx], slotWorldPos[pc.distIdx]).multiplyScalar(0.5);
      _vB.subVectors(slotWorldPos[pc.midIdx], _vA);
      const alongFwd = _vB.dot(_fwdWorld) * pc.poleSign;
      if (alongFwd < 0.01) {
        const push = 0.022 - alongFwd;
        _vC.copy(slotWorldPos[pc.midIdx]).addScaledVector(_fwdWorld, push * pc.poleSign);
        taskRows = addPositionRows(
          J_task,
          e_task,
          w_task,
          taskRows,
          MAX_TASK_ROWS,
          numDofs,
          pc.midIdx,
          slotWorldPos[pc.midIdx].x,
          slotWorldPos[pc.midIdx].y,
          slotWorldPos[pc.midIdx].z,
          _vC.x,
          _vC.y,
          _vC.z,
          0.06
        );
      }
    }

    // 2e. Balance Assist (Center of Mass projected X/Z over grounded support polygon)
    // Softly suppressed along the user's drag direction for torso/head drags so pelvis never fights itself
    if (balStrength > 0.01 && !(drag.limbOnly && isExtremityDrag)) {
      computeComAndJacobian(numDofs);
      const hullLen = computeGroundedSupportHullXZ(runtime);
      const isBal = evaluateBalanceXZ(_comWorld.x, _comWorld.z, hullLen);
      balancedResult = isBal;
      if (!isBal && taskRows + 2 <= MAX_TASK_ROWS) {
        let bx = _vD.x - _comWorld.x;
        let bz = _vD.z - _comWorld.z;
        const isTrunkDrag = draggedIdx === 0 || draggedIdx === 3 || draggedIdx === 5;
        let bw = 0.34 * balStrength;
        if (isTrunkDrag) {
          // Project out component opposing direct Hips/Chest/Head drag so it never oscillates
          const dLen = Math.hypot(dragErrX, dragErrZ);
          if (dLen > 0.01) {
            const nx = dragErrX / dLen;
            const nz = dragErrZ / dLen;
            const dot = bx * nx + bz * nz;
            if (dot < 0) {
              bx -= nx * dot;
              bz -= nz * dot;
            }
          }
          bw *= 0.25;
        }
        if (Math.hypot(bx, bz) > 0.004 && bw > 0.01) {
          const rX = taskRows;
          const rZ = taskRows + 1;
          e_task[rX] = bx;
          e_task[rZ] = bz;
          w_task[rX] = bw;
          w_task[rZ] = bw;
          const baseX = rX * numDofs;
          const baseZ = rZ * numDofs;
          for (let d = 0; d < numDofs; d++) {
            J_task[baseX + d] = comJacobian[0 * numDofs + d];
            J_task[baseZ + d] = comJacobian[2 * numDofs + d];
          }
          taskRows += 2;
        }
      }
    } else {
      balancedResult = null;
    }

    // 2f. Look at dragged hand (Neck + Head gentle gaze)
    if (settings.lookAtDraggedHand && (draggedIdx >= 6 && draggedIdx <= 13) && slotBonesScratch[5]) {
      _vA.subVectors(drag.targetWorldPos, slotWorldPos[5]);
      const dist = _vA.length();
      if (dist > 0.12) {
        _vA.multiplyScalar(1 / dist);
        _vB.copy(humanoidRig.headLocalForward).applyQuaternion(slotWorldQuat[5]).normalize();
        const dot = _vB.dot(_vA);
        if (dot < 0.992) {
          _qA.setFromUnitVectors(_vB, _vA);
          _qB.copy(_qA).multiply(slotWorldQuat[5]);
          _qC.copy(slotWorldQuat[5]).slerp(_qB, 0.55);
          taskRows = addOrientationRows(
            J_task,
            e_task,
            w_task,
            taskRows,
            MAX_TASK_ROWS,
            numDofs,
            5,
            _qC,
            0.12
          );
        }
      }
    }

    // 2g. Self-collision repulsion capsules
    if (settings.selfCollision) {
      for (let i = 0; i < SELF_COLLISION_PAIRS.length; i++) {
        const pr = SELF_COLLISION_PAIRS[i];
        if (!slotBonesScratch[pr.a] || !slotBonesScratch[pr.b]) continue;
        _vA.subVectors(slotWorldPos[pr.a], slotWorldPos[pr.b]);
        const d = _vA.length();
        if (d < pr.minR) {
          if (d > 1e-5) _vA.multiplyScalar(1 / d);
          else _vA.set(0, 1, 0);
          const push = pr.minR - d;
          _vB.copy(slotWorldPos[pr.a]).addScaledVector(_vA, push);
          taskRows = addPositionRows(
            J_task,
            e_task,
            w_task,
            taskRows,
            MAX_TASK_ROWS,
            numDofs,
            pr.a,
            slotWorldPos[pr.a].x,
            slotWorldPos[pr.a].y,
            slotWorldPos[pr.a].z,
            _vB.x,
            _vB.y,
            _vB.z,
            0.35
          );
        }
      }
    }

    // ------------------------------------------------------------------
    // 3. SOFT STAY-CLOSE PULL + NATURAL BIAS (Regularization Prior in World Frame)
    // ------------------------------------------------------------------
    for (let d = 0; d < numDofs; d++) {
      e_reg[d] = 0;
      w_reg[d] = 0;
    }

    let dIdx = 0;
    if (allowHipsTrans && slotBonesScratch[0]) {
      const hipStiff = settings.regionStiffness.hips * followFactor * 0.45;
      // Compute target Hips world position corresponding to stayCloseRef.hipsPosition
      const hipsParent = slotBonesScratch[0]!.parent;
      _vA.copy(stayCloseRef.hipsPosition);
      if (hipsParent) {
        _vA.applyMatrix4(hipsParent.matrixWorld);
      }
      e_reg[0] = _vA.x - slotWorldPos[0].x;
      e_reg[1] = _vA.y - slotWorldPos[0].y;
      e_reg[2] = _vA.z - slotWorldPos[0].z;
      w_reg[0] = hipStiff;
      w_reg[1] = hipStiff * 1.15;
      w_reg[2] = hipStiff;
      dIdx = 3;
    }

    for (let s = 0; s < SLOT_COUNT; s++) {
      const b = slotBonesScratch[s];
      if (!b) continue;
      const reg = SLOT_REGION[s];
      let regStiff = settings.regionStiffness[reg] * followFactor;

      // Reduce resistance on the limb actually being pulled so it extends smoothly before rotating torso
      if (slotRelatedToDragged(s, draggedIdx)) {
        regStiff *= 0.25;
      }
      // Natural bias distributes spine compliance smoothly and encourages subtle chest/hips counter-balance
      if (natBias > 0 && reg === 'spine') {
        regStiff *= 1 - natBias * 0.28;
      }

      // Compute geodesic rotation vector from current local quat -> ref local quat, in world coords
      _qErr.copy(stayCloseRef.slotQuats[s]).multiply(_qA.copy(b.quaternion).invert()).normalize();
      if (_qErr.w < 0) _qErr.set(-_qErr.x, -_qErr.y, -_qErr.z, -_qErr.w);
      const sinHalf = Math.hypot(_qErr.x, _qErr.y, _qErr.z);
      _vA.set(0, 0, 0);
      if (sinHalf > 1e-6) {
        const ang = 2 * Math.atan2(sinHalf, Math.max(-1, Math.min(1, _qErr.w)));
        _vA.set(_qErr.x, _qErr.y, _qErr.z).multiplyScalar(ang / sinHalf);
        if (b.parent) {
          extractWorldRotationQuat(b.parent, _qB);
          _vA.applyQuaternion(_qB);
        }
      }

      // Natural bias: subtle counter-twist on Spine2 vs Hips yaw
      if (natBias > 0 && s === 3 && slotBonesScratch[0]) {
        // Check Hips yaw relative to ref
        _qErr.copy(slotBonesScratch[0]!.quaternion).multiply(_qA.copy(stayCloseRef.slotQuats[0]).invert()).normalize();
        if (_qErr.w < 0) _qErr.set(-_qErr.x, -_qErr.y, -_qErr.z, -_qErr.w);
        _vA.y -= _qErr.y * natBias * 0.36;
      }

      // When stepping is enabled, lighten leg stay-close pull so stepped feet never get dragged back
      if (settings.allowStepping && reg === 'legs') {
        regStiff *= 0.25;
      }

      const effW = Math.max(0.022, regStiff * 0.16);
      if (IS_HINGE_SLOT[s]) {
        e_reg[dIdx] = _vA.dot(hingeWorldAxes[s]);
        w_reg[dIdx] = Math.max(effW, 0.042);
        dIdx += 1;
      } else {
        e_reg[dIdx] = _vA.x;
        e_reg[dIdx + 1] = _vA.y;
        e_reg[dIdx + 2] = _vA.z;
        w_reg[dIdx] = effW;
        w_reg[dIdx + 1] = effW;
        w_reg[dIdx + 2] = effW;
        dIdx += 3;
      }
    }

    // ------------------------------------------------------------------
    // 4. ASSEMBLE NORMAL EQUATIONS IN NULL-SPACE (exploiting sparse pinColActive)
    // ------------------------------------------------------------------
    for (let r = 0; r < taskRows; r++) {
      const rOff = r * numDofs;
      for (let d = 0; d < numDofs; d++) {
        if (pinRows === 0 || !pinColActive[d]) {
          JN_task[rOff + d] = J_task[rOff + d];
          continue;
        }
        let sum = 0;
        for (let k = 0; k < numDofs; k++) {
          if (pinColActive[k]) sum += J_task[rOff + k] * N_proj[k * numDofs + d];
        }
        JN_task[rOff + d] = sum;
      }
    }

    // Overdamped Levenberg-Marquardt damping: responsive motion with zero underdamped ringing
    const presetDampBoost =
      settings.stiffnessPreset === 'loose'
        ? 0.02
        : settings.stiffnessPreset === 'natural'
          ? 0.01
          : 0.0;
    const baseDamp = 0.055 + presetDampBoost + Math.min(0.12, lastResidual * 0.08);
    for (let a = 0; a < numDofs; a++) {
      const aOff = a * numDofs;
      const aPin = pinRows > 0 && pinColActive[a] === 1;
      for (let b = a; b < numDofs; b++) {
        let sum = 0;
        for (let r = 0; r < taskRows; r++) {
          const jta = JN_task[r * numDofs + a];
          if (jta === 0) continue;
          const jtb = JN_task[r * numDofs + b];
          if (jtb === 0) continue;
          sum += jta * w_task[r] * jtb;
        }
        // Projected prior contribution N^T W_reg N (equals diagonal when either col is outside pinColActive)
        let regSum = 0;
        if (!aPin || pinColActive[b] === 0) {
          regSum = a === b ? w_reg[a] : 0;
        } else {
          for (let k = 0; k < numDofs; k++) {
            if (pinColActive[k]) regSum += N_proj[k * numDofs + a] * w_reg[k] * N_proj[k * numDofs + b];
          }
        }
        const total = sum + regSum + (a === b ? baseDamp : 0);
        H_mat[aOff + b] = total;
        H_mat[b * numDofs + a] = total;
      }

      let gSum = 0;
      for (let r = 0; r < taskRows; r++) {
        const jta = JN_task[r * numDofs + a];
        if (jta === 0) continue;
        let jPinDot = 0;
        if (pinRows > 0) {
          const rOff = r * numDofs;
          for (let k = 0; k < numDofs; k++) {
            if (pinColActive[k]) jPinDot += J_task[rOff + k] * dq_pin[k];
          }
        }
        gSum += jta * w_task[r] * (e_task[r] - jPinDot);
      }

      let regG = 0;
      if (!aPin) {
        regG = w_reg[a] * e_reg[a];
      } else {
        for (let k = 0; k < numDofs; k++) {
          if (pinColActive[k]) {
            regG += N_proj[k * numDofs + a] * w_reg[k] * (e_reg[k] - dq_pin[k]);
          }
        }
      }
      g_vec[a] = gSum + regG;
    }

    solveCholeskySPD(H_mat, g_vec, z_vec, numDofs);

    // dq_total = dq_pin + N_proj * z_vec
    let maxRotStep = 0;
    let maxTransStep = 0;
    for (let d = 0; d < numDofs; d++) {
      let nz = 0;
      if (pinRows === 0 || !pinColActive[d]) {
        nz = z_vec[d];
      } else {
        const dOff = d * numDofs;
        for (let k = 0; k < numDofs; k++) {
          if (pinColActive[k]) nz += N_proj[dOff + k] * z_vec[k];
        }
      }
      const val = dq_pin[d] + nz;
      dq_total[d] = Number.isFinite(val) ? val : 0;
      if (dofSlotIndex[d] < 0) {
        const av = Math.abs(dq_total[d]);
        if (av > maxTransStep) maxTransStep = av;
      } else {
        const av = Math.abs(dq_total[d]);
        if (av > maxRotStep) maxRotStep = av;
      }
    }

    // Clamp max per-iteration step strictly + gentle late-iter relaxation to prevent limit bounce
    const relax = iter >= 3 && lastResidual < 0.08 ? 0.82 : 0.92;
    const transScale = (maxTransStep > 0.042 ? 0.042 / maxTransStep : 1.0) * relax;
    const maxRotCap = leftStep.stepping || rightStep.stepping ? 0.068 : 0.095;
    const rotScale = (maxRotStep > maxRotCap ? maxRotCap / maxRotStep : 1.0) * relax;

    // ------------------------------------------------------------------
    // 5. APPLY INCREMENTS + HINGE PROTECTION + ANATOMICAL LIMITS
    // ------------------------------------------------------------------
    let applyIdx = 0;
    if (allowHipsTrans && hipsBone && hipsBone.parent) {
      if (!isHipsDirectDrag) {
        const dx = dq_total[0] * transScale;
        const dy = dq_total[1] * transScale;
        const dz = dq_total[2] * transScale;
        if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > 1e-7) {
          _vA.set(
            slotWorldPos[0].x + dx,
            slotWorldPos[0].y + dy,
            slotWorldPos[0].z + dz
          );
          hipsBone.parent.worldToLocal(_vA);
          hipsBone.position.copy(_vA);
        }
      }
      applyIdx = 3;
    }

    for (let s = 0; s < SLOT_COUNT; s++) {
      const b = slotBonesScratch[s];
      if (!b) continue;
      if (IS_HINGE_SLOT[s]) {
        const rawAng = dq_total[applyIdx] * rotScale;
        applyIdx += 1;
        const clampedAng = Math.max(-0.11, Math.min(0.11, rawAng));
        if (Math.abs(clampedAng) > 1e-6) {
          _qA.setFromAxisAngle(hingeWorldAxes[s], clampedAng);
          extractWorldRotationQuat(b, _qB);
          _qB.premultiply(_qA).normalize();
          if (b.parent) {
            extractWorldRotationQuat(b.parent, _qC);
            b.quaternion.copy(_qC.invert()).multiply(_qB).normalize();
          } else {
            b.quaternion.copy(_qB);
          }
          if (adapter) {
            adapter.clampSlotInCanonicalFrame(AUTOPOSE_BODY_SLOTS[s], b);
          }
        }
      } else {
        const wx = dq_total[applyIdx] * rotScale;
        const wy = dq_total[applyIdx + 1] * rotScale;
        const wz = dq_total[applyIdx + 2] * rotScale;
        applyIdx += 3;

        const ang = Math.hypot(wx, wy, wz);
        if (ang > 1e-6) {
          _axis.set(wx / ang, wy / ang, wz / ang);
          const clampedAng = Math.min(0.11, ang);
          _qA.setFromAxisAngle(_axis, clampedAng);
          extractWorldRotationQuat(b, _qB);
          _qB.premultiply(_qA).normalize();
          if (b.parent) {
            extractWorldRotationQuat(b.parent, _qC);
            b.quaternion.copy(_qC.invert()).multiply(_qB).normalize();
          } else {
            b.quaternion.copy(_qB);
          }

          if (adapter && anatomicalLimits) {
            adapter.clampSlotInCanonicalFrame(AUTOPOSE_BODY_SLOTS[s], b);
          }
        }
      }
    }

    // Early exit once both pins and dragged target are cleanly converged
    if (
      iter >= 2 &&
      maxRotStep < 0.0025 &&
      maxTransStep < 0.0012 &&
      lastResidual < 0.003 &&
      maxPinErr < 0.0015
    ) {
      break;
    }
  }

  // Floor contact pass before IK only for non-Hips drags (direct Hips drags run floor contact AFTER solveTwoBoneIK!)
  if (!isHipsDirectDrag && settings.floorContact && !drag.limbOnly) {
    enforceFloorContact(runtime);
  }

  // Exact, zero-jitter 2-bone IK solve on pinned legs and stepping legs (reuses core solveTwoBoneIK!)
  // Eliminates straight-leg singularities, sideways knee buckling, and pin snap-back completely.
  if (!drag.limbOnly) {
    updateSlotWorldTransforms(runtime);
    computeStableHorizontalForwardWorld(runtime, _fwdWorld);
    _ikLimitHitScratch.clear();

    const solveLegIK = (
      isLeft: boolean,
      targetPos: THREE.Vector3,
      targetQuat: THREE.Quaternion | null
    ) => {
      const hipIdx = isLeft ? 14 : 17;
      const kneeIdx = isLeft ? 15 : 18;
      const footIdx = isLeft ? 16 : 19;
      const hipBone = slotBonesScratch[hipIdx];
      const kneeBone = slotBonesScratch[kneeIdx];
      const footBone = slotBonesScratch[footIdx];
      if (!hipBone || !kneeBone || !footBone) return;
      const limbKey = isLeft ? 'leftLeg' : 'rightLeg';
      const limbLen = humanoidRig.activeLimbLengths[limbKey];
      const slots: [string, string, string] = isLeft
        ? ['LeftUpLeg', 'LeftLeg', 'LeftFoot']
        : ['RightUpLeg', 'RightLeg', 'RightFoot'];
      // Stable forward knee pole aligned to midpoint of hip & foot along stable horizontal forward
      _ikPoleScratch
        .addVectors(slotWorldPos[hipIdx], targetPos)
        .multiplyScalar(0.5)
        .addScaledVector(_fwdWorld, 0.72);
      solveTwoBoneIK(
        hipBone,
        kneeBone,
        footBone,
        limbLen.upper,
        limbLen.lower,
        targetPos,
        _ikPoleScratch,
        targetQuat,
        1.0,
        anatomicalLimits,
        slots,
        runtime,
        _ikLimitHitScratch
      );
    };

    if (leftStep.stepping && draggedIdx !== 16) {
      const p = leftStep.progress;
      const u = p * p * (3 - 2 * p);
      const arcY = Math.sin(p * Math.PI) * 0.065;
      _ikStepTargetScratch.set(
        leftStep.fromPos.x + (leftStep.toPos.x - leftStep.fromPos.x) * u,
        leftStep.fromPos.y + (leftStep.toPos.y - leftStep.fromPos.y) * u + arcY,
        leftStep.fromPos.z + (leftStep.toPos.z - leftStep.fromPos.z) * u
      );
      _ikStepQuatScratch.copy(leftStep.fromQuat).slerp(leftStep.toQuat, u);
      solveLegIK(true, _ikStepTargetScratch, _ikStepQuatScratch);
    }
    if (rightStep.stepping && draggedIdx !== 19) {
      const p = rightStep.progress;
      const u = p * p * (3 - 2 * p);
      const arcY = Math.sin(p * Math.PI) * 0.065;
      _ikStepTargetScratch.set(
        rightStep.fromPos.x + (rightStep.toPos.x - rightStep.fromPos.x) * u,
        rightStep.fromPos.y + (rightStep.toPos.y - rightStep.fromPos.y) * u + arcY,
        rightStep.fromPos.z + (rightStep.toPos.z - rightStep.fromPos.z) * u
      );
      _ikStepQuatScratch.copy(rightStep.fromQuat).slerp(rightStep.toQuat, u);
      solveLegIK(false, _ikStepTargetScratch, _ikStepQuatScratch);
    }

    for (let p = 0; p < pins.length; p++) {
      const pin = pins[p];
      if (pin.slot !== 'LeftFoot' && pin.slot !== 'RightFoot') continue;
      if (pin.slot === drag.draggedSlot) continue;
      if (drag.mirrorSlot && pin.slot === drag.mirrorSlot) continue;
      if (pin.slot === 'LeftFoot' && leftStep.stepping) continue;
      if (pin.slot === 'RightFoot' && rightStep.stepping) continue;
      solveLegIK(
        pin.slot === 'LeftFoot',
        pin.position,
        pin.lockOrientation && pin.quaternion ? pin.quaternion : null
      );
    }

    // Even when Plant Feet is OFF, keep feet touching the floor bent naturally on direct Hips drags
    if (isHipsDirectDrag && settings.floorContact) {
      for (let fi = 0; fi < 2; fi++) {
        const isLeft = fi === 0;
        const fSlot = isLeft ? 'LeftFoot' : 'RightFoot';
        const fIdx = isLeft ? 16 : 19;
        const fStep = isLeft ? leftStep : rightStep;
        if (!slotBonesScratch[fIdx] || fStep.stepping) continue;
        let pinned = false;
        for (let p = 0; p < pins.length; p++) {
          if (pins[p].slot === fSlot) {
            pinned = true;
            break;
          }
        }
        if (pinned) continue;
        const minAnkleY = isLeft
          ? runtime.restFootClearance.leftAnkleY
          : runtime.restFootClearance.rightAnkleY;
        const fPos = slotWorldPos[fIdx];
        if (fPos.y - minAnkleY <= 0.05) {
          _ikStepTargetScratch.set(fPos.x, minAnkleY, fPos.z);
          computeFlatFootWorldQuat(slotWorldQuat[fIdx], fStep, _ikStepQuatScratch);
          solveLegIK(isLeft, _ikStepTargetScratch, _ikStepQuatScratch);
        }
      }
    }
  }

  // Gentle bounded pin lock polish (non-foot pins only; feet are locked cleanly by solveTwoBoneIK above)
  if (pins.length > 0 && !isHipsDirectDrag) {
    for (let polish = 0; polish < 2; polish++) {
      updateSlotWorldTransforms(runtime);
      let pinRows = 0;
      let maxErr = 0;
      for (let p = 0; p < pins.length; p++) {
        const pin = pins[p];
        if (pin.slot === 'LeftFoot' || pin.slot === 'RightFoot') continue;
        if (pin.slot === drag.draggedSlot) continue;
        if (drag.mirrorSlot && pin.slot === drag.mirrorSlot) continue;
        const pIdx = getAutoposeSlotIndex(pin.slot);
        if (pIdx < 0 || !slotBonesScratch[pIdx]) continue;
        const dx = pin.position.x - slotWorldPos[pIdx].x;
        const dy = pin.position.y - slotWorldPos[pIdx].y;
        const dz = pin.position.z - slotWorldPos[pIdx].z;
        const err = Math.hypot(dx, dy, dz);
        maxErr = Math.max(maxErr, err);
        pinRows = addPositionRows(
          J_pin,
          e_pin,
          null,
          pinRows,
          MAX_PIN_ROWS,
          numDofs,
          pIdx,
          slotWorldPos[pIdx].x,
          slotWorldPos[pIdx].y,
          slotWorldPos[pIdx].z,
          pin.position.x,
          pin.position.y,
          pin.position.z,
          1.0
        );
        if (pin.lockOrientation && pin.quaternion) {
          pinRows = addOrientationRows(
            J_pin,
            e_pin,
            null,
            pinRows,
            MAX_PIN_ROWS,
            numDofs,
            pIdx,
            pin.quaternion,
            0.75
          );
        }
      }
      if (pinRows === 0 || maxErr < 0.0012) break;
      for (let r = 0; r < pinRows; r++) {
        const rOff = r * numDofs;
        for (let c = r; c < pinRows; c++) {
          const cOff = c * numDofs;
          let dot = 0;
          for (let d = 0; d < numDofs; d++) dot += J_pin[rOff + d] * J_pin[cOff + d];
          if (r === c) dot += 2.5e-3;
          S_pin[r * pinRows + c] = dot;
          S_pin[c * pinRows + r] = dot;
        }
      }
      if (!invertSmallSymmetricPD(S_pin, S_inv, pinRows)) break;
      for (let r = 0; r < pinRows; r++) {
        let sum = 0;
        const rOff = r * pinRows;
        for (let c = 0; c < pinRows; c++) sum += S_inv[rOff + c] * e_pin[c];
        u_pin[r] = sum;
      }
      let maxPTrans = 0;
      let maxPRot = 0;
      for (let d = 0; d < numDofs; d++) {
        let sum = 0;
        for (let r = 0; r < pinRows; r++) sum += J_pin[r * numDofs + d] * u_pin[r];
        const val = Number.isFinite(sum) ? sum : 0;
        dq_pin[d] = val;
        const av = Math.abs(val);
        if (dofSlotIndex[d] < 0) {
          if (av > maxPTrans) maxPTrans = av;
        } else {
          if (av > maxPRot) maxPRot = av;
        }
      }
      const pTScale = maxPTrans > 0.018 ? 0.018 / maxPTrans : 1.0;
      const pRScale = maxPRot > 0.045 ? 0.045 / maxPRot : 1.0;

      let pIdxApply = 0;
      if (allowHipsTrans && hipsBone && hipsBone.parent) {
        _vA.set(
          slotWorldPos[0].x + dq_pin[0] * pTScale,
          slotWorldPos[0].y + dq_pin[1] * pTScale,
          slotWorldPos[0].z + dq_pin[2] * pTScale
        );
        hipsBone.parent.worldToLocal(_vA);
        hipsBone.position.copy(_vA);
        pIdxApply = 3;
      }
      for (let s = 0; s < SLOT_COUNT; s++) {
        const b = slotBonesScratch[s];
        if (!b) continue;
        if (IS_HINGE_SLOT[s]) {
          const ang = Math.max(-0.045, Math.min(0.045, dq_pin[pIdxApply] * pRScale));
          pIdxApply += 1;
          if (Math.abs(ang) > 1e-6) {
            _qA.setFromAxisAngle(hingeWorldAxes[s], ang);
            extractWorldRotationQuat(b, _qB);
            _qB.premultiply(_qA).normalize();
            if (b.parent) {
              extractWorldRotationQuat(b.parent, _qC);
              b.quaternion.copy(_qC.invert()).multiply(_qB).normalize();
            } else {
              b.quaternion.copy(_qB);
            }
            if (adapter) adapter.clampSlotInCanonicalFrame(AUTOPOSE_BODY_SLOTS[s], b);
          }
        } else {
          const wx = dq_pin[pIdxApply] * pRScale;
          const wy = dq_pin[pIdxApply + 1] * pRScale;
          const wz = dq_pin[pIdxApply + 2] * pRScale;
          pIdxApply += 3;
          const ang = Math.hypot(wx, wy, wz);
          if (ang > 1e-6) {
            _axis.set(wx / ang, wy / ang, wz / ang);
            _qA.setFromAxisAngle(_axis, Math.min(0.045, ang));
            extractWorldRotationQuat(b, _qB);
            _qB.premultiply(_qA).normalize();
            if (b.parent) {
              extractWorldRotationQuat(b.parent, _qC);
              b.quaternion.copy(_qC.invert()).multiply(_qB).normalize();
            } else {
              b.quaternion.copy(_qB);
            }
            if (adapter && anatomicalLimits) {
              adapter.clampSlotInCanonicalFrame(AUTOPOSE_BODY_SLOTS[s], b);
            }
          }
        }
      }
    }
  }

  // Final floor contact pass so soles never sink below Y = 0
  if (settings.floorContact && !drag.limbOnly) {
    enforceFloorContact(runtime);
  }

  updateSlotWorldTransforms(runtime);
  const finalErr = _vA.subVectors(drag.targetWorldPos, slotWorldPos[draggedIdx]).length();

  let moved = false;
  if (hipsBone && hipsBone.position.distanceToSquared(prevHipsPosScratch) > 1e-10) {
    moved = true;
  } else {
    for (let i = 0; i < SLOT_COUNT; i++) {
      const b = slotBonesScratch[i];
      if (b && Math.abs(b.quaternion.dot(prevSlotQuatsScratch[i])) < 0.9999995) {
        moved = true;
        break;
      }
    }
  }

  const tEnd = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    iterationsRun,
    moved,
    balanced: balancedResult,
    dragResidualMeters: finalErr,
    solveTimeMs: tEnd - tStart,
  };
}

/**
 * Helper for SceneManager visual overlay sync (outside per-frame solver allocation ban).
 * Returns closed-ready convex hull points in world XZ on y = 0.004 using grounded feet.
 */
export function getGroundedSupportPolygonPoints(runtime: CharacterRuntime): THREE.Vector3[] {
  prepareChainLayout(runtime.humanoidRig, true);
  updateSlotWorldTransforms(runtime);
  const count = computeGroundedSupportHullXZ(runtime);
  if (count < 3) return [];
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < count; i++) {
    out.push(new THREE.Vector3(hullX[i], 0.004, hullZ[i]));
  }
  return out;
}


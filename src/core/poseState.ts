import * as THREE from 'three';
import { ALL_MIXAMO_SLOTS, type MixamoSlot } from './rigSchema';
import type { CharacterData, CharacterRuntime } from './types';

export const CANONICAL_SLOT_COUNT = ALL_MIXAMO_SLOTS.length; // 52

const SLOT_TO_INDEX_MAP = new Map<string, number>();
for (let i = 0; i < CANONICAL_SLOT_COUNT; i++) {
  SLOT_TO_INDEX_MAP.set(ALL_MIXAMO_SLOTS[i], i);
}

/**
 * Returns the canonical slot index (0..51) for a Mixamo slot name, or -1 if unknown.
 */
export function getCanonicalSlotIndex(slot: string): number {
  return SLOT_TO_INDEX_MAP.get(slot) ?? -1;
}

/**
 * Core 20 body slots used for jitter displacement monitoring.
 */
export const JITTER_MONITOR_SLOTS: readonly MixamoSlot[] = [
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

/**
 * Single source of truth for a character's pose.
 * Stores canonical local bone rotations + hips local position + root transform.
 * Widgets and IK targets are NEVER stored here and NEVER feed back into it.
 */
export interface PoseState {
  rootPosition: THREE.Vector3;
  rootQuaternion: THREE.Quaternion;
  hipsPosition: THREE.Vector3;
  /** Packed local quaternions [x, y, z, w] for all 52 canonical slots */
  localQuats: Float64Array;
  /** 1 if the slot exists on the active runtime, 0 otherwise */
  presentMask: Uint8Array;
  /**
   * Local quaternions for any non-canonical bones present on an imported rig.
   * Allocated lazily only when needed; untouched during normal canonical solves.
   */
  extraBoneQuats: Map<string, [number, number, number, number]> | null;
}

/**
 * Allocates a reusable identity PoseState buffer (call outside the per-frame loop).
 */
export function createPoseState(): PoseState {
  const localQuats = new Float64Array(CANONICAL_SLOT_COUNT * 4);
  for (let i = 0; i < CANONICAL_SLOT_COUNT; i++) {
    localQuats[i * 4 + 3] = 1;
  }
  return {
    rootPosition: new THREE.Vector3(),
    rootQuaternion: new THREE.Quaternion(),
    hipsPosition: new THREE.Vector3(),
    localQuats,
    presentMask: new Uint8Array(CANONICAL_SLOT_COUNT),
    extraBoneQuats: null,
  };
}

/**
 * Returns true if quaternion components are finite and non-degenerate.
 */
export function isQuaternionFinite(q: THREE.Quaternion): boolean {
  return (
    Number.isFinite(q.x) &&
    Number.isFinite(q.y) &&
    Number.isFinite(q.z) &&
    Number.isFinite(q.w) &&
    q.lengthSq() > 1e-12
  );
}

/**
 * Flips `q` in-place to the hemisphere closest to `ref` (dot(q, ref) >= 0) so
 * quaternions never snap across the q / -q double cover.
 */
export function ensureQuaternionHemisphere(
  q: THREE.Quaternion,
  refX: number,
  refY: number,
  refZ: number,
  refW: number
): THREE.Quaternion {
  const dot = q.x * refX + q.y * refY + q.z * refZ + q.w * refW;
  if (dot < 0) {
    q.x = -q.x;
    q.y = -q.y;
    q.z = -q.z;
    q.w = -q.w;
  }
  return q;
}

/**
 * Copies `src` into `dst` with zero heap allocations (copies extraBoneQuats only if present).
 */
export function copyPoseState(src: PoseState, dst: PoseState): void {
  dst.rootPosition.copy(src.rootPosition);
  dst.rootQuaternion.copy(src.rootQuaternion);
  dst.hipsPosition.copy(src.hipsPosition);
  dst.localQuats.set(src.localQuats);
  dst.presentMask.set(src.presentMask);
  if (src.extraBoneQuats && src.extraBoneQuats.size > 0) {
    if (!dst.extraBoneQuats) {
      dst.extraBoneQuats = new Map();
    } else {
      dst.extraBoneQuats.clear();
    }
    for (const [k, v] of src.extraBoneQuats) {
      dst.extraBoneQuats.set(k, [v[0], v[1], v[2], v[3]]);
    }
  } else if (dst.extraBoneQuats) {
    dst.extraBoneQuats.clear();
  }
}

/**
 * Captures the live skeleton's canonical local bone rotations and root transform
 * into `out` with zero heap allocations (unless `includeExtraBones` is true).
 */
export function capturePoseState(
  runtime: CharacterRuntime,
  out: PoseState,
  includeExtraBones = false
): PoseState {
  const { humanoidRig, rootGroup } = runtime;
  out.rootPosition.copy(rootGroup.position);
  out.rootQuaternion.copy(rootGroup.quaternion);

  const hips = humanoidRig.getBone('Hips');
  if (hips) {
    out.hipsPosition.copy(hips.position);
  }

  const lq = out.localQuats;
  const mask = out.presentMask;
  for (let i = 0; i < CANONICAL_SLOT_COUNT; i++) {
    const bone = humanoidRig.getBone(ALL_MIXAMO_SLOTS[i]);
    const o = i * 4;
    if (bone) {
      mask[i] = 1;
      const q = bone.quaternion;
      if (isQuaternionFinite(q)) {
        const invLen = 1 / Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
        lq[o] = q.x * invLen;
        lq[o + 1] = q.y * invLen;
        lq[o + 2] = q.z * invLen;
        lq[o + 3] = q.w * invLen;
      } else {
        lq[o] = 0;
        lq[o + 1] = 0;
        lq[o + 2] = 0;
        lq[o + 3] = 1;
      }
    } else {
      mask[i] = 0;
      lq[o] = 0;
      lq[o + 1] = 0;
      lq[o + 2] = 0;
      lq[o + 3] = 1;
    }
  }

  if (includeExtraBones) {
    if (!out.extraBoneQuats) out.extraBoneQuats = new Map();
    else out.extraBoneQuats.clear();
    for (const [name, bone] of runtime.bonesByName) {
      if (!humanoidRig.boneToSlot.has(name)) {
        const q = bone.quaternion;
        out.extraBoneQuats.set(name, [q.x, q.y, q.z, q.w]);
      }
    }
  } else if (out.extraBoneQuats) {
    out.extraBoneQuats.clear();
  }

  return out;
}

/**
 * Applies `state` back onto the runtime skeleton and root transform (zero allocations).
 * Optionally skips root transform update when only re-posing bones inside a drag frame.
 */
export function applyPoseState(
  runtime: CharacterRuntime,
  state: PoseState,
  options?: { applyRoot?: boolean; updateMatrices?: boolean }
): void {
  const applyRoot = options?.applyRoot ?? true;
  const updateMatrices = options?.updateMatrices ?? true;
  const { humanoidRig, rootGroup } = runtime;

  if (applyRoot) {
    rootGroup.position.copy(state.rootPosition);
    rootGroup.quaternion.copy(state.rootQuaternion);
  }

  const hips = humanoidRig.getBone('Hips');
  if (hips) {
    hips.position.copy(state.hipsPosition);
  }

  const lq = state.localQuats;
  const mask = state.presentMask;
  for (let i = 0; i < CANONICAL_SLOT_COUNT; i++) {
    if (!mask[i]) continue;
    const bone = humanoidRig.getBone(ALL_MIXAMO_SLOTS[i]);
    if (!bone) continue;
    const o = i * 4;
    bone.quaternion.set(lq[o], lq[o + 1], lq[o + 2], lq[o + 3]);
  }

  if (state.extraBoneQuats && state.extraBoneQuats.size > 0) {
    for (const [name, qArr] of state.extraBoneQuats) {
      const bone = runtime.bonesByName.get(name);
      if (bone) {
        bone.quaternion.set(qArr[0], qArr[1], qArr[2], qArr[3]);
      }
    }
  }

  if (updateMatrices) {
    rootGroup.updateMatrixWorld(true);
  }
}

/**
 * Writes `PoseState` into the legacy store/persistence format (call once on release).
 * Preserves 100% compatibility with existing saved poses and projects.
 */
export function poseStateToStorePatch(
  runtime: CharacterRuntime,
  state: PoseState
): Pick<CharacterData, 'rootPosition' | 'rootRotation' | 'hipsPosition' | 'boneRotations'> {
  const boneRotations: Record<string, [number, number, number, number]> = {};
  const { humanoidRig } = runtime;
  const lq = state.localQuats;
  const mask = state.presentMask;

  for (let i = 0; i < CANONICAL_SLOT_COUNT; i++) {
    if (!mask[i]) continue;
    const slot = ALL_MIXAMO_SLOTS[i];
    const bone = humanoidRig.getBone(slot);
    if (!bone) continue;
    const o = i * 4;
    boneRotations[bone.name] = [lq[o], lq[o + 1], lq[o + 2], lq[o + 3]];
  }

  if (state.extraBoneQuats && state.extraBoneQuats.size > 0) {
    for (const [name, qArr] of state.extraBoneQuats) {
      boneRotations[name] = [qArr[0], qArr[1], qArr[2], qArr[3]];
    }
  } else {
    for (const [name, bone] of runtime.bonesByName) {
      if (!(name in boneRotations)) {
        const q = bone.quaternion;
        boneRotations[name] = [q.x, q.y, q.z, q.w];
      }
    }
  }

  return {
    rootPosition: [state.rootPosition.x, state.rootPosition.y, state.rootPosition.z],
    rootRotation: [
      state.rootQuaternion.x,
      state.rootQuaternion.y,
      state.rootQuaternion.z,
      state.rootQuaternion.w,
    ],
    hipsPosition: [state.hipsPosition.x, state.hipsPosition.y, state.hipsPosition.z],
    boneRotations,
  };
}

/**
 * Loads a legacy serialized CharacterData pose into a PoseState buffer.
 */
export function storePatchToPoseState(
  runtime: CharacterRuntime,
  patch: Pick<CharacterData, 'rootPosition' | 'rootRotation' | 'hipsPosition' | 'boneRotations'>,
  out: PoseState
): PoseState {
  out.rootPosition.set(patch.rootPosition[0], patch.rootPosition[1], patch.rootPosition[2]);
  out.rootQuaternion.set(
    patch.rootRotation[0],
    patch.rootRotation[1],
    patch.rootRotation[2],
    patch.rootRotation[3]
  );
  if (isQuaternionFinite(out.rootQuaternion)) {
    out.rootQuaternion.normalize();
  } else {
    out.rootQuaternion.identity();
  }
  out.hipsPosition.set(patch.hipsPosition[0], patch.hipsPosition[1], patch.hipsPosition[2]);

  const { humanoidRig } = runtime;
  const lq = out.localQuats;
  const mask = out.presentMask;
  const canonicalBoneNames = new Set<string>();

  for (let i = 0; i < CANONICAL_SLOT_COUNT; i++) {
    const slot = ALL_MIXAMO_SLOTS[i];
    const bone = humanoidRig.getBone(slot);
    const o = i * 4;
    if (!bone) {
      mask[i] = 0;
      lq[o] = 0;
      lq[o + 1] = 0;
      lq[o + 2] = 0;
      lq[o + 3] = 1;
      continue;
    }
    mask[i] = 1;
    canonicalBoneNames.add(bone.name);
    const arr = patch.boneRotations[bone.name];
    if (arr && arr.length === 4 && arr.every(Number.isFinite)) {
      const lenSq = arr[0] * arr[0] + arr[1] * arr[1] + arr[2] * arr[2] + arr[3] * arr[3];
      if (lenSq > 1e-12) {
        const inv = 1 / Math.sqrt(lenSq);
        lq[o] = arr[0] * inv;
        lq[o + 1] = arr[1] * inv;
        lq[o + 2] = arr[2] * inv;
        lq[o + 3] = arr[3] * inv;
        continue;
      }
    }
    const q = bone.quaternion;
    lq[o] = q.x;
    lq[o + 1] = q.y;
    lq[o + 2] = q.z;
    lq[o + 3] = q.w;
  }

  for (const [boneName, arr] of Object.entries(patch.boneRotations)) {
    if (canonicalBoneNames.has(boneName)) continue;
    if (!out.extraBoneQuats) out.extraBoneQuats = new Map();
    if (arr && arr.length === 4 && arr.every(Number.isFinite)) {
      out.extraBoneQuats.set(boneName, [arr[0], arr[1], arr[2], arr[3]]);
    }
  }

  return out;
}

/**
 * Returns the maximum angular difference (degrees) across all shared canonical slots.
 */
export function maxPoseRotationDeltaDeg(a: PoseState, b: PoseState): number {
  let maxDeg = 0;
  const la = a.localQuats;
  const lb = b.localQuats;
  const ma = a.presentMask;
  const mb = b.presentMask;
  const radToDeg = 180 / Math.PI;

  for (let i = 0; i < CANONICAL_SLOT_COUNT; i++) {
    if (!ma[i] || !mb[i]) continue;
    const o = i * 4;
    const dot = Math.abs(
      la[o] * lb[o] + la[o + 1] * lb[o + 1] + la[o + 2] * lb[o + 2] + la[o + 3] * lb[o + 3]
    );
    const clamped = dot > 1 ? 1 : dot;
    const deg = 2 * Math.acos(clamped) * radToDeg;
    if (deg > maxDeg) maxDeg = deg;
  }
  return maxDeg;
}

/**
 * Captures world positions of the 20 core body joints into a flat Float64Array
 * (`JITTER_MONITOR_SLOTS.length * 3`) with zero allocations.
 */
const _tmpWorldPos = new THREE.Vector3();

export function sampleCoreJointWorldPositions(
  runtime: CharacterRuntime,
  outPositions: Float64Array
): number {
  const { humanoidRig } = runtime;
  let validCount = 0;
  for (let i = 0; i < JITTER_MONITOR_SLOTS.length; i++) {
    const bone = humanoidRig.getBone(JITTER_MONITOR_SLOTS[i]);
    const o = i * 3;
    if (bone) {
      bone.getWorldPosition(_tmpWorldPos);
      outPositions[o] = _tmpWorldPos.x;
      outPositions[o + 1] = _tmpWorldPos.y;
      outPositions[o + 2] = _tmpWorldPos.z;
      validCount++;
    } else {
      outPositions[o] = Number.NaN;
      outPositions[o + 1] = Number.NaN;
      outPositions[o + 2] = Number.NaN;
    }
  }
  return validCount;
}

/**
 * Returns the maximum joint world-position change (meters) between two snapshots
 * sampled by `sampleCoreJointWorldPositions`. Zero allocations.
 */
export function maxJointDisplacementMeters(
  prev: Float64Array,
  curr: Float64Array
): { maxMeters: number; worstSlotIndex: number } {
  let maxDistSq = 0;
  let worstIdx = -1;
  for (let i = 0; i < JITTER_MONITOR_SLOTS.length; i++) {
    const o = i * 3;
    const px = prev[o];
    const cx = curr[o];
    if (!Number.isFinite(px) || !Number.isFinite(cx)) continue;
    const dx = cx - px;
    const dy = curr[o + 1] - prev[o + 1];
    const dz = curr[o + 2] - prev[o + 2];
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq > maxDistSq) {
      maxDistSq = dSq;
      worstIdx = i;
    }
  }
  return { maxMeters: Math.sqrt(maxDistSq), worstSlotIndex: worstIdx };
}

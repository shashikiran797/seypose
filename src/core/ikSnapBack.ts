import * as THREE from 'three';
import type { CharacterRuntime, IKLimb } from './types';

/** Out-of-reach tolerance past full chain extension (~8%, within 5-10%) */
export const IK_OUT_OF_REACH_TOLERANCE = 0.08;

/** Duration in ms for smooth ease-out snap-back animation when released past tolerance */
export const IK_SNAP_BACK_DURATION_MS = 150;

export type ReachableLimbTargetKey = 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot';

export interface LimbChainInfo {
  limb: IKLimb;
  rootBone: THREE.Bone;
  endBone: THREE.Bone;
  rootWorldPos: THREE.Vector3;
  endWorldPos: THREE.Vector3;
  maxReach: number;
}

export type IKReleaseResolution =
  | { action: 'keep'; position: THREE.Vector3 }
  | { action: 'clamp'; position: THREE.Vector3 }
  | { action: 'animate_snap'; snapTargetPos: THREE.Vector3 };

const _rootPos = new THREE.Vector3();
const _endPos = new THREE.Vector3();
const _dir = new THREE.Vector3();

export function easeOutCubic(t: number): number {
  const clamped = THREE.MathUtils.clamp(t, 0, 1);
  return 1 - Math.pow(1 - clamped, 3);
}

/**
 * Returns live chain root world position, resting end-effector world position,
 * and full world-space chain length (upper + lower) for a limb IK handle.
 */
export function getLimbChainInfo(
  runtime: CharacterRuntime,
  key: ReachableLimbTargetKey
): LimbChainInfo | null {
  runtime.rootGroup.updateMatrixWorld(true);
  const { humanoidRig } = runtime;

  const spec: Record<ReachableLimbTargetKey, { limb: IKLimb; rootSlot: string; endSlot: string }> = {
    leftHand: { limb: 'leftArm', rootSlot: 'LeftArm', endSlot: 'LeftHand' },
    rightHand: { limb: 'rightArm', rootSlot: 'RightArm', endSlot: 'RightHand' },
    leftFoot: { limb: 'leftLeg', rootSlot: 'LeftUpLeg', endSlot: 'LeftFoot' },
    rightFoot: { limb: 'rightLeg', rootSlot: 'RightUpLeg', endSlot: 'RightFoot' },
  };
  const cfg = spec[key];
  const rootBone = humanoidRig.getBone(cfg.rootSlot);
  const endBone = humanoidRig.getBone(cfg.endSlot);
  if (!rootBone || !endBone) return null;

  rootBone.getWorldPosition(_rootPos);
  endBone.getWorldPosition(_endPos);

  const lengths = humanoidRig.activeLimbLengths[cfg.limb];
  const maxReach = Math.max(lengths.upper + lengths.lower - 0.0015, 0.05);

  return {
    limb: cfg.limb,
    rootBone,
    endBone,
    rootWorldPos: _rootPos.clone(),
    endWorldPos: _endPos.clone(),
    maxReach,
  };
}

/**
 * Evaluates an IK controller's position on pointer release against its full bone-chain reach:
 * - dist <= maxReach: keep target where user placed it
 * - maxReach < dist <= maxReach * (1 + tolerancePct): clamp onto the reachable boundary
 * - dist > maxReach * (1 + tolerancePct): animate (~150ms ease-out) back to the natural resting
 *   bone position (wrist / ankle / fingertip) if snap-back is enabled; otherwise keep.
 */
export function resolveIKReleaseTarget(params: {
  chainRootWorldPos: THREE.Vector3;
  releasedWorldPos: THREE.Vector3;
  restingEndWorldPos: THREE.Vector3;
  maxReach: number;
  tolerancePct?: number;
  snapEnabled: boolean;
}): IKReleaseResolution {
  const {
    chainRootWorldPos,
    releasedWorldPos,
    restingEndWorldPos,
    maxReach,
    tolerancePct = IK_OUT_OF_REACH_TOLERANCE,
    snapEnabled,
  } = params;

  const safeMax = Math.max(maxReach, 0.01);
  const dist = chainRootWorldPos.distanceTo(releasedWorldPos);

  if (dist <= safeMax) {
    return { action: 'keep', position: releasedWorldPos.clone() };
  }

  const maxWithTolerance = safeMax * (1 + Math.max(0, tolerancePct));
  if (dist <= maxWithTolerance) {
    _dir.subVectors(releasedWorldPos, chainRootWorldPos);
    if (_dir.lengthSq() < 1e-10) {
      return { action: 'keep', position: releasedWorldPos.clone() };
    }
    _dir.normalize();
    return {
      action: 'clamp',
      position: chainRootWorldPos.clone().addScaledVector(_dir, safeMax),
    };
  }

  if (snapEnabled) {
    return {
      action: 'animate_snap',
      snapTargetPos: restingEndWorldPos.clone(),
    };
  }

  return { action: 'keep', position: releasedWorldPos.clone() };
}

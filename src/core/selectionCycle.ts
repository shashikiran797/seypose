import type * as THREE from 'three';
import type { HumanoidRig } from './types';
import { isTwistOrHelperBone } from './skinSelection';

/**
 * Canonical parent escalation rules for repeat-tapping the same spot on a limb or torso.
 * Stops at natural regional roots so tapping a forearm cycles:
 *   Forearm -> Upper Arm -> Shoulder -> (behind-mesh hits) -> Forearm
 */
const NEXT_PARENT_SLOT: Record<string, string | null> = {
  // Left Arm
  LeftHand: 'LeftForeArm',
  LeftForeArm: 'LeftArm',
  LeftArm: 'LeftShoulder',
  LeftShoulder: null,

  // Right Arm
  RightHand: 'RightForeArm',
  RightForeArm: 'RightArm',
  RightArm: 'RightShoulder',
  RightShoulder: null,

  // Left Leg
  LeftToeBase: 'LeftFoot',
  LeftFoot: 'LeftLeg',
  LeftLeg: 'LeftUpLeg',
  LeftUpLeg: 'Hips',

  // Right Leg
  RightToeBase: 'RightFoot',
  RightFoot: 'RightLeg',
  RightLeg: 'RightUpLeg',
  RightUpLeg: 'Hips',

  // Spine / Head
  Head: 'Neck',
  Neck: 'Spine2',
  Spine2: 'Spine1',
  Spine1: 'Spine',
  Spine: 'Hips',
  Hips: null,
};

const MAX_CYCLE_DEPTH = 6;

/**
 * Builds the ordered bone-name cycle list starting from `pickedBoneName` and climbing
 * parent anatomical bones (skipping twist/helper bones) while staying inside the natural tier.
 */
export function buildBoneParentCycle(
  pickedBoneName: string,
  humanoidRig: Pick<HumanoidRig, 'boneToSlot' | 'getBone'>,
  bonesByName: Map<string, THREE.Bone>
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (name: string) => {
    if (!name || seen.has(name)) return;
    seen.add(name);
    result.push(name);
  };

  let curBone: THREE.Bone | undefined = bonesByName.get(pickedBoneName);
  pushUnique(pickedBoneName);

  for (let step = 0; step < MAX_CYCLE_DEPTH && curBone; step++) {
    const slot = humanoidRig.boneToSlot.get(curBone.name) ?? null;

    if (slot && Object.prototype.hasOwnProperty.call(NEXT_PARENT_SLOT, slot)) {
      const nextSlot = NEXT_PARENT_SLOT[slot];
      if (!nextSlot) break;
      const nextBone = humanoidRig.getBone(nextSlot);
      if (!nextBone) break;
      pushUnique(nextBone.name);
      curBone = nextBone;
      continue;
    }

    // Non-listed bones (e.g., finger phalanges, custom bones): climb skeleton parent, skipping twist/helper bones
    let p: THREE.Object3D | null = curBone.parent;
    let foundParent: THREE.Bone | undefined;
    while (p) {
      if ((p as THREE.Bone).isBone) {
        const pb = p as THREE.Bone;
        if (!isTwistOrHelperBone(pb.name, humanoidRig as HumanoidRig)) {
          foundParent = pb;
          break;
        }
      }
      p = p.parent;
    }
    if (!foundParent) break;
    pushUnique(foundParent.name);
    curBone = foundParent;
  }

  return result;
}

/**
 * Resolves the bone name to select on a tap/click.
 * - On a new spot (or when no bone on the same character is currently selected): picks `pickedBoneName`.
 * - On a repeat tap at the same spot: advances through `[...parentChain, ...behindBoneNames]`,
 *   wrapping back to `pickedBoneName`.
 */
export function resolveRepeatTapBone(params: {
  pickedBoneName: string;
  currentSelectedBoneName: string | null;
  sameSpot: boolean;
  behindBoneNames?: string[];
  humanoidRig: Pick<HumanoidRig, 'boneToSlot' | 'getBone'>;
  bonesByName: Map<string, THREE.Bone>;
}): string {
  const {
    pickedBoneName,
    currentSelectedBoneName,
    sameSpot,
    behindBoneNames = [],
    humanoidRig,
    bonesByName,
  } = params;

  if (!sameSpot || !currentSelectedBoneName) {
    return pickedBoneName;
  }

  const parentChain = buildBoneParentCycle(pickedBoneName, humanoidRig, bonesByName);
  const seen = new Set(parentChain);
  const cycle = [...parentChain];
  for (const name of behindBoneNames) {
    if (name && !seen.has(name)) {
      seen.add(name);
      cycle.push(name);
    }
  }

  if (cycle.length <= 1) {
    return pickedBoneName;
  }

  const curIdx = cycle.indexOf(currentSelectedBoneName);
  if (curIdx >= 0) {
    return cycle[(curIdx + 1) % cycle.length];
  }

  return pickedBoneName;
}

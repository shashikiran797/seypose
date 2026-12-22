import type { SelectionTarget } from '../store/useStudioStore';
import type { CharacterData, CharacterRuntime, HandSide, IKLimb } from './types';

export type ContextPartCategory =
  | 'limb_arm'
  | 'limb_leg'
  | 'hand'
  | 'torso'
  | 'head'
  | 'root'
  | 'clavicle'
  | 'other';

export interface ContextControlMeta {
  category: ContextPartCategory;
  characterId: string;
  slot: string | null;
  boneName: string | null;
  label: string;
  pinKey: string | null;
  limb: IKLimb | null;
  side: HandSide | null;
  canPin: boolean;
  canTwist: boolean;
  canPole: boolean;
  canRotate: boolean;
  canMirror: boolean;
  canLock: boolean;
  canLookAt: boolean;
  canHandPresets: boolean;
  canRootActions: boolean;
}

const LIMB_META_BY_SLOT: Record<
  string,
  {
    category: ContextPartCategory;
    limb: IKLimb;
    side: HandSide;
    pinKey: string | null;
    label: string;
    canTwist: boolean;
    canPole: boolean;
    canHandPresets?: boolean;
  }
> = {
  LeftArm: {
    category: 'limb_arm',
    limb: 'leftArm',
    side: 'left',
    pinKey: 'leftElbow',
    label: 'Left Upper Arm',
    canTwist: true,
    canPole: true,
  },
  LeftForeArm: {
    category: 'limb_arm',
    limb: 'leftArm',
    side: 'left',
    pinKey: 'leftHand',
    label: 'Left Forearm',
    canTwist: true,
    canPole: true,
  },
  RightArm: {
    category: 'limb_arm',
    limb: 'rightArm',
    side: 'right',
    pinKey: 'rightElbow',
    label: 'Right Upper Arm',
    canTwist: true,
    canPole: true,
  },
  RightForeArm: {
    category: 'limb_arm',
    limb: 'rightArm',
    side: 'right',
    pinKey: 'rightHand',
    label: 'Right Forearm',
    canTwist: true,
    canPole: true,
  },
  LeftHand: {
    category: 'hand',
    limb: 'leftArm',
    side: 'left',
    pinKey: 'leftHand',
    label: 'Left Hand',
    canTwist: true,
    canPole: false,
    canHandPresets: true,
  },
  RightHand: {
    category: 'hand',
    limb: 'rightArm',
    side: 'right',
    pinKey: 'rightHand',
    label: 'Right Hand',
    canTwist: true,
    canPole: false,
    canHandPresets: true,
  },
  LeftUpLeg: {
    category: 'limb_leg',
    limb: 'leftLeg',
    side: 'left',
    pinKey: 'leftKnee',
    label: 'Left Thigh',
    canTwist: true,
    canPole: true,
  },
  LeftLeg: {
    category: 'limb_leg',
    limb: 'leftLeg',
    side: 'left',
    pinKey: 'leftFoot',
    label: 'Left Shin',
    canTwist: true,
    canPole: true,
  },
  LeftFoot: {
    category: 'limb_leg',
    limb: 'leftLeg',
    side: 'left',
    pinKey: 'leftFoot',
    label: 'Left Foot',
    canTwist: false,
    canPole: false,
  },
  LeftToeBase: {
    category: 'limb_leg',
    limb: 'leftLeg',
    side: 'left',
    pinKey: 'leftFoot',
    label: 'Left Toe',
    canTwist: false,
    canPole: false,
  },
  RightUpLeg: {
    category: 'limb_leg',
    limb: 'rightLeg',
    side: 'right',
    pinKey: 'rightKnee',
    label: 'Right Thigh',
    canTwist: true,
    canPole: true,
  },
  RightLeg: {
    category: 'limb_leg',
    limb: 'rightLeg',
    side: 'right',
    pinKey: 'rightFoot',
    label: 'Right Shin',
    canTwist: true,
    canPole: true,
  },
  RightFoot: {
    category: 'limb_leg',
    limb: 'rightLeg',
    side: 'right',
    pinKey: 'rightFoot',
    label: 'Right Foot',
    canTwist: false,
    canPole: false,
  },
  RightToeBase: {
    category: 'limb_leg',
    limb: 'rightLeg',
    side: 'right',
    pinKey: 'rightFoot',
    label: 'Right Toe',
    canTwist: false,
    canPole: false,
  },
};

const FINGER_SLOT_RE = /^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)([1234]?)$/;

const TORSO_LABELS: Record<string, { label: string; pinKey: string | null }> = {
  Hips: { label: 'Pelvis', pinKey: 'hips' },
  Spine: { label: 'Lower Torso', pinKey: 'spine' },
  Spine1: { label: 'Mid Torso', pinKey: 'spine1' },
  Spine2: { label: 'Chest', pinKey: 'chest' },
};

const MIRRORABLE_SLOTS = new Set([
  'LeftShoulder',
  'RightShoulder',
  'LeftArm',
  'RightArm',
  'LeftForeArm',
  'RightForeArm',
  'LeftHand',
  'RightHand',
  'LeftUpLeg',
  'RightUpLeg',
  'LeftLeg',
  'RightLeg',
  'LeftFoot',
  'RightFoot',
  'LeftToeBase',
  'RightToeBase',
]);

export function resolveContextControlMeta(
  selection: SelectionTarget,
  runtime: CharacterRuntime | undefined
): ContextControlMeta | null {
  if (!selection) return null;

  if (selection.kind === 'characterRoot') {
    return {
      category: 'root',
      characterId: selection.characterId,
      slot: 'Hips',
      boneName: null,
      label: 'Character Root',
      pinKey: null,
      limb: null,
      side: null,
      canPin: false,
      canTwist: false,
      canPole: false,
      canRotate: false,
      canMirror: false,
      canLock: false,
      canLookAt: false,
      canHandPresets: false,
      canRootActions: true,
    };
  }

  if (selection.kind === 'palm' || selection.kind === 'fingerIK') {
    const side = selection.side;
    const isLeft = side === 'left';
    return {
      category: 'hand',
      characterId: selection.characterId,
      slot: isLeft ? 'LeftHand' : 'RightHand',
      boneName: null,
      label: isLeft ? 'Left Hand' : 'Right Hand',
      pinKey: isLeft ? 'leftHand' : 'rightHand',
      limb: isLeft ? 'leftArm' : 'rightArm',
      side,
      canPin: true,
      canTwist: selection.kind === 'palm',
      canPole: false,
      canRotate: true,
      canMirror: false,
      canLock: false,
      canLookAt: false,
      canHandPresets: true,
      canRootActions: false,
    };
  }

  if (selection.kind === 'ik') {
    const key = selection.targetKey;
    const isLeft = key.startsWith('left');
    const side: HandSide = isLeft ? 'left' : 'right';
    const isArm = key.includes('Hand') || key.includes('Elbow');
    const isLeg = key.includes('Foot') || key.includes('Knee');
    const limb: IKLimb | null =
      key === 'head' || key === 'hips' || key === 'chest'
        ? null
        : isArm
          ? isLeft
            ? 'leftArm'
            : 'rightArm'
          : isLeg
            ? isLeft
              ? 'leftLeg'
              : 'rightLeg'
            : null;
    const isEndPin =
      key === 'leftHand' || key === 'rightHand' || key === 'leftFoot' || key === 'rightFoot';
    const labelMap: Record<string, string> = {
      hips: 'Pelvis',
      chest: 'Chest',
      head: 'Head Look-At',
      leftHand: 'Left Hand',
      rightHand: 'Right Hand',
      leftFoot: 'Left Foot',
      rightFoot: 'Right Foot',
      leftElbowPole: 'Left Elbow Pole',
      rightElbowPole: 'Right Elbow Pole',
      leftKneePole: 'Left Knee Pole',
      rightKneePole: 'Right Knee Pole',
    };
    return {
      category:
        key === 'head'
          ? 'head'
          : key === 'hips' || key === 'chest'
            ? 'torso'
            : isArm
              ? 'limb_arm'
              : 'limb_leg',
      characterId: selection.characterId,
      slot: null,
      boneName: null,
      label: labelMap[key] ?? key,
      pinKey: isEndPin || key === 'head' || key === 'hips' || key === 'chest' ? key : null,
      limb,
      side: limb ? side : null,
      canPin: isEndPin || key === 'head' || key === 'hips' || key === 'chest',
      canTwist: isEndPin,
      canPole: Boolean(limb),
      canRotate: false,
      canMirror: false,
      canLock: false,
      canLookAt: key === 'head',
      canHandPresets: key === 'leftHand' || key === 'rightHand',
      canRootActions: key === 'hips',
    };
  }

  if (selection.kind !== 'bone') return null;

  const boneName = selection.boneName;
  const bone = runtime?.bonesByName.get(boneName);
  const slot = (bone && runtime?.humanoidRig?.boneToSlot.get(boneName)) || null;

  if (!slot) {
    return {
      category: 'other',
      characterId: selection.characterId,
      slot: null,
      boneName,
      label: boneName.replace(/^mixamorig:?/i, ''),
      pinKey: null,
      limb: null,
      side: null,
      canPin: false,
      canTwist: false,
      canPole: false,
      canRotate: true,
      canMirror: false,
      canLock: true,
      canLookAt: false,
      canHandPresets: false,
      canRootActions: false,
    };
  }

  const limbMeta = LIMB_META_BY_SLOT[slot];
  if (limbMeta) {
    return {
      category: limbMeta.category,
      characterId: selection.characterId,
      slot,
      boneName,
      label: limbMeta.label,
      pinKey: limbMeta.pinKey,
      limb: limbMeta.limb,
      side: limbMeta.side,
      canPin: Boolean(limbMeta.pinKey),
      canTwist: limbMeta.canTwist,
      canPole: limbMeta.canPole,
      canRotate: true,
      canMirror: MIRRORABLE_SLOTS.has(slot),
      canLock: true,
      canLookAt: false,
      canHandPresets: Boolean(limbMeta.canHandPresets),
      canRootActions: false,
    };
  }

  const fingerMatch = FINGER_SLOT_RE.exec(slot);
  if (fingerMatch) {
    const side: HandSide = fingerMatch[1] === 'Left' ? 'left' : 'right';
    const fingerName = fingerMatch[2];
    const isHandSide = side === 'left' ? 'Left' : 'Right';
    return {
      category: 'hand',
      characterId: selection.characterId,
      slot,
      boneName,
      label: `${isHandSide} ${fingerName}`,
      pinKey: side === 'left' ? 'leftHand' : 'rightHand',
      limb: side === 'left' ? 'leftArm' : 'rightArm',
      side,
      canPin: true,
      canTwist: false,
      canPole: false,
      canRotate: true,
      canMirror: false,
      canLock: true,
      canLookAt: false,
      canHandPresets: true,
      canRootActions: false,
    };
  }

  if (slot === 'Neck' || slot === 'Head') {
    return {
      category: 'head',
      characterId: selection.characterId,
      slot,
      boneName,
      label: slot === 'Head' ? 'Head' : 'Neck',
      pinKey: 'head',
      limb: null,
      side: null,
      canPin: true,
      canTwist: false,
      canPole: false,
      canRotate: true,
      canMirror: false,
      canLock: true,
      canLookAt: true,
      canHandPresets: false,
      canRootActions: false,
    };
  }

  if (slot === 'LeftShoulder' || slot === 'RightShoulder') {
    const side: HandSide = slot === 'LeftShoulder' ? 'left' : 'right';
    return {
      category: 'clavicle',
      characterId: selection.characterId,
      slot,
      boneName,
      label: side === 'left' ? 'Left Shoulder' : 'Right Shoulder',
      pinKey: side === 'left' ? 'leftShoulder' : 'rightShoulder',
      limb: null,
      side,
      canPin: true,
      canTwist: false,
      canPole: false,
      canRotate: true,
      canMirror: true,
      canLock: true,
      canLookAt: false,
      canHandPresets: false,
      canRootActions: false,
    };
  }

  const torso = TORSO_LABELS[slot];
  if (torso) {
    return {
      category: 'torso',
      characterId: selection.characterId,
      slot,
      boneName,
      label: torso.label,
      pinKey: torso.pinKey,
      limb: null,
      side: null,
      canPin: Boolean(torso.pinKey),
      canTwist: false,
      canPole: false,
      canRotate: true,
      canMirror: false,
      canLock: true,
      canLookAt: false,
      canHandPresets: false,
      canRootActions: slot === 'Hips',
    };
  }

  return {
    category: 'other',
    characterId: selection.characterId,
    slot,
    boneName,
    label: slot,
    pinKey: null,
    limb: null,
    side: null,
    canPin: false,
    canTwist: false,
    canPole: false,
    canRotate: true,
    canMirror: MIRRORABLE_SLOTS.has(slot),
    canLock: true,
    canLookAt: false,
    canHandPresets: false,
    canRootActions: false,
  };
}

export function isPartPinned(char: CharacterData | undefined, pinKey: string | null): boolean {
  if (!char || !pinKey) return false;
  if (char.ik.pinnedJoints?.includes(pinKey)) return true;
  if (
    pinKey === 'leftHand' ||
    pinKey === 'rightHand' ||
    pinKey === 'leftFoot' ||
    pinKey === 'rightFoot'
  ) {
    return Boolean(char.ik.pinned[pinKey]);
  }
  return false;
}

export function isPartLocked(char: CharacterData | undefined, boneName: string | null): boolean {
  if (!char || !boneName) return false;
  return Boolean(char.lockedParts?.includes(boneName));
}

export function listPinnedJointKeys(char: CharacterData | undefined): string[] {
  if (!char) return [];
  const set = new Set(char.ik.pinnedJoints ?? []);
  if (char.ik.pinned.leftHand) set.add('leftHand');
  if (char.ik.pinned.rightHand) set.add('rightHand');
  if (char.ik.pinned.leftFoot) set.add('leftFoot');
  if (char.ik.pinned.rightFoot) set.add('rightFoot');
  return Array.from(set);
}

/**
 * Clamp floating contextual toolbar coordinates inside the viewport box
 * while preserving clearance below the top bar and above any bottom bar.
 */
export function clampToolbarPosition(
  anchorX: number,
  anchorY: number,
  toolbarW: number,
  toolbarH: number,
  viewportW: number,
  viewportH: number,
  options?: { topClearance?: number; bottomClearance?: number; sideMargin?: number }
): { x: number; y: number } {
  const topClearance = options?.topClearance ?? 56;
  const bottomClearance = options?.bottomClearance ?? 16;
  const sideMargin = options?.sideMargin ?? 12;

  const halfW = toolbarW / 2;
  const minX = Math.min(viewportW / 2, sideMargin + halfW);
  const maxX = Math.max(minX, viewportW - sideMargin - halfW);
  const x = Math.max(minX, Math.min(maxX, anchorX));

  // Prefer placing slightly below the anchor; flip above if near bottom
  let y = anchorY + 26;
  if (y + toolbarH > viewportH - bottomClearance) {
    y = anchorY - toolbarH - 22;
  }
  const maxY = Math.max(topClearance, viewportH - bottomClearance - toolbarH);
  y = Math.max(topClearance, Math.min(maxY, y));

  return { x, y };
}

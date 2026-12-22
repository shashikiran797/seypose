import * as THREE from 'three';
import { extractWorldRotationQuat } from './rigAdapter';
import type {
  CharacterRuntime,
  FingerName,
  HandPoseState,
  HandSide,
  HumanoidRig,
} from './types';

export const FINGER_NAMES: readonly FingerName[] = ['thumb', 'index', 'middle', 'ring', 'pinky'];

export const FINGER_CAPITALIZED: Record<FingerName, string> = {
  thumb: 'Thumb',
  index: 'Index',
  middle: 'Middle',
  ring: 'Ring',
  pinky: 'Pinky',
};

/** Weighted rotation distribution when rotating the FK Palm controller box (wrist & forearm untouched, thumb excluded). */
export const PALM_ROTATION_WEIGHTS = {
  index: 0,
  middle: 0.28,
  ring: 0.65,
  pinky: 1.0,
} as const;

export type PalmRayFinger = keyof typeof PALM_ROTATION_WEIGHTS;

export interface HandPalmFrame {
  palmForward: THREE.Vector3;
  acrossPalm: THREE.Vector3;
  palmNormal: THREE.Vector3;
  handWidth: number;
  sideSign: number;
  restPos: (slot: string) => THREE.Vector3 | null;
}

export interface FingerIKResult {
  solvedTipPos: THREE.Vector3;
  rootWorldPos: THREE.Vector3;
  maxReach: number;
  distFromRoot: number;
  clampedSplayRad: number;
  theta3Rad: number;
}

const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _qDelta = new THREE.Quaternion();
const _qCharDelta = new THREE.Quaternion();
const _qCurl = new THREE.Quaternion();
const _qSpread = new THREE.Quaternion();
const _qCup = new THREE.Quaternion();
const _qWorld = new THREE.Quaternion();
const _qParentWorld = new THREE.Quaternion();
const _qHandRestInv = new THREE.Quaternion();

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _tmpAxis = new THREE.Vector3();
const _tmpSpreadAxis = new THREE.Vector3();
const _tmpCupAxis = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();

function scaleSafeSetBoneWorldQuat(bone: THREE.Bone, worldQuat: THREE.Quaternion): void {
  if (bone.parent) {
    bone.parent.updateWorldMatrix(true, false);
    extractWorldRotationQuat(bone.parent, _qParentWorld);
    bone.quaternion.copy(_qParentWorld.invert().multiply(worldQuat)).normalize();
  } else {
    bone.quaternion.copy(worldQuat).normalize();
  }
}

export function computeHandPalmFrame(
  humanoidRig: HumanoidRig,
  side: HandSide
): HandPalmFrame {
  const prefix = side === 'left' ? 'LeftHand' : 'RightHand';
  const sideSign = side === 'left' ? 1 : -1;

  const restPos = (slot: string): THREE.Vector3 | null => {
    const b = humanoidRig.getBone(slot);
    if (!b) return null;
    return humanoidRig.restPose.get(b.name)?.worldPosition ?? null;
  };

  const pHand = restPos(prefix);
  const pIndex1 = restPos(`${prefix}Index1`);
  const pPinky1 = restPos(`${prefix}Pinky1`);
  const pMiddle1 = restPos(`${prefix}Middle1`);

  const palmForward = new THREE.Vector3(sideSign, 0, 0);
  const acrossPalm = new THREE.Vector3(0, 0, -1);
  if (pHand && (pMiddle1 || pIndex1)) {
    palmForward.copy((pMiddle1 ?? pIndex1)!).sub(pHand).normalize();
  }
  let handWidth = 0.064;
  if (pIndex1 && pPinky1) {
    acrossPalm.copy(pPinky1).sub(pIndex1);
    const w = acrossPalm.length();
    if (w > 1e-4) {
      handWidth = w;
      acrossPalm.divideScalar(w);
    } else {
      acrossPalm.set(0, 0, -1);
    }
  }

  // Right-handed palmar outward normal (dorsal -> palm face)
  const palmNormal = new THREE.Vector3();
  if (side === 'left') {
    palmNormal.crossVectors(acrossPalm, palmForward);
  } else {
    palmNormal.crossVectors(palmForward, acrossPalm);
  }
  if (palmNormal.lengthSq() < 1e-6) palmNormal.set(0, -1, 0);
  palmNormal.normalize();

  return { palmForward, acrossPalm, palmNormal, handWidth, sideSign, restPos };
}

/**
 * Computes the anatomical flexion/curl axis for any finger phalanx in character-rest space,
 * fixing the thumb opposition direction so both Left & Right thumbs sweep across the palm
 * toward the pinky/ring palmar pad rather than dropping straight downward away from the palm.
 */
export function computeFingerCurlAxisCharSpace(
  frame: HandPalmFrame,
  side: HandSide,
  finger: FingerName,
  phalanx: 1 | 2 | 3,
  outDir?: THREE.Vector3
): THREE.Vector3 | null {
  const prefix = side === 'left' ? 'LeftHand' : 'RightHand';
  const cap = FINGER_CAPITALIZED[finger];
  const curPos = frame.restPos(`${prefix}${cap}${phalanx}`);
  if (!curPos) return null;

  const nextPos = phalanx < 3 ? frame.restPos(`${prefix}${cap}${phalanx + 1}`) : null;
  const prevPos = phalanx > 1 ? frame.restPos(`${prefix}${cap}${phalanx - 1}`) : frame.restPos(prefix);

  const dir = outDir ?? new THREE.Vector3();
  if (nextPos) {
    dir.copy(nextPos).sub(curPos);
  } else if (prevPos) {
    dir.copy(curPos).sub(prevPos);
  } else {
    dir.copy(frame.palmForward);
  }
  if (dir.lengthSq() < 1e-6) dir.copy(frame.palmForward);
  dir.normalize();

  const axis = new THREE.Vector3();
  if (finger === 'thumb') {
    const pIndex1 = frame.restPos(`${prefix}Index1`);
    const pPinky1 = frame.restPos(`${prefix}Pinky1`);
    if (phalanx === 1 && pIndex1 && pPinky1) {
      // Palmar pad opposite the pinky/ring base so Thumb1 opposes across the palm surface
      const padTarget = pIndex1
        .clone()
        .lerp(pPinky1, 0.85)
        .addScaledVector(frame.palmNormal, 0.28 * frame.handWidth)
        .addScaledVector(frame.palmForward, -0.12 * frame.handWidth);
      const oppDir = padTarget.sub(curPos);
      if (oppDir.lengthSq() > 1e-7) {
        axis.crossVectors(dir, oppDir.normalize());
      }
    }
    if (axis.lengthSq() < 1e-6) {
      // Distal thumb phalanges (2 & 3) fold predominantly across the palm with mild palmar inward component
      const foldTarget = _v1
        .copy(frame.acrossPalm)
        .multiplyScalar(0.9)
        .addScaledVector(frame.palmNormal, 0.4)
        .addScaledVector(frame.palmForward, -0.15)
        .normalize();
      axis.crossVectors(dir, foldTarget);
    }
    if (axis.lengthSq() < 1e-6) axis.copy(frame.palmForward);
    axis.normalize();
  } else {
    axis.crossVectors(dir, frame.palmNormal);
    if (axis.lengthSq() < 1e-6) axis.set(0, 0, -frame.sideSign);
    axis.normalize();
  }
  return axis;
}

/**
 * Returns the unit curl/flexion axis in a finger bone's own local rest frame.
 * Positive rotation around this axis curls the phalanx inward toward the palm.
 */
export function getFingerBoneCurlAxisLocal(
  runtime: CharacterRuntime,
  side: HandSide,
  finger: FingerName,
  phalanx: 1 | 2 | 3
): THREE.Vector3 | null {
  const { humanoidRig } = runtime;
  if (!humanoidRig.hasFingers) return null;
  const prefix = side === 'left' ? 'LeftHand' : 'RightHand';
  const bone = humanoidRig.getBone(`${prefix}${FINGER_CAPITALIZED[finger]}${phalanx}`);
  if (!bone) return null;
  const rest = humanoidRig.restPose.get(bone.name);
  if (!rest) return null;

  const frame = computeHandPalmFrame(humanoidRig, side);
  const charAxis = computeFingerCurlAxisCharSpace(frame, side, finger, phalanx);
  if (!charAxis) return null;

  return charAxis.applyQuaternion(_q1.copy(rest.worldQuaternion).invert()).normalize();
}

/**
 * Resolves the 4 palm ray bones (`index`, `middle`, `ring`, `pinky`) for a hand.
 * Uses explicit metacarpal bones if present between `Hand` and `*1`; otherwise falls back
 * cleanly to `*1` base bones (as in standard Mixamo rigs). Never includes Wrist (`Hand`) or Thumb.
 */
export function resolvePalmRayBones(
  humanoidRig: HumanoidRig,
  side: HandSide
): {
  bones: Partial<Record<PalmRayFinger, THREE.Bone>>;
  hasExplicitMetacarpals: boolean;
} {
  const prefix = side === 'left' ? 'LeftHand' : 'RightHand';
  const handBone = humanoidRig.getBone(prefix);
  const bones: Partial<Record<PalmRayFinger, THREE.Bone>> = {};
  let hasExplicitMetacarpals = false;

  for (const ray of ['index', 'middle', 'ring', 'pinky'] as const) {
    const firstPhalanx = humanoidRig.getBone(`${prefix}${FINGER_CAPITALIZED[ray]}1`);
    if (!firstPhalanx) continue;
    const parent = firstPhalanx.parent;
    if (
      handBone &&
      parent &&
      (parent as THREE.Bone).isBone &&
      parent !== handBone &&
      isDescendantOf(parent, handBone)
    ) {
      bones[ray] = parent as THREE.Bone;
      hasExplicitMetacarpals = true;
    } else {
      bones[ray] = firstPhalanx;
    }
  }

  return { bones, hasExplicitMetacarpals };
}

function isDescendantOf(obj: THREE.Object3D, ancestor: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj.parent;
  while (cur) {
    if (cur === ancestor) return true;
    cur = cur.parent;
  }
  return false;
}

/**
 * Applies full hand pose state (per-finger curl, per-finger spread, and continuous palmSpread -1..+1)
 * onto finger & palm bones in character-rest space. Thumb folds across palm cleanly; opening palmSpread > 0
 * fans fingers and widens outer palm rays (pinky > ring > middle); crunching palmSpread < 0 brings fingers
 * together, cups the outer palm inward, and tucks the thumb in toward palm center.
 */
export function applyHandPoseWithPalmSpread(
  runtime: CharacterRuntime,
  side: HandSide,
  handState: HandPoseState
): void {
  const { humanoidRig } = runtime;
  if (!humanoidRig.hasFingers) return;

  const prefix = side === 'left' ? 'LeftHand' : 'RightHand';
  const frame = computeHandPalmFrame(humanoidRig, side);
  const { palmNormal, acrossPalm, palmForward, sideSign } = frame;

  const palmSpread = THREE.MathUtils.clamp(handState.palmSpread ?? 0, -1, 1);
  const openAmt = Math.max(0, palmSpread);
  const crunchAmt = Math.max(0, -palmSpread);

  // Axis for palm cupping around longitudinal palm axis: rotating acrossPalm -> palmNormal
  _tmpCupAxis.crossVectors(acrossPalm, palmNormal);
  if (_tmpCupAxis.lengthSq() < 1e-6) _tmpCupAxis.copy(palmForward);
  _tmpCupAxis.normalize();

  // Compute optimal Thumb1 opposition angle from live geometry so all characters match
  let thumb1MaxOpp = 0.72;
  const pT1 = frame.restPos(`${prefix}Thumb1`);
  const pT2 = frame.restPos(`${prefix}Thumb2`);
  const pIdx1 = frame.restPos(`${prefix}Index1`);
  const pPnk1 = frame.restPos(`${prefix}Pinky1`);
  if (pT1 && pT2 && pIdx1 && pPnk1) {
    const dirT1 = _v1.copy(pT2).sub(pT1).normalize();
    const pad = _v2
      .copy(pIdx1)
      .lerp(pPnk1, 0.85)
      .addScaledVector(palmNormal, 0.28 * frame.handWidth)
      .addScaledVector(palmForward, -0.12 * frame.handWidth);
    const oppDir = pad.sub(pT1).normalize();
    const angle = Math.acos(THREE.MathUtils.clamp(dirT1.dot(oppDir), -1, 1));
    thumb1MaxOpp = THREE.MathUtils.clamp(angle * 0.72, 0.42, 1.05);
  }

  const { bones: palmRayBones, hasExplicitMetacarpals } = resolvePalmRayBones(humanoidRig, side);
  const metaOpenFan: Record<PalmRayFinger, number> = {
    index: 0.04,
    middle: -0.05,
    ring: -0.16,
    pinky: -0.28,
  };
  const metaCupWeight: Record<PalmRayFinger, number> = {
    index: 0.0,
    middle: 0.14,
    ring: 0.34,
    pinky: 0.56,
  };

  // First reset any explicit metacarpal bones + apply palm opening/cupping if present
  if (hasExplicitMetacarpals) {
    for (const ray of ['index', 'middle', 'ring', 'pinky'] as const) {
      const mBone = palmRayBones[ray];
      if (!mBone) continue;
      const mRest = humanoidRig.restPose.get(mBone.name);
      if (!mRest) continue;

      const splayRad =
        openAmt * metaOpenFan[ray] * 0.65 -
        crunchAmt * (ray === 'index' ? -0.08 : metaCupWeight[ray] * 0.2);
      const cupRad = crunchAmt * metaCupWeight[ray] * 0.55 - openAmt * metaCupWeight[ray] * 0.18;

      _qSpread.setFromAxisAngle(palmNormal, sideSign * splayRad);
      _qCup.setFromAxisAngle(_tmpCupAxis, cupRad);
      _qCharDelta.copy(_qSpread).multiply(_qCup);

      const localDelta = _q1
        .copy(mRest.worldQuaternion)
        .invert()
        .multiply(_qCharDelta)
        .multiply(mRest.worldQuaternion);
      mBone.quaternion.copy(mRest.localQuaternion).multiply(localDelta).normalize();
    }
  }

  const openFanWeights: Record<FingerName, number> = {
    thumb: 0.46,
    index: 0.34,
    middle: 0.04,
    ring: -0.24,
    pinky: -0.48,
  };
  const crunchTuckWeights: Record<FingerName, number> = {
    thumb: -0.35,
    index: -0.12,
    middle: 0,
    ring: 0.14,
    pinky: 0.28,
  };

  for (const finger of FINGER_NAMES) {
    const cap = FINGER_CAPITALIZED[finger];
    const baseCurl = THREE.MathUtils.clamp(handState.curl[finger] ?? 0, 0, 1);
    const baseSpread = THREE.MathUtils.clamp(handState.spread[finger] ?? 0, -1, 1);

    // Continuous palmSpread modulates both curl & lateral spread
    const effCurl = THREE.MathUtils.clamp(
      baseCurl + crunchAmt * (finger === 'thumb' ? 0.48 : 0.62) - openAmt * 0.28,
      0,
      1
    );
    const effSpread = THREE.MathUtils.clamp(
      baseSpread + openAmt * openFanWeights[finger] + crunchAmt * crunchTuckWeights[finger],
      -1.2,
      1.2
    );

    for (const phalanx of [1, 2, 3] as const) {
      const slot = `${prefix}${cap}${phalanx}`;
      const bone = humanoidRig.getBone(slot);
      if (!bone) continue;
      const rest = humanoidRig.restPose.get(bone.name);
      if (!rest) continue;

      const curlAxis = computeFingerCurlAxisCharSpace(frame, side, finger, phalanx, _v3);
      if (!curlAxis) continue;

      if (finger === 'thumb') {
        const curlAngle =
          effCurl * (phalanx === 1 ? thumb1MaxOpp : phalanx === 2 ? 0.58 : 0.82);
        _qCurl.setFromAxisAngle(curlAxis, curlAngle);

        if (phalanx === 1) {
          _tmpSpreadAxis.crossVectors(_v3, curlAxis);
          if (_tmpSpreadAxis.lengthSq() < 1e-6) _tmpSpreadAxis.copy(palmNormal);
          _tmpSpreadAxis.normalize();
          _qSpread.setFromAxisAngle(_tmpSpreadAxis, effSpread * 0.42);
          _qCharDelta.copy(_qSpread).multiply(_qCurl);
        } else {
          _qCharDelta.copy(_qCurl);
        }
      } else {
        const curlAngle = effCurl * (phalanx === 1 ? 1.15 : phalanx === 2 ? 1.35 : 1.05);
        _qCurl.setFromAxisAngle(curlAxis, curlAngle);

        if (phalanx === 1) {
          // +sideSign * effSpread fans Index toward Thumb (+) and Pinky outward (-)
          _qSpread.setFromAxisAngle(palmNormal, sideSign * effSpread * 0.34);

          if (!hasExplicitMetacarpals) {
            const ray = finger as PalmRayFinger;
            const cupAngle =
              crunchAmt * metaCupWeight[ray] * 0.42 - openAmt * metaCupWeight[ray] * 0.14;
            _qCup.setFromAxisAngle(_tmpCupAxis, cupAngle);
            _qCharDelta.copy(_qCup).multiply(_qSpread).multiply(_qCurl);
          } else {
            _qCharDelta.copy(_qSpread).multiply(_qCurl);
          }
        } else {
          _qCharDelta.copy(_qCurl);
        }
      }

      const localDelta = _q1
        .copy(rest.worldQuaternion)
        .invert()
        .multiply(_qCharDelta)
        .multiply(rest.worldQuaternion);

      bone.quaternion.copy(rest.localQuaternion).multiply(localDelta).normalize();
    }
  }

  runtime.rootGroup.updateMatrixWorld(true);
}

/**
 * Applies a world-space incremental rotation onto the FK Palm controller:
 * Index is anchored (weight 0), Middle (0.28), Ring (0.65), Pinky (1.0).
 * Thumb, Wrist (`Hand`), and ForeArm are NEVER rotated.
 */
export function applyPalmWeightedRotation(
  runtime: CharacterRuntime,
  side: HandSide,
  baseLocalQuats: Partial<Record<PalmRayFinger, THREE.Quaternion>>,
  worldDeltaQuat: THREE.Quaternion,
  mirrorToOpposite = false
): void {
  const { humanoidRig } = runtime;
  const { bones } = resolvePalmRayBones(humanoidRig, side);

  for (const ray of ['middle', 'ring', 'pinky'] as const) {
    const bone = bones[ray];
    const baseQ = baseLocalQuats[ray];
    if (!bone || !baseQ) continue;
    const weight = PALM_ROTATION_WEIGHTS[ray];

    bone.quaternion.copy(baseQ);
    bone.updateWorldMatrix(true, false);
    extractWorldRotationQuat(bone, _qWorld);

    _q1.identity().slerp(worldDeltaQuat, weight);
    _q2.copy(_q1).multiply(_qWorld).normalize();
    scaleSafeSetBoneWorldQuat(bone, _q2);
  }

  if (mirrorToOpposite) {
    const oppSide: HandSide = side === 'left' ? 'right' : 'left';
    const { bones: oppBones } = resolvePalmRayBones(humanoidRig, oppSide);
    for (const ray of ['middle', 'ring', 'pinky'] as const) {
      const srcBone = bones[ray];
      const dstBone = oppBones[ray];
      if (!srcBone || !dstBone) continue;
      const srcRest = humanoidRig.restPose.get(srcBone.name);
      const dstRest = humanoidRig.restPose.get(dstBone.name);
      if (!srcRest || !dstRest) continue;

      const localDelta = _q1.copy(srcRest.localQuaternion).invert().multiply(srcBone.quaternion);
      _qCharDelta
        .copy(srcRest.worldQuaternion)
        .multiply(localDelta)
        .multiply(_q2.copy(srcRest.worldQuaternion).invert())
        .set(_qCharDelta.x, -_qCharDelta.y, -_qCharDelta.z, _qCharDelta.w)
        .normalize();

      const dstLocalDelta = _q1
        .copy(dstRest.worldQuaternion)
        .invert()
        .multiply(_qCharDelta)
        .multiply(dstRest.worldQuaternion);
      dstBone.quaternion.copy(dstRest.localQuaternion).multiply(dstLocalDelta).normalize();
    }
  }

  runtime.rootGroup.updateMatrixWorld(true);
}

/**
 * Returns the live fingertip world position (and the segment lengths L1, L2, L3 and curl plane basis)
 * for any finger on left/right hands. Works for standard Mixamo rigs (*4 nub) and 3-bone rigs.
 */
export function getFingerChainGeometry(
  runtime: CharacterRuntime,
  side: HandSide,
  finger: FingerName
): {
  b1: THREE.Bone;
  b2: THREE.Bone;
  b3: THREE.Bone;
  b4: THREE.Object3D | null;
  p1: THREE.Vector3;
  p2: THREE.Vector3;
  p3: THREE.Vector3;
  tipPos: THREE.Vector3;
  L1: number;
  L2: number;
  L3: number;
  maxReach: number;
} | null {
  runtime.rootGroup.updateMatrixWorld(true);
  const { humanoidRig } = runtime;
  const prefix = side === 'left' ? 'LeftHand' : 'RightHand';
  const cap = FINGER_CAPITALIZED[finger];

  const b1 = humanoidRig.getBone(`${prefix}${cap}1`);
  const b2 = humanoidRig.getBone(`${prefix}${cap}2`);
  const b3 = humanoidRig.getBone(`${prefix}${cap}3`);
  if (!b1 || !b2 || !b3) return null;

  const tmp = new THREE.Vector3();
  const tmpP3 = new THREE.Vector3();
  b3.getWorldPosition(tmpP3);

  const b4: THREE.Object3D | null =
    humanoidRig.getBone(`${prefix}${cap}4`) ??
    b3.children.find((c) => {
      c.getWorldPosition(tmp);
      return (/4$|end|tip/i.test(c.name) || (c as THREE.Bone).isBone) && tmp.distanceTo(tmpP3) > 0.002;
    }) ??
    null;

  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const p3 = new THREE.Vector3();
  const tipPos = new THREE.Vector3();
  b1.getWorldPosition(p1);
  b2.getWorldPosition(p2);
  b3.getWorldPosition(p3);

  const L1 = Math.max(p1.distanceTo(p2), 0.008);
  const L2 = Math.max(p2.distanceTo(p3), 0.006);
  let L3 = L2 * 0.78;
  if (b4) {
    b4.getWorldPosition(tipPos);
    L3 = Math.max(p3.distanceTo(tipPos), 0.005);
  } else {
    const dir23 = _v1.subVectors(p3, p2);
    if (dir23.lengthSq() > 1e-8) {
      dir23.normalize();
    } else {
      dir23.subVectors(p2, p1).normalize();
    }
    tipPos.copy(p3).addScaledVector(dir23, L3);
  }

  return {
    b1,
    b2,
    b3,
    b4,
    p1,
    p2,
    p3,
    tipPos,
    L1,
    L2,
    L3,
    maxReach: Math.max(L1 + L2 + L3 - 0.0005, 0.015),
  };
}

/**
 * Closed-form 3-bone Finger IK solver:
 * - Moves the fingertip along the finger's curl plane + lateral splay (clamped to +-22 deg, or +-32 deg for thumb).
 * - Preserves `tipHookAngleRad` rotation on distal phalanx (3) while reducing (b2 -> b3 -> tip) into a virtual
 *   triangle side L23, solving (b1, b2) via exact Law of Cosines.
 * - Enforces anatomical finger limits (no backward hyperextension).
 */
export function solveFingerIK(
  runtime: CharacterRuntime,
  side: HandSide,
  finger: FingerName,
  targetWorldPos: THREE.Vector3,
  tipHookAngleRad = 0
): FingerIKResult | null {
  const chain = getFingerChainGeometry(runtime, side, finger);
  if (!chain) return null;

  const { humanoidRig } = runtime;
  const prefix = side === 'left' ? 'LeftHand' : 'RightHand';
  const handBone = humanoidRig.getBone(prefix);
  const handRest = handBone ? humanoidRig.restPose.get(handBone.name) : undefined;
  const r1 = humanoidRig.restPose.get(chain.b1.name);
  const r2 = humanoidRig.restPose.get(chain.b2.name);
  const r3 = humanoidRig.restPose.get(chain.b3.name);
  if (!handBone || !handRest || !r1 || !r2 || !r3) return null;

  // Live orientation delta from rest hand pose -> live hand bone orientation
  extractWorldRotationQuat(handBone, _qWorld);
  _qHandRestInv.copy(handRest.worldQuaternion).invert();
  const handDeltaWorld = _qDelta.copy(_qWorld).multiply(_qHandRestInv).normalize();

  const frame = computeHandPalmFrame(humanoidRig, side);
  const restDir1 = new THREE.Vector3();
  const restCurlAxis1 = computeFingerCurlAxisCharSpace(frame, side, finger, 1, restDir1);
  if (!restCurlAxis1) return null;

  // Express neutral forward direction, curl axis, and inward curl direction in live world space
  const fForward = restDir1.clone().applyQuaternion(handDeltaWorld).normalize();
  const fCurlAxis = restCurlAxis1.clone().applyQuaternion(handDeltaWorld).normalize();
  // Positive rotation by +theta around fCurlAxis rotates fForward toward fCurlIn = fCurlAxis x fForward
  const fCurlIn = new THREE.Vector3().crossVectors(fCurlAxis, fForward).normalize();

  const vTarget = new THREE.Vector3().subVectors(targetWorldPos, chain.p1);
  const rawDist = vTarget.length();
  if (rawDist < 1e-6) {
    return {
      solvedTipPos: chain.tipPos.clone(),
      rootWorldPos: chain.p1.clone(),
      maxReach: chain.maxReach,
      distFromRoot: 0,
      clampedSplayRad: 0,
      theta3Rad: tipHookAngleRad,
    };
  }

  // Lateral splay perpendicular to the curl plane
  const projFwd = vTarget.dot(fForward);
  const projCurl = vTarget.dot(fCurlIn);
  const projLat = vTarget.dot(fCurlAxis);
  const inPlaneMag = Math.max(Math.hypot(projFwd, projCurl), 1e-5);
  const maxSplayRad = THREE.MathUtils.degToRad(finger === 'thumb' ? 32 : 22);
  const splayRad = THREE.MathUtils.clamp(Math.atan2(projLat, inPlaneMag), -maxSplayRad, maxSplayRad);

  // Rotate (fForward, fCurlAxis) around fCurlIn by -splayRad so fForward tilts toward projLat*fCurlAxis
  const qSplay = new THREE.Quaternion().setFromAxisAngle(fCurlIn, -splayRad);
  const fForwardSplayed = fForward.clone().applyQuaternion(qSplay).normalize();
  const fCurlAxisSplayed = fCurlAxis.clone().applyQuaternion(qSplay).normalize();

  // Coordinates in splayed curl plane (x along fForwardSplayed, y along fCurlIn)
  const x = vTarget.dot(fForwardSplayed);
  const y = vTarget.dot(fCurlIn);
  const phiRaw = Math.atan2(y, x);
  const maxPhi = THREE.MathUtils.degToRad(finger === 'thumb' ? 145 : 168);
  const minPhi = THREE.MathUtils.degToRad(-15);
  const phi = THREE.MathUtils.clamp(phiRaw, minPhi, maxPhi);

  const { L1, L2, L3, maxReach } = chain;
  const minReach = Math.max(Math.abs(L1 - L2) * 0.65, 0.012);
  const dGoal = THREE.MathUtils.clamp(Math.hypot(x, y), minReach, maxReach);

  // Natural progressive distal curl blended with explicit tipHookAngleRad
  const curlFrac = THREE.MathUtils.clamp((maxReach - dGoal) / Math.max(maxReach * 0.52, 0.01), 0, 1);
  const theta3Min = -0.06;
  const theta3Max = THREE.MathUtils.degToRad(85);
  const theta3 = THREE.MathUtils.clamp(curlFrac * 0.68 + tipHookAngleRad, theta3Min, theta3Max);

  // Virtual segment L23 connecting p2 -> tip for rigid angle theta3 at p3
  const L23 = Math.max(
    Math.sqrt(L2 * L2 + L3 * L3 + 2 * L2 * L3 * Math.cos(theta3)),
    1e-4
  );
  const gamma = Math.atan2(L3 * Math.sin(theta3), L2 + L3 * Math.cos(theta3));
  const dMin2 = Math.abs(L1 - L23) + 1e-4;
  const dMax2 = L1 + L23 - 1e-4;
  const dSolved = THREE.MathUtils.clamp(dGoal, dMin2, dMax2);

  const cosAlpha = THREE.MathUtils.clamp(
    (L1 * L1 + dSolved * dSolved - L23 * L23) / (2 * L1 * dSolved),
    -1,
    1
  );
  const alpha = Math.acos(cosAlpha);

  const cosBetaInterior = THREE.MathUtils.clamp(
    (L1 * L1 + L23 * L23 - dSolved * dSolved) / (2 * L1 * L23),
    -1,
    1
  );
  const betaVirtual = Math.PI - Math.acos(cosBetaInterior);

  const theta1 = THREE.MathUtils.clamp(phi - alpha, THREE.MathUtils.degToRad(-15), THREE.MathUtils.degToRad(95));
  const theta2 = THREE.MathUtils.clamp(betaVirtual - gamma, -0.06, THREE.MathUtils.degToRad(115));

  // Build desired world orientation for each phalanx directly from rest orientation + exact plane rotations
  const applyPhalanxWorldAngles = (
    bone: THREE.Bone,
    phalanx: 1 | 2 | 3,
    cumCurlRad: number
  ) => {
    const rest = humanoidRig.restPose.get(bone.name);
    if (!rest) return;
    const pRestDir = new THREE.Vector3();
    const pRestAxis = computeFingerCurlAxisCharSpace(frame, side, finger, phalanx, pRestDir);
    if (!pRestAxis) return;

    // Rest bone axes transformed into hand-live frame + splay
    const curRestDirLive = pRestDir.clone().applyQuaternion(handDeltaWorld).applyQuaternion(qSplay).normalize();
    const curRestAxisLive = pRestAxis.clone().applyQuaternion(handDeltaWorld).applyQuaternion(qSplay).normalize();

    const desDir = fForwardSplayed
      .clone()
      .multiplyScalar(Math.cos(cumCurlRad))
      .addScaledVector(fCurlIn, Math.sin(cumCurlRad))
      .normalize();

    // Right-handed basis (Z = X x Y, det = +1) from live rest direction to target direction
    const curPerp = new THREE.Vector3().crossVectors(curRestDirLive, curRestAxisLive).normalize();
    const desPerp = new THREE.Vector3().crossVectors(desDir, fCurlAxisSplayed).normalize();

    const mCur = _mat4.makeBasis(curRestDirLive, curRestAxisLive, curPerp);
    const qCur = new THREE.Quaternion().setFromRotationMatrix(mCur);
    const mDes = _mat4.makeBasis(desDir, fCurlAxisSplayed, desPerp);
    const qDes = new THREE.Quaternion().setFromRotationMatrix(mDes);

    const rotWorld = qDes.multiply(qCur.invert()).normalize();
    const targetWorldQ = rotWorld
      .multiply(qSplay)
      .multiply(handDeltaWorld)
      .multiply(rest.worldQuaternion)
      .normalize();
    scaleSafeSetBoneWorldQuat(bone, targetWorldQ);
    bone.updateWorldMatrix(true, true);
  };

  applyPhalanxWorldAngles(chain.b1, 1, theta1);
  applyPhalanxWorldAngles(chain.b2, 2, theta1 + theta2);
  applyPhalanxWorldAngles(chain.b3, 3, theta1 + theta2 + theta3);

  const solvedAfter = getFingerChainGeometry(runtime, side, finger);
  return {
    solvedTipPos: solvedAfter ? solvedAfter.tipPos : chain.tipPos.clone(),
    rootWorldPos: chain.p1.clone(),
    maxReach,
    distFromRoot: rawDist,
    clampedSplayRad: splayRad,
    theta3Rad: theta3,
  };
}

/**
 * Captures the live local quaternions of all finger phalanges (and explicit metacarpals if any)
 * so hand spread / fingertip IK drags can apply incremental deltas on top of the current pose
 * without ever resetting previous FK or IK edits.
 */
export function snapshotHandBoneQuats(
  runtime: CharacterRuntime,
  side: HandSide
): Map<string, THREE.Quaternion> {
  const map = new Map<string, THREE.Quaternion>();
  const { humanoidRig } = runtime;
  const prefix = side === 'left' ? 'LeftHand' : 'RightHand';

  const { bones: palmRayBones, hasExplicitMetacarpals } = resolvePalmRayBones(humanoidRig, side);
  if (hasExplicitMetacarpals) {
    for (const ray of ['index', 'middle', 'ring', 'pinky'] as const) {
      const mBone = palmRayBones[ray];
      if (mBone) map.set(mBone.name, mBone.quaternion.clone());
    }
  }

  for (const finger of FINGER_NAMES) {
    const cap = FINGER_CAPITALIZED[finger];
    for (const phalanx of [1, 2, 3] as const) {
      const bone = humanoidRig.getBone(`${prefix}${cap}${phalanx}`);
      if (bone) map.set(bone.name, bone.quaternion.clone());
    }
  }
  return map;
}

/**
 * Applies ONLY the relative spread/cupping delta (`deltaSpread = nextSpread - startSpread`)
 * on top of the captured live local quaternions for every finger and metacarpal bone.
 * Unlike `applyHandPoseWithPalmSpread`, this never resets existing finger curls, FK edits,
 * or fingertip IK poses when touching or dragging the spread diamond.
 */
export function applyIncrementalPalmSpreadDelta(
  runtime: CharacterRuntime,
  side: HandSide,
  baseLocalQuats: Map<string, THREE.Quaternion>,
  deltaSpread: number
): void {
  const { humanoidRig } = runtime;
  if (!humanoidRig.hasFingers) return;

  const prefix = side === 'left' ? 'LeftHand' : 'RightHand';
  const frame = computeHandPalmFrame(humanoidRig, side);
  const { palmNormal, acrossPalm, palmForward, sideSign } = frame;

  // Axis for palm cupping around longitudinal palm axis: rotating acrossPalm -> palmNormal
  _tmpCupAxis.crossVectors(acrossPalm, palmNormal);
  if (_tmpCupAxis.lengthSq() < 1e-6) _tmpCupAxis.copy(palmForward);
  _tmpCupAxis.normalize();

  const d = THREE.MathUtils.clamp(deltaSpread, -2, 2);
  const { bones: palmRayBones, hasExplicitMetacarpals } = resolvePalmRayBones(humanoidRig, side);

  const metaFanDelta: Record<PalmRayFinger, number> = {
    index: 0.04,
    middle: -0.05,
    ring: -0.15,
    pinky: -0.26,
  };
  const metaCupDelta: Record<PalmRayFinger, number> = {
    index: 0.0,
    middle: 0.12,
    ring: 0.28,
    pinky: 0.44,
  };

  if (hasExplicitMetacarpals) {
    for (const ray of ['index', 'middle', 'ring', 'pinky'] as const) {
      const mBone = palmRayBones[ray];
      const baseQ = mBone ? baseLocalQuats.get(mBone.name) : undefined;
      const mRest = mBone ? humanoidRig.restPose.get(mBone.name) : undefined;
      if (!mBone || !baseQ || !mRest) continue;

      _qSpread.setFromAxisAngle(palmNormal, sideSign * d * metaFanDelta[ray] * 0.65);
      _qCup.setFromAxisAngle(_tmpCupAxis, -d * metaCupDelta[ray] * 0.36);
      _qCharDelta.copy(_qSpread).multiply(_qCup);

      const localDelta = _q1
        .copy(mRest.worldQuaternion)
        .invert()
        .multiply(_qCharDelta)
        .multiply(mRest.worldQuaternion);
      mBone.quaternion.copy(baseQ).multiply(localDelta).normalize();
    }
  }

  // Relative lateral fan weight per finger (thumb opens opposite, pinky fans furthest outward)
  const fanDeltaWeights: Record<FingerName, number> = {
    thumb: 0.44,
    index: 0.32,
    middle: 0.04,
    ring: -0.22,
    pinky: -0.44,
  };
  // Mild uniform curl response when crunching inward (< 0) or relaxing flat (> 0)
  const curlPerSpread: Record<FingerName, number> = {
    thumb: -0.24,
    index: -0.26,
    middle: -0.28,
    ring: -0.32,
    pinky: -0.34,
  };

  for (const finger of FINGER_NAMES) {
    const cap = FINGER_CAPITALIZED[finger];
    for (const phalanx of [1, 2, 3] as const) {
      const bone = humanoidRig.getBone(`${prefix}${cap}${phalanx}`);
      const baseQ = bone ? baseLocalQuats.get(bone.name) : undefined;
      const rest = bone ? humanoidRig.restPose.get(bone.name) : undefined;
      if (!bone || !baseQ || !rest) continue;

      const curlAxis = computeFingerCurlAxisCharSpace(frame, side, finger, phalanx, _v3);
      if (!curlAxis) continue;

      const curlFrac = phalanx === 1 ? 0.55 : phalanx === 2 ? 0.85 : 0.65;
      _qCurl.setFromAxisAngle(curlAxis, d * curlPerSpread[finger] * curlFrac);

      if (phalanx === 1) {
        if (finger === 'thumb') {
          _tmpSpreadAxis.crossVectors(_v3, curlAxis);
          if (_tmpSpreadAxis.lengthSq() < 1e-6) _tmpSpreadAxis.copy(palmNormal);
          _tmpSpreadAxis.normalize();
          _qSpread.setFromAxisAngle(_tmpSpreadAxis, d * fanDeltaWeights.thumb * 0.45);
          _qCharDelta.copy(_qSpread).multiply(_qCurl);
        } else {
          _qSpread.setFromAxisAngle(palmNormal, sideSign * d * fanDeltaWeights[finger] * 0.38);
          if (!hasExplicitMetacarpals) {
            const ray = finger as PalmRayFinger;
            _qCup.setFromAxisAngle(_tmpCupAxis, -d * metaCupDelta[ray] * 0.28);
            _qCharDelta.copy(_qCup).multiply(_qSpread).multiply(_qCurl);
          } else {
            _qCharDelta.copy(_qSpread).multiply(_qCurl);
          }
        }
      } else {
        _qCharDelta.copy(_qCurl);
      }

      const localDelta = _q1
        .copy(rest.worldQuaternion)
        .invert()
        .multiply(_qCharDelta)
        .multiply(rest.worldQuaternion);
      bone.quaternion.copy(baseQ).multiply(localDelta).normalize();
    }
  }

  runtime.rootGroup.updateMatrixWorld(true);
}

/**
 * Incremental 3-bone Finger IK solver starting strictly from the finger's LIVE snapshot
 * quaternions (`baseLocalQuats`). Touching the controller or dragging by 0px leaves the
 * finger 100% untouched — dragging smoothly adds CCD joint rotations on top of the current
 * pose toward `targetWorldPos`, preserving prior FK/spread/hook orientations.
 */
export function solveFingerIKIncremental(
  runtime: CharacterRuntime,
  side: HandSide,
  finger: FingerName,
  baseLocalQuats: { b1: THREE.Quaternion; b2: THREE.Quaternion; b3: THREE.Quaternion },
  targetWorldPos: THREE.Vector3,
  iterations = 14
): FingerIKResult | null {
  const chain = getFingerChainGeometry(runtime, side, finger);
  if (!chain) return null;

  // Restore exact live drag-start pose first so dragging back toward start restores cleanly
  chain.b1.quaternion.copy(baseLocalQuats.b1);
  chain.b2.quaternion.copy(baseLocalQuats.b2);
  chain.b3.quaternion.copy(baseLocalQuats.b3);
  runtime.rootGroup.updateMatrixWorld(true);

  const jointP = new THREE.Vector3();
  const tipP = new THREE.Vector3();
  const toTip = new THREE.Vector3();
  const toTarget = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const worldQ = new THREE.Quaternion();
  const stepQ = new THREE.Quaternion();

  // Compute virtual tip position helper (handles Mixamo *4 nub or inferred tip offset)
  const tipLocalOffset = new THREE.Vector3();
  if (!chain.b4) {
    chain.b3.updateWorldMatrix(true, false);
    tipLocalOffset.copy(chain.tipPos);
    chain.b3.worldToLocal(tipLocalOffset);
  }
  const readLiveTip = (out: THREE.Vector3) => {
    if (chain.b4) {
      chain.b4.getWorldPosition(out);
    } else {
      out.copy(tipLocalOffset);
      chain.b3.localToWorld(out);
    }
  };

  // Check if target is essentially equal to starting fingertip — exit immediately with ZERO change
  readLiveTip(tipP);
  const startRoot = new THREE.Vector3();
  chain.b1.getWorldPosition(startRoot);
  const rawDist = targetWorldPos.distanceTo(startRoot);
  if (tipP.distanceTo(targetWorldPos) < 1e-4) {
    return {
      solvedTipPos: tipP,
      rootWorldPos: startRoot,
      maxReach: chain.maxReach,
      distFromRoot: rawDist,
      clampedSplayRad: 0,
      theta3Rad: 0,
    };
  }

  // Softly clamp target direction to maxReach so limb extends cleanly toward over-reached target
  const goal = _v4.copy(targetWorldPos);
  if (rawDist > chain.maxReach) {
    goal.sub(startRoot).normalize().multiplyScalar(chain.maxReach).add(startRoot);
  }

  // Compute anatomical curl hinge axis & lateral splay axis for each phalanx in live world space
  // so PIP (b2) and DIP (b3) ONLY bend on their single hinge axis while only the base (b1) can splay.
  const { humanoidRig } = runtime;
  const prefix = side === 'left' ? 'LeftHand' : 'RightHand';
  const handBone = humanoidRig.getBone(prefix);
  const handRest = handBone ? humanoidRig.restPose.get(handBone.name) : undefined;
  const frame = computeHandPalmFrame(humanoidRig, side);
  const handDeltaWorld = new THREE.Quaternion();
  if (handBone && handRest) {
    extractWorldRotationQuat(handBone, _qWorld);
    _qHandRestInv.copy(handRest.worldQuaternion).invert();
    handDeltaWorld.copy(_qWorld).multiply(_qHandRestInv).normalize();
  }

  const getHingeAxisWorld = (phalanx: 1 | 2 | 3, outAxis: THREE.Vector3, outDir?: THREE.Vector3): boolean => {
    const restDir = outDir ?? new THREE.Vector3();
    const restAxis = computeFingerCurlAxisCharSpace(frame, side, finger, phalanx, restDir);
    if (!restAxis) return false;
    outAxis.copy(restAxis).applyQuaternion(handDeltaWorld).normalize();
    if (outDir) {
      outDir.applyQuaternion(handDeltaWorld).normalize();
    }
    return true;
  };

  // Weighted CCD from distal (b3) -> middle (b2) -> base (b1)
  // b3 and b2 are strict 1-DOF hinges (curl axis only); only b1 may splay laterally (still zero axial twist).
  const b1DirWorld = new THREE.Vector3();
  const b1CurlAxis = new THREE.Vector3();
  const b2CurlAxis = new THREE.Vector3();
  const b3CurlAxis = new THREE.Vector3();
  const hasB1Axis = getHingeAxisWorld(1, b1CurlAxis, b1DirWorld);
  const hasB2Axis = getHingeAxisWorld(2, b2CurlAxis);
  const hasB3Axis = getHingeAxisWorld(3, b3CurlAxis);
  const b1SplayAxis = new THREE.Vector3();
  if (hasB1Axis) {
    // Axis perpendicular to both finger direction and curl axis => lateral splay without twist
    b1SplayAxis.crossVectors(b1DirWorld, b1CurlAxis);
    if (b1SplayAxis.lengthSq() > 1e-6) b1SplayAxis.normalize();
  }

  // Track cumulative hinge angles from drag-start for clean clamping
  const joints: Array<{
    bone: THREE.Bone;
    phalanx: 1 | 2 | 3;
    weight: number;
    hingeAxis: THREE.Vector3 | null;
    minDelta: number;
    maxDelta: number;
  }> = [
    { bone: chain.b3, phalanx: 3, weight: 0.45, hingeAxis: hasB3Axis ? b3CurlAxis : null, minDelta: -0.9, maxDelta: 1.5 },
    { bone: chain.b2, phalanx: 2, weight: 0.65, hingeAxis: hasB2Axis ? b2CurlAxis : null, minDelta: -1.1, maxDelta: 1.95 },
    { bone: chain.b1, phalanx: 1, weight: 0.82, hingeAxis: hasB1Axis ? b1CurlAxis : null, minDelta: -0.9, maxDelta: 1.75 },
  ];

  const cumCurl: Record<1 | 2 | 3, number> = { 1: 0, 2: 0, 3: 0 };
  let cumSplay = 0;
  const maxSplay = THREE.MathUtils.degToRad(finger === 'thumb' ? 32 : 22);
  const toTipProj = new THREE.Vector3();
  const toTargetProj = new THREE.Vector3();
  const crossTmp = new THREE.Vector3();
  const liveHinge = new THREE.Vector3();

  for (let iter = 0; iter < iterations; iter++) {
    readLiveTip(tipP);
    if (tipP.distanceTo(goal) < 0.0008) break;

    for (const j of joints) {
      j.bone.updateWorldMatrix(true, false);
      j.bone.getWorldPosition(jointP);
      readLiveTip(tipP);

      toTip.subVectors(tipP, jointP);
      toTarget.subVectors(goal, jointP);
      const lenTip = toTip.length();
      const lenTgt = toTarget.length();
      if (lenTip < 1e-5 || lenTgt < 1e-5) continue;

      toTip.divideScalar(lenTip);
      toTarget.divideScalar(lenTgt);

      if (j.hingeAxis) {
        // Transform hinge axis by parent splay when b1 has splayed so b2/b3 curl strictly in the finger's plane
        liveHinge.copy(j.hingeAxis);
        if (j.phalanx > 1 && b1SplayAxis.lengthSq() > 0.5 && Math.abs(cumSplay) > 1e-5) {
          stepQ.setFromAxisAngle(b1SplayAxis, cumSplay);
          liveHinge.applyQuaternion(stepQ).normalize();
        }

        // 1. Curl component around the single anatomical hinge axis
        toTipProj.copy(toTip).addScaledVector(liveHinge, -toTip.dot(liveHinge));
        toTargetProj.copy(toTarget).addScaledVector(liveHinge, -toTarget.dot(liveHinge));
        const pLenA = toTipProj.length();
        const pLenB = toTargetProj.length();
        if (pLenA > 1e-5 && pLenB > 1e-5) {
          toTipProj.divideScalar(pLenA);
          toTargetProj.divideScalar(pLenB);
          crossTmp.crossVectors(toTipProj, toTargetProj);
          const sinA = crossTmp.dot(liveHinge);
          const cosA = THREE.MathUtils.clamp(toTipProj.dot(toTargetProj), -1, 1);
          const signedCurl = Math.atan2(sinA, cosA);
          let stepCurl = THREE.MathUtils.clamp(signedCurl * j.weight, -0.42, 0.42);
          const nextCum = THREE.MathUtils.clamp(cumCurl[j.phalanx] + stepCurl, j.minDelta, j.maxDelta);
          stepCurl = nextCum - cumCurl[j.phalanx];
          if (Math.abs(stepCurl) > 1e-5) {
            cumCurl[j.phalanx] = nextCum;
            stepQ.setFromAxisAngle(liveHinge, stepCurl);
            extractWorldRotationQuat(j.bone, worldQ);
            worldQ.premultiply(stepQ).normalize();
            scaleSafeSetBoneWorldQuat(j.bone, worldQ);
            j.bone.updateWorldMatrix(true, true);
          }
        }

        // 2. ONLY the finger base (b1) gets lateral splay (abduction/adduction) — zero axial twist anywhere
        if (j.phalanx === 1 && b1SplayAxis.lengthSq() > 0.5) {
          j.bone.updateWorldMatrix(true, false);
          j.bone.getWorldPosition(jointP);
          readLiveTip(tipP);
          toTip.subVectors(tipP, jointP);
          toTarget.subVectors(goal, jointP);
          const l1 = toTip.length();
          const l2 = toTarget.length();
          if (l1 > 1e-5 && l2 > 1e-5) {
            toTip.divideScalar(l1);
            toTarget.divideScalar(l2);
            toTipProj.copy(toTip).addScaledVector(b1SplayAxis, -toTip.dot(b1SplayAxis));
            toTargetProj.copy(toTarget).addScaledVector(b1SplayAxis, -toTarget.dot(b1SplayAxis));
            const sLenA = toTipProj.length();
            const sLenB = toTargetProj.length();
            if (sLenA > 1e-5 && sLenB > 1e-5) {
              toTipProj.divideScalar(sLenA);
              toTargetProj.divideScalar(sLenB);
              crossTmp.crossVectors(toTipProj, toTargetProj);
              const signedSplay = Math.atan2(
                crossTmp.dot(b1SplayAxis),
                THREE.MathUtils.clamp(toTipProj.dot(toTargetProj), -1, 1)
              );
              let stepSplay = THREE.MathUtils.clamp(signedSplay * 0.55, -0.25, 0.25);
              const nextSplay = THREE.MathUtils.clamp(cumSplay + stepSplay, -maxSplay, maxSplay);
              stepSplay = nextSplay - cumSplay;
              if (Math.abs(stepSplay) > 1e-5) {
                cumSplay = nextSplay;
                stepQ.setFromAxisAngle(b1SplayAxis, stepSplay);
                extractWorldRotationQuat(j.bone, worldQ);
                worldQ.premultiply(stepQ).normalize();
                scaleSafeSetBoneWorldQuat(j.bone, worldQ);
                j.bone.updateWorldMatrix(true, true);
              }
            }
          }
        }
      } else {
        // Fallback if palm frame cannot be derived
        const dot = THREE.MathUtils.clamp(toTip.dot(toTarget), -1, 1);
        const angle = Math.acos(dot);
        if (angle < 1e-4) continue;
        axis.crossVectors(toTip, toTarget);
        if (axis.lengthSq() < 1e-8) continue;
        axis.normalize();
        const damped = Math.min(angle * j.weight, 0.45);
        stepQ.setFromAxisAngle(axis, damped);
        extractWorldRotationQuat(j.bone, worldQ);
        worldQ.premultiply(stepQ).normalize();
        scaleSafeSetBoneWorldQuat(j.bone, worldQ);
        j.bone.updateWorldMatrix(true, true);
      }
    }
  }

  readLiveTip(tipP);
  return {
    solvedTipPos: tipP,
    rootWorldPos: startRoot,
    maxReach: chain.maxReach,
    distFromRoot: rawDist,
    clampedSplayRad: 0,
    theta3Rad: 0,
  };
}

/**
 * Applies an incremental world-space rotation directly onto the distal finger phalanx (`b3`)
 * on top of its captured live snapshot quaternion — preserves the entire rest of the finger pose.
 */
export function applyDistalFingerRotationIncremental(
  runtime: CharacterRuntime,
  side: HandSide,
  finger: FingerName,
  baseLocalQuatB3: THREE.Quaternion,
  worldDeltaQuat: THREE.Quaternion
): void {
  const prefix = side === 'left' ? 'LeftHand' : 'RightHand';
  const b3 = runtime.humanoidRig.getBone(`${prefix}${FINGER_CAPITALIZED[finger]}3`);
  if (!b3) return;
  b3.quaternion.copy(baseLocalQuatB3);
  b3.updateWorldMatrix(true, false);
  extractWorldRotationQuat(b3, _qWorld);
  _q2.copy(worldDeltaQuat).multiply(_qWorld).normalize();
  scaleSafeSetBoneWorldQuat(b3, _q2);
  b3.updateWorldMatrix(true, true);
}


import * as THREE from 'three';
import {
  captureEffectorRotationsFromSkeleton,
  captureIKTargetsFromSkeleton,
  computeCharacterForwardWorld,
} from '../../core/ik';
import { getLimbChainInfo, resolveIKReleaseTarget } from '../../core/ikSnapBack';
import { snapshotBoneTransforms } from '../../core/poseService';
import { extractWorldRotationQuat } from '../../core/rigAdapter';
import type {
  AutoposeSettings,
  CharacterData,
  CharacterRuntime,
  IKTargetKey,
} from '../../core/types';
import { useStudioStore } from '../../store/useStudioStore';
import {
  captureFootRestLocalUp,
  capturePoseSnapshotBuffer,
  captureRestPoseSnapshotBuffer,
  createFootStepState,
  createPoseSnapshotBuffer,
  getAutoposeSlotIndex,
  restorePoseSnapshotBuffer,
  solveAutoposeFrame,
  type AutoposeBodySlot,
  type AutoposePinTarget,
  type FootStepState,
  type PoseSnapshotBuffer,
} from './autoposeSolver';

const TARGET_KEY_TO_SLOT: Record<IKTargetKey, AutoposeBodySlot> = {
  hips: 'Hips',
  chest: 'Spine2',
  head: 'Head',
  leftHand: 'LeftHand',
  rightHand: 'RightHand',
  leftFoot: 'LeftFoot',
  rightFoot: 'RightFoot',
  leftElbowPole: 'LeftForeArm',
  rightElbowPole: 'RightForeArm',
  leftKneePole: 'LeftLeg',
  rightKneePole: 'RightLeg',
};

const MIRROR_SLOT_MAP: Partial<Record<AutoposeBodySlot, AutoposeBodySlot>> = {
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
};

const LIMB_EFFECTOR_TARGET_KEY: Partial<
  Record<AutoposeBodySlot, 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot'>
> = {
  LeftHand: 'leftHand',
  RightHand: 'rightHand',
  LeftFoot: 'leftFoot',
  RightFoot: 'rightFoot',
};

export interface AutoposeDragSession {
  characterId: string;
  runtime: CharacterRuntime;
  draggedSlot: AutoposeBodySlot;
  displayLabel: string;
  targetKey: IKTargetKey | null;
  boneName: string;
  dragPlane: THREE.Plane;
  grabOffsetWorld: THREE.Vector3;
  rawTargetWorldPos: THREE.Vector3;
  targetWorldPos: THREE.Vector3;
  targetWorldQuat: THREE.Quaternion;
  useOrientation: boolean;
  mirrorSlot: AutoposeBodySlot | null;
  mirrorTargetWorldPos: THREE.Vector3;
  pins: AutoposePinTarget[];
  explicitPinSlots: Set<AutoposeBodySlot>;
  stanceCenterWorld: THREE.Vector3;
  maxLegReach: number;
  startJointHeight: number;
  startHipsPosWorld: THREE.Vector3;
  moved: boolean;
  historyPushed: boolean;
  shiftHeld: boolean;
  lastLimbOnly: boolean;
}

export interface AutoposeEndDragResult {
  moved: boolean;
  snapAnimation: {
    targetKey: 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot';
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
  } | null;
}

export class AutoposeController {
  private originalPoseByCharId = new Map<string, PoseSnapshotBuffer>();
  private lastDragStartByCharId = new Map<string, PoseSnapshotBuffer>();
  private restPoseScratch = createPoseSnapshotBuffer();
  private startDragPose = createPoseSnapshotBuffer();
  private leftStep = createFootStepState();
  private rightStep = createFootStepState();
  private activeSession: AutoposeDragSession | null = null;

  // Scratch objects (avoid alloc in drag loop)
  private readonly _rayHit = new THREE.Vector3();
  private readonly _fwd = new THREE.Vector3();
  private readonly _hipsWorld = new THREE.Vector3();
  private readonly _leftAxis = new THREE.Vector3();
  private readonly _upAxis = new THREE.Vector3(0, 1, 0);
  private readonly _camDir = new THREE.Vector3();
  private readonly _mirrorDelta = new THREE.Vector3();

  public isDragging(): boolean {
    return this.activeSession !== null;
  }

  public hasActiveStep(): boolean {
    return this.leftStep.stepping || this.rightStep.stepping;
  }

  public hasPendingTargetMotion(): boolean {
    const sess = this.activeSession;
    if (!sess || !sess.moved) return false;
    return sess.rawTargetWorldPos.distanceToSquared(sess.targetWorldPos) > 1e-6;
  }

  public getActiveSession(): AutoposeDragSession | null {
    return this.activeSession;
  }

  public getStartDragPose(charId: string): PoseSnapshotBuffer | null {
    if (this.activeSession && this.activeSession.characterId === charId) {
      return this.startDragPose;
    }
    return this.lastDragStartByCharId.get(charId) ?? null;
  }

  public captureOriginalPose(charId: string, runtime: CharacterRuntime): void {
    let buf = this.originalPoseByCharId.get(charId);
    if (!buf) {
      buf = createPoseSnapshotBuffer();
      this.originalPoseByCharId.set(charId, buf);
    }
    capturePoseSnapshotBuffer(runtime, buf);
  }

  public removeCharacter(charId: string): void {
    this.originalPoseByCharId.delete(charId);
    this.lastDragStartByCharId.delete(charId);
    if (this.activeSession?.characterId === charId) {
      this.activeSession = null;
    }
  }

  public resolveSlotFromTargetKey(
    runtime: CharacterRuntime,
    targetKey: IKTargetKey
  ): AutoposeBodySlot | null {
    const preferred = TARGET_KEY_TO_SLOT[targetKey];
    if (preferred && runtime.humanoidRig.getBone(preferred)) return preferred;
    if (targetKey === 'chest') {
      if (runtime.humanoidRig.getBone('Spine1')) return 'Spine1';
      if (runtime.humanoidRig.getBone('Spine')) return 'Spine';
    }
    return null;
  }

  /**
   * Resolves picked bone name / slot to an Autopose body slot.
   * Finger bones from skin-weight mesh clicks map to Wrist (`LeftHand`/`RightHand`),
   * toes map to Foot (`LeftFoot`/`RightFoot`). Hand controllers keep fingers separate.
   */
  public resolveSlotFromBone(
    runtime: CharacterRuntime,
    bone: THREE.Bone
  ): AutoposeBodySlot | null {
    const directSlot = runtime.humanoidRig.boneToSlot.get(bone.name);
    if (directSlot) {
      if (getAutoposeSlotIndex(directSlot) >= 0) {
        return directSlot as AutoposeBodySlot;
      }
      if (directSlot.startsWith('LeftHand')) return 'LeftHand';
      if (directSlot.startsWith('RightHand')) return 'RightHand';
      if (directSlot === 'LeftToeBase') return 'LeftFoot';
      if (directSlot === 'RightToeBase') return 'RightFoot';
    }

    // Walk up hierarchy to nearest canonical body bone
    let cur: THREE.Object3D | null = bone;
    while (cur) {
      const s = runtime.humanoidRig.boneToSlot.get(cur.name);
      if (s && getAutoposeSlotIndex(s) >= 0) {
        return s as AutoposeBodySlot;
      }
      cur = cur.parent;
    }
    return null;
  }

  /**
   * Builds hard pin constraints combining explicit user pins and `plantFeet` auto-anchoring.
   * Tracks which slots are explicit user pins so only auto-planted feet may step.
   */
  private buildActivePins(
    runtime: CharacterRuntime,
    char: CharacterData,
    draggedSlot: AutoposeBodySlot,
    settings: AutoposeSettings
  ): { pins: AutoposePinTarget[]; explicitPinSlots: Set<AutoposeBodySlot>; autoPlantedLeft: boolean; autoPlantedRight: boolean } {
    const pins: AutoposePinTarget[] = [];
    const seenSlots = new Set<AutoposeBodySlot>();
    const explicitPinSlots = new Set<AutoposeBodySlot>();
    let autoPlantedLeft = false;
    let autoPlantedRight = false;

    const pinKeys = new Set<string>(char.ik.pinnedJoints ?? []);
    if (char.ik.pinned.leftHand) pinKeys.add('leftHand');
    if (char.ik.pinned.rightHand) pinKeys.add('rightHand');
    if (char.ik.pinned.leftFoot) pinKeys.add('leftFoot');
    if (char.ik.pinned.rightFoot) pinKeys.add('rightFoot');

    const addPinForSlot = (slot: AutoposeBodySlot, lockOri: boolean, explicit: boolean) => {
      if (slot === draggedSlot) return;
      if (seenSlots.has(slot)) return;
      const b = runtime.humanoidRig.getBone(slot);
      if (!b) return;
      seenSlots.add(slot);
      if (explicit) explicitPinSlots.add(slot);
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      b.getWorldPosition(pos);
      extractWorldRotationQuat(b, quat);
      pins.push({ slot, position: pos, quaternion: quat, lockOrientation: lockOri });
    };

    for (const k of pinKeys) {
      const mapped = (TARGET_KEY_TO_SLOT[k as IKTargetKey] ?? k) as AutoposeBodySlot;
      if (getAutoposeSlotIndex(mapped) < 0) continue;
      addPinForSlot(mapped, mapped === 'LeftFoot' || mapped === 'RightFoot', true);
    }

    // Plant feet automatically anchors any foot resting near the floor unless dragging that foot
    if (settings.plantFeet) {
      const draggingFoot = draggedSlot === 'LeftFoot' || draggedSlot === 'RightFoot';
      const checkPlantFoot = (footSlot: 'LeftFoot' | 'RightFoot', restAnkleY: number) => {
        if (draggingFoot && draggedSlot === footSlot) return;
        if (seenSlots.has(footSlot)) return;
        const b = runtime.humanoidRig.getBone(footSlot);
        if (!b) return;
        b.getWorldPosition(this._hipsWorld);
        if (this._hipsWorld.y - restAnkleY <= 0.1) {
          addPinForSlot(footSlot, true, false);
          if (footSlot === 'LeftFoot') autoPlantedLeft = true;
          if (footSlot === 'RightFoot') autoPlantedRight = true;
        }
      };
      checkPlantFoot('LeftFoot', runtime.restFootClearance.leftAnkleY);
      checkPlantFoot('RightFoot', runtime.restFootClearance.rightAnkleY);
    }

    return { pins, explicitPinSlots, autoPlantedLeft, autoPlantedRight };
  }

  public beginDrag(params: {
    characterId: string;
    runtime: CharacterRuntime;
    charData: CharacterData;
    draggedSlot: AutoposeBodySlot;
    targetKey?: IKTargetKey | null;
    hitWorldPoint?: THREE.Vector3 | null;
    camera: THREE.Camera;
    settings: AutoposeSettings;
    shiftHeld?: boolean;
  }): boolean {
    const {
      characterId,
      runtime,
      charData,
      draggedSlot,
      targetKey = null,
      hitWorldPoint = null,
      camera,
      settings,
      shiftHeld = false,
    } = params;

    const bone = runtime.humanoidRig.getBone(draggedSlot);
    if (!bone) return false;

    runtime.rootGroup.updateMatrixWorld(true);
    capturePoseSnapshotBuffer(runtime, this.startDragPose);

    let lastBuf = this.lastDragStartByCharId.get(characterId);
    if (!lastBuf) {
      lastBuf = createPoseSnapshotBuffer();
      this.lastDragStartByCharId.set(characterId, lastBuf);
    }
    capturePoseSnapshotBuffer(runtime, lastBuf);

    if (!this.originalPoseByCharId.has(characterId)) {
      this.captureOriginalPose(characterId, runtime);
    }

    const { pins, explicitPinSlots, autoPlantedLeft, autoPlantedRight } = this.buildActivePins(
      runtime,
      charData,
      draggedSlot,
      settings
    );

    const initStep = (
      step: FootStepState,
      footSlot: 'LeftFoot' | 'RightFoot',
      isAutoPlanted: boolean,
      ankleY: number
    ) => {
      step.stepping = false;
      step.progress = 0;
      step.cooldownSec = 0;
      step.justLanded = false;
      step.isAutoPlanted = isAutoPlanted;
      step.restLocalUpValid = captureFootRestLocalUp(runtime, footSlot, step.restLocalUp);
      const fb = runtime.humanoidRig.getBone(footSlot);
      if (fb) {
        fb.getWorldPosition(step.plantedPos);
        step.plantedPos.y = Math.max(ankleY, step.plantedPos.y);
        extractWorldRotationQuat(fb, step.plantedQuat);
        step.plantedValid = true;
      } else {
        step.plantedValid = false;
      }
    };

    initStep(this.leftStep, 'LeftFoot', autoPlantedLeft, runtime.restFootClearance.leftAnkleY);
    initStep(this.rightStep, 'RightFoot', autoPlantedRight, runtime.restFootClearance.rightAnkleY);

    const jointPos = new THREE.Vector3();
    bone.getWorldPosition(jointPos);
    const jointQuat = new THREE.Quaternion();
    extractWorldRotationQuat(bone, jointQuat);

    // Compute stance center and leg reach for gentle target envelope clamping
    const stanceCenterWorld = new THREE.Vector3();
    const lFoot = runtime.humanoidRig.getBone('LeftFoot');
    const rFoot = runtime.humanoidRig.getBone('RightFoot');
    const startHipsPosWorld = new THREE.Vector3();
    const hipsBone = runtime.humanoidRig.getBone('Hips');
    if (hipsBone) hipsBone.getWorldPosition(startHipsPosWorld);
    else startHipsPosWorld.copy(jointPos);
    if (lFoot && rFoot) {
      const lp = new THREE.Vector3();
      const rp = new THREE.Vector3();
      lFoot.getWorldPosition(lp);
      rFoot.getWorldPosition(rp);
      stanceCenterWorld.addVectors(lp, rp).multiplyScalar(0.5);
    } else if (lFoot) {
      lFoot.getWorldPosition(stanceCenterWorld);
    } else if (rFoot) {
      rFoot.getWorldPosition(stanceCenterWorld);
    } else {
      stanceCenterWorld.set(startHipsPosWorld.x, 0, startHipsPosWorld.z);
    }
    const leftLimb = runtime.humanoidRig.activeLimbLengths.leftLeg;
    const rightLimb = runtime.humanoidRig.activeLimbLengths.rightLeg;
    const maxLegReach = Math.max(
      0.35,
      Math.max(leftLimb.upper + leftLimb.lower, rightLimb.upper + rightLimb.lower)
    );

    const anchorPoint = hitWorldPoint ? hitWorldPoint.clone() : jointPos.clone();
    camera.getWorldDirection(this._camDir);
    const dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(
      this._camDir,
      anchorPoint
    );
    const grabOffsetWorld = jointPos.clone().sub(anchorPoint);
    const mirrorSlot = MIRROR_SLOT_MAP[draggedSlot] ?? null;

    this.activeSession = {
      characterId,
      runtime,
      draggedSlot,
      displayLabel: bone.name || draggedSlot,
      targetKey,
      boneName: bone.name,
      dragPlane,
      grabOffsetWorld,
      rawTargetWorldPos: jointPos.clone(),
      targetWorldPos: jointPos.clone(),
      targetWorldQuat: jointQuat,
      // Do NOT lock trunk/head orientation rigidly during position drags (prevents spine fighting pinned legs)
      useOrientation: false,
      mirrorSlot,
      mirrorTargetWorldPos: new THREE.Vector3(),
      pins,
      explicitPinSlots,
      stanceCenterWorld,
      maxLegReach,
      startJointHeight: jointPos.y,
      startHipsPosWorld,
      moved: false,
      historyPushed: false,
      shiftHeld,
      lastLimbOnly: shiftHeld,
    };

    return true;
  }

  private computeMirrorTargetWorld(
    runtime: CharacterRuntime,
    sourceTargetWorld: THREE.Vector3,
    out: THREE.Vector3
  ): void {
    const hips = runtime.humanoidRig.getBone('Hips');
    if (!hips) {
      out.copy(sourceTargetWorld);
      return;
    }
    hips.getWorldPosition(this._hipsWorld);
    computeCharacterForwardWorld(runtime, this._fwd);
    this._leftAxis.crossVectors(this._upAxis, this._fwd).normalize();
    if (this._leftAxis.lengthSq() < 1e-6) this._leftAxis.set(1, 0, 0);

    this._mirrorDelta.subVectors(sourceTargetWorld, this._hipsWorld);
    const sideProj = this._mirrorDelta.dot(this._leftAxis);
    out.copy(sourceTargetWorld).addScaledVector(this._leftAxis, -2 * sideProj);
  }

  /**
   * Softly bounds raw drag targets into a physically reasonable envelope around the character
   * so pulling a head/hand off-screen leans/steps cleanly instead of launching or flipping the body.
   */
  private clampTargetSoftly(
    sess: AutoposeDragSession,
    settings: AutoposeSettings,
    out: THREE.Vector3
  ): void {
    const slot = sess.draggedSlot;
    const isFoot = slot === 'LeftFoot' || slot === 'RightFoot';
    const isTrunkOrHead =
      slot === 'Hips' ||
      slot === 'Spine' ||
      slot === 'Spine1' ||
      slot === 'Spine2' ||
      slot === 'Neck' ||
      slot === 'Head';

    if (settings.floorContact) {
      if (isFoot) {
        const minFootY =
          slot === 'LeftFoot'
            ? sess.runtime.restFootClearance.leftAnkleY
            : sess.runtime.restFootClearance.rightAnkleY;
        if (out.y < minFootY) out.y = minFootY;
      } else if (slot === 'Hips') {
        if (out.y < 0.18) out.y = 0.18;
      } else if (isTrunkOrHead) {
        if (out.y < 0.25) out.y = 0.25;
      } else if (out.y < 0.04) {
        out.y = 0.04;
      }
    }

    // Softly saturate upward pull on Head / Spine / Hips when feet are pinned and NOT stepping
    const feetLockedNoStep =
      sess.pins.some((p) => p.slot === 'LeftFoot' || p.slot === 'RightFoot') &&
      !settings.allowStepping;
    if (isTrunkOrHead && feetLockedNoStep) {
      const maxRise = slot === 'Hips' ? 0.14 : 0.22;
      const maxY = sess.startJointHeight + maxRise;
      if (out.y > maxY) {
        const over = out.y - maxY;
        out.y = maxY + 0.08 * Math.tanh(over / 0.12);
      }
      // Also softly limit extreme horizontal pull away from planted stance center
      const maxHoriz = slot === 'Hips' ? sess.maxLegReach * 0.62 : sess.maxLegReach * 0.9;
      const dx = out.x - sess.stanceCenterWorld.x;
      const dz = out.z - sess.stanceCenterWorld.z;
      const hDist = Math.hypot(dx, dz);
      if (hDist > maxHoriz) {
        const softDist = maxHoriz + 0.16 * Math.tanh((hDist - maxHoriz) / 0.25);
        const s = softDist / hDist;
        out.x = sess.stanceCenterWorld.x + dx * s;
        out.z = sess.stanceCenterWorld.z + dz * s;
      }
    } else if (isTrunkOrHead && settings.allowStepping) {
      // Even with stepping, cap vertical lift above standing height so head can never fly off
      const maxY = sess.startJointHeight + (slot === 'Hips' ? 0.12 : 0.18);
      if (out.y > maxY) {
        const over = out.y - maxY;
        out.y = maxY + 0.06 * Math.tanh(over / 0.12);
      }
    }
  }

  public updateDragFromRay(
    ray: THREE.Ray,
    shiftHeld: boolean,
    limbOnlyToggle: boolean,
    settings: AutoposeSettings,
    anatomicalLimits: boolean,
    deltaTimeSec = 1 / 60
  ): { moved: boolean; balanced: boolean | null } {
    const sess = this.activeSession;
    if (!sess) return { moved: false, balanced: null };

    if (!ray.intersectPlane(sess.dragPlane, this._rayHit)) {
      return { moved: false, balanced: null };
    }

    sess.shiftHeld = shiftHeld;
    sess.lastLimbOnly = shiftHeld || limbOnlyToggle;
    sess.rawTargetWorldPos.copy(this._rayHit).add(sess.grabOffsetWorld);
    this.clampTargetSoftly(sess, settings, sess.rawTargetWorldPos);

    // Push single History entry on first actual pointer movement
    if (!sess.historyPushed) {
      const startBonePos = new THREE.Vector3();
      const b = sess.runtime.humanoidRig.getBone(sess.draggedSlot);
      if (b) b.getWorldPosition(startBonePos);
      if (startBonePos.distanceTo(sess.rawTargetWorldPos) > 0.0025) {
        useStudioStore.getState().pushHistory(`Autopose (${sess.draggedSlot})`);
        sess.historyPushed = true;
      } else {
        return { moved: false, balanced: null };
      }
    }

    return this.solveCurrentSessionTarget(
      sess.lastLimbOnly,
      settings,
      anatomicalLimits,
      deltaTimeSec
    );
  }

  /**
   * Advances active stepping and exponential target smoothing when the pointer pauses mid-drag.
   */
  public tickActiveDragAnimation(
    deltaTimeSec: number,
    settings: AutoposeSettings,
    anatomicalLimits: boolean
  ): { moved: boolean; balanced: boolean | null } {
    const sess = this.activeSession;
    if (!sess) return { moved: false, balanced: null };
    if (!this.hasActiveStep() && !this.hasPendingTargetMotion()) {
      return { moved: false, balanced: null };
    }
    return this.solveCurrentSessionTarget(
      sess.lastLimbOnly,
      settings,
      anatomicalLimits,
      deltaTimeSec
    );
  }

  /**
   * Drives Autopose when user moves an active gizmo handle directly.
   */
  public driveTargetWorld(params: {
    worldPos: THREE.Vector3;
    worldQuat?: THREE.Quaternion | null;
    useOrientation?: boolean;
    limbOnly: boolean;
    settings: AutoposeSettings;
    anatomicalLimits: boolean;
    deltaTimeSec?: number;
  }): { moved: boolean; balanced: boolean | null } {
    const sess = this.activeSession;
    if (!sess) return { moved: false, balanced: null };
    sess.lastLimbOnly = params.limbOnly;
    sess.rawTargetWorldPos.copy(params.worldPos);
    this.clampTargetSoftly(sess, params.settings, sess.rawTargetWorldPos);
    if (params.worldQuat) {
      sess.targetWorldQuat.copy(params.worldQuat);
      if (params.useOrientation !== undefined) {
        sess.useOrientation = params.useOrientation;
      }
    }
    if (!sess.historyPushed) {
      useStudioStore.getState().pushHistory(`Autopose (${sess.draggedSlot})`);
      sess.historyPushed = true;
    }
    return this.solveCurrentSessionTarget(
      params.limbOnly,
      params.settings,
      params.anatomicalLimits,
      params.deltaTimeSec ?? 1 / 60
    );
  }

  private syncLandedStepPin(
    sess: AutoposeDragSession,
    footSlot: 'LeftFoot' | 'RightFoot',
    step: FootStepState
  ): void {
    if (!step.justLanded) return;
    step.justLanded = false;
    const pin = sess.pins.find((p) => p.slot === footSlot);
    if (pin) {
      pin.position.copy(step.plantedPos);
      if (pin.quaternion) pin.quaternion.copy(step.plantedQuat);
    }
    // Keep stanceCenterWorld anchored near the updated planted feet
    if (this.leftStep.plantedValid && this.rightStep.plantedValid) {
      sess.stanceCenterWorld
        .addVectors(this.leftStep.plantedPos, this.rightStep.plantedPos)
        .multiplyScalar(0.5);
    }
  }

  private solveCurrentSessionTarget(
    limbOnly: boolean,
    settings: AutoposeSettings,
    anatomicalLimits: boolean,
    rawDt: number
  ): { moved: boolean; balanced: boolean | null } {
    const sess = this.activeSession;
    if (!sess) return { moved: false, balanced: null };

    const dt = Math.max(1 / 120, Math.min(1 / 20, rawDt));

    // Smooth exponential low-pass filter on drag target eliminates high-frequency pointer shake
    const smoothAlpha = 1 - Math.exp(-dt * 26);
    sess.targetWorldPos.lerp(sess.rawTargetWorldPos, smoothAlpha);
    if (sess.targetWorldPos.distanceToSquared(sess.rawTargetWorldPos) < 1e-7) {
      sess.targetWorldPos.copy(sess.rawTargetWorldPos);
    }

    if (settings.mirrorDrag && sess.mirrorSlot) {
      this.computeMirrorTargetWorld(
        sess.runtime,
        sess.targetWorldPos,
        sess.mirrorTargetWorldPos
      );
    }

    let stayCloseRef = this.startDragPose;
    if (settings.stayCloseTo === 'original') {
      stayCloseRef = this.originalPoseByCharId.get(sess.characterId) ?? this.startDragPose;
    } else if (settings.stayCloseTo === 'rest') {
      captureRestPoseSnapshotBuffer(sess.runtime, this.restPoseScratch);
      stayCloseRef = this.restPoseScratch;
    }

    const res = solveAutoposeFrame({
      runtime: sess.runtime,
      settings,
      anatomicalLimits,
      drag: {
        draggedSlot: sess.draggedSlot,
        targetWorldPos: sess.targetWorldPos,
        targetWorldQuat: sess.useOrientation ? sess.targetWorldQuat : null,
        useOrientation: sess.useOrientation,
        mirrorSlot: sess.mirrorSlot,
        mirrorTargetWorldPos: sess.mirrorTargetWorldPos,
        limbOnly,
      },
      pins: sess.pins,
      stayCloseRef,
      leftStep: this.leftStep,
      rightStep: this.rightStep,
      deltaTimeSec: dt,
    });

    // CRITICAL: Keep sess.pins in sync with newly landed foot positions so feet never snap back!
    this.syncLandedStepPin(sess, 'LeftFoot', this.leftStep);
    this.syncLandedStepPin(sess, 'RightFoot', this.rightStep);

    if (res.moved) {
      sess.moved = true;
    }

    const st = useStudioStore.getState();
    if (st.autoposeBalanced !== res.balanced) {
      st.setAutoposeBalanced(res.balanced);
    }

    return { moved: res.moved, balanced: res.balanced };
  }

  public endDrag(snapIKOnRelease: boolean): AutoposeEndDragResult {
    const sess = this.activeSession;
    this.activeSession = null;
    this.leftStep.stepping = false;
    this.rightStep.stepping = false;
    if (!sess) {
      useStudioStore.getState().setAutoposeBalanced(null);
      return { moved: false, snapAnimation: null };
    }
    if (!sess.moved && !sess.historyPushed) {
      return { moved: false, snapAnimation: null };
    }

    // Commit final skeleton pose + IK targets to store in ONE atomic update
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === sess.characterId);
    if (char) {
      const snap = snapshotBoneTransforms(sess.runtime);
      const targets = captureIKTargetsFromSkeleton(sess.runtime);
      const effRots = captureEffectorRotationsFromSkeleton(sess.runtime);
      st.updateCharacter(char.id, {
        boneRotations: snap.boneRotations,
        hipsPosition: snap.hipsPosition,
        ik: {
          ...char.ik,
          targets,
          effectorRotations: effRots,
        },
      });
    }

    // Out-of-reach ease-back on release (using ikSnapBack resolver, never snapping during drag)
    let snapAnimation: AutoposeEndDragResult['snapAnimation'] = null;
    const limbKey = LIMB_EFFECTOR_TARGET_KEY[sess.draggedSlot];
    if (snapIKOnRelease && limbKey) {
      const chainInfo = getLimbChainInfo(sess.runtime, limbKey);
      if (chainInfo) {
        const snapRes = resolveIKReleaseTarget({
          chainRootWorldPos: chainInfo.rootWorldPos,
          releasedWorldPos: sess.targetWorldPos,
          restingEndWorldPos: chainInfo.endWorldPos,
          maxReach: chainInfo.maxReach,
          snapEnabled: true,
        });
        if (snapRes.action === 'animate_snap') {
          snapAnimation = {
            targetKey: limbKey,
            fromPos: sess.targetWorldPos.clone(),
            toPos: snapRes.snapTargetPos.clone(),
          };
        }
      }
    }

    return { moved: true, snapAnimation };
  }

  public cancelAndRestoreCurrentDrag(): boolean {
    const sess = this.activeSession;
    if (!sess) return false;
    restorePoseSnapshotBuffer(sess.runtime, this.startDragPose);
    this.activeSession = null;
    useStudioStore.getState().setAutoposeBalanced(null);
    return true;
  }

  public resetLastDrag(runtime: CharacterRuntime, charId: string): boolean {
    if (this.activeSession && this.activeSession.characterId === charId) {
      restorePoseSnapshotBuffer(runtime, this.startDragPose);
      const targetBone = runtime.humanoidRig.getBone(this.activeSession.draggedSlot);
      if (targetBone) {
        targetBone.getWorldPosition(this.activeSession.targetWorldPos);
      }
      return true;
    }
    const buf = this.lastDragStartByCharId.get(charId);
    if (!buf) return false;
    const st = useStudioStore.getState();
    const char = st.characters.find((c) => c.id === charId);
    if (!char) return false;

    st.pushHistory('Reset drag');
    restorePoseSnapshotBuffer(runtime, buf);
    const snap = snapshotBoneTransforms(runtime);
    const targets = captureIKTargetsFromSkeleton(runtime);
    const effRots = captureEffectorRotationsFromSkeleton(runtime);
    st.updateCharacter(charId, {
      boneRotations: snap.boneRotations,
      hipsPosition: snap.hipsPosition,
      ik: { ...char.ik, targets, effectorRotations: effRots },
    });
    return true;
  }

  /**
   * Computes center & max reach radius for the wireframe reach sphere when dragging hand/foot.
   */
  public getReachSphereInfo(): {
    visible: boolean;
    center: THREE.Vector3;
    radius: number;
  } | null {
    const sess = this.activeSession;
    if (!sess) return null;
    const { humanoidRig } = sess.runtime;
    const slot = sess.draggedSlot;
    let rootSlot: AutoposeBodySlot | null = null;
    let limbKey: 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg' | null = null;

    if (slot === 'LeftHand' || slot === 'LeftForeArm') {
      rootSlot = 'LeftArm';
      limbKey = 'leftArm';
    } else if (slot === 'RightHand' || slot === 'RightForeArm') {
      rootSlot = 'RightArm';
      limbKey = 'rightArm';
    } else if (slot === 'LeftFoot' || slot === 'LeftLeg') {
      rootSlot = 'LeftUpLeg';
      limbKey = 'leftLeg';
    } else if (slot === 'RightFoot' || slot === 'RightLeg') {
      rootSlot = 'RightUpLeg';
      limbKey = 'rightLeg';
    }

    if (!rootSlot || !limbKey) return null;
    const rootBone = humanoidRig.getBone(rootSlot);
    if (!rootBone) return null;

    const center = new THREE.Vector3();
    rootBone.getWorldPosition(center);
    const lengths = humanoidRig.activeLimbLengths[limbKey];
    return {
      visible: true,
      center,
      radius: Math.max(0.15, lengths.upper + lengths.lower),
    };
  }
}

export const autoposeController = new AutoposeController();

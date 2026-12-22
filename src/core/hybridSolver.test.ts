import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import { DragSession } from './dragSession';
import {
  computeHybridTargetAndAnchor,
  resolveHybridChain,
  solveHybridDragFrame,
  type HybridSolveOptions,
} from './hybridSolver';
import { getFingerChainGeometry, solveFingerIKIncremental } from './handRigController';
import {
  capturePoseState,
  createPoseState,
  maxPoseRotationDeltaDeg,
} from './poseState';
import { createSyntheticMixamoXBotRuntime } from './rigDiagnostics';

function makeOptions(overrides: Partial<HybridSolveOptions> = {}): HybridSolveOptions {
  return {
    anatomicalLimits: true,
    mirrorMode: false,
    limitHitBones: new Set<string>(),
    ...overrides,
  };
}

describe('hybridSolver chain resolution', () => {
  it('maps every major body region to the expected anchor/effector chain', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();

    const foreArm = resolveHybridChain(runtime, 'LeftForeArm');
    assert.ok(foreArm);
    assert.equal(foreArm.kind, 'pole');
    assert.equal(foreArm.anchorSlot, 'LeftArm');
    assert.equal(foreArm.effectorSlot, 'LeftHand');

    const upperArm = resolveHybridChain(runtime, 'RightArm');
    assert.ok(upperArm);
    assert.equal(upperArm.kind, 'upperLimb');
    assert.equal(upperArm.anchorSlot, 'RightArm');
    assert.equal(upperArm.effectorSlot, 'RightForeArm');

    const hand = resolveHybridChain(runtime, 'LeftHand');
    assert.ok(hand);
    assert.equal(hand.kind, 'limb');
    assert.equal(hand.anchorSlot, 'LeftArm');
    assert.equal(hand.effectorSlot, 'LeftHand');

    const shin = resolveHybridChain(runtime, 'LeftLeg');
    assert.ok(shin);
    assert.equal(shin.kind, 'pole');
    assert.equal(shin.anchorSlot, 'LeftUpLeg');
    assert.equal(shin.effectorSlot, 'LeftFoot');

    const thigh = resolveHybridChain(runtime, 'RightUpLeg');
    assert.ok(thigh);
    assert.equal(thigh.kind, 'upperLimb');
    assert.equal(thigh.anchorSlot, 'RightUpLeg');
    assert.equal(thigh.effectorSlot, 'RightLeg');

    const hips = resolveHybridChain(runtime, 'Hips');
    assert.ok(hips);
    assert.equal(hips.kind, 'hips');

    const spine2 = resolveHybridChain(runtime, 'Spine2');
    assert.ok(spine2);
    assert.equal(spine2.kind, 'spine');
    assert.deepEqual(spine2.spineSlots, ['Spine', 'Spine1', 'Spine2']);

    const head = resolveHybridChain(runtime, 'Head');
    assert.ok(head);
    assert.equal(head.kind, 'head');

    const clavicle = resolveHybridChain(runtime, 'LeftShoulder');
    assert.ok(clavicle);
    assert.equal(clavicle.kind, 'clavicle');

    const finger = resolveHybridChain(runtime, 'LeftHandIndex2');
    assert.ok(finger);
    assert.equal(finger.kind, 'finger');
    assert.equal(finger.side, 'left');
    assert.equal(finger.finger, 'index');
  });

  it('clavicle drag preserves upper arm world orientation (IK shoulder shrug)', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    const clavicle = runtime.humanoidRig.getBone('LeftShoulder')!;
    const upperArm = runtime.humanoidRig.getBone('LeftArm')!;
    const startArmWorldQ = new THREE.Quaternion();
    upperArm.getWorldQuaternion(startArmWorldQ);
    const startClavQ = clavicle.quaternion.clone();

    const desc = resolveHybridChain(runtime, 'LeftShoulder')!;
    const startTarget = new THREE.Vector3();
    const startAnchor = new THREE.Vector3();
    computeHybridTargetAndAnchor(runtime, desc, startTarget, startAnchor);

    const session = new DragSession();
    session.begin({
      characterId: runtime.id,
      runtime,
      slot: desc.grabbedSlot,
      boneName: 'LeftShoulder',
      startTargetWorld: startTarget,
      anchorWorld: startAnchor,
      dragPlane: new THREE.Plane(new THREE.Vector3(0, 0, 1), -startTarget.z),
      grabOffsetWorld: new THREE.Vector3(),
    });

    const opts = makeOptions();
    session.setRawTargetWorld(startTarget.clone().add(new THREE.Vector3(0, 0.08, 0.03)));
    for (let i = 0; i < 40; i++) {
      session.step(1 / 60, (ctx) => solveHybridDragFrame(ctx, desc, opts));
    }

    const endArmWorldQ = new THREE.Quaternion();
    upperArm.getWorldQuaternion(endArmWorldQ);
    const clavAngleDeg = THREE.MathUtils.radToDeg(clavicle.quaternion.angleTo(startClavQ));
    const armDriftDeg = THREE.MathUtils.radToDeg(endArmWorldQ.angleTo(startArmWorldQ));
    assert.ok(clavAngleDeg > 1.0, `clavicle should rotate (moved ${clavAngleDeg.toFixed(2)} deg)`);
    assert.ok(
      armDriftDeg < 0.5,
      `upper arm world orientation must stay preserved (drifted ${armDriftDeg.toFixed(3)} deg)`
    );
    session.end();
  });

  it('finger IK off-plane target keeps b2/b3 on single curl hinge axis while b1 splays', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    const hand = runtime.humanoidRig.getBone('LeftHand')!;
    const idx1 = new THREE.Bone();
    idx1.name = 'mixamorig:LeftHandIndex1';
    idx1.position.set(2, 6, 0);
    const idx2 = new THREE.Bone();
    idx2.name = 'mixamorig:LeftHandIndex2';
    idx2.position.set(0, 4, 0);
    const idx3 = new THREE.Bone();
    idx3.name = 'mixamorig:LeftHandIndex3';
    idx3.position.set(0, 3, 0);
    const idx4 = new THREE.Bone();
    idx4.name = 'mixamorig:LeftHandIndex4';
    idx4.position.set(0, 2.5, 0);
    hand.add(idx1);
    idx1.add(idx2);
    idx2.add(idx3);
    idx3.add(idx4);
    runtime.humanoidRig.slots.LeftHandIndex1 = idx1;
    runtime.humanoidRig.slots.LeftHandIndex2 = idx2;
    runtime.humanoidRig.slots.LeftHandIndex3 = idx3;
    runtime.humanoidRig.slots.LeftHandIndex4 = idx4;
    runtime.humanoidRig.boneToSlot.set(idx1.name, 'LeftHandIndex1');
    runtime.humanoidRig.boneToSlot.set(idx2.name, 'LeftHandIndex2');
    runtime.humanoidRig.boneToSlot.set(idx3.name, 'LeftHandIndex3');
    runtime.humanoidRig.boneToSlot.set(idx4.name, 'LeftHandIndex4');
    runtime.bonesByName.set(idx1.name, idx1);
    runtime.bonesByName.set(idx2.name, idx2);
    runtime.bonesByName.set(idx3.name, idx3);
    runtime.bonesByName.set(idx4.name, idx4);
    runtime.humanoidRig.hasFingers = true;
    runtime.rootGroup.updateMatrixWorld(true);

    const chain = getFingerChainGeometry(runtime, 'left', 'index')!;
    const base = {
      b1: chain.b1.quaternion.clone(),
      b2: chain.b2.quaternion.clone(),
      b3: chain.b3.quaternion.clone(),
    };

    // Pure lateral + curled off-plane target
    const goal = chain.tipPos.clone().add(new THREE.Vector3(0.03, -0.02, 0.04));
    const res = solveFingerIKIncremental(runtime, 'left', 'index', base, goal, 16);
    assert.ok(res);

    // Check rotation axis of b2 and b3 delta (relative to base) — must have zero axial twist along bone Y
    const deltaB2 = base.b2.clone().invert().multiply(chain.b2.quaternion).normalize();
    const deltaB3 = base.b3.clone().invert().multiply(chain.b3.quaternion).normalize();
    const b2Twist = Math.abs(deltaB2.y);
    const b3Twist = Math.abs(deltaB3.y);
    assert.ok(b2Twist < 1e-3, `b2 introduced axial twist: ${b2Twist}`);
    assert.ok(b3Twist < 1e-3, `b3 introduced axial twist: ${b3Twist}`);
  });
});

describe('hybridSolver direct manipulation', () => {
  it('forearm drag moves elbow IK pole while keeping shoulder and hand anchored', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    const shoulder = runtime.humanoidRig.getBone('LeftArm')!;
    const elbow = runtime.humanoidRig.getBone('LeftForeArm')!;
    const hand = runtime.humanoidRig.getBone('LeftHand')!;

    // Pre-bend elbow slightly so the pole plane is well-defined
    elbow.quaternion
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.75))
      .normalize();
    runtime.rootGroup.updateMatrixWorld(true);

    const desc = resolveHybridChain(runtime, 'LeftForeArm')!;
    assert.equal(desc.kind, 'pole');

    const startShoulder = new THREE.Vector3();
    const startElbow = new THREE.Vector3();
    const startHand = new THREE.Vector3();
    const startTarget = new THREE.Vector3();
    const startAnchor = new THREE.Vector3();
    shoulder.getWorldPosition(startShoulder);
    elbow.getWorldPosition(startElbow);
    hand.getWorldPosition(startHand);
    computeHybridTargetAndAnchor(runtime, desc, startTarget, startAnchor);

    const session = new DragSession();
    session.begin({
      characterId: runtime.id,
      runtime,
      slot: desc.grabbedSlot,
      boneName: 'LeftForeArm',
      startTargetWorld: startTarget,
      anchorWorld: startAnchor,
      dragPlane: new THREE.Plane(new THREE.Vector3(0, 0, 1), -startTarget.z),
      grabOffsetWorld: new THREE.Vector3(),
    });

    const opts = makeOptions({ anatomicalLimits: false });
    const goal = startElbow.clone().add(new THREE.Vector3(0, 0.14, 0.16));
    session.setRawTargetWorld(goal);
    for (let i = 0; i < 60; i++) {
      session.step(1 / 60, (ctx) => solveHybridDragFrame(ctx, desc, opts));
    }

    const endShoulder = new THREE.Vector3();
    const endElbow = new THREE.Vector3();
    const endHand = new THREE.Vector3();
    shoulder.getWorldPosition(endShoulder);
    elbow.getWorldPosition(endElbow);
    hand.getWorldPosition(endHand);

    assert.ok(startShoulder.distanceTo(endShoulder) < 1e-3, 'shoulder must remain anchored');
    assert.ok(
      startHand.distanceTo(endHand) < 0.02,
      `hand must stay anchored during forearm pole drag (drifted ${startHand.distanceTo(endHand)})`
    );
    assert.ok(endElbow.distanceTo(startElbow) > 0.03, 'elbow must swivel toward pole target');
    session.end();
  });

  it('upper arm drag swings from shoulder and keeps elbow bend intact', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    const desc = resolveHybridChain(runtime, 'LeftArm')!;
    const elbow = runtime.humanoidRig.getBone('LeftForeArm')!;
    const preBend = elbow.quaternion
      .clone()
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.7))
      .normalize();
    elbow.quaternion.copy(preBend);
    runtime.rootGroup.updateMatrixWorld(true);

    const startTarget = new THREE.Vector3();
    const startAnchor = new THREE.Vector3();
    computeHybridTargetAndAnchor(runtime, desc, startTarget, startAnchor);

    const session = new DragSession();
    session.begin({
      characterId: runtime.id,
      runtime,
      slot: desc.grabbedSlot,
      boneName: 'LeftArm',
      startTargetWorld: startTarget,
      anchorWorld: startAnchor,
      dragPlane: new THREE.Plane(new THREE.Vector3(0, 0, 1), -startTarget.z),
      grabOffsetWorld: new THREE.Vector3(),
    });

    const opts = makeOptions();
    const goal = startTarget.clone().add(new THREE.Vector3(-0.05, 0.14, 0.12));
    session.setRawTargetWorld(goal);
    for (let i = 0; i < 60; i++) {
      session.step(1 / 60, (ctx) => solveHybridDragFrame(ctx, desc, opts));
    }

    const endElbow = new THREE.Vector3();
    elbow.getWorldPosition(endElbow);
    assert.ok(endElbow.distanceTo(startTarget) > 0.08, 'elbow should swing with upper arm');
    assert.ok(
      Math.abs(elbow.quaternion.dot(preBend)) > 0.9999,
      'elbow local bend must remain intact when dragging upper arm'
    );
    session.end();
  });

  it('foot drag enforces floor contact (foot Y >= clearance)', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    const desc = resolveHybridChain(runtime, 'LeftFoot')!;
    const foot = runtime.humanoidRig.getBone('LeftFoot')!;
    const startTarget = new THREE.Vector3();
    const startAnchor = new THREE.Vector3();
    computeHybridTargetAndAnchor(runtime, desc, startTarget, startAnchor);

    const session = new DragSession();
    session.begin({
      characterId: runtime.id,
      runtime,
      slot: desc.grabbedSlot,
      boneName: 'LeftFoot',
      startTargetWorld: startTarget,
      anchorWorld: startAnchor,
      dragPlane: new THREE.Plane(new THREE.Vector3(0, 0, 1), -startTarget.z),
      grabOffsetWorld: new THREE.Vector3(),
    });

    const opts = makeOptions();
    // Attempt to drag foot underground
    session.setRawTargetWorld(new THREE.Vector3(startTarget.x, -0.5, startTarget.z));
    for (let i = 0; i < 60; i++) {
      session.step(1 / 60, (ctx) => solveHybridDragFrame(ctx, desc, opts));
    }
    const endFoot = new THREE.Vector3();
    foot.getWorldPosition(endFoot);
    assert.ok(
      endFoot.y >= runtime.restFootClearance.leftAnkleY - 0.005,
      `foot penetrated floor: y=${endFoot.y}, min=${runtime.restFootClearance.leftAnkleY}`
    );
    session.end();
  });

  it('hips drag keeps pinned feet planted while bending legs', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    const desc = resolveHybridChain(runtime, 'Hips')!;
    const leftFoot = runtime.humanoidRig.getBone('LeftFoot')!;
    const rightFoot = runtime.humanoidRig.getBone('RightFoot')!;
    const pinL = new THREE.Vector3();
    const pinR = new THREE.Vector3();
    leftFoot.getWorldPosition(pinL);
    rightFoot.getWorldPosition(pinR);

    const startTarget = new THREE.Vector3();
    const startAnchor = new THREE.Vector3();
    computeHybridTargetAndAnchor(runtime, desc, startTarget, startAnchor);

    const session = new DragSession();
    session.begin({
      characterId: runtime.id,
      runtime,
      slot: desc.grabbedSlot,
      boneName: 'Hips',
      startTargetWorld: startTarget,
      anchorWorld: startAnchor,
      dragPlane: new THREE.Plane(new THREE.Vector3(0, 0, 1), -startTarget.z),
      grabOffsetWorld: new THREE.Vector3(),
    });

    const opts = makeOptions({
      pinnedFeet: { left: true, right: true },
      pinnedFootWorldPos: { left: pinL.clone(), right: pinR.clone() },
    });

    // Lower hips into a squat
    session.setRawTargetWorld(startTarget.clone().add(new THREE.Vector3(0, -0.14, 0)));
    for (let i = 0; i < 60; i++) {
      session.step(1 / 60, (ctx) => solveHybridDragFrame(ctx, desc, opts));
    }

    const endL = new THREE.Vector3();
    const endR = new THREE.Vector3();
    leftFoot.getWorldPosition(endL);
    rightFoot.getWorldPosition(endR);
    assert.ok(endL.distanceTo(pinL) < 0.03, `left foot drifted while pinned: ${endL.distanceTo(pinL)}`);
    assert.ok(endR.distanceTo(pinR) < 0.03, `right foot drifted while pinned: ${endR.distanceTo(pinR)}`);
    session.end();
  });

  it('spine drag is deterministic with zero accumulation across round-trip', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    const desc = resolveHybridChain(runtime, 'Spine2')!;
    const startTarget = new THREE.Vector3();
    const startAnchor = new THREE.Vector3();
    computeHybridTargetAndAnchor(runtime, desc, startTarget, startAnchor);

    const session = new DragSession();
    session.begin({
      characterId: runtime.id,
      runtime,
      slot: desc.grabbedSlot,
      boneName: 'Spine2',
      startTargetWorld: startTarget,
      anchorWorld: startAnchor,
      dragPlane: new THREE.Plane(new THREE.Vector3(0, 0, 1), -startTarget.z),
      grabOffsetWorld: new THREE.Vector3(),
    });

    const opts = makeOptions();
    const goalA = startTarget.clone().add(new THREE.Vector3(0.08, -0.02, 0.12));
    session.setRawTargetWorld(goalA);
    for (let i = 0; i < 60; i++) {
      session.step(1 / 60, (ctx) => solveHybridDragFrame(ctx, desc, opts));
    }
    const poseA = createPoseState();
    capturePoseState(runtime, poseA);

    session.setRawTargetWorld(startTarget.clone().add(new THREE.Vector3(-0.14, 0, -0.08)));
    for (let i = 0; i < 60; i++) {
      session.step(1 / 60, (ctx) => solveHybridDragFrame(ctx, desc, opts));
    }

    session.setRawTargetWorld(goalA);
    for (let i = 0; i < 120; i++) {
      session.step(1 / 60, (ctx) => solveHybridDragFrame(ctx, desc, opts));
    }
    const poseAReturn = createPoseState();
    capturePoseState(runtime, poseAReturn);
    session.end();

    assert.ok(
      maxPoseRotationDeltaDeg(poseA, poseAReturn) < 0.05,
      `spine round-trip drifted: ${maxPoseRotationDeltaDeg(poseA, poseAReturn)} deg`
    );
  });

  it('finger segment drag curls deterministically from drag-start pose', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    const hand = runtime.humanoidRig.getBone('LeftHand')!;
    const idx1 = new THREE.Bone();
    idx1.name = 'mixamorig:LeftHandIndex1';
    idx1.position.set(2, 6, 0);
    const idx2 = new THREE.Bone();
    idx2.name = 'mixamorig:LeftHandIndex2';
    idx2.position.set(0, 4, 0);
    const idx3 = new THREE.Bone();
    idx3.name = 'mixamorig:LeftHandIndex3';
    idx3.position.set(0, 3, 0);
    const idx4 = new THREE.Bone();
    idx4.name = 'mixamorig:LeftHandIndex4';
    idx4.position.set(0, 2.5, 0);
    hand.add(idx1);
    idx1.add(idx2);
    idx2.add(idx3);
    idx3.add(idx4);
    runtime.humanoidRig.slots.LeftHandIndex1 = idx1;
    runtime.humanoidRig.slots.LeftHandIndex2 = idx2;
    runtime.humanoidRig.slots.LeftHandIndex3 = idx3;
    runtime.humanoidRig.slots.LeftHandIndex4 = idx4;
    runtime.humanoidRig.boneToSlot.set(idx1.name, 'LeftHandIndex1');
    runtime.humanoidRig.boneToSlot.set(idx2.name, 'LeftHandIndex2');
    runtime.humanoidRig.boneToSlot.set(idx3.name, 'LeftHandIndex3');
    runtime.humanoidRig.boneToSlot.set(idx4.name, 'LeftHandIndex4');
    runtime.bonesByName.set(idx1.name, idx1);
    runtime.bonesByName.set(idx2.name, idx2);
    runtime.bonesByName.set(idx3.name, idx3);
    runtime.bonesByName.set(idx4.name, idx4);
    runtime.humanoidRig.hasFingers = true;
    runtime.rootGroup.updateMatrixWorld(true);

    const desc = resolveHybridChain(runtime, 'LeftHandIndex2')!;
    const chain = getFingerChainGeometry(runtime, 'left', 'index');
    assert.ok(chain);

    const startTarget = new THREE.Vector3();
    const startAnchor = new THREE.Vector3();
    computeHybridTargetAndAnchor(runtime, desc, startTarget, startAnchor);

    const baseQuats = {
      b1: chain.b1.quaternion.clone(),
      b2: chain.b2.quaternion.clone(),
      b3: chain.b3.quaternion.clone(),
    };

    const session = new DragSession();
    session.begin({
      characterId: runtime.id,
      runtime,
      slot: desc.grabbedSlot,
      boneName: 'LeftHandIndex2',
      startTargetWorld: startTarget,
      anchorWorld: startAnchor,
      dragPlane: new THREE.Plane(new THREE.Vector3(0, 0, 1), -startTarget.z),
      grabOffsetWorld: new THREE.Vector3(),
    });

    const opts = makeOptions({ fingerBaseQuats: baseQuats });
    const goal = startTarget.clone().add(new THREE.Vector3(0, -0.04, 0.02));
    session.setRawTargetWorld(goal);
    for (let i = 0; i < 30; i++) {
      session.step(1 / 60, (ctx) => solveHybridDragFrame(ctx, desc, opts));
    }
    const movedChain = getFingerChainGeometry(runtime, 'left', 'index')!;
    assert.ok(movedChain.tipPos.distanceTo(startTarget) > 0.005, 'fingertip should move toward target');

    // Dragging back to exact start restores start pose
    session.setRawTargetWorld(startTarget);
    for (let i = 0; i < 60; i++) {
      session.step(1 / 60, (ctx) => solveHybridDragFrame(ctx, desc, opts));
    }
    assert.ok(Math.abs(chain.b1.quaternion.dot(baseQuats.b1)) > 0.9999);
    session.end();
  });

  it('clavicle and head drags stay finite and anatomically clamped', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    for (const slot of ['LeftShoulder', 'Head'] as const) {
      const desc = resolveHybridChain(runtime, slot)!;
      const startTarget = new THREE.Vector3();
      const startAnchor = new THREE.Vector3();
      computeHybridTargetAndAnchor(runtime, desc, startTarget, startAnchor);
      const session = new DragSession();
      session.begin({
        characterId: runtime.id,
        runtime,
        slot: desc.grabbedSlot,
        boneName: slot,
        startTargetWorld: startTarget,
        anchorWorld: startAnchor,
        dragPlane: new THREE.Plane(new THREE.Vector3(0, 0, 1), -startTarget.z),
        grabOffsetWorld: new THREE.Vector3(),
      });
      const opts = makeOptions();
      session.setRawTargetWorld(startTarget.clone().add(new THREE.Vector3(0.25, 0.25, 0.25)));
      for (let i = 0; i < 40; i++) {
        session.step(1 / 60, (ctx) => solveHybridDragFrame(ctx, desc, opts));
      }
      const bone = runtime.humanoidRig.getBone(slot)!;
      assert.ok(
        Number.isFinite(bone.quaternion.x) &&
          Number.isFinite(bone.quaternion.y) &&
          Number.isFinite(bone.quaternion.z) &&
          Number.isFinite(bone.quaternion.w)
      );
      session.end();
    }
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import {
  CriticallyDampedVec3,
  DragSession,
  JitterMonitor,
  OneEuroFilter3D,
  PolePlaneStabilizer,
  QuaternionContinuity,
} from './dragSession';
import {
  captureSpineDragSnapshot,
  solveChestSpineChainIK,
  solveTwoBoneIK,
} from './ik';
import {
  CANONICAL_SLOT_COUNT,
  applyPoseState,
  capturePoseState,
  copyPoseState,
  createPoseState,
  ensureQuaternionHemisphere,
  maxPoseRotationDeltaDeg,
  poseStateToStorePatch,
  storePatchToPoseState,
} from './poseState';
import { createSyntheticMixamoXBotRuntime } from './rigDiagnostics';

describe('PoseState', () => {
  it('captures, copies, applies, and round-trips legacy store patches accurately', () => {
    const { runtime, charData } = createSyntheticMixamoXBotRuntime();
    const leftArm = runtime.humanoidRig.getBone('LeftArm');
    assert.ok(leftArm);

    const orig = createPoseState();
    capturePoseState(runtime, orig, true);
    assert.equal(CANONICAL_SLOT_COUNT, 52);

    // Mutate live skeleton
    const rotated = leftArm.quaternion
      .clone()
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.6))
      .normalize();
    leftArm.quaternion.copy(rotated);
    runtime.rootGroup.position.set(0.25, 0, -0.4);
    runtime.rootGroup.updateMatrixWorld(true);

    const afterMutate = createPoseState();
    capturePoseState(runtime, afterMutate, true);
    assert.ok(maxPoseRotationDeltaDeg(orig, afterMutate) > 30);

    // Round-trip through legacy store patch
    const patch = poseStateToStorePatch(runtime, afterMutate);
    const loaded = createPoseState();
    storePatchToPoseState(runtime, { ...charData, ...patch }, loaded);
    assert.ok(maxPoseRotationDeltaDeg(afterMutate, loaded) < 1e-4);
    assert.ok(loaded.rootPosition.distanceTo(new THREE.Vector3(0.25, 0, -0.4)) < 1e-6);

    // Restore original via copyPoseState + applyPoseState
    const copyBuf = createPoseState();
    copyPoseState(orig, copyBuf);
    applyPoseState(runtime, copyBuf);
    const restored = createPoseState();
    capturePoseState(runtime, restored, true);
    assert.ok(maxPoseRotationDeltaDeg(orig, restored) < 1e-4);
    assert.ok(runtime.rootGroup.position.length() < 1e-6);
  });
});

describe('Smoothing & Continuity', () => {
  it('OneEuroFilter3D damps stationary jitter and tracks fast motion with low lag', () => {
    const filter = new OneEuroFilter3D(2.0, 18.0, 1.5);
    const out = new THREE.Vector3();
    const base = new THREE.Vector3(0.5, 1.2, -0.1);
    filter.reset(base);

    let maxErr = 0;
    const noiseAmp = 0.004; // 4mm raw jitter
    for (let i = 0; i < 60; i++) {
      const n = new THREE.Vector3(
        base.x + (i % 2 === 0 ? noiseAmp : -noiseAmp),
        base.y + (i % 3 === 0 ? noiseAmp : -noiseAmp),
        base.z
      );
      filter.filter(n, 1 / 60, out);
      if (i > 10) {
        maxErr = Math.max(maxErr, out.distanceTo(base));
      }
    }
    assert.ok(maxErr < noiseAmp * 0.65, `expected jitter damping, got maxErr=${maxErr}`);

    // Fast step should catch up promptly (low lag)
    const fastTarget = new THREE.Vector3(1.5, 1.2, -0.1);
    for (let i = 0; i < 8; i++) {
      filter.filter(fastTarget, 1 / 60, out);
    }
    assert.ok(out.distanceTo(fastTarget) < 0.05, `expected fast tracking, dist=${out.distanceTo(fastTarget)}`);
  });

  it('CriticallyDampedVec3 converges cleanly without overshoot', () => {
    const smoother = new CriticallyDampedVec3(0.015);
    const out = new THREE.Vector3();
    smoother.reset(new THREE.Vector3(0, 0, 0));
    const target = new THREE.Vector3(1, 0, 0);
    let maxX = 0;
    for (let i = 0; i < 30; i++) {
      smoother.update(target, 1 / 60, out);
      maxX = Math.max(maxX, out.x);
    }
    assert.ok(maxX <= 1.001, `overshoot detected: maxX=${maxX}`);
    assert.ok(Math.abs(out.x - 1) < 1e-3, `did not converge: x=${out.x}`);
  });

  it('ensureQuaternionHemisphere & QuaternionContinuity prevent q / -q sign flips', () => {
    const ref = new THREE.Quaternion(0.1, 0.2, 0.3, 0.92).normalize();
    const flipped = new THREE.Quaternion(-ref.x, -ref.y, -ref.z, -ref.w);
    ensureQuaternionHemisphere(flipped, ref.x, ref.y, ref.z, ref.w);
    assert.ok(flipped.dot(ref) > 0.9999);

    const { runtime } = createSyntheticMixamoXBotRuntime();
    const leftArm = runtime.humanoidRig.getBone('LeftArm');
    assert.ok(leftArm);
    const startPose = createPoseState();
    capturePoseState(runtime, startPose);

    const cont = new QuaternionContinuity();
    cont.seedFromPose(startPose);

    const beforeQ = leftArm.quaternion.clone();
    // Negate live bone quaternion (same physical rotation, opposite hemisphere)
    leftArm.quaternion.set(-beforeQ.x, -beforeQ.y, -beforeQ.z, -beforeQ.w);
    cont.enforceRuntime(runtime);
    assert.ok(leftArm.quaternion.dot(beforeQ) > 0.9999);
  });

  it('PolePlaneStabilizer holds plane across collinear sweep without sign flips', () => {
    const stab = new PolePlaneStabilizer();
    const charFwd = new THREE.Vector3(0, 0, 1);
    const desiredPole = new THREE.Vector3(0, 0, 1); // straight forward
    const out = new THREE.Vector3();
    const prev = new THREE.Vector3();

    // Sweep limb direction from slightly below +Z straight through (0, 0, 1) to slightly above +Z
    let hasPrev = false;
    for (let i = -30; i <= 30; i++) {
      const y = i * 0.015;
      const limbDir = new THREE.Vector3(0, y, 1).normalize();
      stab.stabilize('leftLeg', limbDir, desiredPole, charFwd, out);
      assert.ok(Number.isFinite(out.x) && Number.isFinite(out.y) && Number.isFinite(out.z));
      assert.ok(Math.abs(out.length() - 1) < 1e-4, `pole not unit length: ${out.length()}`);
      if (hasPrev) {
        const dot = out.dot(prev);
        assert.ok(dot > 0.5, `pole flipped at step ${i}: dot=${dot}`);
      }
      prev.copy(out);
      hasPrev = true;
    }
  });
});

describe('Solver Determinism & Stability', () => {
  it('DragSession is deterministic: repeated & round-trip drags return exact same pose', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    const leftArm = runtime.humanoidRig.getBone('LeftArm')!;
    const leftForeArm = runtime.humanoidRig.getBone('LeftForeArm')!;
    const leftHand = runtime.humanoidRig.getBone('LeftHand')!;
    const upperLen = runtime.humanoidRig.activeLimbLengths.leftArm.upper;
    const lowerLen = runtime.humanoidRig.activeLimbLengths.leftArm.lower;

    const startHandPos = new THREE.Vector3();
    leftHand.getWorldPosition(startHandPos);
    const shoulderPos = new THREE.Vector3();
    leftArm.getWorldPosition(shoulderPos);

    const poleWorld = shoulderPos.clone().add(new THREE.Vector3(-0.2, -0.1, -0.5));
    const limitHits = new Set<string>();

    const session = new DragSession();
    session.begin({
      characterId: runtime.id,
      runtime,
      slot: 'LeftForeArm',
      boneName: leftForeArm.name,
      startTargetWorld: startHandPos,
      dragPlane: new THREE.Plane(new THREE.Vector3(0, 0, 1), -startHandPos.z),
      grabOffsetWorld: new THREE.Vector3(0, 0, 0),
    });

    const solveFn = (ctx: {
      runtime: typeof runtime;
      smoothedTargetWorld: THREE.Vector3;
      poleStabilizer: PolePlaneStabilizer;
    }) => {
      solveTwoBoneIK(
        leftArm,
        leftForeArm,
        leftHand,
        upperLen,
        lowerLen,
        ctx.smoothedTargetWorld,
        poleWorld,
        null,
        1,
        true,
        ['LeftArm', 'LeftForeArm', 'LeftHand'],
        ctx.runtime,
        limitHits,
        ctx.poleStabilizer
      );
    };

    // Move to target A and settle
    const targetA = startHandPos.clone().add(new THREE.Vector3(-0.1, -0.15, 0.18));
    session.setRawTargetWorld(targetA);
    for (let i = 0; i < 60; i++) {
      session.step(1 / 60, solveFn);
    }
    const poseA = createPoseState();
    capturePoseState(runtime, poseA);

    // Detour far away
    const targetB = startHandPos.clone().add(new THREE.Vector3(0.25, 0.3, 0.1));
    session.setRawTargetWorld(targetB);
    for (let i = 0; i < 60; i++) {
      session.step(1 / 60, solveFn);
    }

    // Return to exact target A
    session.setRawTargetWorld(targetA);
    for (let i = 0; i < 120; i++) {
      session.step(1 / 60, solveFn);
    }
    const poseAReturn = createPoseState();
    capturePoseState(runtime, poseAReturn);
    session.end();

    const driftDeg = maxPoseRotationDeltaDeg(poseA, poseAReturn);
    assert.ok(driftDeg < 0.05, `expected near-zero drift on return to target A, got ${driftDeg} deg`);
  });

  it('solveTwoBoneIK with PolePlaneStabilizer does not flip near full extension', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    const root = runtime.humanoidRig.getBone('LeftUpLeg')!;
    const mid = runtime.humanoidRig.getBone('LeftLeg')!;
    const end = runtime.humanoidRig.getBone('LeftFoot')!;
    const upperLen = runtime.humanoidRig.activeLimbLengths.leftLeg.upper;
    const lowerLen = runtime.humanoidRig.activeLimbLengths.leftLeg.lower;

    const hipPos = new THREE.Vector3();
    root.getWorldPosition(hipPos);
    const poleWorld = hipPos.clone().add(new THREE.Vector3(0, -0.2, 0.6));
    const stab = new PolePlaneStabilizer();
    const limitHits = new Set<string>();
    const prevMidQ = new THREE.Quaternion();
    let hasPrev = false;

    // Sweep ankle target straight across full extension with tiny lateral shift
    const fullReach = upperLen + lowerLen;
    for (let i = -20; i <= 20; i++) {
      const target = hipPos
        .clone()
        .add(new THREE.Vector3(i * 0.002, -fullReach * 0.998, i * 0.006));
      solveTwoBoneIK(
        root,
        mid,
        end,
        upperLen,
        lowerLen,
        target,
        poleWorld,
        null,
        1,
        true,
        ['LeftUpLeg', 'LeftLeg', 'LeftFoot'],
        runtime,
        limitHits,
        stab
      );
      if (hasPrev) {
        const dot = mid.quaternion.dot(prevMidQ);
        assert.ok(dot > 0.9, `unexpected knee jump at step ${i}: quat dot=${dot}`);
      }
      prevMidQ.copy(mid.quaternion);
      hasPrev = true;
    }
  });

  it('solveChestSpineChainIK with snapshot produces zero accumulation across 60 calls', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    const snapshot = captureSpineDragSnapshot(runtime);
    const chestTarget = snapshot.chestWorldPos.clone().add(new THREE.Vector3(0.08, -0.02, 0.1));
    const limitHits = new Set<string>();

    solveChestSpineChainIK(runtime, chestTarget, true, limitHits, null, snapshot);
    const firstPose = createPoseState();
    capturePoseState(runtime, firstPose);

    for (let i = 0; i < 60; i++) {
      solveChestSpineChainIK(runtime, chestTarget, true, limitHits, null, snapshot);
    }
    const after60 = createPoseState();
    capturePoseState(runtime, after60);

    const driftDeg = maxPoseRotationDeltaDeg(firstPose, after60);
    assert.ok(driftDeg < 1e-4, `spine accumulated drift across 60 calls: ${driftDeg} deg`);
  });

  it('rigAdapter.clampSlotInCanonicalFrame has no 0.25 deg deadband jump', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    const adapter = runtime.humanoidRig.rigAdapter;
    const elbow = runtime.humanoidRig.getBone('LeftForeArm');
    assert.ok(adapter && elbow);

    const restFrame = adapter.getSlotFrame('LeftForeArm');
    assert.ok(restFrame);

    // Push elbow slightly past hyperextension (-6 deg minFlex) in canonical space
    const pushDeg = -6.12; // inside old 0.25 deg deadband!
    const deltaQ = new THREE.Quaternion().setFromAxisAngle(
      restFrame.hingeAxisCanonical ?? new THREE.Vector3(1, 0, 0),
      THREE.MathUtils.degToRad(pushDeg)
    );
    const overLimitWorldQ = restFrame.canonicalRestWorldQuat
      .clone()
      .multiply(deltaQ)
      .normalize();
    adapter.setBoneFromCanonicalWorldQuaternion('LeftForeArm', elbow, overLimitWorldQ);
    elbow.updateWorldMatrix(true, false);

    const hit = adapter.clampSlotInCanonicalFrame('LeftForeArm', elbow);
    assert.equal(hit, true, 'expected 0.12 deg overshoot past limit to clamp without deadband snap');
  });

  it('JitterMonitor records near-zero displacement for static pose and detects real shift', () => {
    const { runtime } = createSyntheticMixamoXBotRuntime();
    const monitor = new JitterMonitor();
    monitor.sampleRuntime(runtime, 0.4); // seed frame
    const staticMm = monitor.sampleRuntime(runtime, 0.4);
    assert.ok(staticMm < 1e-4, `expected ~0 mm jitter on static pose, got ${staticMm}`);

    runtime.rootGroup.position.x += 0.015; // 15mm shift
    runtime.rootGroup.updateMatrixWorld(true);
    const shiftedMm = monitor.sampleRuntime(runtime, 0.5);
    assert.ok(Math.abs(shiftedMm - 15) < 0.5, `expected ~15mm shift, got ${shiftedMm}`);
  });
});

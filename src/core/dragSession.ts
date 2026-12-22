import * as THREE from 'three';
import {
  CANONICAL_SLOT_COUNT,
  JITTER_MONITOR_SLOTS,
  applyPoseState,
  capturePoseState,
  createPoseState,
  ensureQuaternionHemisphere,
  maxJointDisplacementMeters,
  sampleCoreJointWorldPositions,
  type PoseState,
} from './poseState';
import { ALL_MIXAMO_SLOTS } from './rigSchema';
import type { CharacterRuntime, IKLimb } from './types';

// ============================================================================
// 1-Euro Adaptive Low-Pass Filter (Casiez et al. 2012) — Zero Allocations
// ============================================================================

function smoothingFactor(te: number, cutoff: number): number {
  const r = 2 * Math.PI * cutoff * te;
  return r / (r + 1);
}

/**
 * Scalar 1-Euro filter: heavy jitter suppression when stationary,
 * near-zero lag when dragging quickly.
 */
export class OneEuroFilter1D {
  public minCutoff: number;
  public beta: number;
  public dCutoff: number;
  private initialized = false;
  private prevX = 0;
  private prevDx = 0;

  constructor(minCutoff = 1.6, beta = 0.08, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  public reset(value?: number): void {
    if (value !== undefined) {
      this.prevX = value;
      this.prevDx = 0;
      this.initialized = true;
    } else {
      this.initialized = false;
      this.prevX = 0;
      this.prevDx = 0;
    }
  }

  public filter(x: number, dtSec: number): number {
    if (!this.initialized) {
      this.initialized = true;
      this.prevX = x;
      this.prevDx = 0;
      return x;
    }
    const te = dtSec > 1e-4 ? (dtSec < 0.1 ? dtSec : 0.1) : 1 / 60;
    const aD = smoothingFactor(te, this.dCutoff);
    const dx = (x - this.prevX) / te;
    const dxHat = aD * dx + (1 - aD) * this.prevDx;
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = smoothingFactor(te, cutoff);
    const xHat = a * x + (1 - a) * this.prevX;
    this.prevX = xHat;
    this.prevDx = dxHat;
    return xHat;
  }
}

/**
 * 3D 1-Euro filter using a shared speed magnitude so diagonal drags never distort.
 * Zero heap allocations per frame.
 */
export class OneEuroFilter3D {
  public minCutoff: number;
  public beta: number;
  public dCutoff: number;
  private initialized = false;
  private prevX = 0;
  private prevY = 0;
  private prevZ = 0;
  private prevDx = 0;
  private prevDy = 0;
  private prevDz = 0;

  constructor(minCutoff = 2.0, beta = 18.0, dCutoff = 1.5) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  public reset(value?: THREE.Vector3): void {
    if (value) {
      this.prevX = value.x;
      this.prevY = value.y;
      this.prevZ = value.z;
      this.prevDx = 0;
      this.prevDy = 0;
      this.prevDz = 0;
      this.initialized = true;
    } else {
      this.initialized = false;
      this.prevX = 0;
      this.prevY = 0;
      this.prevZ = 0;
      this.prevDx = 0;
      this.prevDy = 0;
      this.prevDz = 0;
    }
  }

  public filter(input: THREE.Vector3, dtSec: number, out: THREE.Vector3): THREE.Vector3 {
    if (!this.initialized) {
      this.reset(input);
      return out.copy(input);
    }
    const te = dtSec > 1e-4 ? (dtSec < 0.1 ? dtSec : 0.1) : 1 / 60;
    const invTe = 1 / te;
    const aD = smoothingFactor(te, this.dCutoff);

    const dx = (input.x - this.prevX) * invTe;
    const dy = (input.y - this.prevY) * invTe;
    const dz = (input.z - this.prevZ) * invTe;

    const dxHat = aD * dx + (1 - aD) * this.prevDx;
    const dyHat = aD * dy + (1 - aD) * this.prevDy;
    const dzHat = aD * dz + (1 - aD) * this.prevDz;

    const speed = Math.sqrt(dxHat * dxHat + dyHat * dyHat + dzHat * dzHat);
    const cutoff = this.minCutoff + this.beta * speed;
    const a = smoothingFactor(te, cutoff);

    const xHat = a * input.x + (1 - a) * this.prevX;
    const yHat = a * input.y + (1 - a) * this.prevY;
    const zHat = a * input.z + (1 - a) * this.prevZ;

    this.prevX = xHat;
    this.prevY = yHat;
    this.prevZ = zHat;
    this.prevDx = dxHat;
    this.prevDy = dyHat;
    this.prevDz = dzHat;

    return out.set(xHat, yHat, zHat);
  }
}

/**
 * Critically damped spring smoother for 3D targets (zero overshoot, zero alloc).
 */
export class CriticallyDampedVec3 {
  public position = new THREE.Vector3();
  public velocity = new THREE.Vector3();
  public smoothTimeSec: number;
  private initialized = false;

  constructor(smoothTimeSec = 0.014) {
    this.smoothTimeSec = smoothTimeSec;
  }

  public reset(value?: THREE.Vector3): void {
    this.velocity.set(0, 0, 0);
    if (value) {
      this.position.copy(value);
      this.initialized = true;
    } else {
      this.position.set(0, 0, 0);
      this.initialized = false;
    }
  }

  public update(target: THREE.Vector3, dtSec: number, out: THREE.Vector3): THREE.Vector3 {
    if (!this.initialized) {
      this.reset(target);
      return out.copy(target);
    }
    const dt = dtSec > 1e-4 ? (dtSec < 0.1 ? dtSec : 0.1) : 1 / 60;
    const smoothTime = Math.max(0.002, this.smoothTimeSec);
    const omega = 2 / smoothTime;
    const x = omega * dt;
    const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);

    const chX = this.position.x - target.x;
    const chY = this.position.y - target.y;
    const chZ = this.position.z - target.z;

    const tmpX = (this.velocity.x + omega * chX) * dt;
    const tmpY = (this.velocity.y + omega * chY) * dt;
    const tmpZ = (this.velocity.z + omega * chZ) * dt;

    this.velocity.x = (this.velocity.x - omega * tmpX) * exp;
    this.velocity.y = (this.velocity.y - omega * tmpY) * exp;
    this.velocity.z = (this.velocity.z - omega * tmpZ) * exp;

    this.position.x = target.x + (chX + tmpX) * exp;
    this.position.y = target.y + (chY + tmpY) * exp;
    this.position.z = target.z + (chZ + tmpZ) * exp;

    return out.copy(this.position);
  }
}

// ============================================================================
// Quaternion Hemisphere Continuity Tracker
// ============================================================================

/**
 * Maintains the previous frame's local quaternion for each canonical slot and
 * flips newly solved quaternions into the closest hemisphere so elbows, knees,
 * and wrists never jump between q and -q. Zero allocations.
 */
export class QuaternionContinuity {
  private prevQuats = new Float64Array(CANONICAL_SLOT_COUNT * 4);
  private initialized = new Uint8Array(CANONICAL_SLOT_COUNT);

  public reset(): void {
    this.initialized.fill(0);
  }

  public seedFromPose(pose: PoseState): void {
    this.prevQuats.set(pose.localQuats);
    this.initialized.set(pose.presentMask);
  }

  public enforceRuntime(runtime: CharacterRuntime): void {
    const { humanoidRig } = runtime;
    const pq = this.prevQuats;
    const init = this.initialized;

    for (let i = 0; i < CANONICAL_SLOT_COUNT; i++) {
      const bone = humanoidRig.getBone(ALL_MIXAMO_SLOTS[i]);
      if (!bone) continue;
      const q = bone.quaternion;
      const o = i * 4;
      if (init[i]) {
        ensureQuaternionHemisphere(q, pq[o], pq[o + 1], pq[o + 2], pq[o + 3]);
      } else {
        init[i] = 1;
      }
      pq[o] = q.x;
      pq[o + 1] = q.y;
      pq[o + 2] = q.z;
      pq[o + 3] = q.w;
    }
  }
}

// ============================================================================
// Pole-Plane Hysteresis Stabilizer (prevents elbow/knee flips on straight limbs)
// ============================================================================

const _poleCandidate = new THREE.Vector3();
const _prevProj = new THREE.Vector3();
const _fallbackAxis = new THREE.Vector3();
const _limbDirScratch = new THREE.Vector3();

/**
 * Stabilizes the bend-plane normal/pole direction for each limb across frames.
 * - Uses hysteresis when the desired pole becomes nearly collinear with the limb axis
 *   (entering stabilization below `enterDeg`, leaving only above `exitDeg`).
 * - Prevents sign-flipping when a straight limb swings over the singularity line.
 * - Zero heap allocations.
 */
export class PolePlaneStabilizer {
  private prevPoleDir: Record<IKLimb, THREE.Vector3> = {
    leftArm: new THREE.Vector3(0, 0, -1),
    rightArm: new THREE.Vector3(0, 0, -1),
    leftLeg: new THREE.Vector3(0, 0, 1),
    rightLeg: new THREE.Vector3(0, 0, 1),
  };
  private hasPrev: Record<IKLimb, boolean> = {
    leftArm: false,
    rightArm: false,
    leftLeg: false,
    rightLeg: false,
  };
  private inFallbackBand: Record<IKLimb, boolean> = {
    leftArm: false,
    rightArm: false,
    leftLeg: false,
    rightLeg: false,
  };

  /** Sin(angle) threshold to enter pole-plane hold when limb ray aligns with pole */
  public enterSinThreshold = 0.22; // ~12.7 deg
  /** Higher sin(angle) threshold to leave hold (hysteresis gap prevents chatter) */
  public exitSinThreshold = 0.34; // ~19.9 deg

  public reset(limb?: IKLimb): void {
    if (limb) {
      this.hasPrev[limb] = false;
      this.inFallbackBand[limb] = false;
    } else {
      this.hasPrev.leftArm = false;
      this.hasPrev.rightArm = false;
      this.hasPrev.leftLeg = false;
      this.hasPrev.rightLeg = false;
      this.inFallbackBand.leftArm = false;
      this.inFallbackBand.rightArm = false;
      this.inFallbackBand.leftLeg = false;
      this.inFallbackBand.rightLeg = false;
    }
  }

  public seed(limb: IKLimb, poleDirWorld: THREE.Vector3): void {
    if (poleDirWorld.lengthSq() > 1e-8) {
      this.prevPoleDir[limb].copy(poleDirWorld).normalize();
      this.hasPrev[limb] = true;
      this.inFallbackBand[limb] = false;
    }
  }

  /**
   * Projects `desiredPoleDir` orthogonal to `limbDir` (unit vector root->target).
   * If `desiredPoleDir` is nearly collinear with `limbDir`, blends smoothly onto
   * the previous frame's orthogonalized pole direction with hysteresis and never flips sign.
   */
  public stabilize(
    limb: IKLimb,
    limbDir: THREE.Vector3,
    desiredPoleDir: THREE.Vector3,
    charForwardWorld: THREE.Vector3,
    outDir: THREE.Vector3
  ): THREE.Vector3 {
    const isKnee = limb === 'leftLeg' || limb === 'rightLeg';
    _limbDirScratch.copy(limbDir);
    if (_limbDirScratch.lengthSq() < 1e-10) {
      return outDir.copy(this.hasPrev[limb] ? this.prevPoleDir[limb] : charForwardWorld);
    }
    _limbDirScratch.normalize();

    // Orthogonalize desired pole against limb axis
    _poleCandidate.copy(desiredPoleDir);
    if (_poleCandidate.lengthSq() < 1e-10) {
      _poleCandidate.copy(charForwardWorld).multiplyScalar(isKnee ? 1 : -1);
    } else {
      _poleCandidate.normalize();
    }
    _poleCandidate.addScaledVector(_limbDirScratch, -_poleCandidate.dot(_limbDirScratch));
    const candLen = _poleCandidate.length(); // equals sin(angle(desiredPole, limbDir))

    // Prepare previous orthogonalized pole direction (parallel-transported onto new plane)
    let hasValidPrev = false;
    if (this.hasPrev[limb]) {
      _prevProj.copy(this.prevPoleDir[limb]);
      _prevProj.addScaledVector(_limbDirScratch, -_prevProj.dot(_limbDirScratch));
      if (_prevProj.lengthSq() > 1e-6) {
        _prevProj.normalize();
        hasValidPrev = true;
      }
    }

    // Hysteresis band around collinear singularity
    const wasHeld = this.inFallbackBand[limb];
    const nowHeld = wasHeld
      ? candLen < this.exitSinThreshold
      : candLen < this.enterSinThreshold;
    this.inFallbackBand[limb] = nowHeld;

    if (candLen >= this.exitSinThreshold) {
      // Clear of singularity: use candidate directly, guard against sudden 180-deg flip
      _poleCandidate.divideScalar(candLen);
      if (hasValidPrev && _poleCandidate.dot(_prevProj) < -0.96) {
        // Sudden reversal across collinear pole: stay on previous valid hemisphere
        outDir.copy(_prevProj);
      } else {
        outDir.copy(_poleCandidate);
      }
    } else if (hasValidPrev) {
      // Inside hysteresis / singularity zone: blend smoothly toward previous plane normal
      if (candLen > 1e-5) {
        _poleCandidate.divideScalar(candLen);
        // Keep candidate on the same side as previous plane so it never flips
        if (_poleCandidate.dot(_prevProj) < 0) {
          _poleCandidate.negate();
        }
        const blend = nowHeld
          ? Math.max(0, (candLen - this.enterSinThreshold * 0.5) / (this.exitSinThreshold))
          : (candLen - this.enterSinThreshold) /
            Math.max(1e-4, this.exitSinThreshold - this.enterSinThreshold);
        const t = Math.max(0, Math.min(1, blend));
        outDir.copy(_prevProj).lerp(_poleCandidate, t * t * (3 - 2 * t));
        if (outDir.lengthSq() < 1e-8) {
          outDir.copy(_prevProj);
        } else {
          outDir.normalize();
        }
      } else {
        outDir.copy(_prevProj);
      }
    } else {
      // No previous state yet and desired is collinear: pick stable anatomical fallback
      _fallbackAxis.copy(charForwardWorld).multiplyScalar(isKnee ? 1 : -1);
      _fallbackAxis.addScaledVector(_limbDirScratch, -_fallbackAxis.dot(_limbDirScratch));
      if (_fallbackAxis.lengthSq() < 1e-4) {
        _fallbackAxis.set(0, isKnee ? 1 : -1, 0);
        _fallbackAxis.addScaledVector(_limbDirScratch, -_fallbackAxis.dot(_limbDirScratch));
        if (_fallbackAxis.lengthSq() < 1e-4) {
          _fallbackAxis.set(limb.startsWith('left') ? 1 : -1, 0, 0);
          _fallbackAxis.addScaledVector(_limbDirScratch, -_fallbackAxis.dot(_limbDirScratch));
        }
      }
      if (_fallbackAxis.lengthSq() > 1e-8) {
        outDir.copy(_fallbackAxis.normalize());
      } else {
        outDir.set(0, 0, isKnee ? 1 : -1);
      }
    }

    this.prevPoleDir[limb].copy(outDir);
    this.hasPrev[limb] = true;
    return outDir;
  }
}

// ============================================================================
// Deterministic Drag Session (startPose + totalDelta -> single solve per frame)
// ============================================================================

export interface DragSessionParams {
  characterId: string;
  runtime: CharacterRuntime;
  slot: string;
  boneName: string;
  startTargetWorld: THREE.Vector3;
  startTargetQuat?: THREE.Quaternion;
  anchorWorld?: THREE.Vector3;
  dragPlane: THREE.Plane;
  grabOffsetWorld: THREE.Vector3;
  minCutoff?: number;
  beta?: number;
}

export interface DragSolveContext {
  runtime: CharacterRuntime;
  startPose: PoseState;
  startTargetWorld: THREE.Vector3;
  rawTargetWorld: THREE.Vector3;
  smoothedTargetWorld: THREE.Vector3;
  totalDeltaWorld: THREE.Vector3;
  poleStabilizer: PolePlaneStabilizer;
  dtSec: number;
}

const _rayHitScratch = new THREE.Vector3();

/**
 * Owns a single deterministic drag gesture.
 * On begin: snapshots startPose + startTargetWorld.
 * On every RAF frame: restores startPose, computes smoothed total pointer target
 * via 1-Euro filter, invokes the solver EXACTLY ONCE, and enforces quaternion
 * hemisphere continuity. Never accumulates frame-to-frame increments.
 */
export class DragSession {
  public active = false;
  public characterId = '';
  public runtime: CharacterRuntime | null = null;
  public slot = '';
  public boneName = '';
  public moved = false;
  public hasPendingSolve = false;

  public readonly startPose: PoseState = createPoseState();
  public readonly finalPose: PoseState = createPoseState();
  public readonly startTargetWorld = new THREE.Vector3();
  public readonly startTargetQuat = new THREE.Quaternion();
  public readonly anchorWorld = new THREE.Vector3();
  public readonly dragPlane = new THREE.Plane();
  public readonly grabOffsetWorld = new THREE.Vector3();
  public readonly rawTargetWorld = new THREE.Vector3();
  public readonly smoothedTargetWorld = new THREE.Vector3();
  public readonly totalDeltaWorld = new THREE.Vector3();

  public readonly targetFilter = new OneEuroFilter3D(2.2, 18.0, 1.5);
  public readonly quatContinuity = new QuaternionContinuity();
  public readonly poleStabilizer = new PolePlaneStabilizer();

  private readonly _solveCtx: DragSolveContext;

  constructor() {
    this._solveCtx = {
      runtime: null as unknown as CharacterRuntime,
      startPose: this.startPose,
      startTargetWorld: this.startTargetWorld,
      rawTargetWorld: this.rawTargetWorld,
      smoothedTargetWorld: this.smoothedTargetWorld,
      totalDeltaWorld: this.totalDeltaWorld,
      poleStabilizer: this.poleStabilizer,
      dtSec: 1 / 60,
    };
  }

  public begin(params: DragSessionParams): void {
    this.active = true;
    this.moved = false;
    this.hasPendingSolve = false;
    this.characterId = params.characterId;
    this.runtime = params.runtime;
    this.slot = params.slot;
    this.boneName = params.boneName;

    params.runtime.rootGroup.updateMatrixWorld(true);
    capturePoseState(params.runtime, this.startPose, true);
    this.quatContinuity.seedFromPose(this.startPose);
    this.poleStabilizer.reset();

    this.startTargetWorld.copy(params.startTargetWorld);
    if (params.startTargetQuat) {
      this.startTargetQuat.copy(params.startTargetQuat);
    } else {
      this.startTargetQuat.identity();
    }
    if (params.anchorWorld) {
      this.anchorWorld.copy(params.anchorWorld);
    } else {
      this.anchorWorld.copy(params.startTargetWorld);
    }

    this.dragPlane.copy(params.dragPlane);
    this.grabOffsetWorld.copy(params.grabOffsetWorld);
    this.rawTargetWorld.copy(params.startTargetWorld);
    this.smoothedTargetWorld.copy(params.startTargetWorld);
    this.totalDeltaWorld.set(0, 0, 0);

    if (params.minCutoff !== undefined) this.targetFilter.minCutoff = params.minCutoff;
    if (params.beta !== undefined) this.targetFilter.beta = params.beta;
    this.targetFilter.reset(params.startTargetWorld);
  }

  /**
   * Queues a raw pointer ray target (coalesced — does NOT solve inside pointermove).
   */
  public setTargetFromRay(ray: THREE.Ray): boolean {
    if (!this.active) return false;
    if (!ray.intersectPlane(this.dragPlane, _rayHitScratch)) return false;
    this.rawTargetWorld.copy(_rayHitScratch).add(this.grabOffsetWorld);
    this.hasPendingSolve = true;
    return true;
  }

  /**
   * Directly sets a world target position (coalesced — solves once on next RAF frame).
   */
  public setRawTargetWorld(pos: THREE.Vector3): void {
    if (!this.active) return;
    this.rawTargetWorld.copy(pos);
    this.hasPendingSolve = true;
  }

  /**
   * Executes EXACTLY ONE deterministic solve pass from `startPose`:
   * 1. Restores `startPose`
   * 2. Smooths `rawTargetWorld` -> `smoothedTargetWorld` with 1-Euro filter
   * 3. Computes `totalDeltaWorld = smoothedTargetWorld - startTargetWorld`
   * 4. Calls `solveFn(ctx)` once
   * 5. Enforces quaternion hemisphere continuity relative to the previous frame
   * Returns solve duration in ms, or -1 if skipped.
   */
  public step(dtSec: number, solveFn: (ctx: DragSolveContext) => void): number {
    if (!this.active || !this.runtime) return -1;

    const residualSq = this.rawTargetWorld.distanceToSquared(this.smoothedTargetWorld);
    if (!this.hasPendingSolve && residualSq < 1e-8) {
      return -1;
    }

    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.hasPendingSolve = false;

    // 1. Always restore drag-start pose (prevents any frame-to-frame drift or accumulation)
    applyPoseState(this.runtime, this.startPose, { applyRoot: true, updateMatrices: true });

    // 2. Smooth input target with 1-Euro filter
    this.targetFilter.filter(this.rawTargetWorld, dtSec, this.smoothedTargetWorld);
    if (this.rawTargetWorld.distanceToSquared(this.smoothedTargetWorld) < 1e-8) {
      this.smoothedTargetWorld.copy(this.rawTargetWorld);
    }

    // 3. Total delta from drag-start (never incremental!)
    this.totalDeltaWorld.subVectors(this.smoothedTargetWorld, this.startTargetWorld);
    if (this.totalDeltaWorld.lengthSq() > 1e-9) {
      this.moved = true;
    }

    // 4. Single solve pass
    this._solveCtx.runtime = this.runtime;
    this._solveCtx.dtSec = dtSec;
    solveFn(this._solveCtx);

    // 5. Guarantee quaternion sign continuity across frames
    this.quatContinuity.enforceRuntime(this.runtime);

    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return t1 - t0;
  }

  /**
   * Ends the drag session and captures the final PoseState for a single store commit.
   */
  public end(): { moved: boolean; finalPose: PoseState } | null {
    if (!this.active || !this.runtime) return null;
    const moved = this.moved;
    capturePoseState(this.runtime, this.finalPose, true);
    this.active = false;
    this.hasPendingSolve = false;
    this.runtime = null;
    return { moved, finalPose: this.finalPose };
  }

  /**
   * Cancels the drag session and restores the exact drag-start pose.
   */
  public cancel(): void {
    if (this.active && this.runtime) {
      applyPoseState(this.runtime, this.startPose, { applyRoot: true, updateMatrices: true });
    }
    this.active = false;
    this.hasPendingSolve = false;
    this.moved = false;
    this.runtime = null;
  }

  public hasSettlingTarget(): boolean {
    if (!this.active) return false;
    return (
      this.hasPendingSolve ||
      this.rawTargetWorld.distanceToSquared(this.smoothedTargetWorld) > 1e-8
    );
  }
}

// ============================================================================
// Objective Jitter Debug Monitor (Zero-Alloc Ring Buffer + Canvas Plotter)
// ============================================================================

const JITTER_HISTORY_LEN = 180;

export class JitterMonitor {
  private readonly prevPos = new Float64Array(JITTER_MONITOR_SLOTS.length * 3);
  private readonly currPos = new Float64Array(JITTER_MONITOR_SLOTS.length * 3);
  private hasSample = false;
  private trackedCharId: string | null = null;

  public readonly deltaMmHistory = new Float32Array(JITTER_HISTORY_LEN);
  public readonly solveMsHistory = new Float32Array(JITTER_HISTORY_LEN);
  public head = 0;
  public count = 0;
  public latestDeltaMm = 0;
  public peakDeltaMm = 0;
  public latestSolveMs = 0;
  public worstSlotName = '';

  public reset(): void {
    this.hasSample = false;
    this.trackedCharId = null;
    this.deltaMmHistory.fill(0);
    this.solveMsHistory.fill(0);
    this.head = 0;
    this.count = 0;
    this.latestDeltaMm = 0;
    this.peakDeltaMm = 0;
    this.latestSolveMs = 0;
    this.worstSlotName = '';
  }

  public sampleRuntime(runtime: CharacterRuntime, solveMs = 0): number {
    if (this.trackedCharId !== runtime.id) {
      this.trackedCharId = runtime.id;
      this.hasSample = false;
    }

    sampleCoreJointWorldPositions(runtime, this.currPos);
    let deltaMm = 0;
    if (this.hasSample) {
      const { maxMeters, worstSlotIndex } = maxJointDisplacementMeters(this.prevPos, this.currPos);
      deltaMm = maxMeters * 1000;
      if (worstSlotIndex >= 0) {
        this.worstSlotName = JITTER_MONITOR_SLOTS[worstSlotIndex];
      }
    } else {
      this.hasSample = true;
    }
    this.prevPos.set(this.currPos);

    this.deltaMmHistory[this.head] = deltaMm;
    this.solveMsHistory[this.head] = solveMs;
    this.head = (this.head + 1) % JITTER_HISTORY_LEN;
    if (this.count < JITTER_HISTORY_LEN) this.count++;

    this.latestDeltaMm = deltaMm;
    this.latestSolveMs = solveMs;

    // Rolling peak over buffered window
    let peak = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.deltaMmHistory[i] > peak) peak = this.deltaMmHistory[i];
    }
    this.peakDeltaMm = peak;
    return deltaMm;
  }

  /**
   * Renders the jitter plot directly onto a 2D canvas without React re-renders.
   */
  public drawToCanvas(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.clearRect(0, 0, width, height);

    // Background grid
    const padTop = 20;
    const padBottom = 14;
    const plotH = Math.max(10, height - padTop - padBottom);
    const scaleMaxMm = Math.max(2.0, this.peakDeltaMm * 1.15);

    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let g = 0; g <= 2; g++) {
      const y = padTop + (plotH * g) / 2;
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();

    // 0.1 mm stability reference line
    if (scaleMaxMm >= 0.2) {
      const refY = padTop + plotH * (1 - 0.1 / scaleMaxMm);
      ctx.strokeStyle = 'rgba(52,211,153,0.35)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(0, refY);
      ctx.lineTo(width, refY);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Plot joint delta history (mm/frame)
    if (this.count > 1) {
      ctx.beginPath();
      const stepX = width / (JITTER_HISTORY_LEN - 1);
      const startIdx = (this.head - this.count + JITTER_HISTORY_LEN) % JITTER_HISTORY_LEN;
      for (let i = 0; i < this.count; i++) {
        const idx = (startIdx + i) % JITTER_HISTORY_LEN;
        const mm = this.deltaMmHistory[idx];
        const x = (JITTER_HISTORY_LEN - this.count + i) * stepX;
        const norm = Math.min(1, mm / scaleMaxMm);
        const y = padTop + plotH * (1 - norm);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = this.latestDeltaMm > 0.5 ? '#fbbf24' : '#34d399';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Crisp monochrome HUD labels
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillStyle = '#e6e8ee';
    ctx.fillText(
      `Δ ${this.latestDeltaMm.toFixed(3)}mm  pk ${this.peakDeltaMm.toFixed(2)}mm  solve ${this.latestSolveMs.toFixed(2)}ms`,
      6,
      12
    );
    ctx.fillStyle = 'rgba(230,232,238,0.55)';
    ctx.fillText(
      this.worstSlotName ? `max: ${this.worstSlotName} · scale ${scaleMaxMm.toFixed(1)}mm` : `scale ${scaleMaxMm.toFixed(1)}mm`,
      6,
      height - 4
    );
  }
}

export const jitterMonitor = new JitterMonitor();

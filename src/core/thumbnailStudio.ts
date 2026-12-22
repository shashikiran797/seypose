import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { getFingerBoneCurlAxisLocal } from './poseService';
import type { CharacterRuntime, FingerName, HandPoseState, HandSide } from './types';

export interface ThumbnailQueueStatus {
  pendingCount: number;
  isUpdating: boolean;
}

type StatusListener = (status: ThumbnailQueueStatus) => void;

type RenderTask = () => Promise<void>;

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _skinned = new THREE.Vector3();
const _tmpV = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _boneMats: THREE.Matrix4[] = [];

const FINGER_BONE_RE = /thumb|index|middle|ring|pinky/i;

function makeCleanMaterialForThumbnail(srcMat: THREE.Material | null | undefined): THREE.Material {
  if (!srcMat) {
    return new THREE.MeshStandardMaterial({
      color: '#c8ccd4',
      roughness: 0.62,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
  }

  // Strip custom onBeforeCompile / skin-weight highlight shaders and build a clean studio copy
  if ((srcMat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
    const s = srcMat as THREE.MeshStandardMaterial;
    const hasTex = Boolean(s.map);
    return new THREE.MeshStandardMaterial({
      color: hasTex ? s.color.clone() : s.color.clone(),
      map: s.map ?? null,
      normalMap: s.normalMap ?? null,
      roughnessMap: s.roughnessMap ?? null,
      metalnessMap: s.metalnessMap ?? null,
      roughness: s.roughness ?? 0.58,
      metalness: s.metalness ?? 0.05,
      emissive: s.emissive ? s.emissive.clone() : new THREE.Color(0x000000),
      emissiveIntensity: s.emissiveIntensity ?? 0,
      alphaTest: s.alphaTest ?? 0,
      transparent: s.transparent ?? false,
      opacity: s.opacity ?? 1,
      side: s.side ?? THREE.FrontSide,
    });
  }

  if ((srcMat as THREE.MeshPhongMaterial).isMeshPhongMaterial) {
    const s = srcMat as THREE.MeshPhongMaterial;
    return new THREE.MeshStandardMaterial({
      color: s.color ? s.color.clone() : new THREE.Color('#c8ccd4'),
      map: s.map ?? null,
      normalMap: s.normalMap ?? null,
      roughness: THREE.MathUtils.clamp(1 - Math.sqrt(Math.min(100, s.shininess ?? 30) / 100) * 0.6, 0.28, 0.85),
      metalness: 0.06,
      alphaTest: s.alphaTest ?? 0,
      transparent: s.transparent ?? false,
      opacity: s.opacity ?? 1,
      side: s.side ?? THREE.FrontSide,
    });
  }

  if ((srcMat as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
    const s = srcMat as THREE.MeshBasicMaterial;
    return new THREE.MeshStandardMaterial({
      color: s.color ? s.color.clone() : new THREE.Color('#c8ccd4'),
      map: s.map ?? null,
      roughness: 0.62,
      metalness: 0.04,
      transparent: s.transparent ?? false,
      opacity: s.opacity ?? 1,
      side: s.side ?? THREE.FrontSide,
    });
  }

  return new THREE.MeshStandardMaterial({
    color: '#c8ccd4',
    roughness: 0.62,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
}

function getOriginalMeshMaterial(
  mesh: THREE.Mesh,
  origMap?: Map<THREE.Mesh, THREE.Material | THREE.Material[]>
): THREE.Material | THREE.Material[] | null {
  if (origMap?.has(mesh)) return origMap.get(mesh) ?? null;
  return mesh.material ?? null;
}

/**
 * Computes CPU skinned world-space bounds for a cloned character root,
 * striding large meshes so even 80k+ vertex characters measure in a few milliseconds.
 */
function computeSkinnedBounds(
  root: THREE.Object3D,
  options?: { ignoreFingers?: boolean; samplePoints?: THREE.Vector3[] }
): THREE.Box3 {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const ignoreFingers = Boolean(options?.ignoreFingers);
  const samplePoints = options?.samplePoints;

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const posAttr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!posAttr || posAttr.count === 0) return;

    const sm = mesh as THREE.SkinnedMesh;
    const isSkinned =
      Boolean(sm.isSkinnedMesh) &&
      Boolean(sm.skeleton) &&
      Boolean(sm.geometry.getAttribute('skinIndex')) &&
      Boolean(sm.geometry.getAttribute('skinWeight'));

    const step = Math.max(1, Math.floor(posAttr.count / 1200));

    if (isSkinned) {
      sm.skeleton.update();
      const si = sm.geometry.getAttribute('skinIndex') as THREE.BufferAttribute;
      const sw = sm.geometry.getAttribute('skinWeight') as THREE.BufferAttribute;
      const bones = sm.skeleton.bones;
      const inverses = sm.skeleton.boneInverses;
      const fingerFlags = ignoreFingers
        ? bones.map((b) => FINGER_BONE_RE.test(b.name))
        : null;

      _boneMats.length = bones.length;
      for (let bi = 0; bi < bones.length; bi++) {
        if (!_boneMats[bi]) _boneMats[bi] = new THREE.Matrix4();
        _boneMats[bi].multiplyMatrices(bones[bi].matrixWorld, inverses[bi]);
      }

      const bindMat = sm.bindMatrix;
      const bindInv = sm.bindMatrixInverse;

      for (let i = 0; i < posAttr.count; i += step) {
        const w0 = sw.getX(i);
        const w1 = sw.getY(i);
        const w2 = sw.getZ(i);
        const w3 = sw.getW(i);
        const wSum = w0 + w1 + w2 + w3;
        if (wSum < 1e-4) continue;

        const i0 = si.getX(i);
        const i1 = si.getY(i);
        const i2 = si.getZ(i);
        const i3 = si.getW(i);

        if (fingerFlags) {
          let fingerWeight = 0;
          if (fingerFlags[i0]) fingerWeight += w0;
          if (fingerFlags[i1]) fingerWeight += w1;
          if (fingerFlags[i2]) fingerWeight += w2;
          if (fingerFlags[i3]) fingerWeight += w3;
          if (fingerWeight > 0.55) continue;
        }

        _v.fromBufferAttribute(posAttr, i).applyMatrix4(bindMat);
        _skinned.set(0, 0, 0);

        if (w0 > 0 && _boneMats[i0]) {
          _tmpV.copy(_v).applyMatrix4(_boneMats[i0]).multiplyScalar(w0);
          _skinned.add(_tmpV);
        }
        if (w1 > 0 && _boneMats[i1]) {
          _tmpV.copy(_v).applyMatrix4(_boneMats[i1]).multiplyScalar(w1);
          _skinned.add(_tmpV);
        }
        if (w2 > 0 && _boneMats[i2]) {
          _tmpV.copy(_v).applyMatrix4(_boneMats[i2]).multiplyScalar(w2);
          _skinned.add(_tmpV);
        }
        if (w3 > 0 && _boneMats[i3]) {
          _tmpV.copy(_v).applyMatrix4(_boneMats[i3]).multiplyScalar(w3);
          _skinned.add(_tmpV);
        }

        _skinned.multiplyScalar(1 / wSum).applyMatrix4(bindInv);
        if (sm.bindMode === 'detached') {
          _skinned.applyMatrix4(sm.matrixWorld);
        }
        if (Number.isFinite(_skinned.x) && Number.isFinite(_skinned.y) && Number.isFinite(_skinned.z)) {
          box.expandByPoint(_skinned);
          if (samplePoints && samplePoints.length < 400) {
            samplePoints.push(_skinned.clone());
          }
        }
      }
    } else {
      _mat4.copy(mesh.matrixWorld);
      for (let i = 0; i < posAttr.count; i += step) {
        _v.fromBufferAttribute(posAttr, i).applyMatrix4(_mat4);
        if (Number.isFinite(_v.x) && Number.isFinite(_v.y) && Number.isFinite(_v.z)) {
          box.expandByPoint(_v);
          if (samplePoints && samplePoints.length < 400) {
            samplePoints.push(_v.clone());
          }
        }
      }
    }
  });

  if (box.isEmpty()) {
    box.setFromCenterAndSize(new THREE.Vector3(0, 0.9, 0), new THREE.Vector3(0.6, 1.75, 0.4));
  }
  return box;
}

/** Projects sampled vertices along a candidate yaw/pitch and computes 2D silhouette bounding area. */
function measureProjectedArea(
  points: THREE.Vector3[],
  center: THREE.Vector3,
  yawRad: number,
  pitchRad: number
): number {
  const dir = new THREE.Vector3(
    Math.sin(yawRad) * Math.cos(pitchRad),
    Math.sin(pitchRad),
    Math.cos(yawRad) * Math.cos(pitchRad)
  ).normalize();
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
  const up = new THREE.Vector3().crossVectors(dir, right).normalize();

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const dx = points[i].x - center.x;
    const dy = points[i].y - center.y;
    const dz = points[i].z - center.z;
    const x = dx * right.x + dy * right.y + dz * right.z;
    const y = dx * up.x + dy * up.y + dz * up.z;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return Math.max(0, (maxX - minX) * (maxY - minY));
}

function fitPerspectiveCameraToBox(
  camera: THREE.PerspectiveCamera,
  box: THREE.Box3,
  viewDir: THREE.Vector3,
  paddingFactor: number,
  aspect: number,
  upVec: THREE.Vector3 = new THREE.Vector3(0, 1, 0)
): void {
  const center = box.getCenter(new THREE.Vector3());
  const dir = viewDir.clone().normalize();

  const right = new THREE.Vector3().crossVectors(upVec, dir);
  if (right.lengthSq() < 1e-6) {
    right.set(1, 0, 0);
  } else {
    right.normalize();
  }
  const trueUp = new THREE.Vector3().crossVectors(dir, right).normalize();

  const corners = [
    new THREE.Vector3(box.min.x, box.min.y, box.min.z),
    new THREE.Vector3(box.min.x, box.min.y, box.max.z),
    new THREE.Vector3(box.min.x, box.max.y, box.min.z),
    new THREE.Vector3(box.min.x, box.max.y, box.max.z),
    new THREE.Vector3(box.max.x, box.min.y, box.min.z),
    new THREE.Vector3(box.max.x, box.min.y, box.max.z),
    new THREE.Vector3(box.max.x, box.max.y, box.min.z),
    new THREE.Vector3(box.max.x, box.max.y, box.max.z),
  ];

  let halfW = 0;
  let halfH = 0;
  let halfD = 0;
  for (const c of corners) {
    const rel = c.sub(center);
    halfW = Math.max(halfW, Math.abs(rel.dot(right)));
    halfH = Math.max(halfH, Math.abs(rel.dot(trueUp)));
    halfD = Math.max(halfD, Math.abs(rel.dot(dir)));
  }

  const vFov = THREE.MathUtils.degToRad(camera.fov);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);

  const distV = (halfH * paddingFactor) / Math.tan(vFov / 2);
  const distH = (halfW * paddingFactor) / Math.tan(hFov / 2);
  const dist = Math.max(distV, distH, 0.15) + halfD;

  camera.aspect = aspect;
  camera.near = Math.max(0.01, dist - halfD * 3 - 0.5);
  camera.far = dist + halfD * 3 + 4;
  camera.up.copy(trueUp);
  camera.position.copy(center).addScaledVector(dir, dist);
  camera.lookAt(center);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

function scheduleIdle(fn: () => void): void {
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
    .requestIdleCallback;
  if (typeof ric === 'function') {
    ric(fn, { timeout: 120 });
  } else {
    window.setTimeout(fn, 16);
  }
}

async function downscaleAndEncodeBlob(
  srcCanvas: HTMLCanvasElement,
  targetW: number,
  targetH: number,
  maxBytes = 40 * 1024
): Promise<Blob> {
  const out = document.createElement('canvas');
  out.width = targetW;
  out.height = targetH;
  const ctx = out.getContext('2d')!;
  ctx.clearRect(0, 0, targetW, targetH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(srcCanvas, 0, 0, targetW, targetH);

  const toBlob = (type: string, quality?: number) =>
    new Promise<Blob | null>((resolve) => out.toBlob(resolve, type, quality));

  // Prefer WebP with alpha for compact <40KB thumbnails, fall back to PNG with alpha
  for (const q of [0.86, 0.72, 0.58]) {
    const webp = await toBlob('image/webp', q);
    if (webp && webp.type === 'image/webp' && (webp.size <= maxBytes || q <= 0.58)) {
      return webp;
    }
  }
  const png = await toBlob('image/png');
  return png ?? new Blob([], { type: 'image/png' });
}

function cloneWithCleanMaterials(
  sourceRoot: THREE.Object3D,
  originalMaterials?: Map<THREE.Mesh, THREE.Material | THREE.Material[]>
): { clone: THREE.Object3D; clonedMaterials: THREE.Material[] } {
  const clone = SkeletonUtils.clone(sourceRoot);
  const clonedMaterials: THREE.Material[] = [];

  // Map source meshes by order so we restore original un-patched materials regardless of current view mode
  const srcMeshes: THREE.Mesh[] = [];
  sourceRoot.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) srcMeshes.push(o as THREE.Mesh);
  });

  let idx = 0;
  clone.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const srcMesh = srcMeshes[idx++];
    const origMat = srcMesh ? getOriginalMeshMaterial(srcMesh, originalMaterials) : mesh.material;

    if (Array.isArray(origMat)) {
      const mats = origMat.map((m) => makeCleanMaterialForThumbnail(m));
      clonedMaterials.push(...mats);
      mesh.material = mats;
    } else {
      const mat = makeCleanMaterialForThumbnail(origMat);
      clonedMaterials.push(mat);
      mesh.material = mat;
    }
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
  });

  clone.position.set(0, 0, 0);
  clone.rotation.set(0, 0, 0);
  clone.scale.set(1, 1, 1);
  clone.updateMatrixWorld(true);
  return { clone, clonedMaterials };
}

class ThumbnailStudio {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private pmremTex: THREE.Texture | null = null;
  private queue: RenderTask[] = [];
  private isProcessing = false;
  private listeners = new Set<StatusListener>();

  public subscribe(listener: StatusListener): () => void {
    this.listeners.add(listener);
    listener(this.getStatus());
    return () => this.listeners.delete(listener);
  }

  public getStatus(): ThumbnailQueueStatus {
    return {
      pendingCount: this.queue.length + (this.isProcessing ? 1 : 0),
      isUpdating: this.isProcessing || this.queue.length > 0,
    };
  }

  private emit(): void {
    const st = this.getStatus();
    this.listeners.forEach((l) => l(st));
  }

  private ensureRenderer(): {
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
  } {
    if (this.renderer && this.scene && this.camera) {
      return { renderer: this.renderer, scene: this.scene, camera: this.camera };
    }

    const renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = false;
    renderer.setPixelRatio(1);
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();

    // Neutral studio PMREM environment for clean soft reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.pmremTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = this.pmremTex;
    scene.environmentIntensity = 0.6;
    pmrem.dispose();

    // Fixed studio 3-point lighting rig (completely independent of user's lights)
    const hemi = new THREE.HemisphereLight('#f4f6fa', '#4b505c', 0.68);
    scene.add(hemi);

    const key = new THREE.DirectionalLight('#fff2df', 2.05);
    key.position.set(-2.4, 3.6, 3.2);
    scene.add(key);

    const fill = new THREE.DirectionalLight('#c8dcf7', 0.85);
    fill.position.set(3.1, 1.5, 2.0);
    scene.add(fill);

    const rim = new THREE.DirectionalLight('#e2ecff', 1.15);
    rim.position.set(0.4, 2.4, -3.2);
    scene.add(rim);

    const camera = new THREE.PerspectiveCamera(28, 256 / 320, 0.01, 100);

    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    return { renderer, scene, camera };
  }

  private enqueue(task: RenderTask): Promise<void> {
    return new Promise<void>((resolve) => {
      this.queue.push(async () => {
        try {
          await task();
        } catch (err) {
          console.warn('[ThumbnailStudio] Render task failed:', err);
        } finally {
          resolve();
        }
      });
      this.emit();
      this.pump();
    });
  }

  private pump(): void {
    if (this.isProcessing || this.queue.length === 0) return;
    this.isProcessing = true;
    this.emit();

    scheduleIdle(async () => {
      const next = this.queue.shift();
      if (next) {
        await next();
      }
      this.isProcessing = false;
      this.emit();
      if (this.queue.length > 0) {
        this.pump();
      }
    });
  }

  /**
   * Renders a 256x320 transparent T/rest-pose character thumbnail (2x supersampled).
   */
  public renderCharacterThumbnail(
    sourceRoot: THREE.Object3D,
    originalMaterials?: Map<THREE.Mesh, THREE.Material | THREE.Material[]>
  ): Promise<Blob> {
    let resultBlob = new Blob([], { type: 'image/png' });
    return this.enqueue(async () => {
      const { renderer, scene, camera } = this.ensureRenderer();
      const { clone, clonedMaterials } = cloneWithCleanMaterials(sourceRoot, originalMaterials);
      scene.add(clone);

      try {
        const finalW = 256;
        const finalH = 320;
        renderer.setSize(finalW * 2, finalH * 2, false);

        const box = computeSkinnedBounds(clone, { ignoreFingers: false });
        camera.fov = 28;
        const yaw = THREE.MathUtils.degToRad(12);
        const pitch = THREE.MathUtils.degToRad(4);
        const viewDir = new THREE.Vector3(
          Math.sin(yaw) * Math.cos(pitch),
          Math.sin(pitch),
          Math.cos(yaw) * Math.cos(pitch)
        );
        fitPerspectiveCameraToBox(camera, box, viewDir, 1.08, finalW / finalH);

        renderer.clear();
        renderer.render(scene, camera);
        resultBlob = await downscaleAndEncodeBlob(renderer.domElement, finalW, finalH);
      } finally {
        scene.remove(clone);
        clonedMaterials.forEach((m) => m.dispose());
      }
    }).then(() => resultBlob);
  }

  /**
   * Renders a 256x320 transparent body pose thumbnail (2x supersampled) using CPU skinned bounds
   * and automatic best-yaw framing to maximize silhouette readability without cropping the head.
   */
  public renderBodyPoseThumbnail(
    rt: CharacterRuntime,
    customApplyPose?: (clone: THREE.Object3D) => void
  ): Promise<Blob> {
    let resultBlob = new Blob([], { type: 'image/png' });
    return this.enqueue(async () => {
      const { renderer, scene, camera } = this.ensureRenderer();
      const { clone, clonedMaterials } = cloneWithCleanMaterials(
        rt.characterRoot,
        rt.originalMaterials
      );
      if (customApplyPose) {
        customApplyPose(clone);
      }
      scene.add(clone);

      try {
        const finalW = 256;
        const finalH = 320;
        renderer.setSize(finalW * 2, finalH * 2, false);

        const samples: THREE.Vector3[] = [];
        const box = computeSkinnedBounds(clone, { ignoreFingers: true, samplePoints: samples });

        // Ensure head bone top stays uncropped inside bounding box
        const headBoneName = rt.humanoidRig.getBone('Head')?.name;
        if (headBoneName) {
          clone.traverse((o) => {
            if (o.name === headBoneName) {
              o.getWorldPosition(_v2);
              box.expandByPoint(new THREE.Vector3(_v2.x, _v2.y + 0.16, _v2.z));
            }
          });
        }

        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const pitch = THREE.MathUtils.degToRad(5);

        // Default slight 3/4 view; if mostly flat on facing axis, pick max silhouette yaw (-35..+35)
        let bestYawDeg = 14;
        if (size.x < size.z * 0.72 || size.z > size.x * 1.15) {
          let bestArea = -1;
          for (const yawDeg of [-35, -20, -5, 10, 25, 35]) {
            const area = measureProjectedArea(
              samples,
              center,
              THREE.MathUtils.degToRad(yawDeg),
              pitch
            );
            if (area > bestArea) {
              bestArea = area;
              bestYawDeg = yawDeg;
            }
          }
        }

        camera.fov = 30;
        const yaw = THREE.MathUtils.degToRad(bestYawDeg);
        const viewDir = new THREE.Vector3(
          Math.sin(yaw) * Math.cos(pitch),
          Math.sin(pitch),
          Math.cos(yaw) * Math.cos(pitch)
        );
        fitPerspectiveCameraToBox(camera, box, viewDir, 1.1, finalW / finalH);

        renderer.clear();
        renderer.render(scene, camera);
        resultBlob = await downscaleAndEncodeBlob(renderer.domElement, finalW, finalH);
      } finally {
        scene.remove(clone);
        clonedMaterials.forEach((m) => m.dispose());
      }
    }).then(() => resultBlob);
  }

  /**
   * Renders a 192x192 (1:1) transparent close-up hand thumbnail (2x supersampled)
   * with fingers pointing UP and camera ~35 deg off the palm normal for readable curl.
   */
  public renderHandPoseThumbnail(
    rt: CharacterRuntime,
    side: HandSide,
    handStateOverride?: HandPoseState
  ): Promise<Blob> {
    let resultBlob = new Blob([], { type: 'image/png' });
    return this.enqueue(async () => {
      const { renderer, scene, camera } = this.ensureRenderer();
      const { clone, clonedMaterials } = cloneWithCleanMaterials(
        rt.characterRoot,
        rt.originalMaterials
      );
      scene.add(clone);

      try {
        const prefix = side === 'left' ? 'LeftHand' : 'RightHand';

        // Map cloned bones by name so we can apply an optional preset preview without touching live character
        const cloneBones = new Map<string, THREE.Bone>();
        clone.traverse((o) => {
          if ((o as THREE.Bone).isBone) cloneBones.set(o.name, o as THREE.Bone);
        });

        // If previewing a handState preset (e.g. built-in presets), apply it on the clone ONLY
        if (handStateOverride) {
          const fingers: Array<{ finger: FingerName; cap: string }> = [
            { finger: 'thumb', cap: 'Thumb' },
            { finger: 'index', cap: 'Index' },
            { finger: 'middle', cap: 'Middle' },
            { finger: 'ring', cap: 'Ring' },
            { finger: 'pinky', cap: 'Pinky' },
          ];
          const sideSign = side === 'left' ? 1 : -1;
          for (const { finger, cap } of fingers) {
            const curlVal = THREE.MathUtils.clamp(handStateOverride.curl[finger] ?? 0, 0, 1);
            const spreadVal = THREE.MathUtils.clamp(handStateOverride.spread[finger] ?? 0, -1, 1);
            for (const p of [1, 2, 3] as const) {
              const slot = `${prefix}${cap}${p}`;
              const liveBone = rt.humanoidRig.getBone(slot);
              if (!liveBone) continue;
              const cloneBone = cloneBones.get(liveBone.name);
              const rest = rt.humanoidRig.restPose.get(liveBone.name);
              const curlAxisLocal = getFingerBoneCurlAxisLocal(rt, side, finger, p);
              if (!cloneBone || !rest || !curlAxisLocal) continue;

              const curlAngle =
                finger === 'thumb'
                  ? curlVal * (p === 1 ? 0.95 : p === 2 ? 1.05 : 0.95)
                  : curlVal * (p === 1 ? 1.15 : p === 2 ? 1.35 : 1.05);
              const q = new THREE.Quaternion().setFromAxisAngle(curlAxisLocal, curlAngle);
              cloneBone.quaternion.copy(rest.localQuaternion).multiply(q).normalize();

              if (p === 1 && Math.abs(spreadVal) > 1e-4) {
                const handB = rt.humanoidRig.getBone(prefix);
                const idxB = rt.humanoidRig.getBone(`${prefix}Index1`);
                const pnkB = rt.humanoidRig.getBone(`${prefix}Pinky1`);
                if (handB && idxB && pnkB) {
                  const pH = rt.humanoidRig.restPose.get(handB.name)!.worldPosition;
                  const pI = rt.humanoidRig.restPose.get(idxB.name)!.worldPosition;
                  const pP = rt.humanoidRig.restPose.get(pnkB.name)!.worldPosition;
                  const fwd = pI.clone().lerp(pP, 0.5).sub(pH).normalize();
                  const acr = pP.clone().sub(pI).normalize();
                  const pNorm = (side === 'left'
                    ? new THREE.Vector3().crossVectors(acr, fwd)
                    : new THREE.Vector3().crossVectors(fwd, acr)
                  ).normalize();
                  const qSpChar = new THREE.Quaternion().setFromAxisAngle(
                    pNorm,
                    -sideSign * spreadVal * 0.35
                  );
                  const qSpLocal = rest.worldQuaternion
                    .clone()
                    .invert()
                    .multiply(qSpChar)
                    .multiply(rest.worldQuaternion);
                  cloneBone.quaternion.multiply(qSpLocal).normalize();
                }
              }
            }
          }
        }

        clone.updateMatrixWorld(true);

        // Locate hand bones on clone for tight bounding box & palm orientation
        const getCloneBoneWorld = (slot: string): THREE.Vector3 | null => {
          const live = rt.humanoidRig.getBone(slot);
          if (!live) return null;
          const cb = cloneBones.get(live.name);
          if (!cb) return null;
          return cb.getWorldPosition(new THREE.Vector3());
        };

        const handBox = new THREE.Box3();
        const wristP = getCloneBoneWorld(prefix);
        if (wristP) handBox.expandByPoint(wristP);

        const idx1 = getCloneBoneWorld(`${prefix}Index1`);
        const mid1 = getCloneBoneWorld(`${prefix}Middle1`);
        const pnk1 = getCloneBoneWorld(`${prefix}Pinky1`);

        for (const cap of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
          for (const p of [1, 2, 3]) {
            const pt = getCloneBoneWorld(`${prefix}${cap}${p}`);
            if (pt) handBox.expandByPoint(pt);
          }
        }

        if (handBox.isEmpty()) {
          handBox.setFromCenterAndSize(new THREE.Vector3(0, 1.2, 0), new THREE.Vector3(0.2, 0.2, 0.2));
        }
        // Slightly expand to include fingertip flesh beyond distal joint
        handBox.expandByScalar(0.028);

        // Derive palm frame: fingersUp points wrist -> knuckles (camera UP so fingers point straight UP)
        const fingersUp = new THREE.Vector3(0, 1, 0);
        if (wristP && (mid1 || idx1)) {
          fingersUp.copy((mid1 ?? idx1)!).sub(wristP);
          if (fingersUp.lengthSq() > 1e-6) fingersUp.normalize();
        }
        const across = new THREE.Vector3(0, 0, -1);
        if (idx1 && pnk1) {
          across.copy(pnk1).sub(idx1);
          if (across.lengthSq() > 1e-6) across.normalize();
        }
        const palmNormal =
          side === 'left'
            ? new THREE.Vector3().crossVectors(across, fingersUp)
            : new THREE.Vector3().crossVectors(fingersUp, across);
        if (palmNormal.lengthSq() < 1e-6) palmNormal.set(0, -1, 0);
        palmNormal.normalize();

        // View ~35° off the palm normal toward the thumb/pinky edge so finger curl is unmistakably readable
        const thumbSign = side === 'left' ? -1 : 1;
        const viewDir = palmNormal
          .clone()
          .multiplyScalar(Math.cos(THREE.MathUtils.degToRad(35)))
          .addScaledVector(across, thumbSign * Math.sin(THREE.MathUtils.degToRad(35)))
          .addScaledVector(fingersUp, -0.1)
          .normalize();

        const finalSize = 192;
        renderer.setSize(finalSize * 2, finalSize * 2, false);
        camera.fov = 25;
        fitPerspectiveCameraToBox(camera, handBox, viewDir, 1.15, 1.0, fingersUp);

        renderer.clear();
        renderer.render(scene, camera);
        resultBlob = await downscaleAndEncodeBlob(renderer.domElement, finalSize, finalSize);
      } finally {
        scene.remove(clone);
        clonedMaterials.forEach((m) => m.dispose());
      }
    }).then(() => resultBlob);
  }

  /**
   * Renders a 192x192 (1:1) transparent 3/4 isometric thumbnail (2x supersampled) for furniture/props.
   */
  public renderPropThumbnail(sourceRoot: THREE.Object3D): Promise<Blob> {
    let resultBlob = new Blob([], { type: 'image/png' });
    return this.enqueue(async () => {
      const { renderer, scene, camera } = this.ensureRenderer();
      const { clone, clonedMaterials } = cloneWithCleanMaterials(sourceRoot);
      scene.add(clone);

      try {
        const finalSize = 192;
        renderer.setSize(finalSize * 2, finalSize * 2, false);

        const box = computeSkinnedBounds(clone, { ignoreFingers: false });
        const size = box.getSize(new THREE.Vector3());
        // Pick slightly more dramatic angle for very flat or tall props
        const yaw = THREE.MathUtils.degToRad(34);
        const pitch = THREE.MathUtils.degToRad(size.y < Math.max(size.x, size.z) * 0.25 ? 36 : 22);
        const viewDir = new THREE.Vector3(
          Math.sin(yaw) * Math.cos(pitch),
          Math.sin(pitch),
          Math.cos(yaw) * Math.cos(pitch)
        );
        camera.fov = 28;
        fitPerspectiveCameraToBox(camera, box, viewDir, 1.14, 1.0);

        renderer.clear();
        renderer.render(scene, camera);
        resultBlob = await downscaleAndEncodeBlob(renderer.domElement, finalSize, finalSize);
      } finally {
        scene.remove(clone);
        clonedMaterials.forEach((m) => m.dispose());
      }
    }).then(() => resultBlob);
  }

  public dispose(): void {
    this.queue = [];
    this.isProcessing = false;
    this.pmremTex?.dispose();
    this.pmremTex = null;
    this.renderer?.dispose();
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.emit();
  }
}

export const thumbnailStudio = new ThumbnailStudio();

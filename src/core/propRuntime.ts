import * as THREE from 'three';
import type { ScenePropMaterialParams, SharedPropData } from './types';

export interface PropDataRuntime {
  dataId: string;
  assetUrl: string;
  template: THREE.Group;
  materials: Map<string, THREE.MeshStandardMaterial>;
  localBox: THREE.Box3;
  baseMinY: number;
}

export interface PropInstanceRuntime {
  id: string;
  dataId: string;
  rootGroup: THREE.Group;
  meshes: THREE.Mesh[];
  meshMaterialKeys: Map<THREE.Mesh, string[]>;
  localBox: THREE.Box3;
}

function toHexSafe(color: THREE.Color | undefined, fallback = '#d4d4d8'): string {
  if (!color) return fallback;
  return `#${color.getHexString()}`;
}

export function normalizeToStandardMaterial(src: THREE.Material | null | undefined): THREE.MeshStandardMaterial {
  if (src && (src as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
    const s = src as THREE.MeshStandardMaterial;
    const mat = s.clone();
    // Ensure consistent double-sided support option doesn't break editing
    return mat;
  }
  if (src && (src as THREE.MeshPhongMaterial).isMeshPhongMaterial) {
    const s = src as THREE.MeshPhongMaterial;
    return new THREE.MeshStandardMaterial({
      name: s.name || 'Material',
      color: s.color ? s.color.clone() : new THREE.Color('#d4d4d8'),
      map: s.map ?? null,
      roughness: THREE.MathUtils.clamp(1 - Math.sqrt(Math.min(100, s.shininess ?? 30) / 100) * 0.6, 0.2, 0.9),
      metalness: 0.05,
      opacity: s.opacity ?? 1,
      transparent: s.transparent ?? false,
      side: s.side ?? THREE.FrontSide,
    });
  }
  if (src && (src as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
    const s = src as THREE.MeshBasicMaterial;
    return new THREE.MeshStandardMaterial({
      name: s.name || 'Material',
      color: s.color ? s.color.clone() : new THREE.Color('#d4d4d8'),
      map: s.map ?? null,
      roughness: 0.62,
      metalness: 0.04,
      opacity: s.opacity ?? 1,
      transparent: s.transparent ?? false,
      side: s.side ?? THREE.FrontSide,
    });
  }
  return new THREE.MeshStandardMaterial({
    name: 'Material',
    color: '#d4d4d8',
    roughness: 0.62,
    metalness: 0.04,
  });
}

/**
 * Extracts a deduplicated map of editable MeshStandardMaterials + serializable params from a loaded GLB object.
 * Also maps each mesh to the material keys it uses so linked instances share the exact same live material objects.
 */
export function buildSharedPropMaterials(root: THREE.Object3D): {
  materials: Map<string, THREE.MeshStandardMaterial>;
  materialParams: Record<string, ScenePropMaterialParams>;
  meshMatKeys: Map<THREE.Mesh, string[]>;
} {
  const srcToKey = new Map<THREE.Material, string>();
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const materialParams: Record<string, ScenePropMaterialParams> = {};
  const meshMatKeys = new Map<THREE.Mesh, string[]>();
  let idx = 0;

  const ensureKey = (srcMat: THREE.Material | null | undefined): string => {
    if (srcMat && srcToKey.has(srcMat)) {
      return srcToKey.get(srcMat)!;
    }
    const std = normalizeToStandardMaterial(srcMat);
    const key = `mat_${idx++}`;
    const label = (srcMat?.name && srcMat.name.trim()) || `Material ${idx}`;
    std.name = label;
    if (srcMat) srcToKey.set(srcMat, key);
    materials.set(key, std);
    materialParams[key] = {
      key,
      name: label,
      color: toHexSafe(std.color, '#d4d4d8'),
      roughness: Number.isFinite(std.roughness) ? Math.max(0, Math.min(1, std.roughness)) : 0.6,
      metalness: Number.isFinite(std.metalness) ? Math.max(0, Math.min(1, std.metalness)) : 0.05,
      emissive: toHexSafe(std.emissive, '#000000'),
      emissiveIntensity: Number.isFinite(std.emissiveIntensity) ? std.emissiveIntensity : 0,
      opacity: Number.isFinite(std.opacity) ? Math.max(0, Math.min(1, std.opacity)) : 1,
      transparent: Boolean(std.transparent) || (std.opacity ?? 1) < 0.999,
      wireframe: Boolean(std.wireframe),
      doubleSided: std.side === THREE.DoubleSide,
    };
    return key;
  };

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (Array.isArray(mesh.material)) {
      const keys = mesh.material.map((m) => ensureKey(m));
      meshMatKeys.set(mesh, keys);
    } else {
      meshMatKeys.set(mesh, [ensureKey(mesh.material)]);
    }
  });

  if (materials.size === 0) {
    ensureKey(null);
  }

  return { materials, materialParams, meshMatKeys };
}

export function applyMaterialParamsToThree(
  mat: THREE.MeshStandardMaterial,
  params: ScenePropMaterialParams
): void {
  mat.color.set(params.color);
  mat.roughness = THREE.MathUtils.clamp(params.roughness, 0, 1);
  mat.metalness = THREE.MathUtils.clamp(params.metalness, 0, 1);
  mat.emissive.set(params.emissive);
  mat.emissiveIntensity = Math.max(0, params.emissiveIntensity);
  const alpha = THREE.MathUtils.clamp(params.opacity, 0, 1);
  mat.opacity = alpha;
  const needTrans = Boolean(params.transparent) || alpha < 0.999;
  if (mat.transparent !== needTrans) {
    mat.transparent = needTrans;
    mat.needsUpdate = true;
  }
  mat.wireframe = Boolean(params.wireframe);
  const nextSide = params.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
  if (mat.side !== nextSide) {
    mat.side = nextSide;
    mat.needsUpdate = true;
  }
}

export function syncDataRuntimeMaterials(
  dataRt: PropDataRuntime,
  sharedData: SharedPropData
): void {
  for (const [key, params] of Object.entries(sharedData.materials)) {
    const mat = dataRt.materials.get(key);
    if (mat) {
      applyMaterialParamsToThree(mat, params);
    }
  }
}

/**
 * Instantiates a live scene prop whose meshes share geometry & live Material objects with its PropDataRuntime.
 */
export function instantiatePropFromDataRuntime(
  propId: string,
  dataRt: PropDataRuntime,
  sharedData: SharedPropData
): PropInstanceRuntime {
  const rootGroup = new THREE.Group();
  rootGroup.name = `Prop_${propId}`;

  // Build ordered key list from template meshes
  const templateMeshes: THREE.Mesh[] = [];
  dataRt.template.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) templateMeshes.push(o as THREE.Mesh);
  });

  const clone = dataRt.template.clone(true);
  clone.position.set(0, 0, 0);
  clone.rotation.set(0, 0, 0);
  clone.scale.set(sharedData.scale[0], sharedData.scale[1], sharedData.scale[2]);
  clone.name = 'PropModelInner';

  const meshes: THREE.Mesh[] = [];
  const meshMaterialKeys = new Map<THREE.Mesh, string[]>();
  let idx = 0;
  clone.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const srcMesh = templateMeshes[idx++];
    const keys = (srcMesh?.userData.__matKeys as string[] | undefined) ?? Array.from(dataRt.materials.keys()).slice(0, 1);

    if (keys.length > 1) {
      mesh.material = keys.map((k) => dataRt.materials.get(k)!).filter(Boolean);
    } else if (keys[0] && dataRt.materials.get(keys[0])) {
      mesh.material = dataRt.materials.get(keys[0])!;
    }
    mesh.castShadow = sharedData.castShadow;
    mesh.receiveShadow = sharedData.receiveShadow;
    mesh.userData = {
      ...mesh.userData,
      isPropMesh: true,
      propId,
    };
    meshes.push(mesh);
    meshMaterialKeys.set(mesh, keys);
  });

  rootGroup.add(clone);
  rootGroup.updateMatrixWorld(true);

  return {
    id: propId,
    dataId: dataRt.dataId,
    rootGroup,
    meshes,
    meshMaterialKeys,
    localBox: dataRt.localBox.clone(),
  };
}

/**
 * Builds a translucent ghost preview with a subtle ground placement ring for drag-and-drop hints.
 */
export function buildDropGhostGroup(sourceRoot: THREE.Object3D): {
  group: THREE.Group;
  inner: THREE.Group;
  minY: number;
  ring: THREE.Mesh;
  materials: THREE.Material[];
} {
  const group = new THREE.Group();
  group.name = 'PropDropGhost';

  const inner = sourceRoot.clone(true) as THREE.Group;
  inner.position.set(0, 0, 0);
  inner.rotation.set(0, 0, 0);
  inner.scale.set(1, 1, 1);

  const ghostMat = new THREE.MeshStandardMaterial({
    color: '#38bdf8',
    emissive: '#0ea5e9',
    emissiveIntensity: 0.45,
    roughness: 0.4,
    metalness: 0.1,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const materials: THREE.Material[] = [ghostMat];

  inner.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.material = ghostMat;
    m.castShadow = false;
    m.receiveShadow = false;
    m.renderOrder = 500;
    m.raycast = () => {};
  });

  inner.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner);
  const minY = Number.isFinite(box.min.y) ? box.min.y : 0;
  const size = box.isEmpty() ? new THREE.Vector3(0.4, 0.4, 0.4) : box.getSize(new THREE.Vector3());
  const radius = Math.max(0.14, Math.hypot(size.x, size.z) * 0.48);

  const ringGeo = new THREE.RingGeometry(radius * 0.88, radius, 40);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: '#38bdf8',
    transparent: true,
    opacity: 0.65,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  materials.push(ringMat);
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.004;
  ring.renderOrder = 499;
  ring.raycast = () => {};

  group.add(inner);
  group.add(ring);
  return { group, inner, minY, ring, materials };
}

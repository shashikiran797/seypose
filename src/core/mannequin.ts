import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

interface SegmentDef {
  geometry: THREE.BufferGeometry;
  boneIndex: number;
}

/**
 * Attaches rigid single-bone skinning attributes to a BufferGeometry
 * and normalizes it for merging (non-indexed or matching attributes).
 */
function prepareSkinnedSegment(
  rawGeo: THREE.BufferGeometry,
  boneIndex: number,
  worldPos: THREE.Vector3,
  worldQuat?: THREE.Quaternion
): THREE.BufferGeometry {
  const geo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  rawGeo.dispose();

  if (!geo.attributes.normal) {
    geo.computeVertexNormals();
  }
  // Ensure UV exists for all merged segments
  if (!geo.attributes.uv) {
    const count = geo.attributes.position.count;
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }

  const matrix = new THREE.Matrix4();
  matrix.compose(
    worldPos,
    worldQuat ?? new THREE.Quaternion(),
    new THREE.Vector3(1, 1, 1)
  );
  geo.applyMatrix4(matrix);

  const count = geo.attributes.position.count;
  const skinIndices = new Uint16Array(count * 4);
  const skinWeights = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    skinIndices[i * 4] = boneIndex;
    skinWeights[i * 4] = 1.0;
  }
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeights, 4));

  // Keep only matching attributes for mergeGeometries
  for (const key of Object.keys(geo.attributes)) {
    if (!['position', 'normal', 'uv', 'skinIndex', 'skinWeight'].includes(key)) {
      geo.deleteAttribute(key);
    }
  }
  return geo;
}

/**
 * Creates a tapered anatomical limb capsule/lathe between two points along Y,
 * centered at midpoint or extending from start to end.
 */
function createTaperedLimbGeo(
  length: number,
  radiusStart: number,
  radiusMid: number,
  radiusEnd: number,
  segments = 14
): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const steps = 10;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = (t - 0.5) * length;
    let r: number;
    if (t < 0.08) {
      r = THREE.MathUtils.lerp(radiusStart * 0.55, radiusStart, t / 0.08);
    } else if (t > 0.92) {
      r = THREE.MathUtils.lerp(radiusEnd, radiusEnd * 0.55, (t - 0.92) / 0.08);
    } else if (t < 0.45) {
      const k = (t - 0.08) / 0.37;
      r = THREE.MathUtils.lerp(radiusStart, radiusMid, Math.sin((k * Math.PI) / 2));
    } else {
      const k = (t - 0.45) / 0.47;
      r = THREE.MathUtils.lerp(radiusMid, radiusEnd, k);
    }
    pts.push(new THREE.Vector2(Math.max(0.001, r), y));
  }
  return new THREE.LatheGeometry(pts, segments);
}

/**
 * Builds a procedural, artist-grade humanoid mannequin (~1.75m tall)
 * using standard Mixamo bone names and real SkinnedMesh + Skeleton binding.
 */
export function createProceduralMannequin(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'ProceduralMannequin';

  const bones: THREE.Bone[] = [];
  const boneMap = new Map<string, number>();

  const addBone = (
    name: string,
    parent: THREE.Object3D,
    lx: number,
    ly: number,
    lz: number
  ): THREE.Bone => {
    const bone = new THREE.Bone();
    bone.name = name;
    bone.position.set(lx, ly, lz);
    parent.add(bone);
    boneMap.set(name, bones.length);
    bones.push(bone);
    return bone;
  };

  // Standard Mixamo T-Pose hierarchy (~1.75m tall, standing on y = 0)
  const hips = addBone('Hips', root, 0, 0.96, 0);
  const spine = addBone('Spine', hips, 0, 0.11, 0);
  const spine1 = addBone('Spine1', spine, 0, 0.14, 0);
  const spine2 = addBone('Spine2', spine1, 0, 0.15, 0);
  const neck = addBone('Neck', spine2, 0, 0.14, 0);
  const head = addBone('Head', neck, 0, 0.10, 0);

  // Left Arm (+X side)
  const leftShoulder = addBone('LeftShoulder', spine2, 0.055, 0.105, 0);
  const leftArm = addBone('LeftArm', leftShoulder, 0.125, 0.0, 0);
  const leftForeArm = addBone('LeftForeArm', leftArm, 0.27, 0, 0);
  const leftHand = addBone('LeftHand', leftForeArm, 0.24, 0, 0);

  // Right Arm (-X side)
  const rightShoulder = addBone('RightShoulder', spine2, -0.055, 0.105, 0);
  const rightArm = addBone('RightArm', rightShoulder, -0.125, 0.0, 0);
  const rightForeArm = addBone('RightForeArm', rightArm, -0.27, 0, 0);
  const rightHand = addBone('RightHand', rightForeArm, -0.24, 0, 0);

  // Left & Right Fingers
  const buildFingers = (handBone: THREE.Bone, prefix: 'LeftHand' | 'RightHand', dir: 1 | -1) => {
    const fingerSpecs = [
      { key: 'Thumb', x: 0.024, y: -0.015, z: 0.026, len: [0.028, 0.022, 0.018], isThumb: true },
      { key: 'Index', x: 0.082, y: 0.002, z: 0.024, len: [0.032, 0.022, 0.018], isThumb: false },
      { key: 'Middle', x: 0.086, y: 0.003, z: 0.008, len: [0.036, 0.024, 0.019], isThumb: false },
      { key: 'Ring', x: 0.083, y: 0.002, z: -0.009, len: [0.032, 0.022, 0.018], isThumb: false },
      { key: 'Pinky', x: 0.076, y: 0.0, z: -0.024, len: [0.025, 0.018, 0.015], isThumb: false },
    ];
    for (const f of fingerSpecs) {
      const b1 = addBone(`${prefix}${f.key}1`, handBone, dir * f.x, f.y, f.z);
      const b2 = addBone(
        `${prefix}${f.key}2`,
        b1,
        dir * (f.isThumb ? f.len[0] * 0.7 : f.len[0]),
        0,
        f.isThumb ? f.len[0] * 0.55 : 0
      );
      addBone(
        `${prefix}${f.key}3`,
        b2,
        dir * (f.isThumb ? f.len[1] * 0.7 : f.len[1]),
        0,
        f.isThumb ? f.len[1] * 0.55 : 0
      );
    }
  };
  buildFingers(leftHand, 'LeftHand', 1);
  buildFingers(rightHand, 'RightHand', -1);

  // Legs
  const leftUpLeg = addBone('LeftUpLeg', hips, 0.095, -0.04, 0);
  const leftLeg = addBone('LeftLeg', leftUpLeg, 0, -0.42, 0);
  const leftFoot = addBone('LeftFoot', leftLeg, 0, -0.41, 0);
  const leftToeBase = addBone('LeftToeBase', leftFoot, 0, -0.065, 0.11);

  const rightUpLeg = addBone('RightUpLeg', hips, -0.095, -0.04, 0);
  const rightLeg = addBone('RightLeg', rightUpLeg, 0, -0.42, 0);
  const rightFoot = addBone('RightFoot', rightLeg, 0, -0.41, 0);
  const rightToeBase = addBone('RightToeBase', rightFoot, 0, -0.065, 0.11);

  root.updateMatrixWorld(true);

  const getWorldPos = (b: THREE.Bone) => {
    const v = new THREE.Vector3();
    b.getWorldPosition(v);
    return v;
  };

  const bodySegments: SegmentDef[] = [];
  const jointSegments: SegmentDef[] = [];

  const idx = (name: string) => boneMap.get(name)!;

  // Helper to orient a Y-axis geometry along bone-to-child direction
  const orientAlong = (from: THREE.Vector3, to: THREE.Vector3) => {
    const dir = new THREE.Vector3().subVectors(to, from).normalize();
    return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  };

  // --- PELVIS / HIPS ---
  const hipsPos = getWorldPos(hips);
  const pelvisGeo = new THREE.CylinderGeometry(0.115, 0.132, 0.15, 16);
  pelvisGeo.scale(1.18, 1, 0.78);
  bodySegments.push({
    geometry: prepareSkinnedSegment(pelvisGeo, idx('Hips'), hipsPos.clone().add(new THREE.Vector3(0, -0.01, 0))),
    boneIndex: idx('Hips'),
  });

  // --- TORSO (Spine, Spine1, Spine2) ---
  const spinePos = getWorldPos(spine);
  const abdomenGeo = new THREE.CylinderGeometry(0.112, 0.105, 0.15, 16);
  abdomenGeo.scale(1.15, 1, 0.80);
  bodySegments.push({
    geometry: prepareSkinnedSegment(abdomenGeo, idx('Spine'), spinePos.clone().add(new THREE.Vector3(0, 0.04, 0))),
    boneIndex: idx('Spine'),
  });

  const spine1Pos = getWorldPos(spine1);
  const midTorsoGeo = new THREE.CylinderGeometry(0.138, 0.115, 0.16, 18);
  midTorsoGeo.scale(1.18, 1, 0.78);
  bodySegments.push({
    geometry: prepareSkinnedSegment(midTorsoGeo, idx('Spine1'), spine1Pos.clone().add(new THREE.Vector3(0, 0.05, 0))),
    boneIndex: idx('Spine1'),
  });

  const spine2Pos = getWorldPos(spine2);
  const chestGeo = new THREE.CylinderGeometry(0.132, 0.132, 0.16, 18);
  chestGeo.scale(1.18, 1, 0.76);
  bodySegments.push({
    geometry: prepareSkinnedSegment(chestGeo, idx('Spine2'), spine2Pos.clone().add(new THREE.Vector3(0, 0.045, 0))),
    boneIndex: idx('Spine2'),
  });

  // Subtle sternum/pectoral plane on Spine2 for reading torso twist clearly
  const chestFrontGeo = new THREE.BoxGeometry(0.22, 0.11, 0.05);
  bodySegments.push({
    geometry: prepareSkinnedSegment(
      chestFrontGeo,
      idx('Spine2'),
      spine2Pos.clone().add(new THREE.Vector3(0, 0.055, 0.095))
    ),
    boneIndex: idx('Spine2'),
  });

  // --- NECK & HEAD ---
  const neckPos = getWorldPos(neck);
  const neckGeo = new THREE.CylinderGeometry(0.044, 0.054, 0.11, 14);
  bodySegments.push({
    geometry: prepareSkinnedSegment(neckGeo, idx('Neck'), neckPos.clone().add(new THREE.Vector3(0, 0.045, 0))),
    boneIndex: idx('Neck'),
  });

  const headPos = getWorldPos(head);
  // Cranium
  const craniumGeo = new THREE.SphereGeometry(0.095, 20, 16);
  craniumGeo.scale(0.86, 1.06, 0.98);
  bodySegments.push({
    geometry: prepareSkinnedSegment(craniumGeo, idx('Head'), headPos.clone().add(new THREE.Vector3(0, 0.10, -0.005))),
    boneIndex: idx('Head'),
  });
  // Jaw / Face wedge
  const jawGeo = new THREE.CylinderGeometry(0.068, 0.042, 0.09, 14);
  jawGeo.scale(0.9, 1, 0.95);
  bodySegments.push({
    geometry: prepareSkinnedSegment(jawGeo, idx('Head'), headPos.clone().add(new THREE.Vector3(0, 0.04, 0.025))),
    boneIndex: idx('Head'),
  });
  // Nose ridge + brow landmark (dark joint accent material) so orientation is unmistakable
  const noseGeo = new THREE.BoxGeometry(0.018, 0.036, 0.024);
  jointSegments.push({
    geometry: prepareSkinnedSegment(noseGeo, idx('Head'), headPos.clone().add(new THREE.Vector3(0, 0.075, 0.092))),
    boneIndex: idx('Head'),
  });
  const browGeo = new THREE.BoxGeometry(0.105, 0.012, 0.02);
  jointSegments.push({
    geometry: prepareSkinnedSegment(browGeo, idx('Head'), headPos.clone().add(new THREE.Vector3(0, 0.102, 0.082))),
    boneIndex: idx('Head'),
  });

  // --- ARMS & HANDS ---
  const addArmGeometry = (side: 'Left' | 'Right', dir: 1 | -1) => {
    const shBone = bones[idx(`${side}Shoulder`)];
    const armBone = bones[idx(`${side}Arm`)];
    const foreBone = bones[idx(`${side}ForeArm`)];
    const handBone = bones[idx(`${side}Hand`)];

    const shPos = getWorldPos(shBone);
    const armPos = getWorldPos(armBone);
    const forePos = getWorldPos(foreBone);
    const handPos = getWorldPos(handBone);

    // Clavicle / Shoulder (slightly proud of upper torso so trapezius/clavicle ridge is directly clickable)
    const clavLen = shPos.distanceTo(armPos);
    const clavGeo = new THREE.CylinderGeometry(0.046, 0.052, clavLen, 12);
    bodySegments.push({
      geometry: prepareSkinnedSegment(
        clavGeo,
        idx(`${side}Shoulder`),
        shPos.clone().lerp(armPos, 0.5).add(new THREE.Vector3(0, 0.012, 0)),
        orientAlong(shPos, armPos)
      ),
      boneIndex: idx(`${side}Shoulder`),
    });

    // Shoulder joint ball
    jointSegments.push({
      geometry: prepareSkinnedSegment(new THREE.SphereGeometry(0.052, 14, 12), idx(`${side}Arm`), armPos),
      boneIndex: idx(`${side}Arm`),
    });

    // Upper Arm
    const upperLen = armPos.distanceTo(forePos);
    const upperGeo = createTaperedLimbGeo(upperLen * 0.94, 0.052, 0.048, 0.038, 14);
    bodySegments.push({
      geometry: prepareSkinnedSegment(
        upperGeo,
        idx(`${side}Arm`),
        armPos.clone().lerp(forePos, 0.5),
        orientAlong(armPos, forePos)
      ),
      boneIndex: idx(`${side}Arm`),
    });

    // Elbow joint ball
    jointSegments.push({
      geometry: prepareSkinnedSegment(new THREE.SphereGeometry(0.038, 12, 10), idx(`${side}ForeArm`), forePos),
      boneIndex: idx(`${side}ForeArm`),
    });

    // Forearm
    const foreLen = forePos.distanceTo(handPos);
    const foreGeo = createTaperedLimbGeo(foreLen * 0.94, 0.039, 0.042, 0.027, 14);
    bodySegments.push({
      geometry: prepareSkinnedSegment(
        foreGeo,
        idx(`${side}ForeArm`),
        forePos.clone().lerp(handPos, 0.5),
        orientAlong(forePos, handPos)
      ),
      boneIndex: idx(`${side}ForeArm`),
    });

    // Wrist joint ball
    jointSegments.push({
      geometry: prepareSkinnedSegment(new THREE.SphereGeometry(0.027, 12, 10), idx(`${side}Hand`), handPos),
      boneIndex: idx(`${side}Hand`),
    });

    // Palm
    const palmGeo = new THREE.BoxGeometry(0.072, 0.023, 0.070);
    bodySegments.push({
      geometry: prepareSkinnedSegment(
        palmGeo,
        idx(`${side}Hand`),
        handPos.clone().add(new THREE.Vector3(dir * 0.040, 0, 0))
      ),
      boneIndex: idx(`${side}Hand`),
    });

    // Fingers (3 phalanges per finger)
    const fingerKeys = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'] as const;
    for (const fk of fingerKeys) {
      const b1 = bones[idx(`${side}Hand${fk}1`)];
      const b2 = bones[idx(`${side}Hand${fk}2`)];
      const b3 = bones[idx(`${side}Hand${fk}3`)];
      const p1 = getWorldPos(b1);
      const p2 = getWorldPos(b2);
      const p3 = getWorldPos(b3);
      const tipDir = new THREE.Vector3().subVectors(p3, p2).normalize();
      const p4 = p3.clone().addScaledVector(tipDir, fk === 'Thumb' ? 0.018 : 0.017);

      const pairs: [THREE.Vector3, THREE.Vector3, number, number][] = [
        [p1, p2, idx(`${side}Hand${fk}1`), fk === 'Thumb' ? 0.0095 : 0.008],
        [p2, p3, idx(`${side}Hand${fk}2`), fk === 'Thumb' ? 0.0085 : 0.0072],
        [p3, p4, idx(`${side}Hand${fk}3`), fk === 'Thumb' ? 0.0075 : 0.0064],
      ];
      for (const [a, b, bi, r] of pairs) {
        const len = a.distanceTo(b);
        const fGeo = new THREE.CapsuleGeometry(r, Math.max(0.004, len - r), 6, 8);
        bodySegments.push({
          geometry: prepareSkinnedSegment(fGeo, bi, a.clone().lerp(b, 0.5), orientAlong(a, b)),
          boneIndex: bi,
        });
      }
    }
  };

  addArmGeometry('Left', 1);
  addArmGeometry('Right', -1);

  // --- LEGS & FEET ---
  const addLegGeometry = (side: 'Left' | 'Right') => {
    const upBone = bones[idx(`${side}UpLeg`)];
    const legBone = bones[idx(`${side}Leg`)];
    const footBone = bones[idx(`${side}Foot`)];
    const toeBone = bones[idx(`${side}ToeBase`)];

    const upPos = getWorldPos(upBone);
    const kneePos = getWorldPos(legBone);
    const anklePos = getWorldPos(footBone);
    const toePos = getWorldPos(toeBone);

    // Hip ball joint
    jointSegments.push({
      geometry: prepareSkinnedSegment(new THREE.SphereGeometry(0.068, 14, 12), idx(`${side}UpLeg`), upPos),
      boneIndex: idx(`${side}UpLeg`),
    });

    // Thigh
    const thighLen = upPos.distanceTo(kneePos);
    const thighGeo = createTaperedLimbGeo(thighLen * 0.94, 0.082, 0.074, 0.054, 16);
    bodySegments.push({
      geometry: prepareSkinnedSegment(
        thighGeo,
        idx(`${side}UpLeg`),
        upPos.clone().lerp(kneePos, 0.5),
        orientAlong(upPos, kneePos)
      ),
      boneIndex: idx(`${side}UpLeg`),
    });

    // Knee joint ball
    jointSegments.push({
      geometry: prepareSkinnedSegment(new THREE.SphereGeometry(0.052, 14, 12), idx(`${side}Leg`), kneePos),
      boneIndex: idx(`${side}Leg`),
    });

    // Calf / Shin
    const shinLen = kneePos.distanceTo(anklePos);
    const shinGeo = createTaperedLimbGeo(shinLen * 0.94, 0.054, 0.058, 0.036, 16);
    bodySegments.push({
      geometry: prepareSkinnedSegment(
        shinGeo,
        idx(`${side}Leg`),
        kneePos.clone().lerp(anklePos, 0.5),
        orientAlong(kneePos, anklePos)
      ),
      boneIndex: idx(`${side}Leg`),
    });

    // Ankle joint ball
    jointSegments.push({
      geometry: prepareSkinnedSegment(new THREE.SphereGeometry(0.036, 12, 10), idx(`${side}Foot`), anklePos),
      boneIndex: idx(`${side}Foot`),
    });

    // Foot heel/arch wedge (sits flush at y=0)
    const footGeo = new THREE.BoxGeometry(0.082, 0.055, 0.145);
    bodySegments.push({
      geometry: prepareSkinnedSegment(
        footGeo,
        idx(`${side}Foot`),
        new THREE.Vector3(anklePos.x, 0.032, anklePos.z + 0.038)
      ),
      boneIndex: idx(`${side}Foot`),
    });

    // Toe box (flush at y=0)
    const toeGeo = new THREE.BoxGeometry(0.080, 0.036, 0.075);
    bodySegments.push({
      geometry: prepareSkinnedSegment(
        toeGeo,
        idx(`${side}ToeBase`),
        new THREE.Vector3(toePos.x, 0.019, toePos.z + 0.025)
      ),
      boneIndex: idx(`${side}ToeBase`),
    });
  };

  addLegGeometry('Left');
  addLegGeometry('Right');

  // --- MERGE INTO TWO SKINNED MESHES SHARING ONE SKELETON ---
  const mergedBodyGeo = mergeGeometries(
    bodySegments.map((s) => s.geometry),
    false
  );
  const mergedJointGeo = mergeGeometries(
    jointSegments.map((s) => s.geometry),
    false
  );
  bodySegments.forEach((s) => s.geometry.dispose());
  jointSegments.forEach((s) => s.geometry.dispose());

  const bodyMat = new THREE.MeshStandardMaterial({
    name: 'MannequinBodyMat',
    color: new THREE.Color('#D5D0C8'),
    roughness: 0.62,
    metalness: 0.04,
  });

  const jointMat = new THREE.MeshStandardMaterial({
    name: 'MannequinJointMat',
    color: new THREE.Color('#383E4A'),
    roughness: 0.34,
    metalness: 0.45,
  });

  const skeleton = new THREE.Skeleton(bones);

  const bodyMesh = new THREE.SkinnedMesh(mergedBodyGeo, bodyMat);
  bodyMesh.name = 'MannequinBody';
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  bodyMesh.bind(skeleton);

  const jointMesh = new THREE.SkinnedMesh(mergedJointGeo, jointMat);
  jointMesh.name = 'MannequinJoints';
  jointMesh.castShadow = true;
  jointMesh.receiveShadow = true;
  jointMesh.bind(skeleton);

  root.add(bodyMesh);
  root.add(jointMesh);

  return root;
}

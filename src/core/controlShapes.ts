import * as THREE from 'three';

/**
 * Generates clean 3D studio controller geometries (wireframe outlines, contoured saddles,
 * beveled plates, and translucent fills) with normalized proportions for each rig widget.
 */

export function buildCirclePoints(
  radius: number,
  segs = 32,
  plane: 'xy' | 'xz' | 'yz' = 'xz'
): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const c = Math.cos(a) * radius;
    const s = Math.sin(a) * radius;
    if (plane === 'xz') pts.push(new THREE.Vector3(c, 0, s));
    else if (plane === 'xy') pts.push(new THREE.Vector3(c, s, 0));
    else pts.push(new THREE.Vector3(0, c, s));
  }
  return pts;
}

function pointsToClosedSegments(pts: THREE.Vector3[]): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < pts.length; i++) {
    out.push(pts[i].clone(), pts[(i + 1) % pts.length].clone());
  }
  return out;
}

/**
 * 1. Sleek Studio Root Ground Compass:
 * - Segmented outer ring with 45° chamfer accents
 * - Subtle inner alignment circle
 * - Crisp cardinal ticks
 * - Aerodynamic hollow forward pointer chevron (+Z)
 */
export function createRootCompassGeometries() {
  const outerR = 0.39;
  const innerR = 0.335;

  const outerRingGeo = new THREE.BufferGeometry().setFromPoints(buildCirclePoints(outerR, 72, 'xz'));
  const innerRingGeo = new THREE.BufferGeometry().setFromPoints(buildCirclePoints(innerR, 64, 'xz'));

  // Cardinal ticks + subtle 45° corner brackets
  const tickPts: THREE.Vector3[] = [
    // N / S / E / W ticks
    new THREE.Vector3(innerR, 0, 0),
    new THREE.Vector3(outerR + 0.025, 0, 0),
    new THREE.Vector3(-innerR, 0, 0),
    new THREE.Vector3(-(outerR + 0.025), 0, 0),
    new THREE.Vector3(0, 0, -innerR),
    new THREE.Vector3(0, 0, -(outerR + 0.025)),
    new THREE.Vector3(0, 0, innerR),
    new THREE.Vector3(0, 0, outerR),
  ];
  // 4 subtle outer arc ticks at diagonals
  for (const deg of [45, 135, 225, 315]) {
    const a = THREE.MathUtils.degToRad(deg);
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    tickPts.push(
      new THREE.Vector3(ca * (outerR - 0.015), 0, sa * (outerR - 0.015)),
      new THREE.Vector3(ca * (outerR + 0.015), 0, sa * (outerR + 0.015))
    );
  }
  const ticksGeo = new THREE.BufferGeometry().setFromPoints(tickPts);

  // Forward arrow chevron (positioned at z = +0.40)
  const chevShape = new THREE.Shape();
  chevShape.moveTo(0, 0.11);
  chevShape.lineTo(-0.068, -0.025);
  chevShape.lineTo(0, 0.01);
  chevShape.lineTo(0.068, -0.025);
  chevShape.closePath();
  const chevronFillGeo = new THREE.ShapeGeometry(chevShape);
  chevronFillGeo.rotateX(Math.PI / 2);

  const chevronOutlineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0.11),
    new THREE.Vector3(-0.068, 0, -0.025),
    new THREE.Vector3(0, 0, 0.01),
    new THREE.Vector3(0.068, 0, -0.025),
  ]);

  return { outerRingGeo, innerRingGeo, ticksGeo, chevronFillGeo, chevronOutlineGeo };
}

/**
 * 2. Anatomical Contoured Pelvic Saddle (IK Hips):
 * - Smooth 3D closed belt curve dipping at iliac sides & rising cleanly over sacrum/pubis
 * - Translucent contoured saddle fill
 * - Crisp lateral grip ticks + anterior directional diamond notch
 */
export function createHipsSaddleGeometries() {
  const segs = 40;
  const loopPts: THREE.Vector3[] = [];
  const shape = new THREE.Shape();

  for (let i = 0; i < segs; i++) {
    const t = (i / segs) * Math.PI * 2;
    const ct = Math.cos(t);
    const st = Math.sin(t);
    // Super-ellipse / sculpted pelvic belt profile
    const rx = 0.082;
    const rz = 0.062;
    const x = Math.sign(ct) * Math.pow(Math.abs(ct), 0.85) * rx;
    const z = Math.sign(st) * Math.pow(Math.abs(st), 0.88) * rz;
    // Slight anatomical saddle dip on sides, crest at front/back
    const y = (Math.cos(2 * t) * -1) * 0.009;
    loopPts.push(new THREE.Vector3(x, y, z));
    if (i === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  }
  shape.closePath();

  const beltLoopGeo = new THREE.BufferGeometry().setFromPoints(loopPts);
  const coreFillGeo = new THREE.ShapeGeometry(shape);
  coreFillGeo.rotateX(-Math.PI / 2);

  // Lateral iliac wing brackets & anterior (+Z) direction tick
  const accentPts: THREE.Vector3[] = [
    // Left wing bracket
    new THREE.Vector3(-0.086, 0.012, -0.018),
    new THREE.Vector3(-0.095, 0.006, 0),
    new THREE.Vector3(-0.095, 0.006, 0),
    new THREE.Vector3(-0.086, 0.012, 0.018),
    // Right wing bracket
    new THREE.Vector3(0.086, 0.012, -0.018),
    new THREE.Vector3(0.095, 0.006, 0),
    new THREE.Vector3(0.095, 0.006, 0),
    new THREE.Vector3(0.086, 0.012, 0.018),
    // Front (+Z) chevron notch showing forward orientation
    new THREE.Vector3(-0.016, -0.006, 0.064),
    new THREE.Vector3(0, -0.008, 0.082),
    new THREE.Vector3(0, -0.008, 0.082),
    new THREE.Vector3(0.016, -0.006, 0.064),
    // Subtle cross hair
    new THREE.Vector3(-0.032, 0, 0),
    new THREE.Vector3(0.032, 0, 0),
    new THREE.Vector3(0, 0, -0.028),
    new THREE.Vector3(0, 0, 0.028),
  ];
  const accentsGeo = new THREE.BufferGeometry().setFromPoints(accentPts);

  return { beltLoopGeo, coreFillGeo, accentsGeo };
}

/**
 * 3. Anatomical Ribcage / Torso Yoke Collar (IK Chest):
 * - Sculpted thoracic harness loop wrapping shoulders & ribcage
 * - Anterior (+Z) sternum V-crest for instant front/back read
 * - Sleek octa-diamond core gem
 */
export function createChestCollarGeometries() {
  const segs = 40;
  const ringPts: THREE.Vector3[] = [];
  const shape = new THREE.Shape();

  for (let i = 0; i < segs; i++) {
    const t = (i / segs) * Math.PI * 2;
    const ct = Math.cos(t);
    const st = Math.sin(t);
    // Wider at shoulders, softly tapered back-to-front
    const x = Math.sign(ct) * Math.pow(Math.abs(ct), 0.82) * 0.088;
    const z = Math.sign(st) * Math.pow(Math.abs(st), 0.86) * 0.056;
    // Slight clavicle lift at sides, sternum dip at +Z front
    const y = Math.cos(2 * t) * -0.012 + (st > 0 ? -0.008 * st : 0.006 * -st);
    ringPts.push(new THREE.Vector3(x, y, z));
    if (i === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  }
  shape.closePath();

  const collarLoopGeo = new THREE.BufferGeometry().setFromPoints(ringPts);
  const collarFillGeo = new THREE.ShapeGeometry(shape);
  collarFillGeo.rotateX(-Math.PI / 2);

  // Anterior sternum crest + shoulder yoke wings
  const crestPts: THREE.Vector3[] = [
    // Left & right clavicle shoulder wings
    new THREE.Vector3(-0.095, 0.024, 0.012),
    new THREE.Vector3(-0.056, 0.032, 0.036),
    new THREE.Vector3(-0.056, 0.032, 0.036),
    new THREE.Vector3(0, 0.022, 0.054),
    new THREE.Vector3(0, 0.022, 0.054),
    new THREE.Vector3(0.056, 0.032, 0.036),
    new THREE.Vector3(0.056, 0.032, 0.036),
    new THREE.Vector3(0.095, 0.024, 0.012),
    // Sternum V-shield lines on front (+Z)
    new THREE.Vector3(-0.032, 0.022, 0.054),
    new THREE.Vector3(0, -0.052, 0.058),
    new THREE.Vector3(0.032, 0.022, 0.054),
    new THREE.Vector3(0, -0.052, 0.058),
    // Dorsal scapular spine tick (-Z)
    new THREE.Vector3(-0.022, 0.018, -0.056),
    new THREE.Vector3(0, -0.025, -0.058),
    new THREE.Vector3(0.022, 0.018, -0.056),
    new THREE.Vector3(0, -0.025, -0.058),
  ];
  const sternumCrestGeo = new THREE.BufferGeometry().setFromPoints(crestPts);

  const coreGemGeo = new THREE.OctahedronGeometry(0.018, 0);

  return { collarLoopGeo, collarFillGeo, sternumCrestGeo, coreGemGeo };
}

/**
 * 4. Precision Gaze Reticle (IK Head Look-At, billboarded XY):
 * - 4 clean segmented viewfinder arcs
 * - Crisp rotated inner focus diamond
 * - Center pip dot
 */
export function createHeadReticleGeometries() {
  const outerR = 0.028;
  const arcSegs = 7;
  const arcPts: THREE.Vector3[] = [];
  // 4 corner bracket arcs leaving clean cardinal sightlines
  for (let q = 0; q < 4; q++) {
    const startA = q * (Math.PI / 2) + 0.24;
    const endA = (q + 1) * (Math.PI / 2) - 0.24;
    for (let i = 0; i < arcSegs; i++) {
      const a0 = THREE.MathUtils.lerp(startA, endA, i / arcSegs);
      const a1 = THREE.MathUtils.lerp(startA, endA, (i + 1) / arcSegs);
      arcPts.push(
        new THREE.Vector3(Math.cos(a0) * outerR, Math.sin(a0) * outerR, 0),
        new THREE.Vector3(Math.cos(a1) * outerR, Math.sin(a1) * outerR, 0)
      );
    }
  }
  // Cardinal crosshair ticks
  arcPts.push(
    new THREE.Vector3(-0.036, 0, 0),
    new THREE.Vector3(-0.017, 0, 0),
    new THREE.Vector3(0.017, 0, 0),
    new THREE.Vector3(0.036, 0, 0),
    new THREE.Vector3(0, -0.036, 0),
    new THREE.Vector3(0, -0.017, 0),
    new THREE.Vector3(0, 0.017, 0),
    new THREE.Vector3(0, 0.036, 0)
  );
  const reticleArcsGeo = new THREE.BufferGeometry().setFromPoints(arcPts);

  const innerR = 0.012;
  const innerDiamondGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, innerR, 0),
    new THREE.Vector3(innerR, 0, 0),
    new THREE.Vector3(0, -innerR, 0),
    new THREE.Vector3(-innerR, 0, 0),
  ]);

  const centerPipGeo = new THREE.CircleGeometry(0.0042, 16);

  return { reticleArcsGeo, innerDiamondGeo, centerPipGeo };
}

/**
 * 5. Sleek Beveled Wrist Cuff (IK Hand Controller - replaces chunky cube!):
 * - Compact tri-axis chamfered octagonal collar / orbital bracelet
 * - Symmetric across bone local orientations so it wraps cleanly on any rig convention
 * - Translucent octagonal sleeve core + dual-arc pin lock halo
 */
export function createWristCuffGeometries() {
  const rx = 0.025;
  const ry = 0.025;
  const w = 0.014;
  // Twin chamfered octagonal rings offset symmetrically along local X and Y/Z
  const buildOctRing = (radius: number, offset: number, axis: 'x' | 'y' | 'z') => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const c = Math.cos(a) * radius;
      const s = Math.sin(a) * radius;
      if (axis === 'x') pts.push(new THREE.Vector3(offset, c, s));
      else if (axis === 'y') pts.push(new THREE.Vector3(c, offset, s));
      else pts.push(new THREE.Vector3(c, s, offset));
    }
    return pts;
  };

  // Chamfered 3D cuff wireframe: outer octagonal equatorial loop + twin beveled collar rings + 4 axial struts
  const linePts: THREE.Vector3[] = [];
  const ringA = buildOctRing(rx, -w, 'y');
  const ringB = buildOctRing(rx, w, 'y');
  const eqRing = buildOctRing(rx * 1.12, 0, 'y');
  linePts.push(...pointsToClosedSegments(ringA));
  linePts.push(...pointsToClosedSegments(ringB));
  linePts.push(...pointsToClosedSegments(eqRing));

  // Cross-brace struts connecting the beveled cuff rings (every 2nd oct vertex for crisp open look)
  for (let i = 0; i < 8; i += 2) {
    linePts.push(ringA[i].clone(), eqRing[i].clone(), eqRing[i].clone(), ringB[i].clone());
  }

  // Orthogonal subtle gyro ring in XZ/XY to read 3-axis wrist twist at any angle
  const orthoRing = buildOctRing(ry * 0.92, 0, 'x');
  for (let i = 0; i < 8; i += 2) {
    linePts.push(orthoRing[i].clone(), orthoRing[(i + 1) % 8].clone());
  }

  const cuffEdgesGeo = new THREE.BufferGeometry().setFromPoints(linePts);

  // Sleek chamfered octa-cylinder core (much cleaner than a sharp cube!)
  const cuffCoreGeo = new THREE.CylinderGeometry(rx * 0.84, rx * 0.84, w * 1.9, 8, 1);

  // Pin lock halo: sleek inner ring + 4 locking corner arcs
  const pinInnerGeo = new THREE.TorusGeometry(0.041, 0.0022, 8, 36);
  const pinArcPts: THREE.Vector3[] = [];
  for (let q = 0; q < 4; q++) {
    const a0 = q * (Math.PI / 2) + 0.2;
    const a1 = (q + 1) * (Math.PI / 2) - 0.2;
    for (let i = 0; i < 6; i++) {
      const t0 = THREE.MathUtils.lerp(a0, a1, i / 6);
      const t1 = THREE.MathUtils.lerp(a0, a1, (i + 1) / 6);
      pinArcPts.push(
        new THREE.Vector3(Math.cos(t0) * 0.05, 0, Math.sin(t0) * 0.05),
        new THREE.Vector3(Math.cos(t1) * 0.05, 0, Math.sin(t1) * 0.05)
      );
    }
  }
  const pinOuterGeo = new THREE.BufferGeometry().setFromPoints(pinArcPts);

  return { cuffEdgesGeo, cuffCoreGeo, pinInnerGeo, pinOuterGeo };
}

/**
 * 6. Anatomical Foot Stirrup & Sole Plate (IK Foot Controller - replaces boxy wireframe!):
 * Built in normalized toeBox frame where `scale.z = ankleToToeLen` (~0.11m),
 * so Z spans [-0.66 heel .. +0.82 toe tip] in local Z.
 */
export function createFootControllerGeometries() {
  // Contoured anatomical sole silhouette in XZ (y = -0.032)
  const soleY = -0.032;
  const soleProfile: Array<[number, number]> = [
    [0.0, -0.66],
    [0.028, -0.62],
    [0.036, -0.45],
    [0.032, -0.15], // narrowed midfoot arch
    [0.042, 0.16],
    [0.048, 0.44], // widest at ball of foot
    [0.041, 0.66],
    [0.022, 0.79],
    [0.0, 0.83],
    [-0.022, 0.79],
    [-0.041, 0.66],
    [-0.048, 0.44],
    [-0.042, 0.16],
    [-0.032, -0.15],
    [-0.036, -0.45],
    [-0.028, -0.62],
  ];

  const solePts = soleProfile.map(([x, z]) => new THREE.Vector3(x, soleY, z));
  const soleShape = new THREE.Shape();
  soleProfile.forEach(([x, z], idx) => {
    if (idx === 0) soleShape.moveTo(x, -z);
    else soleShape.lineTo(x, -z);
  });
  soleShape.closePath();

  const soleFillGeo = new THREE.ShapeGeometry(soleShape);
  soleFillGeo.rotateX(-Math.PI / 2);
  soleFillGeo.translate(0, soleY, 0);

  // Upper cage contour + sleek midfoot stirrup arch + ball-pivot bar
  const wirePts: THREE.Vector3[] = [...pointsToClosedSegments(solePts)];

  // Sleek raised forefoot/toe bevel loop (much lower & sleeker than old brick)
  const upperY = 0.012;
  const upperSolePts: Array<[number, number]> = [
    [0.0, -0.58],
    [0.026, -0.52],
    [0.030, -0.1],
    [0.042, 0.42],
    [0.022, 0.74],
    [0.0, 0.78],
    [-0.022, 0.74],
    [-0.042, 0.42],
    [-0.030, -0.1],
    [-0.026, -0.52],
  ];
  // Top stirrup rim over midfoot/forefoot only (z >= -0.1) so heel stays open & sculptural
  for (let i = 2; i < 8; i++) {
    const [x0, z0] = upperSolePts[i];
    const [x1, z1] = upperSolePts[i + 1];
    wirePts.push(new THREE.Vector3(x0, upperY, z0), new THREE.Vector3(x1, upperY, z1));
  }
  // Vertical struts at ball & arch connecting sole to upper bevel
  for (const [x, z] of [
    [-0.042, 0.42],
    [0.042, 0.42],
    [-0.03, -0.1],
    [0.03, -0.1],
  ]) {
    wirePts.push(new THREE.Vector3(x, soleY, z), new THREE.Vector3(x, upperY, z));
  }
  // Toe-roll hinge axis across ball of foot (z = 0.44)
  wirePts.push(
    new THREE.Vector3(-0.056, soleY, 0.44),
    new THREE.Vector3(0.056, soleY, 0.44)
  );

  const footCageGeo = new THREE.BufferGeometry().setFromPoints(wirePts);

  // Sleek low-profile instep arch over midfoot (gentle parabolic bridge)
  const archPts: THREE.Vector3[] = [];
  const segs = 18;
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const z = THREE.MathUtils.lerp(-0.42, 0.56, u);
    const y = -0.008 + Math.sin(u * Math.PI) * 0.052;
    archPts.push(new THREE.Vector3(0, y, z));
  }
  const pitchArcGeo = new THREE.BufferGeometry().setFromPoints(archPts);

  // Heel pivot crescent + rear chevron
  const heelPts: THREE.Vector3[] = [];
  for (let i = 0; i < 8; i++) {
    const a0 = THREE.MathUtils.lerp(Math.PI * 0.15, Math.PI * 0.85, i / 8);
    const a1 = THREE.MathUtils.lerp(Math.PI * 0.15, Math.PI * 0.85, (i + 1) / 8);
    heelPts.push(
      new THREE.Vector3(Math.cos(a0) * 0.034, -0.018, -0.58 - Math.sin(a0) * 0.1),
      new THREE.Vector3(Math.cos(a1) * 0.034, -0.018, -0.58 - Math.sin(a1) * 0.1)
    );
  }
  const heelPivotGeo = new THREE.BufferGeometry().setFromPoints(heelPts);

  // Minimalist curved ankle stirrup collar around ankle joint (in ikHandleMesh)
  const anklePts: THREE.Vector3[] = [];
  const collarSegs = 14;
  for (let i = 0; i < collarSegs; i++) {
    const a0 = THREE.MathUtils.lerp(-Math.PI * 0.72, Math.PI * 0.72, i / collarSegs);
    const a1 = THREE.MathUtils.lerp(-Math.PI * 0.72, Math.PI * 0.72, (i + 1) / collarSegs);
    // Open horseshoe loop hugging the ankle rear/sides
    anklePts.push(
      new THREE.Vector3(Math.sin(a0) * 0.038, 0.012, -Math.cos(a0) * 0.042),
      new THREE.Vector3(Math.sin(a1) * 0.038, 0.012, -Math.cos(a1) * 0.042)
    );
  }
  // Vertical stirrup side arms
  anklePts.push(
    new THREE.Vector3(-0.038, 0.012, 0),
    new THREE.Vector3(-0.038, -0.022, 0),
    new THREE.Vector3(0.038, 0.012, 0),
    new THREE.Vector3(0.038, -0.022, 0)
  );
  const ankleBracketGeo = new THREE.BufferGeometry().setFromPoints(anklePts);

  return { soleFillGeo, footCageGeo, pitchArcGeo, heelPivotGeo, ankleBracketGeo };
}

/**
 * 7. Sleek Pole Beacon (Elbow / Knee pole target):
 * - Hollow beveled star-diamond + equatorial aim ring + glowing center pip
 */
export function createPoleBeaconGeometries() {
  const r = 0.022;
  const h = 0.028;
  const pts: THREE.Vector3[] = [];
  const eq = [
    new THREE.Vector3(r, 0, 0),
    new THREE.Vector3(0, 0, r),
    new THREE.Vector3(-r, 0, 0),
    new THREE.Vector3(0, 0, -r),
  ];
  const top = new THREE.Vector3(0, h, 0);
  const bot = new THREE.Vector3(0, -h, 0);
  pts.push(...pointsToClosedSegments(eq));
  for (const p of eq) {
    pts.push(top.clone(), p.clone(), bot.clone(), p.clone());
  }
  // Crisp outer equatorial ticks
  pts.push(
    new THREE.Vector3(-r * 1.35, 0, 0),
    new THREE.Vector3(-r, 0, 0),
    new THREE.Vector3(r, 0, 0),
    new THREE.Vector3(r * 1.35, 0, 0)
  );
  const poleEdgesGeo = new THREE.BufferGeometry().setFromPoints(pts);
  const poleCoreGeo = new THREE.OctahedronGeometry(0.0085, 0);
  return { poleEdgesGeo, poleCoreGeo };
}

/**
 * 8. Precision Fingertip IK Reticle (billboarded XY):
 * - Clean circle ring + 4 micro cardinal ticks + translucent lens disc + crisp pip
 */
export function createFingerTipReticleGeometries() {
  const r = 0.0084;
  const ringPts = buildCirclePoints(r, 28, 'xy');
  const ringSegs = pointsToClosedSegments(ringPts);
  // 4 subtle cardinal precision ticks
  ringSegs.push(
    new THREE.Vector3(r * 0.85, 0, 0),
    new THREE.Vector3(r * 1.28, 0, 0),
    new THREE.Vector3(-r * 0.85, 0, 0),
    new THREE.Vector3(-r * 1.28, 0, 0),
    new THREE.Vector3(0, r * 0.85, 0),
    new THREE.Vector3(0, r * 1.28, 0),
    new THREE.Vector3(0, -r * 0.85, 0),
    new THREE.Vector3(0, -r * 1.28, 0)
  );
  const ringGeo = new THREE.BufferGeometry().setFromPoints(ringSegs);
  const fillGeo = new THREE.CircleGeometry(r * 0.9, 24);
  const pipGeo = new THREE.CircleGeometry(0.0024, 14);
  return { ringGeo, fillGeo, pipGeo };
}

/**
 * 9. Dual-Wing Finger Spread / Cup Slider Handle:
 * - Bipartite fan-wing chevron pointing along ±Y (the outward/inward drag axis!)
 * - Translucent sleek fan fill
 */
export function createHandSpreadWingGeometries() {
  const tipY = 0.017;
  const wingX = 0.011;
  const waistY = 0.004;

  const shape = new THREE.Shape();
  shape.moveTo(0, tipY);
  shape.quadraticCurveTo(wingX * 0.95, waistY, wingX * 0.45, 0);
  shape.quadraticCurveTo(wingX * 0.95, -waistY, 0, -tipY * 0.82);
  shape.quadraticCurveTo(-wingX * 0.95, -waistY, -wingX * 0.45, 0);
  shape.quadraticCurveTo(-wingX * 0.95, waistY, 0, tipY);
  shape.closePath();

  const fillGeo = new THREE.ShapeGeometry(shape);

  // Clean outer perimeter + inward waist bar for tactile slider read
  const outlinePts = [
    new THREE.Vector3(0, tipY, 0),
    new THREE.Vector3(wingX * 0.72, waistY, 0),
    new THREE.Vector3(wingX * 0.45, 0, 0),
    new THREE.Vector3(wingX * 0.72, -waistY, 0),
    new THREE.Vector3(0, -tipY * 0.82, 0),
    new THREE.Vector3(-wingX * 0.72, -waistY, 0),
    new THREE.Vector3(-wingX * 0.45, 0, 0),
    new THREE.Vector3(-wingX * 0.72, waistY, 0),
  ];
  const outlineGeo = new THREE.BufferGeometry().setFromPoints(outlinePts);

  return { fillGeo, outlineGeo };
}

/**
 * 10. Sleek Chamfered Rounded Plate (replaces sharp BoxGeometry(1,1,1) on Palm & Metacarpal Rays!):
 * Normalized inside [-0.5 .. +0.5] along X, Y, Z so existing `.scale.set(w, h, len)` aligns 1:1.
 */
export function createChamferedSlabGeometries() {
  const hx = 0.5;
  const hy = 0.5;
  const hz = 0.5;
  const cx = 0.36; // chamfer corner inset in X
  const cz = 0.34; // chamfer corner inset in Z

  // 2D rounded/chamfered octagon silhouette in XZ
  const ringXZ: Array<[number, number]> = [
    [-cx, hz],
    [cx, hz],
    [hx, cz],
    [hx, -cz],
    [cx, -hz],
    [-cx, -hz],
    [-hx, -cz],
    [-hx, cz],
  ];

  const wirePts: THREE.Vector3[] = [];
  const topPts = ringXZ.map(([x, z]) => new THREE.Vector3(x, hy, z));
  const botPts = ringXZ.map(([x, z]) => new THREE.Vector3(x, -hy, z));
  wirePts.push(...pointsToClosedSegments(topPts));
  wirePts.push(...pointsToClosedSegments(botPts));
  // Subtle chamfered corner pillars (only 4 cardinal-pair corners for clean uncluttered wireframe)
  for (const idx of [0, 2, 4, 6]) {
    wirePts.push(topPts[idx].clone(), botPts[idx].clone());
  }
  const slabEdgesGeo = new THREE.BufferGeometry().setFromPoints(wirePts);

  // Extruded chamfered slab fill fitting [-0.5..0.5]^3
  const shape = new THREE.Shape();
  ringXZ.forEach(([x, z], idx) => {
    if (idx === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });
  shape.closePath();
  const slabFillGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.0,
    bevelEnabled: false,
    steps: 1,
  });
  slabFillGeo.rotateX(-Math.PI / 2);
  slabFillGeo.translate(0, -0.5, 0);

  return { slabEdgesGeo, slabFillGeo };
}

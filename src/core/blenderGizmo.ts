import * as THREE from 'three';

export type BlenderGizmoMode = 'none' | 'move' | 'rotate' | 'both';
export type BlenderGizmoSpace = 'world' | 'local';
export type BlenderGizmoHandle =
  | 'TX'
  | 'TY'
  | 'TZ'
  | 'TXY'
  | 'TYZ'
  | 'TXZ'
  | 'TXYZ'
  | 'RX'
  | 'RY'
  | 'RZ'
  | 'RE'
  | 'RTRACK';

export interface BlenderGizmoDragPayload {
  handle: BlenderGizmoHandle;
  /** World-space translation delta from drag start */
  deltaPos: THREE.Vector3;
  /** World-space rotation delta from drag start (pre-multiply onto startWorldQuat) */
  deltaQuat: THREE.Quaternion;
}

export interface BlenderGizmoCallbacks {
  onDragStart?: (handle: BlenderGizmoHandle) => void;
  onDrag?: (payload: BlenderGizmoDragPayload) => void;
  onDragEnd?: (handle: BlenderGizmoHandle) => void;
  onHoverChange?: (handle: BlenderGizmoHandle | null) => void;
}

// Soft Blender-inspired RGB palette (toneMapped: false for invariant color)
const COLOR_X = 0xe0706b;
const COLOR_Y = 0x7eb87a;
const COLOR_Z = 0x6da0dc;
const COLOR_WHITE = 0xd8dce3;

const COLOR_X_HI = 0xff9f9a;
const COLOR_Y_HI = 0xadf0a8;
const COLOR_Z_HI = 0xa6d2ff;
const COLOR_WHITE_HI = 0xffffff;

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _camDir = new THREE.Vector3();
const _axisWorld = new THREE.Vector3();
const _planeNormal = new THREE.Vector3();
const _tangent = new THREE.Vector3();
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _plane = new THREE.Plane();
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _hitPt = new THREE.Vector3();
const _hitPt2 = new THREE.Vector3();
const _projA = new THREE.Vector3();
const _projB = new THREE.Vector3();

function makeGizmoMat(color: number, opacity = 0.92): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  });
}

function makeLineMat(color: number, opacity = 0.35): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
}

function makeArcGeo(radius: number, tube: number, arcRad: number, radialSegs = 8, tubularSegs = 48): THREE.TorusGeometry {
  return new THREE.TorusGeometry(radius, tube, radialSegs, tubularSegs, arcRad);
}

/**
 * Clean, constant-screen-size Blender-style 3D transform gizmo rendered in an overlay scene.
 * Supports: Move, Rotate, and combined Move+Rotate modes, plus Global / Local orientations.
 */
export class BlenderGizmo {
  public readonly root = new THREE.Group();

  private mode: BlenderGizmoMode = 'none';
  private space: BlenderGizmoSpace = 'world';
  private rotationSnapRad = 0;
  private canTranslate = true;
  private canRotate = true;
  private translateAxes: [boolean, boolean, boolean] = [true, true, true];
  private rotateAxes: [boolean, boolean, boolean] = [true, true, true];
  private visibleTarget = false;

  private targetWorldPos = new THREE.Vector3();
  private targetWorldQuat = new THREE.Quaternion();

  private hoveredHandle: BlenderGizmoHandle | null = null;
  private activeHandle: BlenderGizmoHandle | null = null;
  private isDragging = false;

  // Drag state
  private dragStartWorldPos = new THREE.Vector3();
  private dragStartWorldQuat = new THREE.Quaternion();
  private dragStartGizmoQuat = new THREE.Quaternion();
  private dragStartAxisWorld = new THREE.Vector3();
  private dragStartPlane = new THREE.Plane();
  private dragStartHit = new THREE.Vector3();
  private dragStartAngle = 0;
  private dragStartScreenVec = new THREE.Vector2();
  private dragStartScreenCenter = new THREE.Vector2();
  private sizeMultiplier = 1.0;
  private builtSize = 1.0;
  private isCombinedMode = false;
  private pendingTrackball = false;
  private lastUpWasTrackballClick = false;
  private dragStartScale = 1;
  private dragStartPointerX = 0;
  private dragStartPointerY = 0;
  private dragPrevPointerX = 0;
  private dragPrevPointerY = 0;
  private dragTangentDir = new THREE.Vector2();
  private useScreenTangentRotate = false;
  private lastPlaneDir = new THREE.Vector3();
  private hasLastPlaneDir = false;
  private accumRotAngle = 0;
  private accumTrackQuat = new THREE.Quaternion();
  private lastValidDeltaPos = new THREE.Vector3();
  private lastValidDeltaQuat = new THREE.Quaternion();

  private readonly callbacks: BlenderGizmoCallbacks;

  // Groups
  private readonly orientGroup = new THREE.Group();
  private readonly moveGroup = new THREE.Group();
  private readonly moveShaftsGroup = new THREE.Group();
  private readonly movePlanesGroup = new THREE.Group();
  private readonly moveConesGroup = new THREE.Group();
  private readonly moveCenterGroup = new THREE.Group();
  private readonly rotateGroup = new THREE.Group();
  private readonly rotateArcX = new THREE.Group();
  private readonly rotateArcY = new THREE.Group();
  private readonly rotateArcZ = new THREE.Group();
  private readonly rotateViewRingGroup = new THREE.Group();
  private readonly guideLinesGroup = new THREE.Group();
  private trackBallMat: THREE.MeshBasicMaterial | null = null;

  // Scalable geometry references (rebuilt on size change with constant thickness)
  private shaftVisualMeshes: THREE.Mesh[] = [];
  private shaftPickerMeshes: THREE.Mesh[] = [];
  private coneHolders: THREE.Group[] = [];
  private conePickerMeshes: THREE.Mesh[] = [];
  private planeItems: Array<{ handle: 'TXY' | 'TYZ' | 'TXZ'; mesh: THREE.Mesh; border: THREE.LineSegments; pick: THREE.Mesh; basePos: [number, number, number] }> = [];
  private arcVisualMeshes: THREE.Mesh[] = [];
  private arcPickerMeshes: THREE.Mesh[] = [];
  private outerRingMesh: THREE.Mesh | null = null;
  private outerPickerMesh: THREE.Mesh | null = null;
  private tbVisualMesh: THREE.Mesh | null = null;
  private tbPickerMesh: THREE.Mesh | null = null;

  // Hit picker meshes (invisible thicker shapes for comfortable grabbing)
  private readonly pickers: THREE.Mesh[] = [];

  // Visual handles mapped to base/highlight materials & colors
  private readonly visualByHandle = new Map<
    BlenderGizmoHandle,
    Array<{
      mat: THREE.MeshBasicMaterial;
      baseColor: number;
      hiColor: number;
      baseOpacity: number;
      hiOpacity: number;
    }>
  >();

  // Guide lines shown during active drag
  private readonly guideX: THREE.Line;
  private readonly guideY: THREE.Line;
  private readonly guideZ: THREE.Line;

  private readonly deltaPos = new THREE.Vector3();
  private readonly deltaQuat = new THREE.Quaternion();

  constructor(callbacks: BlenderGizmoCallbacks = {}) {
    this.callbacks = callbacks;
    this.root.name = 'BlenderGizmoRoot';
    this.root.renderOrder = 2000;
    this.root.visible = false;

    this.root.add(this.orientGroup);
    this.orientGroup.add(this.moveGroup);
    this.moveGroup.add(this.moveShaftsGroup);
    this.moveGroup.add(this.movePlanesGroup);
    this.moveGroup.add(this.moveConesGroup);
    this.root.add(this.moveCenterGroup);
    this.orientGroup.add(this.rotateGroup);
    this.rotateGroup.add(this.rotateArcX, this.rotateArcY, this.rotateArcZ);
    this.root.add(this.rotateViewRingGroup);
    this.orientGroup.add(this.guideLinesGroup);

    // Subtle drag guide lines
    const gLen = 6;
    const mkGuide = (a: [number, number, number], b: [number, number, number], color: number) => {
      const g = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(...a),
        new THREE.Vector3(...b),
      ]);
      const line = new THREE.Line(g, makeLineMat(color, 0.42));
      line.renderOrder = 1990;
      line.visible = false;
      this.guideLinesGroup.add(line);
      return line;
    };
    this.guideX = mkGuide([-gLen, 0, 0], [gLen, 0, 0], COLOR_X);
    this.guideY = mkGuide([0, -gLen, 0], [0, gLen, 0], COLOR_Y);
    this.guideZ = mkGuide([0, 0, -gLen], [0, 0, gLen], COLOR_Z);

    this.buildTranslateVisuals();
    this.buildRotateVisuals();
  }

  private registerVisual(
    handle: BlenderGizmoHandle,
    mat: THREE.MeshBasicMaterial,
    baseColor: number,
    hiColor: number,
    baseOpacity: number,
    hiOpacity = 1.0
  ): void {
    let list = this.visualByHandle.get(handle);
    if (!list) {
      list = [];
      this.visualByHandle.set(handle, list);
    }
    list.push({ mat, baseColor, hiColor, baseOpacity, hiOpacity });
  }

  private registerPicker(mesh: THREE.Mesh, handle: BlenderGizmoHandle, group: THREE.Object3D): void {
    mesh.userData.gizmoHandle = handle;
    mesh.renderOrder = 2005;
    group.add(mesh);
    this.pickers.push(mesh);
  }

  private buildTranslateVisuals(): void {
    const shaftLen = 0.86;
    const shaftR = 0.013;
    const coneR = 0.052;
    const coneH = 0.165;
    const coneOffset = 0.94; // matches shaft end in Move mode; floats outside outer ring (0.86) in Both mode

    const shaftGeo = new THREE.CylinderGeometry(shaftR, shaftR, shaftLen, 8);
    shaftGeo.translate(0, shaftLen * 0.5, 0);

    const coneGeo = new THREE.ConeGeometry(coneR, coneH, 16);
    coneGeo.translate(0, coneH * 0.5, 0);

    const pickerMat = makeGizmoMat(0xffffff, 0.0);
    pickerMat.visible = false;

    const axisSpecs: Array<{
      handle: 'TX' | 'TY' | 'TZ';
      color: number;
      hi: number;
      rot: [number, number, number];
      dir: [number, number, number];
    }> = [
      { handle: 'TX', color: COLOR_X, hi: COLOR_X_HI, rot: [0, 0, -Math.PI / 2], dir: [1, 0, 0] },
      { handle: 'TY', color: COLOR_Y, hi: COLOR_Y_HI, rot: [0, 0, 0], dir: [0, 1, 0] },
      { handle: 'TZ', color: COLOR_Z, hi: COLOR_Z_HI, rot: [Math.PI / 2, 0, 0], dir: [0, 0, 1] },
    ];

    for (const s of axisSpecs) {
      const mat = makeGizmoMat(s.color, 0.92);
      this.registerVisual(s.handle, mat, s.color, s.hi, 0.92, 1.0);

      // Shaft
      const shaft = new THREE.Mesh(shaftGeo, mat);
      shaft.rotation.set(...s.rot);
      shaft.renderOrder = 2001;
      this.moveShaftsGroup.add(shaft);
      this.shaftVisualMeshes.push(shaft);

      // Cone
      const coneHolder = new THREE.Group();
      coneHolder.position.set(s.dir[0] * coneOffset, s.dir[1] * coneOffset, s.dir[2] * coneOffset);
      coneHolder.rotation.set(...s.rot);
      const cone = new THREE.Mesh(coneGeo, mat);
      cone.renderOrder = 2002;
      coneHolder.add(cone);
      this.moveConesGroup.add(coneHolder);
      this.coneHolders.push(coneHolder);

      // Invisible shaft picker (only active in 'move' mode)
      const shaftPick = new THREE.Mesh(
        new THREE.CylinderGeometry(0.085, 0.085, shaftLen + coneH * 0.6, 6),
        pickerMat
      );
      shaftPick.position.set(
        s.dir[0] * (shaftLen * 0.5),
        s.dir[1] * (shaftLen * 0.5),
        s.dir[2] * (shaftLen * 0.5)
      );
      shaftPick.rotation.set(...s.rot);
      shaftPick.userData.onlyInMove = true;
      shaftPick.userData.dir = s.dir;
      this.registerPicker(shaftPick, s.handle, this.moveShaftsGroup);
      this.shaftPickerMeshes.push(shaftPick);

      // Invisible cone picker (active in both 'move' and 'both' modes)
      const conePick = new THREE.Mesh(new THREE.SphereGeometry(0.145, 8, 8), pickerMat);
      conePick.position.set(
        s.dir[0] * (coneOffset + coneH * 0.45),
        s.dir[1] * (coneOffset + coneH * 0.45),
        s.dir[2] * (coneOffset + coneH * 0.45)
      );
      conePick.userData.dir = s.dir;
      this.registerPicker(conePick, s.handle, this.moveConesGroup);
      this.conePickerMeshes.push(conePick);
    }

    // Small translucent plane squares (XY, YZ, XZ)
    const sqSize = 0.16;
    const sqOff = 0.42;
    const sqGeo = new THREE.PlaneGeometry(sqSize, sqSize);
    const sqBorderGeo = new THREE.EdgesGeometry(sqGeo);

    const planeSpecs: Array<{
      handle: 'TXY' | 'TYZ' | 'TXZ';
      color: number;
      hi: number;
      pos: [number, number, number];
      rot: [number, number, number];
    }> = [
      { handle: 'TXY', color: COLOR_Z, hi: COLOR_Z_HI, pos: [sqOff, sqOff, 0], rot: [0, 0, 0] },
      { handle: 'TYZ', color: COLOR_X, hi: COLOR_X_HI, pos: [0, sqOff, sqOff], rot: [0, Math.PI / 2, 0] },
      { handle: 'TXZ', color: COLOR_Y, hi: COLOR_Y_HI, pos: [sqOff, 0, sqOff], rot: [-Math.PI / 2, 0, 0] },
    ];

    for (const p of planeSpecs) {
      const fillMat = makeGizmoMat(p.color, 0.28);
      this.registerVisual(p.handle, fillMat, p.color, p.hi, 0.28, 0.62);

      const sq = new THREE.Mesh(sqGeo, fillMat);
      sq.position.set(...p.pos);
      sq.rotation.set(...p.rot);
      sq.renderOrder = 2000;
      this.movePlanesGroup.add(sq);

      const borderMat = makeLineMat(p.color, 0.72);
      const border = new THREE.LineSegments(sqBorderGeo, borderMat);
      border.position.set(...p.pos);
      border.rotation.set(...p.rot);
      border.renderOrder = 2001;
      this.movePlanesGroup.add(border);

      const pick = new THREE.Mesh(new THREE.PlaneGeometry(sqSize * 1.45, sqSize * 1.45), pickerMat);
      pick.position.set(...p.pos);
      pick.rotation.set(...p.rot);
      this.registerPicker(pick, p.handle, this.movePlanesGroup);
      this.planeItems.push({ handle: p.handle, mesh: sq, border, pick, basePos: p.pos });
    }

    // Center white free-move ring (camera-facing)
    const innerRingMat = makeGizmoMat(COLOR_WHITE, 0.85);
    this.registerVisual('TXYZ', innerRingMat, COLOR_WHITE, COLOR_WHITE_HI, 0.85, 1.0);
    const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.011, 8, 32), innerRingMat);
    innerRing.renderOrder = 2004;
    this.moveCenterGroup.add(innerRing);

    const innerDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.032, 16),
      makeGizmoMat(COLOR_WHITE, 0.9)
    );
    innerDot.renderOrder = 2004;
    this.moveCenterGroup.add(innerDot);

    const centerPick = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 10), pickerMat);
    this.registerPicker(centerPick, 'TXYZ', this.moveCenterGroup);
  }

  private buildRotateVisuals(): void {
    const r = 0.72;
    const tube = 0.016;
    const arcLen = Math.PI * 1.02; // crisp camera-facing half-arc like Blender
    const arcGeo = makeArcGeo(r, tube, arcLen, 8, 48);
    // Shift arc so its center sits at local +X (makes aiming at camera trivial)
    arcGeo.rotateZ(-arcLen * 0.5);

    const pickerMat = makeGizmoMat(0xffffff, 0.0);
    pickerMat.visible = false;
    const pickGeo = makeArcGeo(r, 0.095, arcLen + 0.12, 6, 28);
    pickGeo.rotateZ(-(arcLen + 0.12) * 0.5);

    const specs: Array<{
      handle: 'RX' | 'RY' | 'RZ';
      color: number;
      hi: number;
      group: THREE.Group;
    }> = [
      { handle: 'RX', color: COLOR_X, hi: COLOR_X_HI, group: this.rotateArcX },
      { handle: 'RY', color: COLOR_Y, hi: COLOR_Y_HI, group: this.rotateArcY },
      { handle: 'RZ', color: COLOR_Z, hi: COLOR_Z_HI, group: this.rotateArcZ },
    ];

    for (const s of specs) {
      const mat = makeGizmoMat(s.color, 0.88);
      this.registerVisual(s.handle, mat, s.color, s.hi, 0.88, 1.0);
      const mesh = new THREE.Mesh(arcGeo, mat);
      mesh.renderOrder = 2002;
      s.group.add(mesh);
      this.arcVisualMeshes.push(mesh);

      const pick = new THREE.Mesh(pickGeo, pickerMat);
      this.registerPicker(pick, s.handle, s.group);
      this.arcPickerMeshes.push(pick);
    }

    // Outer crisp white screen-space rotation ring (Blender 'E' ring)
    const outerR = 0.86;
    const outerMat = makeGizmoMat(COLOR_WHITE, 0.65);
    this.registerVisual('RE', outerMat, COLOR_WHITE, COLOR_WHITE_HI, 0.65, 1.0);
    const outerRing = new THREE.Mesh(new THREE.TorusGeometry(outerR, 0.01, 8, 64), outerMat);
    outerRing.renderOrder = 2001;
    this.rotateViewRingGroup.add(outerRing);
    this.outerRingMesh = outerRing;

    const outerPick = new THREE.Mesh(new THREE.TorusGeometry(outerR, 0.08, 6, 36), pickerMat);
    this.registerPicker(outerPick, 'RE', this.rotateViewRingGroup);
    this.outerPickerMesh = outerPick;

    // Inner Blender-style Trackball rotation sphere (click-through; drag > 5px activates free rotate)
    const tbMat = makeGizmoMat(COLOR_WHITE, 0.0);
    this.trackBallMat = tbMat;
    this.registerVisual('RTRACK', tbMat, COLOR_WHITE, COLOR_WHITE_HI, 0.0, 0.07);
    const tbVisual = new THREE.Mesh(new THREE.SphereGeometry(0.67, 20, 16), tbMat);
    tbVisual.renderOrder = 1998;
    tbVisual.raycast = () => {};
    this.rotateViewRingGroup.add(tbVisual);
    this.tbVisualMesh = tbVisual;

    const tbPick = new THREE.Mesh(new THREE.SphereGeometry(0.67, 14, 12), pickerMat);
    tbPick.userData.lowPriority = true;
    this.registerPicker(tbPick, 'RTRACK', this.rotateViewRingGroup);
    this.tbPickerMesh = tbPick;
  }

  private rebuildScaledGeometries(s: number): void {
    const shaftLen = 0.86 * s;
    const shaftR = 0.013;
    const coneH = 0.165;
    const arcLen = Math.PI * 1.02;

    // Shafts (constant radius, scaled length)
    const newShaftGeo = new THREE.CylinderGeometry(shaftR, shaftR, shaftLen, 8);
    newShaftGeo.translate(0, shaftLen * 0.5, 0);
    const oldShaftGeo = this.shaftVisualMeshes[0]?.geometry;
    for (const m of this.shaftVisualMeshes) m.geometry = newShaftGeo;
    oldShaftGeo?.dispose();

    for (const sp of this.shaftPickerMeshes) {
      const dir = sp.userData.dir as [number, number, number];
      sp.geometry.dispose();
      sp.geometry = new THREE.CylinderGeometry(0.085, 0.085, shaftLen + coneH * 0.6, 6);
      sp.position.set(dir[0] * (shaftLen * 0.5), dir[1] * (shaftLen * 0.5), dir[2] * (shaftLen * 0.5));
    }

    // Plane squares (constant square size, scaled offset)
    for (const pi of this.planeItems) {
      const np: [number, number, number] = [pi.basePos[0] * s, pi.basePos[1] * s, pi.basePos[2] * s];
      pi.mesh.position.set(...np);
      pi.border.position.set(...np);
      pi.pick.position.set(...np);
    }

    // Rotate RGB arcs (constant tube thickness 0.016, scaled radius 0.72 * s)
    const newArcGeo = makeArcGeo(0.72 * s, 0.016, arcLen, 8, 48);
    newArcGeo.rotateZ(-arcLen * 0.5);
    const oldArcGeo = this.arcVisualMeshes[0]?.geometry;
    for (const m of this.arcVisualMeshes) m.geometry = newArcGeo;
    oldArcGeo?.dispose();

    const newArcPickGeo = makeArcGeo(0.72 * s, 0.095, arcLen + 0.12, 6, 28);
    newArcPickGeo.rotateZ(-(arcLen + 0.12) * 0.5);
    const oldArcPickGeo = this.arcPickerMeshes[0]?.geometry;
    for (const m of this.arcPickerMeshes) m.geometry = newArcPickGeo;
    oldArcPickGeo?.dispose();

    // Outer white ring (constant tube thickness 0.01, scaled radius 0.86 * s)
    if (this.outerRingMesh) {
      this.outerRingMesh.geometry.dispose();
      this.outerRingMesh.geometry = new THREE.TorusGeometry(0.86 * s, 0.01, 8, 64);
    }
    if (this.outerPickerMesh) {
      this.outerPickerMesh.geometry.dispose();
      this.outerPickerMesh.geometry = new THREE.TorusGeometry(0.86 * s, 0.08, 6, 36);
    }

    // Trackball sphere scaled to stay inside arcs
    const tbR = 0.67 * s;
    if (this.tbVisualMesh) {
      this.tbVisualMesh.geometry.dispose();
      this.tbVisualMesh.geometry = new THREE.SphereGeometry(tbR, 20, 16);
    }
    if (this.tbPickerMesh) {
      this.tbPickerMesh.geometry.dispose();
      this.tbPickerMesh.geometry = new THREE.SphereGeometry(tbR, 14, 12);
    }

    this.builtSize = s;
    this.updateConeOffsets();
  }

  private updateConeOffsets(): void {
    const s = this.builtSize;
    const coneOffset = (this.isCombinedMode ? 0.99 : 0.86) * s;
    const coneH = 0.165;
    const coneDirs: Array<[number, number, number]> = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    let coneIdx = 0;
    for (const child of this.moveConesGroup.children) {
      if (child instanceof THREE.Group && coneIdx < 3) {
        const d = coneDirs[coneIdx++];
        child.position.set(d[0] * coneOffset, d[1] * coneOffset, d[2] * coneOffset);
        child.scale.setScalar(this.isCombinedMode ? 0.88 : 1.0);
      }
    }
    for (const cp of this.conePickerMeshes) {
      const dir = cp.userData.dir as [number, number, number];
      cp.position.set(
        dir[0] * (coneOffset + coneH * 0.45),
        dir[1] * (coneOffset + coneH * 0.45),
        dir[2] * (coneOffset + coneH * 0.45)
      );
    }
  }

  public setSize(size: number): void {
    const clamped = THREE.MathUtils.clamp(size, 0.4, 2.2);
    this.sizeMultiplier = clamped;
    if (Math.abs(clamped - this.builtSize) > 0.001) {
      this.rebuildScaledGeometries(clamped);
    }
  }

  public get active(): boolean {
    return this.isDragging || this.pendingTrackball;
  }

  public get isPendingTrackball(): boolean {
    return this.pendingTrackball;
  }

  public consumeTrackballClick(): boolean {
    if (!this.lastUpWasTrackballClick) return false;
    this.lastUpWasTrackballClick = false;
    return true;
  }

  public get hovered(): BlenderGizmoHandle | null {
    return this.hoveredHandle;
  }

  public setState(params: {
    visible: boolean;
    mode: BlenderGizmoMode;
    space: BlenderGizmoSpace;
    canTranslate: boolean;
    canRotate: boolean;
    translateAxes?: [boolean, boolean, boolean];
    rotateAxes?: [boolean, boolean, boolean];
    rotationSnapRad: number;
    position?: THREE.Vector3;
    quaternion?: THREE.Quaternion;
  }): void {
    this.visibleTarget = params.visible;
    this.mode = params.mode;
    this.space = params.space;
    this.canTranslate = params.canTranslate;
    this.canRotate = params.canRotate;
    this.translateAxes = params.translateAxes ?? [true, true, true];
    this.rotateAxes = params.rotateAxes ?? [true, true, true];
    this.rotationSnapRad = params.rotationSnapRad;
    if (params.position) this.targetWorldPos.copy(params.position);
    if (params.quaternion) this.targetWorldQuat.copy(params.quaternion);

    const anyTransAxis = this.translateAxes[0] || this.translateAxes[1] || this.translateAxes[2];
    const anyRotAxis = this.rotateAxes[0] || this.rotateAxes[1] || this.rotateAxes[2];
    const allTransAxes = this.translateAxes[0] && this.translateAxes[1] && this.translateAxes[2];
    const allRotAxes = this.rotateAxes[0] && this.rotateAxes[1] && this.rotateAxes[2];

    const showMove =
      params.visible &&
      (params.mode === 'move' || params.mode === 'both') &&
      params.canTranslate &&
      anyTransAxis;
    const showRotate =
      params.visible &&
      (params.mode === 'rotate' || params.mode === 'both') &&
      params.canRotate &&
      anyRotAxis;
    const isCombined = showMove && showRotate;

    this.root.visible = showMove || showRotate;
    this.moveGroup.visible = showMove;
    this.moveShaftsGroup.visible = showMove && !isCombined;
    this.movePlanesGroup.visible = showMove && !isCombined;
    this.moveConesGroup.visible = showMove;
    // Free-move camera-plane center ring is only shown when all 3 translation axes are unlocked
    this.moveCenterGroup.visible = showMove && allTransAxes;

    // Filter individual translation axes (shafts, cones, pickers, planes)
    for (let i = 0; i < 3; i++) {
      const enabled = this.translateAxes[i];
      if (this.shaftVisualMeshes[i]) this.shaftVisualMeshes[i].visible = enabled;
      if (this.shaftPickerMeshes[i]) this.shaftPickerMeshes[i].visible = enabled;
      if (this.coneHolders[i]) this.coneHolders[i].visible = enabled;
      if (this.conePickerMeshes[i]) this.conePickerMeshes[i].visible = enabled;
    }
    for (const pi of this.planeItems) {
      const planeOn =
        pi.handle === 'TXY'
          ? this.translateAxes[0] && this.translateAxes[1]
          : pi.handle === 'TYZ'
            ? this.translateAxes[1] && this.translateAxes[2]
            : this.translateAxes[0] && this.translateAxes[2];
      pi.mesh.visible = planeOn;
      pi.border.visible = planeOn;
      pi.pick.visible = planeOn;
    }

    // Filter individual rotation axes (RGB arcs, screen-space outer ring, inner trackball)
    this.rotateGroup.visible = showRotate;
    this.rotateArcX.visible = showRotate && this.rotateAxes[0];
    this.rotateArcY.visible = showRotate && this.rotateAxes[1];
    this.rotateArcZ.visible = showRotate && this.rotateAxes[2];
    this.rotateViewRingGroup.visible = showRotate && allRotAxes;

    this.isCombinedMode = isCombined;
    this.updateConeOffsets();
  }

  public updatePose(position: THREE.Vector3, quaternion: THREE.Quaternion): void {
    this.targetWorldPos.copy(position);
    this.targetWorldQuat.copy(quaternion);
  }

  /**
   * Call once per frame before rendering the overlay scene.
   * Updates constant screen size, Global/Local orientation, and camera-facing half-arcs.
   */
  public updateVisuals(camera: THREE.Camera): void {
    if (!this.root.visible) return;

    this.root.position.copy(this.targetWorldPos);

    // Orientation: Local uses target quaternion; Global uses world identity
    if (this.space === 'local') {
      this.orientGroup.quaternion.copy(this.targetWorldQuat);
    } else {
      this.orientGroup.quaternion.identity();
    }

    // Constant screen size
    let scale = 0.22;
    if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
      const oc = camera as THREE.OrthographicCamera;
      scale = ((oc.top - oc.bottom) / Math.max(oc.zoom, 0.01)) * 0.105;
    } else {
      const pc = camera as THREE.PerspectiveCamera;
      const dist = camera.position.distanceTo(this.targetWorldPos);
      const vHeight = 2 * dist * Math.tan(THREE.MathUtils.degToRad(pc.fov * 0.5));
      scale = vHeight * 0.105;
    }
    this.root.scale.setScalar(Math.max(scale, 0.001));

    // Billboard camera-facing rings
    this.moveCenterGroup.quaternion.copy(camera.quaternion);
    this.rotateViewRingGroup.quaternion.copy(camera.quaternion);

    // Orient X/Y/Z half-arcs to always face toward the camera (just like Blender!)
    if (this.rotateGroup.visible) {
      _camDir.copy(camera.position).sub(this.targetWorldPos);
      if (_camDir.lengthSq() < 1e-8) _camDir.set(0, 0, 1);
      _camDir.normalize();
      // Express camera direction in orientGroup local space
      _qA.copy(this.orientGroup.quaternion).invert();
      _camDir.applyQuaternion(_qA);

      this.orientHalfArc(this.rotateArcX, _vA.set(1, 0, 0), _camDir);
      this.orientHalfArc(this.rotateArcY, _vA.set(0, 1, 0), _camDir);
      this.orientHalfArc(this.rotateArcZ, _vA.set(0, 0, 1), _camDir);
    }

    // Keep guide lines cleanly visible only during drag
    this.guideX.visible =
      this.isDragging &&
      (this.activeHandle === 'TX' || this.activeHandle === 'TXY' || this.activeHandle === 'TXZ' || this.activeHandle === 'RX');
    this.guideY.visible =
      this.isDragging &&
      (this.activeHandle === 'TY' || this.activeHandle === 'TXY' || this.activeHandle === 'TYZ' || this.activeHandle === 'RY');
    this.guideZ.visible =
      this.isDragging &&
      (this.activeHandle === 'TZ' || this.activeHandle === 'TYZ' || this.activeHandle === 'TXZ' || this.activeHandle === 'RZ');

    this.root.updateMatrixWorld(true);
  }

  /**
   * Aligns a torus arc (lying in XY plane, centered around +X) so its normal is `axisLocal`
   * and its arc midpoint points toward the camera direction projected onto the ring plane.
   */
  private orientHalfArc(group: THREE.Group, axisLocal: THREE.Vector3, camDirLocal: THREE.Vector3): void {
    // Project camDir onto plane perpendicular to axisLocal
    _vB.copy(camDirLocal).addScaledVector(axisLocal, -camDirLocal.dot(axisLocal));
    if (_vB.lengthSq() < 1e-6) {
      // Camera looking straight down axis: pick arbitrary perpendicular
      if (Math.abs(axisLocal.x) < 0.9) _vB.set(1, 0, 0);
      else _vB.set(0, 1, 0);
      _vB.addScaledVector(axisLocal, -_vB.dot(axisLocal));
    }
    _vB.normalize(); // local +X (midpoint of arc)
    _vC.crossVectors(axisLocal, _vB).normalize(); // local +Y

    // Make basis matrix: X = _vB, Y = _vC, Z = axisLocal
    const m = new THREE.Matrix4().makeBasis(_vB, _vC, axisLocal);
    group.quaternion.setFromRotationMatrix(m);
  }

  private isHandleInteractive(handle: BlenderGizmoHandle): boolean {
    if (!this.root.visible) return false;
    const isMove = handle.startsWith('T');
    const isRot = handle.startsWith('R');
    if (isMove && !this.moveGroup.visible) return false;
    if (isRot && !this.rotateGroup.visible) return false;
    const isCombined = this.moveGroup.visible && this.rotateGroup.visible;
    if (isCombined && (handle === 'TXY' || handle === 'TYZ' || handle === 'TXZ')) return false;

    switch (handle) {
      case 'TX':
        return this.translateAxes[0];
      case 'TY':
        return this.translateAxes[1];
      case 'TZ':
        return this.translateAxes[2];
      case 'TXY':
        return this.translateAxes[0] && this.translateAxes[1];
      case 'TYZ':
        return this.translateAxes[1] && this.translateAxes[2];
      case 'TXZ':
        return this.translateAxes[0] && this.translateAxes[2];
      case 'TXYZ':
        return this.translateAxes[0] && this.translateAxes[1] && this.translateAxes[2];
      case 'RX':
        return this.rotateAxes[0];
      case 'RY':
        return this.rotateAxes[1];
      case 'RZ':
        return this.rotateAxes[2];
      case 'RE':
      case 'RTRACK':
        return this.rotateAxes[0] && this.rotateAxes[1] && this.rotateAxes[2];
    }
  }

  private pickHandle(ndc: THREE.Vector2, camera: THREE.Camera): BlenderGizmoHandle | null {
    if (!this.root.visible) return null;
    _raycaster.setFromCamera(ndc, camera);

    const activePickers: THREE.Object3D[] = [];
    const isCombined = this.moveGroup.visible && this.rotateGroup.visible;
    for (const p of this.pickers) {
      const h = p.userData.gizmoHandle as BlenderGizmoHandle;
      if (!this.isHandleInteractive(h)) continue;
      if (isCombined && p.userData.onlyInMove) continue;
      // Ensure all ancestors are visible
      let vis = true;
      let cur: THREE.Object3D | null = p;
      while (cur) {
        if (!cur.visible) {
          vis = false;
          break;
        }
        cur = cur.parent;
      }
      if (vis) activePickers.push(p);
    }

    const hits = _raycaster.intersectObjects(activePickers, false);
    if (hits.length === 0) return null;

    // Priority: center move ring / cones / RGB arcs / outer ring beat the inner trackball sphere
    const primary = hits.find((h) => !h.object.userData.lowPriority);
    if (primary) {
      return (primary.object.userData.gizmoHandle as BlenderGizmoHandle) ?? null;
    }
    return (hits[0].object.userData.gizmoHandle as BlenderGizmoHandle) ?? null;
  }

  private applyHoverVisuals(): void {
    const activeOrHover = this.activeHandle ?? this.hoveredHandle;
    for (const [handle, visuals] of this.visualByHandle) {
      const hi = handle === activeOrHover;
      for (const v of visuals) {
        v.mat.color.setHex(hi ? v.hiColor : v.baseColor);
        v.mat.opacity = activeOrHover
          ? hi
            ? v.hiOpacity
            : Math.min(v.baseOpacity, 0.42)
          : v.baseOpacity;
      }
    }
  }

  public onPointerMove(
    clientX: number,
    clientY: number,
    rect: DOMRect,
    camera: THREE.Camera
  ): boolean {
    _ndc.set(
      ((clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1,
      -((clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1
    );

    if (this.pendingTrackball && this.activeHandle === 'RTRACK') {
      const moved = Math.hypot(
        clientX - this.dragStartPointerX,
        clientY - this.dragStartPointerY
      );
      if (moved <= 5) {
        return true;
      }
      // Crossed drag threshold: promote pending press to active free trackball rotation
      this.pendingTrackball = false;
      this.isDragging = true;
      this.applyHoverVisuals();
      this.callbacks.onDragStart?.('RTRACK');
    }

    if (!this.isDragging || !this.activeHandle) {
      const hit = this.pickHandle(_ndc, camera);
      if (hit !== this.hoveredHandle) {
        this.hoveredHandle = hit;
        this.applyHoverVisuals();
        this.callbacks.onHoverChange?.(hit);
      }
      return hit !== null;
    }

    // Active drag
    _raycaster.setFromCamera(_ndc, camera);
    this.deltaPos.copy(this.lastValidDeltaPos);
    this.deltaQuat.copy(this.lastValidDeltaQuat);

    const h = this.activeHandle;
    if (h === 'TX' || h === 'TY' || h === 'TZ') {
      if (_raycaster.ray.intersectPlane(this.dragStartPlane, _hitPt)) {
        const diff = _hitPt.sub(this.dragStartHit);
        const amount = diff.dot(this.dragStartAxisWorld);
        this.deltaPos.copy(this.dragStartAxisWorld).multiplyScalar(amount);
        this.lastValidDeltaPos.copy(this.deltaPos);
      }
    } else if (h === 'TXY' || h === 'TYZ' || h === 'TXZ' || h === 'TXYZ') {
      if (_raycaster.ray.intersectPlane(this.dragStartPlane, _hitPt)) {
        this.deltaPos.copy(_hitPt).sub(this.dragStartHit);
        this.lastValidDeltaPos.copy(this.deltaPos);
      }
    } else if (h === 'RE') {
      const dx = clientX - this.dragStartScreenCenter.x;
      const dy = clientY - this.dragStartScreenCenter.y;
      const curAngle = Math.atan2(dy, dx);
      // Positive angle around camera forward (into screen) matches clockwise DOM atan2 delta
      let angle = curAngle - this.dragStartAngle;
      if (this.rotationSnapRad > 0) {
        angle = Math.round(angle / this.rotationSnapRad) * this.rotationSnapRad;
      }
      camera.getWorldDirection(_camDir).normalize();
      this.deltaQuat.setFromAxisAngle(_camDir, angle);
      this.lastValidDeltaQuat.copy(this.deltaQuat);
    } else if (h === 'RTRACK') {
      const dpx = clientX - this.dragPrevPointerX;
      const dpy = clientY - this.dragPrevPointerY;
      this.dragPrevPointerX = clientX;
      this.dragPrevPointerY = clientY;
      const dist = Math.hypot(dpx, dpy);
      if (dist > 0.01) {
        // Screen-space trackball axis: cameraRight * dpy + cameraUp * dpx
        _vA.set(1, 0, 0).applyQuaternion(camera.quaternion);
        _vB.set(0, 1, 0).applyQuaternion(camera.quaternion);
        _axisWorld
          .set(0, 0, 0)
          .addScaledVector(_vA, dpy)
          .addScaledVector(_vB, dpx);
        if (_axisWorld.lengthSq() > 1e-8) {
          _axisWorld.normalize();
          _qA.setFromAxisAngle(_axisWorld, dist * 0.011);
          this.accumTrackQuat.premultiply(_qA).normalize();
          this.deltaQuat.copy(this.accumTrackQuat);
          this.lastValidDeltaQuat.copy(this.deltaQuat);
        }
      }
    } else if (h === 'RX' || h === 'RY' || h === 'RZ') {
      if (this.useScreenTangentRotate) {
        const mx = clientX - this.dragStartPointerX;
        const my = clientY - this.dragStartPointerY;
        const pxDist = mx * this.dragTangentDir.x + my * this.dragTangentDir.y;
        this.accumRotAngle = pxDist * 0.012;
      } else if (_raycaster.ray.intersectPlane(this.dragStartPlane, _hitPt)) {
        _vA.copy(_hitPt).sub(this.dragStartWorldPos);
        if (_vA.lengthSq() > 1e-7) {
          _vA.normalize();
          if (this.hasLastPlaneDir) {
            const dot = THREE.MathUtils.clamp(this.lastPlaneDir.dot(_vA), -1, 1);
            let step = Math.acos(dot);
            _vC.crossVectors(this.lastPlaneDir, _vA);
            if (_vC.dot(this.dragStartAxisWorld) < 0) step = -step;
            // Guard against sudden ray-plane flip behind origin
            if (Math.abs(step) < Math.PI * 0.75) {
              this.accumRotAngle += step;
            }
          }
          this.lastPlaneDir.copy(_vA);
          this.hasLastPlaneDir = true;
        }
      }
      let outAngle = this.accumRotAngle;
      if (this.rotationSnapRad > 0) {
        outAngle = Math.round(outAngle / this.rotationSnapRad) * this.rotationSnapRad;
      }
      this.deltaQuat.setFromAxisAngle(this.dragStartAxisWorld, outAngle);
      this.lastValidDeltaQuat.copy(this.deltaQuat);
    }

    this.callbacks.onDrag?.({
      handle: h,
      deltaPos: this.deltaPos,
      deltaQuat: this.deltaQuat,
    });
    return true;
  }

  public onPointerDown(
    clientX: number,
    clientY: number,
    rect: DOMRect,
    camera: THREE.Camera
  ): boolean {
    if (!this.root.visible) return false;
    _ndc.set(
      ((clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1,
      -((clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1
    );

    const hit = this.pickHandle(_ndc, camera);
    if (!hit) return false;

    this.lastUpWasTrackballClick = false;
    this.activeHandle = hit;
    this.hoveredHandle = hit;
    this.dragStartWorldPos.copy(this.targetWorldPos);
    this.dragStartWorldQuat.copy(this.targetWorldQuat);
    this.dragStartGizmoQuat.copy(this.orientGroup.quaternion);
    this.dragStartScale = this.root.scale.x * this.builtSize;
    this.dragStartPointerX = clientX;
    this.dragStartPointerY = clientY;
    this.dragPrevPointerX = clientX;
    this.dragPrevPointerY = clientY;
    this.accumRotAngle = 0;
    this.accumTrackQuat.identity();
    this.hasLastPlaneDir = false;
    this.lastValidDeltaPos.set(0, 0, 0);
    this.lastValidDeltaQuat.identity();

    _raycaster.setFromCamera(_ndc, camera);
    camera.getWorldDirection(_camDir).normalize();

    const axisLocal =
      hit === 'TX' || hit === 'RX' || hit === 'TYZ'
        ? _vA.set(1, 0, 0)
        : hit === 'TY' || hit === 'RY' || hit === 'TXZ'
          ? _vA.set(0, 1, 0)
          : _vA.set(0, 0, 1);
    this.dragStartAxisWorld.copy(axisLocal).applyQuaternion(this.dragStartGizmoQuat).normalize();

    if (hit === 'TX' || hit === 'TY' || hit === 'TZ') {
      // Plane containing the drag axis and most facing the camera
      _vB.crossVectors(this.dragStartAxisWorld, _camDir);
      if (_vB.lengthSq() < 1e-6) {
        _planeNormal.copy(_camDir);
      } else {
        _planeNormal.crossVectors(_vB, this.dragStartAxisWorld).normalize();
      }
      this.dragStartPlane.setFromNormalAndCoplanarPoint(_planeNormal, this.dragStartWorldPos);
      if (!_raycaster.ray.intersectPlane(this.dragStartPlane, this.dragStartHit)) {
        this.dragStartHit.copy(this.dragStartWorldPos);
      }
    } else if (hit === 'TXY' || hit === 'TYZ' || hit === 'TXZ') {
      this.dragStartPlane.setFromNormalAndCoplanarPoint(
        this.dragStartAxisWorld,
        this.dragStartWorldPos
      );
      if (!_raycaster.ray.intersectPlane(this.dragStartPlane, this.dragStartHit)) {
        this.dragStartHit.copy(this.dragStartWorldPos);
      }
    } else if (hit === 'TXYZ') {
      this.dragStartPlane.setFromNormalAndCoplanarPoint(_camDir, this.dragStartWorldPos);
      if (!_raycaster.ray.intersectPlane(this.dragStartPlane, this.dragStartHit)) {
        this.dragStartHit.copy(this.dragStartWorldPos);
      }
    } else if (hit === 'RE') {
      _projA.copy(this.dragStartWorldPos).project(camera);
      const sx = rect.left + (_projA.x * 0.5 + 0.5) * rect.width;
      const sy = rect.top + (-_projA.y * 0.5 + 0.5) * rect.height;
      this.dragStartScreenCenter.set(sx, sy);
      this.dragStartScreenVec.set(clientX - sx, clientY - sy);
      this.dragStartAngle = Math.atan2(clientY - sy, clientX - sx);
    } else if (hit === 'RTRACK') {
      // Drag-gated: wait for >5px pointer move so plain clicks select through the sphere
      this.pendingTrackball = true;
      this.isDragging = false;
      return true;
    } else if (hit === 'RX' || hit === 'RY' || hit === 'RZ') {
      const dotView = Math.abs(this.dragStartAxisWorld.dot(_camDir));
      this.useScreenTangentRotate = dotView < 0.28;
      this.dragStartPlane.setFromNormalAndCoplanarPoint(
        this.dragStartAxisWorld,
        this.dragStartWorldPos
      );
      if (!_raycaster.ray.intersectPlane(this.dragStartPlane, this.dragStartHit)) {
        this.useScreenTangentRotate = true;
        this.dragStartHit.copy(this.dragStartWorldPos);
      } else {
        this.lastPlaneDir.copy(this.dragStartHit).sub(this.dragStartWorldPos);
        if (this.lastPlaneDir.lengthSq() > 1e-7) {
          this.lastPlaneDir.normalize();
          this.hasLastPlaneDir = true;
        }
      }
      if (this.useScreenTangentRotate) {
        // Compute screen-space tangent direction at the pointer ray point
        _plane.setFromNormalAndCoplanarPoint(_camDir, this.dragStartWorldPos);
        _raycaster.ray.intersectPlane(_plane, _hitPt2);
        _vB.copy(_hitPt2).sub(this.dragStartWorldPos);
        _tangent.crossVectors(this.dragStartAxisWorld, _vB);
        if (_tangent.lengthSq() < 1e-6) {
          _tangent.set(0, 1, 0);
        }
        _tangent.normalize();
        _projA.copy(this.dragStartWorldPos).project(camera);
        _projB.copy(this.dragStartWorldPos).addScaledVector(_tangent, this.dragStartScale).project(camera);
        this.dragTangentDir.set(
          (_projB.x - _projA.x) * rect.width * 0.5,
          -(_projB.y - _projA.y) * rect.height * 0.5
        );
        if (this.dragTangentDir.lengthSq() < 1e-4) this.dragTangentDir.set(1, 0);
        else this.dragTangentDir.normalize();
      }
    }

    this.isDragging = true;
    this.pendingTrackball = false;
    this.applyHoverVisuals();
    this.callbacks.onDragStart?.(hit);
    return true;
  }

  public onPointerUp(): boolean {
    if (this.pendingTrackball) {
      this.pendingTrackball = false;
      this.activeHandle = null;
      this.lastUpWasTrackballClick = true;
      this.applyHoverVisuals();
      return true;
    }
    if (!this.isDragging) return false;
    const endedHandle = this.activeHandle;
    this.isDragging = false;
    this.activeHandle = null;
    this.applyHoverVisuals();
    if (endedHandle) {
      this.callbacks.onDragEnd?.(endedHandle);
    }
    return true;
  }

  public cancelDrag(): void {
    this.pendingTrackball = false;
    this.lastUpWasTrackballClick = false;
    if (!this.isDragging) return;
    this.isDragging = false;
    this.activeHandle = null;
    this.applyHoverVisuals();
  }

  public dispose(): void {
    this.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.geometry?.dispose();
        const mat = m.material;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      } else if ((obj as THREE.Line).isLine) {
        const l = obj as THREE.Line;
        l.geometry?.dispose();
        const mat = l.material;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      }
    });
  }
}

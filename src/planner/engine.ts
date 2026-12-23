// Unified 2.5D / 3D architectural maquette engine.
//
// One live Three.js scene driven by three instant camera modes:
//   - 'iso'  (default): warm 3/4 isometric perspective with soft sunlight shadows
//   - 'top'           : crisp north-up orthographic plan with a subtle 1 m grid
//   - 'walk'          : eye-level walkthrough using src/three/walk.ts collision
//
// Loaded dynamically only when the preview opens, keeping the main bundle lean.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { hashString, mixHex } from '../art/plants';
import { EDGING_TILE_MM, MATERIAL_TILE_MM, materialColour } from '../canvas/materials';
import { SKETCH_INK } from '../canvas/render';
import type { Target } from '../model/features';
import type { Feature, Garden, Material, Point, Trace } from '../model/types';
import type { SunGrid } from '../sun/hours';
import { LOOKS, type LookId, type Mode, type PlanPalette } from '../theme/looks';
import { solidHeight, type PlantGroup, type Scene3, type Solid, type Tree3 } from '../three/scene';
import { BODY_MM, EYE_MM, obstaclesOf, PACE_MM, step, walkStart, walkTowards, type Obstacle, type WalkSpot } from '../three/walk';
import type { GuideLine, Handle } from './edit';
import { buildPlantGeometry, buildTreeGeometry } from './flora';
import {
  buildBedGeometry,
  buildColdFrameGeometry,
  buildCompostGeometry,
  buildFenceGeometry,
  buildFlatGeometry,
  buildGreenhouseGeometry,
  buildHedgeGeometry,
  buildPlanterGeometry,
  buildPlinthGeometry,
  buildPotGeometry,
  buildPrismGeometry,
  buildRibbonGeometry,
  buildRoofGeometry,
  buildSupportGeometry,
  buildWallGeometry,
  createMaquetteTexture,
  M,
  v3,
} from './structures';

export type CameraMode = 'iso' | 'top' | 'walk';

export interface ViewStyle {
  look: LookId;
  mode: Mode;
}

export interface PickResult {
  kind: 'feature' | 'planting' | 'tree' | 'ground';
  id?: string;
  plantingId?: string;
  name?: string;
  worldMm: Point;
}

/** Whether this browser can draw with WebGL. */
export function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

interface PickMeta {
  kind: 'feature' | 'planting' | 'tree' | 'ground';
  id?: string;
  name?: string;
  plantingIds?: string[];
  ground?: boolean;
}

interface GlideState {
  fromPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toPos: THREE.Vector3;
  toTarget: THREE.Vector3;
  fromZoom?: number;
  toZoom?: number;
  start: number;
}

const EDGE = 3;

export class PlannerEngine {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private world = new THREE.Group();
  private topGrid = new THREE.Group();
  private overlayGroup = new THREE.Group();
  private bedZonesGroup = new THREE.Group();
  private traceGroup = new THREE.Group();
  private sunHoursGroup = new THREE.Group();
  private traceTexture: THREE.Texture | null = null;
  private traceImageRef: HTMLImageElement | null = null;
  private sunTexture: THREE.Texture | null = null;
  private sunGridRef: SunGrid | null = null;
  private onCameraChange: (() => void) | null = null;
  private handleMeshes: { mesh: THREE.Object3D; handle: Handle }[] = [];
  private selectionColor = '#b5643c';
  private interactionLocked = false;

  private isoCam: THREE.PerspectiveCamera;
  private topCam: THREE.OrthographicCamera;
  private walkCam: THREE.PerspectiveCamera;
  private isoControls: OrbitControls;
  private topControls: OrbitControls;
  private cameraMode: CameraMode = 'iso';

  private sun = new THREE.DirectionalLight(0xfff1d6, 2.2);
  private sky = new THREE.HemisphereLight(0xeef4fa, 0x9c8266, 1.15);
  private fill = new THREE.DirectionalLight(0xd8e4f0, 0.34);
  private fog: THREE.Fog | null = null;
  private bgHex = '#f4eee0';

  private textures = new Map<string, THREE.Texture>();
  private names: Record<string, string> = {};
  private contentKey = '';
  private lastGarden: unknown = null;
  private last: { s: Scene3; style: ViewStyle } | null = null;
  private obstacles: Obstacle[] = [];

  private centre = new THREE.Vector3();
  private extent = 10;
  private bounds = { minX: -5, maxX: 5, minZ: -5, maxZ: 5 };
  private focusCentre = new THREE.Vector3();
  private focusExtent = 6;
  private viewportW = 1;
  private viewportH = 1;

  private frost = -1;
  private frostables: ((frost: number) => void)[] = [];

  private glide: GlideState | null = null;
  private walking: { at: Point; heading: number; pitch: number; target: Point | null } | null = null;
  private move = { forward: 0, strafe: 0, turn: 0 };

  private dirty = true;
  private frame = 0;
  private disposed = false;
  private lastTime = 0;
  private readonly loop: () => void;

  constructor(canvas: HTMLCanvasElement, opts: { phone: boolean }) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // Warm 3/4 architectural isometric camera (narrower FOV keeps lines calm and maquette-like)
    this.isoCam = new THREE.PerspectiveCamera(28, 1, 0.25, 2000);
    this.isoControls = new OrbitControls(this.isoCam, canvas);
    this.isoControls.enableDamping = true;
    this.isoControls.dampingFactor = 0.1;
    this.isoControls.screenSpacePanning = false;
    this.isoControls.minPolarAngle = 0.14;
    this.isoControls.maxPolarAngle = Math.PI / 2 - 0.06;
    this.isoControls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.isoControls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.isoControls.addEventListener('change', () => {
      if (this.cameraMode === 'iso') {
        this.clampTarget(this.isoControls.target, this.isoCam.position);
        this.markDirty();
      }
    });

    // North-up orthographic top-down camera (up along -Z avoids gimbal NaN straight down)
    this.topCam = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.2, 400);
    this.topCam.up.set(0, 0, -1);
    this.topControls = new OrbitControls(this.topCam, canvas);
    this.topControls.enableRotate = false;
    this.topControls.enableDamping = true;
    this.topControls.dampingFactor = 0.12;
    this.topControls.screenSpacePanning = true;
    this.topControls.minZoom = 0.25;
    this.topControls.maxZoom = 12;
    this.topControls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    this.topControls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.topControls.enabled = false;
    this.topControls.addEventListener('change', () => {
      if (this.cameraMode === 'top') {
        this.clampTarget(this.topControls.target, this.topCam.position);
        this.markDirty();
      }
    });

    // Eye-level walkthrough camera
    this.walkCam = new THREE.PerspectiveCamera(46, 1, 0.15, 2000);

    // 3-point warm architectural lighting
    this.sun.castShadow = true;
    const mapSize = opts.phone ? 1024 : 2048;
    this.sun.shadow.mapSize.set(mapSize, mapSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.025;
    this.sun.shadow.radius = 2.6;
    this.fill.position.set(-14, 10, -10);

    this.topGrid.visible = false;
    this.scene.add(this.sky, this.sun, this.sun.target, this.fill, this.world, this.traceGroup, this.sunHoursGroup, this.topGrid, this.bedZonesGroup, this.overlayGroup);

    this.loop = () => {
      this.frame = 0;
      if (this.disposed) return;
      const now = performance.now();
      const dt = this.lastTime ? Math.min(0.1, (now - this.lastTime) / 1000) : 0;
      this.lastTime = now;

      this.stepGlide(now);
      this.stepWalk(dt);

      let moved = false;
      if (this.cameraMode === 'iso') moved = this.isoControls.update();
      else if (this.cameraMode === 'top') moved = this.topControls.update();

      if (moved || this.dirty) {
        this.dirty = false;
        this.renderer.render(this.scene, this.activeCamera());
        this.onCameraChange?.();
      }

      const animating =
        !!this.glide ||
        (this.cameraMode === 'walk' &&
          !!this.walking &&
          (!!this.walking.target || !!this.move.forward || !!this.move.strafe || !!this.move.turn));
      if (moved || this.dirty || animating) this.wake();
      else this.lastTime = 0;
    };
    this.wake();
  }

  private activeCamera(): THREE.Camera {
    if (this.cameraMode === 'top') return this.topCam;
    if (this.cameraMode === 'walk') return this.walkCam;
    return this.isoCam;
  }

  private markDirty(): void {
    this.dirty = true;
    this.wake();
  }

  private wake(): void {
    if (this.disposed || this.frame) return;
    this.frame = requestAnimationFrame(this.loop);
  }

  private updateTopFrustum(): void {
    const aspect = this.viewportW / Math.max(1, this.viewportH);
    const halfH = Math.max(3, this.focusExtent * 0.68);
    const halfW = halfH * aspect;
    this.topCam.left = -halfW;
    this.topCam.right = halfW;
    this.topCam.top = halfH;
    this.topCam.bottom = -halfH;
    this.topCam.updateProjectionMatrix();
  }

  resize(w: number, h: number): void {
    this.viewportW = Math.max(1, w);
    this.viewportH = Math.max(1, h);
    const aspect = this.viewportW / this.viewportH;
    this.renderer.setSize(this.viewportW, this.viewportH, false);

    this.isoCam.aspect = aspect;
    this.isoCam.fov = aspect < 1 ? 38 : 28;
    this.isoCam.updateProjectionMatrix();

    this.walkCam.aspect = aspect;
    this.walkCam.fov = aspect < 1 ? 58 : 46;
    this.walkCam.updateProjectionMatrix();

    this.updateTopFrustum();
    this.markDirty();
  }

  private texture(key: string, make: () => THREE.Texture): THREE.Texture {
    let t = this.textures.get(key);
    if (!t) this.textures.set(key, (t = make()));
    return t;
  }

  show(s: Scene3, style: ViewStyle, gardenKey: unknown): void {
    const key = [
      style.look,
      style.mode,
      s.month,
      Math.round(s.lawn * 10),
      s.groups.map((g) => `${g.key}:${g.spots.length}`).join(','),
      s.trees.map((t) => `${t.id}:${t.bare ? 'b' : ''}${t.blossom ?? ''}${t.fruit ?? ''}${t.ghost ? 'g' : ''}${Math.round(t.heightMm)}`).join(','),
      s.solids.map((x) => `${x.id}:${x.bare ? 'b' : ''}${x.toMake ? 'm' : ''}${x.nextDoor ? 'n' : ''}${x.heightMm}`).join(','),
      s.flats.map((f) => `${f.id}:${f.material}`).join(','),
    ].join('|');

    const first = !this.contentKey;
    this.last = { s, style };
    this.obstacles = obstaclesOf(s);
    if (key !== this.contentKey || gardenKey !== this.lastGarden) {
      this.contentKey = key;
      this.lastGarden = gardenKey;
      this.build(s, style);
    }

    const frost = Math.round(s.frost * 10) / 10;
    if (frost !== this.frost) {
      this.frost = frost;
      for (const fn of this.frostables) fn(frost);
    }

    this.names = s.names;
    this.light(s, style.mode);
    if (first) this.fitGarden();
    this.markDirty();
  }

  private disposeGroup(group: THREE.Group): void {
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mats = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : [];
      for (const mat of mats) mat.dispose();
    });
    group.clear();
  }

  private clear(): void {
    this.disposeGroup(this.world);
    this.disposeGroup(this.topGrid);
    for (const t of this.textures.values()) t.dispose();
    this.textures.clear();
    this.frostables = [];
  }

  private build(s: Scene3, style: ViewStyle): void {
    this.clear();
    const P: PlanPalette = LOOKS[style.look][style.mode].plan;
    this.selectionColor = P.selection.startsWith('#') ? P.selection : '#b5643c';
    const mode = style.mode;
    const tk = `${style.look}-${mode}`;

    this.renderer.toneMappingExposure = mode === 'dark' ? 0.96 : 1.06;
    this.bgHex = P.paper.startsWith('#') ? (mode === 'dark' ? mixHex(P.paper, '#121512', 0.3) : mixHex(P.paper, '#ede5d2', 0.45)) : mode === 'dark' ? '#1b1f1a' : '#f2ecdc';
    this.scene.background = new THREE.Color(this.bgHex);
    this.sky.color.set(mode === 'dark' ? 0x8ea0ba : 0xeff5fb);
    this.sky.groundColor.set(mode === 'dark' ? 0x3b3328 : 0xb59c7f);

    // Bounds & focus box
    const b = s.bounds;
    this.bounds = { minX: b.min[0] * M, maxX: b.max[0] * M, minZ: -b.max[1] * M, maxZ: -b.min[1] * M };
    this.centre.set((this.bounds.minX + this.bounds.maxX) / 2, 0, (this.bounds.minZ + this.bounds.maxZ) / 2);
    this.extent = Math.max(4, this.bounds.maxX - this.bounds.minX, this.bounds.maxZ - this.bounds.minZ);
    const f = s.focus;
    const fb = f ? { minX: f.min[0] * M, maxX: f.max[0] * M, minZ: -f.max[1] * M, maxZ: -f.min[1] * M } : this.bounds;
    this.focusCentre.set((fb.minX + fb.maxX) / 2, 0, (fb.minZ + fb.maxZ) / 2);
    this.focusExtent = Math.max(3.5, fb.maxX - fb.minX, fb.maxZ - fb.minZ);

    this.fog = new THREE.Fog(this.bgHex, this.extent * 3.2, this.extent * 7.5);
    this.scene.fog = this.cameraMode === 'top' ? null : this.fog;
    this.isoControls.maxDistance = Math.max(18, this.extent * 3.8);
    this.isoControls.minDistance = 1.4;
    this.updateTopFrustum();

    const add = (o: THREE.Object3D, pick?: PickMeta) => {
      if (pick) o.userData.pick = pick;
      this.world.add(o);
      return o;
    };
    const std = (o: THREE.MeshStandardMaterialParameters) =>
      new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, ...o });

    // Subtle matte studio table beyond the garden maquette
    const beyondCol = mode === 'dark' ? mixHex(this.bgHex, '#2d352a', 0.35) : mixHex(this.bgHex, '#cad2be', 0.28);
    const beyond = new THREE.Mesh(
      new THREE.CircleGeometry(this.extent * 8, 48).rotateX(-Math.PI / 2).translate(this.centre.x, -0.092, this.centre.z),
      std({ color: beyondCol, roughness: 0.98 }),
    );
    beyond.receiveShadow = true;
    add(beyond);

    // Subtle architectural maquette plinth base
    const plinthCol = mode === 'dark' ? '#3a342c' : '#d8ccb4';
    const plinth = new THREE.Mesh(buildPlinthGeometry(s.ground), std({ color: plinthCol, roughness: 0.88 }));
    plinth.receiveShadow = true;
    plinth.castShadow = true;
    add(plinth);

    this.frostables = [];
    const frosty = (mat: THREE.MeshStandardMaterial, colour: string | null, tile: ((frost: number) => THREE.Texture) | null) =>
      this.frostables.push((fr) => {
        if (colour) mat.color.set(fr ? mixHex(colour, '#edf2f5', 0.45 * fr) : colour);
        if (tile) mat.map = tile(fr);
      });

    const earth = mode === 'dark' ? '#3b3228' : mixHex(this.bgHex, '#a28d6e', 0.38);
    const groundMat = std({ color: earth, roughness: 0.95 });
    frosty(groundMat, earth, null);
    const ground = new THREE.Mesh(buildFlatGeometry(s.ground, 0), groundMat);
    ground.receiveShadow = true;
    add(ground, { kind: 'ground', ground: true });

    // Flat ground surfaces (ordered by layer + polygonOffset to eliminate z-fighting)
    const lawnTone = Math.round(s.lawn * 10) / 10;
    const seasonalTex = (m: Material, t: number) => (fr: number) =>
      this.texture(`${tk}:${m}:${t}:${fr}`, () =>
        createMaquetteTexture(m, P, mode, MATERIAL_TILE_MM[m] * M, { lawnTone: t, frost: fr }),
      );

    s.flats.forEach((flat, i) => {
      const lift = 0.004 + i * 0.002;
      let mat: THREE.MeshStandardMaterial;
      if (flat.material === 'water') {
        mat = std({ color: P.water, roughness: 0.14, metalness: 0.12 });
      } else if (flat.material === 'path') {
        mat = std({ color: P.path, roughness: 0.92 });
        frosty(mat, P.path, null);
      } else {
        const texFn = seasonalTex(flat.material as Material, flat.material === 'lawn' ? lawnTone : 0);
        mat = std({ map: texFn(0), roughness: 0.94 });
        frosty(mat, null, texFn);
      }
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = -(i + 1);
      mat.polygonOffsetUnits = -(i + 1) * 4;
      const mesh = new THREE.Mesh(buildFlatGeometry(flat.polygon, lift), mat);
      mesh.renderOrder = i + 1;
      mesh.receiveShadow = true;
      add(mesh, { kind: 'feature', id: flat.id, name: flat.name, ground: flat.material !== 'water' });
    });

    this.buildTopGrid(mode, P);
    this.buildSketches(s, P, mode, 0.008 + s.flats.length * 0.002, add);

    const soilTex = seasonalTex('soil', 0);
    const soilMat = (covered?: boolean, ghost = false) => {
      const mat = std({
        map: soilTex(0),
        roughness: 0.96,
        ...(ghost ? { transparent: true, opacity: 0.55 } : {}),
      });
      if (!covered && !ghost) frosty(mat, null, soilTex);
      return mat;
    };
    const glassMat = () =>
      std({
        color: P.glass.startsWith('#') ? P.glass : '#d7ebf2',
        roughness: 0.1,
        metalness: 0.08,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        side: THREE.DoubleSide,
      });

    for (const x of s.solids) this.buildSolid(x, P, mode, tk, std, soilMat, glassMat, add);
    for (const t of s.trees) this.buildTree(t, std, add);
    for (const g of s.groups) this.buildPlantGroup(g);

    this.frost = -1;
  }

  private buildTopGrid(mode: Mode, P: PlanPalette): void {
    const pad = 2;
    const minX = Math.floor(this.bounds.minX - pad);
    const maxX = Math.ceil(this.bounds.maxX + pad);
    const minZ = Math.floor(this.bounds.minZ - pad);
    const maxZ = Math.ceil(this.bounds.maxZ + pad);
    const minor: number[] = [];
    const major: number[] = [];
    const y = 0.014;
    for (let x = minX; x <= maxX; x++) {
      const arr = x % 5 === 0 ? major : minor;
      arr.push(x, y, minZ, x, y, maxZ);
    }
    for (let z = minZ; z <= maxZ; z++) {
      const arr = z % 5 === 0 ? major : minor;
      arr.push(minX, y, z, maxX, y, z);
    }
    const lineCol = mode === 'dark' ? '#d4cfc4' : P.label.startsWith('#') ? P.label : '#3b3428';
    const makeLines = (pts: number[], opacity: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      const m = new THREE.LineBasicMaterial({ color: lineCol, transparent: true, opacity, depthWrite: false });
      return new THREE.LineSegments(g, m);
    };
    this.topGrid.add(makeLines(minor, 0.12), makeLines(major, 0.24));
    this.topGrid.visible = this.cameraMode === 'top';
  }

  private buildSolid(
    x: Solid,
    P: PlanPalette,
    mode: Mode,
    tk: string,
    std: (o: THREE.MeshStandardMaterialParameters) => THREE.MeshStandardMaterial,
    soilMat: (covered?: boolean, ghost?: boolean) => THREE.Material,
    glassMat: () => THREE.Material,
    add: (o: THREE.Object3D, pick?: PickMeta) => THREE.Object3D,
  ): void {
    const pick: PickMeta = { kind: 'feature', id: x.id, name: x.name };
    const ghostAlpha = x.nextDoor ? 0.42 : x.toMake ? 0.58 : 1;
    const isGhost = ghostAlpha < 1;
    const ghostOpts = isGhost ? { transparent: true, opacity: ghostAlpha } : {};

    const addMesh = (geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], shadow = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = shadow && !x.nextDoor;
      m.receiveShadow = true;
      add(m, pick);
      return m;
    };

    const timberTex = () =>
      this.texture(`${tk}:timber`, () => createMaquetteTexture('timber', P, mode, EDGING_TILE_MM.timber * M));
    const timberMat = (tint = 0) =>
      std({ map: timberTex(), ...(tint ? { color: tint } : {}), roughness: 0.86, ...ghostOpts });

    if (x.support) {
      addMesh(buildSupportGeometry(x), std({ color: mode === 'dark' ? '#927350' : '#a88055', roughness: 0.84, ...ghostOpts }));
      return;
    }

    switch (x.kind) {
      case 'bed': {
        const g = buildBedGeometry(x);
        if (g.rim) {
          const edgingKind = x.edging ?? 'timber';
          const rimTex = this.texture(`${tk}:${edgingKind}`, () =>
            createMaquetteTexture(edgingKind, P, mode, EDGING_TILE_MM[edgingKind] * M),
          );
          addMesh(g.rim, std({ map: rimTex, roughness: edgingKind === 'timber' ? 0.84 : 0.9, ...ghostOpts }));
        }
        if (g.posts) {
          addMesh(g.posts, std({ color: mode === 'dark' ? '#6d5034' : '#8a623c', roughness: 0.86, ...ghostOpts }));
        }
        addMesh(g.soil, soilMat(x.covered, isGhost), !!x.edging && !x.toMake);
        return;
      }
      case 'pot': {
        const g = buildPotGeometry(x);
        const terra = std({ color: mode === 'dark' ? '#9d5636' : '#c77346', roughness: 0.78, ...ghostOpts });
        addMesh(g.body, terra, true);
        addMesh(g.soil, soilMat(x.covered, isGhost), false);
        return;
      }
      case 'planter': {
        const g = buildPlanterGeometry(x);
        addMesh(g.body, std({ color: mode === 'dark' ? '#585046' : '#6e6054', roughness: 0.86, ...ghostOpts }), true);
        addMesh(g.soil, soilMat(x.covered, isGhost), false);
        return;
      }
      case 'cold-frame': {
        const g = buildColdFrameGeometry(x);
        addMesh(g.box, timberMat(), true);
        addMesh(g.frame, std({ color: mode === 'dark' ? '#9a7b58' : '#b28c61', roughness: 0.8, ...ghostOpts }), true);
        addMesh(g.lid, glassMat(), false);
        return;
      }
      case 'greenhouse': {
        const g = buildGreenhouseGeometry(x);
        const baseMat = std({ color: mode === 'dark' ? '#565048' : '#b9ad99', roughness: 0.9, ...ghostOpts });
        const frameMat = std({ color: mode === 'dark' ? '#d0d3cf' : '#f4f1ea', roughness: 0.6, metalness: 0.08, ...ghostOpts });
        addMesh(g.base, baseMat, true);
        addMesh(g.frame, frameMat, true);
        addMesh(g.glass, glassMat(), false);
        return;
      }
      case 'building': {
        const wallCol = mode === 'dark' ? '#5f5242' : P.building;
        const eavesH = x.roof ? x.roof.eavesMm : x.heightMm;
        addMesh(buildPrismGeometry(x.polygon, eavesH, 0, true), std({ color: wallCol, roughness: 0.88, ...ghostOpts }));
        if (x.roof) {
          addMesh(
            buildRoofGeometry(x),
            std({ color: mode === 'dark' ? '#4c4c53' : '#6e5f56', roughness: 0.82, side: THREE.DoubleSide, ...ghostOpts }),
          );
        }
        return;
      }
      case 'compost': {
        const g = buildCompostGeometry(x);
        addMesh(g.frame, timberMat());
        addMesh(g.fill, std({ color: '#4d3a2c', roughness: 0.98, ...ghostOpts }), false);
        return;
      }
      case 'fence': {
        const g = buildFenceGeometry(x);
        addMesh(g.panels, timberMat());
        addMesh(g.posts, std({ color: mode === 'dark' ? '#6d5034' : '#855f3b', roughness: 0.88, ...ghostOpts }));
        return;
      }
      case 'wall': {
        const g = buildWallGeometry(x);
        const brickTex = this.texture(`${tk}:brick`, () =>
          createMaquetteTexture('brick', P, mode, EDGING_TILE_MM.brick * M),
        );
        addMesh(g.body, std({ map: brickTex, roughness: 0.92, ...ghostOpts }));
        addMesh(g.coping, std({ color: mode === 'dark' ? '#7a756b' : '#ccc2b2', roughness: 0.86, ...ghostOpts }));
        return;
      }
      case 'hedge': {
        const col = x.bare ? (mode === 'dark' ? '#6a5b44' : '#8c7758') : mode === 'dark' ? '#4a693f' : '#587f47';
        const hedgeTex = this.texture(`${tk}:hedge:${col}`, () =>
          createMaquetteTexture('hedge', P, mode, 0.7, { color: col }),
        );
        addMesh(buildHedgeGeometry(x), std({ map: hedgeTex, roughness: 0.94, ...ghostOpts }));
        return;
      }
      default:
        addMesh(buildPrismGeometry(x.polygon, x.heightMm, 0, true), std({ color: materialColour('paving', P, mode), roughness: 0.9, ...ghostOpts }));
    }
  }

  private buildTree(
    t: Tree3,
    std: (o: THREE.MeshStandardMaterialParameters) => THREE.MeshStandardMaterial,
    add: (o: THREE.Object3D, pick?: PickMeta) => THREE.Object3D,
  ): void {
    const geo = buildTreeGeometry(t);
    const fade = t.ghost ? 0.38 : t.nextDoor ? 0.45 : 1;
    const mat = std({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0,
      ...(fade < 1 ? { transparent: true, opacity: fade, depthWrite: false } : {}),
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(v3(t.centre[0], t.centre[1], t.baseMm ?? 0));
    mesh.castShadow = fade === 1;
    mesh.receiveShadow = true;
    const pick: PickMeta = {
      kind: t.plantingId ? 'planting' : 'tree',
      id: t.plantingId ?? t.id,
      name: t.plantingId ? (this.names[t.plantingId] ?? t.name) : t.name,
    };
    add(mesh, pick);
  }

  private buildPlantGroup(g: PlantGroup): void {
    const geo = buildPlantGeometry(g.art, g.look, g.spreadMm, g.heightMm, hashString(g.plantId));
    const ghost = !!g.look.ghost;
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0,
      ...(ghost ? { transparent: true, opacity: 0.38, depthWrite: false } : {}),
    });
    const n = g.spots.length;
    const inst = new THREE.InstancedMesh(geo, mat, n);
    const matrix = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const baseW = Math.max(0.03, g.spreadMm * M);
    const baseH = Math.max(0.035, g.heightMm * M);

    g.spots.forEach((s, i) => {
      q.setFromAxisAngle(up, s.turn);
      const sx = (s.spreadMm * M) / baseW;
      const sy = (s.heightMm * M) / baseH;
      matrix.compose(v3(s.x, s.y, s.baseMm), q, new THREE.Vector3(sx, sy, sx));
      inst.setMatrixAt(i, matrix);
    });
    inst.castShadow = !ghost;
    inst.receiveShadow = true;
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    inst.userData.pick = { kind: 'planting', plantingIds: g.spots.map((s) => s.plantingId) } satisfies PickMeta;
    this.world.add(inst);
  }

  private buildSketches(s: Scene3, P: PlanPalette, mode: Mode, lift: number, add: (o: THREE.Object3D, pick?: PickMeta) => THREE.Object3D): void {
    for (const k of s.sketches) {
      const colour = k.colour === 'ink' ? P.label : SKETCH_INK[mode][k.colour];
      if (k.kind === 'text') {
        const text = k.text;
        if (!text || !k.points[0]) continue;
        const px = 48;
        const tex = this.texture(`sketch:${colour}:${text}`, () => {
          const c = document.createElement('canvas');
          const ctx = c.getContext('2d')!;
          ctx.font = `600 ${px}px system-ui, sans-serif`;
          c.width = Math.ceil(ctx.measureText(text).width) + 16;
          c.height = px + 16;
          ctx.font = `600 ${px}px system-ui, sans-serif`;
          ctx.fillStyle = colour;
          ctx.textBaseline = 'middle';
          ctx.fillText(text, 8, c.height / 2);
          const t = new THREE.CanvasTexture(c);
          t.colorSpace = THREE.SRGBColorSpace;
          return t;
        });
        const img = tex.image as HTMLCanvasElement;
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false }));
        const h = Math.max(0.14, (k.widthMm / 1000) * (img.height / px));
        sprite.scale.set((h * img.width) / img.height, h, 1);
        sprite.position.copy(v3(k.points[0][0], k.points[0][1], 320));
        add(sprite);
        continue;
      }
      if (k.points.length < 2) continue;
      const highlighter = k.kind === 'highlighter';
      const mat = new THREE.MeshBasicMaterial({
        color: colour,
        side: THREE.DoubleSide,
        transparent: highlighter,
        opacity: highlighter ? 0.38 : 1,
        depthWrite: !highlighter,
        polygonOffset: true,
        polygonOffsetFactor: -40,
        polygonOffsetUnits: -160,
      });
      const width = Math.max(30, k.widthMm);
      add(new THREE.Mesh(buildRibbonGeometry(k.points, width, lift), mat));
      if (k.kind === 'arrow') {
        const [a, b] = [k.points[k.points.length - 2]!, k.points[k.points.length - 1]!];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const [ux, uy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
        const size = Math.max(250, width * 5);
        const back: Point = [b[0] - ux * size, b[1] - uy * size];
        const tri = [b, [back[0] - uy * size * 0.5, back[1] + ux * size * 0.5] as Point, [back[0] + uy * size * 0.5, back[1] - ux * size * 0.5] as Point];
        add(new THREE.Mesh(buildFlatGeometry(tri, lift + 0.001), mat));
      }
    }
  }

  private light(s: Scene3, mode: Mode): void {
    const c = this.centre;
    if (!s.sun) {
      this.sun.visible = false;
      this.sky.intensity = mode === 'dark' ? 1.15 : 1.5;
      this.fill.intensity = 0.25;
      this.markDirty();
      return;
    }
    this.sun.visible = true;
    const [x, y, z] = s.sun.dir;
    const d = this.extent * 2.2;
    this.sun.position.set(c.x + x * d, z * d, c.z - y * d);
    this.sun.target.position.copy(c);
    this.sun.target.updateMatrixWorld();

    const up = Math.sin((s.sun.altitude * Math.PI) / 180);
    const skyBase = mode === 'dark' ? 1.45 - 0.5 * up : 1.85 - 0.72 * up;
    const even = (mode === 'dark' ? 2.5 : 3.2) / (skyBase + 2.2 * up);
    this.sun.intensity = 2.15 * even;
    this.sun.color.set(new THREE.Color('#ffdca8').lerp(new THREE.Color('#fff9ee'), Math.min(1, up * 1.5)));
    this.sky.intensity = skyBase * even;
    this.fill.intensity = mode === 'dark' ? 0.22 : 0.34;

    const cam = this.sun.shadow.camera as THREE.OrthographicCamera;
    const half = this.extent * 0.85 + 3;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = 0.5;
    cam.far = d * 2.6;
    cam.updateProjectionMatrix();
    this.markDirty();
  }

  private clampTarget(target: THREE.Vector3, camPos: THREE.Vector3): void {
    const x = Math.min(this.bounds.maxX + EDGE, Math.max(this.bounds.minX - EDGE, target.x));
    const z = Math.min(this.bounds.maxZ + EDGE, Math.max(this.bounds.minZ - EDGE, target.z));
    const y = Math.min(2, Math.max(0, target.y));
    if (x === target.x && y === target.y && z === target.z) return;
    const dx = x - target.x;
    const dy = y - target.y;
    const dz = z - target.z;
    target.set(x, y, z);
    camPos.x += dx;
    camPos.y += dy;
    camPos.z += dz;
  }

  get mode(): CameraMode {
    return this.cameraMode;
  }

  get walkSpot(): WalkSpot | null {
    const w = this.walking;
    const turn = Math.PI * 2;
    return w ? { at: [Math.round(w.at[0]), Math.round(w.at[1])], heading: ((w.heading % turn) + turn) % turn } : null;
  }

  setCameraMode(next: CameraMode, walkFrom?: WalkSpot | null): void {
    if (next === this.cameraMode && next !== 'walk') return;
    const prevTarget =
      this.cameraMode === 'top' ? this.topControls.target.clone() : this.isoControls.target.clone();
    this.glide = null;
    this.move = { forward: 0, strafe: 0, turn: 0 };

    this.cameraMode = next;
    this.isoControls.enabled = next === 'iso' && !this.interactionLocked;
    this.topControls.enabled = next === 'top' && !this.interactionLocked;
    this.topGrid.visible = next === 'top';
    this.scene.fog = next === 'top' ? null : this.fog;

    if (next === 'walk') {
      if (!this.last) return;
      const start = walkStart(this.last.s, this.obstacles, walkFrom);
      this.walking = { at: start.at, heading: start.heading, pitch: -0.1, target: null };
      this.placeEye();
      return;
    }

    this.walking = null;
    if (next === 'top') {
      this.updateTopFrustum();
      this.topControls.target.set(prevTarget.x, 0, prevTarget.z);
      this.topCam.position.set(prevTarget.x, Math.max(20, this.extent * 3), prevTarget.z);
      this.topCam.lookAt(this.topControls.target);
      this.topControls.update();
    } else {
      const dist = Math.max(5.5, this.focusExtent * 2.15);
      this.isoControls.target.set(prevTarget.x, 0, prevTarget.z);
      this.isoCam.position.set(prevTarget.x + dist * 0.52, dist * 0.68, prevTarget.z + dist * 0.72);
      this.isoControls.update();
    }
    this.markDirty();
  }

  /** Resets camera framing cleanly for the active mode. */
  fitGarden(walkFrom?: WalkSpot | null): void {
    this.glide = null;
    const c = this.focusCentre;
    if (this.cameraMode === 'walk') {
      if (!this.last) return;
      const start = walkStart(this.last.s, this.obstacles, walkFrom);
      this.walking = { at: start.at, heading: start.heading, pitch: -0.1, target: null };
      this.placeEye();
      return;
    }
    if (this.cameraMode === 'top') {
      this.updateTopFrustum();
      this.topCam.zoom = 1;
      this.topCam.updateProjectionMatrix();
      this.topControls.target.set(c.x, 0, c.z);
      this.topCam.position.set(c.x, Math.max(20, this.extent * 3), c.z);
      this.topCam.lookAt(this.topControls.target);
      this.topControls.update();
      this.markDirty();
      return;
    }
    // Flattering 3/4 warm architectural maquette angle (~34° azimuth, ~36° elevation)
    const aspectScale = this.isoCam.aspect < 1 ? 1 / Math.max(0.45, this.isoCam.aspect) ** 0.72 : 1;
    const dist = Math.max(5.5, this.focusExtent * 2.1 * aspectScale);
    this.isoControls.target.copy(c);
    this.isoCam.position.set(c.x + dist * 0.54, dist * 0.68, c.z + dist * 0.76);
    this.isoControls.update();
    this.markDirty();
  }

  setMove(forward: number, strafe: number, turn: number): void {
    this.move = { forward, strafe, turn };
    if (this.walking && (forward || strafe || turn)) {
      this.walking.target = null;
      this.wake();
    }
  }

  look(dx: number, dy: number): void {
    const w = this.walking;
    if (!w) return;
    w.heading += dx * 0.004;
    w.pitch = Math.max(-1.05, Math.min(0.85, w.pitch + dy * 0.004));
    this.placeEye();
  }

  private placeEye(): void {
    const w = this.walking;
    if (!w) return;
    const eye = v3(w.at[0], w.at[1], EYE_MM);
    this.walkCam.position.copy(eye);
    const dir = new THREE.Vector3(
      Math.cos(w.heading) * Math.cos(w.pitch),
      Math.sin(w.pitch),
      -Math.sin(w.heading) * Math.cos(w.pitch),
    );
    this.walkCam.lookAt(eye.add(dir));
    this.markDirty();
  }

  private stepWalk(dt: number): void {
    const w = this.walking;
    if (this.cameraMode !== 'walk' || !w || !this.last || !dt) return;
    const { forward, strafe, turn } = this.move;
    if (turn) w.heading -= turn * 1.6 * dt;
    let to: Point | null = null;
    const [fx, fy] = [Math.cos(w.heading), Math.sin(w.heading)];
    if (forward || strafe) {
      const d = PACE_MM * dt;
      to = [w.at[0] + (fx * forward + fy * strafe) * d, w.at[1] + (fy * forward - fx * strafe) * d];
    } else if (w.target) {
      const [dx, dy] = [w.target[0] - w.at[0], w.target[1] - w.at[1]];
      const dist = Math.hypot(dx, dy);
      if (dist < BODY_MM / 5) w.target = null;
      else {
        const k = Math.min(1, (PACE_MM * 1.5 * dt) / dist);
        to = [w.at[0] + dx * k, w.at[1] + dy * k];
        let diff = Math.atan2(dy, dx) - w.heading;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        w.heading += diff * Math.min(1, dt * 5);
      }
    }
    if (to) {
      const next = step(this.last.s, this.obstacles, w.at, to);
      if (next[0] === w.at[0] && next[1] === w.at[1]) w.target = null;
      w.at = next;
    }
    if (turn || to) this.placeEye();
  }

  private raycast(clientX: number, clientY: number): THREE.Intersection[] {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.activeCamera());
    return ray.intersectObjects(this.world.children, true);
  }

  pickTarget(clientX: number, clientY: number): PickResult | null {
    for (const hit of this.raycast(clientX, clientY)) {
      let o: THREE.Object3D | null = hit.object;
      while (o && !o.userData.pick) o = o.parent;
      const meta = o?.userData.pick as PickMeta | undefined;
      if (!meta) continue;
      const worldMm: Point = [Math.round(hit.point.x / M), Math.round(-hit.point.z / M)];
      if (meta.plantingIds && hit.instanceId !== undefined) {
        const plantingId = meta.plantingIds[hit.instanceId];
        if (!plantingId) continue;
        return { kind: 'planting', plantingId, ...(this.names[plantingId] ? { name: this.names[plantingId] } : {}), worldMm };
      }
      return {
        kind: meta.kind,
        ...(meta.id ? { id: meta.id } : {}),
        ...(meta.name ? { name: meta.name } : {}),
        worldMm,
      };
    }
    return null;
  }

  walkTap(clientX: number, clientY: number): string | null {
    const w = this.walking;
    if (this.cameraMode !== 'walk' || !w || !this.last) return null;
    for (const hit of this.raycast(clientX, clientY)) {
      let o: THREE.Object3D | null = hit.object;
      while (o && !o.userData.pick) o = o.parent;
      const meta = o?.userData.pick as PickMeta | undefined;
      if (!meta) continue;
      if (meta.ground) {
        w.target = walkTowards(this.last.s, this.obstacles, w.at, [Math.round(hit.point.x / M), Math.round(-hit.point.z / M)]);
        this.wake();
        return null;
      }
      if (meta.plantingIds && hit.instanceId !== undefined) {
        const id = meta.plantingIds[hit.instanceId];
        if (id && this.names[id]) return this.names[id]!;
        continue;
      }
      if (meta.name) return meta.name;
    }
    return null;
  }

  goTo(clientX: number, clientY: number): boolean {
    if (this.cameraMode === 'walk') return false;
    const hit = this.raycast(clientX, clientY)[0];
    if (!hit) return false;
    const toTarget = new THREE.Vector3(
      Math.min(this.bounds.maxX + EDGE, Math.max(this.bounds.minX - EDGE, hit.point.x)),
      this.cameraMode === 'top' ? 0 : Math.min(1.5, Math.max(0, hit.point.y)),
      Math.min(this.bounds.maxZ + EDGE, Math.max(this.bounds.minZ - EDGE, hit.point.z)),
    );
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (this.cameraMode === 'top') {
      const toPos = new THREE.Vector3(toTarget.x, this.topCam.position.y, toTarget.z);
      const toZoom = Math.min(6, Math.max(this.topCam.zoom, 1.8));
      if (reduced) {
        this.topControls.target.copy(toTarget);
        this.topCam.position.copy(toPos);
        this.topCam.zoom = toZoom;
        this.topCam.updateProjectionMatrix();
        this.topControls.update();
        this.markDirty();
        return true;
      }
      this.glide = {
        fromPos: this.topCam.position.clone(),
        fromTarget: this.topControls.target.clone(),
        toPos,
        toTarget,
        fromZoom: this.topCam.zoom,
        toZoom,
        start: performance.now(),
      };
      this.wake();
      return true;
    }

    const offset = this.isoCam.position.clone().sub(this.isoControls.target);
    const near = Math.max(3.5, Math.min(9, this.extent * 0.55));
    if (offset.length() > near) offset.setLength(near);
    const toPos = toTarget.clone().add(offset);
    toPos.y = Math.max(toPos.y, 0.5);
    if (reduced) {
      this.isoControls.target.copy(toTarget);
      this.isoCam.position.copy(toPos);
      this.isoControls.update();
      this.markDirty();
      return true;
    }
    this.glide = {
      fromPos: this.isoCam.position.clone(),
      fromTarget: this.isoControls.target.clone(),
      toPos,
      toTarget,
      start: performance.now(),
    };
    this.wake();
    return true;
  }

  private stepGlide(now: number): void {
    const g = this.glide;
    if (!g) return;
    const k = Math.min(1, (now - g.start) / 420);
    const ease = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    if (this.cameraMode === 'top') {
      this.topCam.position.lerpVectors(g.fromPos, g.toPos, ease);
      this.topControls.target.lerpVectors(g.fromTarget, g.toTarget, ease);
      if (g.fromZoom !== undefined && g.toZoom !== undefined) {
        this.topCam.zoom = g.fromZoom + (g.toZoom - g.fromZoom) * ease;
        this.topCam.updateProjectionMatrix();
      }
      this.topControls.update();
    } else {
      this.isoCam.position.lerpVectors(g.fromPos, g.toPos, ease);
      this.isoControls.target.lerpVectors(g.fromTarget, g.toTarget, ease);
      this.isoControls.update();
    }
    this.dirty = true;
    if (k >= 1) this.glide = null;
  }

  setOnCameraChange(cb: (() => void) | null): void {
    this.onCameraChange = cb;
  }

  /** Locks/unlocks camera orbit and pan while dragging a feature or handle. */
  setInteractionLocked(locked: boolean): void {
    this.interactionLocked = locked;
    this.isoControls.enabled = this.cameraMode === 'iso' && !locked;
    this.topControls.enabled = this.cameraMode === 'top' && !locked;
  }

  viewCenterMm(): Point {
    const t = this.cameraMode === 'top' ? this.topControls.target : this.isoControls.target;
    return [Math.round(t.x / M), Math.round(-t.z / M)];
  }

  /** Intersects the active camera ray with a horizontal ground plane at `planeZMm`. */
  screenToGroundMm(clientX: number, clientY: number, planeZMm = 0): Point | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.activeCamera());
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeZMm * M);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(plane, hit)) return null;
    return [Math.round(hit.x / M), Math.round(-hit.z / M)];
  }

  /** Projects a garden point (mm) into canvas-relative CSS pixels for floating overlays. */
  projectWorld(p: Point, zMm = 0): { x: number; y: number } | null {
    const w = this.viewportW;
    const h = this.viewportH;
    if (w < 2 || h < 2) return null;
    const cam = this.activeCamera();
    cam.updateMatrixWorld();
    const vec = v3(p[0], p[1], zMm).project(cam);
    if (vec.z < -1 || vec.z > 1) return null;
    return { x: ((vec.x + 1) / 2) * w, y: ((-vec.y + 1) / 2) * h };
  }

  /** Raycasts interactive handles first so corners/rotate/radius grab cleanly before terrain. */
  pickHandle(clientX: number, clientY: number): Handle | null {
    if (!this.handleMeshes.length || this.cameraMode === 'walk') return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.activeCamera());
    const hits = ray.intersectObjects(this.handleMeshes.map((h) => h.mesh), false);
    if (!hits.length) return null;
    const hitObj = hits[0]!.object;
    return this.handleMeshes.find((h) => h.mesh === hitObj)?.handle ?? null;
  }

  /** Draws selection outline, interactive 3D handles, and live magnetic guide lines. */
  setSelectionOverlay(
    g: Garden,
    target: Target | null,
    handles: Handle[],
    guides: GuideLine[],
    opts: { locked?: boolean; touch?: boolean; hoverHandleId?: string | null } = {},
  ): void {
    this.disposeGroup(this.overlayGroup);
    this.handleMeshes = [];
    if (this.cameraMode === 'walk') {
      this.markDirty();
      return;
    }

    const accent = new THREE.Color(this.selectionColor);

    const addLoop = (pts: Point[], zMm: number, color: THREE.Color, closed = true) => {
      if (pts.length < 2) return;
      const verts = (closed ? [...pts, pts[0]!] : pts).map((p) => v3(p[0], p[1], zMm));
      const geo = new THREE.BufferGeometry().setFromPoints(verts);
      const mat = new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 });
      const line = new THREE.Line(geo, mat);
      line.renderOrder = 40;
      this.overlayGroup.add(line);
    };

    if (target?.type === 'boundary' && g.boundary.length >= 3) {
      addLoop(g.boundary, 40, accent, true);
    } else if (target?.type === 'feature') {
      const f = g.features.find((x) => x.id === target.id);
      if (f) {
        const z = Math.max(40, solidHeight(f) + 25);
        if (f.footprint.length >= 3) addLoop(f.footprint, z, accent, true);
        // Subtle base footprint ring too so raised shapes read crisply in isometric
        if (z > 100 && f.footprint.length >= 3) addLoop(f.footprint, 20, accent, true);
      }
    } else if (target?.type === 'planting') {
      const pl = g.plantings.find((p) => p.id === target.id);
      if (pl) {
        const ring = new THREE.RingGeometry(0.18, 0.24, 24).rotateX(-Math.PI / 2);
        const bed = g.features.find((f) => f.id === pl.featureId);
        const baseZ = bed ? Math.max(0, solidHeight(bed) - 20) : 0;
        const m = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color: accent, depthTest: false, transparent: true, opacity: 0.9 }));
        m.position.copy(v3(pl.x, pl.y, baseZ + 25));
        m.renderOrder = 40;
        this.overlayGroup.add(m);
      }
    }

    // Magnetic alignment guides
    for (const guide of guides) {
      const a: Point = guide.axis === 'x' ? [guide.atMm, guide.fromMm] : [guide.fromMm, guide.atMm];
      const b: Point = guide.axis === 'x' ? [guide.atMm, guide.toMm] : [guide.toMm, guide.atMm];
      const geo = new THREE.BufferGeometry().setFromPoints([v3(a[0], a[1], 30), v3(b[0], b[1], 30)]);
      const mat = new THREE.LineDashedMaterial({ color: accent, dashSize: 0.25, gapSize: 0.14, depthTest: false, transparent: true, opacity: 0.9 });
      const line = new THREE.Line(geo, mat);
      line.computeLineDistances();
      line.renderOrder = 42;
      this.overlayGroup.add(line);
    }

    // Interactive handles (omitted when layout is locked)
    if (!opts.locked && handles.length) {
      const baseR = Math.max(0.1, Math.min(0.22, this.focusExtent * (opts.touch ? 0.024 : 0.017)));
      for (const h of handles) {
        const isRotate = h.kind === 'rotate';
        const isHover = opts.hoverHandleId === h.id;
        const r = isRotate ? baseR * 0.95 : baseR * (isHover ? 1.25 : 1);
        const geo = new THREE.SphereGeometry(r, 14, 10);
        const mat = new THREE.MeshBasicMaterial({
          color: isRotate ? accent : isHover ? accent : '#fffaf0',
          depthTest: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.copy(v3(h.pos[0], h.pos[1], h.zMm));
        mesh.renderOrder = 46;
        this.overlayGroup.add(mesh);

        const rimGeo = new THREE.RingGeometry(r * 0.95, r * 1.32, 18).rotateX(-Math.PI / 2);
        const rimMat = new THREE.MeshBasicMaterial({ color: isRotate ? '#fffaf0' : accent, depthTest: false, side: THREE.DoubleSide });
        const rim = new THREE.Mesh(rimGeo, rimMat);
        rim.position.copy(v3(h.pos[0], h.pos[1], h.zMm));
        rim.renderOrder = 45;
        this.overlayGroup.add(rim);

        // Generous invisible hit sphere for easy grabbing
        const hitGeo = new THREE.SphereGeometry(r * (opts.touch ? 2.8 : 2.1), 8, 8);
        const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false });
        const hitMesh = new THREE.Mesh(hitGeo, hitMat);
        hitMesh.position.copy(mesh.position);
        this.overlayGroup.add(hitMesh);
        this.handleMeshes.push({ mesh: hitMesh, handle: h });
      }
    }

    this.markDirty();
  }

  /** Renders subtle translucent strip lane overlays on a focused bed's soil. */
  setBedZonesOverlay(
    bed: Feature | null,
    zones: { index: number; corners: Point[]; occupied: boolean; active: boolean }[],
  ): void {
    this.disposeGroup(this.bedZonesGroup);
    if (!bed || !zones.length || this.cameraMode === 'walk') {
      this.markDirty();
      return;
    }
    const zMm = Math.max(20, solidHeight(bed) - 18);
    const accent = new THREE.Color(this.selectionColor);
    const warmSage = new THREE.Color('#6a8f54');
    const soilTint = new THREE.Color('#c8a878');

    for (const z of zones) {
      if (z.corners.length < 3) continue;
      const shape = new THREE.Shape(z.corners.map(([px, py]) => new THREE.Vector2(px * M, py * M)));
      const geo = new THREE.ShapeGeometry(shape);
      geo.rotateX(-Math.PI / 2);
      geo.translate(0, zMm * M, 0);
      const fillMat = new THREE.MeshBasicMaterial({
        color: z.active ? accent : z.occupied ? warmSage : soilTint,
        transparent: true,
        opacity: z.active ? 0.34 : z.occupied ? 0.14 : 0.12,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, fillMat);
      mesh.renderOrder = 30;
      this.bedZonesGroup.add(mesh);

      const verts = [...z.corners, z.corners[0]!].map((p) => v3(p[0], p[1], zMm + 4));
      const lineGeo = new THREE.BufferGeometry().setFromPoints(verts);
      const lineMat = new THREE.LineBasicMaterial({
        color: z.active ? accent : '#fffaf0',
        transparent: true,
        opacity: z.active ? 0.95 : 0.55,
        depthTest: false,
      });
      const line = new THREE.Line(lineGeo, lineMat);
      line.renderOrder = 32;
      this.bedZonesGroup.add(line);
    }
    this.markDirty();
  }

  /** Renders or clears the optional ground-plane trace photo and calibration pins. */
  setTrace(image: HTMLImageElement | null, trace: Trace | null, calPoints: Point[] = []): void {
    this.disposeGroup(this.traceGroup);
    if (!image || !trace) {
      if (this.traceTexture) {
        this.traceTexture.dispose();
        this.traceTexture = null;
        this.traceImageRef = null;
      }
      this.markDirty();
      return;
    }
    if (this.traceImageRef !== image || !this.traceTexture) {
      this.traceTexture?.dispose();
      const tex = new THREE.Texture(image);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      this.traceTexture = tex;
      this.traceImageRef = image;
    }
    const aspect = image.naturalHeight / Math.max(1, image.naturalWidth);
    const w = trace.widthMm * M;
    const h = w * aspect;
    const geo = new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: this.traceTexture,
      transparent: true,
      opacity: Math.max(0.05, Math.min(1, trace.opacity)),
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -12,
      polygonOffsetUnits: -40,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(trace.x * M + w / 2, 0.012, -(trace.y * M + h / 2));
    mesh.renderOrder = 15;
    this.traceGroup.add(mesh);

    for (const p of calPoints) {
      const pin = new THREE.Mesh(
        new THREE.SphereGeometry(0.14, 12, 10),
        new THREE.MeshBasicMaterial({ color: this.selectionColor, depthTest: false }),
      );
      pin.position.copy(v3(p[0], p[1], 120));
      pin.renderOrder = 48;
      this.traceGroup.add(pin);
    }
    this.markDirty();
  }

  /** Renders or clears the optional sun-hours heatmap overlay on the ground plane. */
  setSunGrid(grid: SunGrid | null): void {
    if (grid === this.sunGridRef) return;
    this.sunGridRef = grid;
    this.disposeGroup(this.sunHoursGroup);
    if (this.sunTexture) {
      this.sunTexture.dispose();
      this.sunTexture = null;
    }
    if (!grid) {
      this.markDirty();
      return;
    }
    const c = document.createElement('canvas');
    c.width = grid.cols;
    c.height = grid.rows;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(grid.cols, grid.rows);
    for (let r = 0; r < grid.rows; r++) {
      for (let col = 0; col < grid.cols; col++) {
        const srcIdx = r * grid.cols + col;
        if (!grid.inside[srcIdx]) continue;
        const hrs = grid.hours[srcIdx]!;
        const t = Math.max(0, Math.min(1, hrs / 8));
        // Shade cool indigo -> dappled sage/amber -> full sun warm gold
        const rr = Math.round(t < 0.5 ? 70 + t * 2 * 160 : 230 + (t - 0.5) * 2 * 22);
        const gg = Math.round(t < 0.5 ? 88 + t * 2 * 104 : 192 + (t - 0.5) * 2 * 24);
        const bb = Math.round(t < 0.5 ? 148 - t * 2 * 70 : 78 - (t - 0.5) * 2 * 38);
        const dstRow = grid.rows - 1 - r;
        const off = (dstRow * grid.cols + col) * 4;
        img.data[off] = rr;
        img.data[off + 1] = gg;
        img.data[off + 2] = bb;
        img.data[off + 3] = 175;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.LinearFilter;
    this.sunTexture = tex;

    const w = grid.cols * grid.step * M;
    const h = grid.rows * grid.step * M;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -16, polygonOffsetUnits: -48 }),
    );
    mesh.position.set(grid.x0 * M + w / 2, 0.018, -(grid.y0 * M + h / 2));
    mesh.renderOrder = 22;
    this.sunHoursGroup.add(mesh);
    this.markDirty();
  }

  /** Smoothly glides the active camera to frame a set of garden points (mm). */
  focusPoints(pts: Point[]): void {
    if (!pts.length || this.cameraMode === 'walk') return;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const cx = ((Math.min(...xs) + Math.max(...xs)) / 2) * M;
    const cz = -((Math.min(...ys) + Math.max(...ys)) / 2) * M;
    const span = Math.max(1.8, (Math.max(...xs) - Math.min(...xs)) * M, (Math.max(...ys) - Math.min(...ys)) * M);
    const toTarget = new THREE.Vector3(cx, 0, cz);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (this.cameraMode === 'top') {
      const toPos = new THREE.Vector3(cx, this.topCam.position.y, cz);
      const halfH = Math.max(3, this.focusExtent * 0.68);
      const toZoom = Math.max(0.5, Math.min(8, (halfH * 1.35) / span));
      if (reduced) {
        this.topControls.target.copy(toTarget);
        this.topCam.position.copy(toPos);
        this.topCam.zoom = toZoom;
        this.topCam.updateProjectionMatrix();
        this.topControls.update();
        this.markDirty();
        return;
      }
      this.glide = {
        fromPos: this.topCam.position.clone(),
        fromTarget: this.topControls.target.clone(),
        toPos,
        toTarget,
        fromZoom: this.topCam.zoom,
        toZoom,
        start: performance.now(),
      };
      this.wake();
      return;
    }

    const offset = this.isoCam.position.clone().sub(this.isoControls.target);
    offset.setLength(Math.max(4, Math.min(18, span * 2.4)));
    const toPos = toTarget.clone().add(offset);
    toPos.y = Math.max(1.2, toPos.y);
    if (reduced) {
      this.isoControls.target.copy(toTarget);
      this.isoCam.position.copy(toPos);
      this.isoControls.update();
      this.markDirty();
      return;
    }
    this.glide = {
      fromPos: this.isoCam.position.clone(),
      fromTarget: this.isoControls.target.clone(),
      toPos,
      toTarget,
      start: performance.now(),
    };
    this.wake();
  }

  picture(): Promise<Blob | null> {
    this.renderer.render(this.scene, this.activeCamera());
    return new Promise((done) => this.renderer.domElement.toBlob(done, 'image/png'));
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.isoControls.dispose();
    this.topControls.dispose();
    this.disposeGroup(this.overlayGroup);
    this.disposeGroup(this.bedZonesGroup);
    this.disposeGroup(this.traceGroup);
    this.disposeGroup(this.sunHoursGroup);
    this.traceTexture?.dispose();
    this.sunTexture?.dispose();
    this.clear();
    this.renderer.dispose();
  }
}

// Warm architectural / storybook maquette structure builders and 256×256
// procedural matte textures for the unified planner.
//
// Geometry functions are pure Three.js (no WebGL required) so tests verify
// every bed, pot, greenhouse, wall, fence, and roof without a browser.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { seeded, shadeHex } from '../art/plants';
import { EDGING_WIDTH_MM, materialColour, mix } from '../canvas/materials';
import { pointInPolygon, polygonArea, signedArea } from '../geometry/polygon';
import { rectInfo } from '../model/features';
import type { Material, Point } from '../model/types';
import type { Mode, PlanPalette } from '../theme/looks';
import type { Solid } from '../three/scene';

export const M = 1 / 1000;

/** Garden mm (x east/right, y up plan, z up) to Three.js metres (y up, z towards viewer). */
export const v3 = (x: number, y: number, z = 0) => new THREE.Vector3(x * M, z * M, -y * M);

/** 2D garden outline (mm) as a Three.js Shape (metres, xy matching XZ after rotateX(-PI/2)). */
export function shapeOf(poly: Point[]): THREE.Shape {
  return new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(x * M, y * M)));
}

function normalizePart(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  if (g.hasAttribute('uv')) g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}

function mergeSimple(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (!parts.length) return new THREE.BufferGeometry();
  const norm = parts.map(normalizePart);
  if (norm.length === 1) return norm[0]!;
  const out = mergeGeometries(norm, false);
  for (const p of norm) p.dispose();
  if (!out) throw new Error('Failed to merge structure geometry.');
  return out;
}

/**
 * Computes an inward-offset polygon (in mm) handling both CW and CCW winding.
 * Returns null if the polygon is too narrow or the offset self-intersects.
 */
export function insetPolygon(poly: Point[], insetMm: number): Point[] | null {
  const n = poly.length;
  if (n < 3 || insetMm <= 0) return null;
  const outerArea = signedArea(poly);
  const absOuter = Math.abs(outerArea);
  if (absOuter < 100) return null;
  const ccw = outerArea > 0;
  const maxMiter = insetMm * 2.2;
  const out: Point[] = [];

  for (let i = 0; i < n; i++) {
    const prev = poly[(i - 1 + n) % n]!;
    const curr = poly[i]!;
    const next = poly[(i + 1) % n]!;

    const e1x = curr[0] - prev[0];
    const e1y = curr[1] - prev[1];
    const l1 = Math.hypot(e1x, e1y);
    const e2x = next[0] - curr[0];
    const e2y = next[1] - curr[1];
    const l2 = Math.hypot(e2x, e2y);
    if (l1 < 1e-3 || l2 < 1e-3) return null;

    // Inward normals
    const n1x = ccw ? -e1y / l1 : e1y / l1;
    const n1y = ccw ? e1x / l1 : -e1x / l1;
    const n2x = ccw ? -e2y / l2 : e2y / l2;
    const n2y = ccw ? e2x / l2 : -e2x / l2;

    const bx = n1x + n2x;
    const by = n1y + n2y;
    const bl = Math.hypot(bx, by);
    if (bl < 1e-3) {
      out.push([curr[0] + n1x * insetMm, curr[1] + n1y * insetMm]);
      continue;
    }
    const ux = bx / bl;
    const uy = by / bl;
    const dot = ux * n1x + uy * n1y;
    if (dot < 0.15) return null;
    const dist = Math.min(maxMiter, insetMm / dot);
    out.push([curr[0] + ux * dist, curr[1] + uy * dist]);
  }

  const innerArea = signedArea(out);
  if (Math.sign(innerArea) !== Math.sign(outerArea)) return null;
  if (Math.abs(innerArea) < absOuter * 0.18) return null;
  if (!out.every((p) => pointInPolygon(p, poly))) return null;
  return out;
}

export function buildFlatGeometry(poly: Point[], liftM: number): THREE.BufferGeometry {
  const g = new THREE.ShapeGeometry(shapeOf(poly));
  g.rotateX(-Math.PI / 2);
  g.translate(0, liftM, 0);
  return g;
}

export function buildPrismGeometry(poly: Point[], heightMm: number, fromMm = 0, bevel = false): THREE.BufferGeometry {
  const depth = Math.max(1, heightMm - fromMm) * M;
  const g = new THREE.ExtrudeGeometry(shapeOf(poly), {
    depth: bevel ? Math.max(0.005, depth - 0.008) : depth,
    bevelEnabled: bevel,
    bevelThickness: bevel ? 0.008 : 0,
    bevelSize: bevel ? 0.006 : 0,
    bevelSegments: bevel ? 2 : 0,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, fromMm * M + (bevel ? 0.004 : 0), 0);
  return g;
}

/** Raised bed with hollow beveled rim, recessed soil, and corner timber posts on rectangular beds. */
export function buildBedGeometry(x: Solid): { rim?: THREE.BufferGeometry; posts?: THREE.BufferGeometry; soil: THREE.BufferGeometry } {
  const h = Math.max(40, x.heightMm);
  if (!x.edging) {
    // Low unedged border: gentle beveled mound of soil.
    const mound = buildPrismGeometry(x.polygon, Math.min(80, h), 0, true);
    return { soil: mound };
  }
  const thickness = EDGING_WIDTH_MM[x.edging];
  const inner = insetPolygon(x.polygon, thickness);
  if (!inner) {
    return {
      rim: buildPrismGeometry(x.polygon, h, 0, true),
      soil: buildFlatGeometry(x.polygon, Math.max(0.01, (h - 20) * M)),
    };
  }
  const outerShape = shapeOf(x.polygon);
  const hole = new THREE.Path(inner.map(([px, py]) => new THREE.Vector2(px * M, py * M)));
  outerShape.holes.push(hole);
  const rim = new THREE.ExtrudeGeometry(outerShape, {
    depth: Math.max(0.02, h * M - 0.006),
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.005,
    bevelSegments: 2,
  });
  rim.rotateX(-Math.PI / 2);
  rim.translate(0, 0.003, 0);

  const soilDepth = Math.max(20, h - 35);
  const soil = buildPrismGeometry(inner, soilDepth, 0, false);

  let posts: THREE.BufferGeometry | undefined;
  const r = x.edging === 'timber' ? rectInfo(x.polygon) : null;
  if (r && r.w >= 400 && r.h >= 400) {
    const ux = Math.cos(r.angle);
    const uy = Math.sin(r.angle);
    const vx = -uy;
    const vy = ux;
    const hw = r.w / 2 - 22;
    const hh = r.h / 2 - 22;
    const ph = (h + 18) * M;
    const ps = 0.068;
    const list: THREE.BufferGeometry[] = [];
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const cx = r.cx + ux * sx * hw + vx * sy * hh;
        const cy = r.cy + uy * sx * hw + vy * sy * hh;
        const p = new THREE.BoxGeometry(ps, ph, ps);
        p.rotateY(r.angle);
        const pos = v3(cx, cy, (h + 18) / 2);
        p.translate(pos.x, pos.y, pos.z);
        list.push(p);
      }
    }
    posts = mergeSimple(list);
  }
  return { rim, soil, ...(posts ? { posts } : {}) };
}

/** Lathe-turned terracotta pot with foot ring, tapered body, rolled flared rim, and recessed soil disc. */
export function buildPotGeometry(x: Solid): { body: THREE.BufferGeometry; soil: THREE.BufferGeometry } {
  const c = x.circle ?? { centre: [0, 0] as Point, radiusMm: 200 };
  const r = Math.max(0.08, c.radiusMm * M);
  const h = Math.max(0.12, x.heightMm * M);
  const rimH = Math.min(0.075, h * 0.22);
  const wall = Math.max(0.012, r * 0.09);

  const profile: THREE.Vector2[] = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(r * 0.7, 0),
    new THREE.Vector2(r * 0.74, h * 0.05),
    new THREE.Vector2(r * 0.94, h - rimH),
    new THREE.Vector2(r * 1.03, h - rimH * 0.85),
    new THREE.Vector2(r * 1.05, h - rimH * 0.15),
    new THREE.Vector2(r * 1.0, h),
    new THREE.Vector2(r * 1.0 - wall, h),
    new THREE.Vector2(r * 0.94 - wall, h - rimH * 0.9),
    new THREE.Vector2(r * 0.68, h * 0.08),
    new THREE.Vector2(0, h * 0.08),
  ];
  const body = new THREE.LatheGeometry(profile, 28);
  const pos = v3(c.centre[0], c.centre[1], 0);
  body.translate(pos.x, 0, pos.z);

  const soil = new THREE.CircleGeometry(Math.max(0.04, r - wall * 0.95), 24);
  soil.rotateX(-Math.PI / 2);
  soil.translate(pos.x, Math.max(0.04, h - 0.03), pos.z);
  return { body, soil };
}

/** Hollow beveled planter box with recessed compost. */
export function buildPlanterGeometry(x: Solid): { body: THREE.BufferGeometry; soil: THREE.BufferGeometry } {
  const h = Math.max(80, x.heightMm);
  const inner = insetPolygon(x.polygon, 32);
  if (!inner) {
    return {
      body: buildPrismGeometry(x.polygon, h, 0, true),
      soil: buildFlatGeometry(x.polygon, Math.max(0.02, (h - 25) * M)),
    };
  }
  const outer = shapeOf(x.polygon);
  outer.holes.push(new THREE.Path(inner.map(([px, py]) => new THREE.Vector2(px * M, py * M))));
  const body = new THREE.ExtrudeGeometry(outer, {
    depth: Math.max(0.04, h * M - 0.008),
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.006,
    bevelSegments: 2,
  });
  body.rotateX(-Math.PI / 2);
  body.translate(0, 0.004, 0);
  const soil = buildPrismGeometry(inner, Math.max(20, h - 30), 0, false);
  return { body, soil };
}

/** Overhanging pitched roof panels with gables and a ridge cap. */
export function buildRoofGeometry(x: Solid): THREE.BufferGeometry {
  const r = x.roof!;
  const [a, b] = r.ridge;
  const overhang = r.halfSpan * 1.1;
  const off = (p: Point, k: number): Point => [p[0] + r.across[0] * overhang * k, p[1] + r.across[1] * overhang * k];
  const e = r.eavesMm;
  const h = x.heightMm;
  const A1 = v3(...off(a, 1), e);
  const B1 = v3(...off(b, 1), e);
  const A2 = v3(...off(a, -1), e);
  const B2 = v3(...off(b, -1), e);
  const RA = v3(a[0], a[1], h);
  const RB = v3(b[0], b[1], h);
  const tris = [A1, B1, RB, A1, RB, RA, B2, A2, RA, B2, RA, RB, A2, A1, RA, B1, B2, RB];
  const roof = new THREE.BufferGeometry().setFromPoints(tris);
  roof.computeVertexNormals();

  // Subtle ridge cap beam along the crest
  const dir = new THREE.Vector3().subVectors(RB, RA);
  const len = dir.length();
  const cap = new THREE.BoxGeometry(len + 0.04, 0.055, 0.085);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir.clone().normalize());
  const mid = RA.clone().add(RB).multiplyScalar(0.5);
  mid.y += 0.02;
  cap.applyMatrix4(new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)));
  return mergeSimple([roof, cap]);
}

function beam(a: THREE.Vector3, b: THREE.Vector3, thickness = 0.036): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = Math.max(1e-4, dir.length());
  const g = new THREE.BoxGeometry(thickness, len, thickness);
  g.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(a, q, new THREE.Vector3(1, 1, 1)));
  return g;
}

/** Greenhouse with dwarf base wall, 3D slender mullion frame, and translucent glazing. */
export function buildGreenhouseGeometry(x: Solid): { base: THREE.BufferGeometry; frame: THREE.BufferGeometry; glass: THREE.BufferGeometry } {
  const baseH = Math.min(350, x.heightMm * 0.2);
  const eavesH = x.roof ? x.roof.eavesMm : x.heightMm;
  const base = buildPrismGeometry(x.polygon, baseH, 0, true);
  const wallsGlass = buildPrismGeometry(x.polygon, eavesH, baseH, false);
  const glass = x.roof ? mergeSimple([wallsGlass, buildRoofGeometry(x)]) : wallsGlass;

  const bars: THREE.BufferGeometry[] = [];
  const poly = x.polygon;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const cornerBot = v3(a[0], a[1], baseH);
    const cornerTop = v3(a[0], a[1], eavesH);
    bars.push(beam(cornerBot, cornerTop, 0.042));
    const nextBot = v3(b[0], b[1], baseH);
    const nextTop = v3(b[0], b[1], eavesH);
    bars.push(beam(cornerBot, nextBot, 0.036));
    bars.push(beam(cornerTop, nextTop, 0.042));
    const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const bays = Math.max(1, Math.round(segLen / 650));
    for (let k = 1; k < bays; k++) {
      const t = k / bays;
      bars.push(beam(v3(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, baseH), v3(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, eavesH), 0.026));
    }
  }
  if (x.roof) {
    const [ra, rb] = x.roof.ridge;
    bars.push(beam(v3(ra[0], ra[1], x.heightMm), v3(rb[0], rb[1], x.heightMm), 0.045));
    const ridgeLen = Math.hypot(rb[0] - ra[0], rb[1] - ra[1]);
    const bays = Math.max(1, Math.round(ridgeLen / 650));
    for (let k = 0; k <= bays; k++) {
      const t = k / bays;
      const rx = ra[0] + (rb[0] - ra[0]) * t;
      const ry = ra[1] + (rb[1] - ra[1]) * t;
      const top = v3(rx, ry, x.heightMm);
      for (const s of [-1, 1]) {
        const e = v3(rx + x.roof.across[0] * x.roof.halfSpan * s, ry + x.roof.across[1] * x.roof.halfSpan * s, eavesH);
        bars.push(beam(top, e, 0.026));
      }
    }
  }
  return { base, frame: mergeSimple(bars), glass };
}

/** Cold frame: timber base box with subtly raised glass lid and perimeter frame. */
export function buildColdFrameGeometry(x: Solid): { box: THREE.BufferGeometry; lid: THREE.BufferGeometry; frame: THREE.BufferGeometry } {
  const h = Math.max(220, x.heightMm);
  const boxH = Math.min(260, h * 0.72);
  const inner = insetPolygon(x.polygon, 32);
  let box: THREE.BufferGeometry;
  if (inner) {
    const outer = shapeOf(x.polygon);
    outer.holes.push(new THREE.Path(inner.map(([px, py]) => new THREE.Vector2(px * M, py * M))));
    box = new THREE.ExtrudeGeometry(outer, { depth: boxH * M, bevelEnabled: false });
    box.rotateX(-Math.PI / 2);
  } else {
    box = buildPrismGeometry(x.polygon, boxH, 0, true);
  }
  const lid = buildFlatGeometry(x.polygon, h * M - 0.008);
  const bars: THREE.BufferGeometry[] = [];
  for (let i = 0; i < x.polygon.length; i++) {
    const a = x.polygon[i]!;
    const b = x.polygon[(i + 1) % x.polygon.length]!;
    bars.push(beam(v3(a[0], a[1], h - 8), v3(b[0], b[1], h - 8), 0.03));
  }
  return { box, lid, frame: mergeSimple(bars) };
}

/** Timber fence with vertical rails and slightly taller posts. */
export function buildFenceGeometry(x: Solid): { panels: THREE.BufferGeometry; posts: THREE.BufferGeometry } {
  const h = Math.max(400, x.heightMm);
  const panels = buildPrismGeometry(x.polygon, h - 30, 0, false);
  const postList: THREE.BufferGeometry[] = [];
  const src = x.line && x.line.length >= 2 ? x.line : x.polygon;
  const maxStep = 1800;
  for (let i = 0; i < src.length - (x.line ? 1 : 0); i++) {
    const a = src[i]!;
    const b = src[(i + 1) % src.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.round(len / maxStep));
    const endIdx = x.line && i === src.length - 2 ? steps : steps - 1;
    for (let k = 0; k <= endIdx; k++) {
      const t = k / steps;
      const p = v3(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (h + 40) / 2);
      const post = new THREE.BoxGeometry(0.095, (h + 40) * M, 0.095);
      post.translate(p.x, p.y, p.z);
      postList.push(post);
    }
  }
  if (!postList.length) {
    const post = new THREE.BoxGeometry(0.09, h * M, 0.09);
    postList.push(post);
  }
  return { panels, posts: mergeSimple(postList) };
}

/** Masonry wall topped with a slightly projecting stone coping course. */
export function buildWallGeometry(x: Solid): { body: THREE.BufferGeometry; coping: THREE.BufferGeometry } {
  const h = Math.max(300, x.heightMm);
  const capH = Math.min(75, h * 0.12);
  const body = buildPrismGeometry(x.polygon, h - capH, 0, false);
  const coping = buildPrismGeometry(x.polygon, h, h - capH, true);
  return { body, coping };
}

/** Softly beveled clipped hedge with gentle crown undulation. */
export function buildHedgeGeometry(x: Solid): THREE.BufferGeometry {
  const h = Math.max(300, x.heightMm);
  const g = new THREE.ExtrudeGeometry(shapeOf(x.polygon), {
    depth: Math.max(0.1, h * M - 0.05),
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.04,
    bevelSegments: 2,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, 0.02, 0);
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const py = pos.getY(i);
    if (py > h * M * 0.65) {
      const px = pos.getX(i);
      const pz = pos.getZ(i);
      pos.setY(i, py + Math.sin(px * 2.8) * Math.cos(pz * 2.6) * 0.025);
    }
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

/** Compost bin with wooden slatted sides and recessed dark compost. */
export function buildCompostGeometry(x: Solid): { frame: THREE.BufferGeometry; fill: THREE.BufferGeometry } {
  const h = Math.max(500, x.heightMm);
  const inner = insetPolygon(x.polygon, 45);
  if (!inner) {
    return {
      frame: buildPrismGeometry(x.polygon, h, 0, true),
      fill: buildFlatGeometry(x.polygon, (h - 90) * M),
    };
  }
  const outer = shapeOf(x.polygon);
  outer.holes.push(new THREE.Path(inner.map(([px, py]) => new THREE.Vector2(px * M, py * M))));
  const frame = new THREE.ExtrudeGeometry(outer, { depth: h * M, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.004, bevelSegments: 1 });
  frame.rotateX(-Math.PI / 2);
  const fill = buildPrismGeometry(inner, Math.max(80, h - 180), 0, false);
  return { frame, fill };
}

/** Open timber trellis, arch or obelisk merged into one geometry. */
export function buildSupportGeometry(x: Solid): THREE.BufferGeometry {
  const h = x.heightMm;
  const parts: THREE.BufferGeometry[] = [];
  const bar = (a: [number, number, number], b: [number, number, number], r = 18) => {
    const A = v3(a[0], a[1], a[2]);
    const B = v3(b[0], b[1], b[2]);
    const len = A.distanceTo(B);
    if (len <= 0) return;
    const m = new THREE.CylinderGeometry(r * M, r * M, len, 6);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
    m.applyMatrix4(new THREE.Matrix4().compose(A.clone().add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
    parts.push(m);
  };
  if (x.support === 'obelisk' && x.circle) {
    const [cx, cy] = x.circle.centre;
    const r = x.circle.radiusMm;
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      bar([cx + Math.cos(a) * r, cy + Math.sin(a) * r, 0], [cx, cy, h]);
    }
    for (const z of [h * 0.3, h * 0.6]) {
      const k = 1 - z / h;
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        const b = a + Math.PI / 2;
        bar([cx + Math.cos(a) * r * k, cy + Math.sin(a) * r * k, z], [cx + Math.cos(b) * r * k, cy + Math.sin(b) * r * k, z], 10);
      }
    }
    return mergeSimple(parts);
  }
  if (x.support === 'trellis' && x.line) {
    for (let i = 0; i + 1 < x.line.length; i++) {
      const [a, b] = [x.line[i]!, x.line[i + 1]!];
      bar([a[0], a[1], 0], [a[0], a[1], h], 30);
      bar([b[0], b[1], 0], [b[0], b[1], h], 30);
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(2, Math.round(len / 320));
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        bar([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 0], [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, h], 9);
      }
      for (let z = 320; z < h; z += 320) bar([a[0], a[1], z], [b[0], b[1], z], 9);
    }
    return mergeSimple(parts);
  }
  const pts = x.polygon;
  if (pts.length === 4) {
    const [a, b, c, d] = pts as [Point, Point, Point, Point];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]) >= Math.hypot(d[0] - a[0], d[1] - a[1]);
    const [p0, p1, q0, q1] = long ? [a, b, d, c] : [a, d, b, c];
    const span = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const leg = Math.max(h - span / 2, h * 0.6);
    for (const [s0, s1] of [
      [p0, p1],
      [q0, q1],
    ] as [Point, Point][]) {
      bar([s0[0], s0[1], 0], [s0[0], s0[1], leg], 25);
      bar([s1[0], s1[1], 0], [s1[0], s1[1], leg], 25);
      let prev: [number, number, number] = [s0[0], s0[1], leg];
      for (let k = 1; k <= 8; k++) {
        const t = k / 8;
        const z = leg + Math.sin(t * Math.PI) * (h - leg);
        const next: [number, number, number] = [s0[0] + (s1[0] - s0[0]) * t, s0[1] + (s1[1] - s0[1]) * t, z];
        bar(prev, next, 20);
        prev = next;
      }
    }
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      const z = t === 0 || t === 1 ? leg : leg + Math.sin(t * Math.PI) * (h - leg);
      bar([p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t, z], [q0[0] + (q1[0] - q0[0]) * t, q0[1] + (q1[1] - q0[1]) * t, z], 10);
    }
  }
  return mergeSimple(parts);
}

/** Subtle architectural maquette plinth edge under the garden boundary. */
export function buildPlinthGeometry(ground: Point[]): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shapeOf(ground), { depth: 0.08, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.015, bevelSegments: 1 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, -0.09, 0);
  return g;
}

/** A flat ribbon on the ground for sketch strokes and arrows. */
export function buildRibbonGeometry(pts: Point[], widthMm: number, liftM: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const half = widthMm / 2;
  pts.forEach((p, i) => {
    const a = pts[Math.max(0, i - 1)]!;
    const b = pts[Math.min(pts.length - 1, i + 1)]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = (-(b[1] - a[1]) / len) * half;
    const ny = ((b[0] - a[0]) / len) * half;
    for (const k of [1, -1]) {
      const v = v3(p[0] + nx * k, p[1] + ny * k);
      pos.push(v.x, liftM, v.z);
    }
    if (i) idx.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------- 256×256 procedural matte maquette textures ----------

const TEX_SIZE = 256;

const EDGING_COL: Record<Mode, Record<'timber' | 'brick' | 'stone', string>> = {
  light: { timber: '#b48758', brick: '#b26346', stone: '#b8b0a1' },
  dark: { timber: '#7c5d3e', brick: '#874834', stone: '#7a766d' },
};

export function drawMaquetteTile(
  ctx: CanvasRenderingContext2D,
  kind: Material | 'timber' | 'brick' | 'stone' | 'hedge',
  P: PlanPalette,
  mode: Mode,
  opts: { lawnTone?: number; frost?: number; color?: string } = {},
): void {
  const S = TEX_SIZE;
  const rnd = seeded(kind.length * 4999 + kind.charCodeAt(0) * 131);
  const paper = P.paper.startsWith('#') ? P.paper : '#f6f0e2';
  const base =
    opts.color ??
    (kind === 'timber' || kind === 'brick' || kind === 'stone'
      ? mix(EDGING_COL[mode][kind], paper, 0.08)
      : kind === 'hedge'
        ? mode === 'dark' ? '#4a693f' : '#587f47'
        : materialColour(kind, P, mode));

  // Normalize mix() rgb() output into hex
  const toHex = (c: string) => {
    if (c.startsWith('#')) return c;
    const m = c.match(/\d+/g);
    if (!m) return '#888888';
    return `#${m.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
  };
  const b = toHex(base);

  ctx.fillStyle = b;
  ctx.fillRect(0, 0, S, S);

  switch (kind) {
    case 'lawn': {
      // Soft mowed stripe + subtle organic blade stipple
      ctx.fillStyle = mode === 'dark' ? 'rgba(255,255,255,0.03)' : 'rgba(255,252,235,0.12)';
      ctx.fillRect(0, 0, S / 2, S);
      ctx.fillStyle = mode === 'dark' ? 'rgba(0,0,0,0.06)' : 'rgba(55,80,35,0.05)';
      ctx.fillRect(S / 2, 0, S / 2, S);
      for (let i = 0; i < 650; i++) {
        ctx.fillStyle = shadeHex(b, (rnd() - 0.5) * 0.14);
        const px = rnd() * S;
        const py = rnd() * S;
        ctx.fillRect(px, py, 1.5, 3 + rnd() * 4);
      }
      break;
    }
    case 'meadow': {
      for (let i = 0; i < 520; i++) {
        ctx.fillStyle = shadeHex(b, (rnd() - 0.5) * 0.22);
        ctx.fillRect(rnd() * S, rnd() * S, 2, 5 + rnd() * 6);
      }
      const flecks = ['#f8f3df', '#eed266', '#d682a4', '#9ab8dc'];
      for (let i = 0; i < 42; i++) {
        ctx.fillStyle = flecks[i % flecks.length]!;
        ctx.beginPath();
        ctx.arc(rnd() * S, rnd() * S, 1.8 + rnd() * 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'soil': {
      for (let i = 0; i < 700; i++) {
        ctx.fillStyle = shadeHex(b, (rnd() - 0.52) * 0.26);
        const r = 1.5 + rnd() * 3.8;
        ctx.beginPath();
        ctx.arc(rnd() * S, rnd() * S, r, 0, Math.PI * 2);
        ctx.fill();
      }
      // Faint fine organic grit
      ctx.fillStyle = shadeHex(b, 0.25);
      for (let i = 0; i < 90; i++) ctx.fillRect(rnd() * S, rnd() * S, 1.5, 1.5);
      break;
    }
    case 'paving': {
      const gap = 4;
      const rows = 2;
      const cols = 2;
      const cw = S / cols;
      const ch = S / rows;
      ctx.fillStyle = shadeHex(b, -0.22);
      ctx.fillRect(0, 0, S, S);
      for (let r = 0; r < rows; r++) {
        const shift = r % 2 ? cw / 2 : 0;
        for (let c = -1; c <= cols; c++) {
          const x = c * cw + shift + gap / 2;
          const y = r * ch + gap / 2;
          ctx.fillStyle = shadeHex(b, (rnd() - 0.45) * 0.1);
          ctx.fillRect(x, y, cw - gap, ch - gap);
        }
      }
      for (let i = 0; i < 220; i++) {
        ctx.fillStyle = shadeHex(b, (rnd() - 0.5) * 0.12);
        ctx.fillRect(rnd() * S, rnd() * S, 2, 2);
      }
      break;
    }
    case 'decking': {
      const boards = 8;
      const bh = S / boards;
      for (let i = 0; i < boards; i++) {
        const y = i * bh;
        ctx.fillStyle = shadeHex(b, (rnd() - 0.5) * 0.12);
        ctx.fillRect(0, y + 1, S, bh - 2.5);
        ctx.strokeStyle = shadeHex(b, -0.22);
        ctx.lineWidth = 1;
        ctx.globalAlpha = 0.28;
        for (let g = 0; g < 3; g++) {
          const gy = y + 4 + rnd() * (bh - 8);
          ctx.beginPath();
          ctx.moveTo(0, gy);
          ctx.bezierCurveTo(S * 0.35, gy + (rnd() - 0.5) * 4, S * 0.7, gy + (rnd() - 0.5) * 4, S, gy);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      break;
    }
    case 'gravel': {
      for (let i = 0; i < 650; i++) {
        ctx.fillStyle = shadeHex(b, (rnd() - 0.5) * 0.24);
        ctx.beginPath();
        ctx.ellipse(rnd() * S, rnd() * S, 2.5 + rnd() * 3.5, 2 + rnd() * 2.5, rnd() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'bark': {
      for (let i = 0; i < 420; i++) {
        ctx.save();
        ctx.translate(rnd() * S, rnd() * S);
        ctx.rotate(rnd() * Math.PI);
        ctx.fillStyle = shadeHex(b, (rnd() - 0.5) * 0.28);
        ctx.fillRect(-5, -2.2, 10 + rnd() * 8, 4 + rnd() * 3);
        ctx.restore();
      }
      break;
    }
    case 'cardboard': {
      ctx.strokeStyle = shadeHex(b, -0.14);
      ctx.lineWidth = 1.5;
      for (let y = 6; y < S; y += 12) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(S, y);
        ctx.stroke();
      }
      break;
    }
    case 'timber': {
      ctx.strokeStyle = shadeHex(b, -0.25);
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 20; i++) {
        const y = (i / 20) * S + rnd() * 4;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.bezierCurveTo(S / 3, y + (rnd() - 0.5) * 10, (2 * S) / 3, y + (rnd() - 0.5) * 10, S, y);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'brick': {
      const rows = 8;
      const rh = S / rows;
      const rw = S / 3;
      ctx.fillStyle = shadeHex(b, 0.24);
      ctx.fillRect(0, 0, S, S);
      for (let r = 0; r < rows; r++) {
        const ox = r % 2 ? rw / 2 : 0;
        for (let c = -1; c <= 3; c++) {
          ctx.fillStyle = shadeHex(b, (rnd() - 0.5) * 0.16);
          ctx.fillRect(c * rw + ox + 1.5, r * rh + 1.5, rw - 3, rh - 3);
        }
      }
      break;
    }
    case 'stone': {
      ctx.fillStyle = shadeHex(b, -0.28);
      ctx.fillRect(0, 0, S, S);
      for (let i = 0; i < 24; i++) {
        const x = (i % 4) * (S / 4) + S / 8 + (rnd() - 0.5) * 8;
        const y = Math.floor(i / 4) * (S / 6) + S / 12 + (rnd() - 0.5) * 8;
        ctx.fillStyle = shadeHex(b, (rnd() - 0.45) * 0.18);
        ctx.beginPath();
        ctx.ellipse(x, y, S / 8 - 3, S / 12 - 3, (rnd() - 0.5) * 0.25, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'hedge': {
      for (let i = 0; i < 160; i++) {
        const x = rnd() * S;
        const y = rnd() * S;
        const r = 7 + rnd() * 11;
        ctx.fillStyle = shadeHex(b, (rnd() - 0.44) * 0.24);
        for (const [dx, dy] of [[0, 0], [S, 0], [-S, 0], [0, S], [0, -S]] as const) {
          ctx.beginPath();
          ctx.arc(x + dx, y + dy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    }
  }

  // Seasonal lawn warmth/dryness
  if (kind === 'lawn' && opts.lawnTone) {
    const t = opts.lawnTone;
    ctx.fillStyle = t > 0 ? `rgba(82, 154, 54, ${Math.min(0.24, t * 0.18)})` : `rgba(196, 174, 114, ${Math.min(0.3, -t * 0.26)})`;
    ctx.fillRect(0, 0, S, S);
  }

  // Soft morning frost rime
  if (opts.frost && opts.frost > 0) {
    const fr = opts.frost;
    ctx.fillStyle = `rgba(238, 243, 246, ${0.52 * fr})`;
    ctx.fillRect(0, 0, S, S);
    ctx.fillStyle = `rgba(255, 255, 255, ${0.8 * fr})`;
    const frRnd = seeded(17);
    for (let i = 0; i < 200; i++) ctx.fillRect(frRnd() * S, frRnd() * S, 2, 2);
  }
}

export function createMaquetteTexture(
  kind: Material | 'timber' | 'brick' | 'stone' | 'hedge',
  P: PlanPalette,
  mode: Mode,
  metresPerTile: number,
  opts: { lawnTone?: number; frost?: number; color?: string } = {},
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = TEX_SIZE;
  drawMaquetteTile(c.getContext('2d')!, kind, P, mode, opts);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / metresPerTile, 1 / metresPerTile);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Ensures polygonArea stays referenced as a useful helper for external consumers. */
export { polygonArea };

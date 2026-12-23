// Pure Plot Studio editing math: magnetic alignment guides, handles, inline
// clickable edge dimensions, handle drags, parametric boundaries, sticker
// drops, and ground-plane photo trace calibration. Zero WebGL dependency so
// every calculation is unit-tested directly in Vitest.

import { sensibleSize } from '../canvas/snap';
import { bounds, distance, type Bounds } from '../geometry/polygon';
import {
  addFeature,
  freshTarget,
  isClosed,
  moveFeature,
  moveVertex,
  numberedName,
  pivotOf,
  pointsOf,
  rectCorners,
  rectInfo,
  rectPoints,
  resizeRectAny,
  rotateFeature,
  roundPoint,
  setEdgeLength,
  updateFeature,
  type Target,
} from '../model/features';
import { clearSpot, stickerById, stickerFeature } from '../model/stickers';
import type { Garden, Point, Trace } from '../model/types';
import { solidHeight } from '../three/scene';

export interface GuideLine {
  axis: 'x' | 'y';
  atMm: number;
  fromMm: number;
  toMm: number;
}

export interface Handle {
  id: string;
  kind: 'corner' | 'vertex' | 'radius' | 'rotate';
  index?: number;
  pos: Point;
  /** Raised height for handle rendering, mm. */
  zMm: number;
}

export interface EdgeDimension {
  id: string;
  kind: 'rect-w' | 'rect-h' | 'edge' | 'diameter';
  index?: number;
  mid: Point;
  zMm: number;
  lengthMm: number;
  unit: 'm' | 'cm';
  label: string;
}

export type ParametricBoundaryKind = 'rect' | 'l-shape';

const formatDim = (mm: number, unit: 'm' | 'cm', prefix = ''): string => {
  if (unit === 'cm') return `${prefix}${Math.round(mm / 10)} cm`;
  const m = mm / 1000;
  return `${prefix}${Number.isInteger(m) ? m : +m.toFixed(2)} m`;
};

const targetBounds = (g: Garden, t: Target): Bounds | null => {
  if (t.type === 'boundary') return g.boundary.length >= 3 ? bounds(g.boundary) : null;
  if (t.type === 'feature') {
    const f = g.features.find((x) => x.id === t.id);
    if (!f) return null;
    if (f.circle) {
      const { centre, radiusMm } = f.circle;
      return { minX: centre[0] - radiusMm, maxX: centre[0] + radiusMm, minY: centre[1] - radiusMm, maxY: centre[1] + radiusMm };
    }
    return bounds(f.footprint);
  }
  const pl = g.plantings.find((p) => p.id === t.id);
  if (!pl) return null;
  return bounds([[pl.x, pl.y], ...(pl.endPoint ? [pl.endPoint] : [])]);
};

const refBoundsList = (g: Garden, exclude: Target): Bounds[] => {
  const refs: Bounds[] = [];
  if (exclude.type !== 'boundary' && g.boundary.length >= 3) {
    const bb = bounds(g.boundary);
    if (bb) refs.push(bb);
  }
  for (const f of g.features) {
    if (exclude.type === 'feature' && f.id === exclude.id) continue;
    const b = f.circle
      ? {
          minX: f.circle.centre[0] - f.circle.radiusMm,
          maxX: f.circle.centre[0] + f.circle.radiusMm,
          minY: f.circle.centre[1] - f.circle.radiusMm,
          maxY: f.circle.centre[1] + f.circle.radiusMm,
        }
      : bounds(f.footprint);
    if (b) refs.push(b);
  }
  return refs;
};

/**
 * Magnetic alignment snapping when moving a feature or planting.
 * Compares min / mid / max edges against all other features and the boundary,
 * falling back to `gridMm` when no guide is within `toleranceMm`.
 */
export function snapMove(
  g: Garden,
  target: Target,
  dx: number,
  dy: number,
  opts: { snap: boolean; toleranceMm?: number; gridMm?: number },
): { dx: number; dy: number; guides: GuideLine[] } {
  const rawDx = Math.round(dx);
  const rawDy = Math.round(dy);
  if (!opts.snap) return { dx: rawDx, dy: rawDy, guides: [] };

  const tb = targetBounds(g, target);
  if (!tb) return { dx: rawDx, dy: rawDy, guides: [] };

  const tol = opts.toleranceMm ?? 120;
  const grid = opts.gridMm ?? 100;
  const moved: Bounds = {
    minX: tb.minX + rawDx,
    maxX: tb.maxX + rawDx,
    minY: tb.minY + rawDy,
    maxY: tb.maxY + rawDy,
  };
  const mMidX = (moved.minX + moved.maxX) / 2;
  const mMidY = (moved.minY + moved.maxY) / 2;
  const xPoints = [moved.minX, mMidX, moved.maxX];
  const yPoints = [moved.minY, mMidY, moved.maxY];

  let bestX: { diff: number; at: number; ref: Bounds } | null = null;
  let bestY: { diff: number; at: number; ref: Bounds } | null = null;

  for (const r of refBoundsList(g, target)) {
    const rXs = [r.minX, (r.minX + r.maxX) / 2, r.maxX];
    const rYs = [r.minY, (r.minY + r.maxY) / 2, r.maxY];
    for (const mx of xPoints) {
      for (const rx of rXs) {
        const diff = rx - mx;
        if (Math.abs(diff) <= tol && (!bestX || Math.abs(diff) < Math.abs(bestX.diff))) {
          bestX = { diff, at: rx, ref: r };
        }
      }
    }
    for (const my of yPoints) {
      for (const ry of rYs) {
        const diff = ry - my;
        if (Math.abs(diff) <= tol && (!bestY || Math.abs(diff) < Math.abs(bestY.diff))) {
          bestY = { diff, at: ry, ref: r };
        }
      }
    }
  }

  let finalDx = rawDx;
  let finalDy = rawDy;
  const guides: GuideLine[] = [];

  if (bestX) {
    finalDx = Math.round(rawDx + bestX.diff);
    guides.push({
      axis: 'x',
      atMm: Math.round(bestX.at),
      fromMm: Math.round(Math.min(moved.minY, bestX.ref.minY) - 250),
      toMm: Math.round(Math.max(moved.maxY, bestX.ref.maxY) + 250),
    });
  } else {
    const snappedMinX = Math.round(moved.minX / grid) * grid;
    finalDx = Math.round(snappedMinX - tb.minX);
  }

  if (bestY) {
    finalDy = Math.round(rawDy + bestY.diff);
    guides.push({
      axis: 'y',
      atMm: Math.round(bestY.at),
      fromMm: Math.round(Math.min(moved.minX, bestY.ref.minX) - 250),
      toMm: Math.round(Math.max(moved.maxX, bestY.ref.maxX) + 250),
    });
  } else {
    const snappedMinY = Math.round(moved.minY / grid) * grid;
    finalDy = Math.round(snappedMinY - tb.minY);
  }

  return { dx: finalDx, dy: finalDy, guides };
}

/** Handles shown on the selected feature or boundary. */
export function handlesFor(g: Garden, t: Target | null): Handle[] {
  if (!t || t.type === 'planting') return [];
  if (t.type === 'boundary') {
    if (g.boundary.length < 3 || g.boundary.length > 24) return [];
    return g.boundary.map((p, i) => ({ id: `v-${i}`, kind: 'vertex', index: i, pos: p, zMm: 60 }));
  }
  const f = g.features.find((x) => x.id === t.id);
  if (!f) return [];
  const zMm = Math.max(80, solidHeight(f) + 35);

  if (f.circle) {
    const [cx, cy] = f.circle.centre;
    return [{ id: 'radius', kind: 'radius', pos: [Math.round(cx + f.circle.radiusMm), Math.round(cy)], zMm }];
  }

  if (f.line) {
    return f.line.map((p, i) => ({ id: `v-${i}`, kind: 'vertex', index: i, pos: p, zMm }));
  }

  const rect = !f.smooth ? rectInfo(f.footprint) : null;
  if (rect) {
    const pts = f.footprint;
    const handles: Handle[] = pts.map((pos, i) => ({ id: `c-${i}`, kind: 'corner', index: i, pos, zMm }));
    // Rotate handle placed outward from the top edge midpoint
    const u: Point = [Math.cos(rect.angle), Math.sin(rect.angle)];
    const v: Point = [-u[1] * rect.turn, u[0] * rect.turn];
    const dist = rect.h / 2 + Math.max(520, rect.h * 0.2);
    handles.push({
      id: 'rotate',
      kind: 'rotate',
      pos: [Math.round(rect.cx + v[0] * dist), Math.round(rect.cy + v[1] * dist)],
      zMm: Math.max(80, zMm),
    });
    return handles;
  }

  const pts = pointsOf(g, t);
  if (!pts || pts.length > 24) return [];
  return pts.map((pos, i) => ({ id: `v-${i}`, kind: 'vertex', index: i, pos, zMm }));
}

/** Inline clickable edge dimensions for the selected feature or boundary. */
export function dimensionsFor(g: Garden, t: Target | null): EdgeDimension[] {
  if (!t || t.type === 'planting') return [];
  if (t.type === 'boundary') {
    const pts = g.boundary;
    if (pts.length < 3 || pts.length > 12) return [];
    return pts.map((a, i) => {
      const b = pts[(i + 1) % pts.length]!;
      const len = Math.round(distance(a, b));
      return {
        id: `e-${i}`,
        kind: 'edge',
        index: i,
        mid: [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2)],
        zMm: 90,
        lengthMm: len,
        unit: 'm',
        label: formatDim(len, 'm'),
      };
    });
  }

  const f = g.features.find((x) => x.id === t.id);
  if (!f) return [];
  const zMm = Math.max(80, solidHeight(f) + 60);

  if (f.circle) {
    const dia = Math.round(f.circle.radiusMm * 2);
    const unit: 'm' | 'cm' = f.kind === 'pot' || dia < 1200 ? 'cm' : 'm';
    return [
      {
        id: 'diameter',
        kind: 'diameter',
        mid: [Math.round(f.circle.centre[0]), Math.round(f.circle.centre[1] + f.circle.radiusMm)],
        zMm,
        lengthMm: dia,
        unit,
        label: formatDim(dia, unit, 'Ø '),
      },
    ];
  }

  if (f.line) {
    if (f.line.length > 12) return [];
    const out: EdgeDimension[] = [];
    for (let i = 0; i + 1 < f.line.length; i++) {
      const a = f.line[i]!;
      const b = f.line[i + 1]!;
      const len = Math.round(distance(a, b));
      const unit: 'm' | 'cm' = len < 1000 ? 'cm' : 'm';
      out.push({
        id: `e-${i}`,
        kind: 'edge',
        index: i,
        mid: [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2)],
        zMm,
        lengthMm: len,
        unit,
        label: formatDim(len, unit),
      });
    }
    return out;
  }

  const rect = !f.smooth ? rectInfo(f.footprint) : null;
  if (rect) {
    const [a, b, c] = f.footprint as [Point, Point, Point, Point];
    const w = Math.round(rect.w);
    const h = Math.round(rect.h);
    const wUnit: 'm' | 'cm' = f.kind === 'planter' || w < 1000 ? 'cm' : 'm';
    const hUnit: 'm' | 'cm' = f.kind === 'planter' || h < 1000 ? 'cm' : 'm';
    return [
      {
        id: 'rect-w',
        kind: 'rect-w',
        mid: [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2)],
        zMm,
        lengthMm: w,
        unit: wUnit,
        label: formatDim(w, wUnit),
      },
      {
        id: 'rect-h',
        kind: 'rect-h',
        mid: [Math.round((b[0] + c[0]) / 2), Math.round((b[1] + c[1]) / 2)],
        zMm,
        lengthMm: h,
        unit: hUnit,
        label: formatDim(h, hUnit),
      },
    ];
  }

  const pts = pointsOf(g, t);
  if (!pts || pts.length < 3 || pts.length > 12) return [];
  const closed = isClosed(g, t);
  const count = closed ? pts.length : pts.length - 1;
  return Array.from({ length: count }, (_, i) => {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const len = Math.round(distance(a, b));
    const unit: 'm' | 'cm' = len < 1000 ? 'cm' : 'm';
    return {
      id: `e-${i}`,
      kind: 'edge',
      index: i,
      mid: [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2)],
      zMm,
      lengthMm: len,
      unit,
      label: formatDim(len, unit),
    };
  });
}

const snapVal = (v: number, step: number, snap: boolean) => (snap ? Math.round(v / step) * step : Math.round(v));

/** Applies a handle drag from the starting garden snapshot so drags never accumulate rounding error. */
export function applyHandleDrag(
  baseGarden: Garden,
  target: Target,
  handle: Handle,
  worldMm: Point,
  opts: { snap: boolean; freeAngle?: boolean },
): Garden {
  if (target.type === 'planting') return baseGarden;

  if (handle.kind === 'vertex' && handle.index !== undefined) {
    const p: Point = [snapVal(worldMm[0], 50, opts.snap), snapVal(worldMm[1], 50, opts.snap)];
    return moveVertex(baseGarden, target, handle.index, p);
  }

  if (target.type !== 'feature') return baseGarden;
  const f = baseGarden.features.find((x) => x.id === target.id);
  if (!f) return baseGarden;

  if (handle.kind === 'radius' && f.circle) {
    const raw = distance(f.circle.centre, worldMm);
    const r = Math.max(80, snapVal(raw, 25, opts.snap));
    return updateFeature(baseGarden, f.id, { circle: { ...f.circle, radiusMm: r } });
  }

  if (handle.kind === 'corner' && handle.index !== undefined) {
    const rect = rectInfo(f.footprint);
    if (!rect) return baseGarden;
    const pinned = f.footprint[(handle.index + 2) % 4]!;
    const u: Point = [Math.cos(rect.angle), Math.sin(rect.angle)];
    const v: Point = [-u[1] * rect.turn, u[0] * rect.turn];
    const relX = worldMm[0] - pinned[0];
    const relY = worldMm[1] - pinned[1];
    const projU = relX * u[0] + relY * u[1];
    const projV = relX * v[0] + relY * v[1];
    const signU = projU >= 0 ? 1 : -1;
    const signV = projV >= 0 ? 1 : -1;
    const w = Math.max(150, snapVal(Math.abs(projU), 50, opts.snap));
    const h = Math.max(150, snapVal(Math.abs(projV), 50, opts.snap));
    const cx = pinned[0] + (u[0] * signU * w) / 2 + (v[0] * signV * h) / 2;
    const cy = pinned[1] + (u[1] * signU * w) / 2 + (v[1] * signV * h) / 2;
    const corners = rectCorners({ cx, cy, w, h, angle: rect.angle, turn: rect.turn });
    return updateFeature(baseGarden, f.id, { footprint: corners });
  }

  if (handle.kind === 'rotate') {
    const c = pivotOf(f);
    const a0 = Math.atan2(handle.pos[1] - c[1], handle.pos[0] - c[0]);
    const a1 = Math.atan2(worldMm[1] - c[1], worldMm[0] - c[0]);
    let deg = ((a1 - a0) * 180) / Math.PI;
    if (opts.snap && !opts.freeAngle) deg = Math.round(deg / 15) * 15;
    if (Math.abs(deg) < 0.1) return baseGarden;
    return rotateFeature(baseGarden, f.id, deg);
  }

  return baseGarden;
}

/** Applies a typed inline dimension edit. Returns null if the typed value is invalid. */
export function applyDimensionEdit(g: Garden, t: Target, dim: EdgeDimension, text: string): Garden | null {
  const mm = sensibleSize(text, dim.unit);
  if (mm === null || mm < 50) return null;

  if (dim.kind === 'edge' && dim.index !== undefined) {
    return setEdgeLength(g, t, dim.index, mm);
  }
  if (t.type !== 'feature') return null;
  const f = g.features.find((x) => x.id === t.id);
  if (!f) return null;

  if (dim.kind === 'diameter' && f.circle) {
    return updateFeature(g, f.id, { circle: { ...f.circle, radiusMm: Math.max(40, Math.round(mm / 2)) } });
  }
  if ((dim.kind === 'rect-w' || dim.kind === 'rect-h') && !f.smooth && !f.line) {
    const rect = rectInfo(f.footprint);
    if (!rect) return null;
    const nextW = dim.kind === 'rect-w' ? mm : Math.round(rect.w);
    const nextH = dim.kind === 'rect-h' ? mm : Math.round(rect.h);
    const resized = resizeRectAny(f.footprint, nextW, nextH);
    return resized ? updateFeature(g, f.id, { footprint: resized }) : null;
  }
  return null;
}

/** Creates a clean CCW rectangle or L-shape (side-return) boundary outline in integer mm. */
export function makeParametricBoundary(
  kind: ParametricBoundaryKind,
  wMm: number,
  dMm: number,
  cutWMm = 0,
  cutDMm = 0,
): Point[] {
  const w = Math.max(1000, Math.round(wMm));
  const d = Math.max(1000, Math.round(dMm));
  if (kind === 'rect') return rectPoints({ x: 0, y: 0, w, h: d });
  const cw = Math.max(500, Math.min(w - 500, Math.round(cutWMm || w * 0.4)));
  const cd = Math.max(500, Math.min(d - 500, Math.round(cutDMm || d * 0.4)));
  return [
    [0, 0],
    [w, 0],
    [w, d - cd],
    [w - cw, d - cd],
    [w - cw, d],
    [0, d],
  ];
}

/** Drops a ready-made item into the garden at a clear nearby spot, numbering beds cleanly. */
export function dropStickerInGarden(
  g: Garden,
  stickerId: string,
  preferredMm: Point,
  snap: boolean,
): { garden: Garden; target: Target; label: string } | null {
  const st = stickerById(stickerId);
  if (!st) return null;
  const at = roundPoint(snap ? [Math.round(preferredMm[0] / 100) * 100, Math.round(preferredMm[1] / 100) * 100] : preferredMm);
  const proto = stickerFeature(st, at);
  const spot = clearSpot(g, proto, at, snap ? 250 : 100);
  const placed = spot && (spot[0] !== at[0] || spot[1] !== at[1]) ? stickerFeature(st, spot) : proto;
  const finalFeature = placed.kind === 'bed' ? { ...placed, name: numberedName(g, placed) } : placed;
  return {
    garden: addFeature(g, finalFeature),
    target: freshTarget(finalFeature),
    label: finalFeature.name ?? st.label,
  };
}

/** Calibrates a ground-plane trace photo from two clicked points and their known real distance. */
export function calibrateTrace(trace: Trace, aMm: Point, bMm: Point, realMm: number): Trace | null {
  const measured = distance(aMm, bMm);
  if (measured < 1 || realMm <= 0) return null;
  const k = realMm / measured;
  return {
    ...trace,
    widthMm: Math.max(500, Math.round(trace.widthMm * k)),
    x: Math.round(aMm[0] - (aMm[0] - trace.x) * k),
    y: Math.round(aMm[1] - (aMm[1] - trace.y) * k),
    calibrated: true,
  };
}

/** Moves a ground-plane trace photo by (dxMm, dyMm). */
export function moveTrace(trace: Trace, dxMm: number, dyMm: number): Trace {
  return { ...trace, x: Math.round(trace.x + dxMm), y: Math.round(trace.y + dyMm) };
}

/** Moves a feature or planting cleanly for interactive Plot Studio drags. */
export function moveTarget(g: Garden, t: Target, dx: number, dy: number): Garden {
  if (t.type === 'feature') return moveFeature(g, t.id, dx, dy);
  if (t.type === 'planting') {
    return {
      ...g,
      plantings: g.plantings.map((p) =>
        p.id !== t.id
          ? p
          : {
              ...p,
              x: Math.round(p.x + dx),
              y: Math.round(p.y + dy),
              ...(p.endPoint ? { endPoint: [Math.round(p.endPoint[0] + dx), Math.round(p.endPoint[1] + dy)] as Point } : {}),
            },
      ),
    };
  }
  return g;
}

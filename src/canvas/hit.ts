// What is under the pointer. All distances are in mm.

import { distance, distanceToSegment, pointInPolygon } from '../geometry/polygon';
import { centreLineOf, isSetGround, type Target } from '../model/features';
import type { Feature, Garden, Plant, Planting, Point } from '../model/types';
import { byHeight, isActive, plantingShape, sizedPlant, spreadOf } from '../planting/place';
import { asDrawn } from '../planting/pots';
import { closest } from '../planting/rules';

function hits(f: Feature, p: Point, toleranceMm: number): boolean {
  if (f.circle) return distance(p, f.circle.centre) <= f.circle.radiusMm + toleranceMm;
  if (f.line) {
    const half = (f.widthMm ?? 100) / 2 + toleranceMm;
    const line = centreLineOf(f);
    for (let k = 1; k < line.length; k++) if (distanceToSegment(p, line[k - 1]!, line[k]!).distance <= half) return true;
    return false;
  }
  return f.footprint.length >= 3 && pointInPolygon(p, f.footprint);
}

/**
 * The topmost feature under p. Features later in the list are drawn on top, except surfaces (lawns, gravel),
 * which are always drawn underneath everything else, so they're picked last.
 */
export function hitFeature(g: Garden, p: Point, toleranceMm: number): Feature | null {
  for (const surfaces of [false, true])
    for (let i = g.features.length - 1; i >= 0; i--) {
      const f = g.features[i]!;
      if ((f.kind === 'surface') === surfaces && hits(f, p, toleranceMm)) return f;
    }
  return null;
}

export function hitVertex(points: Point[], p: Point, toleranceMm: number): number | null {
  let best: number | null = null;
  let bestD = toleranceMm;
  points.forEach((q, i) => {
    const d = distance(p, q);
    if (d <= bestD) {
      best = i;
      bestD = d;
    }
  });
  return best;
}

/** The edge nearest p within tolerance: the index of its first point, and the closest point on it. */
export function hitEdge(points: Point[], closed: boolean, p: Point, toleranceMm: number): { index: number; point: Point } | null {
  let best: { index: number; point: Point } | null = null;
  let bestD = toleranceMm;
  const n = points.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const r = distanceToSegment(p, points[i]!, points[(i + 1) % n]!);
    if (r.distance <= bestD) {
      bestD = r.distance;
      best = { index: i, point: [Math.round(r.point[0]), Math.round(r.point[1])] };
    }
  }
  return best;
}

/** The topmost growing planting under p: within half a plant's spread of any of its plants. */
export function hitPlanting(g: Garden, plantOf: (id: string) => Plant, p: Point, toleranceMm: number): Planting | null {
  // In the order they're drawn: the tallest is on top.
  const order = byHeight(g.plantings.filter(isActive), plantOf);
  const byId = new Map(g.features.map((f) => [f.id, f]));
  for (let i = order.length - 1; i >= 0; i--) {
    const pl = order[i]!;
    const plant = asDrawn(sizedPlant(plantOf(pl.plantId), pl), byId.get(pl.featureId));
    if (closest(plantingShape(pl, plant), { kind: 'point', p }).d <= spreadOf(plant) / 2 + toleranceMm) return pl;
  }
  return null;
}

/**
 * What a drag from a planting moves. A plant you've picked moves itself. One you haven't is part of its bed, so the drag
 * moves the bed, and a steady hand can't pull a row out of it. On a touch screen a first press only picks, so panning
 * never moves anything by accident.
 */
export function plantingDrag(o: { plantEdits: boolean; touch: boolean; wasSelected: boolean; bedMovable: boolean }): 'planting' | 'bed' | 'pan' {
  if (!o.plantEdits || (o.touch && !o.wasSelected)) return 'pan';
  return o.wasSelected || !o.bedMovable ? 'planting' : 'bed';
}

/**
 * What a tap picks, before the boundary: a planting or a feature, or null.
 * - What's selected keeps the taps on it, even with plants over it (a pot dropped on a row of lettuce), so it can be
 *   dragged. Set ground doesn't: a tap on a bed or plant on the lawn reaches it, with the lawn selected or not.
 * - Otherwise plants sit on top of beds, so they're picked first, except when only the layout is being drawn.
 * - Tapping the selected thing again keeps it as it was, so unlocked ground stays unlocked.
 */
export function pickAt(
  g: Garden,
  plantOf: (id: string) => Plant,
  p: Point,
  tol: { planting: number; feature: number },
  selected: Target | null,
  layoutOnly: boolean,
): Target | null {
  const sel = selected?.type === 'feature' ? g.features.find((x) => x.id === selected.id) : undefined;
  if (sel && !isSetGround(sel, selected) && hits(sel, p, tol.feature)) return selected;
  const planting = layoutOnly ? null : hitPlanting(g, plantOf, p, tol.planting);
  if (planting) return { type: 'planting', id: planting.id };
  const f = hitFeature(g, p, tol.feature);
  if (!f) return null;
  return sel?.id === f.id ? selected : { type: 'feature', id: f.id };
}

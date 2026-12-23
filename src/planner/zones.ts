// Bed-local normalized coordinate frames (0–1), strip painting, and automatic
// reflow when a bed or planter is moved, resized, or rotated.
//
// Pure functions over the garden model (zero WebGL dependency) so every zoned
// planting keeps accurate world-space coordinates for checks, jobs, shopping,
// Harvests, Shed, and 3D rendering.

import { EDGING_WIDTH_MM } from '../canvas/materials';
import { bounds } from '../geometry/polygon';
import { rectInfo } from '../model/features';
import type { Feature, Garden, Plant, Planting, PlantingZone, Point, ZoneKind } from '../model/types';
import { addPlanting, makePlanting, rowCount } from '../planting/place';

/** Local soil frame of a bed: origin at inner (u=0, v=0) corner, u along the longer axis. */
export interface BedFrame {
  origin: Point;
  /** Unit vector along the bed's longer usable axis. */
  u: Point;
  /** Unit vector across the bed's shorter usable axis. */
  v: Point;
  wMm: number;
  hMm: number;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** Computes the usable soil rectangle inside a bed or planter (preserving exact rotation). */
export function bedFrame(bed: Feature): BedFrame | null {
  if (bed.circle) {
    const r = Math.max(60, bed.circle.radiusMm - 35);
    const side = Math.round(r * Math.SQRT2);
    return {
      origin: [Math.round(bed.circle.centre[0] - side / 2), Math.round(bed.circle.centre[1] - side / 2)],
      u: [1, 0],
      v: [0, 1],
      wMm: side,
      hMm: side,
    };
  }
  if (bed.footprint.length < 3) return null;
  const inset = bed.edging ? EDGING_WIDTH_MM[bed.edging] : 40;
  const rect = !bed.smooth ? rectInfo(bed.footprint) : null;
  if (rect) {
    const rawU: Point = [Math.cos(rect.angle), Math.sin(rect.angle)];
    const rawV: Point = [-rawU[1] * rect.turn, rawU[0] * rect.turn];
    const swap = rect.h > rect.w;
    const u = swap ? rawV : rawU;
    const v = swap ? rawU : rawV;
    const rawW = swap ? rect.h : rect.w;
    const rawH = swap ? rect.w : rect.h;
    const marginW = Math.min(inset, Math.max(0, (rawW - 120) / 2));
    const marginH = Math.min(inset, Math.max(0, (rawH - 120) / 2));
    const wMm = Math.max(120, rawW - marginW * 2);
    const hMm = Math.max(120, rawH - marginH * 2);
    const origin: Point = [
      Math.round(rect.cx - (u[0] * wMm) / 2 - (v[0] * hMm) / 2),
      Math.round(rect.cy - (u[1] * wMm) / 2 - (v[1] * hMm) / 2),
    ];
    return { origin, u, v, wMm: Math.round(wMm), hMm: Math.round(hMm) };
  }
  const b = bounds(bed.footprint);
  if (!b) return null;
  const rawW = b.maxX - b.minX;
  const rawH = b.maxY - b.minY;
  const marginW = Math.min(inset, Math.max(0, (rawW - 120) / 2));
  const marginH = Math.min(inset, Math.max(0, (rawH - 120) / 2));
  const wMm = Math.max(120, Math.round(rawW - marginW * 2));
  const hMm = Math.max(120, Math.round(rawH - marginH * 2));
  return {
    origin: [Math.round(b.minX + marginW), Math.round(b.minY + marginH)],
    u: [1, 0],
    v: [0, 1],
    wMm,
    hMm,
  };
}

/** Converts normalized bed-local (u, v) into integer garden mm. */
export function bedLocalToWorld(frame: BedFrame, u: number, v: number): Point {
  const x = frame.origin[0] + frame.u[0] * (u * frame.wMm) + frame.v[0] * (v * frame.hMm);
  const y = frame.origin[1] + frame.u[1] * (u * frame.wMm) + frame.v[1] * (v * frame.hMm);
  return [Math.round(x), Math.round(y)];
}

/** Converts a world-space point (mm) into bed-local (u, v) coordinates. */
export function worldToBedLocal(frame: BedFrame, p: Point): [number, number] {
  const dx = p[0] - frame.origin[0];
  const dy = p[1] - frame.origin[1];
  const u = (dx * frame.u[0] + dy * frame.u[1]) / Math.max(1, frame.wMm);
  const v = (dx * frame.v[0] + dy * frame.v[1]) / Math.max(1, frame.hMm);
  return [u, v];
}

/** Sensible number of relay strip lanes along a bed's longer axis. */
export function recommendedStrips(bed: Feature): number {
  if (bed.kind === 'pot') return 1;
  const f = bedFrame(bed);
  if (!f) return 1;
  if (f.wMm < 900) return 1;
  if (f.wMm < 1500) return 2;
  if (f.wMm < 2200) return 3;
  return 4;
}

/** Creates a normalized strip zone along the bed's longer axis. */
export function makeStripZone(stripIndex: number, totalStrips: number, kind: ZoneKind = 'strip'): PlantingZone {
  const n = Math.max(1, totalStrips);
  const i = Math.max(0, Math.min(n - 1, stripIndex));
  return {
    kind,
    u0: +(i / n).toFixed(4),
    v0: 0,
    u1: +((i + 1) / n).toFixed(4),
    v1: 1,
    strip: i,
  };
}

/** Returns the 4 world-space corners of a zone on the bed's soil (for 3D lane overlays). */
export function zoneCornersWorld(bed: Feature, zone: PlantingZone): Point[] | null {
  const f = bedFrame(bed);
  if (!f) return null;
  const u0 = clamp01(zone.u0);
  const v0 = clamp01(zone.v0);
  const u1 = clamp01(zone.u1);
  const v1 = clamp01(zone.v1);
  return [
    bedLocalToWorld(f, u0, v0),
    bedLocalToWorld(f, u1, v0),
    bedLocalToWorld(f, u1, v1),
    bedLocalToWorld(f, u0, v1),
  ];
}

/** Auto-packs a bed-local zone into world-space planting geometry at the plant's spacing. */
export function zoneToPlantingGeometry(
  bed: Feature,
  zone: PlantingZone,
  plant: Plant,
): Pick<Planting, 'layout' | 'x' | 'y'> & Partial<Pick<Planting, 'endPoint' | 'count'>> {
  const f = bedFrame(bed);
  if (!f) return { layout: 'single', x: 0, y: 0 };

  const u0 = clamp01(zone.u0);
  const v0 = clamp01(zone.v0);
  const u1 = clamp01(Math.max(u0, zone.u1));
  const v1 = clamp01(Math.max(v0, zone.v1));
  const zw = (u1 - u0) * f.wMm;
  const zh = (v1 - v0) * f.hMm;
  const mid = bedLocalToWorld(f, (u0 + u1) / 2, (v0 + v1) / 2);
  const spacing = Math.max(50, plant.size.spacingMm);

  if (zone.kind === 'spot' || (zw < spacing * 1.4 && zh < spacing * 1.4)) {
    return { layout: 'single', x: mid[0], y: mid[1] };
  }

  const minSide = Math.min(zw, zh);
  if (zone.kind === 'row' || minSide < spacing * 1.8) {
    const alongU = zw >= zh;
    const len = alongU ? zw : zh;
    const padMm = Math.min(spacing / 2, len * 0.25);
    const pStart = alongU
      ? bedLocalToWorld(f, u0 + padMm / Math.max(1, f.wMm), (v0 + v1) / 2)
      : bedLocalToWorld(f, (u0 + u1) / 2, v0 + padMm / Math.max(1, f.hMm));
    const pEnd = alongU
      ? bedLocalToWorld(f, u1 - padMm / Math.max(1, f.wMm), (v0 + v1) / 2)
      : bedLocalToWorld(f, (u0 + u1) / 2, v1 - padMm / Math.max(1, f.hMm));
    const count = Math.max(1, rowCount(pStart, pEnd, spacing));
    if (count === 1) return { layout: 'single', x: mid[0], y: mid[1] };
    return { layout: 'row', x: pStart[0], y: pStart[1], endPoint: pEnd, count };
  }

  // Strip / block: compute axis-aligned bounding rectangle of the inset zone so plantPositions packs inside it cleanly
  const padU = Math.min(spacing / 2, zw * 0.18) / Math.max(1, f.wMm);
  const padV = Math.min(spacing / 2, zh * 0.18) / Math.max(1, f.hMm);
  const corners = [
    bedLocalToWorld(f, u0 + padU, v0 + padV),
    bedLocalToWorld(f, u1 - padU, v0 + padV),
    bedLocalToWorld(f, u1 - padU, v1 - padV),
    bedLocalToWorld(f, u0 + padU, v1 - padV),
  ];
  // If rotated significantly, run a row along the longer bed axis so plants never spill past the rotated rim
  const isRotated = Math.abs(f.u[0]) > 0.05 && Math.abs(f.u[1]) > 0.05;
  if (isRotated) {
    const pStart = bedLocalToWorld(f, (u0 + u1) / 2, v0 + padV);
    const pEnd = bedLocalToWorld(f, (u0 + u1) / 2, v1 - padV);
    const count = Math.max(1, rowCount(pStart, pEnd, spacing));
    return count === 1
      ? { layout: 'single', x: mid[0], y: mid[1] }
      : { layout: 'row', x: pStart[0], y: pStart[1], endPoint: pEnd, count };
  }

  const b = bounds(corners)!;
  return {
    layout: 'block',
    x: Math.round(b.minX),
    y: Math.round(b.minY),
    endPoint: [Math.round(b.maxX), Math.round(b.maxY)],
  };
}

/**
 * Recomputes world-space planting geometry for every zoned planting in a bed
 * after moving, resizing, or rotating that bed. Unzoned plantings stay put.
 */
export function reflowBedPlantings(g: Garden, featureId: string, plantOf: (id: string) => Plant): Garden {
  const bed = g.features.find((f) => f.id === featureId);
  if (!bed) return g;
  let changed = false;
  const plantings = g.plantings.map((pl) => {
    if (pl.featureId !== featureId || !pl.zone || pl.removedOn) return pl;
    changed = true;
    const geom = zoneToPlantingGeometry(bed, pl.zone, plantOf(pl.plantId));
    const { endPoint: _e, count: _c, ...rest } = pl;
    return { ...rest, ...geom };
  });
  return changed ? { ...g, plantings } : g;
}

/** Paints a new zoned planting into a bed and returns the updated garden and planting. */
export function paintZoneInBed(
  g: Garden,
  bedId: string,
  plant: Plant,
  zone: PlantingZone,
  opts: { variety?: string; sowBy?: string; sowing?: 'indoors' | 'direct' } = {},
): { garden: Garden; planting: Planting } | null {
  const bed = g.features.find((f) => f.id === bedId);
  if (!bed) return null;
  const geom = zoneToPlantingGeometry(bed, zone, plant);
  const base = makePlanting(plant, bedId, geom.layout ?? 'single', [geom.x, geom.y], geom.endPoint);
  const planting: Planting = {
    ...base,
    ...(geom.count ? { count: geom.count } : {}),
    zone,
    ...(opts.variety ? { variety: opts.variety } : {}),
    ...(opts.sowBy ? { sowBy: opts.sowBy } : {}),
    ...(opts.sowing ? { sowing: opts.sowing } : {}),
  };
  return { garden: addPlanting(g, planting), planting };
}

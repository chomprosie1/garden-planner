// Plantings: where plants sit in a bed. A planting is one plant, a row or a
// block of the same plant. Positions are worked out from the plant's spacing,
// so the saved planting stays small however many plants it holds.

import { distance, EDGE_MM, onEdgeOf, pointInPolygon } from '../geometry/polygon';
import { currentStage, inGroundDefault, inGroundStages, isCropping, isGrowingStage, setStage, sowingOf } from '../lifecycle/stages';
import { newId } from '../model/ids';
import type { Feature, FeatureKind, Garden, Material, Plant, PlantSize, Planting, Point, SpacingStyle, Stage } from '../model/types';
import { MAX_PLANTS } from '../model/validate';
import { alongSupport, climbs, holdsOne, holdsPoint, isSupport, supportAt, trainsUp } from './supports';

export type Layout = NonNullable<Planting['layout']>;

/** Features made for growing in: beds and the like. */
export const CONTAINER_KINDS: FeatureKind[] = ['bed', 'greenhouse', 'cold-frame', 'pot', 'planter'];

/** Ground soft enough to plant in, as bulbs go in a lawn. Paving, decking and paths aren't. */
export const SOFT_GROUND: Material[] = ['lawn', 'meadow', 'soil', 'bark', 'gravel', 'cardboard'];

export { MAX_PLANTS };

/** The most plants set out in one planting, whatever a file or an old save says: well above what you can draw, as a billion would stop the app. */
export const MOST_SET_OUT = 50_000;

/** Beds, greenhouses, cold frames and planters hold plants, and so do pots, which are round. */
export const isContainer = (f: Feature) => CONTAINER_KINDS.includes(f.kind) && !f.line && (!f.circle || f.kind === 'pot');

/** A lawn, meadow, gravel, bark or bare soil: somewhere plants can go that isn't a bed. */
export const isSoftGround = (f: Feature) => f.kind === 'surface' && SOFT_GROUND.includes(f.material ?? 'lawn');

/** Anywhere a plant can go: a bed, pot or planter, soft ground, or along a fence, wall, hedge, arch or obelisk. */
export const canHold = (f: Feature) => isContainer(f) || isSoftGround(f) || isSupport(f);

/** Things laid over the ground that nothing grows through: a patio on the lawn, a path across it, a shed or a pond. */
const coversGround = (f: Feature) => (f.kind === 'surface' && !isSoftGround(f)) || f.kind === 'path' || f.kind === 'building' || f.kind === 'water';

/**
 * Where a plant dropped at a point goes: a bed, pot or planter there (they're drawn over the ground, so they win
 * wherever they are in the list), or failing that the topmost soft ground, unless a patio, path or shed covers it.
 * Trees, hedges and fences don't cover it: bulbs go under a tree.
 *
 * Given the plant: a climber, or fruit to train, dropped by a fence, wall, hedge, arch or obelisk goes up it, unless
 * it's dropped in a pot or planter. Anything else goes along a fence only where nothing else would hold it.
 */
export function containerAt(g: Garden, p: Point, plant?: Plant | null): Feature | null {
  let ground: Feature | null = null;
  let covered = false;
  let held: Feature | null = null;
  for (let i = g.features.length - 1; i >= 0; i--) {
    const f = g.features[i]!;
    if (f.footprint.length < 3 || !pointInPolygon(p, f.footprint)) continue;
    if (isContainer(f)) {
      held = f;
      break;
    }
    if (isSoftGround(f)) {
      if (!covered) ground ??= f;
    } else if (coversGround(f)) covered = true;
  }
  held ??= ground;
  if (plant && mayGoUp(g, p, plant, held)) return supportAt(g, p) ?? held;
  return held ?? supportAt(g, p);
}

/**
 * Whether a plant dropped at p, where `held` would hold it, should go up a fence or frame there instead: a climber on
 * open ground, or a climber that comes back each year (or fruit to train) from the bed in front. Sweet peas, beans and
 * cucumbers stay in the bed they're dropped in, and nothing leaves a pot or a greenhouse.
 */
export function mayGoUp(g: Garden, p: Point, plant: Plant, held: Feature | null): boolean {
  if (!climbs(plant)) return false;
  if (!held || isSoftGround(held)) return true;
  if (held.kind !== 'bed' || !trainsUp(plant)) return false;
  return !g.features.some((f) => (f.kind === 'greenhouse' || f.kind === 'cold-frame') && f.footprint.length >= 3 && pointInPolygon(p, f.footprint));
}

/**
 * Where a dropped plant goes: the snapped point, unless snapping moved it out of the pot or bed it was dropped on (a
 * 30 cm pot is easily missed by a grid of half a metre when zoomed out). Then it's the point it was dropped at.
 */
export function plantingPoint(g: Garden, raw: Point, snapped: Point): Point {
  const here = containerAt(g, raw);
  return here && isContainer(here) && containerAt(g, snapped)?.id !== here.id ? raw : snapped;
}

/** Stand-in for a plant that is no longer in the library or your own plants. */
export function unknownPlant(id: string): Plant {
  return {
    id,
    commonName: 'Unknown plant',
    category: 'vegetable',
    conditions: { light: 'full-sun' },
    size: { spacingMm: 300 },
    verified: false,
    userAdded: false,
  };
}

export const spreadOf = (p: Plant) => p.size.spreadMm ?? p.size.spacingMm;
export const rowSpacingOf = (p: Plant) => p.size.rowSpacingMm ?? p.size.spacingMm;

// ---------- Sizes: a dwarf apple or a big old one ----------

/** How much smaller or bigger than the library's figures. A small apple is on a dwarf rootstock; a large one is standard. */
export const SIZE_FACTOR: Record<PlantSize, number> = { small: 0.5, medium: 1, large: 1.6 };

export const SIZE_LABEL: Record<PlantSize, string> = { small: 'Small', medium: 'Medium', large: 'Large' };

/** Plants whose size varies a lot by variety, pruning and age: trees, shrubs and anything a metre or more across. */
export const canResize = (p: Plant) => p.category !== 'weed' && (p.category === 'tree' || p.category === 'shrub' || p.art?.form === 'tree' || p.art?.form === 'shrub' || spreadOf(p) >= 1000);

/**
 * A plant at the size this planting is: its own height and spread if you've typed them, otherwise the library's scaled
 * by small, medium or large. Only a single plant can be resized; rows and blocks keep the plant's spacing.
 */
export function sizedPlant(plant: Plant, pl: Planting): Plant {
  if ((pl.layout ?? 'single') !== 'single' || (!pl.size && !pl.spreadMm && !pl.heightMm)) return plant;
  const k = SIZE_FACTOR[pl.size ?? 'medium'];
  const spread = pl.spreadMm ?? Math.round(spreadOf(plant) * k);
  const height = pl.heightMm ?? (plant.size.heightMm !== undefined ? Math.round(plant.size.heightMm * k) : undefined);
  // A single plant needs room for its own spread, so its spacing grows and shrinks with it.
  const spacing = Math.round(plant.size.spacingMm * (spread / spreadOf(plant)));
  return { ...plant, size: { ...plant.size, spreadMm: spread, spacingMm: Math.max(1, spacing), ...(height !== undefined ? { heightMm: height } : {}) } };
}

/** Sets a planting to small, medium or large, dropping any exact size typed before. */
export function setPlantingSize(g: Garden, id: string, size: PlantSize): Garden {
  if (!g.plantings.some((p) => p.id === id)) return g;
  return {
    ...g,
    plantings: g.plantings.map((p) => {
      if (p.id !== id) return p;
      const { size: _s, spreadMm: _w, heightMm: _h, ...rest } = p;
      return size === 'medium' ? rest : { ...rest, size };
    }),
  };
}

/** Sets a planting's exact spread or height; 0 or less clears it, back to its size. */
export function setPlantingMm(g: Garden, id: string, key: 'spreadMm' | 'heightMm', mm: number): Garden {
  if (!g.plantings.some((p) => p.id === id)) return g;
  return {
    ...g,
    plantings: g.plantings.map((p) => {
      if (p.id !== id) return p;
      const { [key]: _old, ...rest } = p;
      return mm > 0 ? { ...rest, [key]: Math.round(mm) } : rest;
    }),
  };
}

/** A plant lookup that gives each planting's plant at its own size. */
export const sizedOf = (plantOf: (id: string) => Plant) => (pl: Planting) => sizedPlant(plantOf(pl.plantId), pl);

/** Plantings shortest first, so trees and tall plants are drawn over (and picked before) what grows beneath them. Ties keep their order. */
export function byHeight(pls: Planting[], plantOf: (id: string) => Plant): Planting[] {
  const tall = (pl: Planting) => sizedPlant(plantOf(pl.plantId), pl).size.heightMm ?? 300;
  return pls
    .map((pl, i) => ({ pl, i, h: tall(pl) }))
    .sort((a, b) => a.h - b.h || a.i - b.i)
    .map((x) => x.pl);
}

/** Plants that fit along a row from start to end, one at each end. */
export function rowCount(start: Point, end: Point, spacingMm: number): number {
  return Math.floor(distance(start, end) / spacingMm + 1e-6) + 1;
}

/**
 * The spacing across and down a block, mm: rows run along its longer side, so plants are their spacing apart along
 * it and the row spacing apart across it (traditional rows). With close spacing the two are the same.
 */
export function blockSpacing(a: Point, b: Point, spacingMm: number, rowSpacingMm = spacingMm): [number, number] {
  return Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? [spacingMm, rowSpacingMm] : [rowSpacingMm, spacingMm];
}

/** Columns and rows of a block: each plant its spacing along the rows, and the row spacing between them. */
export function blockGrid(a: Point, b: Point, spacingMm: number, rowSpacingMm = spacingMm): { cols: number; rows: number } {
  const w = Math.abs(b[0] - a[0]);
  const h = Math.abs(b[1] - a[1]);
  const [sx, sy] = blockSpacing(a, b, spacingMm, rowSpacingMm);
  return { cols: Math.max(1, Math.floor(w / sx + 1e-6)), rows: Math.max(1, Math.floor(h / sy + 1e-6)) };
}

/** A plant's block, laid at its spacing along the rows and its row spacing between them. */
const gridOf = (pl: Planting, plant: Plant) => blockGrid([pl.x, pl.y], pl.endPoint ?? [pl.x, pl.y], plant.size.spacingMm, rowSpacingOf(plant));

/** How many plants a planting holds. A block with a count (bulbs in a pot) holds that many. */
export function plantCount(pl: Planting, plant: Plant): number {
  const end = pl.endPoint ?? [pl.x, pl.y];
  if (pl.layout === 'row') return pl.count ?? rowCount([pl.x, pl.y], end, plant.size.spacingMm);
  if (pl.layout === 'block') {
    if (pl.count) return pl.count;
    const { cols, rows } = gridOf(pl, plant);
    return cols * rows;
  }
  return 1;
}

/** The golden angle, for setting plants out evenly in a circle as seeds sit in a sunflower. */
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** n points spread evenly over the oval inside a box: a pot of bulbs. */
function evenlyIn(a: Point, b: Point, n: number): Point[] {
  const [cx, cy] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if (n <= 1) return [[Math.round(cx), Math.round(cy)]];
  const [rx, ry] = [Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2];
  const out: Point[] = [];
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt((i + 0.5) / n);
    out.push([Math.round(cx + rx * r * Math.cos(i * GOLDEN)), Math.round(cy + ry * r * Math.sin(i * GOLDEN))]);
  }
  return out;
}

/** What a count of this plant is a count of: garlic goes in as cloves and onions as sets, not as plants. */
export function countWord(plant: Plant): string {
  const from = plant.sowing?.length && plant.sowing.every((s) => s.from && s.from === plant.sowing![0]!.from) ? plant.sowing[0]!.from : undefined;
  return from === 'cloves' || from === 'sets' || from === 'tubers' ? from : 'plants';
}

/** Where each plant in a planting sits. */
export function plantPositions(pl: Planting, plant: Plant): Point[] {
  const start: Point = [pl.x, pl.y];
  const end = pl.endPoint ?? start;
  if (pl.layout === 'row') {
    const n = Math.min(MOST_SET_OUT, Math.max(1, plantCount(pl, plant)));
    if (n === 1) return [start];
    const out: Point[] = [];
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      out.push([Math.round(start[0] + (end[0] - start[0]) * t), Math.round(start[1] + (end[1] - start[1]) * t)]);
    }
    return out;
  }
  if (pl.layout === 'block') {
    // A block with its own count (bulbs in a round pot): that many, spread evenly over the pot.
    if (pl.count) return evenlyIn(start, end, Math.min(MOST_SET_OUT, pl.count));
    // A grid centred in the rectangle, so plants sit half a spacing in from its edges.
    const [sx, sy] = blockSpacing(start, end, plant.size.spacingMm, rowSpacingOf(plant));
    const { cols, rows } = gridOf(pl, plant);
    const x0 = Math.min(start[0], end[0]) + (Math.abs(end[0] - start[0]) - (cols - 1) * sx) / 2;
    const y0 = Math.min(start[1], end[1]) + (Math.abs(end[1] - start[1]) - (rows - 1) * sy) / 2;
    const out: Point[] = [];
    // Too many to set out: fewer rows and fewer in each, spread evenly over the whole block.
    const thin = cols * rows > MOST_SET_OUT;
    const showRows = thin ? Math.min(rows, MOST_SET_OUT, Math.max(1, Math.round(Math.sqrt((MOST_SET_OUT * rows) / cols)))) : rows;
    const showCols = thin ? Math.max(1, Math.min(cols, Math.floor(MOST_SET_OUT / showRows))) : cols;
    for (let r = 0; r < showRows; r++)
      for (let c = 0; c < showCols; c++) out.push([Math.round(x0 + Math.floor(((c + 0.5) * cols) / showCols) * sx), Math.round(y0 + Math.floor(((r + 0.5) * rows) / showRows) * sy)]);
    return out;
  }
  return [start];
}

/** The outline of the plants themselves: a point, a line, or an upright rectangle. */
export type PlantingShape = { kind: 'point'; p: Point } | { kind: 'segment'; a: Point; b: Point } | { kind: 'rect'; min: Point; max: Point };

export function plantingShape(pl: Planting, plant: Plant): PlantingShape {
  const pts = plantPositions(pl, plant);
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  if (pts.length === 1) return { kind: 'point', p: first };
  if (pl.layout === 'row') return { kind: 'segment', a: first, b: last };
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const min: Point = [Math.min(...xs), Math.min(...ys)];
  const max: Point = [Math.max(...xs), Math.max(...ys)];
  if (min[0] === max[0] || min[1] === max[1]) return { kind: 'segment', a: min, b: max };
  return { kind: 'rect', min, max };
}

export const isActive = (pl: Planting) => !pl.removedOn;
export const activePlantings = (g: Garden) => g.plantings.filter(isActive);

/** What's on your Want to grow list and not in the garden yet, as itself or as a kind of it. */
export function stillWanted(g: Garden, plantOf: (id: string) => Plant): string[] {
  const here = new Set(activePlantings(g).flatMap((p) => [p.plantId, plantOf(p.plantId).varietyOf ?? p.plantId]));
  return [...new Set(g.wishlist)].filter((id) => !here.has(id));
}

// ---------- Edits. Each returns a new Garden, so each is one undo step. ----------

/** Already in the ground: when it went in, the stage it's at now, and when it got there (left out when that's not known). */
export interface InGroundAt {
  date: string;
  stage: Stage;
  reached?: string;
}

/**
 * What "Already in the ground" says for a date and, if chosen, a stage. This month, the stage was reached today.
 * Flowering or harvesting is what it's doing now, whenever it went in. Growing, from earlier: not known.
 */
export function inGroundChoice(plant: Plant | null, date: string, today: string, stage?: Stage): InGroundAt {
  const s = stage ?? (plant ? inGroundDefault(plant, date, today) : 'transplanted');
  return date === today || isCropping(s) ? { date, stage: s, reached: today } : { date, stage: s };
}

/**
 * Where something already in the ground is in its life. It went in on `date`, sown there (or under cover) or planted;
 * a later stage is dated only if you know when it got there, so the timeline carries on from it rather than replaying
 * the months since.
 */
function inGroundAs(plant: Plant, pl: Planting, given: InGroundAt): void {
  // A stage not on its path (ticked before the plant was chosen): its usual one for when it went in. The day given was
  // for the stage it can't reach, so it only stands if it's also the day it went in.
  const onPath = inGroundStages(plant).includes(given.stage);
  const at = onPath ? given : { date: given.date, stage: inGroundDefault(plant, given.date, given.reached ?? ''), ...(given.reached === given.date ? { reached: given.reached } : {}) };
  const sown = at.stage === 'sown' || at.stage === 'germinated' || (sowingOf(plant) === 'direct' && at.stage !== 'transplanted');
  if (sown) pl.sownOn = at.date;
  else pl.stageDates = { transplanted: at.date };
  if (at.stage === 'sown' || at.stage === 'transplanted') {
    if (at.stage === 'transplanted') pl.stage = 'transplanted';
    return;
  }
  pl.stage = at.stage;
  if (at.reached) pl.stageDates = { ...pl.stageDates, [at.stage]: at.reached };
}

/**
 * A new planting. `growing`: already in the ground rather than planned, best given as when it went in and its stage,
 * so its jobs, care and next year's draft go from there. `true` is planted out, on a day not known.
 */
export function makePlanting(plant: Plant, featureId: string, layout: Layout, start: Point, end?: Point, growing: boolean | InGroundAt | null = false): Planting {
  const pl: Planting = { id: newId('p'), plantId: plant.id, featureId, x: Math.round(start[0]), y: Math.round(start[1]), layout };
  // A weed is already there when you mark it.
  if (growing === true || (!growing && plant.category === 'weed')) pl.stage = 'transplanted';
  else if (growing) inGroundAs(plant, pl, growing);
  if (layout !== 'single' && end) pl.endPoint = [Math.round(end[0]), Math.round(end[1])];
  if (layout === 'row') pl.count = rowCount(start, end ?? start, plant.size.spacingMm);
  return pl;
}

export const addPlanting = (g: Garden, pl: Planting): Garden => ({ ...g, plantings: [...g.plantings, pl] });

/** "Tomato (Sungold)" when a variety is set on the planting, otherwise the plant's common name. */
export const plantingName = (pl: Pick<Planting, 'variety'>, plant: Pick<Plant, 'commonName'>): string =>
  pl.variety?.trim() ? `${plant.commonName} (${pl.variety.trim()})` : plant.commonName;

/** Sets the variety name on these plantings, or clears it when blank. */
export function setPlantingVariety(g: Garden, ids: string[], variety: string): Garden {
  const clean = variety.trim().slice(0, 80);
  const set = new Set(ids);
  return {
    ...g,
    plantings: g.plantings.map((p) => {
      if (!set.has(p.id)) return p;
      if (clean) return { ...p, variety: clean };
      const { variety: _gone, ...rest } = p;
      return rest;
    }),
  };
}

export function updatePlanting(g: Garden, id: string, patch: Partial<Planting>): Garden {
  if (!g.plantings.some((p) => p.id === id)) return g;
  return { ...g, plantings: g.plantings.map((p) => (p.id === id ? { ...p, ...patch } : p)) };
}

const shiftPoint = (p: Point, dx: number, dy: number): Point => [Math.round(p[0] + dx), Math.round(p[1] + dy)];

export const shiftPlanting = (pl: Planting, dx: number, dy: number): Planting => ({
  ...pl,
  x: Math.round(pl.x + dx),
  y: Math.round(pl.y + dy),
  ...(pl.endPoint ? { endPoint: shiftPoint(pl.endPoint, dx, dy) } : {}),
});

/** Moves a planting. If its first plant lands in a different bed, it now belongs to that bed. */
export function movePlanting(g: Garden, id: string, dx: number, dy: number): Garden {
  if (dx === 0 && dy === 0) return g;
  return {
    ...g,
    plantings: g.plantings.map((p) => {
      if (p.id !== id) return p;
      const moved = shiftPlanting(p, dx, dy);
      // Along a fence and still by it: it stays on the fence, not the lawn in front.
      const was = g.features.find((f) => f.id === p.featureId);
      if (was && isSupport(was) && holdsPoint(was, [moved.x, moved.y])) return moved;
      const bed = containerAt(g, [moved.x, moved.y]);
      return bed && bed.id !== p.featureId ? { ...moved, featureId: bed.id } : moved;
    }),
  };
}

export { EDGE_MM };

/** Inside, or on the edge: a plant right at the edge of a bed is still in it. */
export const insideBed = (p: Point, poly: Point[]): boolean => pointInPolygon(p, poly) || onEdgeOf(p, poly);

/** Whether a move took a planting out of the bed or pot it was in: not to another one, and not within it. */
export function leftItsBed(before: Garden, after: Garden, id: string, plantOf: (id: string) => Plant): boolean {
  const inABed = (g: Garden) => {
    const pl = g.plantings.find((p) => p.id === id);
    const bed = pl && g.features.find((f) => f.id === pl.featureId);
    return !!pl && !!bed && isContainer(bed) && plantPositions(pl, plantOf(pl.plantId)).every((p) => insideBed(p, bed.footprint));
  };
  return inABed(before) && !inABed(after);
}

/** Removes a planting completely, with its notes. For crops you've finished with, use harvestPlantings. */
export function deletePlanting(g: Garden, id: string): Garden {
  const plantings = g.plantings.filter((p) => p.id !== id);
  if (plantings.length === g.plantings.length) return g;
  return { ...g, plantings, notes: g.notes.filter((n) => n.plantingId !== id) };
}

/** Marks plantings as harvested or cleared on a date. They leave the plan but stay in the bed's history. */
export function harvestPlantings(g: Garden, ids: string[], date: string): Garden {
  const set = new Set(ids);
  if (!g.plantings.some((p) => set.has(p.id) && isActive(p))) return g;
  return { ...g, plantings: g.plantings.map((p) => (set.has(p.id) && isActive(p) ? { ...p, removedOn: date } : p)) };
}

/** Puts a harvested planting back on the plan, with its clearing job to do again if ticking that took it off. */
export function restorePlanting(g: Garden, id: string): Garden {
  const p = g.plantings.find((x) => x.id === id);
  if (!p?.removedOn) return g;
  const { removedOn: _gone, ...rest } = p;
  return { ...g, jobsDone: g.jobsDone.filter((j) => !j.key.includes(`:clear-${id}:`)), plantings: g.plantings.map((x) => (x.id === id ? rest : x)) };
}

/** Clears a bed: every planting in it is marked harvested today. */
export const clearBed = (g: Garden, featureId: string, date: string): Garden =>
  harvestPlantings(g, g.plantings.filter((p) => p.featureId === featureId).map((p) => p.id), date);

/**
 * Clears several beds at once, as one undo step: every planting in them is marked harvested on the date, and stays in
 * each bed's history. With `only`, just the plantings it picks (what's finished, for an end-of-season tidy).
 */
export function clearBeds(g: Garden, featureIds: string[], date: string, only?: (pl: Planting) => boolean): Garden {
  const beds = new Set(featureIds);
  return harvestPlantings(g, g.plantings.filter((p) => beds.has(p.featureId) && isActive(p) && (!only || only(p))).map((p) => p.id), date);
}

// ---------- Copy and paste ----------

/** What a copy keeps: the plant, its size, layout and planned sowing. Not its stages, picks, batch or notes: it's a new planting. */
export function copyOfPlanting(pl: Planting): Planting {
  const { stage: _s, stageDates: _d, sownOn: _o, removedOn: _r, batch: _b, picks: _p, snoozeUntil: _z, ...rest } = pl;
  return { ...rest, id: newId('p') };
}

/** How much room each plant of a planting wants: its spacing, or a big single plant's spread. */
function roomOf(pl: Planting, plant: Plant): number {
  const sized = sizedPlant(plant, pl);
  return (pl.layout ?? 'single') === 'single' ? Math.max(sized.size.spacingMm, spreadOf(sized)) : plant.size.spacingMm;
}

/**
 * Where a copy of a planting can go: the nearest spot to `at` (by default, beside the original), in the bed or ground
 * there, where every one of its plants is in that bed and none sits closer to another plant than their spacing.
 * Returns the copy, moved there, or null when there's no room.
 */
export function placeCopy(g: Garden, pl: Planting, plantOf: (id: string) => Plant, at?: Point, into?: Feature): Planting | null {
  const bed = into ?? (at ? containerAt(g, at, plantOf(pl.plantId)) : (g.features.find((f) => f.id === pl.featureId) ?? null));
  if (!bed || bed.footprint.length < 3) return null;
  // A trellis, arch or obelisk with its climber already has no room.
  if (holdsOne(bed) && g.plantings.some((o) => o.featureId === bed.id && isActive(o))) return null;
  const plant = plantOf(pl.plantId);
  // Onto a fence: beside it where it's pasted, as one plant or a row along that stretch; then looked for room from there.
  if (isSupport(bed) && bed.id !== pl.featureId) {
    const { endPoint: _e, count: _c, ...rest } = pl;
    pl = { ...rest, ...alongSupport(bed, plant, pl.layout === 'row' && !holdsOne(bed) ? 'row' : 'one', at ?? [pl.x, pl.y]), featureId: bed.id };
    at = [pl.x, pl.y];
  }
  const room = roomOf(pl, plant);
  const mine = plantPositions(pl, plant);
  // The plants already there, each with the room it wants.
  const others = g.plantings
    .filter((o) => o.featureId === bed.id && isActive(o))
    .flatMap((o) => {
      const op = plantOf(o.plantId);
      const r = roomOf(o, op);
      return plantPositions(o, op).map((q) => ({ q, r }));
    });
  const xs = bed.footprint.map((q) => q[0]);
  const ys = bed.footprint.map((q) => q[1]);
  const step = Math.max(50, Math.round(room / 2));
  const rings = Math.min(80, Math.ceil(Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / step) + 1);
  const [ax, ay] = at ? [at[0] - pl.x, at[1] - pl.y] : [0, 0];
  // The corners first, then every plant: a block that's off the edge is ruled out quickly.
  const ends = mine.length > 2 ? [mine[0]!, mine[mine.length - 1]!] : [];
  const fits = (dx: number, dy: number) => {
    const inBed = (q: Point) => (isSupport(bed) ? holdsPoint(bed, [q[0] + dx, q[1] + dy]) : containerAt(g, [q[0] + dx, q[1] + dy])?.id === bed.id);
    if (!ends.every(inBed) || !mine.every(inBed)) return false;
    return mine.every(([x, y]) => others.every((o) => Math.hypot(x + dx - o.q[0], y + dy - o.q[1]) >= ((room + o.r) / 2) * 0.95));
  };
  for (let r = at ? 0 : 1; r <= rings; r++) {
    // Round this ring, nearest first.
    const ring: Point[] = [];
    for (let i = -r; i <= r; i++)
      for (let j = -r; j <= r; j++) if (Math.max(Math.abs(i), Math.abs(j)) === r) ring.push([ax + i * step, ay + j * step]);
    ring.sort((a, b) => Math.hypot(a[0] - ax, a[1] - ay) - Math.hypot(b[0] - ax, b[1] - ay));
    for (const [dx, dy] of ring) if (fits(dx, dy)) return { ...shiftPlanting(copyOfPlanting(pl), dx, dy), featureId: bed.id };
  }
  return null;
}

/** Copies a planting into the nearest spot that fits (beside it, or by `at`). Returns the garden and the copy's id, or null for no room. */
export function duplicatePlanting(g: Garden, id: string, plantOf: (id: string) => Plant, at?: Point): [Garden, string | null] {
  const pl = g.plantings.find((p) => p.id === id);
  const copy = pl ? placeCopy(g, pl, plantOf, at) : null;
  return copy ? [addPlanting(g, copy), copy.id] : [g, null];
}

/** A row with a different number of plants; the ends stay where they are. */
export function setRowCount(g: Garden, id: string, count: number): Garden {
  const n = Math.max(1, Math.min(MAX_PLANTS, Math.round(count)));
  return updatePlanting(g, id, { count: n });
}

// ---------- Status: planned, sown, growing, cleared ----------
// A coarse summary of the planting's stage (src/lifecycle/stages.ts), for chips and jobs.

export type Status = 'planned' | 'sown' | 'growing' | 'cleared';

export const STATUS_LABEL: Record<Status, string> = { planned: 'Planned', sown: 'Sown', growing: 'Growing', cleared: 'Cleared' };

/** Where a planting is in its life: planned, sown (up to hardening off), growing (planted out or later), or cleared. */
export function plantingStatus(pl: Planting): Status {
  const s = currentStage(pl);
  if (s === 'planned' || s === 'cleared') return s;
  return isGrowingStage(s) ? 'growing' : 'sown';
}

/** Sets plantings to planned, sown (on a date) or growing (planted out). Clearing has its own edit, harvestPlantings. */
export function setStatus(g: Garden, ids: string[], status: 'planned' | 'sown' | 'growing', date: string): Garden {
  return setStage(g, ids, status === 'growing' ? 'transplanted' : status, date);
}

// ---------- Close or row spacing ----------

/** The garden's spacing style; close planting in beds unless you've chosen rows. */
export const spacingStyle = (g: Garden): SpacingStyle => g.spacing ?? 'close';

/**
 * A plant as this garden grows it. With close spacing, plants are set the close distance apart each way,
 * in rows and blocks alike, and drawn no wider than that, as they touch when grown close.
 * Plants without a close spacing (fruit trees, shrubs) keep their usual spacing.
 */
export function asGrown(plant: Plant, style: SpacingStyle): Plant {
  const close = plant.size.closeSpacingMm;
  if (style !== 'close' || !close) return plant;
  return { ...plant, size: { ...plant.size, spacingMm: close, rowSpacingMm: close, spreadMm: Math.min(plant.size.spreadMm ?? close, close) } };
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * When something already in the ground might have gone in: this month (today), then each month back over the last
 * year (its 15th), then over a year ago. The first is the default.
 */
export function inGroundOptions(today: string): { label: string; date: string }[] {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const out = [{ label: 'This month', date: today }];
  for (let back = 1; back <= 11; back++) {
    const mm = ((m - back - 1 + 12) % 12) + 1;
    const yy = m - back < 1 ? y - 1 : y;
    out.push({ label: `${MONTH_NAMES[mm - 1]}${yy === y ? '' : ` ${yy}`}`, date: `${yy}-${String(mm).padStart(2, '0')}-15` });
  }
  const back = (years: number) => `${y - years}-${String(m).padStart(2, '0')}-01`;
  out.push({ label: 'Over a year ago', date: back(1) }, { label: 'Two years ago', date: back(2) }, { label: 'Three years ago or more', date: back(3) });
  return out;
}

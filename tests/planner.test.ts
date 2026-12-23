// Tests for milestone 0.59.0: unified 2.5D / 3D maquette geometry builders
// (flora.ts, structures.ts) and additive scene flags (toMake, nextDoor, treeType).

import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { stageLook } from '../src/art/plants';
import { newGarden } from '../src/model/defaults';
import { addFeature, makeFeature, rectPoints } from '../src/model/features';
import { makeTree, treeType } from '../src/model/trees';
import {
  BLOOMS,
  CROP_KINDS,
  PLANT_FORMS,
  type Garden,
  type Plant,
  type PlantArt,
  type Point,
} from '../src/model/types';
import { buildPlantGeometry, buildTreeGeometry } from '../src/planner/flora';
import {
  applyDimensionEdit,
  applyHandleDrag,
  calibrateTrace,
  dimensionsFor,
  dropStickerInGarden,
  handlesFor,
  makeParametricBoundary,
  moveTrace,
  snapMove,
} from '../src/planner/edit';
import {
  buildBedGeometry,
  buildColdFrameGeometry,
  buildCompostGeometry,
  buildFenceGeometry,
  buildGreenhouseGeometry,
  buildHedgeGeometry,
  buildPlanterGeometry,
  buildPlinthGeometry,
  buildPotGeometry,
  buildRibbonGeometry,
  buildRoofGeometry,
  buildSupportGeometry,
  buildWallGeometry,
  insetPolygon,
} from '../src/planner/structures';
import { unknownPlant } from '../src/planting/place';
import { buildScene, roofOf, type Solid, type Tree3 } from '../src/three/scene';

const area = (x: number, y: number, w: number, h: number): Point[] => rectPoints({ x, y, w, h });

function assertValidGeo(g: THREE.BufferGeometry, opts: { requireColor?: boolean; maxVerts?: number } = {}) {
  const pos = g.getAttribute('position');
  const norm = g.getAttribute('normal');
  expect(pos, 'position attribute missing').toBeDefined();
  expect(norm, 'normal attribute missing').toBeDefined();
  expect(pos.count).toBeGreaterThan(0);
  if (opts.maxVerts) expect(pos.count).toBeLessThanOrEqual(opts.maxVerts);
  let bad = '';
  for (let i = 0; i < pos.count; i++) {
    if (
      !Number.isFinite(pos.getX(i)) ||
      !Number.isFinite(pos.getY(i)) ||
      !Number.isFinite(pos.getZ(i)) ||
      !Number.isFinite(norm.getX(i)) ||
      !Number.isFinite(norm.getY(i)) ||
      !Number.isFinite(norm.getZ(i))
    ) {
      bad = `Non-finite position/normal at vertex ${i}`;
      break;
    }
  }
  expect(bad).toBe('');
  if (opts.requireColor) {
    const col = g.getAttribute('color');
    expect(col, 'color attribute missing').toBeDefined();
    expect(col.count).toBe(pos.count);
    let badCol = '';
    for (let i = 0; i < col.count; i++) {
      if (!Number.isFinite(col.getX(i)) || !Number.isFinite(col.getY(i)) || !Number.isFinite(col.getZ(i))) {
        badCol = `Non-finite colour at vertex ${i}`;
        break;
      }
    }
    expect(badCol).toBe('');
  }
}

function fakePlant(art: PlantArt): Plant {
  return {
    ...unknownPlant('test'),
    commonName: 'Test plant',
    art,
    flowerMonths: [5, 6],
    cropping: { harvestMonths: [7, 8] },
    lifePath: { flowering: true },
  };
}

describe('planner flora geometry', () => {
  it('builds valid vertex-coloured geometry for every plant form', () => {
    for (const form of PLANT_FORMS) {
      const art: PlantArt = {
        form,
        leaf: form === 'grass' ? 'strap' : 'broad',
        foliage: '#5a8a4a',
        flower: '#e8c448',
        bloom: 'daisy',
        crop: { kind: 'fruit', colour: '#c8342a' },
      };
      const look = stageLook('harvesting', fakePlant(art));
      const g = buildPlantGeometry(art, look, 600, 700, 42);
      assertValidGeo(g, { requireColor: true, maxVerts: 8000 });
      g.dispose();
    }
  });

  it('builds valid geometry for every bloom and crop kind', () => {
    for (const bloom of BLOOMS) {
      const art: PlantArt = { form: 'mound', leaf: 'broad', foliage: '#527f42', flower: '#d96c8e', bloom };
      const g = buildPlantGeometry(art, { ...stageLook('flowering', fakePlant(art)), flowers: true }, 500, 450, 7);
      assertValidGeo(g, { requireColor: true });
      g.dispose();
    }
    for (const kind of CROP_KINDS) {
      const form = kind === 'head' || kind === 'root' || kind === 'stem' ? 'rosette' : 'upright';
      const art: PlantArt = { form, leaf: 'broad', foliage: '#4f7a3e', crop: { kind, colour: '#d87a2e' } };
      const g = buildPlantGeometry(art, { ...stageLook('harvesting', fakePlant(art)), crop: true }, 500, 500, 11);
      assertValidGeo(g, { requireColor: true });
      g.dispose();
    }
  });

  it('handles every life stage and winter state deterministically', () => {
    const art: PlantArt = { form: 'upright', leaf: 'lobed', foliage: '#4d7c3e', flower: '#efd145', bloom: 'daisy', crop: { kind: 'fruit', colour: '#c9382c' } };
    const p = fakePlant(art);
    const states = [
      stageLook('planned', p),
      { ...stageLook('germinated', p), seedling: true, grow: 0.3 },
      stageLook('transplanted', p),
      stageLook('vegetative', p),
      stageLook('flowering', p),
      stageLook('harvesting', p),
      { ...stageLook('vegetative', p), bare: true },
      { ...stageLook('vegetative', p), dormant: true },
    ];
    for (const look of states) {
      const g1 = buildPlantGeometry(art, look, 500, 900, 19);
      const g2 = buildPlantGeometry(art, look, 500, 900, 19);
      assertValidGeo(g1, { requireColor: true });
      expect(g1.getAttribute('position').count).toBe(g2.getAttribute('position').count);
      g1.dispose();
      g2.dispose();
    }
  });

  it('builds valid tree geometry for every tree shape, birch bark, blossom, and fruit', () => {
    const shapes: Tree3['shape'][] = ['round', 'oval', 'columnar', 'conical', 'spreading', 'weeping'];
    for (const shape of shapes) {
      const t: Tree3 = {
        id: `t-${shape}`,
        name: shape,
        centre: [0, 0],
        heightMm: 5000,
        spreadMm: 3600,
        shape,
        bare: false,
        foliage: '#5d8649',
        leaf: shape === 'conical' ? 'needle' : 'broad',
        blossom: '#f6d8e4',
        fruit: '#c43e2d',
        ...(shape === 'oval' ? { treeType: 'silver-birch' } : {}),
      };
      const g = buildTreeGeometry(t);
      assertValidGeo(g, { requireColor: true });
      g.dispose();

      const bare = buildTreeGeometry({ ...t, bare: true, blossom: undefined, fruit: undefined });
      assertValidGeo(bare, { requireColor: true });
      bare.dispose();
    }
  });
});

describe('planner maquette structures', () => {
  it('insets rectangles (CCW and CW), L-shapes, and rejects overly narrow shapes', () => {
    const ccw = area(0, 0, 2000, 1000);
    const inCcw = insetPolygon(ccw, 50);
    expect(inCcw).not.toBeNull();
    expect(inCcw!.length).toBe(4);
    expect(Math.min(...inCcw!.map((p) => p[0]))).toBeCloseTo(50, 1);

    const cw = [...ccw].reverse();
    const inCw = insetPolygon(cw, 50);
    expect(inCw).not.toBeNull();
    expect(Math.min(...inCw!.map((p) => p[0]))).toBeCloseTo(50, 1);

    const lShape: Point[] = [
      [0, 0],
      [3000, 0],
      [3000, 1000],
      [1000, 1000],
      [1000, 3000],
      [0, 3000],
    ];
    expect(insetPolygon(lShape, 60)).not.toBeNull();
    expect(insetPolygon(area(0, 0, 80, 1000), 50)).toBeNull();
  });

  it('builds beds, pots, planters, roofs, greenhouses, cold frames, fences, walls, hedges, compost, and supports', () => {
    const bedTimber: Solid = { id: 'b1', name: 'Bed', kind: 'bed', polygon: area(0, 0, 2400, 1200), heightMm: 300, edging: 'timber' };
    const bt = buildBedGeometry(bedTimber);
    assertValidGeo(bt.rim!);
    assertValidGeo(bt.posts!);
    assertValidGeo(bt.soil);

    const bedBrick = buildBedGeometry({ ...bedTimber, edging: 'brick' });
    assertValidGeo(bedBrick.rim!);
    expect(bedBrick.posts).toBeUndefined();
    assertValidGeo(bedBrick.soil);

    const bedStone = buildBedGeometry({ ...bedTimber, edging: 'stone' });
    assertValidGeo(bedStone.rim!);
    assertValidGeo(bedStone.soil);

    const border = buildBedGeometry({ ...bedTimber, edging: undefined });
    expect(border.rim).toBeUndefined();
    assertValidGeo(border.soil);

    const pot = buildPotGeometry({ id: 'p1', name: 'Pot', kind: 'pot', polygon: area(0, 0, 400, 400), circle: { centre: [500, 500], radiusMm: 220 }, heightMm: 350 });
    assertValidGeo(pot.body);
    assertValidGeo(pot.soil);

    const planter = buildPlanterGeometry({ id: 'pl1', name: 'Planter', kind: 'planter', polygon: area(0, 0, 1000, 350), heightMm: 280 });
    assertValidGeo(planter.body);
    assertValidGeo(planter.soil);

    const shedFeat = makeFeature('building', { area: area(0, 0, 2400, 1800) });
    const shed: Solid = { id: 's1', name: 'Shed', kind: 'building', polygon: shedFeat.footprint, heightMm: 2400, roof: roofOf(shedFeat, 2400)! };
    assertValidGeo(buildRoofGeometry(shed));

    const ghFeat = makeFeature('greenhouse', { area: area(0, 0, 1800, 2400) });
    const gh: Solid = { id: 'g1', name: 'Greenhouse', kind: 'greenhouse', polygon: ghFeat.footprint, heightMm: 2200, roof: roofOf(ghFeat, 2200)! };
    const ghGeo = buildGreenhouseGeometry(gh);
    assertValidGeo(ghGeo.base);
    assertValidGeo(ghGeo.frame);
    assertValidGeo(ghGeo.glass);

    const cf = buildColdFrameGeometry({ id: 'c1', name: 'Frame', kind: 'cold-frame', polygon: area(0, 0, 1200, 800), heightMm: 400 });
    assertValidGeo(cf.box);
    assertValidGeo(cf.lid);
    assertValidGeo(cf.frame);

    const fence = buildFenceGeometry({ id: 'f1', name: 'Fence', kind: 'fence', polygon: area(0, 0, 5000, 60), line: [[0, 30], [5000, 30]], heightMm: 1800 });
    assertValidGeo(fence.panels);
    assertValidGeo(fence.posts);

    const wall = buildWallGeometry({ id: 'w1', name: 'Wall', kind: 'wall', polygon: area(0, 0, 4000, 200), heightMm: 1600 });
    assertValidGeo(wall.body);
    assertValidGeo(wall.coping);

    assertValidGeo(buildHedgeGeometry({ id: 'h1', name: 'Hedge', kind: 'hedge', polygon: area(0, 0, 3000, 600), heightMm: 1500 }));

    const comp = buildCompostGeometry({ id: 'cp1', name: 'Compost', kind: 'compost', polygon: area(0, 0, 1000, 1000), heightMm: 1000 });
    assertValidGeo(comp.frame);
    assertValidGeo(comp.fill);

    assertValidGeo(buildSupportGeometry({ id: 'sup1', name: 'Trellis', kind: 'fence', polygon: area(0, 0, 1800, 60), line: [[0, 30], [1800, 30]], heightMm: 1800, support: 'trellis' }));
    assertValidGeo(buildSupportGeometry({ id: 'sup2', name: 'Arch', kind: 'other', polygon: area(0, 0, 1400, 500), heightMm: 2200, support: 'arch' }));
    assertValidGeo(buildSupportGeometry({ id: 'sup3', name: 'Obelisk', kind: 'other', polygon: area(0, 0, 500, 500), circle: { centre: [250, 250], radiusMm: 250 }, heightMm: 1800, support: 'obelisk' }));

    assertValidGeo(buildPlinthGeometry(area(0, 0, 6000, 4000)));
    assertValidGeo(buildRibbonGeometry([[0, 0], [1000, 500], [2000, 200]], 60, 0.01));
  });
});

describe('scene additive flags', () => {
  it('propagates toMake, nextDoor, and treeType into Scene3', () => {
    let g: Garden = { ...newGarden(), boundary: area(0, 0, 8000, 6000) };
    g = addFeature(g, { ...makeFeature('bed', { area: area(1000, 1000, 2000, 1000) }), toMake: true, name: 'New bed' });
    g = addFeature(g, { ...makeFeature('building', { area: area(8200, 1000, 2000, 2000) }), nextDoor: true, name: 'Neighbour shed' });
    g = addFeature(g, { ...makeTree(treeType('silver-birch')!, 'medium', [4000, 4000]), nextDoor: true });

    const s = buildScene({ garden: g, plantOf: unknownPlant, date: '2027-07-01' });
    expect(s.solids.find((x) => x.name === 'New bed')?.toMake).toBe(true);
    expect(s.solids.find((x) => x.name === 'Neighbour shed')?.nextDoor).toBe(true);
    const birch = s.trees.find((t) => t.name === 'Silver birch');
    expect(birch?.nextDoor).toBe(true);
    expect(birch?.treeType).toBe('silver-birch');
  });
});

describe('Plot Studio edit math (0.60.0)', () => {
  it('snaps moving beds to nearby edges with magnetic guides, or respects snap off', () => {
    let g: Garden = { ...newGarden(), boundary: area(0, 0, 8000, 6000) };
    const b1 = { ...makeFeature('bed', { area: area(1000, 1000, 2000, 1000) }), name: 'Bed 1' };
    const b2 = { ...makeFeature('bed', { area: area(1080, 3000, 2000, 1000) }), name: 'Bed 2' };
    g = addFeature(addFeature(g, b1), b2);

    const snapped = snapMove(g, { type: 'feature', id: b2.id }, -50, 0, { snap: true });
    expect(snapped.dx).toBe(-80);
    expect(snapped.guides.some((ln) => ln.axis === 'x' && ln.atMm === 1000)).toBe(true);

    const free = snapMove(g, { type: 'feature', id: b2.id }, -37, 13, { snap: false });
    expect(free).toEqual({ dx: -37, dy: 13, guides: [] });
  });

  it('builds handles and dimensions for rectangles, circles, lines, and L-shape boundaries', () => {
    let g: Garden = { ...newGarden(), boundary: makeParametricBoundary('l-shape', 8000, 6000, 3000, 2000) };
    const bed = makeFeature('bed', { area: area(1000, 1000, 2400, 1200) });
    const pot = makeFeature('pot', { circle: { centre: [5000, 2000], radiusMm: 200 } });
    const fence = makeFeature('fence', { line: [[0, 6000], [5000, 6000]] });
    g = addFeature(addFeature(addFeature(g, bed), pot), fence);

    const bh = handlesFor(g, { type: 'feature', id: bed.id });
    expect(bh.filter((h) => h.kind === 'corner')).toHaveLength(4);
    expect(bh.filter((h) => h.kind === 'rotate')).toHaveLength(1);
    expect(dimensionsFor(g, { type: 'feature', id: bed.id }).map((d) => d.label)).toEqual(['2.4 m', '1.2 m']);

    expect(handlesFor(g, { type: 'feature', id: pot.id }).map((h) => h.kind)).toEqual(['radius']);
    expect(dimensionsFor(g, { type: 'feature', id: pot.id })[0]?.label).toBe('Ø 40 cm');

    expect(handlesFor(g, { type: 'feature', id: fence.id })).toHaveLength(2);
    expect(dimensionsFor(g, { type: 'feature', id: fence.id })[0]?.label).toBe('5 m');

    expect(handlesFor(g, { type: 'boundary' })).toHaveLength(6);
    expect(dimensionsFor(g, { type: 'boundary' })).toHaveLength(6);
  });

  it('resizes rectangles keeping opposite corner pinned, resizes circles, moves vertices, and rotates in 15° steps', () => {
    let g: Garden = { ...newGarden(), boundary: makeParametricBoundary('rect', 8000, 6000) };
    const bed = makeFeature('bed', { area: area(1000, 1000, 2000, 1000) });
    const pot = makeFeature('pot', { circle: { centre: [5000, 2000], radiusMm: 200 } });
    g = addFeature(addFeature(g, bed), pot);

    const corner2 = handlesFor(g, { type: 'feature', id: bed.id }).find((h) => h.kind === 'corner' && h.index === 2)!;
    const resized = applyHandleDrag(g, { type: 'feature', id: bed.id }, corner2, [4000, 2500], { snap: true });
    const rBed = resized.features.find((f) => f.id === bed.id)!;
    expect(rBed.footprint[0]).toEqual([1000, 1000]);
    expect(rBed.footprint[2]).toEqual([4000, 2500]);

    const radH = handlesFor(g, { type: 'feature', id: pot.id })[0]!;
    const biggerPot = applyHandleDrag(g, { type: 'feature', id: pot.id }, radH, [5350, 2000], { snap: true });
    expect(biggerPot.features.find((f) => f.id === pot.id)?.circle?.radiusMm).toBe(350);

    const rotH = handlesFor(g, { type: 'feature', id: bed.id }).find((h) => h.kind === 'rotate')!;
    const turned = applyHandleDrag(g, { type: 'feature', id: bed.id }, rotH, [2000 - 1500, 1500], { snap: true });
    expect(turned.features.find((f) => f.id === bed.id)?.footprint).not.toEqual(bed.footprint);

    const vH = handlesFor(g, { type: 'boundary' })[1]!;
    const movedB = applyHandleDrag(g, { type: 'boundary' }, vH, [9000, 0], { snap: true });
    expect(movedB.boundary[1]).toEqual([9000, 0]);
  });

  it('applies inline dimension edits (metric, imperial, diameter, edge) and rejects invalid values', () => {
    let g: Garden = { ...newGarden(), boundary: makeParametricBoundary('rect', 8000, 6000) };
    const bed = makeFeature('bed', { area: area(1000, 1000, 2000, 1000) });
    const pot = makeFeature('pot', { circle: { centre: [5000, 2000], radiusMm: 200 } });
    g = addFeature(addFeature(g, bed), pot);

    const wDim = dimensionsFor(g, { type: 'feature', id: bed.id })[0]!;
    const updatedW = applyDimensionEdit(g, { type: 'feature', id: bed.id }, wDim, '3.2 m')!;
    expect(dimensionsFor(updatedW, { type: 'feature', id: bed.id })[0]?.label).toBe('3.2 m');

    const imperial = applyDimensionEdit(g, { type: 'feature', id: bed.id }, wDim, '6 ft')!;
    expect(dimensionsFor(imperial, { type: 'feature', id: bed.id })[0]?.lengthMm).toBe(1829);

    const diaDim = dimensionsFor(g, { type: 'feature', id: pot.id })[0]!;
    const updatedPot = applyDimensionEdit(g, { type: 'feature', id: pot.id }, diaDim, '50')!;
    expect(updatedPot.features.find((f) => f.id === pot.id)?.circle?.radiusMm).toBe(250);

    const edgeDim = dimensionsFor(g, { type: 'boundary' })[0]!;
    const updatedEdge = applyDimensionEdit(g, { type: 'boundary' }, edgeDim, '10')!;
    expect(updatedEdge.boundary[1]?.[0]).toBe(10000);

    expect(applyDimensionEdit(g, { type: 'feature', id: bed.id }, wDim, 'abc')).toBeNull();
    expect(applyDimensionEdit(g, { type: 'feature', id: bed.id }, wDim, '0')).toBeNull();
  });

  it('creates parametric boundaries, drops numbered beds, and calibrates/moves trace photos', () => {
    const rect = makeParametricBoundary('rect', 6000, 4000);
    expect(rect).toHaveLength(4);
    const lShape = makeParametricBoundary('l-shape', 8000, 6000, 3000, 2000);
    expect(lShape).toHaveLength(6);

    const g: Garden = { ...newGarden(), boundary: rect };
    const first = dropStickerInGarden(g, 'raised-bed', [3000, 2000], true)!;
    expect(first.label).toBe('Bed');
    const second = dropStickerInGarden(first.garden, 'small-bed', [3000, 2000], true)!;
    expect(second.label).toBe('Bed 2');

    const trace = { x: 0, y: 0, widthMm: 5000, opacity: 0.5, calibrated: false };
    const cal = calibrateTrace(trace, [1000, 1000], [3000, 1000], 4000)!;
    expect(cal.calibrated).toBe(true);
    expect(cal.widthMm).toBe(10000);
    expect(moveTrace(cal, 250, -150)).toMatchObject({ x: cal.x + 250, y: cal.y - 150 });
  });
});

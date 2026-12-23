// Tests for milestone 0.61.0: Schema 30 Planting.zone migration/validation,
// bed-local zones & automatic reflow, and 12-month One-tap Relay Planting.

import { describe, expect, it } from 'vitest';
import flowers from '../data/plants/flower.json';
import fruit from '../data/plants/fruit.json';
import herbs from '../data/plants/herb.json';
import shrubs from '../data/plants/shrub.json';
import vegetables from '../data/plants/vegetable.json';
import { newGarden } from '../src/model/defaults';
import { addFeature, makeFeature, rectPoints, rotateFeature, updateFeature } from '../src/model/features';
import { migrateGarden, SCHEMA_VERSION } from '../src/model/migrate';
import type { Garden, Plant, Point } from '../src/model/types';
import { validateGarden } from '../src/model/validate';
import { applyRelayPlanting, stripTimelinesForBed, suggestRelayCrops } from '../src/planner/relay';
import {
  bedFrame,
  bedLocalToWorld,
  makeStripZone,
  paintZoneInBed,
  recommendedStrips,
  reflowBedPlantings,
  worldToBedLocal,
  zoneCornersWorld,
  zoneToPlantingGeometry,
} from '../src/planner/zones';
import { addPlanting, makePlanting, plantCount, unknownPlant } from '../src/planting/place';
import { rotationGroup } from '../src/planting/rotation';
import { shoppingList } from '../src/planting/shopping';

const library = [...vegetables, ...herbs, ...fruit, ...flowers, ...shrubs] as Plant[];
const byId = new Map(library.map((p) => [p.id, p]));
const plantOf = (id: string) => byId.get(id) ?? unknownPlant(id);
const area = (x: number, y: number, w: number, h: number): Point[] => rectPoints({ x, y, w, h });

function sampleGarden(): { garden: Garden; bedId: string } {
  let g: Garden = {
    ...newGarden(),
    latitude: 52.0,
    longitude: -1.5,
    boundary: area(0, 0, 8000, 6000),
    soil: 'loam',
  };
  const bed = { ...makeFeature('bed', { area: area(1000, 1000, 2400, 1200) }), name: 'Veg Bed', edging: 'timber' as const };
  g = addFeature(g, bed);
  return { garden: g, bedId: bed.id };
}

describe('Schema 30: Planting.zone', () => {
  it('migrates v29 gardens cleanly to schema 30', () => {
    const old = { ...newGarden(), schemaVersion: 29 };
    const migrated = migrateGarden(old) as Garden;
    expect(SCHEMA_VERSION).toBe(30);
    expect(migrated.schemaVersion).toBe(30);
  });

  it('validates normalized Planting.zone bounds and rejects invalid zones', () => {
    const { garden, bedId } = sampleGarden();
    const valid = paintZoneInBed(garden, bedId, plantOf('lettuce'), makeStripZone(0, 4, 'strip'))!;
    expect(validateGarden(valid.garden)).toEqual([]);

    const badBounds: Garden = {
      ...valid.garden,
      plantings: [{ ...valid.planting, zone: { kind: 'strip', u0: 0.8, v0: 0, u1: 0.2, v1: 1 } }],
    };
    expect(validateGarden(badBounds).length).toBeGreaterThan(0);

    const outOfRange: Garden = {
      ...valid.garden,
      plantings: [{ ...valid.planting, zone: { kind: 'row', u0: -0.1, v0: 0, u1: 1.2, v1: 1 } }],
    };
    expect(validateGarden(outOfRange).length).toBeGreaterThan(0);

    const badKind: Garden = {
      ...valid.garden,
      plantings: [{ ...valid.planting, zone: { kind: 'circle' as never, u0: 0, v0: 0, u1: 1, v1: 1 } }],
    };
    expect(validateGarden(badKind).length).toBeGreaterThan(0);
  });
});

describe('bed-local zones and automatic reflow', () => {
  it('round-trips bed-local (u, v) coordinates on normal and rotated beds', () => {
    const { garden, bedId } = sampleGarden();
    const bed = garden.features.find((f) => f.id === bedId)!;
    const f = bedFrame(bed)!;
    const world = bedLocalToWorld(f, 0.25, 0.75);
    const [u, v] = worldToBedLocal(f, world);
    expect(u).toBeCloseTo(0.25, 2);
    expect(v).toBeCloseTo(0.75, 2);

    const rotatedG = rotateFeature(garden, bedId, 30);
    const rBed = rotatedG.features.find((x) => x.id === bedId)!;
    const rf = bedFrame(rBed)!;
    const rw = bedLocalToWorld(rf, 0.5, 0.5);
    const [ru, rv] = worldToBedLocal(rf, rw);
    expect(ru).toBeCloseTo(0.5, 2);
    expect(rv).toBeCloseTo(0.5, 2);
  });

  it('picks sensible strip counts and packs strip/row/block/spot zones', () => {
    const { garden, bedId } = sampleGarden();
    const bed = garden.features.find((f) => f.id === bedId)!;
    expect(recommendedStrips(bed)).toBe(4);
    expect(zoneCornersWorld(bed, makeStripZone(0, 4))).toHaveLength(4);

    const spot = zoneToPlantingGeometry(bed, { kind: 'spot', u0: 0.2, v0: 0.2, u1: 0.4, v1: 0.4 }, plantOf('courgette'));
    expect(spot.layout).toBe('single');

    const row = zoneToPlantingGeometry(bed, { kind: 'row', u0: 0, v0: 0.2, u1: 1, v1: 0.4 }, plantOf('carrot'));
    expect(row.layout).toBe('row');
    expect(row.count).toBeGreaterThan(5);

    const block = zoneToPlantingGeometry(bed, { kind: 'block', u0: 0, v0: 0, u1: 0.5, v1: 1 }, plantOf('lettuce'));
    expect(block.layout).toBe('block');
  });

  it('automatically reflows zoned plantings when a bed grows or rotates', () => {
    const { garden, bedId } = sampleGarden();
    const lettuce = plantOf('lettuce');
    const painted = paintZoneInBed(garden, bedId, lettuce, makeStripZone(0, 2, 'block'))!;
    const beforeCount = plantCount(painted.planting, lettuce);

    // Resize bed from 2.4 m wide to 4.0 m wide
    const wider = updateFeature(painted.garden, bedId, { footprint: area(1000, 1000, 4000, 1200) });
    const reflowed = reflowBedPlantings(wider, bedId, plantOf);
    const afterPl = reflowed.plantings.find((p) => p.id === painted.planting.id)!;
    expect(plantCount(afterPl, lettuce)).toBeGreaterThan(beforeCount);

    // Rotate bed 35° and reflow: row geometry keeps plants inside rotated soil area
    const turned = reflowBedPlantings(rotateFeature(reflowed, bedId, 35), bedId, plantOf);
    const turnedPl = turned.plantings.find((p) => p.id === painted.planting.id)!;
    expect(turnedPl.layout).toBe('row');
    expect(turnedPl.endPoint).toBeDefined();
  });
});

describe('One-tap Relay Planting (12-month timeline)', () => {
  it('detects open gaps after an early pea crop clears and maps legacy unzoned plantings', () => {
    const { garden, bedId } = sampleGarden();
    const peas = plantOf('pea');
    const pl = {
      ...makePlanting(peas, bedId, 'row', [1200, 1600], [1600, 1600]),
      sownOn: '2026-03-10',
      stage: 'vegetative' as const,
      stageDates: { germinated: '2026-03-22', vegetative: '2026-04-15' },
    };
    const g = addPlanting(garden, pl);
    const bed = g.features.find((f) => f.id === bedId)!;
    const lanes = stripTimelinesForBed(g, bed, plantOf, '2026-05-01', 2026);
    expect(lanes.length).toBe(4);
    expect(lanes[0]!.spans.length).toBe(1);
    expect(lanes[0]!.spans[0]!.plantId).toBe('pea');
    // Lane 0 should show a follow-on relay gap after peas finish, and lane 1 is completely open
    expect(lanes[0]!.gaps.some((gap) => gap.precedingPlantId === 'pea')).toBe(true);
    expect(lanes[1]!.gaps.length).toBeGreaterThan(0);
  });

  it('filters relay suggestions by rotation, soil, frost, and Shed lead-time', () => {
    const { garden, bedId } = sampleGarden();
    const bed = garden.features.find((f) => f.id === bedId)!;
    const julyGap = {
      id: 'gap-test',
      stripIndex: 0,
      zone: makeStripZone(0, 4),
      fromDate: '2026-07-15',
      untilDate: null,
      fromMonth: 7,
      toMonth: 11,
      precedingPlantId: 'pea',
      precedingName: 'Pea',
      label: 'After pea (Jul–Nov)',
    };
    const ideas = suggestRelayCrops(garden, bed, julyGap, library, plantOf, {
      todayIso: '2026-05-15',
      sunHoursJune: 8,
      limit: 5,
    });
    expect(ideas.length).toBeGreaterThanOrEqual(3);
    expect(ideas.length).toBeLessThanOrEqual(5);
    // Rotation must exclude legumes following peas
    for (const s of ideas) {
      expect(rotationGroup(s.plant)).not.toBe('legumes');
      expect(s.sowDate <= s.handoverDate).toBe(true);
    }

    // Applying a relay suggestion schedules it in the strip and puts it on the shopping list
    const chosen = ideas[0]!;
    const applied = applyRelayPlanting(garden, bed, julyGap, chosen)!;
    expect(applied.planting.zone?.strip).toBe(0);
    expect(applied.planting.sowBy).toBe(chosen.sowDate);
    expect(applied.planting.sowing).toBe(chosen.sowingMode);
    const shop = shoppingList(applied.garden, plantOf, '2026-05-15');
    expect(shop.some((item) => item.plantId === chosen.plant.id)).toBe(true);
  });

  it('rejects frost-tender crops before the last spring frost outdoors', () => {
    const { garden, bedId } = sampleGarden();
    const bed = garden.features.find((f) => f.id === bedId)!;
    const earlyGap = {
      id: 'gap-early',
      stripIndex: 0,
      zone: makeStripZone(0, 4),
      fromDate: '2026-03-10',
      untilDate: '2026-07-01',
      fromMonth: 3,
      toMonth: 7,
      label: 'Early open (Mar–Jul)',
    };
    const ideas = suggestRelayCrops(garden, bed, earlyGap, library, plantOf, {
      todayIso: '2026-02-15',
      sunHoursJune: 8,
      limit: 5,
    });
    expect(ideas.some((s) => s.plant.id === 'courgette' || s.plant.id === 'french-bean' || s.plant.id === 'basil')).toBe(false);
  });
});

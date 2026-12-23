// Release 58: varieties on plantings, harvests (metric, imperial, counts),
// retiring custom plants with history, and schema 29 migration.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blankPlant, emptyFilter, filterPlants, restoreUserPlant, retireUserPlant } from '../src/library/library';
import { newAppState } from '../src/model/defaults';
import { addFeature, makeFeature, rectPoints } from '../src/model/features';
import { migrateGarden, SCHEMA_VERSION } from '../src/model/migrate';
import { createStore } from '../src/model/store';
import type { Plant } from '../src/model/types';
import { validateGarden, validatePlant } from '../src/model/validate';
import { addPick, allPicksIn, deletePick, formatPick, formatWeight, harvestYears, picksIn } from '../src/planting/harvest';
import { addPlanting, makePlanting, plantingName, setPlantingVariety } from '../src/planting/place';
import { draftNextYear } from '../src/planting/rotation';
import { shoppingList } from '../src/planting/shopping';
import { parseFileText, toFile } from '../src/storage/file';
import { search } from '../src/ui/search';

const DIR = join(__dirname, '..', 'data', 'plants');
const library: Plant[] = readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .flatMap((f) => JSON.parse(readFileSync(join(DIR, f), 'utf8')));
const byId = new Map(library.map((p) => [p.id, p]));
const plantOf = (id: string) => byId.get(id)!;

describe('schema 29: migration, validation, and backup', () => {
  it('migrates schema 28 to 29 without changing existing fields', () => {
    const old = { ...newAppState().garden, schemaVersion: 28, name: 'Allotment' };
    const migrated = migrateGarden(old) as { schemaVersion: number; name: string };
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(29);
    expect(migrated.schemaVersion).toBe(SCHEMA_VERSION);
    expect(migrated.name).toBe('Allotment');
  });

  it('validates variety, pick count, and retired, and round-trips through backup', () => {
    const bed = makeFeature('bed', { area: rectPoints({ x: 0, y: 0, w: 3000, h: 1200 }) });
    const tomato = plantOf('tomato');
    let g = addFeature(newAppState().garden, bed);
    g = addPlanting(g, { ...makePlanting(tomato, bed.id, 'single', [600, 600]), variety: 'Sungold' });
    g = addPick(g, g.plantings[0]!.id, '2026-08-12', { count: 8 });
    const retired: Plant = { ...blankPlant(), commonName: 'Grandad’s bean', retired: true };
    expect(validateGarden(g)).toEqual([]);
    expect(validatePlant(retired)).toEqual([]);
    expect(validatePlant({ ...retired, retired: 'yes' }).length).toBeGreaterThan(0);
    expect(validateGarden({ ...g, plantings: [{ ...g.plantings[0]!, variety: 42 }] }).length).toBeGreaterThan(0);
    expect(validateGarden({ ...g, plantings: [{ ...g.plantings[0]!, picks: [{ date: '2026-08-12', grams: 0, count: 0 }] }] }).length).toBeGreaterThan(0);

    const file = parseFileText(JSON.stringify(toFile({ garden: g, userPlants: [retired] })));
    expect(file.ok).toBe(true);
    if (file.ok) {
      expect(file.state.garden.plantings[0]?.variety).toBe('Sungold');
      expect(file.state.garden.plantings[0]?.picks?.[0]?.count).toBe(8);
      expect(file.state.userPlants[0]?.retired).toBe(true);
    }
  });
});

describe('varieties on plantings', () => {
  it('shows variety names, sets/clears them, searches them, and carries them to shopping and next year', () => {
    const bedA = { ...makeFeature('bed', { area: rectPoints({ x: 0, y: 0, w: 3000, h: 1200 }) }), name: 'Bed A' };
    const bedB = { ...makeFeature('bed', { area: rectPoints({ x: 0, y: 2000, w: 3000, h: 1200 }) }), name: 'Bed B' };
    const tomato = plantOf('tomato');
    let g = addFeature(addFeature(newAppState().garden, bedA), bedB);
    const pl = { ...makePlanting(tomato, bedA.id, 'single', [600, 600]), variety: 'Sungold' };
    g = addPlanting(g, pl);
    expect(plantingName(pl, tomato)).toBe('Tomato (Sungold)');
    expect(plantingName({}, tomato)).toBe('Tomato');

    const cleared = setPlantingVariety(g, [pl.id], '   ');
    expect(cleared.plantings[0]?.variety).toBeUndefined();

    const hits = search('sungold', { garden: g, plants: library, plantOf, locked: false });
    expect(hits.some((r) => r.group === 'In your garden' && r.label === 'Tomato (Sungold)')).toBe(true);

    const shop = shoppingList(g, plantOf, '2026-02-01');
    const tomItem = shop.find((i) => i.key === 'seed:tomato');
    expect(tomItem?.name).toContain('Sungold');

    const grown = { ...g, plantings: [{ ...pl, sownOn: '2026-03-15', stage: 'transplanted' as const, stageDates: { transplanted: '2026-05-15' } }] };
    const draft = draftNextYear(grown, plantOf, '2026-11-01');
    expect(draft.items[0]?.next.variety).toBe('Sungold');
  });
});

describe('harvests log and units', () => {
  it('logs weights, sizes, and counts, formats metric and imperial, and deletes cleanly', () => {
    const bed = makeFeature('bed', { area: rectPoints({ x: 0, y: 0, w: 3000, h: 1200 }) });
    const courgette = plantOf('courgette');
    let g = addFeature(newAppState().garden, bed);
    g = addPlanting(g, { ...makePlanting(courgette, bed.id, 'single', [600, 600]), variety: 'Defender' });
    const id = g.plantings[0]!.id;
    g = addPick(g, id, '2026-07-01', { size: 'bowl' });
    g = addPick(g, id, '2026-07-05', { count: 4 });
    g = addPick(g, id, '2025-07-10', { grams: 1200 });

    expect(formatWeight(450, 'metric')).toBe('450 g');
    expect(formatWeight(1200, 'metric')).toBe('1.2 kg');
    expect(formatWeight(454, 'imperial')).toBe('1 lb');
    expect(formatWeight(680, 'imperial')).toBe('1 lb 8 oz');
    expect(formatWeight(100, 'imperial')).toBe('4 oz');
    expect(formatPick({ date: '2026-07-05', grams: 0, count: 4 })).toBe('4 picked');
    expect(formatPick({ date: '2026-07-05', grams: 500, count: 2 }, 'metric')).toBe('2 (500 g)');

    expect(harvestYears(g)).toEqual([2026, 2025]);
    const totals = picksIn(g, 2026);
    expect(totals[0]).toMatchObject({ plantId: 'courgette', grams: 500, count: 4, varieties: ['Defender'], picks: 2 });
    const log = allPicksIn(g, 2026);
    expect(log.map((e) => e.pick.date)).toEqual(['2026-07-05', '2026-07-01']);

    const after = deletePick(g, id, 0);
    expect(after.plantings[0]?.picks?.length).toBe(2);
    const empty = deletePick(deletePick(after, id, 0), id, 0);
    expect(empty.plantings[0]?.picks).toBeUndefined();
  });
});

describe('retiring a custom plant with history', () => {
  it('hides retired plants from lists and search, keeps history, supports Undo and restore', () => {
    const mine: Plant = { ...blankPlant(), commonName: 'Nanna’s bean', sowing: [{ method: 'direct', months: [5] }] };
    const bed = makeFeature('bed', { area: rectPoints({ x: 0, y: 0, w: 3000, h: 1200 }) });
    let g = addFeature(newAppState().garden, bed);
    g = addPlanting(g, { ...makePlanting(mine, bed.id, 'single', [600, 600]), sownOn: '2025-05-01', removedOn: '2025-09-01' });
    g = addPick(g, g.plantings[0]!.id, '2025-08-01', { grams: 400 });
    g = { ...g, wishlist: [mine.id] };

    const initial = { garden: g, userPlants: [mine] };
    const store = createStore(initial);
    store.apply(retireUserPlant(mine.id));
    const after = store.get();

    expect(after.userPlants[0]?.retired).toBe(true);
    expect(after.garden.wishlist).toEqual([]);
    expect(after.garden.plantings.length).toBe(1);
    expect(after.garden.plantings[0]?.picks?.[0]?.grams).toBe(400);

    const all = [...library, ...after.userPlants];
    expect(filterPlants(all, { ...emptyFilter, query: 'nanna' })).toEqual([]);
    const hits = search('nanna', { garden: after.garden, plants: all, plantOf: (id) => all.find((p) => p.id === id)!, locked: false });
    expect(hits.some((r) => r.group === 'Plants')).toBe(false);

    store.undo();
    expect(store.get()).toEqual(initial);

    const restored = restoreUserPlant(mine.id)(after);
    expect(restored.userPlants[0]?.retired).toBeUndefined();
    expect(filterPlants([...library, ...restored.userPlants], { ...emptyFilter, query: 'nanna' }).map((p) => p.id)).toEqual([mine.id]);
  });
});

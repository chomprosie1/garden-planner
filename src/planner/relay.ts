// One-tap Relay Planting: 12-month bed strip timelines, open handover gaps,
// and UK-climate-aware follow-on crop suggestions.
//
// Pure functions over the existing horticultural engine (`timeline`, `frostDatesUnder`,
// `plantHere`, `daysToCrop`, `soilClash`, `rotationGroup`, `follows`). Adding a
// relay suggestion creates a zoned planned planting with `sowBy` set to the
// Shed sowing lead-time date, so `jobsFor` and `shoppingList` pick it up
// automatically with zero duplicate storage.

import { microclimateAt } from '../climate/microclimate';
import { plantHere } from '../lifecycle/growth';
import { daysToCrop, shortDate, timeline } from '../lifecycle/projection';
import { addDays, frostDatesUnder, isTender } from '../lifecycle/shed';
import { flowerMonthsOf, perennial } from '../lifecycle/stages';
import { daysBetween } from '../model/dates';
import type { Feature, Garden, Plant, Planting, PlantingZone } from '../model/types';
import { isActive, spreadOf } from '../planting/place';
import { follows, rotates, rotationGroup } from '../planting/rotation';
import { phOf, soilClash, soilOf } from '../planting/soil';
import type { Weather } from '../weather/weather';
import { bedFrame, makeStripZone, paintZoneInBed, recommendedStrips, worldToBedLocal } from './zones';

export interface StripSpan {
  plantingId: string;
  plantId: string;
  name: string;
  variety?: string;
  startDate: string;
  harvestDate: string | null;
  goneBy: string;
  startMonth: number;
  endMonth: number;
  harvestMonth: number | null;
  planned: boolean;
  perennial: boolean;
  colour: string;
}

export interface RelayGap {
  id: string;
  stripIndex: number;
  zone: PlantingZone;
  fromDate: string;
  untilDate: string | null;
  fromMonth: number;
  toMonth: number;
  precedingPlantId?: string;
  precedingName?: string;
  label: string;
}

export interface StripLane {
  index: number;
  label: string;
  zone: PlantingZone;
  spans: StripSpan[];
  gaps: RelayGap[];
}

export interface RelaySuggestion {
  plant: Plant;
  handoverDate: string;
  sowingMode: 'indoors' | 'direct';
  sowLeadDays: number;
  sowDate: string;
  expectedHarvest: string | null;
  reason: string;
  score: number;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DIRECT_ONLY_ROOTS = new Set(['carrot', 'parsnip', 'radish', 'turnip', 'swede', 'beetroot', 'spring-onion']);
const OVERWINTER_CROPS = new Set(['garlic', 'broad-bean', 'winter-purslane', 'corn-salad', 'spinach', 'lettuce', 'onion', 'shallot', 'spring-onion', 'mizuna', 'pak-choi', 'rocket', 'kale']);
const RELAY_PRIORITIES = [
  'lettuce', 'radish', 'spinach', 'rocket', 'pak-choi', 'mizuna', 'oriental-greens',
  'french-bean', 'beetroot', 'turnip', 'chard', 'spring-onion', 'kale', 'leek',
  'corn-salad', 'winter-purslane', 'garlic', 'broad-bean', 'carrot', 'courgette',
  'pea', 'runner-bean', 'coriander', 'dill', 'basil',
];

const monthOf = (iso: string) => Math.max(1, Math.min(12, Number(iso.slice(5, 7))));
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

function spanColour(plant: Plant): string {
  if (plant.art?.crop?.colour) return plant.art.crop.colour;
  if (plant.art?.foliage) return plant.art.foliage;
  return '#5d7a4d';
}

function laneIndexFor(pl: Planting, bed: Feature, laneCount: number): number {
  if (pl.zone?.strip !== undefined) return clamp(pl.zone.strip, 0, Math.max(0, laneCount - 1));
  const frame = bedFrame(bed);
  if (!frame) return 0;
  const mid: [number, number] = pl.endPoint ? [(pl.x + pl.endPoint[0]) / 2, (pl.y + pl.endPoint[1]) / 2] : [pl.x, pl.y];
  const [u] = worldToBedLocal(frame, mid);
  return clamp(Math.floor(u * laneCount), 0, Math.max(0, laneCount - 1));
}

/**
 * Builds 12-month strip timelines and detects open relay gaps for a bed.
 * Legacy unzoned plantings are mapped onto their nearest strip automatically.
 */
export function stripTimelinesForBed(
  garden: Garden,
  bed: Feature,
  plantOf: (id: string) => Plant,
  todayIso: string,
  year = Number(todayIso.slice(0, 4)),
  weather: Weather | null = null,
): StripLane[] {
  const here = garden.plantings.filter((pl) => pl.featureId === bed.id && !pl.removedOn && plantOf(pl.plantId).category !== 'weed');
  const maxZoneStrip = here.reduce((m, pl) => (pl.zone?.strip !== undefined ? Math.max(m, pl.zone.strip) : m), -1);
  const laneCount = Math.max(recommendedStrips(bed), maxZoneStrip + 1);
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const earliestOpen = todayIso > `${year}-03-01` && todayIso < `${year}-11-15` ? todayIso : `${year}-03-01`;

  const lanes: StripLane[] = Array.from({ length: laneCount }, (_, i) => ({
    index: i,
    label: laneCount === 1 ? 'Whole space' : `Strip ${i + 1}`,
    zone: makeStripZone(i, laneCount, 'strip'),
    spans: [],
    gaps: [],
  }));

  for (const pl of here) {
    const plant = plantOf(pl.plantId);
    const steps = timeline(plant, pl, garden, todayIso, weather);
    const inGroundStep = steps.find((s) => s.date && (s.stage === 'transplanted' || s.stage === 'sown' || s.stage === 'vegetative'));
    const harvestStep = steps.find((s) => s.date && s.stage === 'harvesting');
    const clearStep = steps.find((s) => s.date && s.stage === 'cleared');

    const startDate = pl.sowBy ?? inGroundStep?.date ?? pl.sownOn ?? earliestOpen;
    const isPer = perennial(plant);
    const rawGone = clearStep?.date ?? (isPer ? yearEnd : addDays(startDate, daysToCrop(plant, monthOf(startDate)) ?? 110));
    const goneBy = rawGone > yearEnd ? yearEnd : rawGone;

    // Skip plantings completely outside this calendar year
    if (goneBy < yearStart || startDate > yearEnd) continue;

    const clampedStart = startDate < yearStart ? yearStart : startDate;
    const span: StripSpan = {
      plantingId: pl.id,
      plantId: plant.id,
      name: plant.commonName,
      ...(pl.variety ? { variety: pl.variety } : {}),
      startDate,
      harvestDate: harvestStep?.date ?? null,
      goneBy,
      startMonth: monthOf(clampedStart),
      endMonth: Math.max(monthOf(clampedStart), monthOf(goneBy)),
      harvestMonth: harvestStep?.date && harvestStep.date >= yearStart && harvestStep.date <= yearEnd ? monthOf(harvestStep.date) : null,
      planned: !pl.sownOn && !pl.stage,
      perennial: isPer,
      colour: spanColour(plant),
    };
    const idx = laneIndexFor(pl, bed, laneCount);
    lanes[idx]!.spans.push(span);
  }

  for (const lane of lanes) {
    lane.spans.sort((a, b) => a.startDate.localeCompare(b.startDate));
    if (!lane.spans.length) {
      const from = earliestOpen;
      const to = `${year}-11-30`;
      lane.gaps.push({
        id: `gap-${lane.index}-open`,
        stripIndex: lane.index,
        zone: lane.zone,
        fromDate: from,
        untilDate: to,
        fromMonth: monthOf(from),
        toMonth: 11,
        label: `Open (${MONTH_NAMES[monthOf(from) - 1]}–Nov)`,
      });
      continue;
    }

    // Check for an early catch-crop window before the first summer planting
    const first = lane.spans[0]!;
    if (first.startDate > `${year}-05-10` && daysBetween(earliestOpen, first.startDate) >= 56) {
      const until = addDays(first.startDate, -3);
      lane.gaps.push({
        id: `gap-${lane.index}-pre`,
        stripIndex: lane.index,
        zone: lane.zone,
        fromDate: earliestOpen,
        untilDate: until,
        fromMonth: monthOf(earliestOpen),
        toMonth: monthOf(until),
        label: `Before ${first.name.toLowerCase()}`,
      });
    }

    // Follow-on gaps after each annual crop clears
    for (let i = 0; i < lane.spans.length; i++) {
      const cur = lane.spans[i]!;
      if (cur.perennial) continue;
      if (cur.goneBy >= `${year}-10-15`) continue;
      const next = lane.spans[i + 1];
      const from = addDays(cur.goneBy, 3);
      const until = next ? addDays(next.startDate, -3) : `${year}-12-15`;
      if (daysBetween(from, until) < 42) continue;
      const fromMonth = monthOf(from);
      const toMonth = Math.max(fromMonth, monthOf(until));
      lane.gaps.push({
        id: `gap-${lane.index}-after-${cur.plantingId}`,
        stripIndex: lane.index,
        zone: lane.zone,
        fromDate: from,
        untilDate: next ? until : null,
        fromMonth,
        toMonth,
        precedingPlantId: cur.plantId,
        precedingName: cur.name,
        label: `After ${cur.name.toLowerCase()} (${MONTH_NAMES[fromMonth - 1]}–${MONTH_NAMES[toMonth - 1]})`,
      });
    }
  }

  return lanes;
}

export interface SuggestRelayOpts {
  todayIso: string;
  sunHoursJune?: number | null;
  weather?: Weather | null;
  limit?: number;
}

/**
 * Recommends 3–5 follow-on crops suited to a bed's open relay gap, filtered by
 * UK frost dates, remaining season warmth, bed sun and soil, crop rotation,
 * and companion clashes. Calculates Shed sowing lead-time automatically.
 */
export function suggestRelayCrops(
  garden: Garden,
  bed: Feature,
  gap: RelayGap,
  allPlants: Plant[],
  plantOf: (id: string) => Plant,
  opts: SuggestRelayOpts,
): RelaySuggestion[] {
  const { todayIso, limit = 5 } = opts;
  const cover = microclimateAt(garden, [bed.footprint[0]?.[0] ?? 0, bed.footprint[0]?.[1] ?? 0]);
  const climate = cover?.climate ?? null;
  const frosts = frostDatesUnder(garden, climate);
  const year = Number(gap.fromDate.slice(0, 4));
  const lastFrostIso = frosts ? `${year}-${frosts.lastFrost}` : null;
  const firstFrostIso = frosts ? `${year}-${frosts.firstFrost}` : null;

  const bedSoil = soilOf(garden, bed);
  const bedPh = phOf(garden, bed);
  const useRotation = rotates(bed, garden, plantOf);
  const prevPlant = gap.precedingPlantId ? plantOf(gap.precedingPlantId) : null;
  const prevGroup = prevPlant ? rotationGroup(prevPlant) : null;

  const bedNeighbours = garden.plantings
    .filter((pl) => pl.featureId === bed.id && isActive(pl))
    .map((pl) => plantOf(pl.plantId));
  const presentIds = new Set(bedNeighbours.map((p) => p.id));
  const wishIds = new Set(garden.wishlist);
  const seedIds = new Set((garden.seeds ?? []).map((s) => s.plantId));

  const sunHours = opts.sunHoursJune ?? (bed.light === 'full-sun' ? 7 : bed.light === 'part-shade' ? 4.5 : bed.light === 'shade' ? 2 : null);

  const candidates: RelaySuggestion[] = [];
  for (const base of allPlants) {
    if (base.retired || base.varietyOf) continue;
    if (base.category !== 'vegetable' && base.category !== 'herb') continue;
    if (perennial(base) && base.id !== 'garlic') continue;
    if (spreadOf(base) > 900) continue;

    // 1. Soil compatibility
    if (soilClash(base, bedSoil, bedPh, 'this bed')) continue;

    // 2. Sun compatibility
    if (sunHours !== null) {
      const minSun = base.conditions.minSunHours ?? (base.conditions.light === 'full-sun' ? 6 : base.conditions.light === 'part-shade' ? 3 : 0);
      if (sunHours < 4.5 && minSun >= 6) continue;
      if (sunHours >= 7 && base.conditions.light === 'shade') continue;
    }

    // 3. Crop rotation & companions
    const candGroup = rotationGroup(base);
    if (useRotation && prevGroup && candGroup && candGroup === prevGroup) continue;
    if (bedNeighbours.some((n) => n.companions?.avoid.includes(base.id) || base.companions?.avoid.includes(n.id))) continue;

    // 4. Local climate / frost & season fit
    const localPlant = plantHere(base, garden);
    const handoverDate = gap.fromDate;
    const handoverMonth = monthOf(handoverDate);
    const tender = isTender(base);
    if (tender && !climate?.heated && lastFrostIso && handoverDate < lastFrostIso) continue;

    const sowDirectMonths = (localPlant.sowing ?? []).filter((s) => s.method === 'direct').flatMap((s) => s.months);
    const sowIndoorMonths = (localPlant.sowing ?? []).filter((s) => s.method === 'indoors').flatMap((s) => s.months);
    const plantOutMonths = localPlant.plantOutMonths ?? [];
    const baseId = base.id;
    const canOverwinter = OVERWINTER_CROPS.has(baseId) && handoverMonth >= 8 && handoverMonth <= 11;

    const windowDays = gap.untilDate ? daysBetween(handoverDate, gap.untilDate) : Math.max(45, daysBetween(handoverDate, `${year}-11-15`));
    const cropDays = daysToCrop(localPlant, handoverMonth);

    // Must either be sowable/plantable around handover or a quick overwintering/salad crop
    const sowWindowOk =
      sowDirectMonths.includes(handoverMonth) ||
      plantOutMonths.includes(handoverMonth) ||
      sowIndoorMonths.includes(handoverMonth) ||
      canOverwinter;
    if (!sowWindowOk) continue;

    if (tender && !climate?.heated && firstFrostIso && handoverDate < firstFrostIso && cropDays !== null) {
      const estHarvest = addDays(handoverDate, cropDays);
      if (estHarvest > firstFrostIso) continue;
    }
    if (!canOverwinter && gap.untilDate && cropDays !== null && cropDays > windowDays + 14) continue;
    if (!canOverwinter && cropDays === null && windowDays < 56) continue;

    // 5. Shed indoor sowing lead-time calculation
    const canIndoors = sowIndoorMonths.length > 0 && !DIRECT_ONLY_ROOTS.has(baseId) && !base.sowing?.some((s) => s.from === 'cloves' || s.from === 'sets');
    const canDirect = sowDirectMonths.length > 0 || !canIndoors;
    const rawLead = clamp((base.germinationDays?.[1] ?? 10) + 28, 28, 49);
    const enoughLead = daysBetween(todayIso, handoverDate) >= 14;
    const sowingMode: 'indoors' | 'direct' = canIndoors && (enoughLead || !canDirect) ? 'indoors' : 'direct';
    const sowLeadDays = sowingMode === 'indoors' ? rawLead : 0;
    const rawSow = addDays(handoverDate, -sowLeadDays);
    const sowDate = rawSow < todayIso ? todayIso : rawSow;

    const expectedHarvest =
      cropDays !== null && !canOverwinter
        ? addDays(handoverDate, Math.min(cropDays, 180))
        : flowerMonthsOf(base).length && !base.cropping?.harvestMonths?.length
          ? null
          : null;

    // Score & plain-English explanation
    let score = 0;
    const bits: string[] = [];
    if (prevGroup && candGroup && follows(prevGroup, candGroup)) {
      score += 40;
      bits.push(`Follows ${prevPlant!.commonName.toLowerCase()} well`);
    } else if (canOverwinter) {
      score += 18;
      bits.push('Overwinters cleanly');
    } else if (cropDays !== null && cropDays <= 65) {
      score += 16;
      bits.push('Quick follow-on crop');
    } else {
      bits.push('Suits this gap');
    }

    if (wishIds.has(baseId)) score += 30;
    if (seedIds.has(baseId)) score += 20;
    if (base.verified) score += 12;
    const prioIdx = RELAY_PRIORITIES.indexOf(baseId);
    if (prioIdx >= 0) score += 25 - prioIdx;
    if (presentIds.has(baseId)) score -= 18;

    bits.push(
      sowingMode === 'indoors'
        ? `start in the Shed ${shortDate(sowDate)} for ${shortDate(handoverDate)}`
        : `sow direct from ${shortDate(handoverDate)}`,
    );

    candidates.push({
      plant: base,
      handoverDate,
      sowingMode,
      sowLeadDays,
      sowDate,
      expectedHarvest,
      reason: bits.join(' · '),
      score,
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.plant.commonName.localeCompare(b.plant.commonName));
  return candidates.slice(0, limit);
}

/**
 * Slots a relay suggestion into the same bed strip as a planned zoned planting,
 * carrying its Shed sowing lead-time (`sowBy` + `sowing`) so `jobsFor` and
 * `shoppingList` schedule the lead-time task and seeds automatically.
 */
export function applyRelayPlanting(
  garden: Garden,
  bed: Feature,
  gap: RelayGap,
  suggestion: RelaySuggestion,
): { garden: Garden; planting: Planting } | null {
  return paintZoneInBed(garden, bed.id, suggestion.plant, gap.zone, {
    sowBy: suggestion.sowDate,
    sowing: suggestion.sowingMode,
  });
}

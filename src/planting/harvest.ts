// The harvest log: what's been picked, as a rough size (a handful, a bowl, a
// basket), weighed (metric or imperial), or counted, and how much each crop
// gave this year. Pure functions.

import type { Garden, Pick, PickSize } from '../model/types';

export type WeightUnit = 'metric' | 'imperial';

/** About how much each size holds, in grams: a handful of beans, a bowl of tomatoes, a basket of potatoes. */
export const PICK_GRAMS: Record<PickSize, number> = { handful: 150, bowl: 500, basket: 2000 };

export const PICK_LABEL: Record<PickSize, string> = { handful: 'A handful', bowl: 'A bowl', basket: 'A basket' };

/** Logs a picking on a planting: a size, grams if you weighed it, and/or a whole-item count. */
export function addPick(g: Garden, plantingId: string, date: string, amount: { size?: PickSize; grams?: number; count?: number }): Garden {
  const grams = Math.max(0, Math.round(amount.grams ?? (amount.size ? PICK_GRAMS[amount.size] : 0)));
  const count = amount.count !== undefined && Number.isFinite(amount.count) && amount.count >= 1 ? Math.round(amount.count) : undefined;
  if (!grams && !count) return g;
  const pick: Pick = {
    date,
    grams,
    ...(amount.size && amount.grams === undefined ? { size: amount.size } : {}),
    ...(count ? { count } : {}),
  };
  return {
    ...g,
    plantings: g.plantings.map((p) => (p.id === plantingId ? { ...p, picks: [...(p.picks ?? []), pick] } : p)),
  };
}

/** Removes one picking by its index on that planting. */
export function deletePick(g: Garden, plantingId: string, index: number): Garden {
  return {
    ...g,
    plantings: g.plantings.map((p) => {
      if (p.id !== plantingId || !p.picks || index < 0 || index >= p.picks.length) return p;
      const picks = p.picks.filter((_, i) => i !== index);
      if (picks.length) return { ...p, picks };
      const { picks: _gone, ...rest } = p;
      return rest;
    }),
  };
}

export interface CropTotal {
  plantId: string;
  grams: number;
  count: number;
  varieties: string[];
  picks: number;
  first: string;
  last: string;
}

/** What each crop gave in a year, most first. */
export function picksIn(g: Garden, year: number): CropTotal[] {
  const by = new Map<string, CropTotal>();
  for (const pl of g.plantings) {
    const variety = pl.variety?.trim();
    for (const k of pl.picks ?? []) {
      if (Number(k.date.slice(0, 4)) !== year) continue;
      const t = by.get(pl.plantId) ?? { plantId: pl.plantId, grams: 0, count: 0, varieties: [], picks: 0, first: k.date, last: k.date };
      t.grams += k.grams;
      t.count += k.count ?? 0;
      if (variety && !t.varieties.includes(variety)) t.varieties.push(variety);
      t.picks++;
      if (k.date < t.first) t.first = k.date;
      if (k.date > t.last) t.last = k.date;
      by.set(pl.plantId, t);
    }
  }
  return [...by.values()].sort((a, b) => b.grams - a.grams || b.count - a.count || a.plantId.localeCompare(b.plantId));
}

export interface LoggedPick {
  plantingId: string;
  plantId: string;
  variety?: string;
  featureId: string;
  index: number;
  pick: Pick;
}

/** Every picking logged in a year, newest first. */
export function allPicksIn(g: Garden, year: number): LoggedPick[] {
  const out: LoggedPick[] = [];
  for (const pl of g.plantings) {
    const picks = pl.picks ?? [];
    for (let i = 0; i < picks.length; i++) {
      const pick = picks[i]!;
      if (Number(pick.date.slice(0, 4)) !== year) continue;
      out.push({
        plantingId: pl.id,
        plantId: pl.plantId,
        ...(pl.variety?.trim() ? { variety: pl.variety.trim() } : {}),
        featureId: pl.featureId,
        index: i,
        pick,
      });
    }
  }
  return out.sort((a, b) => (a.pick.date < b.pick.date ? 1 : a.pick.date > b.pick.date ? -1 : b.index - a.index));
}

/** Years that have at least one picking logged, newest first. */
export function harvestYears(g: Garden): number[] {
  const years = new Set<number>();
  for (const pl of g.plantings)
    for (const k of pl.picks ?? []) {
      const y = Number(k.date.slice(0, 4));
      if (Number.isInteger(y)) years.add(y);
    }
  return [...years].sort((a, b) => b - a);
}

/** "450 g", "6.2 kg" (or "1 lb", "2 lb 4 oz" in imperial). */
export function formatWeight(grams: number, unit: WeightUnit = 'metric'): string {
  if (unit === 'imperial') {
    const oz = Math.round(grams / 28.349523125);
    if (grams > 0 && oz === 0) return 'under 1 oz';
    if (oz < 16) return `${oz} oz`;
    const lb = Math.floor(oz / 16);
    const rem = oz % 16;
    return rem ? `${lb} lb ${rem} oz` : `${lb} lb`;
  }
  return grams >= 1000 ? `${(Math.round(grams / 100) / 10).toFixed(1)} kg` : `${Math.round(grams)} g`;
}

/** A single picking in words: "A bowl", "450 g", "6 picked", or "6 (450 g)". */
export function formatPick(k: Pick, unit: WeightUnit = 'metric'): string {
  if (k.count && k.grams > 0) return `${k.count} (${k.size ? PICK_LABEL[k.size].toLowerCase() : formatWeight(k.grams, unit)})`;
  if (k.count) return `${k.count} picked`;
  return k.size ? PICK_LABEL[k.size] : formatWeight(k.grams, unit);
}

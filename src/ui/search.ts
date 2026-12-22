// Search everything (Ctrl+K): plants, things on the plan, and actions, from
// one box. "add tomato", "go to the shed" and "show sun" all work: every word
// must start a word in the result, and the result's own name counts most.

import { filterPlants, plantMatches, singular, type PlantFilter } from '../library/library';
import { splitCore } from '../library/order';
import { GLOSSARY } from '../content/glossary';
import { HELP, WORDS_TOPIC } from '../content/help';
import { featureLabel, KINDS, MATERIAL_LABEL, type Target } from '../model/features';
import { STICKERS, treeStickerId } from '../model/stickers';
import { TREE_TYPES, treeSizeText } from '../model/trees';
import type { Garden, Plant } from '../model/types';
import { isList, isListed } from '../planting/listPlant';
import { plantingName } from '../planting/place';
import type { View } from '../theme/prefs';
import type { Lens } from './Lenses';
import type { Tool } from './PlanCanvas';

export type Command =
  | { kind: 'go'; view: View }
  /** Put this plant on the plan: the next tap on a bed plants it. */
  | { kind: 'plant'; id: string }
  | { kind: 'about'; id: string }
  | { kind: 'sow'; id: string }
  | { kind: 'show'; target: Target }
  | { kind: 'lens'; lens: Lens }
  | { kind: 'sticker'; id: string }
  | { kind: 'tool'; tool: Tool }
  | { kind: 'lock'; on: boolean }
  | { kind: 'fit' }
  /** "Where are you growing?", for an empty plan. */
  | { kind: 'setup' }
  /** A picture of the plan, or a timelapse of the year. */
  | { kind: 'share' }
  /** The garden in 3D. */
  | { kind: '3d' }
  | { kind: 'shortcuts' }
  /** "Your season, wrapped". */
  | { kind: 'wrapped' }
  /** Plants to sow or plant this month. */
  | { kind: 'sowNow' }
  /** Help, open at a topic. */
  | { kind: 'help'; id: string };

export type Group = 'Actions' | 'Help' | 'In your garden' | 'Plants';
export const GROUPS: Group[] = ['Actions', 'Help', 'In your garden', 'Plants'];

export interface Result {
  key: string;
  group: Group;
  label: string;
  detail?: string;
  command: Command;
  /** The plant a result is about, for its icon. */
  plantId?: string;
}

interface Candidate extends Result {
  /** More words it can be found by. */
  words: string;
}

const STOP = new Set(['the', 'a', 'an', 'to', 'my', 'in', 'on', 'of', 'for', 'some', 'me', 'at']);

/** How a question starts ("how do I", "why does it", "can I"): left off the front of a query, never from the middle. */
const ASKING = new Set(['how', 'do', 'does', 'i', 'can', 'why', 'is', 'it', 'should', 'will', 'what']);

/**
 * Words a question carries that say nothing about which help it wants ("what should I grow in my empty bed", "my
 * seedlings haven't come up"): left out when matching help, so long as something's left.
 */
const FILLER = new Set([
  ...ASKING,
  ...['what', 'whats', 'where', 'when', 'which', 'who', 'are', 'was', 'be', 'did', 'would', 'get', 'got', 'make', 'with', 'and', 'or', 'you', 'your', 'there', 'this', 'that'],
  ...['these', 'from', 'any', 'way', 'need', 'please', 'mean', 'means', 'mine', 'we', 'our', 'so', 'just', 'still', 'all', 's', 't', 've', 'll', 'd', 'm'],
  ...['isn', 'isnt', 'haven', 'havent', 'hasn', 'hasnt', 'didn', 'didnt', 'won', 'wont', 'doesn', 'doesnt', 'can', 'cant', 'not', 'no'],
]);

/** A query's words for matching help: without the filler, unless that's all there is. */
export function helpWords(words: string[]): string[] {
  const kept = words.filter((w) => !FILLER.has(w));
  return kept.length ? kept : words;
}

/** Lower-case words, without accents. */
export const wordsOf = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** The words that count in a query. */
export function queryWords(q: string): string[] {
  const words = wordsOf(q).filter((w) => !STOP.has(w));
  let i = 0;
  while (i < words.length && ASKING.has(words[i]!)) i++;
  // A query that's all question words ("how") is kept as it is.
  return i < words.length ? words.slice(i) : words;
}

/** How well a result matches, or null if any word doesn't. Its own name counts most. */
export function scoreOf(words: string[], label: string, extra: string): number | null {
  const own = wordsOf(label);
  const more = wordsOf(extra);
  let total = 0;
  for (const w of words) {
    if (own.includes(w)) total += 3;
    else if (own.some((x) => x.startsWith(w))) total += 2;
    else if (more.some((x) => x.startsWith(w))) total += 1;
    else return null;
  }
  // The whole query starting the name, as when typing it out.
  if (wordsOf(label).join(' ').startsWith(words.join(' '))) total += 2;
  return total;
}

const VIEWS: { view: View; label: string; words: string }[] = [
  { view: 'home', label: 'Go to Today', words: 'open page home jobs week' },
  { view: 'plan', label: 'Go to your garden', words: 'open page plan map layout' },
  { view: 'plants', label: 'Go to Plants', words: 'open page library list' },
  { view: 'month', label: 'This month’s jobs', words: 'open page month jobs calendar' },
  { view: 'shed', label: 'Go to the Shed', words: 'open page potting shed seedlings trays sow indoors propagator windowsill seed tin feed shelf' },
  { view: 'notes', label: 'Go to the journal', words: 'open page notes diary' },
  { view: 'harvests', label: 'Harvests', words: 'open page picked yield weight kg lb oz count log' },
  { view: 'settings', label: 'Settings: your garden, reminders, backups and text size', words: 'open page your garden where location north frost climate weather forecast backup restore spacing name soil reminders look theme dark text size bigger larger' },
  { view: 'new', label: 'What’s new', words: 'open page news changes updates latest release' },
  { view: 'help', label: 'Help', words: 'open page how stuck guide instructions tips' },
];

/** "a pot", "gravel": no "a" for things you can't count. */
const withArticle = (label: string) => (/^(gravel|decking|bark chips)$/i.test(label) ? label.toLowerCase() : `a ${label.toLowerCase()}`);

function actions(g: Garden, locked: boolean): Candidate[] {
  const out: Candidate[] = VIEWS.map((v) => ({ key: `go-${v.view}`, group: 'Actions', label: v.label, words: v.words, command: { kind: 'go', view: v.view } }));
  out.push(
    { key: 'lens-sun', group: 'Actions', label: 'Show sun hours', words: 'light sunny lens', command: { kind: 'lens', lens: 'sun' } },
    { key: 'lens-shade', group: 'Actions', label: 'Show shade', words: 'shadows shadow time lens', command: { kind: 'lens', lens: 'shade' } },
    { key: 'lens-flower', group: 'Actions', label: 'Show what’s in flower', words: 'flowers bees pollinators lens bloom', command: { kind: 'lens', lens: 'flower' } },
    { key: 'lens-harvest', group: 'Actions', label: 'Show what’s ready to harvest', words: 'pick crops ripe lens', command: { kind: 'lens', lens: 'harvest' } },
    { key: 'lens-water', group: 'Actions', label: 'Show what needs water', words: 'watering thirsty dry lens', command: { kind: 'lens', lens: 'water' } },
    { key: 'lens-none', group: 'Actions', label: 'Show just the plan', words: 'hide sun shade lens plain', command: { kind: 'lens', lens: 'none' } },
    // The share picture is hidden until it's redone (release 44): its command stays, with nothing to find it.
    { key: '3d', group: 'Actions', label: 'See the garden in 3D', words: 'three dimensions model view walk round angle perspective', command: { kind: '3d' } },
    locked
      ? { key: 'unlock', group: 'Actions', label: 'Unlock the layout', words: 'padlock lock move beds', command: { kind: 'lock', on: false } }
      : { key: 'lock', group: 'Actions', label: 'Lock the layout', words: 'padlock stop moving beds', command: { kind: 'lock', on: true } },
    { key: 'fit', group: 'Actions', label: 'Fit the garden to the screen', words: 'zoom whole all view', command: { kind: 'fit' } },
    { key: 'tool-boundary', group: 'Actions', label: 'Draw the boundary', words: 'edge outline garden corners precise', command: { kind: 'tool', tool: 'boundary' } },
    { key: 'tool-bed', group: 'Actions', label: 'Draw a bed by its corners', words: 'shape precise exact', command: { kind: 'tool', tool: 'bed' } },
    { key: 'tool-sketch', group: 'Actions', label: 'Sketch on the plan', words: 'draw pen notes idea', command: { kind: 'tool', tool: 'sketch' } },
    { key: 'shortcuts', group: 'Actions', label: 'Keyboard shortcuts', words: 'keys help', command: { kind: 'shortcuts' } },
    { key: 'sow-now', group: 'Actions', label: 'What to sow or plant now', detail: 'Plants you can start this month', words: 'grow sow plant now this month start easy beginner what can', command: { kind: 'sowNow' } },
    { key: 'wrapped', group: 'Actions', label: 'Your season, wrapped', words: 'year review look back story share summary harvest picked', command: { kind: 'wrapped' } },
  );
  if (g.boundary.length < 3 && g.features.length === 0)
    out.push({ key: 'setup', group: 'Actions', label: 'Set up your space', detail: 'Balcony, patio, garden or allotment', words: 'start where growing balcony patio yard garden allotment plot', command: { kind: 'setup' } });
  for (const s of STICKERS)
    out.push({ key: `sticker-${s.id}`, group: 'Actions', label: `Add ${withArticle(s.label)}`, detail: s.size, words: `put place new ${KINDS[s.kind].label} ${s.material ?? ''}`, command: { kind: 'sticker', id: s.id } });
  for (const t of TREE_TYPES)
    out.push({ key: `tree-${t.id}`, group: 'Actions', label: `Add a tree: ${t.name}`, detail: treeSizeText(t, 'medium'), words: `put place new tree ${t.latinName} ${t.evergreen ? 'evergreen conifer' : ''}`, command: { kind: 'sticker', id: treeStickerId(t.id, 'medium') } });
  // A garden kept as a list has no plan: none of the plan's views, tools or things to drop on it.
  return g.view === 'list' ? out.filter((c) => !PLAN_ONLY.test(c.key)) : out;
}

const PLAN_ONLY = /^(lens-|share$|3d$|lock$|unlock$|fit$|tool-|setup$|sticker-|tree-)/;

/** Help topics: found by their title, what they're for, and the words people use when they're stuck. Made once. */
const HELP_RESULTS: Candidate[] = [
  ...[...HELP, WORDS_TOPIC].map((t): Candidate => ({ key: `help-${t.id}`, group: 'Help', label: t.title, words: `help ${t.summary} ${t.words}`, command: { kind: 'help', id: t.id } })),
  // Each garden word, with its meaning shown in the result: "what is hardening off".
  ...GLOSSARY.map((w): Candidate => ({ key: `word-${w.id}`, group: 'Help', label: `${w.term}: what it means`, detail: w.text, words: `meaning what is means explain word ${w.forms.join(' ').replace(/[^a-z ]/gi, ' ')}`, command: { kind: 'help', id: 'words' } })),
];

function onPlan(g: Garden, plantOf: (id: string) => Plant): Candidate[] {
  const out: Candidate[] = [];
  const find = 'go show find select where';
  // A list shows only its beds, and has no outline to find.
  const shown = isList(g) ? isListed(g) : () => true;
  for (const f of g.features) {
    if (!shown(f)) continue;
    const label = featureLabel(f);
    const kind = KINDS[f.kind].label;
    out.push({ key: `f-${f.id}`, group: 'In your garden', label, ...(label !== kind ? { detail: kind } : {}), words: `${find} ${kind} ${f.material ? MATERIAL_LABEL[f.material] : ''}`, command: { kind: 'show', target: { type: 'feature', id: f.id } } });
  }
  for (const pl of g.plantings) {
    if (pl.removedOn) continue;
    const plant = plantOf(pl.plantId);
    const bed = g.features.find((f) => f.id === pl.featureId);
    out.push({
      key: `p-${pl.id}`,
      group: 'In your garden',
      label: plantingName(pl, plant),
      ...(bed ? { detail: `In ${featureLabel(bed)}` } : {}),
      words: `${find} growing ${pl.variety ?? ''} ${plant.latinName ?? ''} ${bed ? featureLabel(bed) : ''}`,
      command: { kind: 'show', target: { type: 'planting', id: pl.id } },
      plantId: plant.id,
    });
  }
  if (g.boundary.length >= 3 && !isList(g)) out.push({ key: 'boundary', group: 'In your garden', label: 'Boundary', words: `${find} edge outline garden`, command: { kind: 'show', target: { type: 'boundary' } } });
  return out;
}

/** "sow …" and "about …" do that with a plant; anything else puts it on the plan. */
function plantVerb(words: string[]): { kind: 'plant' | 'about' | 'sow'; rest: string[] } {
  const [first, ...rest] = words;
  if (first === 'sow' && rest.length) return { kind: 'sow', rest };
  if ((first === 'about' || first === 'what' || first === 'info') && rest.length) return { kind: 'about', rest };
  if ((first === 'add' || first === 'plant' || first === 'grow' || first === 'put') && rest.length) return { kind: 'plant', rest };
  return { kind: 'plant', rest: words };
}

const PLANT_DETAIL = { plant: 'Add to the plan', about: 'About it', sow: 'Sow in a tray' } as const;
const LIST_DETAIL = { ...PLANT_DETAIL, plant: 'Add to a bed' } as const;

const LIMIT: Record<Group, number> = { Actions: 6, Help: 3, 'In your garden': 6, Plants: 8 };

/** Suggestions before anything's typed. */
const SUGGESTED = ['setup', 'sticker-raised-bed', 'sticker-pot', 'lens-sun', 'lens-shade', 'go-month', 'go-shed', 'shortcuts'];

export interface SearchContext {
  garden: Garden;
  plants: Plant[] | null;
  plantOf: (id: string) => Plant;
  locked: boolean;
}

/** Results for a query, best first in each group; groups in a fixed order, but plants first when one is named just what was typed. */
export function search(query: string, ctx: SearchContext): Result[] {
  const words = queryWords(query);
  // Something typed but no letter or digit in it ("(", an emoji): nothing matches.
  if (query.trim() && !wordsOf(query).length) return [];
  const acts = actions(ctx.garden, ctx.locked);
  if (!words.length) return SUGGESTED.map((k) => acts.find((a) => a.key === k)).filter((a): a is Candidate => !!a).map(strip);

  const asked = helpWords(words);
  const scored: { r: Candidate; score: number }[] = [];
  for (const r of [...acts, ...HELP_RESULTS, ...onPlan(ctx.garden, ctx.plantOf)]) {
    const score = scoreOf(r.group === 'Help' ? asked : words, r.label, `${r.words} ${r.detail ?? ''}`);
    if (score !== null) scored.push({ r, score });
  }
  // Plants match on their name alone, so "add" or "sow" before it says what to do.
  const verb = plantVerb(words);
  // A plant named exactly what was typed, plural or not ("strawberries"): it comes first.
  const typed = verb.rest.map(singular).join(' ');
  let named = false;
  for (const p of ctx.plants ?? []) {
    if (p.retired) continue;
    const score = plantMatches(p, verb.rest, true);
    if (score === null) continue;
    if (wordsOf(p.commonName).map(singular).join(' ') === typed) named = true;
    scored.push({
      r: { key: `plant-${p.id}`, group: 'Plants', label: p.commonName, detail: (isList(ctx.garden) ? LIST_DETAIL : PLANT_DETAIL)[verb.kind], words: '', command: { kind: verb.kind, id: p.id }, plantId: p.id },
      // A verb that was used counts for it.
      score: score + (verb.rest.length < words.length ? 1 : 0),
    });
  }
  // A plant named just what was typed comes first ("strawberry": the plant, not the strawberry tree); otherwise the usual order.
  const order = named ? ['Plants' as const, ...GROUPS.filter((g) => g !== 'Plants')] : GROUPS;
  const out: Result[] = [];
  for (const group of order) {
    const best = scored
      .filter((s) => s.r.group === group)
      .sort((a, b) => b.score - a.score || a.r.label.length - b.r.label.length || a.r.label.localeCompare(b.r.label))
      .slice(0, LIMIT[group]);
    out.push(...best.map((s) => strip(s.r)));
  }
  return out;
}

const strip = ({ words: _w, ...r }: Candidate): Result => r;

/** The plants a query finds on the Plants view. Spaces only is no query; no letter or digit finds nothing; a word that finds nothing is tried without a trailing "es", "e" or "s". */
export function searchPlants(plants: Plant[], filter: PlantFilter): Plant[] {
  const typed = filter.query.trim();
  if (!typed) return filterPlants(plants, { ...filter, query: '' });
  const words = wordsOf(typed);
  if (!words.length) return [];
  const found = filterPlants(plants, filter);
  if (found.length) return found;
  const last = words[words.length - 1]!;
  for (const end of ['es', 'e', 's']) {
    if (!last.endsWith(end) || last.length - end.length < 3) continue;
    const again = filterPlants(plants, { ...filter, query: [...words.slice(0, -1), last.slice(0, -end.length)].join(' ') });
    if (again.length) return again;
  }
  return found;
}

/** "N of M plants": N is what's shown; M is every plant a search can find, so it doesn't move as you type and N never passes it. */
export function plantCount(plants: Plant[], results: Plant[], query: string, opts: { draft: boolean; wantOnly: boolean }): { shown: number; of: number } {
  const searching = !!query.trim();
  const shown = opts.draft || searching || opts.wantOnly ? results.length : splitCore(results).core.length;
  return { shown, of: plants.length };
}

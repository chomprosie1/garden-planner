// Harvests: what you've picked across the year, in kg/g, lb & oz, or by count,
// with a quick form to log a picking and a full list to look back on.

import { useMemo, useState } from 'preact/hooks';
import { featureLabel } from '../../model/features';
import { todayIso } from '../../model/ids';
import { updateGarden, type Store } from '../../model/store';
import { PICK_SIZES, type Garden, type PickSize, type Plant } from '../../model/types';
import { addPick, allPicksIn, deletePick, formatPick, formatWeight, harvestYears, PICK_LABEL, picksIn, type WeightUnit } from '../../planting/harvest';
import { isActive, plantingName } from '../../planting/place';
import type { Prefs, PrefsStore } from '../../theme/prefs';
import { useApp } from '../appContext';
import { Icon } from '../icons';
import { formatDate } from '../NotesSection';
import { PlantIcon } from '../PlantIcon';
import { SettingsButton } from '../SettingsButton';
import { usePlants } from '../usePlants';

interface Props {
  store: Store;
  garden: Garden;
  userPlants: Plant[];
  prefs: Prefs;
  prefsStore: PrefsStore;
  back: () => void;
}

type LogMode = 'size' | 'weight' | 'count';

const LB_GRAMS = 453.59237;
const OZ_GRAMS = 28.349523125;

export function Harvests({ store, garden, userPlants, prefs, prefsStore, back }: Props) {
  const app = useApp();
  const { plantOf } = usePlants(userPlants);
  const today = todayIso();
  const thisYear = Number(today.slice(0, 4));
  const unit: WeightUnit = prefs.weightUnit;
  const years = useMemo(() => {
    const ys = new Set([thisYear, ...harvestYears(garden)]);
    return [...ys].sort((a, b) => b - a);
  }, [garden, thisYear]);
  const [year, setYear] = useState(thisYear);

  // Pickable plantings: active first, then recent past.
  const choices = useMemo(() => {
    const beds = new Map(garden.features.map((f) => [f.id, f]));
    const list = garden.plantings
      .filter((p) => plantOf(p.plantId).category !== 'weed')
      .map((p) => {
        const bed = beds.get(p.featureId);
        return { p, active: isActive(p), label: `${plantingName(p, plantOf(p.plantId))}${bed ? ` · ${featureLabel(bed)}` : ''}${!isActive(p) ? ' (finished)' : ''}` };
      });
    return list.sort((a, b) => Number(b.active) - Number(a.active) || a.label.localeCompare(b.label));
  }, [garden, plantOf]);

  const [plantingId, setPlantingId] = useState(() => choices[0]?.p.id ?? '');
  const [date, setDate] = useState(today);
  const [mode, setMode] = useState<LogMode>('size');
  const [size, setSize] = useState<PickSize>('bowl');
  const [major, setMajor] = useState('');
  const [minor, setMinor] = useState('');
  const [count, setCount] = useState('');

  const totals = useMemo(() => picksIn(garden, year), [garden, year]);
  const entries = useMemo(() => allPicksIn(garden, year), [garden, year]);
  const totalGrams = totals.reduce((a, t) => a + t.grams, 0);
  const totalCount = totals.reduce((a, t) => a + t.count, 0);
  const beds = useMemo(() => new Map(garden.features.map((f) => [f.id, f])), [garden.features]);

  const log = (e: Event) => {
    e.preventDefault();
    const id = choices.some((c) => c.p.id === plantingId) ? plantingId : choices[0]?.p.id;
    if (!id) return;
    let amount: { size?: PickSize; grams?: number; count?: number } = {};
    if (mode === 'size') amount = { size };
    else if (mode === 'weight') {
      const a = Number(major) || 0;
      const b = Number(minor) || 0;
      const grams = unit === 'metric' ? Math.round(a * 1000 + b) : Math.round(a * LB_GRAMS + b * OZ_GRAMS);
      if (grams <= 0) return app.notify('Enter a weight above zero.');
      amount = { grams };
    } else {
      const c = Math.round(Number(count) || 0);
      if (c <= 0) return app.notify('Enter how many you picked.');
      amount = { count: c };
    }
    const pl = garden.plantings.find((p) => p.id === id);
    const label = pl ? plantingName(pl, plantOf(pl.plantId)) : 'Picking';
    store.apply(updateGarden((g) => addPick(g, id, date || today, amount)));
    app.notify(`Logged picking: ${label}.`, { undo: true });
    setMajor('');
    setMinor('');
    setCount('');
    const pickedYear = Number((date || today).slice(0, 4));
    if (Number.isInteger(pickedYear)) setYear(pickedYear);
  };

  const remove = (plId: string, index: number) => {
    store.apply(updateGarden((g) => deletePick(g, plId, index)));
    app.notify('Picking removed.', { undo: true });
  };

  const summaryBits = [
    totalGrams > 0 ? formatWeight(totalGrams, unit) : '',
    totalCount > 0 ? `${totalCount} ${totalCount === 1 ? 'item' : 'items'}` : '',
  ].filter(Boolean);

  return (
    <div class="page harvests-page">
      <header class="page-head">
        <button type="button" class="icon-btn" aria-label="Back" onClick={back}>
          <Icon name="back" />
        </button>
        <h1 class="title">Harvests</h1>
        <div class="mode-switch harvest-unit-toggle" role="radiogroup" aria-label="Weight units">
          <button type="button" role="radio" aria-checked={unit === 'metric'} onClick={() => prefsStore.set({ weightUnit: 'metric' })}>
            kg / g
          </button>
          <button type="button" role="radio" aria-checked={unit === 'imperial'} onClick={() => prefsStore.set({ weightUnit: 'imperial' })}>
            lb &amp; oz
          </button>
        </div>
        <SettingsButton />
      </header>

      <div class="harvest-controls">
        <label class="field">
          Year
          <select value={String(year)} onChange={(e) => setYear(Number((e.currentTarget as HTMLSelectElement).value))}>
            {years.map((y) => (
              <option key={y} value={String(y)}>
                {y}
              </option>
            ))}
          </select>
        </label>
      </div>

      {entries.length > 0 && (
        <section class="card harvest-summary" aria-label={`Totals for ${year}`}>
          <div class="harvest-stat">
            <strong>{summaryBits.length ? summaryBits.join(' · ') : '0'}</strong>
            <span class="muted small">Picked in {year}</span>
          </div>
          <div class="harvest-stat">
            <strong>{totals.length}</strong>
            <span class="muted small">{totals.length === 1 ? 'Crop' : 'Crops'}</span>
          </div>
          <div class="harvest-stat">
            <strong>{entries.length}</strong>
            <span class="muted small">{entries.length === 1 ? 'Picking' : 'Pickings'}</span>
          </div>
        </section>
      )}

      <section class="card" aria-labelledby="log-pick-title">
        <h2 id="log-pick-title">Log a picking</h2>
        {choices.length === 0 ? (
          <p class="muted">Add a crop to your garden first, then log what you pick here.</p>
        ) : (
          <form class="harvest-form" onSubmit={log}>
            <div class="field-row">
              <label class="field">
                Planting
                <select value={choices.some((c) => c.p.id === plantingId) ? plantingId : choices[0]!.p.id} onChange={(e) => setPlantingId((e.currentTarget as HTMLSelectElement).value)}>
                  {choices.map((c) => (
                    <option key={c.p.id} value={c.p.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label class="field">
                Date
                <input type="date" value={date} max={today} onChange={(e) => setDate((e.currentTarget as HTMLInputElement).value || today)} />
              </label>
            </div>
            <div class="happened-chips" role="radiogroup" aria-label="How to measure">
              {(
                [
                  ['size', 'Rough size'],
                  ['weight', unit === 'metric' ? 'Weight (kg / g)' : 'Weight (lb & oz)'],
                  ['count', 'Count'],
                ] as const
              ).map(([id, label]) => (
                <button key={id} type="button" role="radio" class="chip" aria-checked={mode === id} onClick={() => setMode(id)}>
                  {label}
                </button>
              ))}
            </div>
            {mode === 'size' && (
              <div class="happened-chips" role="radiogroup" aria-label="Size">
                {PICK_SIZES.map((s) => (
                  <button key={s} type="button" role="radio" class="chip" aria-checked={size === s} onClick={() => setSize(s)}>
                    {PICK_LABEL[s]}
                  </button>
                ))}
              </div>
            )}
            {mode === 'weight' && (
              <div class="field-row">
                <label class="field">
                  {unit === 'metric' ? 'kg' : 'lb'}
                  <input type="number" inputMode="numeric" min={0} max={500} placeholder="0" value={major} onInput={(e) => setMajor((e.currentTarget as HTMLInputElement).value)} />
                </label>
                <label class="field">
                  {unit === 'metric' ? 'g' : 'oz'}
                  <input type="number" inputMode="numeric" min={0} max={unit === 'metric' ? 999 : 15} placeholder="0" value={minor} onInput={(e) => setMinor((e.currentTarget as HTMLInputElement).value)} />
                </label>
              </div>
            )}
            {mode === 'count' && (
              <label class="field">
                How many
                <input type="number" inputMode="numeric" min={1} max={10000} placeholder="e.g. 6" value={count} onInput={(e) => setCount((e.currentTarget as HTMLInputElement).value)} />
              </label>
            )}
            <div class="button-row">
              <button type="submit" class="btn btn-primary">
                Save picking
              </button>
            </div>
          </form>
        )}
      </section>

      {totals.length === 0 ? (
        <section class="card">
          <p class="muted">Nothing logged for {year} yet. Record a handful, a weight or a count above, or from any plant’s panel.</p>
        </section>
      ) : (
        <>
          <section class="card" aria-labelledby="by-crop-title">
            <h2 id="by-crop-title">By crop in {year}</h2>
            <ul class="plain-list harvest-crops">
              {totals.map((t) => {
                const plant = plantOf(t.plantId);
                const amount = [t.grams > 0 ? formatWeight(t.grams, unit) : '', t.count > 0 ? `${t.count} picked` : ''].filter(Boolean).join(' · ');
                return (
                  <li key={t.plantId} class="harvest-crop-row">
                    <PlantIcon plant={plant} size={32} stage="harvesting" />
                    <span class="harvest-crop-main">
                      <strong>{plant.commonName}</strong>
                      <span class="muted small">
                        {t.varieties.length > 0 ? `${t.varieties.join(', ')} · ` : ''}
                        {t.picks} {t.picks === 1 ? 'picking' : 'pickings'}
                      </span>
                    </span>
                    <span class="harvest-amount">{amount}</span>
                  </li>
                );
              })}
            </ul>
          </section>

          <section class="card" aria-labelledby="pick-log-title">
            <h2 id="pick-log-title">All pickings in {year}</h2>
            <ul class="plain-list harvest-log">
              {entries.map((e) => {
                const plant = plantOf(e.plantId);
                const bed = beds.get(e.featureId);
                return (
                  <li key={`${e.plantingId}:${e.index}`} class="harvest-log-row">
                    <span class="harvest-log-main">
                      <strong>{plantingName({ ...(e.variety ? { variety: e.variety } : {}) }, plant)}</strong>
                      <span class="muted small">
                        {formatDate(e.pick.date)}
                        {bed ? ` · ${featureLabel(bed)}` : ''}
                      </span>
                    </span>
                    <span class="harvest-amount">{formatPick(e.pick, unit)}</span>
                    <button type="button" class="link-btn small" aria-label={`Remove ${plant.commonName} picking from ${formatDate(e.pick.date)}`} onClick={() => remove(e.plantingId, e.index)}>
                      Remove
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

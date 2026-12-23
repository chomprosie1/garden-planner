// Planting and weed inspector panels, potting on, and sowing in batches.

import { useState } from 'preact/hooks';
import { formatLength, formatSpacing } from '../../canvas/viewport';
import { climateText, microclimateOf } from '../../climate/microclimate';
import { monthRanges } from '../../library/library';
import { behindOf, behindText } from '../../lifecycle/behind';
import { plantHere } from '../../lifecycle/growth';
import { clearingDue, expectedText, nextInMonths, shortDate, timeline } from '../../lifecycle/projection';
import { currentStage, restingNow, sowingOf, stageDate, stageNow } from '../../lifecycle/stages';
import { featureLabel, placeLabel } from '../../model/features';
import { todayIso } from '../../model/ids';
import { photosOf } from '../../model/notes';
import { updateGarden, type Store } from '../../model/store';
import { PLANT_SIZES, type Feature, type Garden, type Plant, type Planting } from '../../model/types';
import { batchDates, batchesOf, batchLabel, canSowInBatches, maxBatches, MIN_BATCHES, setSowBy, splitIntoBatches } from '../../planting/batches';
import { setPlantingCount } from '../../planting/listPlant';
import {
  countWord,
  deletePlanting,
  harvestPlantings,
  isSoftGround,
  plantCount,
  plantingName,
  plantingStatus,
  plantPositions,
  restorePlanting,
  rowSpacingOf,
  setPlantingMm,
  setPlantingSize,
  setPlantingVariety,
  SIZE_LABEL,
  sizedPlant,
  spreadOf,
  updatePlanting,
} from '../../planting/place';
import { cmText, isPot, litresText, mayOverwinter, potNeeds, potOn, potOnChoices, potSize, sizeText, type PotOnTo } from '../../planting/pots';
import { formatHours, sunNeeded } from '../../planting/rules';
import { nextStep } from '../../planting/windows';
import { averageHours } from '../../sun/hours';
import { useApp } from '../appContext';
import { BehindActions, Causes } from '../BehindCard';
import { copyPlanting } from '../clipboard';
import { FindingsList } from '../Findings';
import { touchScreen } from '../hooks';
import { MoreMenu } from '../MoreMenu';
import { formatDate, NotesSection } from '../NotesSection';
import { PanelTabs } from '../PanelTabs';
import { StageAdvice, StageCorrect, StageRail, WhatsHappened } from '../PlantingStages';
import { useWeatherNow } from '../useWeather';
import { findingsProps, Heading, LAYOUT_LABEL, MONTHS, NudgePad, NumberField, Section, type InspectorProps } from './shared';

const SPREADS_TEXT = { seed: 'By seed', roots: 'By its roots', both: 'By seed and by its roots' } as const;

/** A weed on the plan: keep it or be rid of it, how it spreads, and how to get it out. */
export function WeedPanel({ store, garden, pl, setSelected, plantOf }: InspectorProps & { pl: Planting }) {
  const app = useApp();
  const commit = (fn: (g: Garden) => Garden) => store.apply(updateGarden(fn));
  const plant = plantOf(pl.plantId);
  const bed = garden.features.find((f) => f.id === pl.featureId);
  const w = plant.weed;
  return (
    <div class="inspector-body">
      <Heading eyebrow={`Weed${bed ? ` in ${placeLabel(bed)}` : ''}`} title={plant.commonName} plant={plant} />
      <fieldset class="choice">
        <legend>Keep it, or be rid of it?</legend>
        <div class="happened-chips">
          <button type="button" class="chip" aria-pressed={!pl.keep} onClick={() => commit((g) => updatePlanting(g, pl.id, { keep: undefined }))}>
            Be rid of it
          </button>
          <button type="button" class="chip" aria-pressed={!!pl.keep} onClick={() => commit((g) => updatePlanting(g, pl.id, { keep: true }))}>
            Keep it
          </button>
        </div>
        <p class="muted small">{pl.keep ? 'No jobs to remove it.' : 'Jobs to pull it before it seeds, or dig out its roots, show with the month’s jobs.'}</p>
      </fieldset>
      {w && (
        <dl class="facts">
          <dt>Spreads</dt>
          <dd>{SPREADS_TEXT[w.spreads]}</dd>
          {w.wildlife && (
            <>
              <dt>Good for</dt>
              <dd>{w.wildlife}</dd>
            </>
          )}
          <dt>To be rid of it</dt>
          <dd>{w.removal}</dd>
        </dl>
      )}
      {plant.lookOutFor?.map((t) => (
        <p key={t} class="muted small">
          {t}
        </p>
      ))}
      <div class="button-row">
        <button
          type="button"
          class="btn"
          onClick={() => {
            commit((g) => harvestPlantings(g, [pl.id], todayIso()));
            setSelected(null);
            app.notify(`${plant.commonName} cleared.`, { undo: true });
          }}
        >
          It’s gone
        </button>
        <button type="button" class="link-btn" onClick={() => app.openPlant(plant.id)}>
          About {plant.commonName.toLowerCase()}
        </button>
      </div>
    </div>
  );
}

/**
 * A plant in a pot: how big the pot is against what the plant wants, and potting it on into a bigger pot already on the
 * plan, a new one beside it, or out into a bed.
 */
function PotOnSection({ store, garden, pl, plant, pot, plantOf }: { store: Store; garden: Garden; pl: Planting; plant: Plant; pot: Feature; plantOf: (id: string) => Plant }) {
  const app = useApp();
  const size = potSize(pot)!;
  const need = potNeeds(plant);
  const choices = potOnChoices(garden, pl.id, plantOf);
  const [picked, setTo] = useState('new');
  if (!choices) return null;
  // A choice that's gone (that pot deleted, or the plant already in it) falls back to a new pot.
  const options = new Set(['new', ...choices.pots.map((f) => `pot:${f.id}`), ...choices.beds.map((f) => `bed:${f.id}`)]);
  const to = options.has(picked) ? picked : 'new';
  const small = need > size.across * 1.05;
  const target = (): PotOnTo =>
    to === 'new' ? { kind: 'new', acrossMm: choices.suggested } : to.startsWith('pot:') ? { kind: 'pot', featureId: to.slice(4) } : { kind: 'bed', featureId: to.slice(4) };
  return (
    <Section id="pot-on" title="Pot on" open={small}>
      <p class="small">
        In {featureLabel(pot).toLowerCase() === 'pot' ? 'a pot' : `the ${featureLabel(pot).toLowerCase()},`} {sizeText(size)} ({litresText(size.litres)}). {plant.commonName} wants a pot about {cmText(need)} across
        {small ? ', so it’s due a bigger pot.' : ', so it has room for now.'}
      </p>
      <label class="field">
        Move it to
        <select value={to} onChange={(e) => setTo((e.currentTarget as HTMLSelectElement).value)}>
          <option value="new">A new pot, {cmText(choices.suggested)} across, beside this one</option>
          {choices.pots.map((f) => (
            <option key={f.id} value={`pot:${f.id}`}>
              {featureLabel(f)}, {cmText(potSize(f)!.across)} across
            </option>
          ))}
          {choices.beds.map((f) => (
            <option key={f.id} value={`bed:${f.id}`}>
              Out into {featureLabel(f)}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        class="btn"
        onClick={() => {
          const g = store.get().garden;
          const next = potOn(g, pl.id, target(), plantOf, todayIso());
          if (next === g) return app.notify('That isn’t on the plan any more. Choose somewhere else.');
          store.apply(updateGarden(() => next));
          app.notify(`${plant.commonName} potted on. A note of it is under its Notes.`, { undo: true });
        }}
      >
        Pot it on
      </button>
    </Section>
  );
}

// ---------- Sowing in batches ----------

const WEEK_CHOICES = [1, 2, 3, 4];

/**
 * Sowing little and often: split a row or block into batches a few weeks apart, or, for a batch, when it's to be sown
 * and the others in its set.
 */
function BatchesSection({ store, garden, pl, plant, select }: { store: Store; garden: Garden; pl: Planting; plant: Plant; select: (id: string) => void }) {
  const app = useApp();
  const today = todayIso();
  const direct = sowingOf(plant, pl) === 'direct';
  // Its months as they are here: a batch's date stands, whatever the months say.
  const here = plantHere(plant, garden);
  const sowMonths = (here.sowing ?? []).filter((x) => (direct ? x.method === 'direct' : x.method !== 'direct')).flatMap((x) => x.months);
  const months = sowMonths.length ? sowMonths : (here.sowing ?? []).flatMap((x) => x.months);
  const most = maxBatches(pl, plant);
  const [count, setCount] = useState(Math.min(3, Math.max(MIN_BATCHES, most)));
  const [weeks, setWeeks] = useState(3);
  const [first, setFirst] = useState(() => nextInMonths(today, months) ?? today);

  if (pl.batch) {
    const set = batchesOf(garden, pl);
    return (
      <Section id="batches" title={batchLabel(pl)!}>
        {!pl.sownOn && pl.sowBy && (
          <label class="field">
            Sow on
            <input type="date" value={pl.sowBy} onChange={(e) => {
              const v = (e.currentTarget as HTMLInputElement).value;
              if (v) store.apply(updateGarden((g) => setSowBy(g, pl.id, v)));
            }} />
          </label>
        )}
        <ul class="plain-list batch-list">
          {set.map((b) => (
            <li key={b.id}>
              <button type="button" class="link-btn" aria-current={b.id === pl.id ? 'true' : undefined} disabled={b.id === pl.id} onClick={() => select(b.id)}>
                {batchLabel(b)}
              </button>{' '}
              <span class="muted small">{b.sownOn ? `sown ${formatDate(b.sownOn)}` : b.sowBy ? `to sow about ${formatDate(b.sowBy)}` : ''}</span>
            </li>
          ))}
        </ul>
      </Section>
    );
  }
  if (!canSowInBatches(plant, pl) || most < MIN_BATCHES) return null;
  const dates = batchDates(first, count, weeks * 7);
  const late = dates.filter((d) => !months.includes(Number(d.slice(5, 7))));
  return (
    <Section id="batches" title="Sow in batches" open={false}>
      <p class="muted small">
        Sow a little at a time, a few weeks apart, for a steady supply instead of a glut. The {pl.layout === 'row' ? 'row is split into shorter rows' : 'block is split into strips'}, each
        sown on its own date, with its own sowing job.
      </p>
      <div class="field-row">
        <label class="field">
          Batches
          <select value={count} onChange={(e) => setCount(Number((e.currentTarget as HTMLSelectElement).value))}>
            {Array.from({ length: most - MIN_BATCHES + 1 }, (_, i) => i + MIN_BATCHES).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          Every
          <select value={weeks} onChange={(e) => setWeeks(Number((e.currentTarget as HTMLSelectElement).value))}>
            {WEEK_CHOICES.map((w) => (
              <option key={w} value={w}>
                {w === 1 ? 'week' : `${w} weeks`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label class="field">
        First sowing
        <input type="date" value={first} onChange={(e) => setFirst((e.currentTarget as HTMLInputElement).value || first)} />
      </label>
      <p class="small">Sow on {dates.map((d) => shortDate(d)).join(', ')}.</p>
      {late.length > 0 && <p class="muted small">{late.length === 1 ? `${shortDate(late[0]!)} is` : 'Some of these are'} outside its usual sowing months, {monthRanges(months)}.</p>}
      <button
        type="button"
        class="btn"
        onClick={() => {
          store.apply(updateGarden((g) => splitIntoBatches(g, pl.id, plant, count, weeks * 7, first)));
          app.notify(`${plant.commonName} split into ${count} batches, ${weeks === 1 ? 'a week' : `${weeks} weeks`} apart.`, { undo: true });
        }}
      >
        Split into {count} batches
      </button>
    </Section>
  );
}

export function PlantingPanel(props: InspectorProps & { pl: Planting }) {
  const { store, garden, pl, setSelected, plantOf, findings, sunJune } = props;
  const app = useApp();
  const commit = (fn: (g: Garden) => Garden) => store.apply(updateGarden(fn));
  const plant = plantOf(pl.plantId);
  const sized = sizedPlant(plant, pl);
  const bed = garden.features.find((f) => f.id === pl.featureId);
  const n = plantCount(pl, plant);
  // In a list, rows of one sowing are shown as one: count them all.
  const rows = [pl, ...(props.together ?? []).map((id) => garden.plantings.find((p) => p.id === id)).filter((p): p is Planting => !!p && !p.removedOn)];
  const total = rows.reduce((a, p) => a + plantCount(p, plant), 0);
  const layout = pl.layout ?? 'single';
  const mine = findings.filter((f) => f.plantingIds.includes(pl.id));
  const length = pl.endPoint ? Math.hypot(pl.endPoint[0] - pl.x, pl.endPoint[1] - pl.y) : 0;
  const sun = sunJune ? averageHours(sunJune, plantPositions(pl, plant)) : null;
  const status = plantingStatus(pl);
  const stage = currentStage(pl);
  const cover = microclimateOf(garden, pl);
  const today = todayIso();
  // When it's likely to be ready, from the warmth it gets here (UK climate averages), and under glass if it's covered.
  const { weather } = useWeatherNow();
  const steps = timeline(plant, pl, garden, today, weather);
  const step = nextStep(pl, plantHere(plant, garden), Number(today.slice(5, 7)), cover?.climate ?? null, steps, today);
  // Past its season, it's only clearing that's left, unless it may be on a windowsill for the winter.
  const pastClearing = clearingDue(steps);
  const over = pastClearing && !mayOverwinter(plant, bed);
  const expected = status !== 'planned' && (over || !pastClearing) ? expectedText(steps, plant, today) : null;
  const canEdit = true;
  // Late to reach its next stage, unless you've said you're still waiting.
  const behind = pl.snoozeUntil && pl.snoozeUntil > today ? null : behindOf(plant, pl, garden, today, weather);

  return (
    <div class="inspector-body">
      <Heading eyebrow={`${LAYOUT_LABEL[layout]}${bed ? ` in ${placeLabel(bed)}` : ''}`} title={plantingName(pl, plant)} plant={plant} />
      <p class="status-line">
        <span class={`status-chip status-${status}`}>
          {stageNow(plant, stage, pl, todayIso())}
          {stageDate(pl, stage) && !restingNow(plant, stage, Number(todayIso().slice(5, 7))) ? ` ${formatDate(stageDate(pl, stage)!)}` : ''}
        </span>
        {step && <span class="muted small">{step}</span>}
      </p>
      {expected && (
        <p class="expect-line">
          {expected}
          {!over && <span class="muted small">, {weather ? 'by this year’s weather and the forecast' : 'by the usual warmth here'}</span>}
        </p>
      )}
      {behind && (
        <div class="behind-line">
          <p>
            <strong>Running behind.</strong> {behindText(behind, shortDate, today)} If it has moved on, say so with “What’s happened?” below.
          </p>
          <Causes b={behind} />
          <BehindActions b={behind} store={store} plant={plant} />
        </div>
      )}
      {cover && (
        <p class="cover-fact">
          Under cover in {featureLabel(cover.feature)}: {climateText(cover.climate)}.
        </p>
      )}
      {canEdit && <WhatsHappened key={pl.id} store={store} garden={garden} pl={pl} plant={plant} covered={!!cover} together={props.together ?? []} />}

      <PanelTabs
        id="planting"
        tabs={[
          {
            id: 'care',
            label: mine.length ? `Care (${mine.length})` : 'Care',
            body: (
              <>
                <StageAdvice pl={pl} plant={plant} covered={!!cover} over={over} />
                {bed && isSoftGround(bed) && (bed.material ?? 'lawn') === 'lawn' && plant.art?.form === 'bulb' && (
                  <p class="muted small">In a lawn: leave the grass long round them until their leaves die back, about six weeks after flowering, so they flower again next year.</p>
                )}
                {mine.length > 0 && <FindingsList findings={mine} {...findingsProps(props)} />}
                {canEdit && <BatchesSection key={pl.id} store={store} garden={garden} pl={pl} plant={plant} select={(id) => setSelected({ type: 'planting', id })} />}
                {canEdit && (
                  <label class="field variety-field">
                    Variety
                    <input
                      type="text"
                      list={`variety-list-${pl.id}`}
                      maxLength={80}
                      defaultValue={pl.variety ?? ''}
                      key={`${pl.id}:${pl.variety ?? ''}`}
                      placeholder={plant.variety ?? 'e.g. Sungold, Charlotte'}
                      onBlur={(e) => {
                        const next = (e.currentTarget as HTMLInputElement).value.trim();
                        if (next !== (pl.variety ?? '')) commit((g) => setPlantingVariety(g, rows.map((r) => r.id), next));
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
                      }}
                    />
                    <datalist id={`variety-list-${pl.id}`}>
                      {[
                        ...new Set([
                          ...(plant.variety ? [plant.variety] : []),
                          ...(garden.seeds ?? [])
                            .filter((k) => k.name && (k.plantId === plant.id || (plant.varietyOf && k.plantId === plant.varietyOf)))
                            .map((k) => k.name!),
                        ]),
                      ].map((v) => (
                        <option key={v} value={v} />
                      ))}
                    </datalist>
                  </label>
                )}
                <dl class="facts">
                  <dt>{countWord(plant).replace(/^./, (c) => c.toUpperCase())}</dt>
                  <dd>
                    {total}
                    {rows.length > 1 ? ` in ${rows.length} rows` : ''}
                  </dd>
                  {layout === 'row' && (
                    <>
                      <dt>Row length</dt>
                      <dd>{formatLength(Math.round(length))}</dd>
                    </>
                  )}
                  <dt>Spacing</dt>
                  <dd>{formatSpacing(plant.size.spacingMm)}</dd>
                  {layout === 'row' && (
                    <>
                      <dt>Between rows</dt>
                      <dd>{formatSpacing(rowSpacingOf(plant))}</dd>
                    </>
                  )}
                  <dt>Spread</dt>
                  <dd>{formatLength(spreadOf(sized))}</dd>
                  {sized.size.heightMm !== undefined && (
                    <>
                      <dt>Height</dt>
                      <dd>{formatLength(sized.size.heightMm)}</dd>
                    </>
                  )}
                  {sun !== null && (
                    <>
                      <dt>Sun in {MONTHS[sunJune!.month - 1]}</dt>
                      <dd>
                        {formatHours(sun)} a day <span class="muted">(wants {formatHours(sunNeeded(plant))})</span>
                      </dd>
                    </>
                  )}
                </dl>
                {/* On a phone, moving it exactly: kept out of the folded details, where it'd never be found. */}
                {canEdit && !props.list && props.nudge && <NudgePad nudge={props.nudge} what={plant.commonName.toLowerCase()} />}
                {canEdit && (
                  <details class="advanced">
                    <summary>Change the details</summary>
                    {(layout !== 'single' || rows.length > 1) && (
                      <NumberField
                        label={rows.length > 1 ? `Plants, in all ${rows.length} rows` : layout === 'row' ? 'Plants in this row' : 'Plants'}
                        unit="plants"
                        value={total}
                        min={1}
                        max={5000}
                        onCommit={(c) => {
                          // A row keeps its ends; a block grows or shrinks; rows of one sowing are laid again as that many.
                          let left = 0;
                          commit((g) => {
                            const done = setPlantingCount(g, rows.map((r) => r.id), c, plantOf);
                            left = done.left;
                            return done.garden;
                          });
                          if (left > 0) app.notify(`There was room for ${c - left} of the ${c}, at their usual spacing.`);
                        }}
                      />
                    )}
                    {layout === 'single' && (
                      <>
                        <fieldset class="choice">
                          <legend>Size</legend>
                          <div class="happened-chips">
                            {PLANT_SIZES.map((s) => (
                              <button key={s} type="button" class="chip" aria-pressed={!pl.spreadMm && !pl.heightMm && (pl.size ?? 'medium') === s} onClick={() => commit((g) => setPlantingSize(g, pl.id, s))}>
                                {SIZE_LABEL[s]}
                              </button>
                            ))}
                          </div>
                        </fieldset>
                        <div class="field-row">
                          <NumberField label="Spread" unit="mm" value={spreadOf(sized)} min={10} max={50000} onCommit={(mm) => commit((g) => setPlantingMm(g, pl.id, 'spreadMm', mm))} />
                          <NumberField label="Height" unit="mm" value={sized.size.heightMm ?? 0} min={0} max={50000} onCommit={(mm) => commit((g) => setPlantingMm(g, pl.id, 'heightMm', mm))} />
                        </div>
                      </>
                    )}
                    <label class="field">
                      Sown or planted on
                      <input
                        type="date"
                        value={pl.sownOn ?? ''}
                        onChange={(e) => {
                          // Part-way through typing a date it reads as empty: that isn't saying it was never sown.
                          const v = (e.currentTarget as HTMLInputElement).value;
                          if (v) commit((g) => [pl.id, ...(props.together ?? [])].reduce((acc, id) => updatePlanting(acc, id, { sownOn: v }), g));
                        }}
                        onBlur={(e) => {
                          // Left empty, it goes back to the date it's still kept under.
                          const input = e.currentTarget as HTMLInputElement;
                          if (!input.value) input.value = pl.sownOn ?? '';
                        }}
                      />
                    </label>
                    {!props.list && (
                      <p class="muted small">
                        Drag to move{layout !== 'single' ? '; drag the square handles to change its size' : ''}.{!touchScreen() && ' Arrow keys nudge by 1 cm.'}
                      </p>
                    )}
                  </details>
                )}
                <button type="button" class="link-btn about-plant" onClick={() => app.openPlant(plant.id)}>
                  About {plant.commonName.toLowerCase()}: when to sow, pests, neighbours
                </button>
              </>
            ),
          },
          {
            id: 'timeline',
            label: 'Timeline',
            body: (
              <>
                <StageRail pl={pl} plant={plant} covered={!!cover} steps={steps} photos={photosOf(garden, pl.id)} />
                {canEdit && <StageCorrect store={store} pl={pl} plant={plant} covered={!!cover} together={props.together ?? []} />}
              </>
            ),
          },
          {
            id: 'notes',
            label: (() => {
              const count = garden.notes.filter((x) => x.plantingId === pl.id).length;
              return count ? `Notes (${count})` : 'Notes';
            })(),
            body: <NotesSection store={store} garden={garden} on={{ plantingId: pl.id }} />,
          },
        ]}
      />

      {bed && isPot(bed) && n === 1 && plant.category !== 'weed' && <PotOnSection key={`pot-on-${pl.id}`} store={store} garden={garden} pl={pl} plant={plant} pot={bed} plantOf={plantOf} />}

      <div class="button-row panel-foot">
        {bed && (
          <button type="button" class="btn" onClick={() => setSelected({ type: 'feature', id: bed.id })}>
            Show {featureLabel(bed)}
          </button>
        )}
        {canEdit && (
          <MoreMenu
            label="More for this planting"
            items={[
              props.list && props.moveToBed
                ? { label: 'Move to another bed', icon: 'plan' as const, onSelect: () => props.moveToBed!(pl.id) }
                : {
                    label: 'Copy, to paste in another bed',
                    icon: 'copy',
                    keys: 'Ctrl+C',
                    onSelect: () => {
                      copyPlanting(pl);
                      app.notify(`${plant.commonName} copied. Pick a bed or pot and choose Paste, or press Ctrl+V over it.`);
                    },
                  },
              status !== 'cleared'
                ? {
                    label: 'Mark as cleared',
                    icon: 'check',
                    onSelect: () => {
                      commit((g) => harvestPlantings(g, [pl.id], todayIso()));
                      setSelected(bed ? { type: 'feature', id: bed.id } : null);
                      app.notify(`${plant.commonName} marked as cleared.`, { undo: true });
                    },
                  }
                : { label: props.list ? 'Put it back' : 'Put back on the plan', icon: 'undo', onSelect: () => commit((g) => restorePlanting(g, pl.id)) },
              {
                label: 'Delete',
                icon: 'trash',
                onSelect: () => {
                  commit((g) => deletePlanting(g, pl.id));
                  setSelected(null);
                  app.notify(`${plant.commonName} deleted.`, { undo: true });
                },
              },
            ]}
          />
        )}
      </div>
    </div>
  );
}

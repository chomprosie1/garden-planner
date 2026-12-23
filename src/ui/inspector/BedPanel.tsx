// Bed / pot / greenhouse inspector panel and cover climate controls.

import { climateOf, climateText, coverEffects, DEFAULT_CLIMATE, isCover, microclimateAt, placeFor, type CoverKind } from '../../climate/microclimate';
import { addPlace, makePlace } from '../../lifecycle/shed';
import { currentStage, stageLabel } from '../../lifecycle/stages';
import { featureLabel, KINDS, pivotOf, updateFeature } from '../../model/features';
import { todayIso } from '../../model/ids';
import { updateGarden, type Store } from '../../model/store';
import type { Climate, Feature, Garden } from '../../model/types';
import { clearBed, plantCount, restorePlanting } from '../../planting/place';
import { cmText, litresText, potSize, sizeText } from '../../planting/pots';
import { areaHours } from '../../sun/hours';
import { useApp } from '../appContext';
import { FindingsList } from '../Findings';
import { HelpLink } from '../HelpLink';
import { InspireButton } from '../Inspire';
import { formatDate, NotesSection } from '../NotesSection';
import { PlantIcon } from '../PlantIcon';
import { RotationSwitch } from '../RotationSwitch';
import { BedSoil } from '../SoilFields';
import { FeaturePanel } from './FeaturePanel';
import { findingsProps, Heading, LAYOUT_LABEL, NumberField, Section, SunFact, type SharedInspectorProps } from './shared';

/** A greenhouse or cold frame: how much warmer it is, what that changes, and its place in the Potting Shed. */
function CoverSection({ store, garden, f, locked }: { store: Store; garden: Garden; f: Feature; locked: boolean }) {
  const app = useApp();
  const commit = (fn: (g: Garden) => Garden) => store.apply(updateGarden(fn));
  const c = climateOf(f)!;
  const set = (patch: Partial<Climate>) => commit((g) => updateFeature(g, f.id, { climate: { ...c, ...patch } }));
  const usual = DEFAULT_CLIMATE[f.kind as CoverKind];
  const isUsual = c.heated === usual.heated && c.dayGainC === usual.dayGainC && c.nightGainC === usual.nightGainC;
  const place = placeFor(garden, f.id);
  return (
    <Section id="cover" title="Under cover">
      <p class="cover-fact">Warmer than outside: {climateText(c)}.</p>
      <p class="muted small">{coverEffects(c)}</p>
      {!locked && (
        <>
          {f.kind === 'greenhouse' && (
            <label class="check">
              <input type="checkbox" checked={c.heated} onChange={(e) => set({ heated: (e.currentTarget as HTMLInputElement).checked })} />
              Heated, kept frost-free
            </label>
          )}
          <div class="field-row">
            <NumberField label="Warmer by day" unit="°C" value={c.dayGainC} max={20} onCommit={(dayGainC) => set({ dayGainC })} />
            {!c.heated && <NumberField label="At night" unit="°C" value={c.nightGainC} max={10} onCommit={(nightGainC) => set({ nightGainC })} />}
          </div>
          {!isUsual && (
            <button type="button" class="link-btn small" onClick={() => commit((g) => updateFeature(g, f.id, { climate: undefined }))}>
              Back to the usual for a {KINDS[f.kind].label.toLowerCase()}
            </button>
          )}
        </>
      )}
      {place ? (
        <p class="small">
          Seedlings raised in here are on <strong>{place.name}</strong> in the Shed.{' '}
          <button type="button" class="link-btn" onClick={() => app.go('shed')}>
            Open the shed
          </button>
        </p>
      ) : (
        <button
          type="button"
          class="btn"
          onClick={() => {
            commit((g) => addPlace(g, { ...makePlace(f.kind === 'greenhouse' ? 'greenhouse-bench' : 'cold-frame', featureLabel(f)), featureId: f.id }));
            app.notify(`${featureLabel(f)} added to the Shed, for trays raised in here.`, { undo: true });
          }}
        >
          Raise seedlings in here
        </button>
      )}
      <p class="assumption">Rough averages for a sunny day and a clear night in spring. Shade it and open the vents on hot days.</p>
      <HelpLink topic="greenhouse">How growing under glass works</HelpLink>
    </Section>
  );
}

/** A bed while planting: its sun, what's growing, its checks, what grew before, and notes. */
export function BedPanel(props: SharedInspectorProps & { bed: Feature }) {
  const { store, garden, bed, setSelected, startPlanting, plantOf, findings, sunJune, zoomTo } = props;
  const app = useApp();
  const commit = (fn: (g: Garden) => Garden) => store.apply(updateGarden(fn));
  const here = garden.plantings.filter((p) => p.featureId === bed.id);
  const growing = here.filter((p) => !p.removedOn);
  const past = here.filter((p) => p.removedOn).sort((a, b) => b.removedOn!.localeCompare(a.removedOn!));
  const mine = findings.filter((f) => f.featureIds.includes(bed.id));
  const sun = sunJune ? areaHours(sunJune, bed.footprint) : null;
  const pot = potSize(bed);
  // A bed inside a greenhouse is under cover too.
  const over = isCover(bed) ? null : microclimateAt(garden, pivotOf(bed));
  return (
    <div class="inspector-body">
      <Heading eyebrow={KINDS[bed.kind].label} title={featureLabel(bed)} />
      {pot && (
        <p class="small pot-size">
          {sizeText(pot)}, {cmText(pot.depth)} deep: {litresText(pot.litres)} of compost.
        </p>
      )}
      {sun !== null && <SunFact hours={sun} month={sunJune!.month} />}
      {over && (
        <p class="cover-fact">
          Under cover in {featureLabel(over.feature)}: {climateText(over.climate)}.
        </p>
      )}
      <div class="button-row">
        <button type="button" class="btn btn-primary" onClick={startPlanting}>
          Add plants
        </button>
        {/* Nothing in the ground or planned, bar batches still to sow: room for an idea. */}
        {!growing.some((p) => !p.sowBy) && <InspireButton store={store} garden={garden} f={bed} />}
        {!props.list && (
          <button type="button" class="btn" onClick={() => zoomTo(bed.footprint)}>
            Zoom to bed
          </button>
        )}
      </div>

      <Section id="growing" title={`Growing here${growing.length ? ` (${growing.length})` : ''}`}>
        {growing.length === 0 ? (
          <p class="muted small">Nothing growing.</p>
        ) : (
          <ul class="layer-list">
            {growing.map((p) => {
              const plant = plantOf(p.plantId);
              const n = plantCount(p, plant);
              return (
                <li key={p.id}>
                  <button type="button" onClick={() => setSelected({ type: 'planting', id: p.id })}>
                    <PlantIcon plant={plantOf(p.plantId)} size={22} />
                    <span>{plant.commonName}</span>
                    <span class="muted small">
                      {n > 1 ? `${LAYOUT_LABEL[p.layout ?? 'single']} of ${n}` : '1 plant'} · {stageLabel(plantOf(p.plantId), currentStage(p), p)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <FindingsList findings={mine} {...findingsProps(props)} />
        {growing.length > 0 && (
          <>
            <button
              type="button"
              class="btn"
              onClick={() => {
                commit((g) => clearBed(g, bed.id, todayIso()));
                app.notify(`${featureLabel(bed)} cleared. What grew there is kept under "Grown here before".`, { undo: true });
              }}
            >
              Clear this bed
            </button>
            <p class="muted small">Clearing keeps a record of what grew here, for rotating crops.</p>
          </>
        )}
      </Section>

      {isCover(bed) && <CoverSection store={store} garden={garden} f={bed} locked={props.locked} />}

      <Section id="soil" title="Soil" open={false}>
        <BedSoil store={store} garden={garden} bed={bed} />
        <RotationSwitch garden={garden} bed={bed} plantOf={plantOf} set={(patch) => commit((g) => updateFeature(g, bed.id, patch))} />
      </Section>

      {past.length > 0 && (
        <Section id="history" title={`Grown here before (${past.length})`} open={false}>
          <ul class="history-list">
            {past.map((p) => (
              <li key={p.id}>
                <span>
                  {plantOf(p.plantId).commonName}
                  <span class="muted small"> · cleared {formatDate(p.removedOn!)}</span>
                </span>
                <button type="button" class="link-btn small" onClick={() => commit((g) => restorePlanting(g, p.id))}>
                  Put back
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section id="bed-shape" title="Shape, size and edging" open={false}>
        {props.locked ? <p class="muted small">The layout is locked. Unlock it with the padlock to change the bed.</p> : <FeaturePanel {...props} f={bed} variant="layout" embedded />}
      </Section>
      <NotesSection store={store} garden={garden} on={{ featureId: bed.id }} />
    </div>
  );
}

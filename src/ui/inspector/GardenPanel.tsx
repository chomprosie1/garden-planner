// Garden-level inspector panels: boundary details, garden overview/layers/north/trace,
// trace calibration, planting overview, and sun overview.

import { useState } from 'preact/hooks';
import { parseLength } from '../../canvas/snap';
import { formatArea, formatLength } from '../../canvas/viewport';
import { perimeter, polygonArea } from '../../geometry/polygon';
import { currentStage, stageLabel } from '../../lifecycle/stages';
import { featureLabel, KINDS, type Target } from '../../model/features';
import { updateGarden, type Store } from '../../model/store';
import type { Garden, Point } from '../../model/types';
import { canHold, isContainer, isSoftGround } from '../../planting/place';
import { formatHours } from '../../planting/rules';
import { openTraceKey } from '../../storage/gardens';
import { deleteBlob, saveBlob } from '../../storage/idb';
import { areaHours, lightBand } from '../../sun/hours';
import { useApp } from '../appContext';
import { FindingsList } from '../Findings';
import { UseLocationButton } from '../GardenSettings';
import { touchScreen } from '../hooks';
import { PlantIcon } from '../PlantIcon';
import type { Tool } from '../planTypes';
import { Straighten } from '../Straighten';
import { BAND_LABEL, findingsProps, Heading, MONTHS, NumberField, Section, type InspectorProps } from './shared';

export function BoundaryPanel({ garden, setTool }: { garden: Garden; setTool: (t: Tool) => void }) {
  const b = garden.boundary;
  return (
    <div class="inspector-body">
      <Heading eyebrow="Boundary" title="The edge of your garden" />
      <dl class="facts">
        <dt>Area</dt>
        <dd>{b.length >= 3 ? formatArea(polygonArea(b)) : '–'}</dd>
        <dt>Perimeter</dt>
        <dd>{b.length >= 3 ? formatLength(perimeter(b)) : '–'}</dd>
        <dt>Corners</dt>
        <dd>{b.length}</dd>
      </dl>
      <p class="muted small">Drag a corner to move it. {touchScreen() ? 'Tap an edge twice to add a corner.' : 'Double-click an edge to add a corner. Select a corner and press Delete to remove it.'}</p>
      <button type="button" class="btn" onClick={() => setTool('boundary')}>
        Redraw the boundary
      </button>
    </div>
  );
}

export function GardenPanel({ store, garden, setSelected, setTool, embedded = false }: { store: Store; garden: Garden; setSelected: (t: Target | null) => void; setTool: (t: Tool) => void; embedded?: boolean }) {
  const app = useApp();
  const commit = (fn: (g: Garden) => Garden) => store.apply(updateGarden(fn));
  const b = garden.boundary;
  const [straightening, setStraightening] = useState(false);
  const pickTrace = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || !file.type.startsWith('image/')) return;
    await saveBlob(openTraceKey(), file);
    const xs = b.map((p) => p[0]);
    const ys = b.map((p) => p[1]);
    const width = b.length >= 2 ? Math.max(...xs) - Math.min(...xs) : 10000;
    commit((g) => ({ ...g, trace: { x: b.length ? Math.min(...xs) : 0, y: b.length ? Math.min(...ys) : 0, widthMm: width || 10000, opacity: 0.5, calibrated: false } }));
    setTool('calibrate');
  };

  return (
    <div class={embedded ? 'inspector-body inspector-more' : 'inspector-body'}>
      {!embedded && <Heading eyebrow="Garden" title={garden.name} />}
      {b.length >= 3 ? (
        <dl class="facts">
          <dt>Area</dt>
          <dd>{formatArea(polygonArea(b))}</dd>
          <dt>Perimeter</dt>
          <dd>{formatLength(perimeter(b))}</dd>
        </dl>
      ) : (
        <p class="muted small">No boundary. That's fine for a balcony or a few pots; for a garden, choose Set boundary shape… in the ⋯ menu.</p>
      )}

      <Section id="layers" title="On the plan">
        {garden.features.length === 0 ? (
          <p class="muted small">Nothing yet. Beds, paths, fences and trees you draw are listed here.</p>
        ) : (
          <ul class="layer-list">
            {[...garden.features].reverse().map((f) => (
              <li key={f.id}>
                <button type="button" onClick={() => setSelected({ type: 'feature', id: f.id })}>
                  <span class={`swatch swatch-${f.kind}${f.material ? ` material-${f.material}` : ''}`} aria-hidden="true" />
                  <span>{featureLabel(f)}</span>
                  <span class="muted small">{KINDS[f.kind].label}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="north" title="North">
        <NumberField label="Degrees clockwise from the top of the plan" unit="°" value={garden.northRotationDeg} min={0} max={359} onCommit={(n) => commit((g) => ({ ...g, northRotationDeg: n }))} />
        <p class="muted small">Or drag the north arrow on the plan. Check true north against a map: every shadow depends on it.</p>
      </Section>

      <Section id="trace" title="Trace a photo" open={false}>
        {!garden.trace ? (
          <>
            <p class="muted small">Load a photo or screenshot of your garden from above, then trace over it. It stays on this device and is not part of the backup file.</p>
            <label class="btn">
              Choose a photo…
              <input type="file" accept="image/*" hidden onChange={pickTrace} />
            </label>
          </>
        ) : (
          <>
            <label class="field">
              See-through: {Math.round(garden.trace.opacity * 100)}%
              <input
                type="range"
                min={10}
                max={100}
                step={5}
                value={Math.round(garden.trace.opacity * 100)}
                onChange={(e) => commit((g) => ({ ...g, trace: { ...g.trace!, opacity: Number((e.currentTarget as HTMLInputElement).value) / 100 } }))}
              />
            </label>
            <p class="muted small">
              {garden.trace.calibrated ? 'Scale set.' : 'Set the scale: click two points on the photo a known distance apart.'} Taken at an angle, from a window? Straighten it
              first, from four corners of something you can measure.
            </p>
            {straightening && <Straighten store={store} garden={garden} close={() => setStraightening(false)} />}
            <div class="button-row">
              <button type="button" class="btn" title="For a photo taken at an angle, from a window" onClick={() => setStraightening(true)}>
                Straighten it…
              </button>
              <button type="button" class="btn" onClick={() => setTool('calibrate')}>
                Set scale
              </button>
              <button type="button" class="btn" onClick={() => setTool('trace')}>
                Move photo
              </button>
              <button
                type="button"
                class="btn btn-danger"
                onClick={async () => {
                  commit((g) => {
                    const { trace: _drop, ...rest } = g;
                    return rest;
                  });
                  await deleteBlob(openTraceKey());
                  app.notify('Photo removed.');
                }}
              >
                Remove
              </button>
            </div>
          </>
        )}
      </Section>
      <p class="assumption">Assumes flat ground.</p>
    </div>
  );
}

export function Calibrate({ store, garden, points, done }: { store: Store; garden: Garden; points: [Point, Point]; done: () => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const measured = Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]);
  const apply = (e: Event) => {
    e.preventDefault();
    const real = parseLength(text);
    if (!real) return setError('Type a length, such as 4200 or 4.2 m.');
    if (!garden.trace || measured === 0) return done();
    const k = real / measured;
    const [ax, ay] = points[0];
    const t = garden.trace;
    // Scale about the first point so it stays where it is.
    store.apply(
      updateGarden((g) => ({
        ...g,
        trace: { ...t, widthMm: Math.round(t.widthMm * k), x: Math.round(ax - (ax - t.x) * k), y: Math.round(ay - (ay - t.y) * k), calibrated: true },
      })),
    );
    done();
  };
  return (
    <form class="inspector-body" onSubmit={apply}>
      <Heading eyebrow="Trace photo" title="Set the scale" />
      <p>The two points you clicked are {formatLength(measured)} apart on the plan. How far apart are they really?</p>
      <label class="field">
        Real distance
        <input autoFocus value={text} placeholder="e.g. 4200 or 4.2 m" onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
      </label>
      {error && <p class="message">{error}</p>}
      <div class="button-row">
        <button type="submit" class="btn btn-primary">
          Set scale
        </button>
        <button type="button" class="btn" onClick={done}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Planting, with nothing selected: the checks, and every bed with what's in it. */
export function PlantingOverview(props: InspectorProps) {
  const { garden, findings, plantOf, setSelected, startPlanting } = props;
  // Beds, pots and planters, and a lawn or other ground once something's planted in it.
  const beds = garden.features.filter((f) => isContainer(f) || (isSoftGround(f) && garden.plantings.some((p) => p.featureId === f.id && !p.removedOn)));
  const growing = garden.plantings.filter((p) => !p.removedOn);
  const warnings = findings.filter((f) => f.level === 'warn').length;
  return (
    <div class="inspector-body">
      <Heading eyebrow="Your garden" title={garden.name} />
      {!garden.features.some(canHold) ? (
        <div class="next-step">
          <p>Plants go in beds, pots and planters, or on a lawn. Drag one in from <strong>Beds and pots</strong> below the plan.</p>
        </div>
      ) : (
        <button type="button" class="btn btn-primary" onClick={startPlanting}>
          Plant something
        </button>
      )}

      {growing.length > 0 && (
        <Section id="checks" title={warnings ? `Plant checks (${warnings})` : 'Plant checks'}>
          <p class="small">{warnings === 0 ? 'No problems found with spacing, neighbours or light.' : `${warnings} ${warnings === 1 ? 'thing' : 'things'} to look at. Pick one to see it on the plan.`}</p>
          <FindingsList findings={findings} {...findingsProps(props)} />
          <p class="assumption">Light is checked against the sun each planting gets on 15 June. Assumes flat ground.</p>
        </Section>
      )}

      {beds.length > 0 && (
        <Section id="beds" title="Beds and plants">
          <ul class="bed-tree">
            {beds.map((b) => {
              const here = growing.filter((p) => p.featureId === b.id);
              return (
                <li key={b.id}>
                  <button type="button" class="bed-tree-bed" onClick={() => setSelected({ type: 'feature', id: b.id })}>
                    <span class={`swatch swatch-${b.kind}`} aria-hidden="true" />
                    <span>{featureLabel(b)}</span>
                    <span class="muted small">{here.length ? `${here.length} ${here.length === 1 ? 'planting' : 'plantings'}` : 'empty'}</span>
                  </button>
                  {here.length > 0 && (
                    <ul>
                      {here.map((p) => (
                        <li key={p.id}>
                          <button type="button" onClick={() => setSelected({ type: 'planting', id: p.id })}>
                            <PlantIcon plant={plantOf(p.plantId)} size={22} />
                            <span>{plantOf(p.plantId).commonName}</span>
                            <span class="muted small">{stageLabel(plantOf(p.plantId), currentStage(p), p)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </Section>
      )}
    </div>
  );
}

/** Sun, with nothing selected: whether the location is set, and how sunny each bed is. */
export function SunOverview({ store, garden, sunJune, setSelected }: InspectorProps) {
  const app = useApp();
  const beds = garden.features.filter(isContainer);
  const defaultLocation = garden.latitude === 52.5 && garden.longitude === -1.5;
  return (
    <div class="inspector-body">
      <Heading eyebrow="Sun and shade" title={garden.name} />
      {defaultLocation ? (
        <div class="next-step">
          <p>
            <strong>Set your location</strong> for exact sun times. Until then the plan uses the middle of England.
          </p>
          <UseLocationButton store={store} onMessage={(m) => m && app.notify(m.lines.join(" "))} />
        </div>
      ) : (
        <p class="muted small">
          Location {garden.latitude.toFixed(2)}°, {garden.longitude.toFixed(2)}°. North is turned {garden.northRotationDeg}° from the top of the plan.
        </p>
      )}
      <Section id="sun-beds" title={`Sun in each bed (${MONTHS[(sunJune?.month ?? 6) - 1]})`}>
        {beds.length === 0 ? (
          <p class="muted small">Draw beds to see how much sun each one gets.</p>
        ) : sunJune === null ? (
          <p class="muted small">Working out the sun…</p>
        ) : (
          <ul class="layer-list">
            {beds
              .map((b) => ({ b, h: areaHours(sunJune, b.footprint) }))
              .sort((x, y) => (y.h ?? -1) - (x.h ?? -1))
              .map(({ b, h }) => (
                <li key={b.id}>
                  <button type="button" onClick={() => setSelected({ type: 'feature', id: b.id })}>
                    <span class={`swatch swatch-${b.kind}`} aria-hidden="true" />
                    <span>{featureLabel(b)}</span>
                    <span class="muted small">{h === null ? 'outside the boundary' : `${formatHours(h)} · ${BAND_LABEL[lightBand(h)]}`}</span>
                  </button>
                </li>
              ))}
          </ul>
        )}
      </Section>
      <p class="assumption">Sun hours count direct sun only, from what you've drawn. Assumes flat ground.</p>
    </div>
  );
}

// Bed Focus panel: zoomed-in bed workspace featuring the 12-month Relay
// Planting timeline (Jan–Dec), one-tap follow-on crop suggestions with Shed
// sowing lead-times, and direct strip/row/block/spot zone painting.

import { useMemo, useState } from 'preact/hooks';
import { shortDate } from '../lifecycle/projection';
import { featureLabel } from '../model/features';
import type { Feature, Garden, Plant, ZoneKind } from '../model/types';
import { SOIL_LABEL, soilOf } from '../planting/soil';
import { PlantIcon } from '../ui/PlantIcon';
import type { Weather } from '../weather/weather';
import {
  applyRelayPlanting,
  suggestRelayCrops,
  type RelayGap,
  type RelaySuggestion,
  type StripLane,
} from './relay';
import { bedFrame, paintZoneInBed } from './zones';

interface Props {
  garden: Garden;
  bed: Feature;
  lanes: StripLane[];
  allPlants: Plant[];
  plantOf: (id: string) => Plant;
  todayIso: string;
  sunHoursJune: number | null;
  weather: Weather | null;
  activeStrip: number | null;
  setActiveStrip: (index: number | null) => void;
  onSelectPlanting: (id: string) => void;
  onApplyGarden: (next: Garden, message: string) => void;
  onExit: () => void;
}

const MONTH_LETTERS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const ZONE_CHOICES: { id: ZoneKind; label: string }[] = [
  { id: 'strip', label: 'Strip' },
  { id: 'row', label: 'Row' },
  { id: 'block', label: 'Block' },
  { id: 'spot', label: 'Spot' },
];

export function BedFocus({
  garden,
  bed,
  lanes,
  allPlants,
  plantOf,
  todayIso,
  sunHoursJune,
  weather,
  activeStrip,
  setActiveStrip,
  onSelectPlanting,
  onApplyGarden,
  onExit,
}: Props) {
  const [selectedGapId, setSelectedGapId] = useState<string | null>(null);
  const [zoneKind, setZoneKind] = useState<ZoneKind>('strip');
  const [paintLane, setPaintLane] = useState(0);
  const [query, setQuery] = useState('');

  const frame = useMemo(() => bedFrame(bed), [bed]);
  const soil = soilOf(garden, bed);
  const sizeText = frame ? `${+(frame.wMm / 1000).toFixed(1)} × ${+(frame.hMm / 1000).toFixed(1)} m usable` : null;

  const selectedGap: RelayGap | null = useMemo(() => {
    if (!selectedGapId) return null;
    for (const lane of lanes) {
      const hit = lane.gaps.find((g) => g.id === selectedGapId);
      if (hit) return hit;
    }
    return null;
  }, [lanes, selectedGapId]);

  const suggestions: RelaySuggestion[] = useMemo(() => {
    if (!selectedGap) return [];
    return suggestRelayCrops(garden, bed, selectedGap, allPlants, plantOf, {
      todayIso,
      sunHoursJune,
      weather,
      limit: 5,
    });
  }, [garden, bed, selectedGap, allPlants, plantOf, todayIso, sunHoursJune, weather]);

  const pickerPlants = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = allPlants.filter((p) => !p.retired && !p.varietyOf && p.category !== 'weed');
    if (!q) return list.slice(0, 8);
    return list
      .filter((p) => `${p.commonName} ${p.latinName ?? ''}`.toLowerCase().includes(q))
      .slice(0, 10);
  }, [allPlants, query]);

  const safeLaneIdx = Math.max(0, Math.min(lanes.length - 1, paintLane));

  const addRelay = (s: RelaySuggestion) => {
    if (!selectedGap) return;
    const res = applyRelayPlanting(garden, bed, selectedGap, s);
    if (!res) return;
    setSelectedGapId(null);
    const msg =
      s.sowingMode === 'indoors'
        ? `${s.plant.commonName} added to ${lanes[selectedGap.stripIndex]?.label.toLowerCase() ?? 'strip'}. Start in the Shed ${shortDate(s.sowDate)}.`
        : `${s.plant.commonName} added to ${lanes[selectedGap.stripIndex]?.label.toLowerCase() ?? 'strip'}. Sow direct ${shortDate(s.sowDate)}.`;
    onApplyGarden(res.garden, msg);
  };

  const paintPlant = (p: Plant) => {
    const lane = lanes[safeLaneIdx];
    if (!lane) return;
    const res = paintZoneInBed(garden, bed.id, p, { ...lane.zone, kind: zoneKind });
    if (!res) return;
    onApplyGarden(res.garden, `${p.commonName} placed in ${lane.label.toLowerCase()}.`);
  };

  return (
    <div class="bed-focus" aria-label={`Bed Focus: ${featureLabel(bed)}`}>
      <div class="bed-focus-head">
        <div>
          <p class="eyebrow">Bed focus</p>
          <h2 class="bed-focus-title">{featureLabel(bed)}</h2>
          <p class="muted small">
            {[
              sizeText,
              sunHoursJune !== null ? `${Math.round(sunHoursJune)} h June sun` : null,
              soil ? SOIL_LABEL[soil] : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <button type="button" class="btn btn-quiet" onClick={onExit}>
          Back to plot
        </button>
      </div>

      <section class="bed-focus-section" aria-label="12-month relay timeline">
        <div class="relay-head">
          <h3>Year plan</h3>
          <span class="muted small">Tap a gap for follow-on ideas</span>
        </div>

        <div class="relay-months" aria-hidden="true">
          {MONTH_LETTERS.map((m, i) => (
            <span key={i}>{m}</span>
          ))}
        </div>

        <div class="relay-lanes">
          {lanes.map((lane) => {
            const isActiveLane = activeStrip === lane.index;
            return (
              <div
                key={lane.index}
                class={`relay-lane${isActiveLane ? ' is-active' : ''}`}
                onMouseEnter={() => setActiveStrip(lane.index)}
                onMouseLeave={() => setActiveStrip(null)}
              >
                <div class="relay-lane-label">
                  <button
                    type="button"
                    class="link-btn"
                    onClick={() => {
                      setPaintLane(lane.index);
                      setActiveStrip(isActiveLane ? null : lane.index);
                    }}
                  >
                    {lane.label}
                  </button>
                </div>
                <div class="relay-track">
                  {lane.spans.map((sp) => {
                    const colSpan = Math.max(1, sp.endMonth - sp.startMonth + 1);
                    return (
                      <button
                        key={sp.plantingId}
                        type="button"
                        class={`relay-span${sp.planned ? ' is-planned' : ''}`}
                        style={{
                          gridColumn: `${sp.startMonth} / span ${colSpan}`,
                          background: sp.colour,
                        }}
                        title={`${sp.name}${sp.variety ? ` (${sp.variety})` : ''}: ${shortDate(sp.startDate)} – ${shortDate(sp.goneBy)}`}
                        onClick={() => onSelectPlanting(sp.plantingId)}
                      >
                        <span>{sp.name}</span>
                      </button>
                    );
                  })}
                  {lane.gaps.map((gap) => {
                    const colSpan = Math.max(1, gap.toMonth - gap.fromMonth + 1);
                    const open = selectedGapId === gap.id;
                    return (
                      <button
                        key={gap.id}
                        type="button"
                        class={`relay-gap${open ? ' is-open' : ''}`}
                        style={{ gridColumn: `${gap.fromMonth} / span ${colSpan}` }}
                        title={gap.label}
                        aria-expanded={open}
                        onClick={() => {
                          setSelectedGapId(open ? null : gap.id);
                          setActiveStrip(lane.index);
                        }}
                      >
                        {gap.precedingPlantId ? '+ Relay' : '+ Fill'}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {selectedGap && (
          <div class="relay-suggestions" role="region" aria-label={`Follow-on ideas for ${selectedGap.label}`}>
            <div class="relay-sug-head">
              <strong>{selectedGap.label}</strong>
              <button type="button" class="btn btn-quiet" onClick={() => setSelectedGapId(null)}>
                Close
              </button>
            </div>
            {suggestions.length === 0 ? (
              <p class="muted small">
                No automatic follow-on crops fit this window with the bed’s sun, soil and rotation. Pick any plant below instead.
              </p>
            ) : (
              <ul class="relay-sug-list">
                {suggestions.map((s) => (
                  <li key={s.plant.id} class="relay-sug-item">
                    <PlantIcon plant={s.plant} size={32} />
                    <div class="relay-sug-body">
                      <strong>{s.plant.commonName}</strong>
                      <span class="muted small">{s.reason}</span>
                    </div>
                    <button type="button" class="btn btn-primary relay-add-btn" onClick={() => addRelay(s)}>
                      Add to strip
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <section class="bed-focus-section" aria-label="Plant in a strip or zone">
        <h3>Plant in {lanes[safeLaneIdx]?.label.toLowerCase() ?? 'this bed'}</h3>
        <div class="bed-focus-controls">
          <div class="bed-focus-kinds" role="radiogroup" aria-label="Zone shape">
            {ZONE_CHOICES.map((z) => (
              <button
                key={z.id}
                type="button"
                role="radio"
                class="chip"
                aria-checked={zoneKind === z.id}
                onClick={() => setZoneKind(z.id)}
              >
                {z.label}
              </button>
            ))}
          </div>
          {lanes.length > 1 && (
            <label class="bed-focus-lane-select">
              <span class="visually-hidden">Choose strip</span>
              <select
                value={safeLaneIdx}
                onChange={(e) => {
                  const idx = Number((e.currentTarget as HTMLSelectElement).value);
                  setPaintLane(idx);
                  setActiveStrip(idx);
                }}
              >
                {lanes.map((l) => (
                  <option key={l.index} value={l.index}>
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <label class="bed-focus-search">
          <span class="visually-hidden">Find a plant</span>
          <input
            type="search"
            value={query}
            placeholder="Find a plant to drop in"
            onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
          />
        </label>
        <ul class="bed-focus-plants">
          {pickerPlants.map((p) => (
            <li key={p.id}>
              <button type="button" class="bed-focus-plant-btn" onClick={() => paintPlant(p)}>
                <PlantIcon plant={p} size={26} />
                <span>{p.commonName}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

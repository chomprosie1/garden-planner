// The Potting Shed: seeds sown in trays and pots, on shelves, windowsills, a
// propagator or a cold frame, until they're ready for the garden. Drag a tray
// to move it, or pick it and tap where it should go.

import { useEffect, useMemo, useState } from 'preact/hooks';
import { plannedToSow, sownForPlan, sownInTray } from '../../calendar/jobs';
import { climateOf, climateText, isCover, microclimateOf, placeClimate } from '../../climate/microclimate';
import { canSowIn } from '../../library/library';
import { plantHere } from '../../lifecycle/growth';
import {
  addPlace,
  CONTAINER_COUNT,
  CONTAINER_LABEL,
  daysBetween,
  defaultContainer,
  indoorGroups,
  failTray,
  frostDates,
  inYear,
  lastFrostText,
  makePlace,
  moveTray,
  PLACE_LABEL,
  placePhrase,
  placesOf,
  plantingNext,
  plantingsIndoors,
  readyToPlantOut,
  removePlace,
  removeTray,
  setIndoorStage,
  setTrayStage,
  short,
  sowInTray,
  trayAt,
  trayNext,
  traysOf,
  trayStage,
  updatePlace,
  updateTray,
  type Spot,
} from '../../lifecycle/shed';
import { facesAWay, isSunLover, LEGGY_UNDER_HOURS, placeSun, placeSunText, sunniestPlace } from '../../lifecycle/shedSun';
import { currentStage } from '../../lifecycle/stages';
import { featureLabel } from '../../model/features';
import { todayIso } from '../../model/ids';
import { updateGarden, type Store } from '../../model/store';
import { CONTAINERS, FACINGS, SHED_PLACE_KINDS, type Container, type Facing, type Garden, type Plant, type ShedPlace, type ShedPlaceKind, type Tray, type TrayStage } from '../../model/types';
import { useApp } from '../appContext';
import { HelpButton, HelpLink } from '../HelpLink';
import { SettingsButton } from '../SettingsButton';
import { Icon } from '../icons';
import { SOW_KINDS, sowList, type SowKind } from '../../lifecycle/sowList';
import { MORE_PLANTS } from '../../library/order';
import { CompassFacing } from '../CompassNorth';
import { useIsPhone } from '../hooks';
import { PlantIcon } from '../PlantIcon';
import { TrayArt } from '../TrayArt';
import { FeedShelf } from '../FeedShelf';
import { SeedTin } from '../SeedTin';
import { plantCount } from '../../planting/place';
import { shedName } from '../../planting/pots';
import { GlossText } from '../Glossary';
import { packetsFor, packetText, seedsOf, useSeeds } from '../../planting/seeds';
import { usePlants } from '../usePlants';

const TRAY_DRAG = 'application/x-garden-tray';
const STAGE_NAME: Record<TrayStage, string> = { sown: 'Sown', germinated: 'Up', hardening: 'Hardening off' };
const STAGES: TrayStage[] = ['sown', 'germinated', 'hardening'];

interface Props {
  store: Store;
  garden: Garden;
  userPlants: Plant[];
  /** Open the sowing form with this plant chosen. */
  sowPlantId?: string | null;
  clearSow?: () => void;
}

/** The "Nothing sown yet" message: only when there are no places, trays or plantings growing on under cover. */
export function nothingSown(places: unknown[], trays: unknown[], indoors: unknown[]): boolean {
  return places.length === 0 && trays.length === 0 && indoors.length === 0;
}

type ShedPage = 'trays' | 'seeds' | 'feeds';
const SHED_PAGES: [ShedPage, string][] = [
  ['trays', 'Trays'],
  ['seeds', 'Seed tin'],
  ['feeds', 'Feed shelf'],
];
/** The part of the shed you were last in, while the app's open. */
let lastPage: ShedPage = 'trays';

export function Shed({ store, garden, userPlants, sowPlantId = null, clearSow }: Props) {
  const app = useApp();
  const phone = useIsPhone();
  const { plants, plantOf } = usePlants(userPlants);
  const today = todayIso();
  const commit = (fn: (g: Garden) => Garden) => store.apply(updateGarden(fn));
  const [selected, setSelected] = useState<string | null>(null);
  const [sowing, setSowing] = useState<string | null>(sowPlantId);
  const [tab, setTab] = useState<string | null>(null);
  const [page, setPage] = useState<ShedPage>(lastPage);
  const show = (p: ShedPage) => {
    lastPage = p;
    setPage(p);
  };
  const places = placesOf(garden);
  const trays = traysOf(garden);
  const indoors = plants ? plantingsIndoors(garden, plantOf) : [];
  const ready = plants ? readyToPlantOut(garden, plantOf, today) : [];
  const frost = frostDates(garden);
  const tray = trays.find((t) => t.id === selected) ?? null;
  const shownPlaces = phone && places.length ? places.filter((p) => p.id === (tab ?? places[0]!.id)) : places;

  useEffect(() => {
    if (sowPlantId) {
      show('trays');
      setSowing(sowPlantId);
      clearSow?.();
    }
  }, [sowPlantId]);
  // Forget a tray that's gone (planted out, deleted, or undone).
  useEffect(() => {
    if (selected && !trays.some((t) => t.id === selected)) setSelected(null);
  }, [trays, selected]);

  const move = (id: string, to: Spot) => commit((g) => moveTray(g, id, to));
  const month = Number(today.slice(5, 7));
  const year = Number(today.slice(0, 4));

  return (
    <div class="page shed-page">
      <header class="page-head">
        <h1 class="title">{shedName(garden)}</h1>
        <button type="button" class="btn btn-primary shed-sow-btn" onClick={() => (show('trays'), setSowing(''))}>
          Sow seeds
        </button>
        <button type="button" class="icon-btn" aria-label="Search everything" title="Search everything (Ctrl+K)" onClick={() => app.openSearch()}>
          <Icon name="search" />
        </button>
        <HelpButton topic="sowing" />
        <SettingsButton />
      </header>
      <p class="muted small shed-frost">
        <GlossText text={lastFrostText(frost.lastFrost)} /> First frost about {short(inYear(frost.firstFrost, year))}
        {frost.estimated ? ', estimated from your location' : ''}.{' '}
        <a
          href="#/settings"
          onClick={(e) => {
            e.preventDefault();
            app.go('settings');
          }}
        >
          Change
        </a>
      </p>

      <div class="shed-tabs shed-pages" role="tablist" aria-label="In the shed">
        {SHED_PAGES.map(([id, label], idx) => (
          <button
            key={id}
            id={`shed-tab-${id}`}
            type="button"
            role="tab"
            class="mode-tab"
            aria-selected={page === id}
            aria-controls={`shed-panel-${id}`}
            tabIndex={page === id ? 0 : -1}
            onClick={() => show(id)}
            onKeyDown={(e) => {
              let next = -1;
              if (e.key === 'ArrowRight') next = (idx + 1) % SHED_PAGES.length;
              else if (e.key === 'ArrowLeft') next = (idx + SHED_PAGES.length - 1) % SHED_PAGES.length;
              else if (e.key === 'Home') next = 0;
              else if (e.key === 'End') next = SHED_PAGES.length - 1;
              if (next < 0) return;
              e.preventDefault();
              const nextId = SHED_PAGES[next]![0];
              show(nextId);
              document.getElementById(`shed-tab-${nextId}`)?.focus();
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {page === 'seeds' && plants && (
        <div role="tabpanel" id="shed-panel-seeds" aria-labelledby="shed-tab-seeds">
          <SeedTin store={store} garden={garden} plants={plants} plantOf={plantOf} />
        </div>
      )}
      {page === 'feeds' && plants && (
        <div role="tabpanel" id="shed-panel-feeds" aria-labelledby="shed-tab-feeds">
          <FeedShelf store={store} garden={garden} plantOf={plantOf} />
        </div>
      )}

      {page === 'trays' && (
        <div role="tabpanel" id="shed-panel-trays" aria-labelledby="shed-tab-trays">
          {ready.length > 0 && (
            <section class="card shed-ready" aria-labelledby="ready-head">
              <h2 id="ready-head">Ready for the garden</h2>
              <ul class="plain-list">
                {ready.map((r) => {
                  const p = plantOf(r.plantId);
                  return (
                    <li key={r.id} class="shed-ready-row">
                      <PlantIcon plant={p} size={28} stage="transplanted" />
                      <span>
                        <strong>{p.commonName}</strong>
                        {r.kind === 'tray' ? ` · ${r.count} ${r.count === 1 ? 'plant' : 'plants'}` : ' · already has its place on the plan'}
                      </span>
                      <button
                        type="button"
                        class="btn btn-primary"
                        onClick={() => (r.kind === 'tray' ? app.plantOutTray(r.id) : commit((g) => setIndoorStage(g, r.id, 'transplanted', today)))}
                      >
                        {r.kind === 'tray' ? 'Plant out' : 'Mark as planted out'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {sowing !== null && plants && (
            <SowForm
              plants={plants}
              garden={garden}
              plantOf={plantOf}
              places={places}
              sunOf={(id) => {
                const pl = places.find((x) => x.id === id);
                return pl ? placeSun(garden, pl, month, year) : null;
              }}
              sunniest={sunniestPlace(garden, month, year)}
              month={month}
              initial={sowing || null}
              onCancel={() => setSowing(null)}
              onSow={(plant, o, forPlan) => {
                let made: string | null = null;
                let where = '';
                if (forPlan) {
                  // Sown for the bed's planting: the planting is sown, its job ticked and the seeds spent. No tray.
                  const bed = garden.features.find((f) => f.id === garden.plantings.find((p) => p.id === forPlan[0])?.featureId);
                  commit((g) => {
                    const next = sownInTray(sownForPlan(g, plantOf, forPlan, o.date), plant, o.date);
                    const packet = packetsFor(next, plant, plantOf).find((k) => k.count !== undefined);
                    return packet ? useSeeds(next, packet.id, o.count) : next;
                  });
                  setSowing(null);
                  app.notify(`${plant.commonName} sown for ${bed ? featureLabel(bed) : 'the plan'}. It’s under Sown for the plan.`, { undo: true });
                  return;
                }
                commit((g) => {
                  // A greenhouse or cold frame on the plan, not in the shed yet: it's a place to raise seedlings now.
                  let start = g;
                  let placeId = o.placeId;
                  const glass = placeId?.startsWith('feature:') ? g.features.find((f) => f.id === placeId!.slice(8)) : undefined;
                  if (glass) {
                    const made = { ...makePlace(glass.kind === 'greenhouse' ? 'greenhouse-bench' : 'cold-frame', featureLabel(glass)), featureId: glass.id };
                    start = addPlace(g, made);
                    placeId = made.id;
                  }
                  const [sown, id] = sowInTray(start, plant, { ...o, ...(placeId ? { placeId } : {}) });
                  made = id;
                  const tray = traysOf(sown).find((t) => t.id === id);
                  const place = placesOf(sown).find((p) => p.id === tray?.placeId);
                  where = place ? placePhrase(place) : '';
                  // Its sowing job on the Want to grow list is done, and the seeds come out of the packet in the tin.
                  const next = sownInTray(sown, plant, o.date);
                  const packet = packetsFor(next, plant, plantOf).find((k) => k.count !== undefined);
                  return packet ? useSeeds(next, packet.id, o.count) : next;
                });
                setSowing(null);
                if (made) setSelected(made);
                app.notify(`${plant.commonName} sown${where ? ` ${where}` : ''}.`, { undo: true });
              }}
            />
          )}

          {tray && plants && <TrayPanel tray={tray} plant={plantOf(tray.plantId)} garden={garden} commit={commit} close={() => setSelected(null)} today={today} />}

          {nothingSown(places, trays, indoors) ? (
            <section class="card shed-empty">
              <div class="shed-empty-art" aria-hidden="true" />
              <h2>Nothing sown yet</h2>
              <p class="muted">
                Sow seeds in trays and pots here, on a windowsill, in a propagator or on shelves. Each tray shows when its seedlings are due, when to harden them off, and when they’re ready for the garden.
              </p>
              <div class="button-row">
                <button type="button" class="btn btn-primary" onClick={() => setSowing('')}>
                  Sow seeds
                </button>
                <HelpLink topic="sowing">How sowing here works</HelpLink>
              </div>
            </section>
          ) : (
            <>
              {phone && places.length > 1 && (
                <div class="shed-tabs" role="tablist" aria-label="Places">
                  {places.map((p) => {
                    const n = trays.filter((t) => t.placeId === p.id).length;
                    return (
                      <button key={p.id} type="button" role="tab" class="mode-tab" aria-selected={(tab ?? places[0]!.id) === p.id} onClick={() => setTab(p.id)}>
                        {p.name}
                        {n > 0 && <span class="mode-badge">{n}</span>}
                      </button>
                    );
                  })}
                </div>
              )}
              {tray && <p class="shed-move-hint small">Tap an empty space to move {plantOf(tray.plantId).commonName.toLowerCase()} there, or drag it.</p>}
              <div class="shed-places">
                {shownPlaces.map((place) => (
                  <PlaceScene
                    key={place.id}
                    place={place}
                    garden={garden}
                    plantOf={plantOf}
                    selected={selected}
                    select={(id) => setSelected(id === selected ? null : id)}
                    move={move}
                    commit={commit}
                    today={today}
                  />
                ))}
              </div>
            </>
          )}

          {indoors.length > 0 && (
            <section class="card" aria-labelledby="indoors-head">
              <h2 id="indoors-head">Sown for the plan</h2>
              <p class="muted small">These already have a place in a bed. They’re here while they grow on under cover.</p>
              <ul class="plain-list shed-indoors">
                {indoorGroups(indoors).map((rows) => {
                  const pl = rows[0]!;
                  const p = plantOf(pl.plantId);
                  const stage = currentStage(pl) as TrayStage;
                  const next = plantingNext(pl, p, garden, today);
                  const bed = garden.features.find((f) => f.id === pl.featureId);
                  // Going into a greenhouse or cold frame: straight in, with no hardening off.
                  const covered = !!microclimateOf(garden, pl);
                  const forward = stage === 'sown' ? 'germinated' : stage === 'germinated' && !covered ? 'hardening' : 'transplanted';
                  return (
                    <li key={pl.id} class="shed-indoor-row">
                      <PlantIcon plant={p} size={30} stage={stage} />
                      <span class="shed-indoor-text">
                        <strong>{p.commonName}</strong> for {bed ? featureLabel(bed) : 'a bed'}
                        {rows.length > 1 ? ` (${rows.every((r) => r.layout === 'row') ? `${rows.length} rows` : `${rows.reduce((t, r) => t + plantCount(r, p), 0)} plants`})` : ''} · {STAGE_NAME[stage]}
                        <span class="small muted">{next.text}</span>
                      </span>
                      <button type="button" class={`btn ${next.ready ? 'btn-primary' : ''}`} onClick={() => commit((g) => setIndoorStage(g, rows.map((r) => r.id), forward, today))}>
                        {forward === 'germinated' ? 'Mark as up' : forward === 'hardening' ? 'Start hardening off' : 'Mark as planted out'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <AddPlace onAdd={(kind) => commit((g) => addPlace(g, makePlace(kind)))} />
          <p class="assumption">Germination times and frost dates are averages. Seeds come up faster somewhere warm, and a late frost can catch anyone out.</p>
        </div>
      )}
    </div>
  );
}

// ---------- A place, drawn ----------

interface PlaceProps {
  place: ShedPlace;
  garden: Garden;
  plantOf: (id: string) => Plant;
  selected: string | null;
  select: (id: string) => void;
  move: (id: string, to: Spot) => void;
  commit: (fn: (g: Garden) => Garden) => void;
  today: string;
}

function PlaceScene({ place, garden, plantOf, selected, select, move, commit, today }: PlaceProps) {
  const [over, setOver] = useState<string | null>(null);
  const count = traysOf(garden).filter((t) => t.placeId === place.id).length;
  const climate = placeClimate(garden, place);
  const month = Number(today.slice(5, 7));
  const sun = placeSun(garden, place, month, Number(today.slice(0, 4)));
  const linked = place.featureId ? garden.features.find((f) => f.id === place.featureId && climateOf(f)) : undefined;
  return (
    <section class={`shed-place shed-${place.kind}`} aria-label={place.name}>
      <header class="shed-place-head">
        <h2>{place.name}</h2>
        <span class="muted small">
          {count} of {place.shelves * place.slots}
        </span>
        <PlaceMenu place={place} empty={count === 0} commit={commit} garden={garden} />
      </header>
      {sun !== null && (
        <p class={`small shed-sun ${sun < LEGGY_UNDER_HOURS ? 'shed-sun-low' : 'muted'}`}>
          Faces {place.facing}. {placeSunText(sun, month)}
          {sun < LEGGY_UNDER_HOURS ? ': seedlings here may grow leggy, reaching for the light. Turn them each day, or move them somewhere sunnier once they’re up.' : '.'}
        </p>
      )}
      {facesAWay(place) && !place.facing && <p class="muted small shed-sun">Say which way it faces (Change), to see its sun.</p>}
      {climate && (
        <p class="muted small shed-climate">
          {linked ? `In ${featureLabel(linked)} on the plan: ` : 'Warmer than outside: '}
          {climateText(climate)}.
        </p>
      )}
      <div class="shed-scene">
        {Array.from({ length: place.shelves }, (_, shelf) => (
          <div key={shelf} class="shed-shelf" style={{ '--slots': place.slots } as Record<string, number>}>
            {Array.from({ length: place.slots }, (_, slot) => {
              const spot: Spot = { placeId: place.id, shelf, slot };
              const key = `${shelf}-${slot}`;
              const t = trayAt(garden, spot);
              const dropProps = {
                onDragOver: (e: DragEvent) => {
                  if (e.dataTransfer?.types.includes(TRAY_DRAG)) {
                    e.preventDefault();
                    setOver(key);
                  }
                },
                onDragLeave: () => setOver(null),
                onDrop: (e: DragEvent) => {
                  const id = e.dataTransfer?.getData(TRAY_DRAG);
                  setOver(null);
                  if (id) {
                    e.preventDefault();
                    move(id, spot);
                  }
                },
              };
              if (!t)
                return (
                  <button
                    key={key}
                    type="button"
                    class={`shed-slot ${over === key ? 'shed-over' : ''}`}
                    aria-label={selected ? `Move here: shelf ${shelf + 1}, space ${slot + 1}` : `Empty space, shelf ${shelf + 1}`}
                    disabled={!selected}
                    onClick={() => selected && move(selected, spot)}
                    {...dropProps}
                  />
                );
              const p = plantOf(t.plantId);
              const stage = trayStage(t);
              const next = trayNext(t, p, garden, today);
              return (
                <button
                  key={key}
                  type="button"
                  class={`shed-tray ${selected === t.id ? 'is-selected' : ''} ${next.ready ? 'is-ready' : next.due ? 'is-due' : ''} ${over === key ? 'shed-over' : ''}`}
                  aria-pressed={selected === t.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer?.setData(TRAY_DRAG, t.id);
                    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
                  }}
                  onClick={() => select(t.id)}
                  {...dropProps}
                >
                  <TrayArt tray={t} plant={p} stage={stage} width={112} />
                  <span class="shed-tray-name">{p.commonName}</span>
                  <span class="shed-tray-meta">
                    {STAGE_NAME[stage]} · {daysBetween(t.sownOn, today)} d{next.ready ? ' · ready' : ''}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}

function PlaceMenu({ place, empty, commit, garden }: { place: ShedPlace; empty: boolean; commit: (fn: (g: Garden) => Garden) => void; garden: Garden }) {
  // A greenhouse bench or cold frame can be one on the plan, and share its climate.
  const covers = place.kind === 'greenhouse-bench' || place.kind === 'cold-frame' ? garden.features.filter(isCover) : [];
  return (
    <details class="shed-place-menu">
      <summary aria-label={`Change ${place.name}`}>Change</summary>
      <div class="shed-place-form">
        <label class="field">
          Name
          <input value={place.name} maxLength={30} onChange={(e) => commit((g) => updatePlace(g, place.id, { name: (e.currentTarget as HTMLInputElement).value.trim() || PLACE_LABEL[place.kind] }))} />
        </label>
        <div class="field-row">
          <label class="field">
            Shelves
            <input type="number" min={1} max={8} value={place.shelves} onChange={(e) => commit((g) => updatePlace(g, place.id, { shelves: Number((e.currentTarget as HTMLInputElement).value) || 1 }))} />
          </label>
          <label class="field">
            Trays a shelf
            <input type="number" min={1} max={12} value={place.slots} onChange={(e) => commit((g) => updatePlace(g, place.id, { slots: Number((e.currentTarget as HTMLInputElement).value) || 1 }))} />
          </label>
        </div>
        {facesAWay(place) && (
          <>
            <label class="field">
              Its window faces
              <select value={place.facing ?? ''} onChange={(e) => commit((g) => updatePlace(g, place.id, { facing: ((e.currentTarget as HTMLSelectElement).value || undefined) as Facing | undefined }))}>
                <option value="">Not said</option>
                {FACINGS.map((f) => (
                  <option key={f} value={f}>
                    {f[0]!.toUpperCase() + f.slice(1)}
                  </option>
                ))}
              </select>
            </label>
            <CompassFacing onSet={(facing) => commit((g) => updatePlace(g, place.id, { facing }))} />
          </>
        )}
        {covers.length > 0 && (
          <label class="field">
            On the plan
            <select value={place.featureId ?? ''} onChange={(e) => commit((g) => updatePlace(g, place.id, { featureId: (e.currentTarget as HTMLSelectElement).value || undefined }))}>
              <option value="">Not on the plan</option>
              {covers.map((f) => (
                <option key={f.id} value={f.id}>
                  {featureLabel(f)}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="button" class="btn btn-danger" disabled={!empty} onClick={() => commit((g) => removePlace(g, place.id))}>
          Remove {empty ? '' : '(move its trays first)'}
        </button>
      </div>
    </details>
  );
}

function AddPlace({ onAdd }: { onAdd: (kind: ShedPlaceKind) => void }) {
  const [kind, setKind] = useState<ShedPlaceKind>('shelves');
  return (
    <details class="card form-more shed-add">
      <summary>Add a place</summary>
      <div class="field-row">
        <label class="field">
          Kind
          <select value={kind} onChange={(e) => setKind((e.currentTarget as HTMLSelectElement).value as ShedPlaceKind)}>
            {SHED_PLACE_KINDS.map((k) => (
              <option key={k} value={k}>
                {PLACE_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <button type="button" class="btn" onClick={() => onAdd(kind)}>
          Add
        </button>
      </div>
    </details>
  );
}

// ---------- Sowing ----------

interface SowProps {
  garden: Garden;
  plantOf: (id: string) => Plant;
  plants: Plant[];
  places: ShedPlace[];
  /** A place's hours of sun this month, when it faces a way you've said. */
  sunOf: (placeId: string) => number | null;
  /** The sunniest place with room this month, for sun-lovers. */
  sunniest: { place: ShedPlace; hours: number } | null;
  month: number;
  initial: string | null;
  /** placeId may be "feature:<id>": a greenhouse or cold frame not in the shed yet, made a place on sowing. forPlan: the plantings it's sown for, instead of a tray. */
  onSow: (p: Plant, o: { container: Container; count: number; placeId?: string; date: string }, forPlan: string[] | null) => void;
  onCancel: () => void;
}

/** How many plants a group shows before "Show all". */
const FIRST_TILES = 18;

/** A group of plants to sow, as tiles with pictures; long groups show a few first, and some groups start folded. */
function SowTiles({ title, plants, picked, pick, folded = false, empty }: { title: string; plants: Plant[]; picked: string; pick: (id: string) => void; folded?: boolean; empty?: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? plants : plants.slice(0, FIRST_TILES);
  const tiles =
    plants.length === 0 ? (
      empty ? <p class="muted small">{empty}</p> : null
    ) : (
      <>
        <ul class="sow-tiles">
          {shown.map((p) => (
            <li key={p.id}>
              <button type="button" class="sow-tile" aria-pressed={picked === p.id} onClick={() => pick(p.id)}>
                <PlantIcon plant={p} size={36} view="side" />
                <span>{p.commonName}</span>
              </button>
            </li>
          ))}
        </ul>
        {plants.length > FIRST_TILES && !all && (
          <button type="button" class="link-btn small" onClick={() => setAll(true)}>
            Show all {plants.length}
          </button>
        )}
      </>
    );
  if (folded)
    return (
      <details class="sow-group">
        <summary>
          {title} <span class="muted small">({plants.length})</span>
        </summary>
        {tiles}
      </details>
    );
  return (
    <section class="sow-group" aria-label={title}>
      <h3 class="sow-group-title">{title}</h3>
      {tiles}
    </section>
  );
}

function SowForm({ plants, garden, plantOf, places, sunOf, sunniest, month: sunMonth, initial, onSow, onCancel }: SowProps) {
  const app = useApp();
  const month = new Date().getMonth() + 1;
  const [kind, setKind] = useState<SowKind>('all');
  const [query, setQuery] = useState('');
  const [weeds, setWeeds] = useState(false);
  const tin = useMemo(() => new Set(seedsOf(garden).filter((k) => k.count !== 0).map((k) => k.plantId)), [garden]);
  const here = useMemo(() => plants.map((p) => plantHere(p, garden)), [plants, garden]);
  const list = useMemo(() => sowList(here, { month, kind, query, weeds, tin }), [here, month, kind, query, weeds, tin]);
  // Changing the filter starts each group short again.
  const filterKey = `${kind}|${query}|${weeds}`;
  const [plantId, setPlantId] = useState(initial || list.tin[0]?.id || list.now[0]?.id || plants[0]?.id || '');
  const plant = here.find((p) => p.id === plantId);
  const [container, setContainer] = useState<Container>(plant ? defaultContainer(plant) : 'module-tray');
  const [count, setCount] = useState(String(CONTAINER_COUNT[container]));
  const [placeId, setPlaceId] = useState('');
  // Planned in a bed and not sown yet: sow for that planting, rather than a tray of its own.
  const planned = plant ? plannedToSow(garden, plant, plantOf) : [];
  const [forBed, setForBed] = useState('');
  // Greenhouses and cold frames on the plan that aren't in the shed yet: they can be chosen, and become places.
  const glass = garden.features.filter((f) => (f.kind === 'greenhouse' || f.kind === 'cold-frame') && !places.some((p) => p.featureId === f.id));
  // Sun-lovers (tomatoes, peppers, basil) go in the sunniest place with room, unless you choose otherwise.
  const lover = !!plant && isSunLover(plant) && !!sunniest;
  useEffect(() => {
    // A new plant: its own container, the bed it's planned for, and for a cold-frame sowing, the cold frame.
    if (!plant) return;
    const c = defaultContainer(plant);
    setContainer(c);
    setCount(String(CONTAINER_COUNT[c]));
    setForBed(planned[0]?.featureId ?? '');
    const frameSowing = plant.sowing?.some((x) => x.method === 'cold-frame' && x.months.includes(month));
    const frame = frameSowing ? (places.find((p) => p.kind === 'cold-frame')?.id ?? (glass.find((f) => f.kind === 'cold-frame') ? `feature:${glass.find((f) => f.kind === 'cold-frame')!.id}` : '')) : '';
    setPlaceId(frame || (lover && sunniest ? sunniest.place.id : ''));
  }, [plantId]);
  const plan = forBed ? planned.find((b) => b.featureId === forBed) : undefined;
  const placeHours = placeId ? sunOf(placeId) : null;
  const leggy = placeHours !== null && placeHours < LEGGY_UNDER_HOURS;
  const [date, setDate] = useState(todayIso());
  const note = plant?.sowing?.find((s) => s.method !== 'direct');
  return (
    <form
      class="card shed-sow"
      onSubmit={(e) => {
        e.preventDefault();
        if (plant) onSow(plant, { container, count: Math.max(1, Number(count) || 1), ...(placeId ? { placeId } : {}), date }, plan ? plan.ids : null);
      }}
    >
      <h2>Sow seeds</h2>
      <div class="sow-pick">
        <label class="dock-search sow-search">
          <Icon name="search" size={16} />
          <span class="visually-hidden">Find a plant</span>
          <input value={query} placeholder="Find a plant" onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <div class="choice-row" role="radiogroup" aria-label="Kind of plant">
          {SOW_KINDS.map((k) => (
            <button key={k.id} type="button" role="radio" class="chip" aria-checked={kind === k.id} onClick={() => setKind(k.id)}>
              {k.label}
            </button>
          ))}
        </div>
        <label class="check small">
          <input type="checkbox" checked={weeds} onChange={(e) => setWeeds((e.currentTarget as HTMLInputElement).checked)} />
          Show weeds
        </label>
        {list.tin.length > 0 && <SowTiles key={`tin|${filterKey}`} title="From your seed tin" plants={list.tin} picked={plantId} pick={setPlantId} />}
        <SowTiles key={`now|${filterKey}`} title={`Sow under cover now, in ${MONTH_NAMES[month - 1]}`} plants={list.now} picked={plantId} pick={setPlantId} empty={list.tin.length ? 'Nothing more of this kind to sow under cover this month, besides what’s in your tin above.' : 'Nothing of this kind to sow under cover this month. Try Later, or another kind.'} />
        <SowTiles key={`later|${filterKey}`} title="Later in the year" plants={list.later} picked={plantId} pick={setPlantId} folded />
        <SowTiles key={`other|${filterKey}`} title="Everything else: usually sown outside or bought as plants" plants={list.other} picked={plantId} pick={setPlantId} folded />
        {list.more.length > 0 && app.draftPlants && <SowTiles key={`more|${filterKey}`} title={MORE_PLANTS} plants={list.more} picked={plantId} pick={setPlantId} folded />}
      </div>
      {plant && (
        <div class="shed-sow-plant">
          <PlantIcon plant={plant} size={44} />
          <strong>{plant.commonName}</strong>
        </div>
      )}
      {plant && packetsFor(garden, plant, plantOf).length > 0 && (
        <p class="small seed-have">In your seed tin: {packetsFor(garden, plant, plantOf).map((k) => packetText(k, plantOf(k.plantId))).join('; ')}.</p>
      )}
      {plant && (
        <p class="muted small">
          {note ? `Sow under cover ${note.months.length ? `in ${monthNames(note.months)}` : ''}${note.depthMm ? `, about ${note.depthMm >= 10 ? `${note.depthMm / 10} cm` : `${note.depthMm} mm`} deep` : ''}. ${note.notes ?? ''}` : 'Usually sown outside or bought as plants, but you can start it in the shed.'}
          {plant && !canSowIn(plant, month) && ' Not the usual time to sow it.'}
        </p>
      )}
      {planned.length > 0 && (
        <label class="field">
          For
          <select value={forBed} onChange={(e) => setForBed((e.currentTarget as HTMLSelectElement).value)}>
            {planned.map((b) => {
              const bed = garden.features.find((f) => f.id === b.featureId);
              return (
                <option key={b.featureId} value={b.featureId}>
                  {bed ? featureLabel(bed) : 'A bed'}, where it’s planned
                </option>
              );
            })}
            <option value="">Just a tray, for later</option>
          </select>
        </label>
      )}
      <div class="field-row">
        <label class="field">
          In
          <select
            value={container}
            onChange={(e) => {
              const c = (e.currentTarget as HTMLSelectElement).value as Container;
              setContainer(c);
              setCount(String(CONTAINER_COUNT[c]));
            }}
          >
            {CONTAINERS.map((c) => (
              <option key={c} value={c}>
                {CONTAINER_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          How many
          <input type="number" min={1} max={200} inputMode="numeric" value={count} onInput={(e) => setCount((e.currentTarget as HTMLInputElement).value)} />
        </label>
      </div>
      <div class="field-row">
        {!plan && (
          <label class="field">
            Where
            <select value={placeId} onChange={(e) => setPlaceId((e.currentTarget as HTMLSelectElement).value)}>
              <option value="">{places.length ? 'First free space' : 'Windowsill (set up for you)'}</option>
              {places.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              {glass.map((f) => (
                <option key={f.id} value={`feature:${f.id}`}>
                  {featureLabel(f)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label class="field">
          Sown on
          <input type="date" value={date} onChange={(e) => setDate((e.currentTarget as HTMLInputElement).value || todayIso())} />
        </label>
      </div>
      {leggy ? (
        <p class="muted small shed-sow-sun">
          {placeSunText(placeHours!, sunMonth)} there: seedlings may grow leggy.
          {sunniest && sunniest.place.id !== placeId ? ` ${sunniest.place.name} gets more (about ${Math.round(sunniest.hours)} h).` : ''}
        </p>
      ) : (
        lover &&
        placeId === sunniest!.place.id && (
          <p class="muted small shed-sow-sun">
            {sunniest!.place.name} is your sunniest place, with {placeSunText(sunniest!.hours, sunMonth, true)}. {plant!.commonName} likes all the sun it can get.
          </p>
        )
      )}
      <div class="button-row">
        <button type="submit" class="btn btn-primary" disabled={!plant}>
          Sow
        </button>
        <button type="button" class="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthNames = (months: number[]) => (months.length > 2 ? `${MONTH_NAMES[months[0]! - 1]} to ${MONTH_NAMES[months[months.length - 1]! - 1]}` : months.map((m) => MONTH_NAMES[m - 1]).join(' or '));

// ---------- A tray, picked ----------

function TrayPanel({ tray, plant, garden, commit, close, today }: { tray: Tray; plant: Plant; garden: Garden; commit: (fn: (g: Garden) => Garden) => void; close: () => void; today: string }) {
  const app = useApp();
  const stage = trayStage(tray);
  const next = trayNext(tray, plant, garden, today);
  const places = placesOf(garden);
  const days = daysBetween(tray.sownOn, today);
  const forward: TrayStage | null = stage === 'sown' ? 'germinated' : stage === 'germinated' ? 'hardening' : null;
  return (
    <section class="card shed-panel" aria-label={`${plant.commonName} tray`}>
      <header class="shed-panel-head">
        <TrayArt tray={tray} plant={plant} stage={stage} width={150} />
        <div>
          <p class="eyebrow muted">{CONTAINER_LABEL[tray.container]}</p>
          <h2 class="panel-title">{plant.commonName}</h2>
          <p class="muted small">
            {stage === 'sown' ? `${tray.count} ${tray.count === 1 ? 'seed' : 'seeds'} sown` : `${tray.count} ${tray.count === 1 ? 'seedling' : 'seedlings'} · sown`} {short(tray.sownOn)}, {days === 0 ? 'today' : `${days} ${days === 1 ? 'day' : 'days'} ago`}
          </p>
        </div>
        <button type="button" class="icon-btn" aria-label="Close" onClick={close}>
          ✕
        </button>
      </header>
      <ol class="stage-strip" aria-label="Stages">
        {STAGES.map((s) => {
          const state = STAGES.indexOf(s) < STAGES.indexOf(stage) ? 'done' : s === stage ? 'now' : 'todo';
          const date = s === 'sown' ? tray.sownOn : tray.stageDates?.[s];
          return (
            <li key={s} class={`stage stage-${state}`} aria-current={state === 'now' ? 'step' : undefined}>
              <span class="stage-dot" aria-hidden="true" />
              <span class="stage-name">
                {STAGE_NAME[s]}
                {date && state !== 'todo' && <span class="stage-date"> {short(date)}</span>}
              </span>
            </li>
          );
        })}
        <li class="stage stage-todo">
          <span class="stage-dot" aria-hidden="true" />
          <span class="stage-name">Planted out</span>
        </li>
        <li class="stage-names-break" aria-hidden="true" />
      </ol>
      <p class={`shed-next ${next.ready ? 'is-ready' : next.due ? 'is-due' : ''}`}>{next.text}</p>
      <div class="button-row">
        {forward && (
          <button type="button" class={`btn ${next.due ? 'btn-primary' : ''}`} onClick={() => commit((g) => setTrayStage(g, tray.id, forward, today))}>
            {forward === 'germinated' ? 'Mark as up' : 'Start hardening off'}
          </button>
        )}
        {stage !== 'sown' && (
          <button type="button" class={`btn ${next.ready ? 'btn-primary' : ''}`} onClick={() => app.plantOutTray(tray.id)}>
            Plant out
          </button>
        )}
        <label class="stage-correct">
          <span class="visually-hidden">Change the stage</span>
          <select
            value=""
            onChange={(e) => {
              const v = (e.currentTarget as HTMLSelectElement).value as TrayStage | '';
              if (v) commit((g) => setTrayStage(g, tray.id, v, today));
            }}
          >
            <option value="">Change stage…</option>
            {STAGES.map((s) => (
              <option key={s} value={s} disabled={s === stage}>
                {STAGE_NAME[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <details class="form-more">
        <summary>Tray details</summary>
        <div class="field-row">
          <label class="field">
            Seedlings
            <input type="number" min={1} max={500} value={tray.count} onChange={(e) => commit((g) => updateTray(g, tray.id, { count: Number((e.currentTarget as HTMLInputElement).value) || 1 }))} />
          </label>
          <label class="field">
            In
            <select value={tray.container} onChange={(e) => commit((g) => updateTray(g, tray.id, { container: (e.currentTarget as HTMLSelectElement).value as Container }))}>
              {CONTAINERS.map((c) => (
                <option key={c} value={c}>
                  {CONTAINER_LABEL[c]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label class="field">
          Move to
          <select
            value={`${tray.placeId}|${tray.shelf}|${tray.slot}`}
            onChange={(e) => {
              const [placeId, shelf, slot] = (e.currentTarget as HTMLSelectElement).value.split('|');
              commit((g) => moveTray(g, tray.id, { placeId: placeId!, shelf: Number(shelf), slot: Number(slot) }));
            }}
          >
            {places.map((p) => (
              <optgroup key={p.id} label={p.name}>
                {Array.from({ length: p.shelves * p.slots }, (_, i) => {
                  const shelf = Math.floor(i / p.slots);
                  const slot = i % p.slots;
                  const there = trayAt(garden, { placeId: p.id, shelf, slot });
                  return (
                    <option key={i} value={`${p.id}|${shelf}|${slot}`}>
                      {p.shelves > 1 ? `Shelf ${shelf + 1}, ` : ''}space {slot + 1}
                      {there && there.id !== tray.id ? ' (swap)' : ''}
                    </option>
                  );
                })}
              </optgroup>
            ))}
          </select>
        </label>
        <label class="field">
          Sown on
          <input type="date" value={tray.sownOn} onChange={(e) => {
            const v = (e.currentTarget as HTMLInputElement).value;
            if (v) commit((g) => updateTray(g, tray.id, { sownOn: v }));
          }} />
        </label>
      </details>
      <div class="button-row">
        {stage !== 'hardening' && (
          <button
            type="button"
            class="btn"
            onClick={() => {
              commit((g) => failTray(g, tray.id, plant.commonName, today));
              app.notify(`${plant.commonName} tray removed, with a note in the journal.`, { undo: true });
            }}
          >
            Sowing failed
          </button>
        )}
        <button
          type="button"
          class="btn btn-danger"
          onClick={() => {
            commit((g) => removeTray(g, tray.id));
            app.notify(`${plant.commonName} tray deleted.`, { undo: true });
          }}
        >
          Delete
        </button>
      </div>
    </section>
  );
}

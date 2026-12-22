import { useEffect, useMemo, useState } from 'preact/hooks';
import { Heart } from '../Heart';
import { blankPlant, canSowIn, copyAsUserPlant, deleteUserPlant, emptyFilter, restoreUserPlant, retireUserPlant, saveUserPlant, usesOf, type PlantFilter } from '../../library/library';
import { beginnerOrder, isEasy, splitCore } from '../../library/order';
import { plantHere } from '../../lifecycle/growth';
import { plantCount, searchPlants } from '../search';
import { MorePlants } from '../MorePlants';
import { featureLabel } from '../../model/features';
import { currentStage, stageLabel } from '../../lifecycle/stages';
import { useApp } from '../appContext';
import { usePlants } from '../usePlants';
import type { Store } from '../../model/store';
import { LIGHT_LEVELS, PLANT_CATEGORIES, type Garden, type Plant } from '../../model/types';
import { onWishlist, toggleWishlist } from '../../calendar/jobs';
import { updateGarden } from '../../model/store';
import type { View } from '../../theme/prefs';
import { useIsPhone } from '../hooks';
import { Icon } from '../icons';
import { SettingsButton } from '../SettingsButton';
import { HelpButton } from '../HelpLink';
import { CATEGORY_LABEL, LIGHT_LABEL, PlantCard } from '../PlantCard';
import { PlantForm } from '../PlantForm';
import { PlantIcon } from '../PlantIcon';
import { packetsFor, packetText } from '../../planting/seeds';
import { formatSpacing } from '../../canvas/viewport';
import { asGrown, spacingStyle, stillWanted, unknownPlant } from '../../planting/place';

interface Props {
  store: Store;
  garden: Garden;
  userPlants: Plant[];
  go: (v: View) => void;
  /** A card to open, e.g. from a planting's "About this plant". */
  openId?: string | null;
  clearOpen?: () => void;
  /** The screen the card was opened from (a job's About on Today): Back goes there, not to all plants. */
  backTo?: View | null;
  /** Open on what can be sown or planted this month ("what can I grow now?"). */
  sowNow?: boolean;
  clearSowNow?: () => void;
  /** Opens the plant check at this plant. */
  checkPlant?: (id: string) => void;
  /** Show the tools for checking plant notes: whether each is checked, and a filter for checked ones. */
  editor?: boolean;
  now?: Date;
}

type Panel = { kind: 'card'; id: string } | { kind: 'form'; plant: Plant } | null;

/** Where Back goes, in words. */
const BACK_NAME: Partial<Record<View, string>> = { home: 'Today', plan: 'your garden', month: 'the month’s jobs', shed: 'the Shed' };

export function Plants({ store, garden, userPlants, go, openId = null, clearOpen, backTo = null, sowNow = false, clearSowNow, checkPlant, editor = false, now = new Date() }: Props) {
  const app = useApp();
  const phone = useIsPhone();
  const month = now.getMonth() + 1;
  // Opens on the easy ones: a first gardener's best start. One tap shows them all.
  const [filter, setFilter] = useState<PlantFilter>({ ...emptyFilter, easyOnly: true });
  const [panel, setPanel] = useState<Panel>(null);

  const { plants: loaded, library } = usePlants(userPlants);
  const failed = library !== null && library.length === 0;
  const plants = loaded ?? [];

  // Search asked what can be grown now: this month's, the easy ones first if there are any.
  useEffect(() => {
    if (!sowNow || !loaded) return;
    const easy = loaded.some((p) => isEasy(p) && canSowIn(p, month));
    setFilter({ ...emptyFilter, sowMonth: month, easyOnly: easy });
    setPanel(null);
    clearSowNow?.();
  }, [sowNow, loaded]);

  // Another screen asked for a plant's card.
  useEffect(() => {
    if (!openId) return;
    setPanel({ kind: 'card', id: openId });
    clearOpen?.();
  }, [openId]);
  const byId = useMemo(() => new Map(plants.map((p) => [p.id, p])), [plants]);
  const plantOf = (id: string) => byId.get(id) ?? unknownPlant(id);
  const hasSeed = (p: Plant) => !!garden.seeds?.length && packetsFor(garden, p, plantOf).length > 0;
  const [wantOnly, setWantOnly] = useState(false);
  const wanted = useMemo(() => stillWanted(garden, plantOf), [garden.wishlist, garden.plantings, byId]);
  const results = useMemo(() => {
    // With nothing typed, the plants most beginners grow come first; a search keeps its own order.
    // Your list is your list: all of it, easy or not.
    // Sow or plant this month goes by the months here, moved for your season.
    const matched = searchPlants(plants.map((p) => plantHere(p, garden)), wantOnly ? { ...filter, easyOnly: false } : filter);
    const found = filter.query.trim() ? matched : beginnerOrder(matched);
    return wantOnly ? found.filter((p) => wanted.includes(p.id)) : found;
  }, [plants, filter, wantOnly, wanted, garden.latitude, garden.longitude, garden.heightM, garden.frostHollow, garden.lastFrost]);

  // Beyond the core 150, plants wait under More plants until they're checked; a search or your list shows everything.
  const { core, more } = filter.query.trim() || wantOnly ? { core: results, more: [] } : splitCore(results);
  // The count is of what's shown: plants waiting to be checked only count once they're on.
  const { shown: shownCount, of: allCount } = plantCount(plants, results, filter.query, { draft: !!app.draftPlants, wantOnly });

  // On a wide screen, show the first result in view rather than an empty pane.
  const firstShown = core[0] ?? results[0];
  const shown = panel ?? (!phone && firstShown ? { kind: 'card' as const, id: firstShown.id } : null);
  const current = shown?.kind === 'card' ? byId.get(shown.id) : undefined;

  const save = (p: Plant) => {
    store.apply(saveUserPlant(p));
    setPanel({ kind: 'card', id: p.id });
  };
  /** "planting" for one, "3 plantings" for more: after "with its". */
  const its = (n: number, one: string) => (n === 1 ? one : `${n} ${one}s`);
  const hasHistory = (id: string) => {
    const uses = usesOf(store.get(), id);
    return uses.past > 0 || garden.plantings.some((pl) => pl.plantId === id && (pl.picks?.length ?? 0) > 0);
  };
  const retired = useMemo(() => userPlants.filter((p) => p.retired), [userPlants]);
  const remove = (p: Plant) => {
    if (!p.retired && hasHistory(p.id)) {
      store.apply(retireUserPlant(p.id));
      setPanel(null);
      return app.notify(`“${p.commonName}” retired: hidden from your lists, with its history kept.`, { undo: true });
    }
    const uses = usesOf(store.get(), p.id);
    const went = [uses.plantings && its(uses.plantings, 'planting'), uses.past && its(uses.past, 'past planting'), uses.trays && its(uses.trays, 'tray')].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1');
    if (went && !window.confirm(`Delete “${p.commonName}” and its ${went} in this garden? You can still undo straight after.`)) return;
    store.apply(deleteUserPlant(p.id));
    setPanel(null);
    app.notify(`"${p.commonName}" deleted${went ? `, with its ${went} in this garden` : ''}.`, { undo: true });
  };
  const restore = (p: Plant) => {
    store.apply(restoreUserPlant(p.id));
    app.notify(`“${p.commonName}” is back in your lists.`, { undo: true });
  };
  /** Where a plant is growing on the plan: "Veg bed", "Bed two". */
  const whereGrowing = (id: string) => {
    // Rows of it in the same bed at the same stage are said once: "Bed 4 (planned)", not twice.
    const seen = new Map<string, { id: string; label: string }>();
    for (const pl of garden.plantings.filter((p) => p.plantId === id && !p.removedOn)) {
      const bed = garden.features.find((f) => f.id === pl.featureId);
      const label = `${bed ? featureLabel(bed) : 'a bed'} (${stageLabel(plantOf(pl.plantId), currentStage(pl), pl).toLowerCase()})`;
      if (!seen.has(label)) seen.set(label, { id: pl.id, label });
    }
    return [...seen.values()];
  };

  const row = (p: Plant) => (
    <li key={p.id}>
      <button type="button" class="plant-row" aria-current={current?.id === p.id ? 'true' : undefined} onClick={() => setPanel({ kind: 'card', id: p.id })}>
        <PlantIcon plant={p} size={34} view="side" />
        <span class="plant-row-main">
          <span class="plant-row-name">{p.commonName}</span>
        </span>
        <span class="plant-row-meta small muted">
          {LIGHT_LABEL[p.conditions.light]} · {formatSpacing(asGrown(p, spacingStyle(garden)).size.spacingMm)} apart
        </span>
        {hasSeed(p) && <span class="badge badge-seed">Seed</span>}
        {p.userAdded ? <span class="badge badge-own">Yours</span> : editor && !p.verified && <span class="dot-warn" title="Not yet checked" aria-label="Not yet checked" />}
      </button>
      <Heart store={store} garden={garden} plant={p} />
    </li>
  );

  const list = (
    <div class="plants-list-pane">
      <header class="page-head">
        <h1 class="title">Plants</h1>
        <button type="button" class="icon-btn" aria-label="Search everything" title="Search everything (Ctrl+K)" onClick={() => app.openSearch()}>
          <Icon name="search" />
        </button>
        <HelpButton topic="adding-plants" />
        <SettingsButton />
      </header>
      <label class="field search">
        <span class="visually-hidden">Search plants</span>
        {/* Searching looks through every plant, not just the easy ones it opens on. */}
        <input type="search" placeholder="Search by name, e.g. bean or Allium" value={filter.query} onInput={(e) => setFilter({ ...filter, query: (e.currentTarget as HTMLInputElement).value, ...(filter.query.trim() ? {} : { easyOnly: false }) })} />
      </label>
      <div class="filters">
        <select aria-label="Kind of plant" value={filter.category} onChange={(e) => setFilter({ ...filter, category: (e.currentTarget as HTMLSelectElement).value as PlantFilter['category'], easyOnly: false })}>
          <option value="all">All kinds</option>
          {PLANT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABEL[c]}
            </option>
          ))}
        </select>
        <select aria-label="Light" value={filter.light} onChange={(e) => setFilter({ ...filter, light: (e.currentTarget as HTMLSelectElement).value as PlantFilter['light'], easyOnly: false })}>
          <option value="all">Any light</option>
          {LIGHT_LEVELS.map((l) => (
            <option key={l} value={l}>
              {LIGHT_LABEL[l]}
            </option>
          ))}
        </select>
        <button type="button" class="chip want-chip" aria-pressed={wantOnly} onClick={() => setWantOnly(!wantOnly)}>
          <Icon name="heart" size={15} filled={wantOnly} />
          Want to grow ({wanted.length})
        </button>
        <button type="button" class="chip" aria-pressed={!!filter.easyOnly} title="Crops and herbs the RHS calls easy to grow" onClick={() => setFilter({ ...filter, easyOnly: !filter.easyOnly })}>
          Easy to start
        </button>
        <label class="check">
          <input type="checkbox" checked={filter.sowMonth !== null} onChange={(e) => setFilter({ ...filter, sowMonth: (e.currentTarget as HTMLInputElement).checked ? month : null })} />
          Sow or plant this month
        </label>
        {editor && (
          <label class="check">
            <input type="checkbox" checked={filter.checkedOnly} onChange={(e) => setFilter({ ...filter, checkedOnly: (e.currentTarget as HTMLInputElement).checked })} />
            Checked plants only
          </label>
        )}
      </div>
      <button type="button" class="link-btn small add-own-plant" onClick={() => setPanel({ kind: 'form', plant: blankPlant() })}>
        Add your own plant
      </button>

      {failed && <p class="message">The plant library could not be loaded. Check your connection and reload.</p>}
      {!library && !failed && <p class="muted">Loading plants…</p>}
      {library && (
        <p class="muted small" aria-live="polite">
          {shownCount} of {allCount} plants
        </p>
      )}
      <ul class="plant-list">{core.map((p) => row(p))}</ul>
      {more.length > 0 && app.draftPlants && (
        <MorePlants count={more.length}>
          <ul class="plant-list">{more.map((p) => row(p))}</ul>
        </MorePlants>
      )}
      {retired.length > 0 && (
        <details class="more-plants">
          <summary>Retired plants ({retired.length})</summary>
          <ul class="plant-list">{retired.map((p) => row(p))}</ul>
        </details>
      )}
      {library && results.length === 0 && (
        <p class="muted">{wantOnly && !wanted.length ? (garden.wishlist.length ? 'Everything on your list is in the garden.' : 'Nothing on your list yet. Tap the heart on a plant you’d like to grow.') : 'No plants match. Try fewer words or clear a filter.'}</p>
      )}
    </div>
  );

  const detail =
    shown?.kind === 'form' ? (
      <PlantForm key={shown.plant.id} initial={shown.plant} others={plants} onSave={save} onCancel={() => setPanel(null)} />
    ) : current ? (
      <PlantCard
        key={current.id}
        plant={plantHere(current, garden)}
        byId={byId}
        month={month}
        open={(id) => setPanel({ kind: 'card', id })}
        onPlant={() => app.plantIt(current.id)}
        where={whereGrowing(current.id)}
        seeds={packetsFor(garden, current, plantOf).map((k) => packetText(k, plantOf(k.plantId)))}
        onShow={(plantingId) => app.showOnPlan({ type: 'planting', id: plantingId })}
        editor={editor}
        {...(editor && checkPlant && !current.userAdded && !current.verified ? { onCheck: () => checkPlant(current.id) } : {})}
        sowing={{ listed: onWishlist(garden, current.id), toggle: () => store.apply(updateGarden((g) => toggleWishlist(g, current.id))) }}
        {...(current.userAdded
          ? {
              onEdit: () => setPanel({ kind: 'form', plant: current }),
              onDelete: () => remove(current),
              ...(current.retired
                ? { onRestore: () => restore(current), deleteLabel: 'Delete forever' }
                : hasHistory(current.id)
                  ? { deleteLabel: 'Retire' }
                  : {}),
            }
          : { onCopy: () => setPanel({ kind: 'form', plant: copyAsUserPlant(current) }) })}
      />
    ) : null;

  if (phone)
    return (
      <div class="page plants-page">
        {panel && detail ? (
          <>
            <button type="button" class="btn btn-quiet back-link" onClick={() => (setPanel(null), backTo && go(backTo))}>
              <Icon name="back" size={18} /> {backTo ? `Back to ${BACK_NAME[backTo] ?? 'where you were'}` : 'All plants'}
            </button>
            {detail}
          </>
        ) : (
          list
        )}
      </div>
    );

  return (
    <div class="plants-split">
      {list}
      <div class="plants-detail-pane">
        {backTo && detail && (
          <button type="button" class="btn btn-quiet back-link" onClick={() => (setPanel(null), go(backTo))}>
            <Icon name="back" size={18} /> Back to {BACK_NAME[backTo] ?? 'where you were'}
          </button>
        )}
        {detail}
      </div>
    </div>
  );
}

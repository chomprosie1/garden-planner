import { latestNews, unseenNews } from '../content/whatsNew';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { seasonFor } from '../content/seasons';
import type { Target } from '../model/features';
import type { Store } from '../model/store';
import type { AppState } from '../model/types';
import type { PrefsStore, View } from '../theme/prefs';
import { AppContext, type AppActions } from './appContext';
import { hashFor, needsWelcome, usePrefs, useView } from './hooks';
import { Icon, type IconName } from './icons';
import { gardenCount } from './gardenActions';
import type { Command } from './search';
import { useAppState } from './useStore';
import { useWeatherFeed, WeatherContext } from './useWeather';
import { Home } from './views/Home';
import type { PlanIntent } from './planTypes';
import { welcomeDue, welcomesAt } from './launch';
import { Welcome } from './Welcome';
import { ReminderKeeper } from './ReminderKeeper';
import { worthKeeping } from './setup';
import { shedName } from '../planting/pots';
import { askToKeep, asksOutLoud, shouldAskToKeep } from '../storage/persist';
import { todayIso } from '../model/ids';
import { lazyView } from './lazyView';

const Plan = lazyView(() => import('../planner/PlotStudio').then((m) => m.PlotStudio));
const Beds = lazyView(() => import('./views/Beds').then((m) => m.Beds));
const Shed = lazyView(() => import('./views/Shed').then((m) => m.Shed));
const Plants = lazyView(() => import('./views/Plants').then((m) => m.Plants));
const Harvests = lazyView(() => import('./views/Harvests').then((m) => m.Harvests));
const Month = lazyView(() => import('./views/Month').then((m) => m.Month));
const Notes = lazyView(() => import('./views/Notes').then((m) => m.Notes));
const Settings = lazyView(() => import('./views/Settings').then((m) => m.Settings));
const CheckPlants = lazyView(() => import('./views/CheckPlants').then((m) => m.CheckPlants));
const WhatsNew = lazyView(() => import('./views/WhatsNew').then((m) => m.WhatsNew));
const Help = lazyView(() => import('./views/Help').then((m) => m.Help));
const Onboarding = lazyView(() => import('./Onboarding').then((m) => m.Onboarding));
const WrappedHost = lazyView(() => import('./WrappedHost').then((m) => m.WrappedHost));
const PrintSheet = lazyView(() => import('./PrintSheet').then((m) => m.PrintSheet));
const CommandSearch = lazyView(() => import('./CommandSearch').then((m) => m.CommandSearch));
const Shortcuts = lazyView(() => import('./Shortcuts').then((m) => m.Shortcuts));

/** The four tabs: what's to do, the garden itself, the shed (trays, seed tin and feed shelf), and plants to grow. */
const NAV: { view: View; label: string; icon: IconName }[] = [
  { view: 'home', label: 'Today', icon: 'home' },
  { view: 'plan', label: 'Garden', icon: 'plan' },
  { view: 'shed', label: 'Shed', icon: 'shed' },
  { view: 'plants', label: 'Plants', icon: 'plants' },
];

/** Pages that sit under a tab rather than being one: they highlight their parent. */
const PARENT: Partial<Record<View, View>> = { notes: 'home', harvests: 'home', check: 'plants', month: 'home', new: 'home', help: 'home', settings: 'home' };

/** Pages you go into and come back from. */
const SUB_PAGES: View[] = ['settings', 'check', 'notes', 'harvests', 'month', 'new', 'profile', 'help'];

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

interface Toast {
  text: string;
  /** The state just after the change: Undo goes back to before it. */
  after: AppState | null;
  /** When it was shown: Undo stays for at least this long, even if something follows on from the change. */
  at: number;
}

/** How long Undo stays on a toast, at least, ms. */
const UNDO_FOR = 10000;
/** How long a toast with Undo stays, and one without, ms: long enough for slow hands, or for a screen reader to reach it. */
const TOAST_WITH_UNDO = 30000;
const TOAST_PLAIN = 8000;
/** Over the plan it's in the way, so it goes sooner. */
const TOAST_ON_PLAN = 12000;

export function App({ store, prefsStore }: { store: Store; prefsStore: PrefsStore }) {
  const { garden, userPlants } = useAppState(store);
  const prefs = usePrefs(prefsStore);
  // An address that shows nothing: say so once. Deferred, as the first one is found before the toast exists.
  const tell = useRef<(text: string) => void>(() => {});
  const [view, go] = useView(prefsStore, (text) => {
    setTimeout(() => tell.current(text), 0);
  });
  const [trail, setTrail] = useState<View[]>([]);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [planIntent, setPlanIntent] = useState<PlanIntent | null>(null);
  const [plantCard, setPlantCard] = useState<string | null>(null);
  /** Asked for the plants to sow or plant now (from search): Plants opens on them. */
  const [sowNow, setSowNow] = useState(false);
  /** Where a plant's card was opened from, so its Back goes there. */
  const [plantFrom, setPlantFrom] = useState<View | null>(null);
  const [checkFrom, setCheckFrom] = useState<string | null>(null);
  const [shortcuts, setShortcuts] = useState(false);
  const [searching, setSearching] = useState(false);
  const [shedSow, setShedSow] = useState<string | null>(null);
  const [wrapping, setWrapping] = useState(false);
  const [printing, setPrinting] = useState(false);
  /** Just set up: Today picks out the first job, until you go elsewhere. */
  const [startHere, setStartHere] = useState(false);
  // The welcome, on the day's first launch: not the very first (setting up runs then), nor a link or reminder to a particular screen.
  // A garden with things in it but no preferences (storage cleared while open) isn't a new user: no welcome, and remember that.
  useEffect(() => {
    const p = prefsStore.get();
    if (!p.onboarded && !needsWelcome(false, p.welcomeAgain, garden)) prefsStore.set({ onboarded: true });
  }, [prefs.onboarded, prefs.welcomeAgain]);
  const [welcoming, setWelcoming] = useState(() => prefs.onboarded && welcomesAt(location.hash) && welcomeDue(prefs.welcomedOn, todayIso(), unseenNews(prefs.seenNews).length > 0 && prefs.welcomedNews !== latestNews().id));
  const weather = useWeatherFeed(garden, prefs.weather && prefs.onboarded);
  const screenEl = useRef<HTMLElement>(null);
  // Each screen opens at its top, not where the last one was scrolled to. Before the screens' own effects, which may scroll to something.
  useLayoutEffect(() => {
    screenEl.current?.scrollTo(0, 0);
  }, [view]);

  /**
   * Goes to a screen. Sub-pages (Settings, Help and the like) remember the way they were reached, so Back retraces it:
   * Plan → Settings → Help → Back → Back is the plan again. A main screen starts the trail afresh.
   */
  const navigate = (v: View, sub?: string) => {
    if (v !== 'home') setStartHere(false);
    // Leaving the plants: the next card opened there goes back to all plants.
    if (v !== 'plants') setPlantFrom(null);
    if (!SUB_PAGES.includes(v)) setTrail([]);
    else if (view !== v) setTrail((t) => [...t, view]);
    go(v, sub);
  };

  const actions: AppActions = useMemo(
    () => ({
      notify(text, opts) {
        clearTimeout(toastTimer.current);
        setToast({ text, after: opts?.undo ? store.get() : null, at: Date.now() });
        const overPlan = view === 'plan' && store.get().garden.view !== 'list';
        toastTimer.current = setTimeout(() => setToast(null), !opts?.undo ? TOAST_PLAIN : overPlan ? TOAST_ON_PLAN : TOAST_WITH_UNDO);
      },
      go: navigate,
      draftPlants: prefs.draftPlants,
      dismissedChecks: prefs.dismissedChecks,
      dismissCheck(id) {
        prefsStore.set({ dismissedChecks: [...new Set([...prefsStore.get().dismissedChecks, id])] });
      },
      openPlant(id) {
        setPlantCard(id);
        setPlantFrom(view === 'plants' ? null : view);
        navigate('plants');
      },
      showOnPlan(target: Target) {
        setPlanIntent({ kind: 'select', target });
        navigate('plan');
      },
      plantIt(id) {
        setPlanIntent({ kind: 'plant', id });
        navigate('plan');
      },
      plantOutTray(trayId) {
        setPlanIntent({ kind: 'tray', trayId });
        navigate('plan');
      },
      sowInShed(plantId) {
        setShedSow(plantId ?? '');
        navigate('shed');
      },
      openSearch() {
        setSearching(true);
      },
      openWrapped() {
        setWrapping(true);
      },
      clearBeds() {
        setPlanIntent({ kind: 'clear' });
        navigate('plan');
      },
      openHelp(topic) {
        navigate('help', topic);
      },
      printGarden() {
        setPrinting(true);
      },
    }),
    [store, view, prefs.draftPlants, prefs.dismissedChecks],
  );
  tell.current = (text) => actions.notify(text);

  // Keyboard: Ctrl+K to search, undo/redo everywhere, H for photos on the plan, ? for the list of shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Nothing behind the welcome: no undoing a change you can't see.
      if (welcoming) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearching(true);
        return;
      }
      if (isTyping(e.target)) return;
      const key = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (key === 'z' && !e.shiftKey) store.undo();
        else if (key === 'y' || (key === 'z' && e.shiftKey)) store.redo();
        else return;
        e.preventDefault();
      } else if (e.key === '?') {
        setShortcuts(true);
      } else if (key === 'h' && !e.altKey && view === 'plan') {
        const p = prefsStore.get();
        prefsStore.set({ focus: !(p.focus ?? true) });
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [store, prefsStore, view, welcoming]);

  // A short welcome the first time the app opens in a new month.
  useEffect(() => {
    const month = new Date().getMonth() + 1;
    const p = prefsStore.get();
    // Not while the welcome is up: the note would be lost behind it.
    if (!p.onboarded || p.seenMonth === month || welcoming) return;
    if (p.seenMonth !== null) actions.notify(`Welcome to ${seasonFor(month).name}. Your jobs for the month are on Today.`);
    prefsStore.set({ seenMonth: month });
  }, [prefsStore, prefs.onboarded, welcoming]);

  // Once there's something worth keeping, ask the browser to keep it, so it isn't cleared (src/storage/persist.ts).
  const keepIt = worthKeeping(garden);
  useEffect(() => {
    const p = prefsStore.get();
    const today = todayIso();
    if (asksOutLoud() || !shouldAskToKeep(keepIt, p.storageKept, p.storageAsked, today)) return;
    void askToKeep().then((kept) => prefsStore.set({ storageKept: kept, storageAsked: today }));
  }, [keepIt, prefsStore]);

  // A reminder or a link to a screen while the welcome is up goes straight there.
  useEffect(() => {
    if (!welcoming) return;
    const on = () => !welcomesAt(location.hash) && setWelcoming(false);
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, [welcoming]);

  // A second garden, or starting again, skips the welcome.
  if (needsWelcome(prefs.onboarded, prefs.welcomeAgain, garden))
    return (
      <main class="main-only">
        <Onboarding
          store={store}
          garden={garden}
          prefs={prefs}
          prefsStore={prefsStore}
          go={navigate}
          notify={actions.notify}
          again={gardenCount() > 1}
          showFirst={() => {
            // A calm first landing: Today, with the first job picked out. Nothing selected on the plan, no toast.
            setStartHere(true);
            navigate('home');
          }}
        />
      </main>
    );
  if (welcoming)
    return (
      <main class="main-only">
        <Welcome
          gardenName={garden.name}
          prefs={prefs}
          prefsStore={prefsStore}
          done={(v) => {
            setWelcoming(false);
            navigate(v);
          }}
        />
      </main>
    );

  // Back along the trail, without adding to it; Today if there is none.
  const back = () => {
    const to = trail[trail.length - 1] ?? 'home';
    setTrail(trail.slice(0, -1));
    go(to);
  };

  /** Does what a search result says. Things for the plan go there as an intent. */
  const run = (c: Command) => {
    const toPlan = (intent: PlanIntent) => {
      setPlanIntent(intent);
      navigate('plan');
    };
    switch (c.kind) {
      case 'go':
        return navigate(c.view);
      case 'plant':
        return actions.plantIt(c.id);
      case 'about':
        return actions.openPlant(c.id);
      case 'sow':
        return actions.sowInShed(c.id);
      case 'show':
        return actions.showOnPlan(c.target);
      case 'lock':
        prefsStore.set({ layoutLocked: c.on });
        return actions.notify(c.on ? 'Layout locked: beds and paths stay put. Plants can still be moved.' : 'Layout unlocked: beds and paths can be moved and reshaped.');
      case 'shortcuts':
        return setShortcuts(true);
      case 'lens':
        return toPlan({ kind: 'lens', lens: c.lens });
      case 'sticker':
        return toPlan({ kind: 'sticker', id: c.id });
      case 'tool':
        return toPlan({ kind: 'tool', tool: c.tool });
      case 'fit':
        return toPlan({ kind: 'fit' });
      case 'setup':
        return toPlan({ kind: 'setup' });
      case 'share':
        return toPlan({ kind: 'share' });
      case '3d':
        return toPlan({ kind: '3d' });
      case 'wrapped':
        return setWrapping(true);
      case 'sowNow':
        setSowNow(true);
        return navigate('plants');
      case 'help':
        return actions.openHelp(c.id);
    }
  };
  const screen = (() => {
    switch (view) {
      case 'home':
        return <Home store={store} garden={garden} userPlants={userPlants} prefs={prefs} prefsStore={prefsStore} go={navigate} startHere={startHere} />;
      case 'plan':
        // A garden kept as a list shows its beds as a list instead of the plan.
        if (garden.view === 'list')
          return <Beds store={store} garden={garden} userPlants={userPlants} prefs={prefs} prefsStore={prefsStore} intent={planIntent} clearIntent={() => setPlanIntent(null)} />;
        return (
          <Plan
            store={store}
            garden={garden}
            userPlants={userPlants}
            prefs={prefs}
            prefsStore={prefsStore}
            intent={planIntent}
            clearIntent={() => setPlanIntent(null)}
          />
        );
      case 'month':
        return <Month store={store} garden={garden} userPlants={userPlants} prefs={prefs} go={navigate} back={back} />;
      case 'plants':
        return (
          <Plants
            store={store}
            garden={garden}
            userPlants={userPlants}
            go={navigate}
            openId={plantCard}
            clearOpen={() => setPlantCard(null)}
            backTo={plantFrom}
            sowNow={sowNow}
            clearSowNow={() => setSowNow(false)}
            editor={prefs.plantEditor}
            checkPlant={(id) => {
              setCheckFrom(id);
              navigate('check');
            }}
          />
        );
      case 'notes':
        return <Notes store={store} garden={garden} userPlants={userPlants} back={back} />;
      case 'harvests':
        return <Harvests store={store} garden={garden} userPlants={userPlants} prefs={prefs} prefsStore={prefsStore} back={back} />;
      case 'shed':
        return <Shed store={store} garden={garden} userPlants={userPlants} sowPlantId={shedSow} clearSow={() => setShedSow(null)} />;
      case 'check':
        return <CheckPlants store={store} userPlants={userPlants} startAt={checkFrom} back={back} />;
      case 'new':
        return <WhatsNew prefs={prefs} prefsStore={prefsStore} back={back} go={navigate} />;
      case 'help':
        return <Help back={back} go={navigate} />;
      // Your garden's page is part of Settings now; old links to it land there.
      case 'profile':
      case 'settings':
        return (
          <Settings
            store={store}
            garden={garden}
            prefs={prefs}
            prefsStore={prefsStore}
            back={back}
            go={navigate}
            showShortcuts={() => setShortcuts(true)}
          />
        );
    }
  })();

  const current = PARENT[view] ?? view;
  // Undo while nothing else has changed, or for its first few seconds whatever follows on from the change.
  const canUndo = !!toast?.after && store.canUndo() && (store.get() === toast.after || Date.now() - toast.at < UNDO_FOR);

  return (
    <AppContext.Provider value={actions}>
      <WeatherContext.Provider value={weather}>
      <div class="app" data-view={view} {...(garden.view === 'list' ? { 'data-list': '' } : {})}>
        <main class="screen" ref={screenEl}>
          {screen}
        </main>
        {toast && (
          <div class="toast" role="status">
            <span>{toast.text}</span>
            {canUndo && (
              <button
                type="button"
                class="toast-undo"
                onClick={() => {
                  // The change itself, and in its first few seconds anything that followed on from it.
                  if (store.get() === toast.after || Date.now() - toast.at < UNDO_FOR) store.undoPast(toast.after!);
                  setToast(null);
                }}
              >
                Undo
              </button>
            )}
            <button type="button" class="toast-close" aria-label="Dismiss" onClick={() => setToast(null)}>
              ✕
            </button>
          </div>
        )}
        {/* After the page, so a screen reader comes to the menu once it's read the screen. The grid puts it at the side or the foot. */}
        <nav class="rail" aria-label="Main">
          {NAV.map((n) => (
            <a
              key={n.view}
              href={hashFor(n.view)}
              class="nav-item"
              aria-current={current === n.view ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault();
                navigate(n.view);
              }}
            >
              <span class="nav-icon">
                <Icon name={n.icon} />
              </span>
              <span class="nav-label">{n.view === 'shed' ? shedName(garden) : n.label}</span>
            </a>
          ))}
          <a
            href={hashFor('settings')}
            class="nav-item nav-settings"
            aria-current={view === 'settings' || view === 'profile' ? 'page' : undefined}
            onClick={(e) => {
              e.preventDefault();
              navigate('settings');
            }}
          >
            <span class="nav-icon">
              <Icon name="settings" />
            </span>
            <span class="nav-label">Settings</span>
          </a>
        </nav>
        {shortcuts && <Shortcuts close={() => setShortcuts(false)} />}
        {prefs.onboarded && <ReminderKeeper garden={garden} userPlants={userPlants} frost={prefs.reminders} weekly={prefs.weeklyNudge} uv={prefs.uvReminders} day={prefs.reminderDay} />}
        {printing && <PrintSheet garden={garden} userPlants={userPlants} close={() => setPrinting(false)} />}
        {wrapping && <WrappedHost garden={garden} userPlants={userPlants} close={() => setWrapping(false)} />}
        {searching && <CommandSearch garden={garden} userPlants={userPlants} locked={prefs.layoutLocked} run={run} close={() => setSearching(false)} />}
      </div>
      </WeatherContext.Provider>
    </AppContext.Provider>
  );
}

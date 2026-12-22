import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { jobsFor } from '../../calendar/jobs';
import type { Focus, TimeScene } from '../../canvas/render';
import { pickedBy, timeline, wetness } from '../../lifecycle/projection';
import { featureLabel, KINDS, type Target } from '../../model/features';
import { makeSpace, spaceInfo, type SideReturn } from '../../model/spaces';
import { updateGarden, type Store } from '../../model/store';
import type { FeatureKind, Garden, Plant, Point } from '../../model/types';
import { formatLength } from '../../canvas/viewport';
import { distance } from '../../geometry/polygon';
import { formatHours, type Finding } from '../../planting/rules';
import { useChecks } from '../useChecks';
import { hoursAt } from '../../sun/hours';
import { fromUkClock, sunAt, sunDay, ukClock } from '../../sun/position';
import { shadowsAt } from '../../sun/shadow';
import { listGardens, openTraceKey } from '../../storage/gardens';
import { loadBlob } from '../../storage/idb';
import { resolveMode } from '../../theme/apply';
import type { Prefs, PrefsStore } from '../../theme/prefs';
import type { WalkSpot } from '../../three/walk';
import { ActionPill } from '../ActionPill';
import { lazyView } from '../lazyView';
import { Dock, ToolsHandle, type Drawer } from '../Dock';
import { FillPopover, type Placed } from '../FillPopover';
import { touchScreen, useIsPhone } from '../hooks';
import { Icon, type IconName } from '../icons';
import { GardenName } from '../HomeCards';
import { Inspector } from '../Inspector';
import { isFocusLens, LensBar, LensLegend, LensPicker, type Lens } from '../Lenses';
import { MoreMenu } from '../MoreMenu';
import { SettingsButton } from '../SettingsButton';
import { PhoneDrawBar, PhoneHandBar, PhoneSheet, PlantingBar } from '../PhonePlanControls';
import { canDrawByHand, geometryForTool, helpForMessage, PlanCanvas, type CanvasApi, type Placing, type SketchPen, type Tool } from '../PlanCanvas';
import { HelpButton, HelpLink, StuckNote } from '../HelpLink';
import { SeasonPhoto } from '../SeasonPhoto';
import { isDefaultLocation } from '../setup';
import { PlanChips } from '../PlanChips';
import { PlanTips } from '../PlanTips';
import { SketchBar } from '../SketchBar';

const Garden3D = lazyView(() => import('../Garden3D').then((m) => m.Garden3D));
const NextYearDialog = lazyView(() => import('../NextYear').then((m) => m.NextYearDialog));
const ShoppingDialog = lazyView(() => import('../Shopping').then((m) => m.ShoppingDialog));
const ShareDialog = lazyView(() => import('../ShareDialog').then((m) => m.ShareDialog));
const ClearBedsDialog = lazyView(() => import('../ClearBeds').then((m) => m.ClearBedsDialog));
const SpaceDialog = lazyView(() => import('../SpacePicker').then((m) => m.SpaceDialog));
const PlanList = lazyView(() => import('../PlanList').then((m) => m.PlanList));
import { applyKit, type Kit } from '../../planting/kits';
import { trayFrom } from '../../lifecycle/shed';
import { useApp } from '../appContext';
import { clockText, SunBar, type CalendarDate, type SunView } from '../SunBar';
import { usePlants } from '../usePlants';
import { spacingStyle, type InGroundAt } from '../../planting/place';
import { isSupport } from '../../planting/supports';
import { treeAsPlant } from '../../planting/pots';
import { useSunHours } from '../useSunHours';
import { useWeatherNow } from '../useWeather';
import { yearScene } from '../yearScene';
import { YearScrubber } from '../YearScrubber';
import { isAdvancedLens, isAdvancedTool, isLocked, type PlanMode } from '../planMode';

/** Something another screen (or search) asked the plan to do. */
export type PlanIntent =
  | { kind: 'plant'; id: string }
  | { kind: 'select'; target: Target }
  | { kind: 'tray'; trayId: string }
  | { kind: 'lens'; lens: Lens }
  /** Drop this sticker in the middle of the view. */
  | { kind: 'sticker'; id: string }
  | { kind: 'tool'; tool: Tool }
  | { kind: 'fit' }
  /** Ask "Where are you growing?". */
  | { kind: 'setup' }
  /** Share a picture of the plan. */
  | { kind: 'share' }
  /** See the garden in 3D. */
  | { kind: '3d' }
  /** Clear beds: one, several or all. */
  | { kind: 'clear' };

interface Props {
  store: Store;
  garden: Garden;
  userPlants: Plant[];
  prefs: Prefs;
  prefsStore: PrefsStore;
  intent?: PlanIntent | null;
  clearIntent?: () => void;
  now?: Date;
}

function hintFor(tool: Tool, phone: boolean, byHand = false, pen?: SketchPen): string {
  if (tool === 'sketch') {
    if (pen?.kind === 'eraser') return `${phone ? 'Tap' : 'Click'} or drag over sketches to rub them out. Sketches are for ideas: they are never measured or checked.`;
    if (pen?.kind === 'text') return `Type the words above, then ${phone ? 'tap' : 'click'} where they go.`;
    if (pen?.kind === 'arrow') return 'Drag from the tail to the head of the arrow.';
    return `Draw on the plan. Sketches are for ideas: they are never measured or checked.${phone ? '' : ' Esc when done.'}`;
  }
  if (byHand && canDrawByHand(tool))
    return `Draw the ${KINDS[tool as FeatureKind].label.toLowerCase()} by hand: hold and drag${geometryForTool(tool) === 'area' ? ' all the way round its edge' : ' along its centre line'}. It becomes a smooth curve you can reshape by its handles.`;
  if (tool === 'select')
    return phone
      ? 'Tap anything to pick it; drag it to move it. Add beds, pots and plants from below.'
      : 'Scroll to zoom, and 0 fits the garden. Pull a corner to resize. Press ? for all the shortcuts.';
  const click = phone ? 'Tap' : 'Click';
  if (tool === 'calibrate') return `${click} two points on the photo that you know the real distance between, such as the ends of a fence.`;
  if (tool === 'trace') return `Drag to move the photo under the plan.${phone ? '' : ' Press Esc when done.'}`;
  if (tool === 'plant') return `${click} a bed, pot or planter to plant it.${phone ? '' : ' Esc when done.'}`;
  const g = geometryForTool(tool);
  const exact = 'Type a length and press Enter for an exact edge (3450, or 3.45m).';
  if (tool === 'boundary') return `${click} each corner of your garden. ${exact} ${click} the first corner${phone ? ' to finish.' : ' or press Enter to finish.'}`;
  if (g === 'area') return `Drag for a rectangle, or ${click.toLowerCase()} each corner for any shape. ${exact}`;
  if (g === 'line') return `${click} along the ${KINDS[tool as FeatureKind].label.toLowerCase()}'s centre line. ${exact} ${phone ? 'Tap twice' : 'Double-click or press Enter'} to finish.`;
  return `Drag out from the centre, or ${click.toLowerCase()} the centre and type the radius.`;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const isoOf = (d: CalendarDate) => `${d.year}-${pad2(d.month)}-${pad2(d.day)}`;
const calendarOf = (iso: string): CalendarDate => ({ year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)), day: Number(iso.slice(8, 10)) });

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function Plan({ store, garden, userPlants, prefs, prefsStore, intent = null, clearIntent, now = new Date() }: Props) {
  const phone = useIsPhone();
  // What a finger does, on a phone or a tablet.
  const touchWords = phone || touchScreen();
  const [tool, setToolState] = useState<Tool>('select');
  const [selected, setSelected] = useState<Target | null>(null);
  const [selectedVertex, setSelectedVertex] = useState<number | null>(null);
  const [fitSignal, setFitSignal] = useState(0);
  const [calibration, setCalibration] = useState<[Point, Point] | null>(null);
  const [traceImage, setTraceImage] = useState<HTMLImageElement | null>(null);
  const [colourMode, setColourMode] = useState(() => resolveMode(prefs, matchMedia('(prefers-color-scheme: dark)').matches));
  const canvasApi = useRef<CanvasApi | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const [corners, setCorners] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [plantId, setPlantId] = useState<string | null>(null);
  const [layout, setLayout] = useState<Placing['layout']>('auto');
  const [growingNow, setGrowingNow] = useState<InGroundAt | null>(null);
  /** A tray from the Potting Shed being planted out. */
  const [trayId, setTrayId] = useState<string | null>(null);
  const tray = trayId ? garden.trays?.find((t) => t.id === trayId) ?? null : null;
  const [focusFinding, setFocusFinding] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [byHand, setByHand] = useState(false);
  const [sketchPen, setSketchPen] = useState<SketchPen>({ kind: 'pen', colour: 'red', text: '' });
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const [placed, setPlaced] = useState<Placed | null>(null);
  const [lens, setLens] = useState<Lens>('none');
  const [settingUp, setSettingUp] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [threeD, setThreeD] = useState(false);
  // The tape measure: on while measuring, with the points tapped so far.
  const [measuring, setMeasuring] = useState(false);
  const [measured, setMeasured] = useState<Point[]>([]);
  const [clearing, setClearing] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [shopping, setShopping] = useState(false);
  const [listing, setListing] = useState(false);
  // The first tips wait for your first tap on the plan, so it opens calm.
  const [tapped, setTapped] = useState(false);
  const mode = prefs.planMode;
  const simple = mode === 'simple';
  // The padlock is Advanced; in Simple nothing's ever stuck.
  const locked = isLocked(prefs);
  const app = useApp();

  // Sun and shade.
  const clock = ukClock(now);
  const today: CalendarDate = { year: clock.year, month: clock.month, day: clock.day };
  const sunOn = lens === 'sun' || lens === 'shade';
  const sunView: SunView = lens === 'sun' ? 'hours' : 'shadows';
  // The day the plan shows: today, or a week chosen on the year scrubber. The sun and shade lenses use it too.
  const todayIso = isoOf(today);
  const [when, setWhen] = useState(todayIso);
  const [yearPlaying, setYearPlaying] = useState(false);
  // On a phone the year slider starts folded to one line, for more of the plan; it opens with a tap.
  const [yearOpen, setYearOpen] = useState(false);
  // On a phone, the plan's extras wait behind the ⋯: the year slider and the Show: picker, until asked for.
  const [yearAsked, setYearAsked] = useState(false);
  const [lensAsked, setLensAsked] = useState(false);
  const sunDate = useMemo(() => calendarOf(when), [when]);
  const setSunDate = (d: CalendarDate) => setWhen(isoOf(d));
  const [minutes, setMinutes] = useState(clock.hour * 60 + clock.minute);
  const [playing, setPlaying] = useState(false);
  const [hoverPoint, setHoverPoint] = useState<Point | null>(null);
  const [tapPoint, setTapPoint] = useState<Point | null>(null);
  // Sun and shade use the whole screen: the dock tucks away into a handle, to pull back up.
  const [toolsUp, setToolsUp] = useState(false);
  useEffect(() => setToolsUp(false), [sunOn]);
  useEffect(() => {
    if (lens !== 'sun') setHoverPoint(null);
  }, [lens]);

  // The plan gets the room: photos around it are something to ask for, in the ··· menu.
  const hidePhotos = prefs.focus ?? true;
  const showPhoto = prefs.photos === 'full' && !hidePhotos;
  const month = now.getMonth() + 1;
  const photoMonth = prefs.photoMonth === 'auto' ? month : prefs.photoMonth;

  const setTool = (t: Tool) => {
    setToolState(t);
    setMessage(null);
    setPlaced(null);
    if (t !== 'select') setSelectedVertex(null);
    if (t === 'plant') setSelected(null);
    // Drawing and sketching need the plan clear, so the dock's drawer closes on a phone.
    if (phone && t !== 'select') setDrawer(null);
    // Asked for a drawing tool in Simple (from search, or "Redraw the boundary"): switch rather than refuse.
    if (simple && isAdvancedTool(t)) {
      prefsStore.set({ planMode: 'advanced' });
      setMessage('Switched to Advanced, for drawing. Switch back to Simple in the ··· menu whenever you like.');
    }
  };

  /** Shows a way of looking at the plan; sun and shade switch to Advanced. */
  const chooseLens = (l: Lens) => {
    if (simple && isAdvancedLens(l)) prefsStore.set({ planMode: 'advanced' });
    if ((l === 'sun' || l === 'shade') && !prefsStore.get().usedSun) prefsStore.set({ usedSun: true });
    setLens(l);
  };

  /** Simple or Advanced. Going back to Simple puts away the Advanced tools and views; nothing on the plan changes. */
  const switchMode = (m: PlanMode) => {
    if (m === mode) return;
    prefsStore.set({ planMode: m });
    if (m === 'simple') {
      if (isAdvancedTool(tool)) setToolState('select');
      if (isAdvancedLens(lens)) setLens('none');
      if (drawer === 'draw') setDrawer(null);
      setByHand(false);
      setSelectedVertex(null);
    }
    setMessage(m === 'simple' ? 'Simple: drop beds, pots, plants and trees from below, and drag them about.' : 'Advanced: drawing by corners or by hand, reshaping, exact sizes, sketching, the lock, and sun and shade.');
  };

  const { plants, plantOf } = usePlants(userPlants, spacingStyle(garden));
  const day = useMemo(() => sunDay(sunDate.year, sunDate.month, sunDate.day, garden.latitude, garden.longitude), [sunDate, garden.latitude, garden.longitude]);
  const minutesOf = (d: Date | null, fallback: number) => {
    if (!d) return fallback;
    const c = ukClock(d);
    return c.hour * 60 + c.minute;
  };
  const rise = minutesOf(day.sunrise, 0);
  const set = minutesOf(day.sunset, 24 * 60 - 1);
  // Night-time on the chosen day shows noon instead, so there's always something to see.
  const shownMinutes = minutes < rise || minutes > set ? minutesOf(day.noon, 12 * 60) : minutes;
  const sun = useMemo(
    () => (sunOn ? sunAt(fromUkClock(sunDate.year, sunDate.month, sunDate.day, Math.floor(shownMinutes / 60), shownMinutes % 60), garden.latitude, garden.longitude) : null),
    [sunOn, sunDate, shownMinutes, garden.latitude, garden.longitude],
  );
  const shadows = useMemo(() => (sun && lens === 'shade' ? shadowsAt(garden, sun, sunDate.month) : null), [sun, lens, garden.features, garden.northRotationDeg, sunDate.month]);
  const viewGrid = useSunHours(garden, sunDate.month, sunDate.year, lens === 'sun');
  useEffect(() => {
    if (!playing) return;
    // With reduced motion, the day moves in bigger, slower steps.
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t = setInterval(() => setMinutes((m) => (m + (reduced ? 30 : 10) > set || m < rise ? rise : m + (reduced ? 30 : 10))), reduced ? 700 : 120);
    return () => clearInterval(t);
  }, [playing, rise, set]);

  // Light is checked against June's sun hours, worked out once the plan has drawn.
  const growing = garden.plantings.some((p) => !p.removedOn);
  /** A "Stuck?" note's place in the preferences: offered once, then never again. */
  const stuck = (id: string) => ({
    seen: prefs.stuckSeen.includes(id),
    dismiss: () => prefsStore.set({ stuckSeen: [...new Set([...prefsStore.get().stuckSeen, id])] }),
  });
  const juneGrid = useSunHours(garden, 6, today.year, (growing || sunOn) && !!plants);
  const findings: Finding[] = useChecks(garden, plantOf, plants, 30);
  // The garden through the year: each planting's life, read at the chosen day.
  // With this year's weather on, the days it covers count as they were (or are forecast to be).
  const { weather } = useWeatherNow();
  const timelines = useMemo(() => (plants ? new Map(garden.plantings.map((pl) => [pl.id, timeline(plantOf(pl.plantId), pl, garden, todayIso, weather)])) : null), [garden, plants, plantOf, todayIso, weather]);
  const plantById = useMemo(() => new Map((plants ?? []).map((pl) => [pl.id, pl])), [plants]);
  const ideaOf = (id: string) => plantById.get(id) ?? null;
  const year = useMemo(() => (timelines ? yearScene(garden, plantOf, timelines, when, ideaOf) : null), [garden, plantOf, timelines, when, plantById]);
  const stageAt = year?.stageAt ?? null;
  const gaps = year?.gaps ?? [];
  // A week that looks the same as the last (same stages, month, frost, light and gaps) keeps the same scene, so
  // the plan isn't redrawn: scrubbing a big garden only redraws when something on it changes.
  const lastScene = useRef<{ key: string; garden: Garden; time: TimeScene } | null>(null);
  const time = useMemo(() => {
    if (!year) return null;
    const t = year.time;
    const key = [year.month, t.frost, [...(t.thawed ?? [])].sort().join('.'), t.light?.map((n) => n.toFixed(3)).join(':'), [...t.gaps].sort().join('.'), garden.plantings.map((pl) => `${t.stageOf(pl).stage}${t.stageOf(pl).guessed ? '?' : ''}`).join(',')].join('|');
    const prev = lastScene.current;
    if (prev && prev.key === key && prev.garden === garden) return prev.time;
    lastScene.current = { key, garden, time: t };
    return t;
  }, [year]);
  const shownMonth = Number(when.slice(5, 7));
  // The same goes for a lens that picks out the same plantings as last week.
  const lastFocus = useRef<Focus | null>(null);
  const focus: Focus | null = useMemo(() => {
    if (!isFocusLens(lens) || !stageAt) return (lastFocus.current = null);
    const ids = pickedBy(lens, garden, plantOf, stageAt, when, weather);
    const prev = lastFocus.current;
    if (prev && prev.kind === lens && prev.ids.size === ids.size && [...ids].every((id) => prev.ids.has(id))) return prev;
    return (lastFocus.current = { kind: lens, ids });
  }, [lens, stageAt, garden, plantOf, when, weather]);
  const focusGuessed = !!focus && !!stageAt && garden.plantings.some((pl) => focus.ids.has(pl.id) && stageAt(pl).guessed);
  // The month's jobs on their beds, from this month on; they can be ticked off in this month.
  const monthJobs = useMemo(() => {
    if (!plants || when.slice(0, 7) < todayIso.slice(0, 7)) return [];
    const done = new Set(garden.jobsDone.map((j) => j.key));
    // Watering is for the whole garden, on Today, not a chip on one bed: it's left out.
    return jobsFor(garden, plantOf, shownMonth, Number(when.slice(0, 4)), { weeding: prefs.weeding, feeding: prefs.feeding, today: todayIso, weather, watering: false }).filter((j) => !done.has(j.key));
  }, [garden, plants, plantOf, when, todayIso, shownMonth, prefs.weeding, prefs.feeding, weather]);
  const hoverHours = lens === 'sun' && viewGrid && hoverPoint ? hoursAt(viewGrid, hoverPoint) : null;
  const tapHours = lens === 'sun' && viewGrid && tapPoint ? hoursAt(viewGrid, tapPoint) : null;
  const warnings = findings.filter((f) => f.level === 'warn').length;
  const placing: Placing | null = useMemo(
    () => (plantId && plants ? { plant: plantOf(plantId), layout, growing: growingNow, ...(tray && tray.plantId === plantId ? { trayId: tray.id } : {}) } : null),
    [plantId, layout, growingNow, plants, plantOf, tray],
  );

  /** Ready to plant this: the next tap or click on a bed plants it. */
  const startPlanting = (id: string, fromTray: string | null = null) => {
    setTrayId(fromTray);
    setPlantId(id);
    setLayout('auto');
    setTool('plant');
  };

  // Another screen asked for something: a plant to place, a tray to plant out, a thing to show, or (from search) a lens, a sticker or a tool.
  useEffect(() => {
    if (!intent) return;
    // Plants wait for the library; the rest can happen straight away.
    if ((intent.kind === 'plant' || intent.kind === 'tray') && !plants) return;
    if (intent.kind === 'lens') chooseLens(intent.lens);
    else if (intent.kind === 'tool') setTool(intent.tool);
    else if (intent.kind === 'fit') setFitSignal((n) => n + 1);
    else if (intent.kind === 'setup') setSettingUp(true);
    // The share picture is hidden until it's redone (release 44): asking for it does nothing.
    else if (intent.kind === 'share') setSharing(false);
    else if (intent.kind === '3d') setThreeD(true);
    else if (intent.kind === 'clear') setClearing(true);
    else if (intent.kind === 'sticker') {
      const id = intent.id;
      setToolState('select');
      // The canvas sizes itself on its first frame; drop it once it has.
      setTimeout(() => canvasApi.current?.dropSticker(id), 80);
    } else if (intent.kind === 'plant') startPlanting(intent.id);
    else if (intent.kind === 'tray') {
      const t = garden.trays?.find((x) => x.id === intent.trayId);
      if (t) {
        startPlanting(t.plantId, t.id);
        setMessage(`Planting out ${t.count} ${plantOf(t.plantId).commonName.toLowerCase()} ${t.count === 1 ? 'plant' : 'plants'} ${trayFrom(garden, t.id)}: ${touchWords ? 'tap' : 'click'} the bed they go in.`);
      }
    } else {
      const t = intent.target;
      const pts =
        t.type === 'planting'
          ? garden.plantings.filter((p) => p.id === t.id).flatMap((p): Point[] => [[p.x, p.y], ...(p.endPoint ? [p.endPoint] : [])])
          : t.type === 'feature'
            ? (garden.features.find((f) => f.id === t.id)?.footprint ?? [])
            : garden.boundary;
      setToolState('select');
      setSelected(t);
      // The canvas sizes itself on its first frame; zoom once it has.
      setTimeout(() => (t.type === 'planting' ? canvasApi.current?.show(pts) : canvasApi.current?.zoomTo(pts)), 80);
    }
    clearIntent?.();
  }, [intent, plants]);

  const showFinding = (f: Finding) => {
    const pts = garden.plantings.filter((p) => f.plantingIds.includes(p.id)).flatMap((p): Point[] => [[p.x, p.y], ...(p.endPoint ? [p.endPoint] : [])]);
    // A check on the beds themselves has no plants to show.
    canvasApi.current?.show(pts.length ? pts : garden.features.filter((x) => f.featureIds.includes(x.id)).flatMap((x) => x.footprint));
    if (phone) setSheetOpen(false);
  };

  // A tray is only being planted out while the Plant tool is on, and until it's planted.
  useEffect(() => {
    if (trayId && (tool !== 'plant' || !tray)) setTrayId(null);
  }, [tool, tray, trayId]);

  // S shows the shade and takes it away again.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.ctrlKey || e.metaKey || e.altKey || e.key.toLowerCase() !== 's') return;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      chooseLens(lens === 'shade' ? 'none' : 'shade');
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  // Follow light/dark changes from the device.
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const on = () => setColourMode(resolveMode(prefs, mq.matches));
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [prefs.mode]);

  // Drop a selection whose thing has gone (deleted, or undone).
  useEffect(() => {
    if (selected?.type === 'feature' && !garden.features.some((f) => f.id === selected.id)) setSelected(null);
    if (selected?.type === 'planting' && !garden.plantings.some((p) => p.id === selected.id)) setSelected(null);
  }, [garden, selected]);
  // The fill pop-over belongs to the planting just dropped; picking something else puts it away.
  useEffect(() => {
    if (placed && !(selected?.type === 'planting' && selected.id === placed.id)) setPlaced(null);
  }, [selected]);

  // The trace photo lives in IndexedDB, not in the garden file.
  const hasTrace = !!garden.trace;
  // Each garden keeps its own; switching gardens loads the other's. A straightened photo replaces it at a new width, so it loads again.
  const traceKey = hasTrace ? openTraceKey() : '';
  useEffect(() => {
    if (!hasTrace) return setTraceImage(null);
    let url = '';
    let cancelled = false;
    loadBlob(traceKey)
      .then((blob) => {
        if (!blob || cancelled) return;
        url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => !cancelled && setTraceImage(img);
        img.src = url;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [hasTrace, traceKey, garden.trace?.widthMm]);

  const empty = garden.boundary.length === 0 && garden.features.length === 0;
  const sketchBar = (
    <SketchBar
      pen={sketchPen}
      setPen={(pen) => {
        setSketchPen(pen);
        setMessage(null);
      }}
      store={store}
      garden={garden}
      prefs={prefs}
      prefsStore={prefsStore}
      look={prefs.look}
      mode={colourMode}
      {...(phone ? { done: () => setTool('select') } : {})}
    />
  );
  const drawing = geometryForTool(tool) !== null;
  const select = (t: Target | null) => {
    setSelected(t);
    setSelectedVertex(null);
  };
  /**
   * Where this garden's walk starts, if you've chosen, kept in this device's preferences by the open garden's id.
   * Saving one drops those of gardens that are gone.
   */
  const walkFromProps = () => {
    const { gardens, hidden, open } = listGardens();
    if (!open) return { walkFrom: null, setWalkFrom: () => {} };
    const known = new Set([...gardens, ...hidden].map((e) => e.id));
    const others = Object.fromEntries(Object.entries(prefs.walkFrom).filter(([id]) => id !== open && known.has(id)));
    return { walkFrom: prefs.walkFrom[open] ?? null, setWalkFrom: (spot: WalkSpot | null) => prefsStore.set({ walkFrom: spot ? { ...others, [open]: { at: spot.at, heading: spot.heading } } : others }) };
  };
  const makeTheSpace = (space: Parameters<typeof makeSpace>[1], w: number, d: number, kit: Kit | null = null, side: SideReturn | null = null, bigger = false, border = true) => {
    store.apply(updateGarden((g) => (kit ? applyKit(makeSpace(g, space, w, d, side, { border }), kit, (id) => plantById.get(id) ?? null, todayIso, bigger) : makeSpace(g, space, w, d, side, { border }))));
    setFitSignal((n) => n + 1);
    if (kit) {
      setMessage(`${kit.title}: planted up and ready. Drag the timeline below to see it grow, or see what to sow on Today.`);
      return;
    }
    setDrawer('plants');
    setMessage(`Your ${spaceInfo(space).label.toLowerCase()} is laid out. Drop plants from below into a bed or pot.`);
  };
  const toggleSnap = () => {
    prefsStore.set({ snap: !prefs.snap });
    app.notify(prefs.snap ? 'Snapping off: things go exactly where you put them. Turn it back on from the ··· menu.' : 'Snapping on: things line up with corners, edges and the grid.');
  };
  const toggleLock = () => {
    prefsStore.set({ layoutLocked: !locked });
    setMessage(locked ? 'Layout unlocked: beds and paths can be moved and reshaped.' : 'Layout locked: beds and paths stay put. Plants can still be moved.');
  };

  const inspector = (
    <Inspector
      store={store}
      garden={garden}
      sunLens={sunOn}
      locked={locked}
      {...(touchScreen() && !sunOn ? { nudge: (dx: number, dy: number) => void canvasApi.current?.nudge(dx, dy) } : {})}
      selected={selected}
      setSelected={select}
      setTool={(t) => {
        setTool(t);
        setSheetOpen(false);
      }}
      calibration={calibration}
      clearCalibration={() => setCalibration(null)}
      plantOf={plantOf}
      findings={findings}
      focusFinding={focusFinding}
      setFocusFinding={setFocusFinding}
      onPickFinding={showFinding}
      startPlanting={() => {
        setDrawer('plants');
        setSheetOpen(false);
      }}
      sunJune={lens === 'sun' && viewGrid ? viewGrid : (juneGrid ?? null)}
      zoomTo={(pts) => {
        canvasApi.current?.zoomTo(pts);
        if (phone) setSheetOpen(false);
      }}
    />
  );

  const selectedFeature = selected?.type === 'feature' ? garden.features.find((f) => f.id === selected.id) : undefined;
  const selectedPlanting = selected?.type === 'planting' ? garden.plantings.find((p) => p.id === selected.id) : undefined;
  const sheetTitle = calibration
    ? 'Set the scale'
    : selectedFeature
      ? featureLabel(selectedFeature)
      : selectedPlanting
        ? plantOf(selectedPlanting.plantId).commonName
        : selected?.type === 'boundary'
          ? 'Boundary'
          : garden.name;
  const spotText = tapHours !== null ? `About ${formatHours(tapHours)} of direct sun where you tapped, on 15 ${MONTH_NAMES[sunDate.month - 1]}.` : null;

  const lockButton = (
    <button type="button" class="icon-btn lock-btn" aria-pressed={locked} aria-label={locked ? 'Unlock the layout' : 'Lock the layout'} title={locked ? 'Layout locked: click to unlock' : 'Lock the layout, so beds and paths stay put'} onClick={toggleLock}>
      <Icon name={locked ? 'lock' : 'unlock'} />
    </button>
  );
  const lensBar = phone ? (lensAsked || lens !== 'none' ? <LensPicker lens={lens} setLens={chooseLens} mode={mode} {...(!empty ? { open3d: () => setThreeD(true) } : {})} /> : null) : <LensBar lens={lens} setLens={chooseLens} mode={mode} {...(!empty ? { open3d: () => setThreeD(true) } : {})} />;
  /** The plant checks, in the details for the whole garden. */
  const showChecks = () => {
    setSelected(null);
    if (phone) setSheetOpen(true);
    else document.querySelector<HTMLElement>('.inspector')?.focus();
  };

  const dock = (
    <Dock
      open={drawer}
      setOpen={(d) => {
        setDrawer(d);
        if (d && tool === 'plant') setTool('select');
      }}
      plants={plants}
      plantOf={plantOf}
      garden={garden}
      month={month}
      onPlant={(id) => {
        startPlanting(id);
        if (phone) setDrawer(null);
      }}
      onTray={(id) => {
        const t = garden.trays?.find((x) => x.id === id);
        if (t) startPlanting(t.plantId, t.id);
        if (phone) setDrawer(null);
      }}
      onSticker={(id) => {
        canvasApi.current?.dropSticker(id);
        if (phone) setDrawer(null);
      }}
      tool={tool}
      setTool={setTool}
      byHand={byHand}
      setByHand={setByHand}
      phone={phone}
      mode={mode}
      forSupport={!!selectedFeature && isSupport(selectedFeature)}
    />
  );
  const plantingBar = placing && (
    <PlantingBar
      placing={placing}
      setLayout={setLayout}
      growing={growingNow}
      setGrowing={setGrowingNow}
      points={corners}
      api={canvasApi}
      message={message}
      changePlant={() => {
        setTool('select');
        setDrawer('plants');
      }}
      done={() => setTool('select')}
      phone={phone}
      helpTopic={helpForMessage(message)}
    />
  );

  // What sits under the plan: a bar for what you're doing, or the dock.
  const bottom =
    tool === 'trace' || tool === 'calibrate' ? (
      <div class="draw-bar">
        <p class="draw-hint">{tool === 'trace' ? 'Drag to move the photo under the plan.' : 'Tap two points on the photo that you know the real distance between.'}</p>
        <div class="draw-buttons">
          <button type="button" class="btn btn-primary" onClick={() => setTool('select')}>
            Done
          </button>
        </div>
      </div>
    ) : tool === 'plant' && plantingBar ? (
      plantingBar
    ) : tool === 'sketch' && phone ? (
      sketchBar
    ) : drawing && phone && byHand && canDrawByHand(tool) ? (
      <PhoneHandBar tool={tool} message={message} useCorners={() => setByHand(false)} cancel={() => setTool('select')} />
    ) : drawing && phone ? (
      <PhoneDrawBar key={tool} tool={tool} corners={corners} api={canvasApi} byHand={() => setByHand(true)} />
    ) : phone && (sheetOpen || calibration) ? (
      <PhoneSheet
        title={sheetTitle}
        open
        setOpen={(o) => !o && setSheetOpen(false)}
        onClose={() => {
          setSheetOpen(false);
          setCalibration(null);
        }}
      >
        {inspector}
      </PhoneSheet>
    ) : sunOn && !toolsUp ? (
      <ToolsHandle up={() => setToolsUp(true)} />
    ) : sunOn ? (
      <>
        <ToolsHandle down={() => setToolsUp(false)} />
        {dock}
      </>
    ) : (
      dock
    );

  return (
    <div class={`plan ${hidePhotos ? 'plan-focus' : ''} ${locked ? 'plan-locked' : ''}`}>
      <header class="toolbar">
        <h1 class="toolbar-title">
          <GardenName name={garden.name} />
        </h1>
        {lensBar}
        <div class="toolbar-actions">
          {warnings > 0 && (
            <button type="button" class="chip checks-chip" title="Things to check in your planting" onClick={showChecks}>
              <Icon name="warn" size={15} />
              {warnings}
              <span class="visually-hidden"> {warnings === 1 ? 'thing' : 'things'} to check</span>
            </button>
          )}
          {!phone && (
            <button type="button" class="icon-btn" aria-label="Search everything" title="Search everything (Ctrl+K)" onClick={() => app.openSearch()}>
              <Icon name="search" />
            </button>
          )}
          {!phone && !empty && (
            <button type="button" class="icon-btn" aria-label="List of beds and plants" title="List of beds and plants" onClick={() => setListing(true)}>
              <Icon name="notes" />
            </button>
          )}
          {/* On phones, search and lock live in the ··· menu so the top bar stays on one row. */}
          {!phone && !simple && !sunOn && lockButton}
          {!sunOn && (
            <button type="button" class="icon-btn" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!store.canUndo()} onClick={() => store.undo()}>
              <Icon name="undo" />
            </button>
          )}
          <MoreMenu
            items={[
              ...(sunOn
                ? [
                    { label: 'Undo', icon: 'undo' as const, keys: 'Ctrl+Z', disabled: !store.canUndo(), onSelect: () => store.undo() },
                    { label: locked ? 'Unlock the layout' : 'Lock the layout', icon: (locked ? 'unlock' : 'lock') as IconName, onSelect: toggleLock },
                  ]
                : []),
              ...(!empty ? [{ label: 'List of beds and plants', icon: 'notes' as const, onSelect: () => setListing(true) }] : []),
              ...(phone ? [{ label: 'Search everything', icon: 'search' as const, onSelect: () => app.openSearch() }] : []),
              ...(phone && !simple && !sunOn ? [{ label: locked ? 'Unlock the layout' : 'Lock the layout', icon: (locked ? 'unlock' : 'lock') as IconName, onSelect: toggleLock }] : []),
              simple
                ? { label: 'Advanced tools: draw, reshape, sun and shade', icon: 'pencil' as const, onSelect: () => switchMode('advanced') }
                : { label: 'Simple tools: drop and drag', icon: 'plan' as const, onSelect: () => switchMode('simple') },
              { label: 'Redo', icon: 'redo', keys: 'Ctrl+Y', disabled: !store.canRedo(), onSelect: () => store.redo() },
              { label: prefs.snap ? 'Turn snapping off: things go exactly where you put them' : 'Turn snapping back on', icon: 'magnet' as const, onSelect: toggleSnap },
              ...(!phone ? [{ label: 'Fit the garden to the screen', icon: 'fit' as const, keys: '0', onSelect: () => setFitSignal((n) => n + 1) }] : []),
              ...(phone ? [{ label: 'Details of the whole garden', icon: 'info' as const, onSelect: () => (setSelected(null), setSheetOpen(true)) }] : []),
              ...(prefs.photos === 'full' && !phone
                ? [{ label: hidePhotos ? 'Show photos around the plan' : 'Hide photos around the plan', icon: (hidePhotos ? 'image-off' : 'image') as IconName, keys: 'H', onSelect: () => prefsStore.set({ focus: !hidePhotos }) }]
                : []),
              ...(!empty ? [{ label: 'See it in 3D', icon: 'cube' as const, onSelect: () => setThreeD(true) }] : []),
              ...(phone && !empty && !lensAsked && lens === 'none' ? [{ label: 'Show: sun, shade, flowers, picking or water', icon: 'sun' as IconName, onSelect: () => setLensAsked(true) }] : []),
              ...(phone && !empty && !yearAsked ? [{ label: 'The year ahead: a slider, and Play the year', icon: 'month' as const, onSelect: () => (setYearAsked(true), setYearOpen(true)) }] : []),
              { label: 'Measure', icon: 'size' as const, onSelect: () => (setSelected(null), setMeasured([]), setMeasuring(true)) },
              ...(growing ? [{ label: 'Clear beds…', icon: 'trash' as const, onSelect: () => setClearing(true) }] : []),
              ...(garden.plantings.length ? [{ label: 'Draft next year…', icon: 'month' as const, onSelect: () => setDrafting(true) }] : []),
              { label: 'Shopping list', icon: 'check', onSelect: () => setShopping(true) },
              { label: 'Help with the plan', icon: 'help', onSelect: () => app.openHelp() },
            ]}
          />
          {!phone && <HelpButton topic="adding-plants" />}
          <SettingsButton />
        </div>
      </header>

      {sunOn && (
        <SunBar
          view={sunView}
          today={today}
          date={sunDate}
          setDate={setSunDate}
          minutes={shownMinutes}
          setMinutes={setMinutes}
          playing={playing}
          setPlaying={setPlaying}
          day={day}
          sun={sun}
          grid={viewGrid}
          spot={phone ? spotText : null}
          defaultLocation={isDefaultLocation(garden)}
        />
      )}
      {!phone && tool === 'sketch' && sketchBar}
      <div class="plan-body">
        <div class="plan-stage" onPointerDownCapture={(e) => !tapped && !(e.target as Element).closest('.plan-list-skip') && setTapped(true)}>
          {showPhoto && <SeasonPhoto month={photoMonth} sizes="100vw" class="plan-margin-photo" credit={false} />}
          {!empty && tapped && tool === 'select' && !prefs.seenTips && plants && <PlanTips phone={touchWords} simple={simple} done={() => prefsStore.set({ seenTips: true })} />}
          <div class="sheet">
            <PlanCanvas
              store={store}
              garden={garden}
              treePlant={(tree) => (plants ? treeAsPlant(tree, plants) : null)}
              look={prefs.look}
              mode={colourMode}
              tool={tool}
              // G with no plant chosen opens the plants in the dock.
              setTool={(t) => (t === 'plant' && !placing ? setDrawer('plants') : setTool(t))}
              selected={selected}
              setSelected={setSelected}
              selectedVertex={selectedVertex}
              setSelectedVertex={setSelectedVertex}
              readOnly={false}
              edit="all"
              locked={locked}
              snapOff={!prefs.snap}
              pillRef={pillRef}
              onPlaced={(id, at, world) => setPlaced({ id, at, world })}
              crosshair={phone}
              phone={phone}
              byHand={byHand}
              sketchPen={sketchPen}
              showSketches={prefs.sketches || tool === 'sketch'}
              depth={prefs.depth ?? prefs.look !== 'minimal'}
              simple={simple}
              apiRef={canvasApi}
              onDraftChange={setCorners}
              fitSignal={fitSignal}
              traceImage={traceImage}
              onCalibrate={(a, b) => {
                setCalibration([a, b]);
                setTool('select');
              }}
              plantOf={plantOf}
              findings={findings}
              focusFinding={focusFinding}
              placing={placing}
              onMessage={setMessage}
              shadows={shadows}
              sunGrid={lens === 'sun' ? (viewGrid ?? null) : null}
              sun={sun}
              time={time}
              month={shownMonth}
              focus={focus}
              onHoverPoint={lens === 'sun' ? setHoverPoint : undefined}
              onTap={setTapPoint}
              measuring={measuring}
              onMeasure={setMeasured}
            >
              <button type="button" class="btn plan-list-skip" onClick={() => setListing(true)}>
                List of beds and plants
              </button>
              <ActionPill
                pillRef={pillRef}
                target={tool === 'select' ? selected : null}
                garden={garden}
                store={store}
                plantOf={plantOf}
                locked={locked}
                more={() => (phone ? setSheetOpen(true) : document.querySelector<HTMLElement>('.inspector')?.focus())}
                plantHere={() => setDrawer('plants')}
                select={select}
                unlock={toggleLock}
                redrawBoundary={() => setTool('boundary')}
                mode={mode}
                tapped={tapPoint}
              />
              {placed && <FillPopover placed={placed} garden={garden} store={store} plantOf={plantOf} close={() => setPlaced(null)} />}
              {measuring && (
                <div class="measure-bar" role="status">
                  <span>
                    {measured.length === 2 ? (
                      <strong>{formatLength(distance(measured[0]!, measured[1]!))}</strong>
                    ) : measured.length === 1 ? (
                      touchWords ? 'Now tap where it ends.' : 'Now click where it ends.'
                    ) : touchWords ? (
                      'Tap where to measure from.'
                    ) : (
                      'Click where to measure from.'
                    )}
                  </span>
                  {measured.length === 2 && <span class="muted small">{touchWords ? 'Tap again to start a new one.' : 'Click again to start a new one.'}</span>}
                  <button type="button" class="btn btn-quiet" onClick={() => setMeasuring(false)}>
                    Done
                  </button>
                </div>
              )}
              {tool === 'select' && lens === 'none' && plants && (
                <PlanChips
                  garden={garden}
                  store={store}
                  plantOf={plantOf}
                  jobs={monthJobs}
                  canTick={when.slice(0, 7) === todayIso.slice(0, 7)}
                  gaps={gaps}
                  today={todayIso}
                  plant={(id) => startPlanting(id)}
                />
              )}
            </PlanCanvas>
            {focus && (
              <div class="lens-legend-wrap">
                <LensLegend kind={focus.kind} count={focus.ids.size} guessed={focusGuessed} live={!!weather} rain={focus.kind === 'water' ? (wetness(weather, when)?.rain3 ?? null) : null} />
              </div>
            )}
            {/* The two places people most often give up: nothing drawn, or beds and no plants, a minute on. */}
            <StuckNote
              class="plan-stuck"
              waiting={empty && tool === 'select'}
              {...stuck('plan-empty')}
              topic="drawing-the-plan"
              text="Getting the first beds down is the fiddly part. Here’s the quickest way in."
            />
            <StuckNote
              class="plan-stuck"
              {...stuck('plan-no-plants')}
              waiting={!empty && !growing && tool === 'select' && prefs.seenTips && !drawer && !sheetOpen}
              topic="adding-plants"
              text="The beds are ready for plants. Here’s how to put them in."
            />

            {empty && tool === 'select' && (
              <div class="plan-empty">
                <p class="plan-empty-title">Start your plan</p>
                <p>Say where you’re growing and it’s laid out for you. Or drag a raised bed, a pot or a lawn in from below{simple ? '.' : ', or draw your garden’s boundary to scale.'}</p>
                <div class="button-row">
                  <button type="button" class="btn btn-primary" onClick={() => setSettingUp(true)}>
                    Where are you growing?
                  </button>
                  <button type="button" class="btn" onClick={() => setDrawer('beds')}>
                    Beds and pots
                  </button>
                  {!simple && (
                    <button type="button" class="btn" onClick={() => setTool('boundary')}>
                      Draw the boundary
                    </button>
                  )}
                </div>
              </div>
            )}
            {!phone && (
              <p class={`plan-hint ${message ? 'plan-message' : ''}`} role="status">
                {message ??
                  (hoverHours !== null
                    ? `About ${formatHours(hoverHours)} of direct sun here on 15 ${MONTH_NAMES[sunDate.month - 1]}.`
                    : lens === 'shade'
                      ? `Shadows at ${clockText(shownMinutes)}. Drag the slider or press play to watch them move.`
                      : lens === 'sun'
                        ? `${touchWords ? 'Tap' : 'Point at'} the plan to see how many hours of sun each spot gets.`
                        : hintFor(tool, touchWords, byHand, sketchPen))}
                {/* While planting, the planting bar below offers it instead. */}
                {tool !== 'plant' && helpForMessage(message) && (
                  <>
                    {' '}
                    <HelpLink topic={helpForMessage(message)!}>How planting works</HelpLink>
                  </>
                )}
              </p>
            )}
          </div>
          {/* On a phone, one bar at a time under the plan: the year slider steps aside for a drawer, the details or planting. */}
          {(tool === 'select' || tool === 'plant') && !empty && !(phone && (!yearAsked || drawer || sheetOpen || calibration || tool === 'plant')) && (
            <YearScrubber
              today={todayIso}
              date={when}
              setDate={setWhen}
              playing={yearPlaying}
              setPlaying={setYearPlaying}
              phone={phone}
              compact={phone && (sunOn || !yearOpen)}
              {...(phone && !sunOn ? (yearOpen ? { fold: () => setYearOpen(false) } : { expand: () => setYearOpen(true) }) : {})}
            />
          )}
          {!phone && bottom}
        </div>
        {!phone && (
          <aside class="inspector" tabIndex={-1} aria-label="Details">
            {inspector}
          </aside>
        )}
      </div>
      {phone && bottom}
      {settingUp && <SpaceDialog make={(c, kit, bigger) => makeTheSpace(c.space, c.w, c.d, kit, c.sideReturn ?? null, bigger, c.border !== false)} close={() => setSettingUp(false)} plantOf={plants ? plantOf : null} />}
      {threeD && plants && (
        <Garden3D
          garden={garden}
          plantOf={plantOf}
          stageAt={stageAt}
          today={todayIso}
          date={when}
          setDate={setWhen}
          look={prefs.look}
          mode={colourMode}
          phone={phone}
          {...walkFromProps()}
          close={() => setThreeD(false)}
        />
      )}
      {listing && plants && <PlanList garden={garden} plantOf={plantOf} select={select} close={() => setListing(false)} />}
      {clearing && plants && <ClearBedsDialog garden={garden} store={store} plantOf={plantOf} close={() => setClearing(false)} />}
      {drafting && plants && <NextYearDialog garden={garden} store={store} plantOf={plantOf} close={() => setDrafting(false)} />}
      {shopping && plants && <ShoppingDialog garden={garden} store={store} plantOf={plantOf} feeding={prefs.feeding} close={() => setShopping(false)} />}
      {sharing && timelines && <ShareDialog garden={garden} plantOf={plantOf} ideaOf={ideaOf} timelines={timelines} date={when} look={prefs.look} mode={colourMode} close={() => setSharing(false)} />}
    </div>
  );
}

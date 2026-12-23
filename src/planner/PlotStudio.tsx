// Unified Plot Studio: the main #/garden editor running on one live 2.5D/3D
// warm architectural maquette scene (Isometric, Top-down orthographic, Walk).
//
// Direct editing on the ground plane:
//   - Tap to select any bed, pot, structure, tree, planting, or boundary
//   - Drag an already-selected item to move it with magnetic alignment guides
//   - Pull raised corner / radius / vertex / rotate handles
//   - Click inline edge dimensions to type exact sizes (m, cm, or ft/in)
//   - Drop plants, Shed trays, beds, pots, ground, trees and structures from the dock
//   - Calibrate and move an optional ground-plane trace photo

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { nextStage, setStage, stageLabel } from '../lifecycle/stages';
import { plantOutTray, trayFrom } from '../lifecycle/shed';
import {
  deleteFeatures,
  duplicateFeature,
  featureLabel,
  freshTarget,
  isGround,
  isSetGround,
  materialPatch,
  rotateFeature,
  updateFeature,
  type Target,
} from '../model/features';
import { makeSpace, spaceInfo, type SideReturn } from '../model/spaces';
import { updateGarden, type Store } from '../model/store';
import { MATERIALS, type Garden, type Material, type Plant, type Point } from '../model/types';
import { defaultFill, fillPlanting } from '../planting/fill';
import { applyKit, type Kit } from '../planting/kits';
import { addPlanting, deletePlanting, makePlanting, spacingStyle } from '../planting/place';
import type { Finding } from '../planting/rules';
import { isSupport } from '../planting/supports';
import { fileSafe } from '../share/poster';
import { listGardens, openTraceKey } from '../storage/gardens';
import { loadBlob } from '../storage/idb';
import { hoursAt } from '../sun/hours';
import { sunDay, ukClock } from '../sun/position';
import { centroid } from '../geometry/polygon';
import { BedFocus } from './BedFocus';
import { stripTimelinesForBed } from './relay';
import { reflowBedPlantings, zoneCornersWorld } from './zones';
import { resolveMode } from '../theme/apply';
import type { Prefs, PrefsStore } from '../theme/prefs';
import { buildScene } from '../three/scene';
import type { WalkSpot } from '../three/walk';
import { useApp } from '../ui/appContext';
import { Dock, type Drawer } from '../ui/Dock';
import { FillPopover, type Placed } from '../ui/FillPopover';
import { HelpButton } from '../ui/HelpLink';
import { GardenName } from '../ui/HomeCards';
import { touchScreen, useIsPhone } from '../ui/hooks';
import { Icon, type IconName } from '../ui/icons';
import { Inspector } from '../ui/Inspector';
import { lazyView } from '../ui/lazyView';
import { MoreMenu } from '../ui/MoreMenu';
import { PhoneSheet } from '../ui/PhoneSheet';
import { deletedMessage, PLANT_DRAG_TYPE, STICKER_DRAG_TYPE, TRAY_DRAG_TYPE, type PlanIntent, type Tool } from '../ui/planTypes';
import { SettingsButton } from '../ui/SettingsButton';
import { canShareFiles, download } from '../ui/ShareDialog';
import { clockText } from '../ui/SunBar';
import { useChecks } from '../ui/useChecks';
import { usePlants } from '../ui/usePlants';
import { useSunHours } from '../ui/useSunHours';
import { useWeatherNow } from '../ui/useWeather';
import { yearScene } from '../ui/yearScene';
import { YearScrubber } from '../ui/YearScrubber';
import { timeline } from '../lifecycle/projection';
import { BoundaryDialog } from './BoundaryDialog';
import {
  applyDimensionEdit,
  applyHandleDrag,
  dimensionsFor,
  dropStickerInGarden,
  handlesFor,
  moveTarget,
  moveTrace,
  snapMove,
  type EdgeDimension,
  type GuideLine,
  type Handle,
} from './edit';
import type { CameraMode, PlannerEngine } from './engine';
import { InlineDimensions } from './InlineDimensions';

const PlanList = lazyView(() => import('../ui/PlanList').then((m) => m.PlanList));
const ClearBedsDialog = lazyView(() => import('../ui/ClearBeds').then((m) => m.ClearBedsDialog));
const NextYearDialog = lazyView(() => import('../ui/NextYear').then((m) => m.NextYearDialog));
const ShoppingDialog = lazyView(() => import('../ui/Shopping').then((m) => m.ShoppingDialog));
const SpaceDialog = lazyView(() => import('../ui/SpacePicker').then((m) => m.SpaceDialog));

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

const pad2 = (n: number) => String(n).padStart(2, '0');
const isoOf = (y: number, m: number, d: number) => `${y}-${pad2(m)}-${pad2(d)}`;
const minutesOf = (d: Date | null, fallback: number) => {
  if (!d) return fallback;
  const c = ukClock(d);
  return c.hour * 60 + c.minute;
};

const MODES: { id: CameraMode; label: string }[] = [
  { id: 'iso', label: 'Isometric' },
  { id: 'top', label: 'Top-down' },
  { id: 'walk', label: 'Walk' },
];

const EDGING_LABEL = { timber: 'Timber', brick: 'Brick', stone: 'Stone' } as const;

function canDrawWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

function ThumbPad({ move }: { move: (forward: number, strafe: number) => void }) {
  const [knob, setKnob] = useState<[number, number]>([0, 0]);
  const centre = useRef<[number, number] | null>(null);
  const R = 44;
  const at = (e: PointerEvent) => {
    const c = centre.current;
    if (!c) return;
    let [dx, dy] = [e.clientX - c[0], e.clientY - c[1]];
    const d = Math.hypot(dx, dy);
    if (d > R) [dx, dy] = [(dx / d) * R, (dy / d) * R];
    setKnob([dx, dy]);
    const k = (v: number) => (Math.abs(v) < R * 0.15 ? 0 : v / R);
    move(-k(dy), k(dx));
  };
  const end = () => {
    centre.current = null;
    setKnob([0, 0]);
    move(0, 0);
  };
  return (
    <div
      class="thumb-pad"
      role="img"
      aria-label="Walking pad: push up to walk on"
      onPointerDown={(e) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        centre.current = [r.left + r.width / 2, r.top + r.height / 2];
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        at(e);
      }}
      onPointerMove={at}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <span class="thumb-knob" style={{ transform: `translate(${knob[0]}px, ${knob[1]}px)` }} />
    </div>
  );
}

type DragState =
  | { kind: 'move'; target: Target; startMm: Point; startGarden: Garden; moved: boolean }
  | { kind: 'handle'; target: Target; handle: Handle; startGarden: Garden; moved: boolean }
  | { kind: 'trace'; startMm: Point; startTrace: NonNullable<Garden['trace']>; moved: boolean }
  | { kind: 'look'; lastX: number; lastY: number; startX: number; startY: number; moved: boolean };

export function PlotStudio({ store, garden, userPlants, prefs, prefsStore, intent = null, clearIntent, now = new Date() }: Props) {
  const app = useApp();
  const phone = useIsPhone();
  const touchWords = phone || touchScreen();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<PlannerEngine | null>(null);

  const [status, setStatus] = useState<'loading' | 'ready' | 'none' | 'failed'>(() => (canDrawWebGL() ? 'loading' : 'none'));
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const [cameraMode, setCameraMode] = useState<CameraMode>('iso');
  const [projTick, setProjTick] = useState(0);
  const projRaf = useRef(0);

  const [selected, setSelected] = useState<Target | null>(null);
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const [placingPlantId, setPlacingPlantId] = useState<string | null>(null);
  const [placingTrayId, setPlacingTrayId] = useState<string | null>(null);
  const [placed, setPlaced] = useState<Placed | null>(null);

  const [toolMode, setToolMode] = useState<'select' | 'calibrate' | 'trace'>('select');
  const [calDraft, setCalDraft] = useState<Point[]>([]);
  const [calibration, setCalibration] = useState<[Point, Point] | null>(null);
  const [traceImage, setTraceImage] = useState<HTMLImageElement | null>(null);

  const [sunBarOpen, setSunBarOpen] = useState(false);
  const [sunHoursOn, setSunHoursOn] = useState(false);
  const [minutes, setMinutes] = useState(() => {
    const c = ukClock(now);
    return c.hour * 60 + c.minute;
  });
  const [sunPlaying, setSunPlaying] = useState(false);
  const clock = ukClock(now);
  const todayIso = isoOf(clock.year, clock.month, clock.day);
  const [when, setWhen] = useState(todayIso);
  const [yearPlaying, setYearPlaying] = useState(false);
  const [yearOpen, setYearOpen] = useState(false);

  const [colourMode, setColourMode] = useState(() => resolveMode(prefs, matchMedia('(prefers-color-scheme: dark)').matches));
  const [focusFinding, setFocusFinding] = useState<string | null>(null);
  const [focusedBedId, setFocusedBedId] = useState<string | null>(null);
  const [activeStrip, setActiveStrip] = useState<number | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [listing, setListing] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [shopping, setShopping] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const [editingBoundary, setEditingBoundary] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [label, setLabel] = useState<{ text: string; x: number; y: number } | null>(null);

  const [previewGarden, setPreviewGarden] = useState<Garden | null>(null);
  const [guides, setGuides] = useState<GuideLine[]>([]);
  const dragRef = useRef<DragState | null>(null);
  const lastTapRef = useRef<{ t: number; x: number; y: number } | null>(null);
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const keysRef = useRef(new Set<string>());

  const activeGarden = previewGarden ?? garden;
  const locked = prefs.layoutLocked;
  const empty = garden.boundary.length === 0 && garden.features.length === 0;
  const growing = garden.plantings.some((p) => !p.removedOn);
  const month = now.getMonth() + 1;

  const { plants, plantOf } = usePlants(userPlants, spacingStyle(garden));
  const plantById = useMemo(() => new Map((plants ?? []).map((p) => [p.id, p])), [plants]);
  const ideaOf = (id: string) => plantById.get(id) ?? null;
  const { weather } = useWeatherNow();

  const timelines = useMemo(
    () => (plants ? new Map(activeGarden.plantings.map((pl) => [pl.id, timeline(plantOf(pl.plantId), pl, activeGarden, todayIso, weather)])) : null),
    [activeGarden, plants, plantOf, todayIso, weather],
  );
  const year = useMemo(
    () => (timelines ? yearScene(activeGarden, plantOf, timelines, when, ideaOf) : null),
    [activeGarden, plantOf, timelines, when, plantById],
  );
  const stageAt = year?.stageAt ?? null;
  const shownMonth = Number(when.slice(5, 7));

  const day = useMemo(
    () => sunDay(Number(when.slice(0, 4)), shownMonth, Number(when.slice(8, 10)), activeGarden.latitude, activeGarden.longitude),
    [when, shownMonth, activeGarden.latitude, activeGarden.longitude],
  );
  const rise = minutesOf(day.sunrise, 6 * 60);
  const set = minutesOf(day.sunset, 20 * 60);
  const shownMinutes = Math.min(set - 10, Math.max(rise + 10, minutes));

  const scene = useMemo(
    () => buildScene({ garden: activeGarden, plantOf, ...(stageAt ? { stageOf: stageAt } : {}), date: when, minutes: shownMinutes }),
    [activeGarden, plantOf, stageAt, when, shownMinutes],
  );

  const findings: Finding[] = useChecks(garden, plantOf, plants, 30);
  const warnings = findings.filter((f) => f.level === 'warn').length;
  const juneGrid = useSunHours(garden, 6, clock.year, (growing || sunHoursOn) && !!plants);
  const activeSunGrid = useSunHours(garden, shownMonth, Number(when.slice(0, 4)), sunHoursOn && !!plants);

  const focusedBed = useMemo(
    () => (focusedBedId ? activeGarden.features.find((f) => f.id === focusedBedId) ?? null : null),
    [focusedBedId, activeGarden.features],
  );
  const focusedLanes = useMemo(
    () => (focusedBed && plants ? stripTimelinesForBed(activeGarden, focusedBed, plantOf, todayIso, Number(when.slice(0, 4)), weather) : []),
    [focusedBed, activeGarden, plants, plantOf, todayIso, when, weather],
  );
  const focusedSunHours = useMemo(() => {
    if (!focusedBed || !juneGrid) return null;
    const mid = focusedBed.circle?.centre ?? (focusedBed.footprint.length ? centroid(focusedBed.footprint) : null);
    return mid ? hoursAt(juneGrid, mid) : null;
  }, [focusedBed, juneGrid]);

  const handles = useMemo(
    () => (cameraMode === 'walk' || locked || toolMode !== 'select' || placingPlantId ? [] : handlesFor(activeGarden, selected)),
    [activeGarden, selected, cameraMode, locked, toolMode, placingPlantId],
  );
  const dimensions = useMemo(
    () => (cameraMode === 'walk' || locked || toolMode !== 'select' || placingPlantId || dragRef.current ? [] : dimensionsFor(activeGarden, selected)),
    [activeGarden, selected, cameraMode, locked, toolMode, placingPlantId, previewGarden],
  );

  // Follow device light/dark changes
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const on = () => setColourMode(resolveMode(prefs, mq.matches));
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [prefs.mode]);

  // Clear transient toast messages
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(t);
  }, [message]);

  useEffect(() => {
    if (!label) return;
    const t = setTimeout(() => setLabel(null), 3000);
    return () => clearTimeout(t);
  }, [label]);

  // Clear selection if item vanished
  useEffect(() => {
    if (selected?.type === 'feature' && !garden.features.some((f) => f.id === selected.id)) setSelected(null);
    if (selected?.type === 'planting' && !garden.plantings.some((p) => p.id === selected.id)) setSelected(null);
  }, [garden, selected]);

  // Load trace photo from IndexedDB when configured
  const hasTrace = !!garden.trace;
  const traceKey = hasTrace ? openTraceKey() : '';
  useEffect(() => {
    if (!hasTrace) {
      setTraceImage(null);
      return;
    }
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

  // Dynamically load Three.js and initialize PlannerEngine
  useEffect(() => {
    if (status === 'none') return;
    let gone = false;
    let ro: ResizeObserver | null = null;
    import('./engine')
      .then(({ PlannerEngine }) => {
        if (gone || !canvasRef.current || !stageRef.current) return;
        const eng = new PlannerEngine(canvasRef.current, { phone });
        engineRef.current = eng;
        eng.setOnCameraChange(() => {
          if (!projRaf.current) {
            projRaf.current = requestAnimationFrame(() => {
              projRaf.current = 0;
              setProjTick((t) => (t + 1) % 100000);
            });
          }
        });
        const fit = () => {
          if (!stageRef.current) return;
          const w = stageRef.current.clientWidth;
          const h = stageRef.current.clientHeight;
          setStageSize({ w, h });
          eng.resize(w, h);
        };
        fit();
        ro = new ResizeObserver(fit);
        ro.observe(stageRef.current);
        setStatus('ready');
      })
      .catch(() => !gone && setStatus('failed'));
    return () => {
      gone = true;
      ro?.disconnect();
      cancelAnimationFrame(projRaf.current);
      projRaf.current = 0;
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  // Push scene updates to WebGL engine
  useEffect(() => {
    if (status === 'ready') engineRef.current?.show(scene, { look: prefs.look, mode: colourMode }, activeGarden);
  }, [status, scene, prefs.look, colourMode, activeGarden]);

  useEffect(() => {
    if (status === 'ready') {
      engineRef.current?.setSelectionOverlay(activeGarden, selected, handles, guides, { locked, touch: touchWords });
    }
  }, [status, activeGarden, selected, handles, guides, locked, touchWords, cameraMode]);

  useEffect(() => {
    if (status === 'ready') {
      engineRef.current?.setTrace(traceImage, activeGarden.trace ?? null, toolMode === 'calibrate' ? calDraft : calibration ?? []);
    }
  }, [status, traceImage, activeGarden.trace, toolMode, calDraft, calibration]);

  useEffect(() => {
    if (status === 'ready') {
      engineRef.current?.setSunGrid(sunHoursOn ? activeSunGrid ?? null : null);
    }
  }, [status, sunHoursOn, activeSunGrid]);

  useEffect(() => {
    if (status !== 'ready') return;
    if (!focusedBed || !focusedLanes.length) {
      engineRef.current?.setBedZonesOverlay(null, []);
      return;
    }
    const zones = focusedLanes
      .map((lane) => {
        const corners = zoneCornersWorld(focusedBed, lane.zone);
        return corners
          ? { index: lane.index, corners, occupied: lane.spans.length > 0, active: activeStrip === lane.index }
          : null;
      })
      .filter((z): z is NonNullable<typeof z> => !!z);
    engineRef.current?.setBedZonesOverlay(focusedBed, zones);
  }, [status, focusedBed, focusedLanes, activeStrip, cameraMode]);

  useEffect(() => {
    if (focusedBedId && !garden.features.some((f) => f.id === focusedBedId)) {
      setFocusedBedId(null);
      setActiveStrip(null);
    }
  }, [garden.features, focusedBedId]);

  // Sun playback loop
  useEffect(() => {
    if (!sunPlaying) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t = setInterval(() => {
      setMinutes((m) => (m + (reduced ? 30 : 12) > set || m < rise ? rise : m + (reduced ? 30 : 12)));
    }, reduced ? 700 : 120);
    return () => clearInterval(t);
  }, [sunPlaying, rise, set]);

  // Walk keyboard controls
  const walking = cameraMode === 'walk';
  useEffect(() => {
    if (!walking) return;
    const held = keysRef.current;
    const apply = () => {
      const on = (...k: string[]) => k.some((x) => held.has(x));
      const forward = (on('w', 'arrowup') ? 1 : 0) - (on('s', 'arrowdown') ? 1 : 0);
      const strafe = (on('d') ? 1 : 0) - (on('a') ? 1 : 0);
      const turn = (on('arrowright', 'e') ? 1 : 0) - (on('arrowleft', 'q') ? 1 : 0);
      engineRef.current?.setMove(forward, strafe, turn);
    };
    const walkKeys = ['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'];
    const onDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (!walkKeys.includes(k) || (e.target as HTMLElement).closest?.('input, select, textarea')) return;
      e.preventDefault();
      held.add(k);
      apply();
    };
    const onUp = (e: KeyboardEvent) => {
      held.delete(e.key.toLowerCase());
      apply();
    };
    const onBlur = () => {
      held.clear();
      apply();
    };
    addEventListener('keydown', onDown);
    addEventListener('keyup', onUp);
    addEventListener('blur', onBlur);
    return () => {
      removeEventListener('keydown', onDown);
      removeEventListener('keyup', onUp);
      removeEventListener('blur', onBlur);
      held.clear();
    };
  }, [walking]);

  const walkFromProps = () => {
    const { gardens, hidden, open } = listGardens();
    if (!open) return { walkFrom: null, setWalkFrom: () => {} };
    const known = new Set([...gardens, ...hidden].map((e) => e.id));
    const others = Object.fromEntries(Object.entries(prefs.walkFrom).filter(([id]) => id !== open && known.has(id)));
    return {
      walkFrom: prefs.walkFrom[open] ?? null,
      setWalkFrom: (spot: WalkSpot | null) => prefsStore.set({ walkFrom: spot ? { ...others, [open]: { at: spot.at, heading: spot.heading } } : others }),
    };
  };
  const { walkFrom, setWalkFrom } = walkFromProps();

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      const k = e.key.toLowerCase();
      if (e.key === 'Escape') {
        if (placingPlantId) {
          setPlacingPlantId(null);
          setPlacingTrayId(null);
        } else if (focusedBedId) {
          setFocusedBedId(null);
          setActiveStrip(null);
        } else if (toolMode !== 'select') {
          setToolMode('select');
          setCalDraft([]);
        } else if (selected) {
          setSelected(null);
        }
        return;
      }
      if (k === '0' && !e.ctrlKey && !e.metaKey) {
        engineRef.current?.fitGarden(walkFrom);
        return;
      }
      if (k === 's' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        setSunBarOpen((o) => !o);
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected && !locked && cameraMode !== 'walk') {
        if (selected.type === 'feature') {
          const f = garden.features.find((x) => x.id === selected.id);
          if (!f) return;
          const msg = deletedMessage(garden, f);
          store.apply(updateGarden((g) => deleteFeatures(g, [selected.id])));
          setSelected(null);
          app.notify(msg, { undo: true });
        } else if (selected.type === 'planting') {
          const pl = garden.plantings.find((p) => p.id === selected.id);
          if (pl) {
            store.apply(updateGarden((g) => deletePlanting(g, pl.id)));
            setSelected(null);
            app.notify(`Removed ${plantOf(pl.plantId).commonName.toLowerCase()}.`, { undo: true });
          }
        }
        return;
      }
      if (!walking && selected && !locked && ['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
        e.preventDefault();
        const stepMm = e.shiftKey ? 250 : 50;
        const dx = k === 'arrowright' ? stepMm : k === 'arrowleft' ? -stepMm : 0;
        const dy = k === 'arrowup' ? stepMm : k === 'arrowdown' ? -stepMm : 0;
        store.apply(updateGarden((g) => moveTarget(g, selected, dx, dy)));
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [placingPlantId, toolMode, selected, locked, cameraMode, garden, plantOf, walking, walkFrom]);

  // Handle cross-screen intents (from Search, Plant card, Shed, Today)
  useEffect(() => {
    if (!intent) return;
    if ((intent.kind === 'plant' || intent.kind === 'tray') && !plants) return;
    if (intent.kind === '3d') switchMode('iso');
    else if (intent.kind === 'fit') engineRef.current?.fitGarden(walkFrom);
    else if (intent.kind === 'setup') setSettingUp(true);
    else if (intent.kind === 'clear') setClearing(true);
    else if (intent.kind === 'lens') {
      if (intent.lens === 'sun') {
        setSunHoursOn(true);
        setSunBarOpen(true);
      } else if (intent.lens === 'shade') {
        setSunHoursOn(false);
        setSunBarOpen(true);
      } else {
        setSunHoursOn(false);
        setSunBarOpen(false);
      }
    } else if (intent.kind === 'sticker') {
      dropSticker(intent.id);
    } else if (intent.kind === 'plant') {
      setPlacingPlantId(intent.id);
      setPlacingTrayId(null);
      setMessage(`Tap a bed, pot or lawn to place ${plantOf(intent.id).commonName.toLowerCase()}.`);
    } else if (intent.kind === 'tray') {
      const tr = garden.trays?.find((x) => x.id === intent.trayId);
      if (tr) {
        setPlacingPlantId(tr.plantId);
        setPlacingTrayId(tr.id);
        setMessage(`Planting out ${tr.count} ${plantOf(tr.plantId).commonName.toLowerCase()} ${trayFrom(garden, tr.id)}: tap the bed they go in.`);
      }
    } else if (intent.kind === 'select') {
      setSelected(intent.target);
      const pts = pointsForTarget(garden, intent.target);
      if (pts.length) setTimeout(() => engineRef.current?.focusPoints(pts), 80);
    }
    clearIntent?.();
  }, [intent, plants]);

  const switchMode = (next: CameraMode) => {
    setCameraMode(next);
    setLabel(null);
    engineRef.current?.setCameraMode(next, walkFrom);
  };

  const toggleLock = () => {
    prefsStore.set({ layoutLocked: !locked });
    setMessage(locked ? 'Layout unlocked: beds and paths can be moved and resized.' : 'Layout locked: beds and paths stay put.');
  };

  const toggleSnap = () => {
    prefsStore.set({ snap: !prefs.snap });
    app.notify(prefs.snap ? 'Snapping off: things go where you put them.' : 'Snapping on: edges and corners align automatically.');
  };

  const dropSticker = (id: string, atMm?: Point) => {
    const centre = atMm ?? engineRef.current?.viewCenterMm() ?? [3000, 3000];
    const res = dropStickerInGarden(garden, id, centre, prefs.snap);
    if (!res) return;
    store.apply(updateGarden(() => res.garden));
    setSelected(res.target);
    app.notify(`${res.label} added.`, { undo: true });
    if (empty) setTimeout(() => engineRef.current?.fitGarden(walkFrom), 100);
  };

  const placePlantAt = (id: string, worldMm: Point, screenAt: Point, trayId: string | null = null) => {
    if (!plants) return;
    const plant = plantOf(id);
    // Find the smallest container or surface containing the drop point
    const containers = garden.features
      .filter((f) => f.kind === 'bed' || f.kind === 'pot' || f.kind === 'planter' || f.kind === 'surface')
      .filter((f) => f.footprint.length >= 3 && pointInsideFeature(worldMm, f));
    const bed = containers.sort((a, b) => (a.kind === 'surface' ? 1 : 0) - (b.kind === 'surface' ? 1 : 0))[0];
    if (!bed) {
      setMessage('Tap inside a bed, pot, planter or patch of soil to plant there.');
      return;
    }
    const fill = defaultFill(plant, bed);
    const shape = fillPlanting(plant, bed, fill, worldMm);
    const pl = makePlanting(plant, bed.id, shape.layout ?? 'single', [shape.x, shape.y], shape.endPoint);
    const finalPl = shape.count ? { ...pl, count: shape.count } : pl;
    if (trayId) {
      const tr = garden.trays?.find((t) => t.id === trayId);
      if (tr) {
        store.apply(updateGarden((g) => plantOutTray(g, tr.id, finalPl, todayIso)));
        setSelected({ type: 'planting', id: finalPl.id });
        setPlacingPlantId(null);
        setPlacingTrayId(null);
        app.notify(`${plant.commonName} planted out.`, { undo: true });
        return;
      }
    }
    store.apply(updateGarden((g) => addPlanting(g, finalPl)));
    setSelected({ type: 'planting', id: finalPl.id });
    setPlaced({ id: finalPl.id, at: screenAt, world: worldMm });
    setPlacingPlantId(null);
    app.notify(`${plant.commonName} added to ${featureLabel(bed)}.`, { undo: true });
  };

  // Pointer handlers for direct editing, handles, trace calibration, walk, and selection
  const onPointerDown = (e: PointerEvent) => {
    const eng = engineRef.current;
    if (!eng || status !== 'ready') return;
    pointerDownRef.current = { x: e.clientX, y: e.clientY };

    if (walking) {
      dragRef.current = { kind: 'look', lastX: e.clientX, lastY: e.clientY, startX: e.clientX, startY: e.clientY, moved: false };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }

    if (toolMode === 'trace' && garden.trace) {
      const mm = eng.screenToGroundMm(e.clientX, e.clientY, 0);
      if (mm) {
        dragRef.current = { kind: 'trace', startMm: mm, startTrace: garden.trace, moved: false };
        eng.setInteractionLocked(true);
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }
      return;
    }

    if (toolMode === 'calibrate' || placingPlantId) return;

    // 1. Check handles first (resize / vertex / rotate)
    if (!locked && selected) {
      const handle = eng.pickHandle(e.clientX, e.clientY);
      if (handle) {
        dragRef.current = { kind: 'handle', target: selected, handle, startGarden: garden, moved: false };
        eng.setInteractionLocked(true);
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        return;
      }
    }

    // 2. If clicking on an ALREADY-selected feature (unlocked), drag it on the ground plane
    if (!locked && selected?.type === 'feature') {
      const f = garden.features.find((x) => x.id === selected.id);
      if (f && !isSetGround(f, selected)) {
        const hit = eng.pickTarget(e.clientX, e.clientY);
        if (hit?.kind === 'feature' && hit.id === selected.id) {
          const mm = eng.screenToGroundMm(e.clientX, e.clientY, 0);
          if (mm) {
            dragRef.current = { kind: 'move', target: selected, startMm: mm, startGarden: garden, moved: false };
            eng.setInteractionLocked(true);
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          }
        }
      }
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    const d = dragRef.current;
    const eng = engineRef.current;
    if (!d || !eng) return;

    if (d.kind === 'look') {
      if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 6) d.moved = true;
      if (d.moved) eng.look(e.clientX - d.lastX, e.clientY - d.lastY);
      d.lastX = e.clientX;
      d.lastY = e.clientY;
      return;
    }

    const mm = eng.screenToGroundMm(e.clientX, e.clientY, 0);
    if (!mm) return;
    const startP = pointerDownRef.current;
    if (!d.moved && startP && Math.hypot(e.clientX - startP.x, e.clientY - startP.y) < (touchWords ? 8 : 3)) return;
    d.moved = true;

    if (d.kind === 'trace') {
      const nextTrace = moveTrace(d.startTrace, mm[0] - d.startMm[0], mm[1] - d.startMm[1]);
      setPreviewGarden({ ...garden, trace: nextTrace });
      return;
    }

    if (d.kind === 'move') {
      const snapped = snapMove(d.startGarden, d.target, mm[0] - d.startMm[0], mm[1] - d.startMm[1], {
        snap: prefs.snap && !e.altKey,
      });
      setGuides(snapped.guides);
      setPreviewGarden(moveTarget(d.startGarden, d.target, snapped.dx, snapped.dy));
      return;
    }

    if (d.kind === 'handle') {
      setGuides([]);
      setPreviewGarden(
        applyHandleDrag(d.startGarden, d.target, d.handle, mm, {
          snap: prefs.snap && !e.altKey,
          freeAngle: e.altKey,
        }),
      );
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    const d = dragRef.current;
    const down = pointerDownRef.current;
    const eng = engineRef.current;
    dragRef.current = null;
    pointerDownRef.current = null;

    if (!eng) return;

    if (d) {
      if (d.kind !== 'look') eng.setInteractionLocked(false);
      if (d.moved && previewGarden && d.kind !== 'look') {
        const finalG =
          d.kind === 'handle' && d.target.type === 'feature'
            ? reflowBedPlantings(previewGarden, d.target.id, plantOf)
            : previewGarden;
        setPreviewGarden(null);
        setGuides([]);
        store.apply(updateGarden(() => finalG));
        return;
      }
      setPreviewGarden(null);
      setGuides([]);
      if (d.moved) return;
    }

    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > (touchWords ? 10 : 6)) return;

    if (walking) {
      const text = eng.walkTap(e.clientX, e.clientY);
      const r = stageRef.current?.getBoundingClientRect();
      if (text && r) setLabel({ text, x: e.clientX - r.left, y: e.clientY - r.top });
      return;
    }

    if (toolMode === 'calibrate') {
      const mm = eng.screenToGroundMm(e.clientX, e.clientY, 0);
      if (!mm) return;
      const next = [...calDraft, mm];
      if (next.length >= 2) {
        setCalibration([next[0]!, next[1]!]);
        setCalDraft([]);
        setToolMode('select');
        if (phone) setSheetOpen(true);
      } else {
        setCalDraft(next);
      }
      return;
    }

    if (placingPlantId) {
      const mm = eng.screenToGroundMm(e.clientX, e.clientY, 0);
      const r = stageRef.current?.getBoundingClientRect();
      if (mm && r) placePlantAt(placingPlantId, mm, [e.clientX - r.left, e.clientY - r.top], placingTrayId);
      return;
    }

    // Double-tap / double-click glides to point
    const nowMs = performance.now();
    const last = lastTapRef.current;
    lastTapRef.current = { t: nowMs, x: e.clientX, y: e.clientY };
    if (last && nowMs - last.t < 340 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 24) {
      lastTapRef.current = null;
      eng.goTo(e.clientX, e.clientY);
      return;
    }

    // Single tap selects feature, planting, tree, or clears selection
    const hit = eng.pickTarget(e.clientX, e.clientY);
    if (!hit || hit.kind === 'ground') {
      setSelected(null);
      return;
    }
    if (hit.kind === 'planting' && hit.plantingId) {
      setSelected({ type: 'planting', id: hit.plantingId });
      return;
    }
    if (hit.kind === 'feature' && hit.id) {
      const feat = garden.features.find((f) => f.id === hit.id);
      if (feat && isGround(feat)) {
        // Select ground surfaces unlocked only if nothing else was picked
        setSelected(selected?.type === 'feature' && selected.id === feat.id ? freshTarget(feat) : { type: 'feature', id: feat.id, open: true });
      } else {
        setSelected({ type: 'feature', id: hit.id });
      }
      return;
    }
    if (hit.kind === 'tree' && hit.id) {
      if (garden.features.some((f) => f.id === hit.id)) setSelected({ type: 'feature', id: hit.id });
      else setSelected({ type: 'planting', id: hit.id });
    }
  };

  // Drag-and-drop from the Dock onto the 3D scene
  const onDragOver = (e: DragEvent) => {
    const types = e.dataTransfer?.types ?? [];
    if (types.includes(STICKER_DRAG_TYPE) || types.includes(PLANT_DRAG_TYPE) || types.includes(TRAY_DRAG_TYPE)) {
      e.preventDefault();
    }
  };

  const onDrop = (e: DragEvent) => {
    const eng = engineRef.current;
    if (!eng || !e.dataTransfer) return;
    const mm = eng.screenToGroundMm(e.clientX, e.clientY, 0);
    if (!mm) return;
    const stickerId = e.dataTransfer.getData(STICKER_DRAG_TYPE);
    if (stickerId) {
      e.preventDefault();
      dropSticker(stickerId, mm);
      return;
    }
    const trayId = e.dataTransfer.getData(TRAY_DRAG_TYPE);
    if (trayId) {
      const tr = garden.trays?.find((t) => t.id === trayId);
      const r = stageRef.current?.getBoundingClientRect();
      if (tr && r) {
        e.preventDefault();
        placePlantAt(tr.plantId, mm, [e.clientX - r.left, e.clientY - r.top], tr.id);
      }
      return;
    }
    const plantId = e.dataTransfer.getData(PLANT_DRAG_TYPE);
    if (plantId) {
      const r = stageRef.current?.getBoundingClientRect();
      if (r) {
        e.preventDefault();
        placePlantAt(plantId, mm, [e.clientX - r.left, e.clientY - r.top]);
      }
    }
  };

  const handleDimCommit = (dim: EdgeDimension, text: string): string | null => {
    if (!selected) return 'Select something first.';
    const next = applyDimensionEdit(garden, selected, dim, text);
    if (!next) return 'Enter a valid size.';
    const finalG = selected.type === 'feature' ? reflowBedPlantings(next, selected.id, plantOf) : next;
    store.apply(updateGarden(() => finalG));
    return null;
  };

  const sharePicture = async () => {
    setYearPlaying(false);
    const blob = await engineRef.current?.picture();
    if (!blob) return setMessage('The picture could not be made.');
    const file = new File([blob], `${fileSafe(`${garden.name} plan`)}.png`, { type: 'image/png' });
    if (canShareFiles('image/png')) {
      try {
        await navigator.share({ files: [file], title: garden.name });
        return;
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
      }
    }
    download(file);
    app.notify('Picture saved.');
  };

  const makeTheSpace = (space: Parameters<typeof makeSpace>[1], w: number, d: number, kit: Kit | null = null, side: SideReturn | null = null, bigger = false, border = true) => {
    store.apply(
      updateGarden((g) => (kit ? applyKit(makeSpace(g, space, w, d, side, { border }), kit, (id) => plantById.get(id) ?? null, todayIso, bigger) : makeSpace(g, space, w, d, side, { border }))),
    );
    setTimeout(() => engineRef.current?.fitGarden(walkFrom), 100);
    setMessage(kit ? `${kit.title} is planted and ready.` : `Your ${spaceInfo(space).label.toLowerCase()} is laid out. Drop plants from below.`);
  };

  const selectedFeature = selected?.type === 'feature' ? garden.features.find((f) => f.id === selected.id) : undefined;
  const selectedPlanting = selected?.type === 'planting' ? garden.plantings.find((p) => p.id === selected.id) : undefined;
  const selectedPlant = selectedPlanting ? plantOf(selectedPlanting.plantId) : undefined;
  const nextForSelected = selectedPlanting && selectedPlant ? nextStage(selectedPlant, selectedPlanting) : null;

  const inspector = (
    <Inspector
      store={store}
      garden={garden}
      sunLens={sunBarOpen || sunHoursOn}
      locked={locked}
      selected={selected}
      setSelected={setSelected}
      setTool={(t: Tool) => {
        if (t === 'calibrate' || t === 'trace') {
          setToolMode(t);
          setCalDraft([]);
          setSheetOpen(false);
        } else {
          setToolMode('select');
          setSheetOpen(false);
        }
      }}
      calibration={calibration}
      clearCalibration={() => setCalibration(null)}
      plantOf={plantOf}
      findings={findings}
      focusFinding={focusFinding}
      setFocusFinding={setFocusFinding}
      onPickFinding={(f) => {
        const pts = garden.plantings.filter((p) => f.plantingIds.includes(p.id)).flatMap((p): Point[] => [[p.x, p.y], ...(p.endPoint ? [p.endPoint] : [])]);
        const targetPts = pts.length ? pts : garden.features.filter((x) => f.featureIds.includes(x.id)).flatMap((x) => x.footprint);
        if (targetPts.length) engineRef.current?.focusPoints(targetPts);
        if (phone) setSheetOpen(false);
      }}
      startPlanting={() => {
        setDrawer('plants');
        setSheetOpen(false);
      }}
      sunJune={sunHoursOn && activeSunGrid ? activeSunGrid : (juneGrid ?? null)}
      zoomTo={(pts) => {
        engineRef.current?.focusPoints(pts);
        if (phone) setSheetOpen(false);
      }}
    />
  );

  const focusBed = (bedId: string) => {
    const bed = garden.features.find((f) => f.id === bedId);
    if (!bed) return;
    setFocusedBedId(bedId);
    setActiveStrip(null);
    setSelected({ type: 'feature', id: bedId });
    engineRef.current?.focusPoints(bed.footprint);
    if (phone) setSheetOpen(true);
  };

  const sidePanel =
    focusedBed && plants ? (
      <BedFocus
        garden={garden}
        bed={focusedBed}
        lanes={focusedLanes}
        allPlants={plants}
        plantOf={plantOf}
        todayIso={todayIso}
        sunHoursJune={focusedSunHours}
        weather={weather}
        activeStrip={activeStrip}
        setActiveStrip={setActiveStrip}
        onSelectPlanting={(id) => {
          setSelected({ type: 'planting', id });
          setFocusedBedId(null);
          setActiveStrip(null);
        }}
        onApplyGarden={(next, msg) => {
          store.apply(updateGarden(() => next));
          app.notify(msg, { undo: true });
        }}
        onExit={() => {
          setFocusedBedId(null);
          setActiveStrip(null);
          if (phone) setSheetOpen(false);
        }}
      />
    ) : (
      inspector
    );

  const sheetTitle = calibration
    ? 'Set the scale'
    : focusedBed
      ? featureLabel(focusedBed)
      : selectedFeature
        ? featureLabel(selectedFeature)
        : selectedPlant
          ? selectedPlant.commonName
          : selected?.type === 'boundary'
            ? 'Boundary'
            : garden.name;

  const hintText =
    message ??
    (placingPlantId
      ? `Tap a bed, pot or lawn to place ${plantOf(placingPlantId).commonName.toLowerCase()}.`
      : toolMode === 'calibrate'
        ? calDraft.length === 0
          ? 'Tap the first known point on the photo.'
          : 'Tap the second known point on the photo.'
        : toolMode === 'trace'
          ? 'Drag the ground photo into position, then tap Done.'
          : cameraMode === 'walk'
            ? touchWords
              ? 'Walk with the pad, drag to look round, tap the ground to walk there.'
              : 'W A S D or arrows to walk, drag to look round, click ground to walk there.'
            : selected && !locked
              ? 'Drag to move, pull a corner to resize, or click a size to type it.'
              : cameraMode === 'top'
                ? touchWords
                  ? 'Drag to pan, pinch to zoom. Tap anything to edit.'
                  : 'Drag to pan, scroll to zoom. Click anything to edit.'
                : touchWords
                  ? 'Drag to turn, two fingers to move and zoom. Tap anything to edit.'
                  : 'Drag to turn, right-drag to move, scroll to zoom. Click anything to edit.');

  const boundaryBounds = useMemo(() => {
    if (garden.boundary.length < 3) return { w: 8, d: 6 };
    const xs = garden.boundary.map((p) => p[0]);
    const ys = garden.boundary.map((p) => p[1]);
    return { w: (Math.max(...xs) - Math.min(...xs)) / 1000, d: (Math.max(...ys) - Math.min(...ys)) / 1000 };
  }, [garden.boundary]);

  const dock = (
    <Dock
      open={drawer}
      setOpen={(d) => {
        setDrawer(d);
        if (d) {
          setPlacingPlantId(null);
          setPlacingTrayId(null);
        }
      }}
      plants={plants}
      plantOf={plantOf}
      garden={garden}
      month={month}
      onPlant={(id) => {
        setPlacingPlantId(id);
        setPlacingTrayId(null);
        if (phone) setDrawer(null);
      }}
      onTray={(id) => {
        const tr = garden.trays?.find((x) => x.id === id);
        if (tr) {
          setPlacingPlantId(tr.plantId);
          setPlacingTrayId(tr.id);
        }
        if (phone) setDrawer(null);
      }}
      onSticker={(id) => {
        dropSticker(id);
        if (phone) setDrawer(null);
      }}
      tool="select"
      setTool={() => undefined}
      byHand={false}
      setByHand={() => undefined}
      phone={phone}
      mode="simple"
      forSupport={!!selectedFeature && isSupport(selectedFeature)}
    />
  );

  // Project callback references projTick so projected pills re-run as camera orbits
  const project = (p: Point, zMm: number) => {
    void projTick;
    return engineRef.current?.projectWorld(p, zMm) ?? null;
  };

  return (
    <div class={`plan plot-studio ${locked ? 'plan-locked' : ''}`}>
      <header class="toolbar plot-toolbar">
        <h1 class="toolbar-title">
          <GardenName name={garden.name} />
        </h1>
        <div class="planner-modes plot-modes" role="group" aria-label="View angle">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              class="chip planner-mode-chip"
              aria-pressed={cameraMode === m.id}
              onClick={() => switchMode(m.id)}
              disabled={status !== 'ready'}
            >
              {m.label}
            </button>
          ))}
        </div>
        <div class="toolbar-actions">
          {!phone && (
            <button
              type="button"
              class="chip plot-sun-toggle"
              aria-pressed={sunBarOpen}
              onClick={() => setSunBarOpen((o) => !o)}
              title="Sun and shadows (S)"
            >
              <Icon name="sun" size={15} />
              Sun
            </button>
          )}
          {warnings > 0 && (
            <button
              type="button"
              class="chip checks-chip"
              title="Things to check in your planting"
              onClick={() => {
                setSelected(null);
                if (phone) setSheetOpen(true);
                else document.querySelector<HTMLElement>('.inspector')?.focus();
              }}
            >
              <Icon name="warn" size={15} />
              {warnings}
            </button>
          )}
          {!phone && (
            <button type="button" class="icon-btn" aria-label="Fit garden" title="Fit garden (0)" onClick={() => engineRef.current?.fitGarden(walkFrom)}>
              <Icon name="fit" />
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
          {!phone && (
            <button
              type="button"
              class="icon-btn lock-btn"
              aria-pressed={locked}
              aria-label={locked ? 'Unlock the layout' : 'Lock the layout'}
              title={locked ? 'Layout locked: click to unlock' : 'Lock the layout'}
              onClick={toggleLock}
            >
              <Icon name={locked ? 'lock' : 'unlock'} />
            </button>
          )}
          <button type="button" class="icon-btn" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!store.canUndo()} onClick={() => store.undo()}>
            <Icon name="undo" />
          </button>
          <MoreMenu
            items={[
              ...(!empty ? [{ label: 'List of beds and plants', icon: 'notes' as const, onSelect: () => setListing(true) }] : []),
              { label: 'Set boundary shape…', icon: 'size' as const, onSelect: () => setEditingBoundary(true) },
              ...(phone ? [{ label: sunBarOpen ? 'Hide sun bar' : 'Sun and shadows', icon: 'sun' as const, onSelect: () => setSunBarOpen((o) => !o) }] : []),
              { label: sunHoursOn ? 'Hide sun hours overlay' : 'Show sun hours overlay', icon: 'sun' as const, onSelect: () => setSunHoursOn((o) => !o) },
              ...(phone ? [{ label: 'Search everything', icon: 'search' as const, onSelect: () => app.openSearch() }] : []),
              ...(phone ? [{ label: locked ? 'Unlock the layout' : 'Lock the layout', icon: (locked ? 'unlock' : 'lock') as IconName, onSelect: toggleLock }] : []),
              { label: prefs.snap ? 'Turn snapping off' : 'Turn snapping on', icon: 'magnet' as const, onSelect: toggleSnap },
              { label: 'Fit garden', icon: 'fit' as const, keys: '0', onSelect: () => engineRef.current?.fitGarden(walkFrom) },
              { label: 'Redo', icon: 'redo' as const, keys: 'Ctrl+Y', disabled: !store.canRedo(), onSelect: () => store.redo() },
              ...(phone ? [{ label: 'Garden details', icon: 'info' as const, onSelect: () => (setSelected(null), setSheetOpen(true)) }] : []),
              ...(growing ? [{ label: 'Clear beds…', icon: 'trash' as const, onSelect: () => setClearing(true) }] : []),
              ...(garden.plantings.length ? [{ label: 'Draft next year…', icon: 'month' as const, onSelect: () => setDrafting(true) }] : []),
              { label: 'Shopping list', icon: 'check' as const, onSelect: () => setShopping(true) },
              { label: 'Help with the plan', icon: 'help' as const, onSelect: () => app.openHelp() },
            ]}
          />
          {!phone && <HelpButton topic="adding-plants" />}
          <SettingsButton />
        </div>
      </header>

      {sunBarOpen && (
        <div class="plot-sunbar" role="region" aria-label="Sun and shadows">
          <button
            type="button"
            class="chip"
            aria-pressed={sunPlaying}
            onClick={() => setSunPlaying((p) => !p)}
          >
            {sunPlaying ? 'Pause' : 'Play'}
          </button>
          <label class="plot-sun-slider">
            <span>{clockText(shownMinutes)}</span>
            <input
              type="range"
              min={rise + 10}
              max={set - 10}
              step={10}
              value={shownMinutes}
              onInput={(e) => setMinutes(Number((e.currentTarget as HTMLInputElement).value))}
            />
          </label>
          <button
            type="button"
            class="chip"
            aria-pressed={sunHoursOn}
            onClick={() => setSunHoursOn((o) => !o)}
          >
            Sun hours
          </button>
        </div>
      )}

      <div class="plan-body plot-body">
        <div class="plan-stage plot-stage">
          <div
            class="plot-viewport"
            ref={stageRef}
            onDragOver={onDragOver}
            onDrop={onDrop}
          >
            {status !== 'none' && status !== 'failed' && (
              <canvas
                ref={canvasRef}
                class={`garden-3d-canvas${walking ? ' walking' : ''}${cameraMode === 'top' ? ' top-down' : ''}${placingPlantId || toolMode === 'calibrate' ? ' placing' : ''}`}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={() => {
                  dragRef.current = null;
                  engineRef.current?.setInteractionLocked(false);
                  setPreviewGarden(null);
                  setGuides([]);
                }}
              />
            )}

            {status === 'ready' && (
              <InlineDimensions
                dimensions={dimensions}
                project={project}
                width={stageSize.w}
                height={stageSize.h}
                disabled={walking || locked || toolMode !== 'select'}
                onCommit={handleDimCommit}
              />
            )}

            {placed && (
              <FillPopover
                placed={placed}
                garden={garden}
                store={store}
                plantOf={plantOf}
                close={() => setPlaced(null)}
              />
            )}

            {walking && touchWords && <ThumbPad move={(f, s) => engineRef.current?.setMove(f, s, 0)} />}
            {walking && (
              <div class="garden-3d-start">
                <button
                  type="button"
                  class="chip"
                  onClick={() => {
                    const spot = engineRef.current?.walkSpot;
                    if (!spot) return;
                    setWalkFrom(spot);
                    setMessage('Your next walk starts here, facing this way.');
                  }}
                >
                  Start here next time
                </button>
                {walkFrom && (
                  <button
                    type="button"
                    class="chip"
                    onClick={() => {
                      setWalkFrom(null);
                      setMessage('Your next walk starts in the middle of the garden.');
                    }}
                  >
                    Start from the middle
                  </button>
                )}
              </div>
            )}

            {toolMode === 'trace' && (
              <div class="plot-trace-bar" role="status">
                <span>Drag the ground photo to line it up.</span>
                <button type="button" class="btn btn-primary" onClick={() => setToolMode('select')}>
                  Done
                </button>
              </div>
            )}

            {toolMode === 'calibrate' && (
              <div class="plot-trace-bar" role="status">
                <span>{calDraft.length === 0 ? 'Tap the first known point on the photo.' : 'Now tap the second point.'}</span>
                <button
                  type="button"
                  class="btn"
                  onClick={() => {
                    setToolMode('select');
                    setCalDraft([]);
                  }}
                >
                  Cancel
                </button>
              </div>
            )}

            {!walking && toolMode === 'select' && selected && (
              <div class="plot-hud" role="toolbar" aria-label="Selected item actions">
                <strong class="plot-hud-name">
                  {selectedFeature
                    ? featureLabel(selectedFeature)
                    : selectedPlant
                      ? `${selectedPlant.commonName}${selectedPlanting?.variety ? ` (${selectedPlanting.variety})` : ''}`
                      : 'Boundary'}
                </strong>

                {selectedFeature && !locked && (
                  <>
                    {(selectedFeature.kind === 'bed' || selectedFeature.kind === 'pot' || selectedFeature.kind === 'planter') && (
                      <>
                        <button type="button" class="chip" onClick={() => focusBed(selectedFeature.id)}>
                          Focus bed
                        </button>
                        <button type="button" class="chip" onClick={() => setDrawer('plants')}>
                          Plant here
                        </button>
                      </>
                    )}
                    {selectedFeature.kind === 'bed' && (
                      <button
                        type="button"
                        class="chip"
                        onClick={() => {
                          const cycle: (Garden['features'][number]['edging'])[] = ['timber', 'brick', 'stone', undefined];
                          const idx = cycle.indexOf(selectedFeature.edging);
                          const next = cycle[(idx + 1) % cycle.length];
                          store.apply(updateGarden((g) => updateFeature(g, selectedFeature.id, { edging: next })));
                        }}
                      >
                        {selectedFeature.edging ? `Edge: ${EDGING_LABEL[selectedFeature.edging]}` : 'No edge'}
                      </button>
                    )}
                    {selectedFeature.kind === 'surface' && (
                      <button
                        type="button"
                        class="chip"
                        onClick={() => {
                          const idx = MATERIALS.indexOf((selectedFeature.material ?? 'lawn') as Material);
                          const next = MATERIALS[(idx + 1) % MATERIALS.length]!;
                          store.apply(updateGarden((g) => updateFeature(g, selectedFeature.id, materialPatch(selectedFeature, next))));
                        }}
                      >
                        Change surface
                      </button>
                    )}
                    {!selectedFeature.circle && (
                      <button
                        type="button"
                        class="icon-btn"
                        title="Turn 15°"
                        aria-label="Turn 15 degrees"
                        onClick={() =>
                          store.apply(
                            updateGarden((g) => reflowBedPlantings(rotateFeature(g, selectedFeature.id, 15), selectedFeature.id, plantOf)),
                          )
                        }
                      >
                        <Icon name="redo" size={16} />
                      </button>
                    )}
                    <button
                      type="button"
                      class="icon-btn"
                      title="Duplicate"
                      aria-label="Duplicate"
                      onClick={() => {
                        const [next, id] = duplicateFeature(garden, selectedFeature.id);
                        store.apply(updateGarden(() => next));
                        if (id) setSelected({ type: 'feature', id });
                        app.notify('Copied.', { undo: true });
                      }}
                    >
                      <Icon name="copy" size={16} />
                    </button>
                    <button
                      type="button"
                      class="icon-btn"
                      title="Delete"
                      aria-label="Delete"
                      onClick={() => {
                        const msg = deletedMessage(garden, selectedFeature);
                        store.apply(updateGarden((g) => deleteFeatures(g, [selectedFeature.id])));
                        setSelected(null);
                        app.notify(msg, { undo: true });
                      }}
                    >
                      <Icon name="trash" size={16} />
                    </button>
                  </>
                )}

                {selectedPlanting && selectedPlant && (
                  <>
                    {nextForSelected && (
                      <button
                        type="button"
                        class="chip"
                        onClick={() =>
                          store.apply(updateGarden((g) => setStage(g, [selectedPlanting.id], nextForSelected, todayIso)))
                        }
                      >
                        {stageLabel(selectedPlant, nextForSelected, selectedPlanting)}
                      </button>
                    )}
                    <button type="button" class="chip" onClick={() => app.openPlant(selectedPlant.id)}>
                      About
                    </button>
                    <button
                      type="button"
                      class="icon-btn"
                      title="Delete"
                      aria-label="Delete"
                      onClick={() => {
                        store.apply(updateGarden((g) => deletePlanting(g, selectedPlanting.id)));
                        setSelected(null);
                        app.notify(`Removed ${selectedPlant.commonName.toLowerCase()}.`, { undo: true });
                      }}
                    >
                      <Icon name="trash" size={16} />
                    </button>
                  </>
                )}

                {selected.type === 'boundary' && (
                  <button type="button" class="chip" onClick={() => setEditingBoundary(true)}>
                    Edit shape…
                  </button>
                )}

                <button
                  type="button"
                  class="chip"
                  onClick={() => (phone ? setSheetOpen(true) : document.querySelector<HTMLElement>('.inspector')?.focus())}
                >
                  Details
                </button>
              </div>
            )}

            {empty && !placingPlantId && (
              <div class="plan-empty plot-empty">
                <p class="plan-empty-title">Start your plan</p>
                <p>Say where you are growing and it is laid out for you. Or set your boundary shape, or drop beds and pots below.</p>
                <div class="button-row">
                  <button type="button" class="btn btn-primary" onClick={() => setSettingUp(true)}>
                    Where are you growing?
                  </button>
                  <button type="button" class="btn" onClick={() => setEditingBoundary(true)}>
                    Set boundary
                  </button>
                  <button type="button" class="btn" onClick={() => setDrawer('beds')}>
                    Beds and pots
                  </button>
                </div>
              </div>
            )}

            {status === 'loading' && <p class="garden-3d-note">Building your garden…</p>}
            {status === 'none' && (
              <p class="garden-3d-note">
                This browser cannot show 3D here, as 3D graphics (WebGL) are turned off or missing.
              </p>
            )}
            {status === 'failed' && (
              <p class="garden-3d-note">The garden view could not load. Check you are online the first time you open it, then try again.</p>
            )}

            {label && (
              <p class="garden-3d-label" style={{ left: `${label.x}px`, top: `${label.y}px` }} role="status">
                {label.text}
              </p>
            )}

            {status === 'ready' && !empty && !selected && !placingPlantId && (
              <p class="garden-3d-hint plot-hint" role="status">
                {hintText}
              </p>
            )}
          </div>

          {!empty && !(phone && (drawer || sheetOpen || calibration)) && (
            <YearScrubber
              today={todayIso}
              date={when}
              setDate={setWhen}
              playing={yearPlaying}
              setPlaying={setYearPlaying}
              phone={phone}
              compact={phone && !yearOpen}
              {...(phone ? (yearOpen ? { fold: () => setYearOpen(false) } : { expand: () => setYearOpen(true) }) : {})}
              share={sharePicture}
            />
          )}
          {!phone && dock}
        </div>

        {!phone && (
          <aside class="inspector" tabIndex={-1} aria-label={focusedBed ? 'Bed focus' : 'Details'}>
            {sidePanel}
          </aside>
        )}
      </div>

      {phone && (sheetOpen || calibration) ? (
        <PhoneSheet
          title={sheetTitle}
          open
          setOpen={(o) => !o && setSheetOpen(false)}
          onClose={() => {
            setSheetOpen(false);
            setCalibration(null);
            if (focusedBed) {
              setFocusedBedId(null);
              setActiveStrip(null);
            }
          }}
        >
          {sidePanel}
        </PhoneSheet>
      ) : phone ? (
        dock
      ) : null}

      {editingBoundary && (
        <BoundaryDialog
          initialWidthM={boundaryBounds.w}
          initialDepthM={boundaryBounds.d}
          onApply={(pts) => {
            store.apply(updateGarden((g) => ({ ...g, boundary: pts })));
            setEditingBoundary(false);
            setTimeout(() => engineRef.current?.fitGarden(walkFrom), 80);
            app.notify('Boundary updated.', { undo: true });
          }}
          close={() => setEditingBoundary(false)}
        />
      )}
      {settingUp && (
        <SpaceDialog
          make={(c, kit, bigger) => makeTheSpace(c.space, c.w, c.d, kit, c.sideReturn ?? null, bigger, c.border !== false)}
          close={() => setSettingUp(false)}
          plantOf={plants ? plantOf : null}
        />
      )}
      {listing && plants && (
        <PlanList
          garden={garden}
          plantOf={plantOf}
          select={(t) => {
            setSelected(t);
            const pts = pointsForTarget(garden, t);
            if (pts.length) setTimeout(() => engineRef.current?.focusPoints(pts), 80);
          }}
          close={() => setListing(false)}
        />
      )}
      {clearing && plants && <ClearBedsDialog garden={garden} store={store} plantOf={plantOf} close={() => setClearing(false)} />}
      {drafting && plants && <NextYearDialog garden={garden} store={store} plantOf={plantOf} close={() => setDrafting(false)} />}
      {shopping && plants && <ShoppingDialog garden={garden} store={store} plantOf={plantOf} feeding={prefs.feeding} close={() => setShopping(false)} />}
    </div>
  );
}

function pointsForTarget(g: Garden, t: Target): Point[] {
  if (t.type === 'boundary') return g.boundary;
  if (t.type === 'feature') return g.features.find((f) => f.id === t.id)?.footprint ?? [];
  const pl = g.plantings.find((p) => p.id === t.id);
  return pl ? [[pl.x, pl.y], ...(pl.endPoint ? [pl.endPoint] : [])] : [];
}

function pointInsideFeature(p: Point, f: Garden['features'][number]): boolean {
  if (f.circle) {
    return Math.hypot(p[0] - f.circle.centre[0], p[1] - f.circle.centre[1]) <= f.circle.radiusMm;
  }
  const poly = f.footprint;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

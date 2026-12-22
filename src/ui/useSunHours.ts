import { useEffect, useState } from 'preact/hooks';
import type { Garden } from '../model/types';
import { sunHours, type SunGrid } from '../sun/hours';

// Sun hours depend only on what casts shade and where the garden is, so a
// result is kept until one of those changes. Planting things or moving a flat
// bed doesn't redo it.
interface Key {
  shade: string;
  boundary: Garden['boundary'];
  latitude: number;
  longitude: number;
  north: number;
  month: number;
  year: number;
}
interface Entry {
  key: Key;
  grid: SunGrid | null;
}

const cache: Entry[] = [];
const KEEP = 6;
const same = (a: Key, b: Key) =>
  a.shade === b.shade && a.boundary === b.boundary && a.latitude === b.latitude && a.longitude === b.longitude && a.north === b.north && a.month === b.month && a.year === b.year;

/** Signature of only the features that cast shadows (`shadowsAt` reads height, opacity, deciduous, footprint, circle). */
function shadeSignature(features: Garden['features']): string {
  const parts: string[] = [];
  for (const f of features) {
    if (!f.heightMm || f.heightMm <= 0 || f.footprint.length < 3) continue;
    parts.push(`${f.id}:${f.heightMm}:${f.deciduous ? 1 : 0}:${f.opacityInLeaf ?? ''}:${f.opacityBare ?? ''}:${f.circle ? `${f.circle.centre[0]},${f.circle.centre[1]},${f.circle.radiusMm}` : JSON.stringify(f.footprint)}`);
  }
  return parts.join('|');
}

const keyOf = (g: Garden, month: number, year: number): Key => ({
  shade: shadeSignature(g.features),
  boundary: g.boundary,
  latitude: g.latitude,
  longitude: g.longitude,
  north: g.northRotationDeg,
  month,
  year,
});

interface WorkerReply {
  id: number;
  grid: SunGrid | null;
}

let worker: Worker | null | undefined;
let nextReqId = 1;
const waiting = new Map<number, (grid: SunGrid | null) => void>();

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  if (typeof Worker === 'undefined') return (worker = null);
  try {
    const w = new Worker(new URL('../sun/hours.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<WorkerReply>) => {
      const done = waiting.get(ev.data.id);
      if (!done) return;
      waiting.delete(ev.data.id);
      done(ev.data.grid);
    };
    w.onerror = () => {
      // Fall back to synchronous calculation if the worker fails to load or run.
      worker = null;
      for (const [, fn] of waiting) fn(null);
      waiting.clear();
    };
    return (worker = w);
  } catch {
    return (worker = null);
  }
}

function storeEntry(entry: Entry): void {
  if (!cache.some((c) => same(c.key, entry.key))) cache.unshift(entry);
  cache.length = Math.min(cache.length, KEEP);
}

/**
 * Sun hours for the 15th of a month. Worked out in a worker (falling back to a short timeout on the main thread when
 * workers aren't available), so it never holds up a tap; `wait` holds it back longer on a screen where it's only for a
 * count. Returns undefined while working, and null when there's nothing to work out.
 */
export function useSunHours(g: Garden, month: number, year: number, enabled: boolean, wait = 30): SunGrid | null | undefined {
  const key = keyOf(g, month, year);
  const [entry, setEntry] = useState<Entry | null>(() => cache.find((c) => same(c.key, key)) ?? null);
  useEffect(() => {
    if (!enabled) return;
    const hit = cache.find((c) => same(c.key, key));
    if (hit) return setEntry(hit);
    let cancelled = false;
    let reqId: number | null = null;
    const t = setTimeout(() => {
      if (cancelled) return;
      const again = cache.find((c) => same(c.key, key));
      if (again) return setEntry(again);
      const w = getWorker();
      if (w) {
        reqId = nextReqId++;
        waiting.set(reqId, (grid) => {
          if (cancelled) return;
          const made: Entry = { key, grid };
          storeEntry(made);
          setEntry(made);
        });
        w.postMessage({ id: reqId, garden: g, month, year });
        return;
      }
      const made: Entry = { key, grid: sunHours(g, month, year) };
      storeEntry(made);
      setEntry(made);
    }, wait);
    return () => {
      cancelled = true;
      clearTimeout(t);
      if (reqId !== null) waiting.delete(reqId);
    };
  }, [enabled, key.shade, g.boundary, g.latitude, g.longitude, g.northRotationDeg, month, year]);
  if (!enabled) return null;
  return entry && same(entry.key, key) ? entry.grid : undefined;
}

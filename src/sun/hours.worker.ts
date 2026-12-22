// Computes sun hours off the main thread so large gardens stay responsive.

import type { Garden } from '../model/types';
import { sunHours, type SunGrid } from './hours';

interface Request {
  id: number;
  garden: Garden;
  month: number;
  year: number;
}

interface Response {
  id: number;
  grid: SunGrid | null;
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<Request>) => void) | null;
  postMessage: (message: Response, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (ev) => {
  const { id, garden, month, year } = ev.data;
  const grid = sunHours(garden, month, year);
  if (grid) {
    workerScope.postMessage({ id, grid }, [grid.hours.buffer, grid.inside.buffer]);
  } else {
    workerScope.postMessage({ id, grid: null });
  }
};

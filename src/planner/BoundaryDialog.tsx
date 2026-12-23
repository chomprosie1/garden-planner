// Parametric boundary shape dialog for Plot Studio: rectangle or L-shape
// (side-return), typed in metres, without CAD polygon drawing.

import { useState } from 'preact/hooks';
import { sizeMm } from '../canvas/snap';
import { polygonArea } from '../geometry/polygon';
import type { Point } from '../model/types';
import { makeParametricBoundary, type ParametricBoundaryKind } from './edit';

interface Props {
  initialWidthM?: number;
  initialDepthM?: number;
  onApply: (boundary: Point[]) => void;
  close: () => void;
}

export function BoundaryDialog({ initialWidthM = 8, initialDepthM = 6, onApply, close }: Props) {
  const [kind, setKind] = useState<ParametricBoundaryKind>('rect');
  const [width, setWidth] = useState(String(+initialWidthM.toFixed(1)));
  const [depth, setDepth] = useState(String(+initialDepthM.toFixed(1)));
  const [cutW, setCutW] = useState(String(+(initialWidthM * 0.4).toFixed(1)));
  const [cutD, setCutD] = useState(String(+(initialDepthM * 0.35).toFixed(1)));
  const [error, setError] = useState<string | null>(null);

  const wMm = sizeMm(width, 'm') ?? 0;
  const dMm = sizeMm(depth, 'm') ?? 0;
  const cwMm = sizeMm(cutW, 'm') ?? 0;
  const cdMm = sizeMm(cutD, 'm') ?? 0;
  const preview =
    wMm >= 1000 && dMm >= 1000 ? makeParametricBoundary(kind, wMm, dMm, cwMm, cdMm) : null;
  const areaSqm = preview ? (polygonArea(preview) / 1_000_000).toFixed(1) : null;

  const submit = (e: Event) => {
    e.preventDefault();
    if (wMm < 1000 || dMm < 1000 || wMm > 100_000 || dMm > 100_000) {
      setError('Enter a width and depth between 1 m and 100 m.');
      return;
    }
    if (kind === 'l-shape' && (cwMm < 500 || cdMm < 500 || cwMm >= wMm - 500 || cdMm >= dMm - 500)) {
      setError('The cut-out needs to leave at least 0.5 m along each side.');
      return;
    }
    onApply(makeParametricBoundary(kind, wMm, dMm, cwMm, cdMm));
  };

  return (
    <div
      class="dialog-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Set garden boundary shape"
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <form class="dialog plot-boundary-dialog" onSubmit={submit}>
        <h2>Set garden boundary</h2>
        <div class="plot-shape-choices" role="radiogroup" aria-label="Shape">
          <button
            type="button"
            role="radio"
            class="chip"
            aria-checked={kind === 'rect'}
            onClick={() => {
              setKind('rect');
              setError(null);
            }}
          >
            Rectangle
          </button>
          <button
            type="button"
            role="radio"
            class="chip"
            aria-checked={kind === 'l-shape'}
            onClick={() => {
              setKind('l-shape');
              setError(null);
            }}
          >
            L-shape
          </button>
        </div>
        <div class="plot-boundary-fields">
          <label>
            <span>Width (m)</span>
            <input
              type="text"
              inputMode="decimal"
              value={width}
              onInput={(e) => {
                setWidth((e.currentTarget as HTMLInputElement).value);
                setError(null);
              }}
            />
          </label>
          <label>
            <span>Depth (m)</span>
            <input
              type="text"
              inputMode="decimal"
              value={depth}
              onInput={(e) => {
                setDepth((e.currentTarget as HTMLInputElement).value);
                setError(null);
              }}
            />
          </label>
          {kind === 'l-shape' && (
            <>
              <label>
                <span>Cut-out width (m)</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={cutW}
                  onInput={(e) => {
                    setCutW((e.currentTarget as HTMLInputElement).value);
                    setError(null);
                  }}
                />
              </label>
              <label>
                <span>Cut-out depth (m)</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={cutD}
                  onInput={(e) => {
                    setCutD((e.currentTarget as HTMLInputElement).value);
                    setError(null);
                  }}
                />
              </label>
            </>
          )}
        </div>
        {areaSqm && <p class="muted small">About {areaSqm} m² inside the boundary.</p>}
        {error && <p class="error-text" role="alert">{error}</p>}
        <div class="button-row">
          <button type="submit" class="btn btn-primary">
            Set boundary
          </button>
          <button type="button" class="btn" onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}

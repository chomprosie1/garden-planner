// Clickable inline edge dimension pills projected over the 3D/2.5D scene.
// Tapping a pill opens a compact inline input (accepting m, cm, or ft/in) so
// exact sizes can be typed right beside the bed, pot, wall, or boundary.

import { useEffect, useRef, useState } from 'preact/hooks';
import { sizeField } from '../canvas/snap';
import type { Point } from '../model/types';
import type { EdgeDimension } from './edit';

interface Props {
  dimensions: EdgeDimension[];
  project: (p: Point, zMm: number) => { x: number; y: number } | null;
  width: number;
  height: number;
  disabled: boolean;
  onCommit: (dim: EdgeDimension, text: string) => string | null;
}

export function InlineDimensions({ dimensions, project, width, height, disabled, onCommit }: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editingId) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editingId]);

  // Clear edit state if selection changes and that dimension disappears.
  useEffect(() => {
    if (editingId && !dimensions.some((d) => d.id === editingId)) {
      setEditingId(null);
      setError(null);
    }
  }, [dimensions, editingId]);

  if (!dimensions.length || disabled || width < 40 || height < 40) return null;

  return (
    <div class="plot-dims" aria-label="Edge sizes">
      {dimensions.map((d) => {
        const pt = project(d.mid, d.zMm);
        if (!pt || pt.x < 16 || pt.x > width - 16 || pt.y < 16 || pt.y > height - 16) return null;
        const left = `${Math.round(pt.x)}px`;
        const top = `${Math.round(pt.y)}px`;

        if (editingId === d.id) {
          return (
            <form
              key={d.id}
              class="plot-dim-form"
              style={{ left, top }}
              onPointerDown={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                const err = onCommit(d, text);
                if (err) {
                  setError(err);
                  return;
                }
                setEditingId(null);
                setError(null);
              }}
            >
              <label class="visually-hidden" for={`dim-${d.id}`}>
                New size in {d.unit}
              </label>
              <input
                ref={inputRef}
                id={`dim-${d.id}`}
                type="text"
                inputMode="decimal"
                value={text}
                aria-invalid={error ? 'true' : undefined}
                onInput={(e) => {
                  setText((e.currentTarget as HTMLInputElement).value);
                  setError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setEditingId(null);
                    setError(null);
                  }
                }}
              />
              <span class="plot-dim-unit">{d.unit}</span>
              <button type="submit" class="plot-dim-save">
                Set
              </button>
              {error && <span class="plot-dim-error" role="alert">{error}</span>}
            </form>
          );
        }

        return (
          <button
            key={d.id}
            type="button"
            class="plot-dim"
            style={{ left, top }}
            title={`Change size (${d.label})`}
            aria-label={`Size ${d.label}, tap to change`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              setEditingId(d.id);
              setText(sizeField(d.lengthMm, d.unit));
              setError(null);
            }}
          >
            {d.label}
          </button>
        );
      })}
    </div>
  );
}

// Shared types, constants, and small UI primitives for the details panel.

import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { Target } from '../../model/features';
import type { Store } from '../../model/store';
import type { Garden, Plant, Point } from '../../model/types';
import { formatHours, type Finding } from '../../planting/rules';
import { lightBand, type SunGrid } from '../../sun/hours';
import { PlantIcon } from '../PlantIcon';
import type { Tool } from '../planTypes';

export interface InspectorProps {
  store: Store;
  garden: Garden;
  /** The sun lenses show how sunny each bed and planting is. */
  sunLens: boolean;
  /** The layout is locked: beds and paths show their details but can't be reshaped here. */
  locked: boolean;
  selected: Target | null;
  setSelected: (t: Target | null) => void;
  setTool: (t: Tool) => void;
  calibration: [Point, Point] | null;
  clearCalibration: () => void;
  plantOf: (id: string) => Plant;
  findings: Finding[];
  focusFinding: string | null;
  setFocusFinding: (id: string | null) => void;
  onPickFinding?: (f: Finding) => void;
  /** Sun hours on the 15th of a month (June, or the month shown in the sun view), for how sunny a bed or planting is. */
  sunJune: SunGrid | null;
  /** Opens the Plant tool. */
  startPlanting: () => void;
  /** Zooms the plan to these points. */
  zoomTo: (pts: Point[]) => void;
  /** Shown for a garden kept as a list: nothing about dragging or zooming, and Move to another bed in place of Copy. */
  list?: boolean;
  /** For a list: move a planting to another bed. */
  moveToBed?: (plantingId: string) => void;
  /** For a list: the other rows shown with this one as one line, which what's happened applies to as well. */
  together?: string[];
  /** Moves what's selected this far (mm), as the arrow keys do. Given on a touch screen, for the arrows on the sheet. */
  nudge?: (dx: number, dy: number) => void;
}

export type SharedInspectorProps = Omit<InspectorProps, 'calibration' | 'clearCalibration' | 'selected' | 'setTool'>;

export const LAYOUT_LABEL = { single: 'Plant', row: 'Row', block: 'Block' } as const;
export const BAND_LABEL = { 'full-sun': 'full sun', 'part-shade': 'part shade', shade: 'shade' } as const;
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const findingsProps = (p: SharedInspectorProps) => ({ focus: p.focusFinding, setFocus: p.setFocusFinding, ...(p.onPickFinding ? { onPick: p.onPickFinding } : {}) });

/** Arrows that move the selected thing 1 cm a step: for placing it exactly with a finger, where there are no arrow keys. */
export function NudgePad({ nudge, what }: { nudge: (dx: number, dy: number) => void; what: string }) {
  const STEP = 10;
  const ARROWS = [
    ['Left', '←', -STEP, 0],
    ['Up', '↑', 0, STEP],
    ['Down', '↓', 0, -STEP],
    ['Right', '→', STEP, 0],
  ] as const;
  return (
    <div class="nudge-pad" role="group" aria-label={`Move ${what} 1 cm at a time`}>
      <span class="muted small">Move 1 cm</span>
      {ARROWS.map(([name, arrow, dx, dy]) => (
        <button key={name} type="button" class="btn nudge-btn" aria-label={`${name} 1 cm`} onClick={() => nudge(dx, dy)}>
          {arrow}
        </button>
      ))}
    </div>
  );
}

/** A number field that saves on Enter or when you leave it, so each edit is one undo step. */
export function NumberField({ label, value, unit, min = 0, max, onCommit }: { label: string; value: number; unit: string; min?: number; max?: number; onCommit: (n: number) => void }) {
  return (
    <label class="field">
      {label}
      <span class="input-unit">
        <input
          type="number"
          inputMode="numeric"
          value={value}
          min={min}
          max={max}
          onChange={(e) => {
            const n = Number((e.currentTarget as HTMLInputElement).value);
            if (Number.isFinite(n) && n >= min && (max === undefined || n <= max) && n !== value) onCommit(Math.round(n));
          }}
        />
        <span>{unit}</span>
      </span>
    </label>
  );
}

// ---------- Collapsible sections, remembered on this device ----------

const SECTIONS_KEY = 'garden-planner:sections';
function readSections(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? '{}') as Record<string, boolean>;
  } catch {
    return {};
  }
}

export function Section({ id, title, open: openByDefault = true, children }: { id: string; title: string; open?: boolean; children: ComponentChildren }) {
  const [open, setOpen] = useState(() => readSections()[id] ?? openByDefault);
  return (
    <details
      class="inspector-section"
      open={open}
      onToggle={(e) => {
        const now = (e.currentTarget as HTMLDetailsElement).open;
        if (now === open) return;
        setOpen(now);
        try {
          localStorage.setItem(SECTIONS_KEY, JSON.stringify({ ...readSections(), [id]: now }));
        } catch {
          // Storage blocked: the section still opens and closes, it just won't be remembered.
        }
      }}
    >
      <summary>
        <h3>{title}</h3>
      </summary>
      <div class="section-body">{children}</div>
    </details>
  );
}

export const Heading = ({ eyebrow, title, plant }: { eyebrow: string; title: string; plant?: Plant }) => (
  <div class={plant ? 'panel-head-plant' : undefined}>
    {plant && <PlantIcon plant={plant} size={44} />}
    <div>
      <p class="eyebrow muted">{eyebrow}</p>
      <h2 class="panel-title">{title}</h2>
    </div>
  </div>
);

export function SunFact({ hours, month }: { hours: number; month: number }) {
  return (
    <p class="sun-fact">
      <span aria-hidden="true">☀</span> About <strong>{formatHours(hours)}</strong> of direct sun a day in {MONTHS[month - 1]}: {BAND_LABEL[lightBand(hours)]}.
    </p>
  );
}

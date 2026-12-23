// Shared plan types, drag-and-drop MIME identifiers, and small pure helpers
// used across PlotStudio, Dock, PlantPicker, search, and Inspector.

import type { FocusKind } from '../canvas/render';
import { featureLabel, KINDS, type Target } from '../model/features';
import type { Feature, FeatureKind, Garden } from '../model/types';

export type Tool = 'select' | 'boundary' | 'calibrate' | 'trace' | 'plant' | 'sketch' | FeatureKind;

export type Lens = 'none' | 'sun' | 'shade' | FocusKind;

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

/** Drag-and-drop type for a plant dragged from a list onto the plan. */
export const PLANT_DRAG_TYPE = 'application/x-garden-plant';
/** Drag-and-drop types for a sticker from the dock, and a tray from the Potting Shed. */
export const STICKER_DRAG_TYPE = 'application/x-garden-sticker';
export const TRAY_DRAG_TYPE = 'application/x-garden-tray-out';

export function geometryForTool(tool: Tool): 'area' | 'line' | 'circle' | null {
  if (tool === 'boundary') return 'area';
  if (tool === 'select' || tool === 'calibrate' || tool === 'trace' || tool === 'plant' || tool === 'sketch') return null;
  return KINDS[tool].geometry;
}

/** Tools that can draw by hand: areas and lines, but not the boundary, which stays exact. */
export const canDrawByHand = (t: Tool) => t !== 'boundary' && (geometryForTool(t) === 'area' || geometryForTool(t) === 'line');

/** "Veg bed deleted, with 3 plantings and 1 note." */
export function deletedMessage(g: Garden, f: { id: string; name?: string; kind: FeatureKind }): string {
  const plantings = g.plantings.filter((p) => p.featureId === f.id);
  const ids = new Set(plantings.map((p) => p.id));
  const notes = g.notes.filter((n) => n.featureId === f.id || (n.plantingId && ids.has(n.plantingId))).length;
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`;
  const extra = [plantings.length && n(plantings.length, 'planting'), notes && n(notes, 'note')].filter(Boolean).join(' and ');
  return `${featureLabel(f as Feature)} deleted${extra ? `, with ${extra}` : ''}.`;
}

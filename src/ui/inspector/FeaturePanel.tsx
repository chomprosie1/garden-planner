// Feature inspector panel: layout & sun properties, tree picker, ground materials,
// cardboard advice, growing-on-ground list, resizing, and deletion.

import { formatArea, formatLength } from '../../canvas/viewport';
import { lineLength, polygonArea } from '../../geometry/polygon';
import { currentStage, stageLabel } from '../../lifecycle/stages';
import {
  centreLineOf,
  deleteFeatures,
  duplicateFeature,
  featureLabel,
  freshTarget,
  geometryOf,
  keepOpen,
  KINDS,
  kindsWithGeometry,
  MATERIAL_LABEL,
  materialPatch,
  rectInfo,
  resizeRectAny,
  restack,
  setSmooth,
  updateFeature,
  type Target,
} from '../../model/features';
import { todayIso } from '../../model/ids';
import { updateGarden } from '../../model/store';
import { asTree, findTrees, treeSizeText, treeType } from '../../model/trees';
import { MATERIALS, PLANT_SIZES, type Feature, type FeatureKind, type Garden, type Material, type Plant } from '../../model/types';
import { isContainer, isSoftGround, SIZE_LABEL } from '../../planting/place';
import { isSupport } from '../../planting/supports';
import { areaHours } from '../../sun/hours';
import { useApp } from '../appContext';
import { touchScreen } from '../hooks';
import { InspireButton } from '../Inspire';
import { NAME_LENGTH, pasteOneLine } from '../oneLine';
import { PlantIcon } from '../PlantIcon';
import { deletedMessage } from '../planTypes';
import { Heading, NudgePad, NumberField, Section, SunFact, type SharedInspectorProps } from './shared';

/** Which tree it is, and small, medium or large: sets its name, canopy, height and shade together. */
function TreeTypePicker({ f, set }: { f: Feature; set: (patch: Partial<Feature>) => void }) {
  const type = treeType(f.treeType);
  const size = f.size ?? 'medium';
  return (
    <>
      <label class="field">
        Kind of tree
        <select
          value={type?.id ?? ''}
          onChange={(e) => {
            const next = treeType((e.currentTarget as HTMLSelectElement).value);
            if (next) set(asTree(f, next, size));
            else set({ treeType: undefined, size: undefined });
          }}
        >
          <option value="">Not chosen</option>
          {findTrees('').map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      {type && (
        <fieldset class="choice">
          <legend>Size</legend>
          <div class="happened-chips">
            {PLANT_SIZES.map((s) => (
              <button key={s} type="button" class="chip" aria-pressed={size === s} title={treeSizeText(type, s)} onClick={() => set(asTree(f, type, s))}>
                {SIZE_LABEL[s]}
              </button>
            ))}
          </div>
          <p class="muted small">
            {type.latinName}. {treeSizeText(type, size)}, {type.evergreen ? 'evergreen' : 'loses its leaves in winter'}. Type an exact size below if you know it.
          </p>
        </fieldset>
      )}
    </>
  );
}

/** Bulbs in a lawn, wildflowers in gravel: what's planted on a stretch of ground, to pick one. */
function GrowingOnGround({ garden, f, plantOf, setSelected, list = false }: { garden: Garden; f: Feature; plantOf: (id: string) => Plant; setSelected: (t: Target | null) => void; list?: boolean }) {
  const growing = garden.plantings.filter((p) => p.featureId === f.id && !p.removedOn);
  // In a list, the bed's card has Add a plant: there's no plan to drop one on.
  if (list && !growing.length) return null;
  if (!growing.length)
    return (
      <p class="muted small">
        {isSupport(f)
          ? f.support
            ? `Drop a climber from Plants below the plan onto it. It holds one.`
            : 'Climbers can grow along it: drop one by it from Plants below the plan, on the side it should grow. Choose Plant for the climbers.'
          : f.material === 'cardboard'
          ? 'Plant through it, into the mulch on top: drop plants onto it from Plants below the plan, as on a bed.'
          : 'Plants can go here too: bulbs in a lawn, or a tree. Drop one from Plants below the plan.'}
      </p>
    );
  return (
    <Section id="growing" title={`Growing here (${growing.length})`}>
      <ul class="layer-list">
        {growing.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => setSelected({ type: 'planting', id: p.id })}>
              <PlantIcon plant={plantOf(p.plantId)} size={22} />
              <span>{plantOf(p.plantId).commonName}</span>
              <span class="muted small">{stageLabel(plantOf(p.plantId), currentStage(p), p)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/**
 * Cardboard laid over weeds: how to lay it (RHS, "No-dig gardening"), when it was laid and when to check it, and a
 * word on plastic weed membrane (a case study in Frontiers in Environmental Science, 2021; Garden Organic).
 */
function CardboardAdvice({ f, set }: { f: Feature; set: (patch: Partial<Feature>) => void }) {
  return (
    <Section id="cardboard" title="Cardboard over weeds">
      <ul class="tips">
        <li>Take off any tape and staples, and leave out shiny printed card.</li>
        <li>Lay it two layers thick, the sheets overlapping so weeds can’t push up between them, and wet it well.</li>
        <li>Cover it with a thick mulch of compost or well-rotted manure. You can plant straight into the mulch, through a slit in the card.</li>
        <li>Pull any weed that finds a gap. Deep-rooted ones such as bindweed can take more than one season.</li>
      </ul>
      <label class="field">
        Laid on
        <input type="date" value={f.laidOn ?? ''} onChange={(e) => set({ laidOn: (e.currentTarget as HTMLInputElement).value || undefined })} />
      </label>
      {!f.laidOn && (
        <button type="button" class="btn" onClick={() => set({ laidOn: todayIso() })}>
          Laid it today
        </button>
      )}
      <p class="muted small">
        It rots down over several months.{' '}
        {f.laidOn ? 'There’s a job to check it about six months after it was laid.' : 'Say when it’s down, and a job will remind you to check it about six months on.'}
      </p>
      <p class="assumption">Cardboard rots away and feeds the soil. Plastic weed membrane doesn’t: it isn’t organic, and as it ages it breaks into tiny plastic fibres in the soil.</p>
    </Section>
  );
}

/** What a surface or path is made of, as a row of swatches. */
function MaterialPicker({ f, set }: { f: Feature; set: (patch: Partial<Feature>) => void }) {
  const path = f.kind === 'path';
  const current = f.material ?? (path ? null : 'lawn');
  // A path isn't meadow or cardboard: neither is walked on.
  const options: (Material | null)[] = path ? [null, ...MATERIALS.filter((m) => m !== 'meadow' && m !== 'cardboard')] : [...MATERIALS];
  return (
    <fieldset class="choice">
      <legend>Made of</legend>
      <div class="material-picker">
        {options.map((m) => (
          <label key={m ?? 'plain'} class="material-option">
            <input type="radio" name={`material-${f.id}`} checked={current === m} onChange={() => set(materialPatch(f, m ?? undefined))} />
            <span class={`material-swatch material-${m ?? 'plain'}`} aria-hidden="true" />
            <span>{m ? MATERIAL_LABEL[m] : 'Plain'}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function FeaturePanel({ store, garden, f, variant, setSelected, sunJune, plantOf, embedded = false, fixed = false, list = false, locked, nudge }: SharedInspectorProps & { f: Feature; variant: 'layout' | 'sun'; embedded?: boolean; /** Set ground: named and made of something, but not moved, reshaped or deleted until it's unlocked. */ fixed?: boolean }) {
  const app = useApp();
  const commit = (fn: (g: Garden) => Garden) => store.apply(updateGarden(fn));
  const geometry = geometryOf(f);
  // Rectangles at any angle keep a width and depth to type.
  const rect = geometry === 'area' && !f.smooth ? rectInfo(f.footprint) : null;
  const set = (patch: Partial<Feature>) => commit((g) => updateFeature(g, f.id, patch));
  const kindOptions = kindsWithGeometry(geometry);
  const shading = f.opacityInLeaf !== undefined || f.kind === 'tree' || f.kind === 'hedge';
  const sun = variant === 'sun' && sunJune && isContainer(f) ? areaHours(sunJune, f.footprint) : null;

  const shade = (
    <fieldset class="choice">
      <legend>How much light it blocks</legend>
      {(f.kind === 'tree' || f.kind === 'hedge') && (
        <label class="check">
          <input type="checkbox" checked={!!f.deciduous} onChange={(e) => set({ deciduous: (e.currentTarget as HTMLInputElement).checked })} />
          Loses its leaves in winter
        </label>
      )}
      <label class="field">
        Light blocked {f.deciduous ? 'in leaf' : ''}: {Math.round((f.opacityInLeaf ?? 1) * 100)}%
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={Math.round((f.opacityInLeaf ?? 1) * 100)}
          onChange={(e) => {
            const v = Number((e.currentTarget as HTMLInputElement).value) / 100;
            set(f.deciduous ? { opacityInLeaf: v } : { opacityInLeaf: v, opacityBare: v });
          }}
        />
      </label>
      {f.deciduous && (
        <label class="field">
          Light blocked when bare: {Math.round((f.opacityBare ?? 0.2) * 100)}%
          <input type="range" min={0} max={100} step={5} value={Math.round((f.opacityBare ?? 0.2) * 100)} onChange={(e) => set({ opacityBare: Number((e.currentTarget as HTMLInputElement).value) / 100 })} />
        </label>
      )}
    </fieldset>
  );
  const height = <NumberField label="Height" unit="mm" value={f.heightMm ?? 0} max={40000} onCommit={(heightMm) => set({ heightMm })} />;

  if (variant === 'sun')
    return (
      <div class="inspector-body">
        <Heading eyebrow={KINDS[f.kind].label} title={featureLabel(f)} />
        {sun !== null && <SunFact hours={sun} month={sunJune!.month} />}
        <p class="muted small">Its height and how much light it blocks decide the shade it casts.</p>
        {height}
        {shading && shade}
      </div>
    );

  return (
    <div class={embedded ? 'feature-details' : 'inspector-body'}>
      {!embedded && <Heading eyebrow={KINDS[f.kind].label} title={featureLabel(f)} />}
      <label class="field">
        Name
        <input
          value={f.name ?? ''}
          placeholder={f.kind === 'surface' ? MATERIAL_LABEL[f.material ?? 'lawn'] : KINDS[f.kind].label}
          maxLength={NAME_LENGTH}
          onPaste={pasteOneLine}
          onChange={(e) => {
            const name = (e.currentTarget as HTMLInputElement).value.trim();
            set(name ? { name } : { name: undefined });
          }}
        />
      </label>
      {kindOptions.length > 1 && !fixed && (
        <label class="field">
          Kind
          <select
            value={f.kind}
            onChange={(e) => {
              const kind = (e.currentTarget as HTMLSelectElement).value as FeatureKind;
              // Only surfaces and paths are made of something; a bed made of lawn would be drawn as grass.
              const material = kind === 'surface' ? (f.material ?? 'lawn') : kind === 'path' ? f.material : undefined;
              set({ kind, heightMm: KINDS[kind].heightMm, material });
            }}
          >
            {kindOptions.map((k) => (
              <option key={k} value={k}>
                {KINDS[k].label}
              </option>
            ))}
          </select>
        </label>
      )}

      {(f.kind === 'surface' || f.kind === 'path') && <MaterialPicker f={f} set={set} />}
      {f.kind === 'surface' && f.material === 'cardboard' && !embedded && <CardboardAdvice f={f} set={set} />}
      {!embedded && isSoftGround(f) && <GrowingOnGround garden={garden} f={f} plantOf={plantOf} setSelected={setSelected} list={list} />}
      {!embedded && isSupport(f) && <GrowingOnGround garden={garden} f={f} plantOf={plantOf} setSelected={setSelected} list={list} />}
      {f.nextDoor && <p class="muted small">Next door’s: it casts shade over the fence, and is drawn faintly. Drag it to where it stands, and set its height for the shade.</p>}
      {!embedded && isSoftGround(f) && (
        <div class="button-row">
          <InspireButton store={store} garden={garden} f={f} />
        </div>
      )}
      {f.kind === 'bed' && (
        <label class="field">
          Edging
          <select value={f.edging ?? ''} onChange={(e) => set({ edging: ((e.currentTarget as HTMLSelectElement).value || undefined) as Feature['edging'] })}>
            <option value="">None</option>
            <option value="timber">Timber boards</option>
            <option value="brick">Brick</option>
            <option value="stone">Stone</option>
          </select>
        </label>
      )}
      {geometry !== 'circle' && !fixed && (
        <label class="check">
          <input type="checkbox" checked={!!f.smooth} onChange={() => commit((g) => setSmooth(g, f.id, !f.smooth))} />
          Curved edges
        </label>
      )}

      {f.kind === 'tree' && <TreeTypePicker f={f} set={set} />}

      <Section id="size" title="Size">
        {rect && !fixed && (
          <div class="field-row">
            <NumberField label="Width" unit="mm" value={Math.round(rect.w)} min={50} onCommit={(w) => set({ footprint: resizeRectAny(f.footprint, w, rect.h)! })} />
            <NumberField label="Depth" unit="mm" value={Math.round(rect.h)} min={50} onCommit={(h) => set({ footprint: resizeRectAny(f.footprint, rect.w, h)! })} />
          </div>
        )}
        {geometry === 'line' && !fixed && <NumberField label="Thickness" unit="mm" value={f.widthMm ?? 100} min={10} onCommit={(widthMm) => set({ widthMm })} />}
        {geometry === 'circle' && f.circle && !fixed && (
          <NumberField
            label={f.kind === 'tree' ? 'Canopy spread (across)' : 'Diameter'}
            unit="mm"
            value={f.circle.radiusMm * 2}
            min={100}
            onCommit={(d) => set({ circle: { ...f.circle!, radiusMm: Math.round(d / 2) } })}
          />
        )}
        {!fixed && height}
        <dl class="facts">
          {geometry === 'line' && f.line ? (
            <>
              <dt>Length</dt>
              <dd>{formatLength(lineLength(centreLineOf(f)))}</dd>
            </>
          ) : (
            <>
              <dt>Area</dt>
              <dd>{formatArea(polygonArea(f.footprint))}</dd>
            </>
          )}
          {geometry === 'area' && !rect && (
            <>
              <dt>Corners</dt>
              <dd>{(f.controls ?? f.footprint).length}</dd>
            </>
          )}
        </dl>
      </Section>

      {shading && (
        <Section id="shade" title="Shade it casts" open={false}>
          {shade}
        </Section>
      )}

      {fixed ? (
        <>
          <p class="muted small">This ground is set, so the beds and plants on it are easy to tap. Unlock it to move, reshape or delete it.</p>
          <div class="button-row">
            <button type="button" class="btn" onClick={() => (keepOpen(f.id), setSelected({ type: 'feature', id: f.id, open: true }))}>
              Unlock
            </button>
          </div>
        </>
      ) : (
        <>
          {/* In a list there's nothing to drag or stack; the bed's ··· menu has Another like this. */}
          {!list && (
            <p class="muted small">
              Drag to move.{' '}
              {geometry === 'circle'
                ? 'Drag the square handle to resize.'
                : f.smooth
                  ? `The curve runs through the square handles: drag one to reshape it; ${touchScreen() ? 'tap twice' : 'double-click'} near the dotted line to add one.`
                  : `Drag a corner to reshape; ${touchScreen() ? 'tap an edge twice' : 'double-click an edge'} to add a corner.`}{' '}
              {!touchScreen() && 'Arrow keys nudge by 1 cm (10 cm with Shift).'}
            </p>
          )}
          {!list && !locked && nudge && <NudgePad nudge={nudge} what={featureLabel(f).toLowerCase()} />}
          <div class="button-row">
            {!list && (
              <>
                <button
                  type="button"
                  class="btn"
                  onClick={() => {
                    const made = { id: null as string | null };
                    commit((g) => {
                      const [next, id] = duplicateFeature(g, f.id);
                      made.id = id;
                      return next;
                    });
                    if (made.id) setSelected(freshTarget({ ...f, id: made.id }));
                  }}
                >
                  Duplicate
                </button>
                <button type="button" class="btn" onClick={() => commit((g) => restack(g, f.id, 'top'))}>
                  Bring to front
                </button>
              </>
            )}
            <button
              type="button"
              class="btn btn-danger"
              onClick={() => {
                const text = deletedMessage(garden, f);
                commit((g) => deleteFeatures(g, [f.id]));
                setSelected(null);
                app.notify(text, { undo: true });
              }}
            >
              Delete
            </button>
          </div>
        </>
      )}
    </div>
  );
}

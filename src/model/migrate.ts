// Brings saved gardens and plants from older versions up to the current shape.
// Bump SCHEMA_VERSION whenever the saved shape changes, and add a step here.

export const SCHEMA_VERSION = 30;

type Raw = Record<string, unknown>;

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

export function migrateGarden(raw: unknown): unknown {
  if (!isObject(raw)) return raw;
  let g: Raw = { ...raw };
  let version = typeof g.schemaVersion === 'number' ? g.schemaVersion : 0;
  if (version > SCHEMA_VERSION) {
    throw new Error(`This file was made by a newer version of the app (schema ${version}). Update the app and try again.`);
  }
  if (version === 0) {
    g = gardenV0toV1(g);
    version = 1;
  }
  if (version === 1) {
    g = gardenV1toV2(g);
    version = 2;
  }
  if (version === 2) {
    // v3 added an optional status to plantings ("growing" for plants already in the ground). Nothing to convert.
    g = { ...g, schemaVersion: 3 };
    version = 3;
  }
  if (version === 3) {
    g = gardenV3toV4(g);
    version = 4;
  }
  if (version === 4) {
    // v5 added surfaces, materials, curved edges and sketches, all optional. Nothing to convert.
    g = { ...g, schemaVersion: 5 };
    version = 5;
  }
  if (version === 5) {
    // v6 added the Potting Shed (places and trays) and frost dates, all optional. Nothing to convert.
    g = { ...g, schemaVersion: 6 };
    version = 6;
  }
  if (version === 6) {
    // v7 added pots and planters, which older versions wouldn't know how to draw. Nothing to convert.
    g = { ...g, schemaVersion: 7 };
    version = 7;
  }
  if (version === 7) {
    // v8 added cold frames, a climate for greenhouses and cold frames, and shed places linked to them. Nothing to convert.
    g = { ...g, schemaVersion: 8 };
    version = 8;
  }
  if (version === 8) {
    // v9 added sowing in batches: a planned sowing date and a batch number on plantings, both optional. Nothing to convert.
    g = { ...g, schemaVersion: 9 };
    version = 9;
  }
  if (version === 9) {
    // v10 added the garden's place name, from a place search. Optional; nothing to convert.
    g = { ...g, schemaVersion: 10 };
    version = 10;
  }
  if (version === 10) {
    // v11 added photos on notes and the harvest log (picks) on plantings, both optional. Nothing to convert.
    g = { ...g, schemaVersion: 11 };
    version = 11;
  }
  if (version === 11) {
    // v12 let plants go on lawns and other soft ground, gave plantings a size, and trees a type. All optional; nothing to convert.
    g = { ...g, schemaVersion: 12 };
    version = 12;
  }
  if (version === 12) {
    // v13 added weeds you keep (keep) and plants you're still waiting on (snoozeUntil) to plantings, both optional. Nothing to convert.
    g = { ...g, schemaVersion: 13 };
    version = 13;
  }
  if (version === 13) {
    // v14 added which way a shed place's window faces (facing), optional. Nothing to convert.
    g = { ...g, schemaVersion: 14 };
    version = 14;
  }
  if (version === 14) {
    // v15 added the feed shelf (feedShelf), optional. Nothing to convert.
    g = { ...g, schemaVersion: 15 };
    version = 15;
  }
  if (version === 15) {
    // v16 added the seed tin (seeds), optional. Nothing to convert.
    g = { ...g, schemaVersion: 16 };
    version = 16;
  }
  if (version === 16) {
    // v17 added cardboard as a ground, and the day it was laid (laidOn), optional. Nothing to convert.
    g = { ...g, schemaVersion: 17 };
    version = 17;
  }
  if (version === 17) {
    // v18 added soil and pH (the garden's and each bed's), trellises, arches and obelisks (support), and next door's
    // trees and houses (nextDoor), all optional. Plants along a fence are ordinary plantings. Nothing to convert.
    g = { ...g, schemaVersion: 18 };
    version = 18;
  }
  if (version === 18) {
    // v19 added the shopping list's ticks (bought), optional. Next year's draft adds ordinary planned plantings. Nothing to convert.
    g = { ...g, schemaVersion: 19 };
    version = 19;
  }
  if (version === 19) {
    // v20 added keeping a garden as a list (view) and how sunny a bed is, as you said (light), both optional. Nothing to convert.
    g = { ...g, schemaVersion: 20 };
    version = 20;
  }
  if (version === 20) {
    // v21 marked plantings planned by next year's draft with the year they're for (draft), optional. Nothing to convert.
    g = { ...g, schemaVersion: 21 };
    version = 21;
  }
  if (version === 21) {
    g = gardenV21toV22(g);
    version = 22;
  }
  // v23: a garden's height (heightM) and whether it's in a frost hollow (frostHollow), both optional: nothing to change.
  if (version === 22) {
    g = { ...g, schemaVersion: 23 };
    version = 23;
  }
  // v24: a bed still to be made (toMake), optional: nothing to change.
  if (version === 23) {
    g = { ...g, schemaVersion: 24 };
    version = 24;
  }
  if (version === 24) {
    g = gardenV24toV25(g);
    version = 25;
  }
  // v26: a balcony's answers, and a pot's cover and pockets. All optional: nothing to change but the version.
  if (version === 25) {
    g = { ...g, schemaVersion: 26 };
    version = 26;
  }
  // v27: a bed worked with hand tools. Optional: nothing to change but the version.
  if (version === 26) {
    g = { ...g, schemaVersion: 27 };
    version = 27;
  }
  // v28: a plant's basedOn (the library plant it was copied from). Optional: nothing to change but the version.
  if (version === 27) {
    g = { ...g, schemaVersion: 28 };
    version = 28;
  }
  // v29: variety on plantings, count on picks, and retired on user plants. All optional: nothing to change but the version.
  if (version === 28) {
    g = { ...g, schemaVersion: 29 };
    version = 29;
  }
  // v30: bed-local Planting.zone for Bed Focus strip planting and automatic reflow. Optional: nothing to change but the version.
  if (version === 29) {
    g = { ...g, schemaVersion: 30 };
    version = 30;
  }
  return g;
}

/**
 * v25: beds that share a name are numbered, as new ones are, so a job can say which it means: "Bed" and "Bed" become
 * "Bed 1" and "Bed 2". The border, fruit cages and names already different are left alone. Nothing else changes.
 */
function gardenV24toV25(g: Raw): Raw {
  const features = Array.isArray(g.features) ? g.features : [];
  const labelOf = (f: unknown): string | null => {
    if (!isObject(f) || f.kind !== 'bed' || f.fruitCage) return null;
    const name = (typeof f.name === 'string' && f.name.trim()) || 'Bed';
    return name === 'Border' ? null : name;
  };
  const labels = features.map(labelOf).filter((l): l is string => !!l);
  const used = new Set(labels);
  const shared = new Set(labels.filter((l, i) => labels.indexOf(l) !== i));
  return {
    ...g,
    schemaVersion: 25,
    features: features.map((f) => {
      const label = labelOf(f);
      if (!label || !shared.has(label)) return f;
      let n = 1;
      while (used.has(`${label} ${n}`)) n++;
      used.add(`${label} ${n}`);
      return { ...(f as Raw), name: `${label} ${n}` };
    }),
  };
}

/**
 * v22: fruit cages (fruitCage), and whether a bed's crops go round in the rotation (rotates), both optional. Beds named
 * as a border, a flower or herb bed, or for fruit start out of the rotation, and one named as a fruit cage is one. Beds
 * holding only perennials and flowers are left out of it as they are, without being marked.
 */
function gardenV21toV22(g: Raw): Raw {
  const features = Array.isArray(g.features) ? g.features : [];
  return {
    ...g,
    schemaVersion: 22,
    features: features.map((f) => {
      if (!isObject(f) || typeof f.name !== 'string' || f.rotates !== undefined) return f;
      const bed = f.kind === 'bed' || (f.kind === 'surface' && f.material === 'soil');
      if (!bed || !/\b(border|flowers?|herbs?|fruit|cage|orchard|soft fruit)\b/i.test(f.name)) return f;
      return { ...f, rotates: false, ...(/\bcage\b/i.test(f.name) ? { fruitCage: true } : {}) };
    }),
  };
}

export function migratePlant(raw: unknown): unknown {
  if (!isObject(raw)) return raw;
  const p: Raw = { ...raw };
  // v0: sowing was a single object; it is now a list.
  if (isObject(p.sowing)) p.sowing = [p.sowing];
  if (typeof p.verified !== 'boolean') p.verified = false;
  if (typeof p.userAdded !== 'boolean') p.userAdded = true;
  return p;
}

// v0 is the shape in the first MVP plan: no version, no wishlist or job log,
// and a single opacity per feature.
function gardenV0toV1(g: Raw): Raw {
  const features = Array.isArray(g.features) ? g.features : [];
  return {
    ...g,
    schemaVersion: 1,
    features: features.map((f) => {
      if (!isObject(f)) return f;
      const { opacity, ...rest } = f;
      if (typeof opacity !== 'number') return rest;
      return { ...rest, opacityInLeaf: opacity, opacityBare: opacity };
    }),
    plantings: Array.isArray(g.plantings) ? g.plantings : [],
    notes: Array.isArray(g.notes) ? g.notes : [],
    wishlist: [],
    jobsDone: [],
  };
}

// v2: a tree's `canopy` became the general `circle` used by any round feature.
function gardenV1toV2(g: Raw): Raw {
  const features = Array.isArray(g.features) ? g.features : [];
  return {
    ...g,
    schemaVersion: 2,
    features: features.map((f) => {
      if (!isObject(f) || !('canopy' in f)) return f;
      const { canopy, ...rest } = f;
      return canopy === undefined ? rest : { ...rest, circle: canopy };
    }),
  };
}

// v4: life stages. "status: growing" (plants already in the ground) became the planted-out stage.
function gardenV3toV4(g: Raw): Raw {
  const plantings = Array.isArray(g.plantings) ? g.plantings : [];
  return {
    ...g,
    schemaVersion: 4,
    plantings: plantings.map((p) => {
      if (!isObject(p) || !('status' in p)) return p;
      const { status, ...rest } = p;
      return status === 'growing' ? { ...rest, stage: 'transplanted' } : rest;
    }),
  };
}

// Checks data coming in from files or storage before it replaces anything.
// Each function returns a list of problems; an empty list means valid.

import {
  FEATURE_KINDS,
  BLOOMS,
  CONTAINERS,
  CROP_KINDS,
  EDGINGS,
  FEED_NEEDS,
  FEED_TIMES,
  POLLINATOR_KINDS,
  POLLINATOR_RATINGS,
  LEAF_SHAPES,
  LIGHT_LEVELS,
  MATERIALS,
  PICK_SIZES,
  PLANT_CATEGORIES,
  PLANT_SIZES,
  PLANT_FORMS,
  SHED_PLACE_KINDS,
  BALCONY_SUN,
  FACINGS,
  SKETCH_COLOURS,
  SKETCH_KINDS,
  GROUND_SOILS,
  SOILS,
  SOWING_FROM,
  SOWING_METHODS,
  STAGES,
  SUPPORTS,
  WEED_SPREADS,
  WINTER_HABITS,
  WINTERING_TYPES,
  ZONE_KINDS,
  type Garden,
  type Plant,
} from './types';

type Raw = Record<string, unknown>;

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isPoint = (v: unknown): boolean => Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]);
const isMonths = (v: unknown): boolean =>
  Array.isArray(v) && v.every((m) => Number.isInteger(m) && m >= 1 && m <= 12);
const isPh = (v: unknown): boolean => isNum(v) && v >= 3.5 && v <= 9;
const oneOf = (list: readonly string[], v: unknown): boolean => isStr(v) && list.includes(v);

export function validateGarden(g: unknown): string[] {
  if (!isObject(g)) return ['The garden is missing or not an object.'];
  const errors: string[] = [];
  const need = (ok: boolean, msg: string) => {
    if (!ok) errors.push(msg);
  };

  need(isNum(g.schemaVersion), 'schemaVersion must be a number.');
  need(isStr(g.name), 'name must be text.');
  need(isNum(g.latitude) && g.latitude >= -90 && g.latitude <= 90, 'latitude must be between -90 and 90.');
  need(isNum(g.longitude) && g.longitude >= -180 && g.longitude <= 180, 'longitude must be between -180 and 180.');
  need(isNum(g.northRotationDeg), 'northRotationDeg must be a number.');
  need(g.placeName === undefined || (isStr(g.placeName) && g.placeName.length <= 120), 'placeName must be text.');
  need(Array.isArray(g.boundary) && g.boundary.every(isPoint), 'boundary must be a list of [x, y] points.');
  need(Array.isArray(g.wishlist) && g.wishlist.every(isStr), 'wishlist must be a list of plant ids.');
  need(
    Array.isArray(g.jobsDone) && g.jobsDone.every((j) => isObject(j) && isStr(j.key) && isStr(j.date)),
    'jobsDone entries need a key and a date.',
  );

  if (!Array.isArray(g.features)) errors.push('features must be a list.');
  else
    g.features.forEach((f, i) => {
      const at = `features[${i}]`;
      if (!isObject(f)) return errors.push(`${at} is not an object.`);
      need(isStr(f.id), `${at} needs an id.`);
      need(oneOf(FEATURE_KINDS, f.kind), `${at} has an unknown kind.`);
      need(Array.isArray(f.footprint) && f.footprint.every(isPoint), `${at}.footprint must be a list of points.`);
      need(f.heightMm === undefined || (isNum(f.heightMm) && f.heightMm >= 0), `${at}.heightMm must be 0 or more.`);
      for (const key of ['opacityInLeaf', 'opacityBare'] as const) {
        const o = f[key];
        need(o === undefined || (isNum(o) && o >= 0 && o <= 1), `${at}.${key} must be between 0 and 1.`);
      }
      need(f.line === undefined || (Array.isArray(f.line) && f.line.length >= 2 && f.line.every(isPoint)), `${at}.line needs two or more points.`);
      need(f.widthMm === undefined || (isNum(f.widthMm) && f.widthMm > 0), `${at}.widthMm must be above 0.`);
      need(
        f.circle === undefined || (isObject(f.circle) && isPoint(f.circle.centre) && isNum(f.circle.radiusMm) && f.circle.radiusMm > 0),
        `${at}.circle needs a centre and a radius above 0.`,
      );
      need(f.material === undefined || oneOf(MATERIALS, f.material), `${at}.material is not a known material.`);
      need(f.laidOn === undefined || (isStr(f.laidOn) && /^\d{4}-\d{2}-\d{2}$/.test(f.laidOn)), `${at}.laidOn must be a date.`);
      need(f.edging === undefined || oneOf(EDGINGS, f.edging), `${at}.edging must be timber, brick or stone.`);
      need(f.smooth === undefined || typeof f.smooth === 'boolean', `${at}.smooth must be true or false.`);
      need(f.controls === undefined || (Array.isArray(f.controls) && f.controls.length >= 3 && f.controls.every(isPoint)), `${at}.controls needs three or more points.`);
      need(
        f.climate === undefined ||
          (isObject(f.climate) && typeof f.climate.heated === 'boolean' && isNum(f.climate.dayGainC) && isNum(f.climate.nightGainC) && f.climate.dayGainC >= 0 && f.climate.nightGainC >= 0 && f.climate.dayGainC <= 30 && f.climate.nightGainC <= 30),
        `${at}.climate needs heated, and day and night gains from 0 to 30 °C.`,
      );
      need(f.treeType === undefined || (isStr(f.treeType) && /^[a-z0-9-]{1,40}$/.test(f.treeType)), `${at}.treeType must be a tree type's id.`);
      need(f.size === undefined || oneOf(PLANT_SIZES, f.size), `${at}.size must be small, medium or large.`);
      need(f.soil === undefined || oneOf(SOILS, f.soil), `${at}.soil is not a known soil.`);
      need(f.ph === undefined || isPh(f.ph), `${at}.ph must be from 3.5 to 9.`);
      need(f.support === undefined || oneOf(SUPPORTS, f.support), `${at}.support must be a trellis, arch or obelisk.`);
      need(f.nextDoor === undefined || typeof f.nextDoor === 'boolean', `${at}.nextDoor must be true or false.`);
      need(f.light === undefined || oneOf(LIGHT_LEVELS, f.light), `${at}.light must be full sun, part shade or shade.`);
      need(f.fruitCage === undefined || typeof f.fruitCage === 'boolean', `${at}.fruitCage must be true or false.`);
      need(f.toMake === undefined || typeof f.toMake === 'boolean', `${at}.toMake must be true or false.`);
      need(f.handTools === undefined || typeof f.handTools === 'boolean', `${at}.handTools must be true or false.`);
      need(f.covered === undefined || typeof f.covered === 'boolean', `${at}.covered must be true or false.`);
      need(f.pockets === undefined || (isNum(f.pockets) && Number.isInteger(f.pockets) && f.pockets >= 1 && f.pockets <= 100), `${at}.pockets must be a whole number from 1 to 100.`);
      need(f.rotates === undefined || typeof f.rotates === 'boolean', `${at}.rotates must be true or false.`);
    });

  need(g.spacing === undefined || g.spacing === 'close' || g.spacing === 'rows', 'spacing must be close or rows.');
  need(g.soil === undefined || oneOf(GROUND_SOILS, g.soil), 'soil must be clay, loam, sandy, chalky or peaty.');
  need(g.soilPh === undefined || isPh(g.soilPh), 'soilPh must be from 3.5 to 9.');
  need(g.view === undefined || g.view === 'list', 'view must be list, or left out for a plan.');

  if (g.trace !== undefined) {
    const t = g.trace;
    need(
      isObject(t) && isNum(t.x) && isNum(t.y) && isNum(t.widthMm) && t.widthMm > 0 && isNum(t.opacity) && typeof t.calibrated === 'boolean',
      'trace needs a position, a width above 0, an opacity and a calibrated flag.',
    );
  }

  if (!Array.isArray(g.plantings)) errors.push('plantings must be a list.');
  else
    g.plantings.forEach((p, i) => {
      const at = `plantings[${i}]`;
      if (!isObject(p)) return errors.push(`${at} is not an object.`);
      need(isStr(p.id) && isStr(p.plantId) && isStr(p.featureId), `${at} needs id, plantId and featureId.`);
      need(isNum(p.x) && isNum(p.y), `${at} needs x and y.`);
      need(p.layout === undefined || oneOf(['single', 'row', 'block'], p.layout), `${at}.layout must be single, row or block.`);
      need(p.endPoint === undefined || isPoint(p.endPoint), `${at}.endPoint must be an [x, y] point.`);
      need(p.count === undefined || (Number.isInteger(p.count) && (p.count as number) >= 1), `${at}.count must be a whole number, 1 or more.`);
      need(p.sownOn === undefined || isStr(p.sownOn), `${at}.sownOn must be a date.`);
      need(p.removedOn === undefined || isStr(p.removedOn), `${at}.removedOn must be a date.`);
      need(p.sowing === undefined || p.sowing === 'indoors' || p.sowing === 'direct', `${at}.sowing must be indoors or direct.`);
      need(p.stage === undefined || oneOf(STAGES, p.stage), `${at}.stage is not a stage.`);
      need(
        p.stageDates === undefined || (isObject(p.stageDates) && Object.entries(p.stageDates).every(([k, v]) => oneOf(STAGES, k) && isStr(v))),
        `${at}.stageDates must give a date for each stage.`,
      );
      need(p.sowBy === undefined || (isStr(p.sowBy) && /^\d{4}-\d{2}-\d{2}$/.test(p.sowBy)), `${at}.sowBy must be a date.`);
      need(
        p.picks === undefined ||
          (Array.isArray(p.picks) &&
            p.picks.every(
              (k) =>
                isObject(k) &&
                isStr(k.date) &&
                isNum(k.grams) &&
                (k.grams as number) >= 0 &&
                (k.size === undefined || oneOf(PICK_SIZES, k.size)) &&
                (k.count === undefined || (Number.isInteger(k.count) && (k.count as number) >= 1 && (k.count as number) <= 100000)),
            )),
        `${at}.picks must each have a date and grams (or a count).`,
      );
      need(p.variety === undefined || (isStr(p.variety) && p.variety.length <= 80), `${at}.variety must be text.`);
      if (p.zone !== undefined) {
        const z = p.zone;
        const unit = (n: unknown): n is number => isNum(n) && n >= 0 && n <= 1;
        need(
          isObject(z) &&
            oneOf(ZONE_KINDS, z.kind) &&
            unit(z.u0) &&
            unit(z.v0) &&
            unit(z.u1) &&
            unit(z.v1) &&
            z.u0 <= z.u1 &&
            z.v0 <= z.v1 &&
            (z.strip === undefined || (Number.isInteger(z.strip) && (z.strip as number) >= 0 && (z.strip as number) <= 50)),
          `${at}.zone must have a valid kind, normalized bounds (0 to 1), and optional strip index.`,
        );
      }
      need(
        p.batch === undefined ||
          (isObject(p.batch) && isStr(p.batch.group) && Number.isInteger(p.batch.n) && Number.isInteger(p.batch.of) && (p.batch.n as number) >= 1 && (p.batch.n as number) <= (p.batch.of as number)),
        `${at}.batch needs a group and which batch it is, of how many.`,
      );
      need(p.size === undefined || oneOf(PLANT_SIZES, p.size), `${at}.size must be small, medium or large.`);
      need(p.keep === undefined || typeof p.keep === 'boolean', `${at}.keep must be true or false.`);
      need(p.snoozeUntil === undefined || (isStr(p.snoozeUntil) && /^\d{4}-\d{2}-\d{2}$/.test(p.snoozeUntil)), `${at}.snoozeUntil must be a date.`);
      need(p.draft === undefined || (Number.isInteger(p.draft) && (p.draft as number) >= 2000 && (p.draft as number) <= 2200), `${at}.draft must be a year.`);
      for (const key of ['spreadMm', 'heightMm'] as const) {
        const v = p[key];
        need(v === undefined || (isNum(v) && v > 0 && v <= 50000), `${at}.${key} must be above 0 and at most 50 m.`);
      }
    });

  if (g.sketches !== undefined) {
    if (!Array.isArray(g.sketches)) errors.push('sketches must be a list.');
    else
      g.sketches.forEach((k, i) => {
        const at = `sketches[${i}]`;
        if (!isObject(k)) return errors.push(`${at} is not an object.`);
        need(isStr(k.id) && oneOf(SKETCH_KINDS, k.kind) && oneOf(SKETCH_COLOURS, k.colour), `${at} needs an id, a kind and a colour.`);
        need(Array.isArray(k.points) && k.points.length >= 1 && k.points.every(isPoint), `${at}.points must be a list of points.`);
        need(isNum(k.widthMm) && k.widthMm > 0, `${at}.widthMm must be above 0.`);
        need(k.text === undefined || isStr(k.text), `${at}.text must be text.`);
      });
  }

  const monthDay = (v: unknown) => v === undefined || (isStr(v) && /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v));
  need(monthDay(g.lastFrost) && monthDay(g.firstFrost), 'frost dates must be MM-DD.');
  need(g.heightM === undefined || (isNum(g.heightM) && g.heightM >= -10 && g.heightM <= 1400), 'heightM must be a height in the UK, in metres.');
  need(g.frostHollow === undefined || typeof g.frostHollow === 'boolean', 'frostHollow must be true or false.');
  if (g.balcony !== undefined) {
    const b = g.balcony;
    need(isObject(b), 'balcony must be an object.');
    if (isObject(b)) {
      need(b.facing === undefined || oneOf(FACINGS, b.facing), 'balcony.facing must be a compass point, such as south-east.');
      need(b.sun === undefined || oneOf(BALCONY_SUN, b.sun), 'balcony.sun must be most, half or little.');
      need(b.roof === undefined || typeof b.roof === 'boolean', 'balcony.roof must be true or false.');
      need(b.windy === undefined || typeof b.windy === 'boolean', 'balcony.windy must be true or false.');
    }
  }
  if (g.seeds !== undefined) {
    if (!Array.isArray(g.seeds)) errors.push('seeds must be a list.');
    else
      g.seeds.forEach((k, i) => {
        const at = `seeds[${i}]`;
        if (!isObject(k)) return errors.push(`${at} is not an object.`);
        need(isStr(k.id) && isStr(k.plantId) && isStr(k.addedOn), `${at} needs an id, a plant and the date it was added.`);
        need(k.name === undefined || (isStr(k.name) && k.name.length <= 80), `${at}.name must be text.`);
        need(k.count === undefined || (Number.isInteger(k.count) && (k.count as number) >= 0), `${at}.count must be a whole number.`);
        need(k.sowBy === undefined || (isStr(k.sowBy) && /^\d{4}-(0[1-9]|1[0-2])$/.test(k.sowBy)), `${at}.sowBy must be a year and month.`);
        need(k.photo === undefined || (isStr(k.photo) && /^[\w-]{1,40}$/.test(k.photo)), `${at}.photo must be a photo's id.`);
        need(k.price === undefined || (isNum(k.price) && k.price >= 0 && k.price < 1000), `${at}.price must be in pounds.`);
      });
  }
  need(
    g.bought === undefined || (Array.isArray(g.bought) && g.bought.every((b) => isObject(b) && isStr(b.key) && b.key.length <= 120 && isStr(b.date) && /^\d{4}-\d{2}-\d{2}$/.test(b.date))),
    'bought entries need a key and a date.',
  );
  need(g.feedShelf === undefined || (Array.isArray(g.feedShelf) && g.feedShelf.every((f) => isStr(f) && /^[a-z0-9-]{1,40}$/.test(f))), 'feedShelf must be a list of feed ids.');
  const placeIds = new Set<string>();
  if (g.shedPlaces !== undefined) {
    if (!Array.isArray(g.shedPlaces)) errors.push('shedPlaces must be a list.');
    else
      g.shedPlaces.forEach((pl, i) => {
        const ok = isObject(pl) && isStr(pl.id) && oneOf(SHED_PLACE_KINDS, pl.kind) && isStr(pl.name) && Number.isInteger(pl.shelves) && (pl.shelves as number) >= 1 && Number.isInteger(pl.slots) && (pl.slots as number) >= 1;
        need(ok, `shedPlaces[${i}] needs an id, a kind, a name, and shelves and slots of 1 or more.`);
        need(!isObject(pl) || pl.featureId === undefined || isStr(pl.featureId), `shedPlaces[${i}].featureId must be text.`);
        need(!isObject(pl) || pl.facing === undefined || oneOf(FACINGS, pl.facing), `shedPlaces[${i}].facing must be a compass point, such as south-east.`);
        if (ok) placeIds.add(pl.id as string);
      });
  }
  if (g.trays !== undefined) {
    if (!Array.isArray(g.trays)) errors.push('trays must be a list.');
    else
      g.trays.forEach((t, i) => {
        const at = `trays[${i}]`;
        if (!isObject(t)) return errors.push(`${at} is not an object.`);
        need(isStr(t.id) && isStr(t.plantId) && oneOf(CONTAINERS, t.container) && Number.isInteger(t.count) && (t.count as number) >= 1 && isStr(t.sownOn), `${at} needs an id, a plant, a container, a count and a sowing date.`);
        need(t.stage === undefined || t.stage === 'germinated' || t.stage === 'hardening', `${at}.stage must be germinated or hardening.`);
        need(t.stageDates === undefined || (isObject(t.stageDates) && Object.entries(t.stageDates).every(([k, v]) => (k === 'germinated' || k === 'hardening') && isStr(v))), `${at}.stageDates must give a date for each stage.`);
        need(isStr(t.placeId) && placeIds.has(t.placeId) && Number.isInteger(t.shelf) && Number.isInteger(t.slot) && (t.shelf as number) >= 0 && (t.slot as number) >= 0, `${at} must be on a shelf of a place in the shed.`);
      });
  }

  if (!Array.isArray(g.notes)) errors.push('notes must be a list.');
  else
    g.notes.forEach((n, i) => {
      if (!isObject(n) || !isStr(n.id) || !isStr(n.date) || !isStr(n.text))
        errors.push(`notes[${i}] needs an id, a date and text.`);
      else if ((n.featureId !== undefined && !isStr(n.featureId)) || (n.plantingId !== undefined && !isStr(n.plantingId)))
        errors.push(`notes[${i}] can only be attached by id.`);
      else if (n.photo !== undefined && !(isStr(n.photo) && /^[\w-]{1,40}$/.test(n.photo))) errors.push(`notes[${i}].photo must be a photo's id.`);
    });

  return errors;
}

export function validatePlant(p: unknown): string[] {
  if (!isObject(p)) return ['The plant is not an object.'];
  const name = isStr(p.commonName) ? p.commonName : isStr(p.id) ? p.id : 'plant';
  const errors: string[] = [];
  const need = (ok: boolean, msg: string) => {
    if (!ok) errors.push(`${name}: ${msg}`);
  };

  need(isStr(p.id) && p.id.length > 0, 'needs an id.');
  need(isStr(p.commonName) && p.commonName.trim().length > 0, 'needs a common name.');
  need(oneOf(PLANT_CATEGORIES, p.category), 'has an unknown category.');
  need(isObject(p.conditions) && oneOf(LIGHT_LEVELS, p.conditions.light), 'needs a light level.');
  need(isObject(p.size) && isNum(p.size.spacingMm) && p.size.spacingMm > 0, 'needs a spacing above 0 mm.');
  if (isObject(p.size) && p.size.closeSpacingMm !== undefined) need(isNum(p.size.closeSpacingMm) && p.size.closeSpacingMm > 0, 'close spacing must be above 0 mm.');
  need(typeof p.verified === 'boolean', 'needs verified true or false.');
  need(typeof p.userAdded === 'boolean', 'needs userAdded true or false.');

  if (p.sowing !== undefined)
    need(
      Array.isArray(p.sowing) &&
        p.sowing.every((s) => isObject(s) && oneOf(SOWING_METHODS, s.method) && isMonths(s.months) && (s.from === undefined || oneOf(SOWING_FROM, s.from))),
      'sowing entries need a method and months 1 to 12, and come from seed, sets, cloves or tubers.',
    );
  if (p.plantOutMonths !== undefined) need(isMonths(p.plantOutMonths), 'plantOutMonths must be months 1 to 12.');
  if (p.flowerMonths !== undefined) need(isMonths(p.flowerMonths), 'flowerMonths must be months 1 to 12.');
  if (p.cropping !== undefined)
    need(isObject(p.cropping) && isMonths(p.cropping.harvestMonths), 'harvestMonths must be months 1 to 12.');
  if (p.companions !== undefined)
    need(
      isObject(p.companions) &&
        Array.isArray(p.companions.good) &&
        Array.isArray(p.companions.avoid) &&
        [...p.companions.good, ...p.companions.avoid].every(isStr),
      'companions need good and avoid lists of plant ids.',
    );
  if (p.wintering !== undefined)
    need(isObject(p.wintering) && oneOf(WINTERING_TYPES, p.wintering.type), 'has an unknown wintering type.');
  if (p.lifePath !== undefined)
    need(
      isObject(p.lifePath) && Object.entries(p.lifePath).every(([k, v]) => ((k === 'flowering' || k === 'perennial') && typeof v === 'boolean') || (k === 'winter' && oneOf(WINTER_HABITS, v))),
      'lifePath can only hold flowering and perennial, true or false, and winter: evergreen, deciduous or dies-back.',
    );
  if (p.stageTips !== undefined)
    need(
      isObject(p.stageTips) && Object.entries(p.stageTips).every(([k, v]) => oneOf(STAGES, k) && Array.isArray(v) && v.every(isStr)),
      'stageTips must be lists of advice for each stage.',
    );
  if (p.art !== undefined) {
    const a = p.art;
    const colour = (c: unknown) => isStr(c) && /^#[0-9a-f]{6}$/i.test(c);
    need(
      isObject(a) &&
        oneOf(PLANT_FORMS, a.form) &&
        oneOf(LEAF_SHAPES, a.leaf) &&
        colour(a.foliage) &&
        (a.flower === undefined || colour(a.flower)) &&
        (a.bloom === undefined || oneOf(BLOOMS, a.bloom)) &&
        (a.crop === undefined || (isObject(a.crop) && oneOf(CROP_KINDS, a.crop.kind) && colour(a.crop.colour))),
      'art needs a form, a leaf shape and #rrggbb colours.',
    );
  }
  if (p.germinationDays !== undefined)
    need(
      Array.isArray(p.germinationDays) && p.germinationDays.length === 2 && p.germinationDays.every((d) => Number.isInteger(d) && d >= 1) && (p.germinationDays[0] as number) <= (p.germinationDays[1] as number),
      'germinationDays must be [fewest, most] days.',
    );
  if (p.growth !== undefined) {
    const gr = p.growth;
    need(
      isObject(gr) &&
        Object.keys(gr).every((k) => k === 'days' || k === 'from' || k === 'baseC') &&
        (gr.days === undefined ||
          (Array.isArray(gr.days) && gr.days.length === 2 && gr.days.every((d) => Number.isInteger(d) && d >= 1 && d <= 400) && (gr.days[0] as number) <= (gr.days[1] as number))) &&
        (gr.from === undefined || gr.from === 'sowing' || gr.from === 'planting') &&
        (gr.baseC === undefined || (isNum(gr.baseC) && gr.baseC >= 0 && gr.baseC <= 20)),
      'growth can hold days ([fewest, most], up to 400), from ("sowing" or "planting") and baseC (0 to 20 °C).',
    );
  }
  if (p.image !== undefined)
    need(
      isObject(p.image) && isStr(p.image.url) && isStr(p.image.credit) && isStr(p.image.licence) && isStr(p.image.sourceUrl),
      'image needs url, credit, licence and sourceUrl.',
    );
  if (p.weed !== undefined)
    need(
      isObject(p.weed) && oneOf(WEED_SPREADS, p.weed.spreads) && isStr(p.weed.removal) && p.weed.removal.length > 0 && (p.weed.wildlife === undefined || isStr(p.weed.wildlife)),
      'weed needs how it spreads (seed, roots or both) and how to remove it.',
    );
  need(p.category !== 'weed' || p.weed !== undefined, 'a weed needs its weed details.');
  if (p.family !== undefined) need(isStr(p.family) && /^[A-Z][a-z]+aceae$/.test(p.family), 'family must be a botanical family, such as Brassicaceae.');
  if (p.pollinators !== undefined) {
    const x = p.pollinators;
    need(
      isObject(x) &&
        oneOf(POLLINATOR_RATINGS, x.rating) &&
        (x.rating === 'none'
          ? x.visitors === undefined && x.months === undefined
          : Array.isArray(x.visitors) && x.visitors.length > 0 && x.visitors.every((v) => oneOf(POLLINATOR_KINDS, v)) && isMonths(x.months) && (x.months as number[]).length > 0),
      'pollinators need a rating (none, some or good), and for some or good, who visits and the months.',
    );
  }
  if (p.varietyOf !== undefined) need(isStr(p.varietyOf) && isStr(p.variety) && (p.variety as string).trim().length > 0, 'a variety needs the plant it is a variety of and its name.');
  if (p.basedOn !== undefined) need(isStr(p.basedOn), 'basedOn must be the id of the plant it was copied from.');
  if (p.retired !== undefined) need(typeof p.retired === 'boolean', 'retired must be true or false.');
  if (p.feeding !== undefined) {
    const f = p.feeding;
    need(
      isObject(f) &&
        oneOf(FEED_NEEDS, f.need) &&
        Array.isArray(f.steps) &&
        f.steps.every(
          (s) =>
            isObject(s) &&
            oneOf(FEED_TIMES, s.when) &&
            isStr(s.feed) &&
            /^[a-z0-9-]+$/.test(s.feed) &&
            (s.every === undefined || (Number.isInteger(s.every) && (s.every as number) >= 7 && (s.every as number) <= 60)) &&
            (s.months === undefined || isMonths(s.months)) &&
            (s.note === undefined || isStr(s.note)),
        ) &&
        (f.avoid === undefined || (Array.isArray(f.avoid) && f.avoid.every(isStr))),
      'feeding needs how hungry it is (hungry, moderate or light) and steps, each with a time and a feed.',
    );
  }

  return errors;
}

/** More than this in one planting is almost always a mistake, and slow to draw. */
export const MAX_PLANTS = 5000;

/** How far anything can be from the middle of the plan, in mm: a kilometre is far beyond any garden. */
export const PLAN_LIMIT_MM = 1_000_000;

/**
 * What a file can't be allowed to bring in, though every value is the right kind: sizes no garden could have, which
 * only a damaged or edited file holds, and which would stop the app drawing. Asked of files, not of what's already kept.
 */
export function gardenOutOfBounds(g: Garden): string[] {
  const far = (points: readonly (readonly number[])[]) => points.some((p) => Math.abs(p[0]!) > PLAN_LIMIT_MM || Math.abs(p[1]!) > PLAN_LIMIT_MM);
  const errors: string[] = [];
  if (far(g.boundary)) errors.push('boundary reaches further than a kilometre.');
  g.features.forEach((f, i) => {
    const points = [...f.footprint, ...(f.line ?? []), ...(f.controls ?? []), ...(f.circle ? [f.circle.centre] : [])];
    if (far(points) || (f.circle?.radiusMm ?? 0) > PLAN_LIMIT_MM || (f.widthMm ?? 0) > PLAN_LIMIT_MM) errors.push(`features[${i}] reaches further than a kilometre.`);
  });
  g.plantings.forEach((p, i) => {
    if (far([[p.x, p.y], ...(p.endPoint ? [p.endPoint] : [])])) errors.push(`plantings[${i}] reaches further than a kilometre.`);
    if ((p.count ?? 0) > MAX_PLANTS) errors.push(`plantings[${i}] has more plants than one planting can hold (${MAX_PLANTS}).`);
  });
  (g.sketches ?? []).forEach((k, i) => {
    if (far(k.points)) errors.push(`sketches[${i}] reaches further than a kilometre.`);
  });
  return errors;
}

/** A real calendar day, written YYYY-MM-DD (or an ISO UTC timestamp starting with one). */
const isRealDay = (v: string): boolean => {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
};

/**
 * What a restore can't use though it is the right shape: dates that aren't real days, ids used twice, and plants in a
 * bed that isn't there. Asked only of a file being restored, never of the garden the app keeps. Plain-English messages;
 * empty when the data is usable.
 */
export function unusable(state: { garden: Garden; userPlants: Plant[] }): string[] {
  const g = state.garden;
  const errors: string[] = [];
  const add = (m: string) => {
    if (!errors.includes(m)) errors.push(m);
  };

  const dates: unknown[] = [];
  const stageDates = (o: unknown) => (o && typeof o === 'object' ? dates.push(...Object.values(o)) : 0);
  g.features.forEach((f) => dates.push(f.laidOn));
  g.plantings.forEach((p) => {
    dates.push(p.sownOn, p.removedOn, p.sowBy, p.snoozeUntil);
    stageDates(p.stageDates);
    (p.picks ?? []).forEach((k) => dates.push(k.date));
  });
  g.jobsDone.forEach((j) => dates.push(j.date));
  (g.bought ?? []).forEach((b) => dates.push(b.date));
  (g.seeds ?? []).forEach((k) => dates.push(k.addedOn));
  (g.trays ?? []).forEach((t) => {
    dates.push(t.sownOn);
    stageDates(t.stageDates);
  });
  g.notes.forEach((n) => dates.push(n.date));
  // An empty string is a date left blank by an older save: harmless, so it isn't a reason to refuse someone's own copy.
  const bad = dates.find((d) => typeof d === 'string' && d !== '' && !isRealDay(d));
  if (bad !== undefined) add(`This file has a date that isn't a real day (${bad as string}), so it can't be restored.`);

  const dup = (list: readonly { id: string }[] | undefined) => new Set((list ?? []).map((x) => x.id)).size !== (list ?? []).length;
  if (dup(g.features)) add("Two beds in this file share one id, so it can't be restored.");
  if (dup(g.plantings)) add("Two plantings in this file share one id, so it can't be restored.");
  if ([state.userPlants, g.seeds, g.trays, g.shedPlaces, g.sketches].some(dup)) add("Two things in this file share one id, so it can't be restored.");

  const beds = new Set(g.features.map((f) => f.id));
  if (g.plantings.some((p) => !beds.has(p.featureId))) add("A plant in this file sits in a bed that isn't there, so it can't be restored.");
  return errors;
}

// Type guards for callers that have just validated.
export const isValidGarden = (g: unknown): g is Garden => validateGarden(g).length === 0;
export const isValidPlant = (p: unknown): p is Plant => validatePlant(p).length === 0;

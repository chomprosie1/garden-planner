// Stylized 3D botanical geometry for the unified maquette planner.
//
// Each plant prototype (or tree) is sculpted from matte, vertex-coloured low-poly
// parts merged into a single BufferGeometry with identical attributes
// (`position`, `normal`, `color`). One PlantGroup therefore renders in a single
// InstancedMesh draw call, keeping mobile GPUs fast while giving every bed a
// warm, tactile botanical feel.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hashString, mixHex, seeded, shadeHex, type Look } from '../art/plants';
import type { PlantArt } from '../model/types';
import { TRUNK_SHARE, type Tree3 } from '../three/scene';

const M = 1 / 1000;
const TAU = Math.PI * 2;

interface PartOpts {
  shade?: number;
  /** Darkens bottom vertices and warms/brightens upper vertices for gentle depth. */
  verticalGradient?: number;
}

/**
 * Normalizes a geometry part for safe merging: converts indexed → non-indexed,
 * strips `uv` so attribute sets match, guarantees normals, and writes a linear
 * RGB `color` attribute.
 */
function preparePart(geo: THREE.BufferGeometry, colorHex: string, opts: PartOpts = {}): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  if (g.hasAttribute('uv')) g.deleteAttribute('uv');
  if (g.hasAttribute('tangent')) g.deleteAttribute('tangent');
  g.computeVertexNormals();

  const pos = g.getAttribute('position');
  const count = pos.count;
  const baseHex = opts.shade ? shadeHex(colorHex, opts.shade) : colorHex;
  const base = new THREE.Color(baseHex);
  const colors = new Float32Array(count * 3);
  const grad = opts.verticalGradient ?? 0;

  if (grad !== 0 && count > 0) {
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < count; i++) {
      const y = pos.getY(i);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const span = Math.max(1e-4, maxY - minY);
    const dark = base.clone().multiplyScalar(Math.max(0.4, 1 - grad));
    const light = base.clone().lerp(new THREE.Color('#fff9ec'), grad * 0.45);
    const tmp = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const t = (pos.getY(i) - minY) / span;
      tmp.copy(dark).lerp(light, t);
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }
  } else {
    for (let i = 0; i < count; i++) {
      colors[i * 3] = base.r;
      colors[i * 3 + 1] = base.g;
      colors[i * 3 + 2] = base.b;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

/** Merges prepared parts and disposes the temporary geometries. */
function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (parts.length === 0) {
    const empty = new THREE.BufferGeometry();
    empty.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    empty.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
    empty.setAttribute('color', new THREE.Float32BufferAttribute([], 3));
    return empty;
  }
  if (parts.length === 1) return parts[0]!;
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('Failed to merge botanical geometry parts.');
  }
  merged.computeBoundingSphere();
  return merged;
}

/** Gently sculpted matte leaf puff (low-poly sphere with deterministic facets). */
function puff(rx: number, ry: number, rz: number, segW = 7, segH = 5, wobble = 0.08, seed = 1): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, segW, segH);
  const pos = g.getAttribute('position');
  const rnd = seeded(seed);
  const p1 = rnd() * TAU;
  const p2 = rnd() * TAU;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const k = 1 + wobble * Math.sin(x * 3.1 + p1) * Math.cos(z * 2.9 + p2) * (0.6 + 0.4 * Math.abs(y));
    pos.setXYZ(i, x * rx * k, y * ry * k, z * rz * k);
  }
  pos.needsUpdate = true;
  return g;
}

/** A curved, cupped 3D leaf blade starting at the origin and extending along +Z. */
function curvedLeaf(len: number, width: number, archHeight: number, droop = 0.35, segs = 4): THREE.BufferGeometry {
  const pos: number[] = [];
  const rowPts = (t: number): [THREE.Vector3, THREE.Vector3, THREE.Vector3] => {
    const z = t * len;
    const w = width * Math.sin(Math.pow(t, 0.72) * Math.PI);
    const yMid = Math.sin(t * Math.PI * 0.85) * archHeight - t * t * droop * len;
    const cup = w * 0.22;
    return [
      new THREE.Vector3(-w * 0.5, yMid + cup, z),
      new THREE.Vector3(0, yMid, z),
      new THREE.Vector3(w * 0.5, yMid + cup, z),
    ];
  };
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    const [l0, m0, r0] = rowPts(t0);
    const [l1, m1, r1] = rowPts(t1);
    // Top faces
    pos.push(
      l0.x, l0.y, l0.z, m0.x, m0.y, m0.z, m1.x, m1.y, m1.z,
      l0.x, l0.y, l0.z, m1.x, m1.y, m1.z, l1.x, l1.y, l1.z,
      m0.x, m0.y, m0.z, r0.x, r0.y, r0.z, r1.x, r1.y, r1.z,
      m0.x, m0.y, m0.z, r1.x, r1.y, r1.z, m1.x, m1.y, m1.z,
    );
    // Underside faces with slight vertical offset so both sides light cleanly
    const off = -Math.max(0.002, len * 0.025);
    pos.push(
      l0.x, l0.y + off, l0.z, m1.x, m1.y + off, m1.z, m0.x, m0.y + off, m0.z,
      l0.x, l0.y + off, l0.z, l1.x, l1.y + off, l1.z, m1.x, m1.y + off, m1.z,
      m0.x, m0.y + off, m0.z, r1.x, r1.y + off, r1.z, r0.x, r0.y + off, r0.z,
      m0.x, m0.y + off, m0.z, m1.x, m1.y + off, m1.z, r1.x, r1.y + off, r1.z,
    );
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/** A slender tapered rod between two 3D points (stem, bamboo cane, twig). */
function rod(a: THREE.Vector3, b: THREE.Vector3, rBottom: number, rTop: number, segs = 5): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = Math.max(1e-4, dir.length());
  const g = new THREE.CylinderGeometry(rTop, rBottom, len, segs);
  g.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  const m = new THREE.Matrix4().compose(a, q, new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(m);
  return g;
}

/** Adds a single stylized 3D bloom cluster at (x, y, z). */
function addBloom(parts: THREE.BufferGeometry[], art: PlantArt, x: number, y: number, z: number, size: number, rnd: () => number): void {
  const col = art.flower ?? '#f4f1e6';
  const bloom = art.bloom ?? 'daisy';
  const centerCol = bloom === 'big' ? '#6b4724' : '#edc44f';

  switch (bloom) {
    case 'cup': {
      const cup = new THREE.CylinderGeometry(size * 0.65, size * 0.25, size * 0.9, 6);
      cup.translate(x, y + size * 0.45, z);
      parts.push(preparePart(cup, col, { verticalGradient: 0.16 }));
      break;
    }
    case 'spike': {
      const spike = new THREE.ConeGeometry(size * 0.34, size * 2.2, 6);
      spike.rotateZ((rnd() - 0.5) * 0.18);
      spike.rotateX((rnd() - 0.5) * 0.18);
      spike.translate(x, y + size * 1.0, z);
      parts.push(preparePart(spike, col, { verticalGradient: 0.2 }));
      break;
    }
    case 'umbel': {
      const dome = new THREE.SphereGeometry(size * 0.72, 7, 5, 0, TAU, 0, Math.PI * 0.62);
      dome.translate(x, y, z);
      parts.push(preparePart(dome, col, { verticalGradient: 0.14 }));
      break;
    }
    case 'big': {
      const petals = puff(size * 1.05, size * 0.42, size * 1.05, 8, 4, 0.12, Math.floor(rnd() * 999));
      petals.translate(x, y, z);
      parts.push(preparePart(petals, col, { verticalGradient: 0.12 }));
      const core = new THREE.SphereGeometry(size * 0.36, 6, 4);
      core.scale(1, 0.65, 1);
      core.translate(x, y + size * 0.22, z);
      parts.push(preparePart(core, centerCol));
      break;
    }
    default: {
      // Daisy: flat petal disc + warm button centre
      const disc = new THREE.CylinderGeometry(size * 0.72, size * 0.48, size * 0.22, 6);
      disc.rotateX((rnd() - 0.5) * 0.28);
      disc.rotateZ((rnd() - 0.5) * 0.28);
      disc.translate(x, y, z);
      parts.push(preparePart(disc, col, { shade: (rnd() - 0.5) * 0.08 }));
      const dot = new THREE.SphereGeometry(size * 0.26, 5, 4);
      dot.translate(x, y + size * 0.12, z);
      parts.push(preparePart(dot, centerCol));
    }
  }
}

/** Leaf width multiplier from PlantArt['leaf']. */
function leafWidthFactor(leaf: PlantArt['leaf']): number {
  switch (leaf) {
    case 'needle': return 0.16;
    case 'strap': return 0.22;
    case 'feathery': return 0.34;
    case 'round': return 0.52;
    case 'lobed': return 0.44;
    default: return 0.4;
  }
}

/**
 * Builds a single merged matte 3D prototype geometry for a plant group.
 * Coordinates are metres, resting at y = 0, centred at (0, 0) in XZ.
 */
export function buildPlantGeometry(art: PlantArt, look: Look, spreadMm: number, heightMm: number, seed: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const rnd = seeded(seed);
  const fullR = Math.max(0.03, (spreadMm * M) / 2);
  const fullH = Math.max(0.035, heightMm * M);
  const foliage = look.seedling ? mixHex(art.foliage, '#cfe391', 0.42) : art.foliage;

  if (look.dormant) {
    // Subtle low crown stubs at soil level.
    const crownCol = '#6b533b';
    const stubCount = 5;
    for (let i = 0; i < stubCount; i++) {
      const a = (i / stubCount) * TAU + rnd() * 0.5;
      const len = Math.max(0.03, Math.min(0.11, fullR * 0.28));
      const tilt = 0.25 + rnd() * 0.35;
      const tip = new THREE.Vector3(Math.cos(a) * len * Math.sin(tilt), len * Math.cos(tilt), Math.sin(a) * len * Math.sin(tilt));
      parts.push(preparePart(rod(new THREE.Vector3(0, 0, 0), tip, Math.max(0.006, len * 0.12), Math.max(0.003, len * 0.06), 4), crownCol, { shade: (rnd() - 0.5) * 0.12 }));
    }
    return mergeParts(parts);
  }

  if (look.seedling) {
    // Fresh cotyledons on a delicate stem.
    const h = Math.max(0.04, Math.min(0.14, fullH * 0.35));
    const r = Math.max(0.025, Math.min(0.09, fullR * 0.38));
    const blades = art.form === 'clump' || art.form === 'grass' || art.form === 'bulb';
    parts.push(preparePart(rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, h * 0.72, 0), Math.max(0.003, r * 0.08), Math.max(0.002, r * 0.06), 4), shadeHex(foliage, 0.1)));
    const n = blades ? 3 : 2;
    const a0 = rnd() * TAU;
    for (let i = 0; i < n; i++) {
      const leaf = curvedLeaf(r, blades ? r * 0.32 : r * 0.68, h * 0.32, blades ? 0.15 : 0.08, 3);
      leaf.rotateY(a0 + (i / n) * TAU);
      leaf.translate(0, h * 0.68, 0);
      parts.push(preparePart(leaf, foliage, { shade: (rnd() - 0.5) * 0.1 }));
    }
    return mergeParts(parts);
  }

  if (look.bare) {
    const bark = '#6e563f';
    const scale = Math.max(0.45, look.grow);
    const r = fullR * scale;
    const h = fullH * scale;
    const n = art.form === 'climber' ? 4 : 6;
    if (art.form === 'climber') {
      parts.push(preparePart(rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, h, 0), Math.max(0.009, r * 0.045), Math.max(0.006, r * 0.03), 5), '#b79764'));
    }
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rnd() * 0.4;
      const base = new THREE.Vector3(0, h * (art.form === 'climber' ? 0.15 + (i / n) * 0.5 : 0.05), 0);
      const mid = new THREE.Vector3(Math.cos(a) * r * 0.38, h * (0.45 + rnd() * 0.15), Math.sin(a) * r * 0.38);
      const tip = new THREE.Vector3(Math.cos(a + (rnd() - 0.5) * 0.4) * r * 0.68, h * (0.78 + rnd() * 0.2), Math.sin(a + (rnd() - 0.5) * 0.4) * r * 0.68);
      const rad = Math.max(0.005, Math.min(0.02, r * 0.045));
      parts.push(preparePart(rod(base, mid, rad, rad * 0.65, 4), bark));
      parts.push(preparePart(rod(mid, tip, rad * 0.65, rad * 0.32, 4), bark, { shade: 0.08 }));
    }
    return mergeParts(parts);
  }

  // Normal growing / flowering / harvesting state
  const scale = look.ghost ? 1 : Math.max(0.35, look.grow);
  const r = fullR * scale;
  const h = fullH * scale;
  const wf = leafWidthFactor(art.leaf);
  const flowerSpots: THREE.Vector3[] = [];
  const cropSpots: THREE.Vector3[] = [];

  switch (art.form) {
    case 'rosette': {
      const stemTint = look.crop && art.crop?.kind === 'stem' ? art.crop.colour : null;
      const outer = 7;
      for (let i = 0; i < outer; i++) {
        const a = (i / outer) * TAU + (rnd() - 0.5) * 0.25;
        const leaf = curvedLeaf(r * (0.85 + rnd() * 0.18), r * (0.45 + wf * 0.45), h * 0.48, 0.22, 3);
        leaf.rotateY(a);
        leaf.translate(0, Math.max(0.006, h * 0.06), 0);
        parts.push(preparePart(leaf, foliage, { shade: -0.06 + (rnd() - 0.5) * 0.08, verticalGradient: 0.18 }));
        if (stemTint) {
          const petiole = rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(Math.sin(a) * r * 0.42, h * 0.26, Math.cos(a) * r * 0.42), Math.max(0.006, r * 0.045), Math.max(0.004, r * 0.03), 4);
          parts.push(preparePart(petiole, stemTint));
        }
      }
      const inner = 5;
      const twist = rnd() * 0.6 + 0.4;
      for (let i = 0; i < inner; i++) {
        const a = twist + (i / inner) * TAU + (rnd() - 0.5) * 0.2;
        const leaf = curvedLeaf(r * 0.58, r * (0.36 + wf * 0.35), h * 0.72, 0.08, 3);
        leaf.rotateY(a);
        leaf.translate(0, Math.max(0.01, h * 0.14), 0);
        parts.push(preparePart(leaf, foliage, { shade: 0.08 + (rnd() - 0.5) * 0.08, verticalGradient: 0.14 }));
      }
      if (look.crop && art.crop?.kind === 'head') {
        const head = puff(r * 0.36, Math.min(h * 0.48, r * 0.34), r * 0.36, 7, 5, 0.09, seed + 19);
        head.translate(0, Math.min(h * 0.36, r * 0.28), 0);
        parts.push(preparePart(head, art.crop.colour, { verticalGradient: 0.18 }));
      } else if (look.crop && art.crop?.kind === 'root') {
        const shoulder = new THREE.SphereGeometry(r * 0.24, 7, 5);
        shoulder.scale(1, 0.65, 1);
        shoulder.translate(0, r * 0.05, 0);
        parts.push(preparePart(shoulder, art.crop.colour, { verticalGradient: 0.15 }));
      }
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + rnd() * 0.5;
        flowerSpots.push(new THREE.Vector3(Math.cos(a) * r * 0.45, h * 0.85, Math.sin(a) * r * 0.45));
      }
      break;
    }

    case 'clump':
    case 'grass': {
      const isGrass = art.form === 'grass';
      const n = isGrass ? 13 : 9;
      if (!isGrass && look.crop && art.crop?.kind === 'root') {
        const bulb = new THREE.SphereGeometry(r * 0.28, 7, 5);
        bulb.scale(1, 0.72, 1);
        bulb.translate(0, r * 0.06, 0);
        parts.push(preparePart(bulb, art.crop.colour, { verticalGradient: 0.14 }));
      } else if (!isGrass) {
        const collar = new THREE.CylinderGeometry(r * 0.12, r * 0.16, Math.min(h * 0.22, 0.14), 6);
        collar.translate(0, Math.min(h * 0.11, 0.07), 0);
        parts.push(preparePart(collar, mixHex(foliage, '#e6e0c8', 0.5)));
      }
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + (rnd() - 0.5) * 0.28;
        const innerRing = i % 3 === 0;
        const bladeLen = r * (innerRing ? 0.68 : 0.96) * (0.85 + rnd() * 0.24);
        const bladeW = r * (isGrass ? 0.09 : 0.16);
        const blade = curvedLeaf(bladeLen, bladeW, h * (innerRing ? 0.95 : 0.78), isGrass ? 0.48 : 0.26, 3);
        blade.rotateY(a);
        parts.push(preparePart(blade, foliage, { shade: (innerRing ? 0.1 : -0.04) + (rnd() - 0.5) * 0.1, verticalGradient: 0.2 }));
      }
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU + rnd() * 0.8;
        flowerSpots.push(new THREE.Vector3(Math.cos(a) * r * 0.35, h * 0.98, Math.sin(a) * r * 0.35));
      }
      break;
    }

    case 'bulb': {
      const n = 5;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + (rnd() - 0.5) * 0.3;
        const leaf = curvedLeaf(r * 0.78, r * 0.26, h * 0.7, 0.16, 3);
        leaf.rotateY(a);
        parts.push(preparePart(leaf, foliage, { shade: (rnd() - 0.5) * 0.1, verticalGradient: 0.16 }));
      }
      const stalkH = h * 0.9;
      parts.push(preparePart(rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, stalkH, 0), Math.max(0.004, r * 0.05), Math.max(0.003, r * 0.04), 4), shadeHex(foliage, 0.05)));
      flowerSpots.push(new THREE.Vector3(0, stalkH, 0));
      if (look.crop && art.crop?.kind === 'root') {
        const bulb = new THREE.SphereGeometry(r * 0.32, 7, 5);
        bulb.scale(1, 0.75, 1);
        bulb.translate(0, r * 0.06, 0);
        parts.push(preparePart(bulb, art.crop.colour));
      }
      break;
    }

    case 'mound': {
      const clusters = 6;
      const center = puff(r * 0.62, h * 0.56, r * 0.62, 7, 5, 0.12, seed + 3);
      center.translate(0, h * 0.44, 0);
      parts.push(preparePart(center, foliage, { verticalGradient: 0.22 }));
      for (let i = 0; i < clusters; i++) {
        const a = (i / clusters) * TAU + rnd() * 0.45;
        const d = r * (0.42 + rnd() * 0.18);
        const rr = r * (0.36 + rnd() * 0.12);
        const ch = h * (0.32 + rnd() * 0.16);
        const p = puff(rr, ch, rr, 6, 4, 0.14, seed + i * 17);
        p.translate(Math.cos(a) * d, ch * 0.85, Math.sin(a) * d);
        parts.push(preparePart(p, foliage, { shade: (rnd() - 0.45) * 0.14, verticalGradient: 0.2 }));
        if (i % 2 === 0 || art.bloom === 'spike') {
          flowerSpots.push(new THREE.Vector3(Math.cos(a) * d * 0.88, ch * 1.65, Math.sin(a) * d * 0.88));
        }
        cropSpots.push(new THREE.Vector3(Math.cos(a) * d * 0.96, ch * 1.25, Math.sin(a) * d * 0.96));
      }
      flowerSpots.push(new THREE.Vector3(0, h * 0.95, 0));
      break;
    }

    case 'sprawl': {
      const arms = 5;
      for (let i = 0; i < arms; i++) {
        const a = (i / arms) * TAU + rnd() * 0.35;
        const mid = new THREE.Vector3(Math.cos(a) * r * 0.52, h * 0.42, Math.sin(a) * r * 0.52);
        const tip = new THREE.Vector3(Math.cos(a) * r * 0.78, h * 0.28, Math.sin(a) * r * 0.78);
        parts.push(preparePart(rod(new THREE.Vector3(0, h * 0.08, 0), mid, Math.max(0.008, r * 0.04), Math.max(0.005, r * 0.03), 4), shadeHex(foliage, -0.14)));
        const pad = puff(r * 0.34, Math.max(0.04, h * 0.22), r * 0.34, 6, 4, 0.14, seed + i * 11);
        pad.translate(tip.x * 0.85, tip.y + Math.max(0.03, h * 0.16), tip.z * 0.85);
        parts.push(preparePart(pad, foliage, { shade: (rnd() - 0.5) * 0.12, verticalGradient: 0.16 }));
        if (i < 3) {
          flowerSpots.push(new THREE.Vector3(mid.x * 0.9, h * 0.62, mid.z * 0.9));
          cropSpots.push(new THREE.Vector3(Math.cos(a + 0.32) * r * 0.55, Math.max(0.045, h * 0.2), Math.sin(a + 0.32) * r * 0.55));
        }
      }
      const heart = puff(r * 0.35, h * 0.36, r * 0.35, 6, 4, 0.1, seed + 91);
      heart.translate(0, h * 0.42, 0);
      parts.push(preparePart(heart, foliage, { shade: 0.08, verticalGradient: 0.16 }));
      break;
    }

    case 'upright': {
      // Central stem and slender support cane for tall crops
      const tall = h > 0.75;
      const leafR = Math.max(r * 1.15, Math.min(0.32, h * 0.24));
      parts.push(preparePart(rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, h * 0.88, 0), Math.max(0.008, leafR * 0.055), Math.max(0.005, leafR * 0.03), 5), shadeHex(foliage, -0.18)));
      if (tall) {
        parts.push(preparePart(rod(new THREE.Vector3(leafR * 0.14, 0, 0), new THREE.Vector3(leafR * 0.14, h * 1.02, 0), Math.max(0.006, leafR * 0.035), Math.max(0.005, leafR * 0.028), 4), '#bfa16c'));
      }
      const tiers = tall ? 4 : 3;
      for (let t = 0; t < tiers; t++) {
        const y = h * (0.22 + (t / tiers) * 0.64);
        const tierR = leafR * (1.08 - t * 0.1);
        const count = t === tiers - 1 ? 3 : 4;
        for (let i = 0; i < count; i++) {
          const a = t * 0.92 + (i / count) * TAU + (rnd() - 0.5) * 0.35;
          const reach = tierR * (0.58 + rnd() * 0.24);
          const stemEnd = new THREE.Vector3(Math.cos(a) * reach * 0.85, y + h * 0.02, Math.sin(a) * reach * 0.85);
          parts.push(preparePart(rod(new THREE.Vector3(0, y - h * 0.04, 0), stemEnd, Math.max(0.004, leafR * 0.024), Math.max(0.003, leafR * 0.014), 4), shadeHex(foliage, -0.16)));
          // Broad, airy horizontal foliage spray rather than tight vertical spindles
          const p = puff(tierR * 0.42, Math.max(0.038, h * 0.068), tierR * (0.3 + wf * 0.25), 6, 4, 0.18, seed + t * 23 + i * 7);
          p.rotateY(-a);
          p.translate(stemEnd.x, stemEnd.y, stemEnd.z);
          parts.push(preparePart(p, foliage, { shade: (t / tiers - 0.3) * 0.16 + (rnd() - 0.5) * 0.1, verticalGradient: 0.2 }));
          if (t >= 1 && i < 2) {
            flowerSpots.push(new THREE.Vector3(Math.cos(a + 0.32) * tierR * 0.82, y + h * 0.03, Math.sin(a + 0.32) * tierR * 0.82));
          }
          if (t >= 0 && t < tiers - 1 && i % 2 === 0) {
            cropSpots.push(new THREE.Vector3(Math.cos(a + 0.25) * tierR * 0.72, y - h * 0.035, Math.sin(a + 0.25) * tierR * 0.72));
          }
        }
      }
      const crown = puff(leafR * 0.42, Math.max(0.048, h * 0.085), leafR * 0.42, 6, 4, 0.15, seed + 131);
      crown.translate(0, h * 0.89, 0);
      parts.push(preparePart(crown, foliage, { shade: 0.1, verticalGradient: 0.16 }));
      if (art.bloom === 'big') flowerSpots.push(new THREE.Vector3(0, h * 0.98, 0));
      break;
    }

    case 'climber': {
      // Bamboo cane with spiralling foliage tufts.
      parts.push(preparePart(rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, h * 1.04, 0), Math.max(0.01, r * 0.05), Math.max(0.007, r * 0.036), 5), '#bfa16c'));
      const steps = 8;
      for (let i = 0; i < steps; i++) {
        const t = (i + 0.5) / steps;
        const a = i * 2.2 + rnd() * 0.3;
        const dist = r * (0.28 + Math.sin(t * Math.PI) * 0.32);
        const y = h * (0.14 + t * 0.8);
        const p = puff(r * 0.32, Math.max(0.04, h * 0.09), r * 0.26, 6, 4, 0.15, seed + i * 13);
        p.translate(Math.cos(a) * dist, y, Math.sin(a) * dist);
        parts.push(preparePart(p, foliage, { shade: (t - 0.5) * 0.14, verticalGradient: 0.18 }));
        if (i >= 2 && i % 2 === 0) flowerSpots.push(new THREE.Vector3(Math.cos(a + 0.3) * (dist + r * 0.18), y + 0.02, Math.sin(a + 0.3) * (dist + r * 0.18)));
        if (i >= 2 && i % 2 === 1) cropSpots.push(new THREE.Vector3(Math.cos(a - 0.25) * (dist + r * 0.14), y - 0.03, Math.sin(a - 0.25) * (dist + r * 0.14)));
      }
      break;
    }

    case 'shrub': {
      // Woody base forks + layered storybook foliage clusters.
      const bark = '#6c523b';
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + rnd() * 0.4;
        parts.push(preparePart(rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(Math.cos(a) * r * 0.36, h * 0.46, Math.sin(a) * r * 0.36), Math.max(0.01, r * 0.05), Math.max(0.006, r * 0.03), 4), bark));
      }
      const core = puff(r * 0.65, h * 0.44, r * 0.65, 7, 5, 0.12, seed + 5);
      core.translate(0, h * 0.56, 0);
      parts.push(preparePart(core, foliage, { shade: -0.06, verticalGradient: 0.24 }));
      const lobes = 5;
      for (let i = 0; i < lobes; i++) {
        const a = (i / lobes) * TAU + rnd() * 0.4;
        const d = r * (0.45 + rnd() * 0.15);
        const rr = r * (0.38 + rnd() * 0.1);
        const ch = h * (0.3 + rnd() * 0.12);
        const p = puff(rr, ch, rr, 6, 4, 0.13, seed + 41 + i * 9);
        p.translate(Math.cos(a) * d, h * 0.48 + (rnd() - 0.3) * h * 0.16, Math.sin(a) * d);
        parts.push(preparePart(p, foliage, { shade: (rnd() - 0.4) * 0.16, verticalGradient: 0.2 }));
        flowerSpots.push(new THREE.Vector3(Math.cos(a) * (d + rr * 0.65), h * 0.68, Math.sin(a) * (d + rr * 0.65)));
        cropSpots.push(new THREE.Vector3(Math.cos(a + 0.3) * (d + rr * 0.58), h * 0.52, Math.sin(a + 0.3) * (d + rr * 0.58)));
      }
      break;
    }

    case 'tree': {
      // Fallback tree geometry if routed here instead of buildTreeGeometry
      return buildTreeGeometry({
        id: String(seed),
        name: 'Tree',
        centre: [0, 0],
        heightMm,
        spreadMm,
        shape: 'round',
        bare: false,
        foliage: art.foliage,
        ...(look.flowers && art.flower ? { blossom: art.flower } : {}),
        ...(look.crop && art.crop ? { fruit: art.crop.colour } : {}),
        leaf: art.leaf === 'round' ? 'broad' : art.leaf,
      });
    }
  }

  // Stylized 3D flowers when in flower
  if (look.flowers && art.flower) {
    const fSize = Math.max(0.022, Math.min(0.11, r * (art.bloom === 'big' ? 0.36 : 0.2)));
    for (const s of flowerSpots.slice(0, art.bloom === 'big' ? 3 : 6)) {
      addBloom(parts, art, s.x, s.y, s.z, fSize, rnd);
    }
  }

  // Stylized 3D crop when harvesting
  if (look.crop && art.crop) {
    const cCol = art.crop.colour;
    if (art.crop.kind === 'fruit') {
      const elongated = art.form === 'sprawl' && art.leaf === 'lobed';
      const fR = Math.max(0.018, Math.min(0.08, r * (art.form === 'sprawl' ? 0.14 : 0.12)));
      for (const s of cropSpots.slice(0, 6)) {
        const g = elongated
          ? new THREE.CapsuleGeometry(fR * 0.52, fR * 1.9, 4, 6)
          : new THREE.SphereGeometry(fR, 7, 5);
        if (elongated) {
          g.rotateZ(Math.PI / 2);
          g.rotateY(rnd() * TAU);
        }
        g.translate(s.x, s.y, s.z);
        parts.push(preparePart(g, cCol, { shade: (rnd() - 0.5) * 0.08, verticalGradient: 0.16 }));
      }
    } else if (art.crop.kind === 'pod') {
      const pLen = Math.max(0.04, Math.min(0.16, r * 0.34));
      for (const s of cropSpots.slice(0, 6)) {
        const g = new THREE.CapsuleGeometry(pLen * 0.16, pLen * 0.72, 3, 5);
        g.rotateZ((rnd() - 0.5) * 0.5);
        g.translate(s.x, s.y, s.z);
        parts.push(preparePart(g, cCol, { shade: (rnd() - 0.5) * 0.1 }));
      }
    }
  }

  return mergeParts(parts);
}

/**
 * Builds a single merged matte 3D storybook tree geometry.
 * Base sits at y = 0, centred at (0, 0) in XZ, units in metres.
 */
export function buildTreeGeometry(tree: Tree3): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const seed = hashString(tree.id);
  const rnd = seeded(seed);
  const h = Math.max(0.8, tree.heightMm * M);
  const r = Math.max(0.35, (tree.spreadMm * M) / 2);
  const isBirch = tree.treeType === 'silver-birch' || tree.treeType === 'himalayan-birch';
  const barkCol = isBirch ? '#e6e1d7' : '#6d523a';
  const trunkTop = h * (tree.shape === 'weeping' ? 0.68 : tree.shape === 'conical' ? 0.58 : TRUNK_SHARE + 0.14);
  const rBase = Math.max(0.028, Math.min(0.24, r * 0.072, h * 0.032));
  const rTop = rBase * 0.52;

  // Slightly tapered trunk with subtle root flare
  const flare = new THREE.CylinderGeometry(rBase, rBase * 1.28, Math.min(0.32, h * 0.08), 8);
  flare.translate(0, Math.min(0.16, h * 0.04), 0);
  parts.push(preparePart(flare, barkCol, { shade: isBirch ? -0.08 : -0.1 }));
  parts.push(preparePart(rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, trunkTop, 0), rBase, rTop, 8), barkCol, { verticalGradient: 0.12 }));

  // Primary fork branches (bent into natural organic limbs instead of straight spokes)
  const branchCount = tree.bare ? 7 : 4;
  for (let i = 0; i < branchCount; i++) {
    const a = (i / branchCount) * TAU + (rnd() - 0.5) * 0.55;
    const startY = trunkTop * (0.64 + rnd() * 0.3);
    const reach = r * (tree.bare ? 0.5 + rnd() * 0.32 : 0.42);
    const endY = Math.min(h * 0.94, startY + (h - startY) * (tree.bare ? 0.48 + rnd() * 0.34 : 0.42));
    const start = new THREE.Vector3(0, startY, 0);
    const elbowA = a + (rnd() - 0.5) * 0.28;
    const elbow = new THREE.Vector3(
      Math.cos(elbowA) * reach * 0.52,
      startY + (endY - startY) * (0.46 + rnd() * 0.16),
      Math.sin(elbowA) * reach * 0.52,
    );
    const end = new THREE.Vector3(Math.cos(a) * reach, endY, Math.sin(a) * reach);
    parts.push(preparePart(rod(start, elbow, rTop * 0.72, rTop * 0.42, 5), barkCol, { shade: -0.06 }));
    parts.push(preparePart(rod(elbow, end, rTop * 0.42, Math.max(0.009, rTop * 0.18), 4), barkCol, { shade: -0.02 }));
    if (tree.bare) {
      // Forking fine winter twigs
      for (const side of [-1, 1]) {
        const twigA = a + side * (0.4 + rnd() * 0.25);
        const twigStart = side < 0 ? elbow : elbow.clone().lerp(end, 0.45);
        const twigEnd = new THREE.Vector3(
          twigStart.x + Math.cos(twigA) * r * (0.2 + rnd() * 0.14),
          Math.min(h, twigStart.y + h * (0.11 + rnd() * 0.1)),
          twigStart.z + Math.sin(twigA) * r * (0.2 + rnd() * 0.14),
        );
        parts.push(preparePart(rod(twigStart, twigEnd, Math.max(0.009, rTop * 0.24), Math.max(0.004, rTop * 0.09), 4), barkCol, { shade: 0.05 }));
      }
    }
  }

  if (tree.bare) return mergeParts(parts);

  // Leafy matte storybook canopy
  const foliage = tree.blossom ? mixHex(tree.foliage, tree.blossom, 0.26) : tree.foliage;
  const low = h * (tree.shape === 'weeping' || tree.shape === 'conical' ? 0.18 : TRUNK_SHARE);
  const ry = (h - low) / 2;
  const cy = low + ry;
  const rx = r * (tree.shape === 'columnar' ? 0.72 : 1);

  if (tree.shape === 'conical') {
    // Tiered matte pine / holly cones
    const tiers = 4;
    for (let i = 0; i < tiers; i++) {
      const t = i / tiers;
      const tierH = (h - low) * (0.48 - t * 0.07);
      const tierR = rx * (1.02 - t * 0.22);
      const yBase = low + t * (h - low) * 0.62;
      const cone = new THREE.ConeGeometry(tierR, tierH, 9, 2);
      cone.rotateY(rnd() * TAU);
      cone.translate(0, yBase + tierH * 0.5, 0);
      parts.push(preparePart(cone, foliage, { shade: (t - 0.3) * 0.16, verticalGradient: 0.24 }));
    }
  } else {
    // Multi-cluster sculptural crown
    const flat = tree.shape === 'spreading' ? 0.68 : tree.shape === 'oval' ? 1.08 : 0.92;
    const crownRy = ry * flat;
    const crownCy = tree.shape === 'spreading' ? cy - (1 - flat) * ry * 0.32 : cy;
    const main = puff(rx * 0.74, crownRy * 0.78, rx * 0.74, 9, 7, 0.1, seed + 1);
    main.translate(0, crownCy, 0);
    parts.push(preparePart(main, foliage, { shade: -0.05, verticalGradient: 0.26 }));

    const lobes = tree.shape === 'columnar' ? 5 : 7;
    for (let i = 0; i < lobes; i++) {
      const a = (i / lobes) * TAU + rnd() * 0.4;
      const lift = tree.shape === 'weeping' ? -crownRy * (0.15 + rnd() * 0.3) : (i % 2 === 0 ? 1 : -1) * crownRy * (0.1 + rnd() * 0.22);
      const dist = rx * (tree.shape === 'columnar' ? 0.24 : 0.46 + rnd() * 0.12);
      const lr = rx * (tree.shape === 'columnar' ? 0.52 : 0.44 + rnd() * 0.12);
      const ly = crownRy * (tree.shape === 'weeping' ? 0.62 : 0.48 + rnd() * 0.14);
      const lobe = puff(lr, ly, lr, 7, 5, 0.11, seed + 30 + i * 11);
      lobe.translate(Math.cos(a) * dist, crownCy + lift, Math.sin(a) * dist);
      parts.push(preparePart(lobe, foliage, { shade: (lift > 0 ? 0.08 : -0.08) + (rnd() - 0.5) * 0.08, verticalGradient: 0.22 }));
    }

    const cap = puff(rx * 0.56, crownRy * 0.42, rx * 0.56, 7, 5, 0.09, seed + 199);
    cap.translate(0, crownCy + crownRy * 0.48, 0);
    parts.push(preparePart(cap, foliage, { shade: 0.12, verticalGradient: 0.18 }));
  }

  // Blossom puffs in spring
  if (tree.blossom) {
    const count = 12;
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) / count;
      const yy = 1 - 2 * u * 0.85;
      const ring = Math.sqrt(Math.max(0, 1 - yy * yy));
      const a = i * 2.39996 + rnd() * 0.4;
      const rad = Math.max(0.12, r * 0.2);
      const b = puff(rad, rad * 0.72, rad, 6, 4, 0.12, seed + 400 + i);
      b.translate(Math.cos(a) * ring * rx * 0.82, cy + yy * ry * 0.72, Math.sin(a) * ring * rx * 0.82);
      parts.push(preparePart(b, tree.blossom, { shade: (rnd() - 0.5) * 0.12 }));
    }
  }

  // Fruit spheres in harvest season
  if (tree.fruit) {
    const fR = Math.max(0.045, Math.min(0.12, r * 0.065));
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU + rnd() * 0.4;
      const e = (rnd() - 0.45) * 0.9;
      const f = new THREE.SphereGeometry(fR, 7, 5);
      f.translate(Math.cos(a) * Math.cos(e) * rx * 0.9, cy + Math.sin(e) * ry * 0.76, Math.sin(a) * Math.cos(e) * rx * 0.9);
      parts.push(preparePart(f, tree.fruit, { verticalGradient: 0.15 }));
    }
  }

  return mergeParts(parts);
}

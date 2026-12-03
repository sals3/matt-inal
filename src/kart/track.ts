// Les pistes du Grand Prix : définitions dessinées à la main et géométrie dérivée.
// TypeScript pur, sans DOM : tourne côté serveur (Bun) comme dans le navigateur.
// Mètres ; l'axe y pointe vers le bas (comme le canvas) ; `off` est positif à GAUCHE du sens de course.
import type { TrackId } from "../shared";

export type Surface = "road" | "curb" | "off" | "wall";

export interface DecorDef { kind: string; s: number; off: number }

export interface TrackTheme {
  road: string; curbA: string; curbB: string;
  offBase: string; offAlt: string; offPattern: "checker" | "snow";
  skyTop: string; skyBottom: string;
  background: "cafeteria" | "mountains";
  decor: DecorDef[];
}

export interface TrackDef {
  id: TrackId; name: string; blurb: string;
  points: [number, number][];
  width: number;
  boxes: number[];
  pads: { at: number; off: number }[];
  theme: TrackTheme;
}

export interface TrackGeom {
  def: TrackDef; n: number; len: number;
  x: Float64Array; y: Float64Array; s: Float64Array; nx: Float64Array; ny: Float64Array;
  cps: number[];
  boxes: { i: number; x: number; y: number; s: number }[];
  pads: { x: number; y: number; a: number }[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

const STEP = 2;          // m entre deux échantillons
export const CURB = 1.5; // largeur de la bordure (m)
const OFF_ROAD = 14;     // largeur du hors-piste avant le mur

// Petit générateur pseudo-aléatoire à graine fixe : le décor est le même partout.
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeDecor(seed: number, kinds: string[], count: number, width: number): DecorDef[] {
  const r = rng(seed), out: DecorDef[] = [];
  for (let k = 0; k < count; k++) {
    const side = r() < 0.5 ? -1 : 1;
    out.push({
      kind: kinds[Math.floor(r() * kinds.length)]!,
      s: (k + r() * 0.8) / count,                       // fraction du tour
      off: side * (width / 2 + CURB + 2 + r() * 8),     // toujours hors-piste
    });
  }
  return out;
}

const CAFE_W = 16, CABANE_W = 14;

export const TRACKS: Record<TrackId, TrackDef> = {
  cafeteria: {
    id: "cafeteria", name: "La Cafétéria", width: CAFE_W,
    blurb: "Grands virages larges entre les tables et les distributrices.",
    points: [
      [0, 0], [72, 0], [144, -8], [208, -40], [240, -96], [224, -160], [176, -200], [112, -208], [64, -176], [8, -152], [-56, -168], [-112, -144], [-136, -88], [-120, -32], [-64, -8]
    ],
    boxes: [0.2, 0.5, 0.78],
    pads: [{ at: 0.1, off: 0 }, { at: 0.36, off: -3 }, { at: 0.62, off: 3 }, { at: 0.88, off: 0 }],
    theme: {
      road: "#6b6f78", curbA: "#d83a3a", curbB: "#f5f5f5",
      offBase: "#f3e6c4", offAlt: "#2a9d9a", offPattern: "checker",
      skyTop: "#b9e3f2", skyBottom: "#f6efe0", background: "cafeteria",
      decor: makeDecor(1207, ["table", "distributrice", "ketchup"], 64, CAFE_W),
    },
  },
  cabane: {
    id: "cabane", name: "La Cabane à sucre", width: CABANE_W,
    blurb: "Deux épingles, une chicane et de la neige partout.",
    points: [
      [130, 0], [190, 0], [240, 0], [268, -12], [280, -40], [268, -68], [240, -80], [190, -80], [150, -98], [110, -80], [70, -62], [30, -80], [-20, -80], [-48, -68], [-60, -40], [-48, -12], [-20, 0], [40, 0]
    ],
    boxes: [0.15, 0.45, 0.75],
    pads: [{ at: 0.05, off: 0 }, { at: 0.34, off: 2 }, { at: 0.66, off: -2 }],
    theme: {
      road: "#5d5a63", curbA: "#d83a3a", curbB: "#f5f5f5",
      offBase: "#f4f8fb", offAlt: "#cfe0ee", offPattern: "snow",
      skyTop: "#7fb4de", skyBottom: "#dcecf7", background: "mountains",
      decor: makeDecor(4412, ["erable", "sapin", "chaudiere", "sapin", "erable", "cabane"], 64, CABANE_W),
    },
  },
};

// Lisse les points de contrôle (Catmull-Rom fermé) puis rééchantillonne tous les ~2 m.
function smooth(points: [number, number][]) {
  const m = points.length, per = 40, px: number[] = [], py: number[] = [];
  for (let k = 0; k < m; k++) {
    const p0 = points[(k + m - 1) % m]!, p1 = points[k]!, p2 = points[(k + 1) % m]!, p3 = points[(k + 2) % m]!;
    for (let u = 0; u < per; u++) {
      const t = u / per, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      px.push(f(p0[0], p1[0], p2[0], p3[0])); py.push(f(p0[1], p1[1], p2[1], p3[1]));
    }
  }
  const N = px.length, cum = [0];
  for (let i = 0; i < N; i++) cum.push(cum[i]! + Math.hypot(px[(i + 1) % N]! - px[i]!, py[(i + 1) % N]! - py[i]!));
  const len = cum[N]!, n = Math.round(len / STEP);
  const x = new Float64Array(n), y = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const d = (i * len) / n;
    while (cum[j + 1]! < d) j++;
    const t = (d - cum[j]!) / (cum[j + 1]! - cum[j]!);
    x[i] = px[j]! + (px[(j + 1) % N]! - px[j]!) * t;
    y[i] = py[j]! + (py[(j + 1) % N]! - py[j]!) * t;
  }
  return { x, y, n, len };
}

const cache = new Map<TrackId, TrackGeom>();

export function trackGeom(id: TrackId): TrackGeom {
  const hit = cache.get(id);
  if (hit) return hit;
  const def = TRACKS[id], { x, y, n, len } = smooth(def.points);
  const s = new Float64Array(n), nx = new Float64Array(n), ny = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    s[i] = (i * len) / n;
    const a = (i + 1) % n, b = (i + n - 1) % n;
    const dx = x[a]! - x[b]!, dy = y[a]! - y[b]!, d = Math.hypot(dx, dy) || 1;
    nx[i] = dy / d; ny[i] = -dx / d;     // normale gauche (y vers le bas)
  }
  const g: TrackGeom = {
    def, n, len, x, y, s, nx, ny,
    cps: Array.from({ length: 8 }, (_, k) => (k * len) / 8),
    boxes: [], pads: [],
    bounds: { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
  };
  for (const f of def.boxes) {
    const i = Math.round(f * n) % n;
    for (let k = 0; k < 4; k++) {
      const off = (k - 1.5) * (def.width / 5);
      g.boxes.push({ i, x: x[i]! + nx[i]! * off, y: y[i]! + ny[i]! * off, s: s[i]! });
    }
  }
  for (const p of def.pads) {
    const q = pointAt(g, p.at * len, p.off);
    g.pads.push({ x: q.x, y: q.y, a: q.a });
  }
  for (let i = 0; i < n; i++) {
    g.bounds.minX = Math.min(g.bounds.minX, x[i]!); g.bounds.maxX = Math.max(g.bounds.maxX, x[i]!);
    g.bounds.minY = Math.min(g.bounds.minY, y[i]!); g.bounds.maxY = Math.max(g.bounds.maxY, y[i]!);
  }
  const margin = 40 + def.width / 2 + CURB + OFF_ROAD;
  g.bounds = { minX: g.bounds.minX - margin, minY: g.bounds.minY - margin, maxX: g.bounds.maxX + margin, maxY: g.bounds.maxY + margin };
  cache.set(id, g);
  return g;
}

// Meilleure projection sur la ligne centrale parmi les échantillons de `from` à `from + count`.
function search(g: TrackGeom, x: number, y: number, from: number, count: number) {
  const { n } = g, step = g.len / n;
  let best = { i: 0, s: 0, off: 0, d2: Infinity };
  for (let k = 0; k < count; k++) {
    const i = (((from + k) % n) + n) % n, j = (i + 1) % n;
    const ex = g.x[j]! - g.x[i]!, ey = g.y[j]! - g.y[i]!;
    const t = Math.max(0, Math.min(1, ((x - g.x[i]!) * ex + (y - g.y[i]!) * ey) / (ex * ex + ey * ey)));
    const dx = x - (g.x[i]! + ex * t), dy = y - (g.y[i]! + ey * t), d2 = dx * dx + dy * dy;
    if (d2 < best.d2) {
      const nxi = g.nx[i]! + (g.nx[j]! - g.nx[i]!) * t, nyi = g.ny[i]! + (g.ny[j]! - g.ny[i]!) * t;
      best = { i, s: g.s[i]! + t * step, off: dx * nxi + dy * nyi, d2 };
    }
  }
  return best;
}

export function project(g: TrackGeom, x: number, y: number, hint?: number): { i: number; s: number; off: number } {
  let r = hint === undefined ? undefined : search(g, x, y, hint - 40, 81);
  if (!r || r.d2 > 30 * 30) r = search(g, x, y, 0, g.n);
  return { i: r.i, s: r.s % g.len, off: r.off };
}

export function pointAt(g: TrackGeom, s: number, off = 0): { x: number; y: number; a: number } {
  const step = g.len / g.n, u = (((s % g.len) + g.len) % g.len) / step;
  const i = Math.floor(u) % g.n, j = (i + 1) % g.n, t = u - Math.floor(u);
  const cx = g.x[i]! + (g.x[j]! - g.x[i]!) * t, cy = g.y[i]! + (g.y[j]! - g.y[i]!) * t;
  const a = Math.atan2(g.y[(j + 1) % g.n]! - g.y[(i + g.n - 1) % g.n]!, g.x[(j + 1) % g.n]! - g.x[(i + g.n - 1) % g.n]!);
  // normale gauche = (sin a, -cos a)
  return { x: cx + Math.sin(a) * off, y: cy - Math.cos(a) * off, a };
}

export function surface(g: TrackGeom, off: number): Surface {
  const o = Math.abs(off), w = g.def.width / 2;
  if (o <= w) return "road";
  if (o <= w + CURB) return "curb";
  if (o <= w + OFF_ROAD) return "off";
  return "wall";
}

// Distance de la ligne centrale au mur (la bordure est comprise dans le hors-piste) : seule source de vérité.
export function wallDist(g: TrackGeom): number {
  return g.def.width / 2 + OFF_ROAD;
}

// Grille : 2 colonnes décalées, derrière la ligne de départ (rangées tous les 7 m).
export function gridSlot(g: TrackGeom, slot: number): { x: number; y: number; a: number } {
  const row = Math.floor(slot / 2), right = slot % 2 === 0;
  return pointAt(g, g.len - 6 - row * 7 - (right ? 0 : 3.5), right ? -3.5 : 3.5);
}

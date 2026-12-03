// Les sprites du Grand Prix, dessinés par code (navigateur seulement : canvas hors écran pour la cache).
// – drawRacer : un pilote-aliment dans son kart, sous 8 angles (0 de dos, 2 de côté vers la droite, 4 de face ;
//   5 à 7 = 3 à 1 en miroir), avec ses effets (turbo, dérapage, sirop, toupie, bouclier, sucre) ;
// – drawPortrait : le pilote de face (garage, podium, révélation) ;
// – drawShot, drawBox, drawDecor : objets lancés, boîtes à surprises et décor de piste.
// Tout, sauf le portrait, se dessine dans la boîte de drawSprites : x ∈ [−px/2, px/2], y ∈ [−px, 0] autour du point
// d'ancrage (en bas, au centre). En interne, on dessine sur une grille de 100 × 100 unités : x ∈ [−50, 50], y ∈ [−100, 0].
//
// Les karts sont de petits volumes projetés (une caméra qui plonge d'environ 20°) : les 8 angles restent cohérents
// et les roues avant tournent pour vrai. Le pilote est une image plate posée sur le siège ; son visage tourne
// avec l'angle (les traits sont posés sur un cylindre). Le dessin fixe est mis en cache par taille (puissances de 2).
import type { KartId, PilotId, Shot } from "../../src/shared";
import { FX } from "../../src/kart/physics";
import { canvas, ctx2d, hex, TAU } from "./paint";

type C = CanvasRenderingContext2D;
type P2 = [number, number];
type V3 = [number, number, number];

/* ---------- Les pilotes ---------- */

export const PILOTS: Record<PilotId, { name: string; food: string; colors: { main: string; dark: string; accent: string }; quips: { pass: string; hit: string } }> = {
  poutine: { name: "Ti-Poutine", food: "Poutine", colors: { main: "#d63a2f", dark: "#7d1c16", accent: "#ffcf4a" }, quips: { pass: "Extra sauce, extra vite!", hit: "Mes crottes de fromage!" } },
  hotdog: { name: "Le Steamé", food: "Hot-dog steamé", colors: { main: "#c9573f", dark: "#6e2a1c", accent: "#ffd93b" }, quips: { pass: "Steamé, pas toasté!", hit: "Ayoye, ma moutarde!" } },
  pizza: { name: "Mozza-Mia", food: "Pointe de pizza", colors: { main: "#f6c443", dark: "#a8561e", accent: "#e8483a" }, quips: { pass: "Livraison express, tasse-toi!", hit: "Qui a mis de l'ananas?!" } },
  taco: { name: "Taco Tac", food: "Taco", colors: { main: "#f2b33d", dark: "#8a5414", accent: "#58b947" }, quips: { pass: "Croque ma poussière!", hit: "Ma coquille est fêlée!" } },
  sushi: { name: "Maki Mak", food: "Sushi", colors: { main: "#f28a5f", dark: "#1f3b2d", accent: "#8fd3c1" }, quips: { pass: "Trop cru pour toi!", hit: "Pas dans le wasabi!" } },
  croissant: { name: "Croustillant", food: "Croissant", colors: { main: "#e8a23f", dark: "#8f5114", accent: "#6a96f0" }, quips: { pass: "Mange mes miettes!", hit: "Je m'effrite!" } },
  beigne: { name: "Beignette", food: "Beigne", colors: { main: "#f47aa6", dark: "#9c3c64", accent: "#7fd3f7" }, quips: { pass: "Salut, trou de beigne!", hit: "Mes vermicelles!" } },
  brocoli: { name: "Brocoli Bio", food: "Brocoli", colors: { main: "#4f9e3f", dark: "#24592a", accent: "#d7f26a" }, quips: { pass: "Mange tes légumes!", hit: "Hé! Je suis bio, moi!" } },
};

/* ---------- Petits outils ---------- */

const INK = "#1d1530";        // le trait, comme les poissons de « La grande course »
const LW = 2.4;               // épaisseur du trait (unités de la grille 100 × 100)
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

function mix(a: string, b: string, t: number): string {
  const x = hex(a), y = hex(b);
  const ch = (i: number) => Math.round(x[i]! + (y[i]! - x[i]!) * t);
  return `#${((1 << 24) | (ch(0) << 16) | (ch(1) << 8) | ch(2)).toString(16).slice(1)}`;
}
/** k > 0 éclaircit (vers le blanc), k < 0 assombrit (vers le noir). */
const shade = (c: string, k: number) => (k >= 0 ? mix(c, "#ffffff", k) : mix(c, "#000000", -k));
const hash = (n: number) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

function poly(c: C, pts: P2[]) {
  c.beginPath(); c.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i]![0], pts[i]![1]);
  c.closePath();
}
/** Remplit puis trace le chemin courant au trait (lw = 0 : pas de trait). */
function ink(c: C, fill: string | CanvasGradient | null, lw = LW) {
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (lw) { c.lineWidth = lw; c.strokeStyle = INK; c.stroke(); }
}
/** Ellipse donnée par deux demi-axes conjugués (a, b) : un cercle vu en perspective. Ajoute au chemin courant. */
function ell(c: C, x: number, y: number, ax: number, ay: number, bx: number, by: number) {
  c.save(); c.transform(ax, ay, bx, by, x, y); c.moveTo(1, 0); c.arc(0, 0, 1, 0, TAU); c.restore();
}
/** Courbe fermée lissée qui passe près des points (milieux reliés par des quadratiques). */
function blob(c: C, pts: P2[]) {
  const n = pts.length, mid = (a: P2, b: P2): P2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  c.beginPath();
  const m0 = mid(pts[n - 1]!, pts[0]!); c.moveTo(m0[0], m0[1]);
  for (let i = 0; i < n; i++) { const m = mid(pts[i]!, pts[(i + 1) % n]!); c.quadraticCurveTo(pts[i]![0], pts[i]![1], m[0], m[1]); }
  c.closePath();
}
/** Trait épais cerné : d'abord l'encre, puis la couleur par-dessus. */
function tube(c: C, color: string, w: number) {
  c.lineWidth = w + LW * 1.1; c.strokeStyle = INK; c.stroke();
  c.lineWidth = w; c.strokeStyle = color; c.stroke();
}
function star(c: C, x: number, y: number, r: number, pts = 5, inner = 0.45, rot = -Math.PI / 2) {
  c.beginPath();
  for (let i = 0; i < pts * 2; i++) {
    const a = rot + (i * Math.PI) / pts, rr = i % 2 ? r * inner : r;
    if (i) c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); else c.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  c.closePath();
}

/* ---------- La cache des dessins fixes ---------- */

const cache = new Map<string, HTMLCanvasElement>();
let cachedPx = 0;
const CACHE_PX = 8e6;    // ≈ 32 Mo de pixels ; au-delà, on oublie les moins récemment servis

/** Taille de la cache pour un sprite de `px` px CSS : la puissance de 2 au-dessus, en pixels réels de l'écran. */
function bucket(ctx: C, px: number): number {
  const t = ctx.getTransform(), k = Math.hypot(t.a, t.b) || 1;
  return clamp(2 ** Math.ceil(Math.log2(Math.max(1, px * k))), 16, 512);
}
/** Canvas `size` × `size` qui couvre la boîte 100 × 100 (ancre en bas au centre), dessiné une seule fois. */
function cached(key: string, size: number, paint: (c: C) => void): HTMLCanvasElement {
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
  const cv = canvas(size, size), c = ctx2d(cv);
  c.setTransform(size / 100, 0, 0, size / 100, size / 2, size);
  c.lineJoin = "round"; c.lineCap = "round";
  paint(c);
  cache.set(key, cv); cachedPx += size * size;
  for (const [k, old] of cache) {
    if (cachedPx <= CACHE_PX || k === key) break;
    cache.delete(k); cachedPx -= old.width * old.height;
  }
  return cv;
}

/* ---------- La projection des karts ---------- */

// Repère du kart : f vers l'avant, r vers sa droite, u vers le haut (unités de la grille).
// θ = vue × 45° : 0 de dos, 90° il file vers la droite de l'écran, 180° de face.
const PITCH = 0.36, SP = Math.sin(PITCH), CP = Math.cos(PITCH);
const GROUND = 13;     // le centre du kart au sol tombe à y = −GROUND (les roues les plus proches touchent y ≈ 0)
const S = 0.88;        // le kart et son pilote, réduits pour laisser de la place aux effets

interface Pose { s: number; c: number }
const poseOf = (th: number): Pose => ({ s: Math.sin(th), c: Math.cos(th) });
const vec = (p: Pose, f: number, r: number, u: number): P2 => [f * p.s + r * p.c, -u * CP - (f * p.c - r * p.s) * SP];
const pt = (p: Pose, f: number, r: number, u: number): P2 => { const v = vec(p, f, r, u); return [v[0], v[1] - GROUND]; };
/** Profondeur dans la scène : > 0, plus loin que le centre du kart. */
const deep = (p: Pose, f: number, r: number) => f * p.c - r * p.s;
const proj = (p: Pose, q: V3[]) => q.map(([f, r, u]) => pt(p, f, r, u));
const lerp2 = (a: P2, b: P2, t: number): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

// Un volume : un plan (polygone convexe, sens antihoraire vu de haut avec r à droite et f en haut) extrudé de u0 à u1.
// Chaque paroi va de A (gauche, vue de l'extérieur) à B : q = [A bas, B bas, B haut, A haut].
type PlanPt = [number, number, number, number];   // f, r, u0, u1
interface Wall { q: V3[]; nf: number; nr: number; len: number }

function prism(plan: PlanPt[]): Wall[] {
  let cf = 0, cr = 0;
  for (const [f, r] of plan) { cf += f; cr += r; }
  cf /= plan.length; cr /= plan.length;
  return plan.map((a, i) => {
    const b = plan[(i + 1) % plan.length]!;
    let nf = b[1] - a[1], nr = -(b[0] - a[0]);
    if (nf * ((a[0] + b[0]) / 2 - cf) + nr * ((a[1] + b[1]) / 2 - cr) < 0) { nf = -nf; nr = -nr; }
    const len = Math.hypot(nf, nr) || 1;
    return { q: [[a[0], a[1], a[2]], [b[0], b[1], b[2]], [b[0], b[1], b[3]], [a[0], a[1], a[3]]], nf: nf / len, nr: nr / len, len };
  });
}
/** Rectangle aux coins arrondis, en plan. */
function roundPlan(f0: number, f1: number, r0: number, r1: number, R: number, u0: number, u1: number, seg = 3): PlanPt[] {
  const out: PlanPt[] = [];
  const corners: P2[] = [[r1 - R, f0 + R], [r1 - R, f1 - R], [r0 + R, f1 - R], [r0 + R, f0 + R]];
  corners.forEach(([cx, cy], k) => {
    for (let i = 0; i <= seg; i++) { const a = -Math.PI / 2 + (k + i / seg) * (Math.PI / 2); out.push([cy + R * Math.sin(a), cx + R * Math.cos(a), u0, u1]); }
  });
  return out;
}
const faces = (p: Pose, w: Wall) => deep(p, w.nf, w.nr) < -1e-6;   // la face extérieure regarde la caméra (de chant : non)
// Lumière en haut à gauche : les parois tournées vers la gauche de l'écran sont plus claires.
const wallTone = (base: string, p: Pose, w: Wall) => shade(base, -0.17 * (w.nf * p.s + w.nr * p.c) - 0.05);
/** Repère d'une paroi en unités : x de A vers B, y vers le HAUT de la paroi. */
function onWall(c: C, p: Pose, w: Wall) {
  const o = pt(p, ...w.q[0]!), a = pt(p, ...w.q[1]!), b = pt(p, ...w.q[3]!), h = w.q[3]![2] - w.q[0]![2] || 1;
  c.transform((a[0] - o[0]) / w.len, (a[1] - o[1]) / w.len, (b[0] - o[0]) / h, (b[1] - o[1]) / h, o[0], o[1]);
}
/** Coque vue de l'extérieur : parois tournées vers la caméra, contour seulement sur la silhouette (et les arêtes vives). */
function shell(c: C, p: Pose, ws: Wall[], base: string, sharp = false, top = true) {
  const vis = ws.map((w) => faces(p, w));
  ws.forEach((w, i) => {
    if (!vis[i]) return;
    poly(c, proj(p, w.q)); c.fillStyle = wallTone(base, p, w); c.fill();
    c.strokeStyle = c.fillStyle; c.lineWidth = 0.7; c.stroke();       // cache les joints entre deux parois
  });
  c.beginPath();
  ws.forEach((w, i) => {
    if (!vis[i]) return;
    const q = proj(p, w.q);
    c.moveTo(q[0]![0], q[0]![1]); c.lineTo(q[1]![0], q[1]![1]);
    if (top) { c.moveTo(q[3]![0], q[3]![1]); c.lineTo(q[2]![0], q[2]![1]); }
    if (vis[i] !== vis[(i + ws.length - 1) % ws.length] || sharp) { c.moveTo(q[0]![0], q[0]![1]); c.lineTo(q[3]![0], q[3]![1]); }
    if (vis[i] !== vis[(i + 1) % ws.length] || sharp) { c.moveTo(q[1]![0], q[1]![1]); c.lineTo(q[2]![0], q[2]![1]); }
  });
  c.lineWidth = LW; c.strokeStyle = INK; c.stroke();
}
/** Bandeau horizontal (de u0 à u1) sur les parois visibles. */
function band(c: C, p: Pose, ws: Wall[], u0: number, u1: number, fill: string, lw = LW * 0.6) {
  for (const w of ws) {
    if (!faces(p, w)) continue;
    const [a, b] = w.q;
    poly(c, proj(p, [[a![0], a![1], u0], [b![0], b![1], u0], [b![0], b![1], u1], [a![0], a![1], u1]]));
    c.fillStyle = fill; c.fill(); c.strokeStyle = fill; c.lineWidth = 0.7; c.stroke();
  }
  c.beginPath();
  for (const w of ws) {
    if (!faces(p, w)) continue;
    const [a, b] = w.q;
    for (const u of [u0, u1]) { const m = pt(p, a![0], a![1], u), n = pt(p, b![0], b![1], u); c.moveTo(m[0], m[1]); c.lineTo(n[0], n[1]); }
  }
  c.lineWidth = lw; c.strokeStyle = INK; c.stroke();
}
/** La paroi plate dont la normale suit (nf, nr) : pour y poser un loquet, un autocollant… */
const wallAt = (ws: Wall[], nf: number, nr: number) => ws.reduce((best, w) => (w.nf * nf + w.nr * nr > best.nf * nf + best.nr * nr ? w : best));

/**
 * Cylindre plein vu en perspective : centre (cx, cy), demi-axe `ax` (à l'écran), section donnée par deux demi-axes
 * conjugués `u1`, `u2`. Contour sur la silhouette seulement (deux ellipses + le flanc qui les relie).
 */
function cylinder(c: C, cx: number, cy: number, ax: P2, u1: P2, u2: P2, fill: string) {
  // points de la section les plus loin de l'axe, de part et d'autre (pour le flanc)
  const m: P2 = [-ax[1], ax[0]], t = Math.atan2(u2[0] * m[0] + u2[1] * m[1], u1[0] * m[0] + u1[1] * m[1]);
  const e: P2 = [u1[0] * Math.cos(t) + u2[0] * Math.sin(t), u1[1] * Math.cos(t) + u2[1] * Math.sin(t)];
  const shape = () => {
    c.beginPath();
    ell(c, cx - ax[0], cy - ax[1], u1[0], u1[1], u2[0], u2[1]);
    ell(c, cx + ax[0], cy + ax[1], u1[0], u1[1], u2[0], u2[1]);
    c.moveTo(cx - ax[0] + e[0], cy - ax[1] + e[1]); c.lineTo(cx + ax[0] + e[0], cy + ax[1] + e[1]);
    c.lineTo(cx + ax[0] - e[0], cy + ax[1] - e[1]); c.lineTo(cx - ax[0] - e[0], cy - ax[1] - e[1]); c.closePath();
  };
  shape(); c.lineWidth = LW * 2; c.strokeStyle = INK; c.stroke();
  c.fillStyle = fill; c.fill();
}
/** Pour qu'une ellipse vue de chant garde un peu d'épaisseur. */
const thick = (v: P2, min: number): P2 => (Math.hypot(v[0], v[1]) < min ? [Math.sign(v[0] || 1) * min, v[1]] : v);

/** Roue : un cylindre, enjoliveur sur la face visible. `th` = cap de la roue (braquage compris). */
function wheel(c: C, kp: Pose, th: number, f: number, r: number, rad: number, wide: number, tire: string, hub: string) {
  const pw = poseOf(th), [cx, cy] = pt(kp, f, r, rad);
  const ax = vec(pw, 0, wide / 2, 0), fv = thick(vec(pw, rad, 0, 0), rad * 0.3), uv = vec(pw, 0, 0, rad);
  cylinder(c, cx, cy, ax, fv, uv, tire);
  if (Math.abs(pw.s) > 0.25) {
    const e = pw.s > 0 ? 1 : -1, hx = cx + ax[0] * e, hy = cy + ax[1] * e;
    c.beginPath(); ell(c, hx, hy, fv[0] * 0.58, fv[1] * 0.58, uv[0] * 0.58, uv[1] * 0.58); ink(c, hub, LW * 0.6);
    c.beginPath(); ell(c, hx, hy, fv[0] * 0.2, fv[1] * 0.2, uv[0] * 0.2, uv[1] * 0.2); ink(c, shade(hub, -0.35), 0);
  } else {
    // de dos ou de face : la bande de roulement, avec deux rainures
    c.strokeStyle = shade(tire, 0.25); c.lineWidth = 1;
    c.beginPath();
    for (const k of [-0.35, 0.35]) { c.moveTo(cx - ax[0] * 0.7 + uv[0] * k, cy - ax[1] * 0.7 + uv[1] * k); c.lineTo(cx + ax[0] * 0.7 + uv[0] * k, cy + ax[1] * 0.7 + uv[1] * k); }
    c.stroke();
  }
}
/** Roue du côté de la caméra : sa face extérieure se voit (de dos ou de face : celles de l'avant-plan). */
function wheelNear(p: Pose, f: number, r: number) {
  const out = deep(p, 0, Math.sign(r));
  return Math.abs(out) > 0.15 ? out < 0 : deep(p, f, r) < 0;
}
/** Petit tuyau chromé le long de l'axe du kart (pots d'échappement). */
function pipe(c: C, p: Pose, f: number, r: number, u: number) {
  const [cx, cy] = pt(p, f, r, u), ax = vec(p, 3.5, 0, 0), rv = thick(vec(p, 0, 2.8, 0), 1.6), uv = vec(p, 0, 0, 2.8);
  cylinder(c, cx, cy, ax, rv, uv, "#c9d1da");
  if (p.c > 0.2) { c.beginPath(); ell(c, cx - ax[0], cy - ax[1], rv[0] * 0.55, rv[1] * 0.55, uv[0] * 0.55, uv[1] * 0.55); ink(c, "#3a3446", 0); }
}

/* ---------- Les karts ---------- */

type WheelSpot = KartLook["wheels"][number];
/** Quatre roues aux coins (±f, ±r) : les deux de devant braquent. */
const fourWheels = (f: number, r: number, rad: number, thick: number): WheelSpot[] =>
  [[-f, -r], [-f, r], [f, -r], [f, r]].map(([wf, wr]) => ({ f: wf, r: wr, rad, thick, front: wf > 0 }));

interface KartPaint { main: string; light: string; dark: string; inner: string }
interface KartLook {
  wheels: { f: number; r: number; rad: number; thick: number; front: boolean }[];
  tire: string; hub: string;
  seat: [number, number];           // (f, u) : le pilote est ancré là
  wheel: [number, number];          // (f, u) : le volant
  wheelOnTop?: boolean;             // volant posé sur le dessus (rien devant pour le cacher)
  rim: number;                      // hauteur du rebord (gouttes de sirop)
  half: [number, number];           // demi-longueur, demi-largeur de la carrosserie
  pipes: V3[];                      // pots d'échappement
  slot?: [number, number];          // (f, u) de la fente à pain (grille-pain)
  under(c: C, p: Pose, k: KartPaint): void;   // ce qui est derrière le pilote
  over(c: C, p: Pose, k: KartPaint): void;    // ce qui est devant
}

const CHROME = "#d6dde5", PLASTIC = "#3b3550";

// Le chariot d'épicerie : panier en broche (on voit au travers), barre de poussée, petites roulettes, panier du bas.
const CART_PLAN: PlanPt[] = [[-36, -27, 17, 45], [-36, 27, 17, 45], [38, 21, 23, 43], [38, -21, 23, 43]];
const CART_WALLS = prism(CART_PLAN);
function mesh(c: C, p: Pose, w: Wall, fill: string, alpha: number, wire: string) {
  const q = proj(p, w.q);
  poly(c, q); c.globalAlpha = alpha; c.fillStyle = fill; c.fill(); c.globalAlpha = 1;
  c.beginPath();
  const nv = Math.max(2, Math.round(w.len / 8));
  for (let i = 1; i < nv; i++) { const a = lerp2(q[0]!, q[1]!, i / nv), b = lerp2(q[3]!, q[2]!, i / nv); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); }
  for (let j = 1; j < 4; j++) { const a = lerp2(q[0]!, q[3]!, j / 4), b = lerp2(q[1]!, q[2]!, j / 4); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); }
  c.lineWidth = 1.1; c.strokeStyle = wire; c.stroke();
}
function cartFrame(c: C, p: Pose, w: Wall, color: string) {
  const q = proj(p, w.q);
  c.beginPath(); c.moveTo(q[3]![0], q[3]![1]); c.lineTo(q[2]![0], q[2]![1]); tube(c, color, 3.2);          // rebord
  c.beginPath(); c.moveTo(q[0]![0], q[0]![1]); c.lineTo(q[1]![0], q[1]![1]);
  c.moveTo(q[0]![0], q[0]![1]); c.lineTo(q[3]![0], q[3]![1]); c.moveTo(q[1]![0], q[1]![1]); c.lineTo(q[2]![0], q[2]![1]);
  tube(c, color, 2);
}
function cartHandle(c: C, p: Pose, k: KartPaint) {
  c.beginPath();
  for (const r of [-27, 27]) { const a = pt(p, -36, r, 45), b = pt(p, -44, r, 54); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); }
  tube(c, CHROME, 2.4);
  const a = pt(p, -44, -30, 54), b = pt(p, -44, 30, 54);
  c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); tube(c, k.dark, 5.5);
  c.beginPath(); c.moveTo(a[0] + (b[0] - a[0]) * 0.1, a[1] + (b[1] - a[1]) * 0.1 - 1.2); c.lineTo(a[0] + (b[0] - a[0]) * 0.9, a[1] + (b[1] - a[1]) * 0.9 - 1.2);
  c.lineWidth = 1.3; c.strokeStyle = k.light; c.stroke();
}
const CHARIOT: KartLook = {
  wheels: [{ f: -29, r: -23, rad: 6.5, thick: 4.5, front: false }, { f: -29, r: 23, rad: 6.5, thick: 4.5, front: false }, { f: 31, r: -20, rad: 6.5, thick: 4.5, front: true }, { f: 31, r: 20, rad: 6.5, thick: 4.5, front: true }],
  tire: "#2d2a36", hub: "#e9edf2",
  seat: [-6, 36], wheel: [13, 45], rim: 44, half: [37, 24],
  pipes: [[-38, -10, 12], [-38, 10, 12]],
  under(c, p, k) {
    // châssis : longerons, panier du bas et fourches des roulettes
    c.beginPath();
    for (const r of [-19, 19]) { const a = pt(p, -31, r, 8), b = pt(p, 33, r, 9); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); }
    for (const f of [-31, 1, 33]) { const a = pt(p, f, -19, 8.5), b = pt(p, f, 19, 8.5); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); }
    for (const [f, r] of [[-29, -23], [-29, 23], [31, -20], [31, 20]] as const) { const a = pt(p, f, r, 19), b = pt(p, f, r, 6.5); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); }
    tube(c, CHROME, 1.8);
    // fond et parois du fond du panier
    poly(c, proj(p, CART_PLAN.map(([f, r, u0]) => [f, r, u0] as V3)));
    c.globalAlpha = 0.35; c.fillStyle = k.inner; c.fill(); c.globalAlpha = 1;
    CART_WALLS.forEach((w) => { if (!faces(p, w)) mesh(c, p, w, k.inner, 0.4, "rgba(255,255,255,0.45)"); });
    CART_WALLS.forEach((w) => { if (!faces(p, w)) cartFrame(c, p, w, k.dark); });
    if (deep(p, -44, 0) > 0) cartHandle(c, p, k);
  },
  over(c, p, k) {
    CART_WALLS.forEach((w) => { if (faces(p, w)) mesh(c, p, w, k.main, 0.42, "rgba(255,255,255,0.85)"); });
    CART_WALLS.forEach((w) => { if (faces(p, w)) cartFrame(c, p, w, k.main); });
    // plaque de plastique à l'avant (couleur du joueur) : on la voit de face et de trois quarts avant
    const front = wallAt(CART_WALLS, 1, 0);
    if (faces(p, front)) {
      c.save(); onWall(c, p, front);
      c.beginPath(); c.roundRect(front.len / 2 - 11, 9, 22, 9, 3); c.restore();
      ink(c, k.light, LW * 0.7);
    }
    if (deep(p, -44, 0) <= 0) cartHandle(c, p, k);
  },
};

// La boîte à lunch : coins arrondis, bande blanche, loquet chromé à l'avant, poignée en arceau derrière le pilote.
const LUNCH_WALLS = prism(roundPlan(-34, 34, -27, 27, 7, 9, 33, 2));
function lunchHandle(c: C, p: Pose) {
  c.beginPath();
  for (let i = 0; i <= 12; i++) { const a = (i / 12) * Math.PI, q = pt(p, -21, -23 * Math.cos(a), 33 + 25 * Math.sin(a)); if (i) c.lineTo(q[0], q[1]); else c.moveTo(q[0], q[1]); }
  tube(c, PLASTIC, 4.6);
  c.lineWidth = 1.2; c.strokeStyle = "#6c6489"; c.stroke();
}
function rim(c: C, p: Pose, ws: Wall[], near: boolean, color: string) {
  c.beginPath();
  for (const w of ws) {
    if (faces(p, w) !== near) continue;
    const a = pt(p, ...w.q[3]!), b = pt(p, ...w.q[2]!);
    c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]);
  }
  tube(c, color, 2.4);
}
const LUNCHBOX: KartLook = {
  wheels: fourWheels(23, 31, 10, 8),
  tire: "#2a2632", hub: "#ffd23f",
  seat: [-2, 27], wheel: [14, 34.5], rim: 33, half: [34, 27],
  pipes: [[-35, -13, 14], [-35, 13, 14]],
  under(c, p, k) {
    poly(c, proj(p, roundPlan(-31, 31, -24, 24, 5, 0, 0, 1).map(([f, r]) => [f, r, 12] as V3))); ink(c, shade(k.inner, -0.25), 0);
    for (const w of LUNCH_WALLS) if (!faces(p, w)) { poly(c, proj(p, w.q)); c.fillStyle = k.inner; c.fill(); c.strokeStyle = k.inner; c.lineWidth = 0.7; c.stroke(); }
    rim(c, p, LUNCH_WALLS, false, k.light);
    if (deep(p, -21, 0) > 0) lunchHandle(c, p);
  },
  over(c, p, k) {
    shell(c, p, LUNCH_WALLS, k.main, false, false);
    band(c, p, LUNCH_WALLS, 16, 22, "#fff6e0");
    rim(c, p, LUNCH_WALLS, true, k.light);
    // loquet chromé au milieu de l'avant
    const front = wallAt(LUNCH_WALLS, 1, 0);
    if (faces(p, front)) {
      c.save(); onWall(c, p, front);
      c.beginPath(); c.roundRect(front.len / 2 - 4.5, 10, 9, 13, 2.5); c.restore(); ink(c, CHROME, LW * 0.7);
      c.save(); onWall(c, p, front); c.beginPath(); c.ellipse(front.len / 2, 14.5, 2.4, 2.4, 0, 0, TAU); c.restore(); ink(c, "#8d97a3", LW * 0.5);
    }
    // autocollant sur les flancs : une pomme
    for (const side of [-1, 1]) {
      const w = wallAt(LUNCH_WALLS, 0, side);
      if (!faces(p, w)) continue;
      c.save(); onWall(c, p, w);
      const x = w.len / 2, y = 19;
      c.beginPath(); c.arc(x - 2.2, y, 4.6, 0, TAU); c.arc(x + 2.2, y, 4.6, 0, TAU); c.restore(); ink(c, "#e5392f", LW * 0.55);
      c.save(); onWall(c, p, w); c.beginPath(); c.ellipse(x + 2.5, y + 6.2, 2.6, 1.2, 0.5, 0, TAU); c.restore(); ink(c, "#4caf50", LW * 0.4);
    }
    if (deep(p, -21, 0) <= 0) lunchHandle(c, p);
  },
};

// Le grille-pain : rétro, émaillé à la couleur du joueur, socle et dessus chromés, fente à pain derrière le pilote,
// manette sur les flancs, bouton de minuterie à l'avant.
const TOAST_PLAN = roundPlan(-30, 30, -26, 26, 10, 10, 40, 3);
const TOAST_WALLS = prism(TOAST_PLAN);
const HOLE = { f0: -9, f1: 15, r: 17 }, SLOT = { f0: -24, f1: -18, r: 15 };
const rectAt = (f0: number, f1: number, r: number, u: number): V3[] => [[f0, -r, u], [f0, r, u], [f1, r, u], [f1, -r, u]];
function toastTop(c: C, p: Pose) {
  const outer = proj(p, TOAST_PLAN.map(([f, r, , u1]) => [f, r, u1] as V3));
  const hole = proj(p, rectAt(HOLE.f0, HOLE.f1, HOLE.r, 40)).reverse();
  let x0 = 99, x1 = -99, y0 = 99, y1 = -99;
  for (const [x, y] of outer) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const g = c.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, "#f7f9fb"); g.addColorStop(0.55, "#b9c3cd"); g.addColorStop(1, "#e9eef2");
  c.beginPath();
  outer.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath();
  hole.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath();
  ink(c, g);
  poly(c, proj(p, rectAt(SLOT.f0, SLOT.f1, SLOT.r, 40))); ink(c, "#2a2533", LW * 0.7);
}
/** Le fil du grille-pain, tout frisé, et sa fiche qui traîne par terre derrière. */
function cord(c: C, p: Pose) {
  const a = pt(p, -30, 9, 18), b = pt(p, -38, 13, 1.5), dx = b[0] - a[0], dy = b[1] - a[1], n = Math.hypot(dx, dy) || 1;
  c.beginPath(); c.moveTo(a[0], a[1]);
  for (let i = 1; i <= 28; i++) { const t = i / 28, w = Math.sin(t * Math.PI * 7) * 2.2 * (1 - t * 0.4); c.lineTo(a[0] + dx * t - (dy / n) * w, a[1] + dy * t + (dx / n) * w); }
  tube(c, "#4a4458", 1.5);
  c.beginPath(); c.roundRect(b[0] - 3.2, b[1] - 2.4, 6.4, 4.8, 1.4); ink(c, "#f4f1ea", LW * 0.7);
  c.beginPath(); c.moveTo(b[0] - 1.4, b[1] + 2.4); c.lineTo(b[0] - 1.4, b[1] + 4.6); c.moveTo(b[0] + 1.4, b[1] + 2.4); c.lineTo(b[0] + 1.4, b[1] + 4.6);
  c.lineWidth = 1.3; c.strokeStyle = "#9aa3ad"; c.stroke();
}
const TOASTER: KartLook = {
  wheels: fourWheels(21, 30, 9.5, 8),
  tire: "#2a2632", hub: CHROME,
  seat: [3, 34], wheel: [23, 43], wheelOnTop: true, rim: 40, half: [30, 26],
  pipes: [[-31, -12, 15], [-31, 12, 15]],
  slot: [-21, 40],
  under(c, p) {
    if (p.c <= 0.2) cord(c, p);
    toastTop(c, p);
    poly(c, proj(p, rectAt(HOLE.f0, HOLE.f1, HOLE.r, 40))); ink(c, "#2a2533", LW * 0.8);
  },
  over(c, p, k) {
    // le devant du dessus repasse sur le bas du pilote (même profondeur = même ligne d'écran)
    const yc = pt(p, (HOLE.f0 + HOLE.f1) / 2, 0, 40)[1];
    c.save(); c.beginPath(); c.rect(-70, yc, 140, 90); c.clip(); toastTop(c, p); c.restore();
    shell(c, p, TOAST_WALLS, k.main, false, true);
    band(c, p, TOAST_WALLS, 10, 15.5, CHROME);
    // filets chromés
    c.beginPath();
    for (const w of TOAST_WALLS) {
      if (!faces(p, w)) continue;
      const a = pt(p, w.q[0]![0], w.q[0]![1], 37.5), b = pt(p, w.q[1]![0], w.q[1]![1], 37.5);
      c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]);
    }
    c.lineWidth = 1.6; c.strokeStyle = "rgba(255,255,255,0.75)"; c.stroke();
    // manette sur les flancs, près de l'arrière ; trois filets de vitesse
    for (const side of [-1, 1]) {
      const w = wallAt(TOAST_WALLS, 0, side);
      if (!faces(p, w)) continue;
      // la paroi droite va de l'arrière vers l'avant, la gauche de l'avant vers l'arrière
      const lever = side > 0 ? 9 : w.len - 9;
      c.save(); onWall(c, p, w); c.beginPath(); c.roundRect(lever - 1.6, 9, 3.2, 17, 1.6); c.restore(); ink(c, "#2a2533", LW * 0.4);
      c.save(); onWall(c, p, w); c.beginPath(); c.roundRect(lever - 4.5, 21, 9, 5, 2.2); c.restore(); ink(c, PLASTIC, LW * 0.6);
      c.save(); onWall(c, p, w); c.beginPath();
      for (let j = 0; j < 3; j++) {                   // filets de vitesse, de plus en plus courts vers l'arrière
        const [s0, s1] = side > 0 ? [16 + j * 3, w.len - 4] : [4, w.len - 16 - j * 3], y = 15 + j * 3.4;
        c.moveTo(s0, y); c.lineTo(s1, y);
      }
      c.restore(); c.lineWidth = 1.2; c.strokeStyle = "rgba(255,255,255,0.7)"; c.stroke();
    }
    // bouton de minuterie à l'avant
    const front = wallAt(TOAST_WALLS, 1, 0);
    if (faces(p, front)) {
      c.save(); onWall(c, p, front); c.beginPath(); c.arc(front.len / 2, 13, 4.6, 0, TAU); c.restore(); ink(c, CHROME, LW * 0.7);
      c.save(); onWall(c, p, front); c.beginPath(); c.moveTo(front.len / 2, 13); c.lineTo(front.len / 2 + 2.2, 16.5); c.restore(); c.lineWidth = 1.4; c.strokeStyle = INK; c.stroke();
    }
    if (p.c > 0.2) cord(c, p);
  },
};

const KARTS: Record<KartId, KartLook> = { chariot: CHARIOT, lunch: LUNCHBOX, toaster: TOASTER };

function kartPaint(color: string): KartPaint {
  return { main: color, light: shade(color, 0.38), dark: shade(color, -0.32), inner: shade(color, -0.55) };
}

/* ---------- Les visages ---------- */

interface FaceSpec {
  rad: number;                 // rayon du cylindre qui porte le visage (centré en x = 0)
  eyeY: number; eyeR: number; eyeGap: number /* azimut des yeux (rad) */;
  mouthY: number; mouth: "grin" | "smirk" | "shout" | "tongue" | "none"; mouthW: number;
  brow: number;                // > 0 : sourcils froncés (déterminé), < 0 : relevés (ravi)
  browUp?: number;             // le sourcil gauche du pilote plus haut : air fanfaron
  lid?: number;                // paupières mi-closes (0..1)
  skin: string;                // couleur des paupières
  lashes?: boolean; blush?: string; stache?: boolean;
}

// Les traits sont posés sur un cylindre vertical : un trait à l'azimut ψ (0 = devant le pilote) tombe en
// x = rad·sin(θ + ψ) et se voit si cos(θ + ψ) < 0. De face (θ = π) on voit tout ; de côté, un œil près du bord.
function face(c: C, th: number, F: FaceSpec) {
  const fwd = -Math.cos(th), look = Math.sin(th);
  if (fwd < -0.05) return;
  c.lineCap = "round";
  if (F.blush) for (const side of [-1, 1]) {
    const a = th + side * (F.eyeGap + 0.32), vis = -Math.cos(a);
    if (vis < 0.15) continue;
    c.fillStyle = F.blush; c.globalAlpha = 0.45;
    c.beginPath(); c.ellipse(F.rad * Math.sin(a), F.mouthY - 2, 4 * vis, 2.6, 0, 0, TAU); c.fill(); c.globalAlpha = 1;
  }
  for (const side of [-1, 1]) {
    const a = th + side * F.eyeGap, vis = -Math.cos(a);
    if (vis < 0.1) continue;
    const x = F.rad * Math.sin(a), y = F.eyeY, sq = Math.max(0.5, vis), rx = F.eyeR * sq, ry = F.eyeR * 1.15;
    c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, TAU); ink(c, "#ffffff", LW * 0.75);
    c.save(); c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, TAU); c.clip();
    const px = x + look * rx * 0.38, py = y + ry * 0.12;
    c.fillStyle = INK; c.beginPath(); c.ellipse(px, py, F.eyeR * 0.58 * sq, F.eyeR * 0.66, 0, 0, TAU); c.fill();
    c.fillStyle = "#ffffff"; c.beginPath(); c.arc(px - F.eyeR * 0.2 * sq, py - F.eyeR * 0.28, F.eyeR * 0.22, 0, TAU); c.fill();
    if (F.lid) {
      c.fillStyle = F.skin; c.fillRect(x - rx - 1, y - ry - 1, rx * 2 + 2, ry * 2 * F.lid + 1);
      c.beginPath(); c.moveTo(x - rx, y - ry + ry * 2 * F.lid); c.lineTo(x + rx, y - ry + ry * 2 * F.lid); c.lineWidth = LW * 0.75; c.strokeStyle = INK; c.stroke();
    }
    c.restore();
    c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, TAU); c.lineWidth = LW * 0.75; c.strokeStyle = INK; c.stroke();
    if (F.lashes) {                                   // trois cils du côté extérieur de l'œil
      const out = Math.sign(x - F.rad * Math.sin(th)) || side;
      c.beginPath();
      for (let k = 0; k < 3; k++) {
        const a = -Math.PI / 2 + out * (0.45 + k * 0.42), ex = x + Math.cos(a) * rx, ey = y + Math.sin(a) * ry;
        c.moveTo(ex, ey); c.lineTo(ex + Math.cos(a) * 2.8, ey + Math.sin(a) * 2.8);
      }
      c.lineWidth = 1.5; c.strokeStyle = INK; c.stroke();
    }
    // sourcil : bout intérieur et bout extérieur, sur le même cylindre
    const ai = th + side * (F.eyeGap - 0.24), ao = th + side * (F.eyeGap + 0.24);
    const edge = (az: number) => (-Math.cos(az) < 0 ? F.rad * Math.sign(Math.sin(az)) : F.rad * Math.sin(az));
    const lift = side === -1 ? F.browUp ?? 0 : 0, by = y - ry - 3.4 - lift;
    c.beginPath(); c.moveTo(edge(ai), by + F.brow * 2.3); c.lineTo(edge(ao), by - F.brow * 2.3);
    c.lineWidth = 2.9; c.strokeStyle = INK; c.stroke();
  }
  if (F.mouth === "none") return;
  const cx = clamp(F.rad * Math.sin(th), -F.rad * 0.78, F.rad * 0.78), w = Math.max(F.mouthW * fwd, F.mouthW * 0.5), y = F.mouthY;
  if (F.stache) {
    c.beginPath();
    for (const s of [-1, 1]) { c.moveTo(cx, y - 3.2); c.quadraticCurveTo(cx + s * w * 0.9, y - 5.8, cx + s * w * 1.35, y - 2.4); c.quadraticCurveTo(cx + s * w * 1.5, y - 5.2, cx + s * w * 1.15, y - 5.4); }
    c.lineWidth = 2.4; c.strokeStyle = "#5a3412"; c.stroke();
  }
  if (F.mouth === "smirk") {
    c.beginPath(); c.moveTo(cx - w, y - 0.5); c.quadraticCurveTo(cx, y + w * 0.55, cx + w, y - w * 0.45);
    c.lineWidth = 2.4; c.strokeStyle = INK; c.stroke();
    c.beginPath(); c.moveTo(cx + w - 1, y - w * 0.45 - 1.6); c.lineTo(cx + w + 1, y - w * 0.45 + 0.8); c.lineWidth = 1.6; c.stroke();
    return;
  }
  // bouches ouvertes : intérieur sombre, dents en haut, langue en bas
  c.beginPath();
  if (F.mouth === "shout") c.ellipse(cx, y + w * 0.35, w * 0.85, w * 0.75, 0, 0, TAU);
  else { c.moveTo(cx - w, y - 1); c.quadraticCurveTo(cx, y + 1.2, cx + w, y - 1); c.quadraticCurveTo(cx + w * 0.9, y + w * 1.05, cx, y + w * 1.05); c.quadraticCurveTo(cx - w * 0.9, y + w * 1.05, cx - w, y - 1); c.closePath(); }
  c.fillStyle = "#5b1a2b"; c.fill();
  c.save(); c.clip();
  c.fillStyle = "#ffffff"; c.fillRect(cx - w - 1, y - 3, w * 2 + 2, F.mouth === "grin" ? 4.2 : 3.2);
  c.fillStyle = "#ff7a8a"; c.beginPath(); c.ellipse(cx + w * 0.15, y + w * 1.05, w * 0.6, w * 0.45, 0, 0, TAU); c.fill();
  c.restore();
  c.lineWidth = LW * 0.8; c.strokeStyle = INK; c.stroke();
  if (F.mouth === "tongue") {
    c.beginPath(); c.ellipse(cx + w * 0.25, y + w * 1.05, w * 0.42, w * 0.5, 0, 0, Math.PI); ink(c, "#ff7a8a", LW * 0.6);
  }
}

/* ---------- Les aliments ---------- */

// Chaque pilote se dessine autour de son siège : x vers la droite de l'écran, y vers le haut négatif ; son corps
// descend jusqu'à y ≈ +18 (caché par le kart). Le visage est entre y = −50 et y = −14.
const back = (th: number) => Math.cos(th) > 0.38;
const flat = (th: number, k: number) => 1 - k * Math.abs(Math.sin(th));

function poutine(c: C, th: number) {
  const k = flat(th, 0.12), top = -34, bot = 18, wt = 23 * k, wb = 16 * k;
  for (const [x, h, a] of [[-15, 22, -0.32], [-8, 28, -0.12], [-1, 25, 0.05], [6, 30, 0.14], [13, 23, 0.3], [-11, 17, 0.22], [9, 17, -0.2]] as const) {
    c.save(); c.translate(x * k, top + 4); c.rotate(a);
    c.beginPath(); c.rect(-2.9, -h, 5.8, h + 2); ink(c, "#f6c745", LW * 0.8);
    c.fillStyle = "#fde39a"; c.fillRect(-1.7, -h + 1.6, 1.5, h - 3);
    c.restore();
  }
  const boxPath = () => { c.beginPath(); c.moveTo(-wt, top); c.lineTo(wt, top); c.lineTo(wb, bot); c.lineTo(-wb, bot); c.closePath(); };
  boxPath(); ink(c, "#d63a2f", 0);
  c.save(); boxPath(); c.clip();
  for (let i = 0; i < 8; i++) {                       // rayures qui tournent avec l'angle
    const a = th + (i + 0.5) * (TAU / 8), vis = -Math.cos(a);
    if (vis <= 0) continue;
    const x = Math.sin(a) * 21 * k, hw = 2.7 * vis, sc = wb / wt;
    c.beginPath(); c.moveTo(x - hw, top); c.lineTo(x + hw, top); c.lineTo((x + hw) * sc, bot); c.lineTo((x - hw) * sc, bot); c.closePath();
    c.fillStyle = "#ef6a5b"; c.fill();
  }
  c.fillStyle = "rgba(0,0,0,0.12)"; c.fillRect(wb * 0.45, top, wt, bot - top);
  c.restore();
  boxPath(); ink(c, null);
  c.beginPath(); c.rect(-wt - 1, top - 1, 2 * wt + 2, 5); ink(c, "#f5efe6", LW * 0.8);
  // sauce brune et crottes de fromage
  const gx = (x: number) => x * k;
  blob(c, [[gx(-24), top + 1], [gx(-21), top + 6], [gx(-19), top + 12], [gx(-16), top + 5], [gx(-8), top + 4], [gx(-4), top + 7], [gx(0), top + 3],
    [gx(7), top + 5], [gx(12), top + 4], [gx(15), top + 11], [gx(17.5), top + 15], [gx(19.5), top + 5], [gx(24), top + 1],
    [gx(20), top - 5], [gx(12), top - 9], [gx(4), top - 7], [gx(-6), top - 10], [gx(-14), top - 7], [gx(-21), top - 4]]);
  ink(c, "#8a4f22", LW * 0.9);
  c.strokeStyle = "rgba(255,230,190,0.55)"; c.lineWidth = 1.5;
  c.beginPath(); c.moveTo(gx(-14), top - 4); c.quadraticCurveTo(gx(-8), top - 7, gx(-2), top - 5); c.moveTo(gx(16), top + 6); c.lineTo(gx(16.5), top + 10); c.stroke();
  for (const [x, y, r] of [[-12, top - 5, 4.6], [-2, top - 8, 5], [9, top - 6, 4.8], [16, top - 2, 4], [3, top - 1, 3.8]] as const) {
    blob(c, [[gx(x) - r, y], [gx(x) - r * 0.6, y - r * 0.9], [gx(x) + r * 0.5, y - r], [gx(x) + r, y - r * 0.1], [gx(x) + r * 0.6, y + r * 0.8], [gx(x) - r * 0.4, y + r * 0.85]]);
    ink(c, "#fff4d8", LW * 0.7);
  }
  if (!back(th)) face(c, th, { rad: 19, eyeY: -23, eyeR: 5.4, eyeGap: 0.38, mouthY: -13.5, mouth: "grin", mouthW: 7, brow: -0.45, skin: "#d63a2f" });
}

function hotdog(c: C, th: number) {
  const bk = back(th), s = Math.sin(th), xo = bk ? 0 : 6 * s, sw = 13, kb = flat(th, 0.1);
  // vapeur (il est steamé!)
  c.lineCap = "round"; c.strokeStyle = "rgba(255,255,255,0.9)"; c.lineWidth = 2.6;
  c.beginPath();
  for (const [x0, y0] of [[-8, -62], [7, -64]] as const) { c.moveTo(xo + x0, y0); c.bezierCurveTo(xo + x0 - 4, y0 - 4, xo + x0 + 4, y0 - 7, xo + x0, y0 - 11); }
  c.stroke();
  const bun = () => { c.beginPath(); c.roundRect(-24 * kb, -31, 48 * kb, 52, [13, 13, 4, 4]); };
  const sausage = () => { c.beginPath(); c.roundRect(xo - sw, -61, sw * 2, 80, sw); };
  if (bk) { sausage(); ink(c, "#c9573f"); }
  bun(); ink(c, "#f0cc8e");
  c.save(); bun(); c.clip();
  c.fillStyle = "#fbe4b8"; c.beginPath(); c.ellipse(-6 * kb, -27, 16 * kb, 5, -0.1, 0, TAU); c.fill();
  c.fillStyle = "rgba(160,90,30,0.18)"; c.fillRect(-30, -4, 60, 30);
  c.restore();
  if (!bk) {
    sausage(); ink(c, "#c9573f");
    c.strokeStyle = "#e88466"; c.lineWidth = 3; c.beginPath(); c.moveTo(xo - sw * 0.5, -54); c.lineTo(xo - sw * 0.5, -22); c.stroke();
    // les lèvres du pain, de chaque côté de la saucisse
    c.strokeStyle = "#f8deac"; c.lineWidth = 3.4;
    c.beginPath(); c.moveTo(xo - sw - 1.5, -28); c.lineTo(xo - sw - 1.5, 16); c.moveTo(xo + sw + 1.5, -28); c.lineTo(xo + sw + 1.5, 16); c.stroke();
    c.strokeStyle = INK; c.lineWidth = LW * 0.7;
    c.beginPath(); c.moveTo(xo - sw - 3.4, -27); c.lineTo(xo - sw - 3.4, 16); c.moveTo(xo + sw + 3.4, -27); c.lineTo(xo + sw + 3.4, 16); c.stroke();
    // moutarde en zigzag sur le devant
    c.beginPath(); c.moveTo(xo - 4, -25);
    for (let i = 1; i <= 5; i++) c.lineTo(xo + (i % 2 ? 4.5 : -4.5), -25 + i * 4.4);
    tube(c, "#ffd93b", 2.6);
  }
  // une mèche de moutarde sur la tête
  c.beginPath(); c.moveTo(xo - 9, -51);
  for (let i = 1; i <= 6; i++) c.lineTo(xo - 9 + i * 3, -51 + (i % 2 ? -3.5 : 0));
  tube(c, "#ffd93b", 2.6);
  if (!bk) { c.save(); c.translate(xo, 0); face(c, th, { rad: 12, eyeY: -40, eyeR: 4.9, eyeGap: 0.52, mouthY: -29, mouth: "smirk", mouthW: 5.5, brow: 0.1, browUp: 2.6, lid: 0.34, skin: "#c9573f" }); c.restore(); }
}

function pizza(c: C, th: number) {
  const bk = back(th), k = flat(th, 0.42), ct = -53, tip = 18, w = 26 * k;
  const slice = () => { c.beginPath(); c.moveTo(-w, ct); c.lineTo(w, ct); c.lineTo(0, tip); c.closePath(); };
  if (bk) {
    slice(); ink(c, "#e6ad62");
    c.save(); slice(); c.clip();
    for (const [x, y, r] of [[-12, -42, 2.4], [6, -34, 3], [-3, -20, 2.2], [9, -46, 1.8], [-8, -30, 1.6]] as const) { c.fillStyle = "rgba(120,60,15,0.45)"; c.beginPath(); c.ellipse(x * k, y, r * 1.4 * k, r, 0, 0, TAU); c.fill(); }
    c.restore();
  } else {
    slice(); ink(c, "#f8cf4a");
    c.save(); slice(); c.clip();
    c.fillStyle = "#e0582f"; c.fillRect(-30, ct, 60, 4.5);                     // la sauce sous la croûte
    c.fillStyle = "rgba(255,255,255,0.35)"; c.beginPath(); c.ellipse(-8 * k, -44, 7 * k, 2.6, -0.3, 0, TAU); c.fill();
    c.restore();
    // fromage qui coule sur les bords
    for (const [y, side, h] of [[-36, -1, 7], [-20, 1, 9]] as const) {
      const hw = (w * (tip - y)) / (tip - ct), x = side * hw;
      c.beginPath(); c.moveTo(x - side * 4, y - 3); c.quadraticCurveTo(x + side * 2.5, y, x + side * 1.5, y + h); c.arc(x + side * 0.2, y + h, 1.6, 0, Math.PI); c.lineTo(x - side * 3, y + 4);
      ink(c, "#f8cf4a", LW * 0.7);
    }
    // pepperonis : deux joues roses et un en bas
    for (const [x, y, r] of [[-11.5, -24, 4.7], [11.5, -24, 4.7], [0, -5, 5]] as const) {
      c.beginPath(); c.ellipse(x * k, y, r * Math.max(0.6, k), r, 0, 0, TAU); ink(c, "#d2372b", LW * 0.6);
      c.fillStyle = "#9e2219"; c.beginPath(); c.arc(x * k - 1.2, y - 1, 0.9, 0, TAU); c.arc(x * k + 1.5, y + 1.2, 0.8, 0, TAU); c.fill();
    }
  }
  // la croûte, bien gonflée
  c.beginPath(); c.roundRect(-w - 2.5, ct - 8, 2 * w + 5, 12, 6); ink(c, "#d9954a");
  c.strokeStyle = "#f2c07a"; c.lineWidth = 2; c.beginPath(); c.moveTo(-w + 2, ct - 5); c.lineTo(w - 2, ct - 5); c.stroke();
  c.fillStyle = "#b8702e"; for (const x of [-0.6, 0.15, 0.7]) { c.beginPath(); c.ellipse(x * w, ct - 1, 1.6, 1, 0, 0, TAU); c.fill(); }
  if (!bk) face(c, th, { rad: 16 * k + 2, eyeY: -38, eyeR: 5.2, eyeGap: 0.5, mouthY: -27, mouth: "tongue", mouthW: 5.2, brow: -0.5, skin: "#f8cf4a" });
}

function taco(c: C, th: number) {
  const bk = back(th), k = flat(th, 0.38), top = -38, w = 27 * k;
  // la garniture déborde du haut de la coquille
  const pts: P2[] = [];
  for (let i = 0; i <= 12; i++) { const x = -w + 2 + (i * (2 * w - 4)) / 12; pts.push([x, top - 8 - (i % 2 ? 6 : 1) - Math.sin(i * 1.7) * 1.5]); }
  pts.push([w - 1, top + 4], [-w + 1, top + 4]);
  blob(c, pts); ink(c, "#6cc04a", LW * 0.9);
  c.strokeStyle = "#4b9a35"; c.lineWidth = 1.3; c.beginPath();
  for (let i = 1; i < 6; i++) { const x = -w + (i * 2 * w) / 6; c.moveTo(x, top + 1); c.lineTo(x + 1.5, top - 8); }
  c.stroke();
  for (const [x, y, a] of [[-13, -46, 0.2], [4, -49, -0.3], [15, -44, 0.4]] as const) {
    c.save(); c.translate(x * k, y); c.rotate(a); c.beginPath(); c.roundRect(-3.3, -3.3, 6.6, 6.6, 1.6); ink(c, "#e5432f", LW * 0.6);
    c.fillStyle = "#ffd0b8"; c.beginPath(); c.arc(-0.8, -0.6, 0.8, 0, TAU); c.fill(); c.restore();
  }
  c.lineCap = "round"; c.beginPath();
  for (const [x, y, a] of [[-6, -45, 0.5], [9, -47, -0.6], [-18, -43, -0.3], [19, -42, 0.7], [0, -43, 1.2]] as const) { c.moveTo(x * k - Math.cos(a) * 3, y - Math.sin(a) * 3); c.lineTo(x * k + Math.cos(a) * 3, y + Math.sin(a) * 3); }
  tube(c, "#ffb627", 1.6);
  // la coquille en demi-lune
  c.beginPath(); c.moveTo(-w, top); c.ellipse(0, top, w, 56, 0, Math.PI, 0, true); c.closePath(); ink(c, "#f2b33d");
  c.save(); c.clip();
  c.fillStyle = "#d8932d";
  for (const [x, y, r] of [[-17, -30, 1.8], [15, -18, 2], [-9, -6, 1.6], [19, -32, 1.4], [-20, -14, 1.5], [5, 2, 1.8], [0, -34, 1.2]] as const) { c.beginPath(); c.ellipse(x * k, y, r * 1.3 * k, r, 0, 0, TAU); c.fill(); }
  c.fillStyle = "rgba(255,255,255,0.4)"; c.fillRect(-w, top, 2 * w, 3);
  c.fillStyle = "rgba(120,60,0,0.15)"; c.beginPath(); c.ellipse(w * 0.6, top + 30, w * 0.5, 40, 0, 0, TAU); c.fill();
  c.restore();
  if (!bk) face(c, th, { rad: 19 * k + 1, eyeY: -25, eyeR: 5.4, eyeGap: 0.42, mouthY: -14, mouth: "shout", mouthW: 6, brow: 0.6, skin: "#f2b33d" });
}

function sushi(c: C, th: number) {
  const r = 21, top = -48, bot = 18, ery = r * SP, nori = -22;
  // le cylindre de riz
  c.beginPath(); c.moveTo(-r, top); c.lineTo(-r, bot); c.lineTo(r, bot); c.lineTo(r, top); c.closePath(); ink(c, "#f7f4ea");
  c.save(); c.beginPath(); c.rect(-r, top, 2 * r, bot - top); c.clip();
  // graines de sésame qui tournent avec l'angle
  for (let i = 0; i < 10; i++) {
    const psi = ((i * 2.39) % TAU) - Math.PI, a = th + psi, vis = -Math.cos(a), y = -44 + ((i * 7) % 20);
    if (vis < 0.15 || Math.abs(psi) < 0.95) continue;            // jamais sur le visage (azimut 0)
    c.fillStyle = "#d9c38f"; c.beginPath(); c.ellipse(r * Math.sin(a), y, 1.3 * vis, 0.8, 0.4, 0, TAU); c.fill();
  }
  c.fillStyle = "rgba(60,60,80,0.1)"; c.fillRect(r * 0.45, top, r, bot - top);
  // la bande de nori
  c.beginPath(); c.moveTo(-r, nori); c.ellipse(0, nori, r, ery, 0, Math.PI, 0, true); c.lineTo(r, bot + 2); c.lineTo(-r, bot + 2); c.closePath();
  c.fillStyle = "#20392b"; c.fill();
  c.fillStyle = "#3a6450"; c.fillRect(-r * 0.62, nori + 5, 2.2, 20);
  c.restore();
  c.beginPath(); c.moveTo(-r, nori); c.ellipse(0, nori, r, ery, 0, Math.PI, 0, true); c.lineWidth = LW * 0.8; c.strokeStyle = INK; c.stroke();
  // le dessus : riz, mince anneau de nori, saumon au centre
  c.beginPath(); c.ellipse(0, top, r, ery, 0, 0, TAU); ink(c, "#fdfbf4");
  c.beginPath(); c.ellipse(0, top, 13.5, 13.5 * SP, 0, 0, TAU); ink(c, "#20392b", LW * 0.6);
  c.beginPath(); c.ellipse(0, top, 11, 11 * SP, 0, 0, TAU); ink(c, "#f2875d", 0);
  c.strokeStyle = "rgba(255,255,255,0.8)"; c.lineWidth = 1.2; c.beginPath();
  for (const d of [-4, 2]) { c.moveTo(d - 3, top - 1.5); c.quadraticCurveTo(d, top + 1, d + 3, top - 1); }
  c.stroke();
  c.fillStyle = "#7cc36a"; c.beginPath(); c.ellipse(6, top + 1, 2, 1.2, 0, 0, TAU); c.ellipse(-7, top - 1.4, 1.6, 1, 0, 0, TAU); c.fill();
  // grains de riz sur la silhouette
  c.fillStyle = "#f7f4ea";
  for (let y = top + 4; y < nori - 2; y += 6) for (const s of [-1, 1]) { c.beginPath(); c.arc(s * r, y, 2, 0, TAU); ink(c, "#f7f4ea", LW * 0.55); }
  if (!back(th)) face(c, th, { rad: r - 1, eyeY: -35, eyeR: 4.9, eyeGap: 0.44, mouthY: -27.5, mouth: "smirk", mouthW: 5, brow: 0.75, lid: 0.36, skin: "#f7f4ea" });
}

function croissant(c: C, th: number) {
  const bk = back(th), k = flat(th, 0.3), R = 38, cy = 8;
  const segs: [number, number, number][] = [[3, 7, 7.5], [2, 11, 12], [1, 14, 15.5], [0, 17, 17.5]];
  for (const [n, rx, ry] of segs) for (const side of n ? [-1, 1] : [1]) {
    const a = side * n * 0.43, x = Math.sin(a) * R * k, y = cy - Math.cos(a) * R;
    c.save(); c.translate(x, y); c.rotate(a * 0.9);
    c.beginPath(); c.ellipse(0, 0, rx * (n ? k : Math.max(0.8, k)), ry, 0, 0, TAU);
    ink(c, n === 3 ? "#c47b2b" : n === 2 ? "#dc9539" : "#e8a23f");
    c.strokeStyle = n === 3 ? "#e09a4a" : "#f8d27c"; c.lineWidth = 2.2; c.beginPath(); c.ellipse(0, -1, rx * 0.62 * k, ry * 0.62, 0, Math.PI * 1.15, Math.PI * 1.75); c.stroke();
    c.restore();
  }
  if (!bk) face(c, th, { rad: 14 * Math.max(0.8, k), eyeY: -35, eyeR: 4.7, eyeGap: 0.46, mouthY: -21, mouth: "smirk", mouthW: 4.8, brow: 0.05, browUp: 3, lid: 0.45, skin: "#e8a23f", stache: true });
}

function beigne(c: C, th: number) {
  const bk = back(th), k = flat(th, 0.45), cy = -30, R = 27, hole = 8.5;
  const ring = () => { c.beginPath(); c.ellipse(0, cy, R * k, R, 0, 0, TAU); };
  const g = c.createLinearGradient(0, cy - R, 0, cy + R); g.addColorStop(0, "#f2be72"); g.addColorStop(1, "#c4803c");
  ring(); ink(c, g, 0);
  if (!bk) {
    c.save(); ring(); c.clip();
    const drip: P2[] = [[-R, cy - R]];
    for (let i = 0; i <= 10; i++) { const x = (-1 + i / 5) * R * k; drip.push([x, cy + 12 + (i % 3 === 1 ? 9 : 0) + Math.sin(i * 2.1) * 2]); }
    drip.push([R, cy - R]);
    blob(c, drip); ink(c, "#f47aa6", LW * 0.7);
    c.strokeStyle = "rgba(255,255,255,0.6)"; c.lineWidth = 2.6; c.beginPath(); c.ellipse(0, cy, R * k - 5, R - 5, 0, Math.PI * 1.1, Math.PI * 1.45); c.stroke();
    const SPR = ["#ffffff", "#4fc3f7", "#ffd23f", "#7ed957", "#ff6b6b", "#b388ff"];
    for (let i = 0; i < 16; i++) {
      const a = i * 2.39996 + 0.5, d = 13 + (i % 3) * 4.5, x = Math.cos(a) * d * k, y = cy + Math.sin(a) * d * 0.95;
      if (y > cy + 9 || (y < cy - 4 && y > cy - 20 && Math.abs(x) < 15 * k)) continue;    // pas sur les yeux ni sous le glaçage
      c.save(); c.translate(x, y); c.rotate(a * 3); c.beginPath(); c.roundRect(-2.2, -0.75, 4.4, 1.5, 0.75); c.fillStyle = SPR[i % SPR.length]!; c.fill(); c.restore();
    }
    c.restore();
  }
  ring(); ink(c, null);
  // le trou : une bouche grande ouverte (de dos : juste le trou)
  c.beginPath(); c.ellipse(0, cy + 2, hole * k, hole, 0, 0, TAU);
  if (bk) ink(c, "#9c5f28", LW * 0.8);
  else {
    ink(c, "#4a1c2c", 0);
    c.save(); c.clip(); c.fillStyle = "#ff7a8a"; c.beginPath(); c.ellipse(0, cy + 2 + hole * 0.75, hole * k * 0.7, hole * 0.5, 0, 0, TAU); c.fill();
    c.fillStyle = "#c98a48"; c.beginPath(); c.ellipse(0, cy + 2 - hole * 1.05, hole * k, hole * 0.5, 0, 0, TAU); c.fill(); c.restore();
    c.beginPath(); c.ellipse(0, cy + 2, hole * k, hole, 0, 0, TAU); c.lineWidth = LW * 0.8; c.strokeStyle = INK; c.stroke();
    face(c, th, { rad: 17 * k + 1, eyeY: -41, eyeR: 5, eyeGap: 0.52, mouthY: -28, mouth: "none", mouthW: 5, brow: -0.35, skin: "#f47aa6", lashes: true, blush: "#ff4d7e" });
  }
}

function brocoli(c: C, th: number) {
  const bk = back(th);
  c.beginPath(); c.moveTo(-12, 18); c.lineTo(-14, -18); c.quadraticCurveTo(0, -26, 14, -18); c.lineTo(12, 18); c.closePath(); ink(c, "#a9d46f");
  c.strokeStyle = "#cbe79a"; c.lineWidth = 1.6; c.beginPath(); c.moveTo(-5, 14); c.lineTo(-6, -16); c.moveTo(5, 14); c.lineTo(6, -16); c.stroke();
  const fl: [number, number, number][] = [[-20, -27, 9], [20, -27, 9], [-21, -42, 9.5], [21, -42, 9.5], [-13, -37, 12], [13, -37, 12], [0, -33, 13], [-9, -55, 11], [9, -55, 11], [0, -47, 14]];
  c.beginPath(); for (const [x, y, r] of fl) { c.moveTo(x + r, y); c.arc(x, y, r, 0, TAU); }
  c.lineWidth = LW * 2; c.strokeStyle = INK; c.stroke(); c.fillStyle = "#4f9e3f"; c.fill();
  for (const [x, y, r] of fl) {
    c.strokeStyle = "#71bf57"; c.lineWidth = 2; c.beginPath(); c.arc(x, y, r * 0.68, Math.PI * 1.1, Math.PI * 1.55); c.stroke();
    c.fillStyle = "#3a7d31"; for (let i = 0; i < 3; i++) { c.beginPath(); c.arc(x + Math.cos(i * 2.1 + x) * r * 0.45, y + Math.sin(i * 2.1 + y) * r * 0.45, 1, 0, TAU); c.fill(); }
  }
  // bandeau de sport : le seul pilote santé, et fier de l'être
  c.beginPath(); c.moveTo(-23, -50); c.quadraticCurveTo(0, -57, 23, -50); c.lineTo(23, -44); c.quadraticCurveTo(0, -51, -23, -44); c.closePath(); ink(c, "#fbfbf5", LW * 0.9);
  c.beginPath(); c.moveTo(-23, -47.6); c.quadraticCurveTo(0, -54.4, 23, -47.6); c.lineWidth = 1.8; c.strokeStyle = "#e8453c"; c.stroke();
  if (bk) {
    c.beginPath(); c.moveTo(-1, -50); c.quadraticCurveTo(-8, -46, -11, -38); c.lineTo(-7, -37); c.quadraticCurveTo(-4, -44, 1, -48); c.closePath(); ink(c, "#fbfbf5", LW * 0.7);
    c.beginPath(); c.moveTo(1, -50); c.quadraticCurveTo(7, -45, 12, -40); c.lineTo(9, -38); c.quadraticCurveTo(5, -43, 0, -47); c.closePath(); ink(c, "#fbfbf5", LW * 0.7);
  } else {
    face(c, th, { rad: 18, eyeY: -38, eyeR: 5.2, eyeGap: 0.42, mouthY: -27, mouth: "grin", mouthW: 7, brow: 0.25, browUp: 3.4, lid: 0.18, skin: "#4f9e3f" });
    if (Math.cos(th) < -0.6) { star(c, 25, -60, 4.5, 4, 0.3); c.fillStyle = "#ffffff"; c.fill(); }
  }
}

const FOOD: Record<PilotId, (c: C, th: number) => void> = { poutine, hotdog, pizza, taco, sushi, croissant, beigne, brocoli };

/* ---------- Le pilote dans son kart ---------- */

const HANDS = 4.3;
function steeringWheel(c: C, p: Pose, lk: KartLook, lvl: number) {
  const [wf, wu] = lk.wheel, [cx, cy] = pt(p, wf, 0, wu);
  const t = 0.55, rr = 8, sig = lvl * 0.55;
  const a = vec(p, 0, rr, 0), b = vec(p, -rr * Math.sin(t), 0, rr * Math.cos(t));
  const a2: P2 = [a[0] * Math.cos(sig) + b[0] * Math.sin(sig), a[1] * Math.cos(sig) + b[1] * Math.sin(sig)];
  const b2: P2 = [-a[0] * Math.sin(sig) + b[0] * Math.cos(sig), -a[1] * Math.sin(sig) + b[1] * Math.cos(sig)];
  const col = pt(p, wf - 6, 0, wu - 9);
  c.beginPath(); c.moveTo(cx, cy); c.lineTo(col[0], col[1]); tube(c, "#4a4458", 2);
  c.beginPath(); ell(c, cx, cy, a2[0], a2[1], b2[0], b2[1]); tube(c, "#3a3646", 2.4);
  return { at: (ang: number): P2 => [cx + a2[0] * Math.cos(ang) + b2[0] * Math.sin(ang), cy + a2[1] * Math.cos(ang) + b2[1] * Math.sin(ang)] };
}
function arm(c: C, p: Pose, lk: KartLook, side: number, hand: P2, color: string) {
  if (Math.abs(p.s) > 0.5) {                        // de face, on ne voit que les mitaines sur le volant
    const sh = pt(p, lk.seat[0] + 3, side * 13, lk.seat[1] + 6);
    c.beginPath(); c.moveTo(sh[0], sh[1]); c.lineTo(hand[0], hand[1]); tube(c, color, 3.6);
  }
  c.beginPath(); c.arc(hand[0], hand[1], HANDS, 0, TAU); ink(c, "#ffffff", LW * 0.8);
}

function paintRacer(c: C, pilot: PilotId, kart: KartId, color: string, view: number, lvl: number) {
  c.scale(S, S);
  const th = (view * Math.PI) / 4, p = poseOf(th), lk = KARTS[kart], k = kartPaint(color);
  // ombre au sol
  const [gx, gy] = pt(p, 0, 0, 0), rx = Math.abs(p.s) * lk.half[0] + Math.abs(p.c) * lk.half[1] + 7;
  c.fillStyle = "rgba(25,15,45,0.28)"; c.beginPath(); c.ellipse(gx, gy, rx, rx * 0.22 + 5, 0, 0, TAU); c.fill();
  const turn = lvl * 0.42;                            // braquage des roues avant (rad)
  const wheels = lk.wheels
    .map((w) => ({ ...w, th: th + (w.front ? turn : 0), near: wheelNear(p, w.f, w.r), d: deep(p, w.f, w.r) }))
    .sort((a, b) => b.d - a.d);
  for (const w of wheels) if (!w.near) wheel(c, p, w.th, w.f, w.r, w.rad, w.thick, lk.tire, lk.hub);
  for (const q of lk.pipes) if (deep(p, q[0], q[1]) > 0) pipe(c, p, ...q);
  lk.under(c, p, k);
  // volant, bras et mains : derrière le pilote si on le voit de dos
  const dark = PILOTS[pilot].colors.dark, seatD = deep(p, lk.seat[0], 0);
  const wheelFar = deep(p, lk.wheel[0], 0) > seatD + 1;
  const armFar = (side: number) => deep(p, lk.seat[0], side * 12) > seatD + 0.5;   // tolérance : de face, sin θ ≈ 1e-16
  const hands: [number, number][] = [[-1, Math.PI - 0.3], [1, 0.3]];
  let sw: ReturnType<typeof steeringWheel> | null = null;
  const front = () => {
    sw ??= steeringWheel(c, p, lk, lvl);
    for (const [side, ang] of hands) if (!armFar(side)) arm(c, p, lk, side, sw.at(ang), dark);
  };
  if (wheelFar) sw = steeringWheel(c, p, lk, lvl);
  for (const [side, ang] of hands) {
    if (armFar(side)) { sw ??= steeringWheel(c, p, lk, lvl); arm(c, p, lk, side, sw.at(ang), dark); }
  }
  const [sx, sy] = pt(p, lk.seat[0], 0, lk.seat[1]);
  c.save(); c.translate(sx, sy); c.rotate(lvl * 0.13 * p.c); FOOD[pilot](c, th); c.restore();
  if (!lk.wheelOnTop && !wheelFar) front();
  lk.over(c, p, k);
  if (lk.wheelOnTop && !wheelFar) front();
  for (const q of lk.pipes) if (deep(p, q[0], q[1]) <= 0) pipe(c, p, ...q);
  for (const w of wheels) if (w.near) wheel(c, p, w.th, w.f, w.r, w.rad, w.thick, lk.tire, lk.hub);
}

/* ---------- Les effets (dessinés à chaque image, par-dessus ou par-dessous la cache) ---------- */

function flame(c: C, x: number, y: number, dx: number, dy: number, len: number) {
  const n = Math.hypot(dx, dy) || 1, ux = dx / n, uy = dy / n;
  const draw = (w: number, l: number, color: string) => {
    c.beginPath(); c.moveTo(x - uy * w, y + ux * w);
    c.quadraticCurveTo(x + ux * l * 0.5 - uy * w * 1.2, y + uy * l * 0.5 + ux * w * 1.2, x + ux * l, y + uy * l);
    c.quadraticCurveTo(x + ux * l * 0.5 + uy * w * 1.2, y + uy * l * 0.5 - ux * w * 1.2, x + uy * w, y - ux * w);
    c.arc(x, y, w, Math.atan2(-ux, uy), Math.atan2(-ux, uy) + Math.PI);
    c.fillStyle = color; c.fill();
  };
  const glow = c.createRadialGradient(x, y, 0, x, y, 10);
  glow.addColorStop(0, "rgba(255,210,80,0.8)"); glow.addColorStop(1, "rgba(255,120,30,0)");
  c.fillStyle = glow; c.beginPath(); c.arc(x, y, 10, 0, TAU); c.fill();
  draw(4.6, len, "#ff6a1f"); draw(3, len * 0.68, "#ffd23f"); draw(1.5, len * 0.35, "#fffbe6");
}
/** Boule de feu au bout du pot quand la flamme vient vers la caméra (kart vu de dos). */
function fireball(c: C, x: number, y: number, r: number, rot: number) {
  star(c, x, y, r, 8, 0.6, rot); c.fillStyle = "#ff6a1f"; c.fill();
  star(c, x, y, r * 0.62, 8, 0.6, -rot); c.fillStyle = "#ffd23f"; c.fill();
  c.fillStyle = "#fffbe6"; c.beginPath(); c.arc(x, y, r * 0.25, 0, TAU); c.fill();
}

function sparks(c: C, x: number, y: number, dir: number, level: number, now: number, seed: number) {
  if (level === 0) {                                  // simple dérapage : de la poussière
    for (let i = 0; i < 6; i++) {
      const ph = (now / 300 + i / 6 + seed * 0.37) % 1, h = hash(i * 7 + seed * 3 + Math.floor(now / 300 + i / 6 + seed * 0.37));
      c.fillStyle = `rgba(240,232,215,${0.6 * (1 - ph)})`;
      c.beginPath(); c.arc(x + dir * ph * 16 + (h - 0.5) * 8, y - ph * 8, 2 + ph * 6, 0, TAU); c.fill();
    }
    return;
  }
  // mini-turbo qui se charge : gerbe d'étincelles bleues, puis orange
  const [deepC, lightC, glowC] = level === 2 ? ["#ff7b1c", "#ffd23f", "255,150,40"] : ["#1e9bff", "#a6ecff", "70,180,255"];
  const pulse = 0.85 + 0.2 * Math.sin(now / 35 + seed * 2);
  const g = c.createRadialGradient(x, y - 3, 0, x, y - 3, 17 * pulse);
  g.addColorStop(0, `rgba(${glowC},0.85)`); g.addColorStop(1, `rgba(${glowC},0)`);
  c.fillStyle = g; c.beginPath(); c.arc(x, y - 3, 17 * pulse, 0, TAU); c.fill();
  const rot = now / 60 + seed;
  star(c, x, y - 3, 9 * pulse, 7, 0.45, rot); c.fillStyle = deepC; c.fill();
  star(c, x, y - 3, 5.5 * pulse, 7, 0.45, -rot); c.fillStyle = lightC; c.fill();
  c.fillStyle = "#ffffff"; c.beginPath(); c.arc(x, y - 3, 2, 0, TAU); c.fill();
  for (let i = 0; i < 9; i++) {
    const ph = (now / 220 + i / 9 + seed * 0.37) % 1, h = hash(i * 13 + seed * 7 + Math.floor(now / 220 + i / 9 + seed * 0.37));
    const d = 4 + ph * 22, px = x + dir * d * 0.9 + (h - 0.5) * d * 0.9, py = y - 3 - d * 0.6 * (1 - ph) + ph * ph * 10;
    c.strokeStyle = lightC; c.lineWidth = 2.4 * (1 - ph) + 0.7;
    c.beginPath(); c.moveTo(px, py); c.lineTo(px - (px - x) * 0.25, py - (py - y) * 0.25); c.stroke();
    c.fillStyle = "#ffffff"; c.beginPath(); c.arc(px, py, 1.1 * (1 - ph) + 0.4, 0, TAU); c.fill();
  }
}

/** Une tranche de pain : le bas carré, le haut en deux bosses. Ajoute au chemin courant. */
function bread(c: C, x: number, y: number, w: number, h: number) {
  c.moveTo(x - w / 2, y); c.lineTo(x - w / 2, y - h * 0.7);
  c.bezierCurveTo(x - w * 0.62, y - h * 1.08, x - w * 0.08, y - h * 1.1, x, y - h * 0.9);
  c.bezierCurveTo(x + w * 0.08, y - h * 1.1, x + w * 0.62, y - h * 1.08, x + w / 2, y - h * 0.7);
  c.lineTo(x + w / 2, y); c.closePath();
}
/** La rôtie qui saute : on ne voit que ce qui dépasse de la fente (au-dessus de clipY). */
function toast(c: C, x: number, y: number, w: number, h: number, clipY: number) {
  c.save(); c.beginPath(); c.rect(x - 40, clipY - 80, 80, 80); c.clip();
  c.beginPath(); bread(c, x, y, w, h); ink(c, "#b8742f", LW * 0.8);
  if (w > 10) {
    c.beginPath(); bread(c, x, y - 3, w - 6, h - 6); c.fillStyle = "#f1cf86"; c.fill();
    c.fillStyle = "rgba(150,80,20,0.35)"; c.fillRect(x - w * 0.25, y - h * 0.6, w * 0.5, 2); c.fillRect(x - w * 0.25, y - h * 0.4, w * 0.5, 2);
  }
  c.restore();
}

function drips(c: C, p: Pose, lk: KartLook, now: number) {
  const [hl, hw] = lk.half, spots: V3[] = [];
  if (Math.abs(p.s) > 0.35) { const r = p.s > 0 ? hw : -hw; for (const f of [-0.6, 0, 0.6]) spots.push([f * hl, r, lk.rim]); }
  if (Math.abs(p.c) > 0.35) { const f = p.c > 0 ? -hl : hl; for (const r of [-0.5, 0.5]) spots.push([f, r * hw, lk.rim]); }
  spots.forEach(([f, r, u], i) => {
    const [x, y] = pt(p, f, r, u), ph = (now / 900 + i * 0.37) % 1, len = 3 + ph * 11;
    c.beginPath(); c.moveTo(x - 3.5, y - 1); c.quadraticCurveTo(x, y - 3, x + 3.5, y - 1); c.lineTo(x + 1.6, y + len - 3);
    c.arc(x, y + len - 2, 2.4, 0.2, Math.PI - 0.2); c.closePath(); ink(c, "#c77d1e", 1);
    c.fillStyle = "rgba(255,220,140,0.8)"; c.beginPath(); c.arc(x - 0.8, y + len - 3, 0.8, 0, TAU); c.fill();
    if (ph > 0.75) { const fy = y + len + (ph - 0.75) * 40; c.beginPath(); c.ellipse(x, fy, 1.8, 2.4, 0, 0, TAU); ink(c, "#c77d1e", 0.8); }
  });
}

function effects(c: C, front: boolean, p: Pose, lk: KartLook, fx: number, now: number, steer: number) {
  // turbo : flammes aux pots d'échappement (derrière le kart quand on le voit de face)
  if (fx & FX.BOOST && front === p.c >= -0.2) {
    const [dx, dy] = vec(p, -1, 0, 0);
    lk.pipes.forEach((q, i) => {
      const [x, y] = pt(p, q[0] - 3, q[1], q[2]), fl = 0.75 + 0.35 * hash(Math.floor(now / 45) + i * 3), side = Math.hypot(dx, dy);
      flame(c, x, y, dx, dy + 0.2, (9 + 20 * side) * fl);
      if (side < 0.6) fireball(c, x, y + 1, 6.5 * fl, now / 50 + i);
    });
  }
  // grille-pain : une tranche saute de la fente (derrière le pilote, ou devant si on le voit de dos)
  if (fx & FX.BOOST && lk.slot && front === p.c > 0) {
    const [f, u] = lk.slot, [x, y] = pt(p, f, 0, u), ph = (now % 560) / 560, lift = 4 + 34 * Math.sin(ph * Math.PI);
    toast(c, x, y - lift + 16, 28 * Math.abs(p.c) + 7 * Math.abs(p.s), 27, y);
  }
  // dérapage : étincelles aux roues arrière (blanches, puis bleues, puis orange)
  if (fx & FX.DRIFT) {
    const level = fx & FX.SPARK2 ? 2 : fx & FX.SPARK1 ? 1 : 0;
    lk.wheels.forEach((w, i) => {
      if (w.front) return;
      if (wheelNear(p, w.f, w.r) !== front) return;
      const [x, y] = pt(p, w.f, w.r + Math.sign(w.r) * 3, 0);
      sparks(c, x, y, -p.s + Math.sign(w.r) * p.c * 0.7 - steer * 0.3, level, now, i);
    });
  }
  if (!front) return;
  if (fx & FX.STICKY) drips(c, p, lk, now);
}

/** Contour arc-en-ciel (sucre) : la silhouette de la cache, teinte dans un canvas de travail créé une seule fois. */
let scratch: HTMLCanvasElement | null = null;
function rainbow(ctx: C, img: HTMLCanvasElement, mirror: boolean, now: number) {
  const n = img.width;
  scratch ??= canvas(512, 512);                       // la plus grande taille de cache : on n'en utilise que le coin n × n
  const s = ctx2d(scratch);
  s.setTransform(1, 0, 0, 1, 0, 0); s.globalCompositeOperation = "source-over"; s.clearRect(0, 0, n, n);
  s.drawImage(img, 0, 0);
  s.globalCompositeOperation = "source-in";
  const sh = (now / 4) % 360, g = s.createLinearGradient(0, 0, n, n);
  for (let i = 0; i <= 6; i++) g.addColorStop(i / 6, `hsl(${(sh + i * 60) % 360},100%,60%)`);
  s.fillStyle = g; s.fillRect(0, 0, n, n);
  s.globalCompositeOperation = "source-over";
  ctx.save();
  if (mirror) ctx.scale(-1, 1);
  ctx.globalAlpha *= Math.floor(now / 110) % 2 ? 0.35 : 1;
  for (let i = 0; i < 8; i++) { const a = (i * TAU) / 8; ctx.drawImage(scratch, 0, 0, n, n, -50 + Math.cos(a) * 2.6, -100 + Math.sin(a) * 2.6, 100, 100); }
  ctx.restore();
}

function lettuce(c: C, now: number) {
  const cx = 0, cy = -47, R = 47;
  const g = c.createRadialGradient(cx - 12, cy - 14, 6, cx, cy, R);
  g.addColorStop(0, "rgba(210,255,170,0.06)"); g.addColorStop(0.75, "rgba(120,205,80,0.2)"); g.addColorStop(1, "rgba(90,180,60,0.42)");
  const pts: P2[] = [];
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * TAU, rr = R + (i % 2 ? 3.2 : -1) + Math.sin(a * 3 + now / 260) * 1.6;
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  blob(c, pts); c.fillStyle = g; c.fill();
  c.lineWidth = 3.2; c.strokeStyle = "rgba(76,160,50,0.9)"; c.stroke();
  c.lineWidth = 1.3; c.strokeStyle = "rgba(200,245,150,0.9)"; c.stroke();
  c.strokeStyle = "rgba(76,160,50,0.45)"; c.lineWidth = 1.3; c.beginPath();
  for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU + now / 2200; c.moveTo(cx + Math.cos(a) * (R - 1), cy + Math.sin(a) * (R - 1)); c.quadraticCurveTo(cx + Math.cos(a + 0.2) * (R - 8), cy + Math.sin(a + 0.2) * (R - 8), cx + Math.cos(a + 0.05) * (R - 13), cy + Math.sin(a + 0.05) * (R - 13)); }
  c.stroke();
  c.strokeStyle = "rgba(255,255,255,0.7)"; c.lineWidth = 2.4; c.beginPath(); c.arc(cx, cy, R - 6, Math.PI * 1.15, Math.PI * 1.45); c.stroke();
}

function dizzy(c: C, x: number, y: number, now: number) {
  for (let i = 0; i < 3; i++) {
    const a = now / 160 + (i * TAU) / 3, sx = x + Math.cos(a) * 15, sy = y + Math.sin(a) * 4.5, r = Math.sin(a) > 0 ? 4 : 2.8;
    star(c, sx, sy, r, 5, 0.45, a); ink(c, "#ffe14d", 1);
  }
}

/**
 * Le pilote dans son kart, dans la boîte de drawSprites. `view` vient de viewOf ; `color` = couleur du joueur
 * (la carrosserie) ; opts.fx = drapeaux FX (physics.ts), opts.steer de −1 (gauche) à 1 (droite).
 */
export function drawRacer(ctx: C, pilot: PilotId, kart: KartId, color: string, view: number, px: number, opts: { fx: number; now: number; steer: number }): void {
  const { fx, now } = opts, spin = (fx & FX.SPIN) !== 0;
  const v = ((((spin ? view + Math.floor(now / 70) : view) | 0) % 8) + 8) % 8;
  const mirror = v > 4, base = mirror ? 8 - v : v;
  // braquage en 3 crans dans la cache ; une vue miroir se dessine braquée de l'autre côté puis retournée
  const steer = clamp(opts.steer || 0, -1, 1), drawn = mirror ? -steer : steer;
  const lvl = spin ? 0 : drawn > 0.33 ? 1 : drawn < -0.33 ? -1 : 0;
  const size = bucket(ctx, px);
  const img = cached(`r|${pilot}|${kart}|${color}|${base}|${lvl}|${size}`, size, (c) => paintRacer(c, pilot, kart, color, base, lvl));
  const p = poseOf((v * Math.PI) / 4), lk = KARTS[kart];
  ctx.save();
  ctx.scale(px / 100, px / 100);
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  if (spin) { ctx.translate(0, -40); ctx.rotate(Math.sin(now / 45) * 0.14); ctx.translate(0, 40); }
  const layer = (front: boolean) => { ctx.save(); ctx.scale(S, S); effects(ctx, front, p, lk, fx, now, steer); ctx.restore(); };
  layer(false);
  if (fx & FX.SUGAR) rainbow(ctx, img, mirror, now);
  ctx.save(); if (mirror) ctx.scale(-1, 1); ctx.drawImage(img, -50, -100, 100, 100); ctx.restore();
  layer(true);
  if (spin) { ctx.save(); ctx.scale(S, S); const [x, y] = pt(p, lk.seat[0], 0, lk.seat[1]); dizzy(ctx, x, y - 62, now); ctx.restore(); }
  if (fx & FX.SHIELD) lettuce(ctx, now);
  ctx.restore();
}

/* ---------- Le portrait ---------- */

/** Le pilote de face, en buste, sur un fond rayonnant : remplit le carré [0, px] × [0, px]. */
export function drawPortrait(ctx: C, pilot: PilotId, px: number): void {
  const { accent } = PILOTS[pilot].colors;
  ctx.save();
  ctx.scale(px / 100, px / 100);
  ctx.beginPath(); ctx.rect(0, 0, 100, 100); ctx.clip();
  const g = ctx.createRadialGradient(50, 40, 4, 50, 52, 74);
  g.addColorStop(0, shade(accent, 0.55)); g.addColorStop(1, shade(accent, -0.08));
  ctx.fillStyle = g; ctx.fillRect(0, 0, 100, 100);
  ctx.fillStyle = "rgba(255,255,255,0.16)";
  for (let i = 0; i < 12; i++) { const a = (i * TAU) / 12; ctx.beginPath(); ctx.moveTo(50, 46); ctx.arc(50, 46, 90, a, a + TAU / 24); ctx.closePath(); ctx.fill(); }
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  ctx.save(); ctx.translate(50, 99); ctx.scale(1.36, 1.36); FOOD[pilot](ctx, Math.PI); ctx.restore();
  const v = ctx.createLinearGradient(0, 70, 0, 100); v.addColorStop(0, "rgba(29,21,48,0)"); v.addColorStop(1, "rgba(29,21,48,0.28)");
  ctx.fillStyle = v; ctx.fillRect(0, 70, 100, 30);
  ctx.restore();
}

/* ---------- Les objets lancés ---------- */

function meatball(c: C, now: number) {
  c.fillStyle = "rgba(25,15,45,0.28)"; c.beginPath(); c.ellipse(0, -3, 30, 6.5, 0, 0, TAU); c.fill();
  const cx = 0, cy = -35, R = 31, roll = now / 150;
  const pts: P2[] = [];
  for (let i = 0; i < 18; i++) { const a = (i / 18) * TAU, rr = R + (hash(i) - 0.5) * 3.2; pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]); }
  const g = c.createRadialGradient(cx - 10, cy - 12, 4, cx, cy, R + 4); g.addColorStop(0, "#b8693a"); g.addColorStop(1, "#6b3418");
  blob(c, pts); ink(c, g);
  c.save(); blob(c, pts); c.clip();
  for (let i = 0; i < 14; i++) {                // la texture roule
    const a = i * 2.4 + roll, d = (hash(i + 5) * 0.85) * R, x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d * 0.9;
    c.fillStyle = i % 4 === 0 ? "#4caf50" : i % 2 ? "#5a2a12" : "#c47a46";
    c.beginPath(); c.ellipse(x, y, i % 4 === 0 ? 1.6 : 2.6, i % 4 === 0 ? 1 : 1.8, a, 0, TAU); c.fill();
  }
  c.restore();
  // sauce tomate sur le dessus
  blob(c, [[cx - 20, cy - 20], [cx - 8, cy - 31], [cx + 10, cy - 30], [cx + 21, cy - 19], [cx + 14, cy - 14], [cx + 11, cy - 7], [cx + 7, cy - 14], [cx - 4, cy - 16], [cx - 12, cy - 10], [cx - 15, cy - 17]]);
  ink(c, "#d2401f", LW * 0.8);
  c.fillStyle = "rgba(255,255,255,0.5)"; c.beginPath(); c.ellipse(cx - 8, cy - 25, 5, 1.8, -0.4, 0, TAU); c.fill();
  // l'air bête et méchant
  for (const s of [-1, 1]) {
    c.beginPath(); c.ellipse(cx + s * 9, cy + 2, 5.2, 5.6, 0, 0, TAU); ink(c, "#ffffff", LW * 0.7);
    c.fillStyle = INK; c.beginPath(); c.arc(cx + s * 8, cy + 3.2, 2.6, 0, TAU); c.fill();
    c.beginPath(); c.moveTo(cx + s * 3.5, cy - 3); c.lineTo(cx + s * 14.5, cy - 7.5); c.lineWidth = 3; c.strokeStyle = INK; c.stroke();
  }
  c.beginPath(); c.moveTo(cx - 6, cy + 14); c.quadraticCurveTo(cx, cy + 10.5, cx + 6, cy + 14); c.lineWidth = 2.4; c.stroke();
}

function sprout(c: C, now: number) {
  const bob = Math.sin(now / 120) * 4, cx = 0, cy = -46 + bob;
  c.fillStyle = "rgba(25,15,45,0.25)"; c.beginPath(); c.ellipse(0, -3, 22 - bob, 5.5, 0, 0, TAU); c.fill();
  // traînée de vitesse
  c.strokeStyle = "rgba(255,255,255,0.75)"; c.lineWidth = 2.2; c.beginPath();
  for (const [dx, dy, l] of [[-24, -8, 12], [24, -8, 12], [-20, 10, 9], [20, 10, 9]] as const) { const ph = (now / 200) % 1; c.moveTo(cx + dx, cy + dy + ph * 6); c.lineTo(cx + dx * (1 + l / 30), cy + dy + l * 0.4 + ph * 6); }
  c.stroke();
  c.beginPath(); c.ellipse(cx, cy, 27, 29, 0, 0, TAU); ink(c, "#8fcf5a");
  c.save(); c.beginPath(); c.ellipse(cx, cy, 27, 29, 0, 0, TAU); c.clip();
  for (const [s, a0, a1, col] of [[-1, 0.3, 2.2, "#6fb44a"], [1, 0.95, 2.85, "#6fb44a"], [-1, 0.9, 1.8, "#5aa03b"], [1, 1.35, 2.25, "#5aa03b"]] as const) {
    c.beginPath(); c.ellipse(cx + s * 16, cy + 8, 22, 26, s * 0.4, a0, a1); c.lineTo(cx, cy + 30); c.closePath(); ink(c, col, LW * 0.7);
  }
  c.restore();
  c.beginPath(); c.ellipse(cx, cy, 27, 29, 0, 0, TAU); c.lineWidth = LW; c.strokeStyle = INK; c.stroke();
  c.strokeStyle = "rgba(255,255,255,0.45)"; c.lineWidth = 2.4; c.beginPath(); c.arc(cx, cy, 21, Math.PI * 1.15, Math.PI * 1.45); c.stroke();
  // yeux plissés de chasseur, dents serrées
  for (const s of [-1, 1]) {
    c.beginPath(); c.moveTo(cx + s * 3, cy - 6); c.lineTo(cx + s * 14, cy - 10); c.lineTo(cx + s * 13, cy - 2); c.quadraticCurveTo(cx + s * 7, cy, cx + s * 3, cy - 3); c.closePath(); ink(c, "#ffffff", LW * 0.7);
    c.fillStyle = INK; c.beginPath(); c.arc(cx + s * 8, cy - 4.2, 2.4, 0, TAU); c.fill();
  }
  c.beginPath(); c.roundRect(cx - 7.5, cy + 7, 15, 6, 2); ink(c, "#ffffff", LW * 0.7);
  c.beginPath(); for (const x of [-3.7, 0, 3.7]) { c.moveTo(cx + x, cy + 7); c.lineTo(cx + x, cy + 13); } c.moveTo(cx - 7.5, cy + 10); c.lineTo(cx + 7.5, cy + 10); c.lineWidth = 1; c.stroke();
}

function syrup(c: C, now: number) {
  const pts: P2[] = [];
  for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU, k = 1 + (hash(i + 40) - 0.5) * 0.22; pts.push([Math.cos(a) * 46 * k, -8 + Math.sin(a) * 9.5 * k]); }
  const g = c.createLinearGradient(0, -18, 0, 2); g.addColorStop(0, "#e9a83a"); g.addColorStop(1, "#8f4c0e");
  blob(c, pts); c.fillStyle = g; c.fill(); c.lineWidth = 1.6; c.strokeStyle = "#5e300a"; c.stroke();
  c.save(); blob(c, pts); c.clip();
  const sx = ((now / 25) % 120) - 60;
  c.fillStyle = "rgba(255,240,200,0.35)"; c.beginPath(); c.ellipse(sx, -10, 12, 3, 0, 0, TAU); c.fill();
  c.restore();
  c.fillStyle = "rgba(255,255,255,0.65)"; c.beginPath(); c.ellipse(-18, -12, 10, 1.8, -0.05, 0, TAU); c.fill();
  c.beginPath(); c.arc(16, -10, 1.6, 0, TAU); c.arc(24, -6, 1.1, 0, TAU); c.fill();
}

function pie(c: C, now: number) {
  const cx = 0, cy = -50, R = 38, ry = 14, spin = now / 170, flap = Math.sin(now / 65) * 0.55;
  // ailes qui battent
  for (const s of [-1, 1]) {
    c.save(); c.translate(cx + s * 30, cy - 2); c.rotate(-s * (0.25 + flap)); c.scale(s, 1);
    c.beginPath(); c.moveTo(0, 0); c.bezierCurveTo(10, -14, 24, -16, 30, -10); c.quadraticCurveTo(25, -8, 27, -4); c.quadraticCurveTo(20, -3, 22, 1); c.quadraticCurveTo(13, 2, 0, 4); c.closePath();
    ink(c, "#ffffff", LW * 0.8);
    c.restore();
  }
  // le fond du moule, puis la croûte du dessus
  c.beginPath(); c.ellipse(cx, cy + 5, R, ry, 0, 0, TAU); ink(c, "#b9772f");
  const g = c.createRadialGradient(cx - 8, cy - 4, 2, cx, cy, R); g.addColorStop(0, "#f6cd7a"); g.addColorStop(1, "#d9963f");
  c.beginPath(); c.ellipse(cx, cy, R, ry, 0, 0, TAU); ink(c, g);
  // bord cannelé qui tourne
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * TAU + spin, x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * ry;
    c.beginPath(); c.arc(x, y, 3.3, 0, TAU); ink(c, Math.sin(a) > 0 ? "#e7ad55" : "#d39444", LW * 0.45);
  }
  // fentes d'aération et feuille d'érable au milieu, dans le plan du dessus
  c.save(); c.translate(cx, cy); c.scale(1, ry / R); c.rotate(spin);
  c.strokeStyle = "#8a4f1a"; c.lineWidth = 2.6; c.beginPath();
  for (let i = 0; i < 4; i++) { const a = (i * TAU) / 4 + 0.4; c.moveTo(Math.cos(a) * 15, Math.sin(a) * 15); c.quadraticCurveTo(Math.cos(a + 0.2) * 21, Math.sin(a + 0.2) * 21, Math.cos(a) * 26, Math.sin(a) * 26); }
  c.stroke();
  c.beginPath();
  const leaf: P2[] = [[0, -11], [3, -5], [8, -7], [6, -1], [11, 1], [5, 3], [6, 8], [0, 5], [-6, 8], [-5, 3], [-11, 1], [-6, -1], [-8, -7], [-3, -5]];
  leaf.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath();
  c.fillStyle = "#8a4f1a"; c.fill();
  c.restore();
  // vapeur
  c.strokeStyle = "rgba(255,255,255,0.85)"; c.lineWidth = 2.2; c.beginPath();
  for (const [x0, ph] of [[-6, 0], [7, 0.5]] as const) { const t = (now / 600 + ph) % 1, y0 = cy - 8 - t * 10; c.moveTo(cx + x0, y0); c.bezierCurveTo(cx + x0 - 3, y0 - 3, cx + x0 + 3, y0 - 6, cx + x0, y0 - 9); }
  c.stroke();
}

/** Un objet lancé dans la boîte de drawSprites. La flaque de sirop est à plat au sol ; la tourtière, levée par `z`. */
export function drawShot(ctx: C, kind: Shot["kind"] | "pie", px: number, now: number): void {
  ctx.save();
  ctx.scale(px / 100, px / 100);
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  if (kind === "meatball") meatball(ctx, now);
  else if (kind === "sprout") sprout(ctx, now);
  else if (kind === "syrup") syrup(ctx, now);
  else if (kind === "pie") pie(ctx, now);
  ctx.restore();
}

/* ---------- La boîte à surprises ---------- */

// Un cadeau qui flotte et tourne : rose bonbon, ruban jaune, boucle. Le cube a une symétrie d'un quart de tour :
// BOX_POSES dessins en cache couvrent la rotation.
const BOX_POSES = 16, BOX_TURN_MS = 2400;
const BOX = prism(roundPlan(-21, 21, -21, 21, 3, 0, 42, 1));
function paintBox(c: C, yaw: number) {
  const p = poseOf(Math.PI / 4 + yaw), lift = 26;
  c.translate(0, GROUND - lift);
  shell(c, p, BOX, "#ff4f8b", false, true);
  for (const w of BOX) {
    if (!faces(p, w) || w.len < 20) continue;
    c.save(); onWall(c, p, w); c.beginPath(); c.rect(w.len / 2 - 4, 0, 8, 42); c.restore(); ink(c, "#ffd23f", LW * 0.6);
    c.save(); onWall(c, p, w);
    c.fillStyle = "rgba(255,255,255,0.35)";
    for (const [x, y] of [[0.2, 0.75], [0.8, 0.3], [0.25, 0.25], [0.78, 0.8]] as const) { c.beginPath(); c.arc(x * w.len, y * 42, 2.6, 0, TAU); c.fill(); }
    c.restore();
  }
  const topQ = proj(p, BOX.map((w) => w.q[3]!));
  poly(c, topQ); ink(c, "#ff7aa8");
  for (const [f0, r0, f1, r1] of [[-21, -4, 21, 4], [-4, -21, 4, 21]] as const) { poly(c, proj(p, [[f0, r0, 42], [f0, r1, 42], [f1, r1, 42], [f1, r0, 42]])); ink(c, "#ffd23f", LW * 0.6); }
  // la boucle (toujours de face)
  const [bx, by] = pt(p, 0, 0, 42);
  for (const s of [-1, 1]) { c.beginPath(); c.ellipse(bx + s * 7, by - 6, 7.5, 5, s * -0.5, 0, TAU); ink(c, "#ffd23f", LW * 0.8); c.beginPath(); c.ellipse(bx + s * 7, by - 6, 3, 1.8, s * -0.5, 0, TAU); ink(c, "#e0a800", 0); }
  c.beginPath(); c.arc(bx, by - 4, 3.6, 0, TAU); ink(c, "#ffc400", LW * 0.8);
  c.strokeStyle = "rgba(255,255,255,0.8)"; c.lineWidth = 2;
  const e0 = pt(p, ...BOX[0]!.q[3]!), e1 = pt(p, ...BOX[2]!.q[3]!); c.beginPath(); c.moveTo(e0[0], e0[1] + 2); c.lineTo(e1[0], e1[1] + 2); c.stroke();
}

/** Boîte à surprises qui flotte, tourne et scintille, dans la boîte de drawSprites. */
export function drawBox(ctx: C, px: number, now: number): void {
  const size = bucket(ctx, px), pose = Math.floor((((now % BOX_TURN_MS) + BOX_TURN_MS) % BOX_TURN_MS) / (BOX_TURN_MS / BOX_POSES));
  const img = cached(`b|${pose}|${size}`, size, (c) => paintBox(c, (pose / BOX_POSES) * (Math.PI / 2)));
  const bob = Math.sin(now / 260) * 4;
  ctx.save();
  ctx.scale(px / 100, px / 100);
  ctx.fillStyle = "rgba(25,15,45,0.25)"; ctx.beginPath(); ctx.ellipse(0, -4, 25 + bob, 6, 0, 0, TAU); ctx.fill();
  ctx.drawImage(img, -50, -100 + bob, 100, 100);
  for (let i = 0; i < 3; i++) {
    const ph = (now / 700 + i / 3) % 1, a = i * 2.1 + Math.floor(now / 700 + i / 3);
    const x = Math.cos(a) * 34, y = -60 + bob + Math.sin(a * 1.7) * 26, r = 4.5 * Math.sin(ph * Math.PI);
    star(ctx, x, y, r, 4, 0.28); ctx.fillStyle = "#ffffff"; ctx.fill();
  }
  ctx.restore();
}

/* ---------- Le décor de piste ---------- */

function table(c: C) {
  c.fillStyle = "rgba(25,15,45,0.22)"; c.beginPath(); c.ellipse(0, -3, 48, 6, 0, 0, TAU); c.fill();
  // banc du fond, pattes, plateau, banc de devant
  c.beginPath(); c.roundRect(-44, -40, 88, 6, 3); ink(c, "#f08a24");
  c.beginPath(); for (const x of [-34, 34]) { c.moveTo(x, -40); c.lineTo(x, -2); } c.moveTo(-34, -20); c.lineTo(34, -20); tube(c, "#c3cad3", 2.4);
  c.beginPath(); c.moveTo(-46, -52); c.lineTo(46, -52); c.lineTo(42, -60); c.lineTo(-42, -60); c.closePath(); ink(c, "#efe9dc");
  c.beginPath(); c.rect(-46, -52, 92, 5); ink(c, "#c9c0ab");
  c.beginPath(); c.roundRect(-40, -18, 80, 7, 3); ink(c, "#f08a24");
  c.beginPath(); for (const x of [-30, 30]) { c.moveTo(x, -11); c.lineTo(x, -2); } tube(c, "#c3cad3", 2.4);
  // plateau-repas : assiette, berlingot de lait, pomme
  c.beginPath(); c.moveTo(-28, -55); c.lineTo(10, -55); c.lineTo(8, -60.5); c.lineTo(-26, -60.5); c.closePath(); ink(c, "#a0522d", LW * 0.7);
  c.beginPath(); c.ellipse(-10, -58, 10, 2.6, 0, 0, TAU); ink(c, "#ffffff", LW * 0.6);
  c.fillStyle = "#f2b33d"; c.beginPath(); c.ellipse(-11, -59, 5, 1.4, 0, 0, TAU); c.fill();
  c.beginPath(); c.rect(18, -70, 9, 14); ink(c, "#ffffff", LW * 0.7);
  c.beginPath(); c.moveTo(18, -70); c.lineTo(22.5, -76); c.lineTo(27, -70); c.closePath(); ink(c, "#4f86d9", LW * 0.7);
  c.fillStyle = "#4f86d9"; c.fillRect(19, -64, 7, 3);
  c.beginPath(); c.arc(35, -60, 4.6, 0, TAU); ink(c, "#e5392f", LW * 0.7);
  c.beginPath(); c.moveTo(35, -64.5); c.lineTo(36, -68); c.lineWidth = 1.4; c.stroke();
}

function distributrice(c: C) {
  c.fillStyle = "rgba(25,15,45,0.25)"; c.beginPath(); c.ellipse(4, -3, 36, 6, 0, 0, TAU); c.fill();
  c.beginPath(); c.moveTo(26, -96); c.lineTo(34, -91); c.lineTo(34, -3); c.lineTo(26, -2); c.closePath(); ink(c, "#1f3f7a");
  c.beginPath(); c.roundRect(-26, -98, 52, 96, 3); ink(c, "#2f5fb3");
  // enseigne
  c.beginPath(); c.roundRect(-22, -94, 44, 10, 2); ink(c, "#ffd23f", LW * 0.7);
  c.fillStyle = INK; c.font = "bold 7px system-ui, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("COLLATIONS", 0, -88.6);
  // vitrine et tablettes de collations
  c.beginPath(); c.rect(-21, -80, 30, 54); ink(c, "#bfe6f5", LW * 0.8);
  const SNACK = ["#e5392f", "#ffb627", "#58b947", "#b388ff", "#ff6fa8", "#4fc3f7"];
  for (let row = 0; row < 4; row++) {
    const y = -78 + row * 13.5;
    for (let i = 0; i < 4; i++) { c.beginPath(); c.roundRect(-19 + i * 7, y + 2, 5.4, 8, 1.2); ink(c, SNACK[(row * 4 + i * 3) % SNACK.length]!, 0.9); }
    c.fillStyle = "#8aa0b3"; c.fillRect(-21, y + 10.5, 30, 1.6);
  }
  c.save(); c.beginPath(); c.rect(-21, -80, 30, 54); c.clip(); c.fillStyle = "rgba(255,255,255,0.35)";
  c.beginPath(); c.moveTo(-14, -80); c.lineTo(-6, -80); c.lineTo(-26, -40); c.lineTo(-30, -48); c.closePath(); c.fill(); c.restore();
  // clavier, fente à monnaie, petit écran
  c.beginPath(); c.rect(12, -78, 10, 6); ink(c, "#7dffb0", LW * 0.6);
  c.fillStyle = "#e9edf2"; for (let j = 0; j < 4; j++) for (let i = 0; i < 3; i++) c.fillRect(12.4 + i * 3.4, -68 + j * 3.6, 2.4, 2.4);
  c.beginPath(); c.roundRect(15, -50, 4, 8, 1.4); ink(c, "#1d1530", LW * 0.4);
  // trappe
  c.beginPath(); c.roundRect(-18, -20, 36, 9, 2); ink(c, "#13254a", LW * 0.8);
}

function ketchup(c: C) {
  c.fillStyle = "rgba(25,15,45,0.25)"; c.beginPath(); c.ellipse(0, -3, 22, 5, 0, 0, TAU); c.fill();
  // bouchon pointu
  c.beginPath(); c.moveTo(-9, -80); c.lineTo(-3, -96); c.lineTo(3, -96); c.lineTo(9, -80); c.closePath(); ink(c, "#f4f1ea");
  c.beginPath(); c.arc(0, -96.5, 1.8, 0, TAU); ink(c, "#d7261e", LW * 0.5);
  c.beginPath(); c.roundRect(-14, -84, 28, 7, 2); ink(c, "#f4f1ea");
  // la bouteille
  c.beginPath(); c.moveTo(-14, -77); c.quadraticCurveTo(-19, -70, -19, -60); c.lineTo(-19, -10); c.quadraticCurveTo(-19, -2, -10, -2); c.lineTo(10, -2); c.quadraticCurveTo(19, -2, 19, -10); c.lineTo(19, -60); c.quadraticCurveTo(19, -70, 14, -77); c.closePath();
  ink(c, "#d7261e");
  c.fillStyle = "rgba(0,0,0,0.15)"; c.fillRect(9, -70, 9, 66);
  c.strokeStyle = "rgba(255,255,255,0.55)"; c.lineWidth = 3; c.beginPath(); c.moveTo(-13, -62); c.lineTo(-13, -14); c.stroke();
  // étiquette : une tomate souriante
  c.beginPath(); c.ellipse(0, -40, 14, 15, 0, 0, TAU); ink(c, "#fff6e0", LW * 0.8);
  c.beginPath(); c.arc(0, -38, 8, 0, TAU); ink(c, "#e5392f", LW * 0.7);
  star(c, 0, -45.5, 4.5, 5, 0.4); ink(c, "#4caf50", LW * 0.4);
  c.fillStyle = INK; c.beginPath(); c.arc(-2.6, -38.5, 1, 0, TAU); c.arc(2.6, -38.5, 1, 0, TAU); c.fill();
  c.beginPath(); c.arc(0, -36.5, 2.6, 0.3, Math.PI - 0.3); c.lineWidth = 1.2; c.strokeStyle = INK; c.stroke();
}

function erable(c: C) {
  c.fillStyle = "#f4f8fc"; c.beginPath(); c.ellipse(0, -4, 30, 6, 0, 0, TAU); c.fill();
  // branches nues (c'est le temps des sucres), un peu de neige dessus
  const segs: [number, number, number, number, number][] = [];
  const grow = (x: number, y: number, a: number, len: number, w: number, d: number, seed: number) => {
    const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
    segs.push([x, y, x2, y2, w]);
    if (d) for (const s of [-1, 1]) grow(x2, y2, a + s * (0.38 + hash(seed * 3 + s) * 0.35), len * (0.66 + hash(seed + s) * 0.12), w * 0.62, d - 1, seed * 2 + (s > 0 ? 1 : 0));
  };
  grow(0, -6, -Math.PI / 2, 40, 11, 4, 1);
  c.lineCap = "round";
  for (const [x, y, x2, y2, w] of segs) { c.beginPath(); c.moveTo(x, y); c.lineTo(x2, y2); c.lineWidth = w + LW * 1.1; c.strokeStyle = INK; c.stroke(); }
  for (const [x, y, x2, y2, w] of segs) { c.beginPath(); c.moveTo(x, y); c.lineTo(x2, y2); c.lineWidth = w; c.strokeStyle = "#7a675d"; c.stroke(); }
  for (const [x, y, x2, y2, w] of segs) { if (w < 2.5) continue; c.beginPath(); c.moveTo(x, y - w * 0.35); c.lineTo(x2, y2 - w * 0.35); c.lineWidth = w * 0.35; c.strokeStyle = "#f7fbff"; c.stroke(); }
  c.strokeStyle = "rgba(40,25,20,0.35)"; c.lineWidth = 1; c.beginPath(); c.moveTo(-1.5, -10); c.lineTo(-2, -38); c.moveTo(2.5, -14); c.lineTo(2, -32); c.stroke();
  // chalumeau et chaudière
  c.beginPath(); c.moveTo(4, -30); c.lineTo(10, -29); tube(c, "#9aa3ad", 1.8);
  c.beginPath(); c.moveTo(2, -28); c.lineTo(18, -28); c.lineTo(16.5, -14); c.lineTo(3.5, -14); c.closePath(); ink(c, "#c7cdd4", LW * 0.8);
  c.beginPath(); c.moveTo(0, -28); c.lineTo(10, -34); c.lineTo(20, -28); c.closePath(); ink(c, "#9aa3ad", LW * 0.8);
  c.fillStyle = "#f7fbff"; c.fillRect(-26, -7, 52, 3);
}

function sapin(c: C) {
  c.fillStyle = "rgba(25,15,45,0.18)"; c.beginPath(); c.ellipse(0, -3, 30, 5, 0, 0, TAU); c.fill();
  c.beginPath(); c.rect(-4.5, -16, 9, 14); ink(c, "#5a4334");
  for (let i = 0; i < 5; i++) {
    const y0 = -12 - i * 16.5, wd = 38 - i * 7, tall = 26;
    c.beginPath(); c.moveTo(-wd, y0); c.lineTo(0, y0 - tall); c.lineTo(wd, y0); c.quadraticCurveTo(0, y0 + 4, -wd, y0); c.closePath(); ink(c, i % 2 ? "#2b5446" : "#22483c");
    c.beginPath(); c.moveTo(-wd * 0.55, y0 - tall * 0.45); c.lineTo(0, y0 - tall); c.lineTo(wd * 0.55, y0 - tall * 0.45); c.quadraticCurveTo(wd * 0.2, y0 - tall * 0.5, 0, y0 - tall * 0.38); c.quadraticCurveTo(-wd * 0.2, y0 - tall * 0.5, -wd * 0.55, y0 - tall * 0.45); c.closePath();
    ink(c, "#f4f9fd", LW * 0.6);
  }
}

function chaudiere(c: C) {
  c.fillStyle = "#f4f8fc"; c.beginPath(); c.ellipse(0, -5, 34, 7, 0, 0, TAU); c.fill(); c.lineWidth = 1.2; c.strokeStyle = "#cfe0ee"; c.stroke();
  c.beginPath(); c.moveTo(-26, -60); c.lineTo(26, -60); c.lineTo(21, -8); c.quadraticCurveTo(0, -4, -21, -8); c.closePath(); ink(c, "#c7cdd4");
  c.save(); c.clip();
  c.fillStyle = "rgba(255,255,255,0.45)"; c.fillRect(-18, -60, 6, 54);
  c.fillStyle = "rgba(60,70,90,0.18)"; c.fillRect(10, -60, 18, 54);
  c.restore();
  c.beginPath(); for (const y of [-52, -20]) { c.moveTo(-25.3, y); c.lineTo(25.3, y); } c.lineWidth = 2; c.strokeStyle = "#8d97a3"; c.stroke();
  // feuille d'érable rouge
  c.save(); c.translate(0, -36); c.scale(1.15, 1.15);
  const leaf: P2[] = [[0, -11], [3, -5], [8, -7], [6, -1], [11, 1], [5, 3], [6, 8], [0, 5], [-6, 8], [-5, 3], [-11, 1], [-6, -1], [-8, -7], [-3, -5]];
  poly(c, leaf); c.restore(); ink(c, "#d83a3a", LW * 0.7);
  // couvercle en toit et neige
  c.beginPath(); c.moveTo(-31, -58); c.lineTo(0, -76); c.lineTo(31, -58); c.closePath(); ink(c, "#9aa3ad");
  c.beginPath(); c.moveTo(-24, -63); c.lineTo(0, -77); c.lineTo(24, -63); c.quadraticCurveTo(12, -67, 0, -70); c.quadraticCurveTo(-12, -67, -24, -63); c.closePath(); ink(c, "#f7fbff", LW * 0.6);
}

function cabane(c: C) {
  c.fillStyle = "#f4f8fc"; c.beginPath(); c.ellipse(0, -4, 50, 6, 0, 0, TAU); c.fill();
  // murs en planches, fenêtres éclairées, porte
  c.beginPath(); c.rect(-40, -50, 80, 48); ink(c, "#8e3b2a");
  c.fillStyle = "#74301f"; for (let x = -34; x < 40; x += 7) c.fillRect(x, -49, 1.4, 46);
  for (const x of [-32, 16]) { c.beginPath(); c.rect(x, -40, 16, 13); ink(c, "#ffd27a", LW * 0.8); c.fillStyle = "#5a2a1c"; c.fillRect(x + 7.3, -40, 1.4, 13); c.fillRect(x, -34.2, 16, 1.4); }
  c.beginPath(); c.rect(-7, -32, 14, 30); ink(c, "#4a261a", LW * 0.8);
  c.fillStyle = "#ffd27a"; c.fillRect(-4, -28, 8, 5);
  // cordée de bûches
  for (let row = 0; row < 3; row++) for (let i = 0; i < 3 - row; i++) { c.beginPath(); c.arc(32 + i * 6 + row * 3, -5 - row * 5.6, 3, 0, TAU); ink(c, "#b98a5a", LW * 0.5); }
  // toit enneigé
  c.beginPath(); c.moveTo(-48, -46); c.lineTo(0, -80); c.lineTo(48, -46); c.closePath(); ink(c, "#3a3d45");
  c.beginPath(); c.moveTo(-46, -49); c.lineTo(0, -82); c.lineTo(46, -49); c.lineTo(38, -50); c.lineTo(0, -74); c.lineTo(-38, -50); c.closePath(); ink(c, "#f7fbff", LW * 0.7);
  // lanterneau de l'évaporateur et sa vapeur
  c.beginPath(); c.rect(-9, -92, 18, 14); ink(c, "#7a3023", LW * 0.8);
  c.fillStyle = "#3e1a12"; for (let y = -89; y < -80; y += 3) c.fillRect(-7, y, 14, 1.4);
  c.beginPath(); c.moveTo(-13, -91); c.lineTo(0, -99); c.lineTo(13, -91); c.closePath(); ink(c, "#f7fbff", LW * 0.7);
  c.fillStyle = "rgba(255,255,255,0.85)";
  for (const [x, y, r] of [[-16, -92, 5], [-23, -96, 4], [-29, -98, 3]] as const) { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); }
}

const DECOR: Record<string, (c: C) => void> = { table, distributrice, ketchup, erable, sapin, chaudiere, cabane };

/** Un élément de décor de piste (table, distributrice, ketchup, erable, sapin, chaudiere, cabane) ; inconnu : rien. */
export function drawDecor(ctx: C, kind: string, px: number): void {
  if (!Object.hasOwn(DECOR, kind)) return;
  const size = bucket(ctx, px);
  ctx.drawImage(cached(`d|${kind}|${size}`, size, DECOR[kind]!), -px / 2, -px, px, px);
}

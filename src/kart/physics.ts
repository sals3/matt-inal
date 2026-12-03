// La physique d'un kart : pure, sans DOM, déterministe. Tourne dans le navigateur (son propre kart)
// comme sur le serveur (bots). Mètres et secondes pour le mouvement, millisecondes pour les effets.
import type { KartId } from "../shared";
import { pointAt, project, surface, wallDist, type Surface, type TrackGeom } from "./track";

export const KARTS: Record<KartId, { name: string; emoji: string; vmax: number; accel: number; turn: number; stars: [number, number, number] }> = {
  chariot: { name: "Le Chariot d'épicerie", emoji: "🛒", vmax: 30, accel: 11, turn: 1.9, stars: [3, 1, 2] },
  lunch: { name: "La Boîte à lunch", emoji: "🥪", vmax: 28, accel: 14, turn: 2.2, stars: [2, 2, 2] },
  toaster: { name: "Le Grille-pain", emoji: "🍞", vmax: 26, accel: 18, turn: 2.6, stars: [1, 3, 3] },
};

export const VMAX_ABS = 46; // plus vite que tout turbo possible : plafond du serveur
export const FX = { SPIN: 1, BOOST: 2, SHIELD: 4, SUGAR: 8, DRIFT: 16, SPARK1: 32, SPARK2: 64, STICKY: 128, DONE: 256 } as const;

export interface Input { up: boolean; down: boolean; left: boolean; right: boolean; drift: boolean }

export interface KartPhys {
  x: number; y: number; a: number; v: number; hint: number;
  driftDir: -1 | 0 | 1; driftMs: number;
  boostUntil: number; boostMul: number; spinUntil: number; stickyUntil: number; starUntil: number; shield: boolean;
  surf: Surface; s: number; off: number;
}

const DT_MAX = 0.05;
const BRAKE = 25;            // m/s² en freinant à v > 0
const REVERSE_MAX = 6;       // m/s en marche arrière
const COAST = 4;             // m/s² de traînée sans accélérateur
const OVER_CAP = 14;         // m/s² de perte quand on dépasse le plafond (hors-piste, fin de turbo)
const OFF_CAP = 0.45, CURB_CAP = 0.85, STICKY_CAP = 0.4, SUGAR_MUL = 1.25;
const SPARK1_MS = 800, SPARK2_MS = 1800;
const WALL_LIMIT_PAD = 0.05; // m : on replace le kart juste en deçà du mur

export function newKart(pose: { x: number; y: number; a: number }): KartPhys {
  return {
    x: pose.x, y: pose.y, a: pose.a, v: 0, hint: 0,
    driftDir: 0, driftMs: 0,
    boostUntil: 0, boostMul: 1, spinUntil: 0, stickyUntil: 0, starUntil: 0, shield: false,
    surf: "road", s: 0, off: 0,
  };
}

// Garde le turbo le plus fort et le plus long.
export function boost(k: KartPhys, now: number, ms: number, mul: number): void {
  if (now < k.boostUntil) {
    k.boostUntil = Math.max(k.boostUntil, now + ms);
    k.boostMul = Math.max(k.boostMul, mul);
  } else {
    k.boostUntil = now + ms;
    k.boostMul = mul;
  }
}

/** Plaques turbo de la piste : à moins de `reach` m, turbo de `ms` ms à ×`mul`. Mêmes valeurs pour les humains et les bots. */
export const PAD = { reach: 3, ms: 1000, mul: 1.4 } as const;

/** Sur une plaque turbo (à moins de PAD.reach m) : le turbo est donné ou prolongé. Vrai si le kart est sur une plaque. */
export function padBoost(k: KartPhys, g: TrackGeom, now: number): boolean {
  for (const pad of g.pads) {
    if (Math.hypot(pad.x - k.x, pad.y - k.y) < PAD.reach) { boost(k, now, PAD.ms, PAD.mul); return true; }
  }
  return false;
}

// Départ canon : première pression de l'accélérateur par rapport au feu vert (`goMs`).
export function startBoost(firstPressMs: number | null, goMs: number): "rocket" | "spin" | "none" {
  if (firstPressMs === null) return "none";
  if (firstPressMs >= goMs - 600 && firstPressMs <= goMs) return "rocket";
  if (firstPressMs < goMs - 1500) return "spin";
  return "none";
}

export function kartFx(k: KartPhys, now: number): number {
  let f = 0;
  if (now < k.spinUntil) f |= FX.SPIN;
  if (now < k.boostUntil) f |= FX.BOOST;
  if (k.shield) f |= FX.SHIELD;
  if (now < k.starUntil) f |= FX.SUGAR;
  if (k.driftDir !== 0) {
    f |= FX.DRIFT;
    if (k.driftMs >= SPARK2_MS) f |= FX.SPARK2;
    else if (k.driftMs >= SPARK1_MS) f |= FX.SPARK1;
  }
  if (now < k.stickyUntil) f |= FX.STICKY;
  return f;
}

function locate(k: KartPhys, g: TrackGeom): void {
  const p = project(g, k.x, k.y, k.hint);
  k.hint = p.i; k.s = p.s; k.off = p.off; k.surf = surface(g, p.off);
}

export function stepKart(k: KartPhys, inp: Input, dtIn: number, now: number, g: TrackGeom, kart: KartId): void {
  const dt = Math.min(dtIn, DT_MAX);
  if (!(dt > 0)) return;
  const spec = KARTS[kart];
  const spinning = now < k.spinUntil;
  const boosted = now < k.boostUntil;
  const sugar = now < k.starUntil;
  const sticky = now < k.stickyUntil;
  if (!boosted) k.boostMul = 1;

  // Plafond de vitesse selon la surface et les effets.
  let cap = spec.vmax;
  if (!boosted && !sugar) cap *= k.surf === "off" ? OFF_CAP : k.surf === "curb" ? CURB_CAP : 1;
  if (boosted) cap *= k.boostMul;
  if (sugar) cap *= SUGAR_MUL;
  if (sticky) cap = Math.min(cap, spec.vmax * STICKY_CAP);
  cap = Math.min(cap, VMAX_ABS);

  // Dérapage : seulement hors toupie, touche tenue, assez vite.
  const steer = spinning ? 0 : (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
  if (spinning) {
    cancelDrift(k);
  } else if (!inp.drift || (k.driftDir !== 0 && k.v <= 5)) {
    endDrift(k, now);
  } else if (k.driftDir === 0 && steer !== 0 && k.v > 10) {
    k.driftDir = steer > 0 ? 1 : -1; k.driftMs = 0;
  }

  // Vitesse.
  if (spinning) {
    const target = Math.min(k.v, spec.vmax * 0.2);
    k.v = Math.max(target, k.v - 60 * dt);
  } else if (inp.down && !inp.up) {
    k.v = Math.max(-REVERSE_MAX, k.v - (k.v > 0 ? BRAKE : spec.accel) * dt);
  } else if (inp.up && k.v < cap) {
    k.v = Math.min(cap, k.v + spec.accel * (boosted ? 2.5 : 1) * dt);
  } else if (!inp.up && k.v > 0) {
    k.v = Math.max(0, k.v - COAST * dt);
  } else if (!inp.down && k.v < 0) {
    k.v = Math.min(0, k.v + COAST * dt);
  }
  if (k.v > cap) k.v = Math.max(cap, k.v - OVER_CAP * dt);

  // Direction.
  if (!spinning) {
    const rate = spec.turn * Math.min(1, Math.abs(k.v) / 8);
    let dir = steer;
    if (k.driftDir !== 0) {
      dir = k.driftDir * 0.8 + steer * 0.5;               // virage plus serré, modulé par la direction
      if (steer === k.driftDir) k.driftMs += dt * 1000;   // charge quand on tourne dans le sens du dérapage
    }
    if (k.v < 0) dir = -dir;
    if (sticky) dir += Math.sin(now * 0.02) * 0.35;       // le sirop fait trembler la direction
    k.a += dir * rate * dt;
  }

  k.x += Math.cos(k.a) * k.v * dt;
  k.y += Math.sin(k.a) * k.v * dt;
  locate(k, g);

  if (k.surf === "wall") {
    // On replace le kart juste avant le mur, le long de la droite qui le relie à son point de la ligne
    // centrale : indépendant du signe de `off` (épingles où la projection peut basculer de côté).
    const c = pointAt(g, k.s, 0);
    const dx = k.x - c.x, dy = k.y - c.y, d = Math.hypot(dx, dy) || 1;
    const lim = wallDist(g) - WALL_LIMIT_PAD;
    k.x = c.x + (dx / d) * lim; k.y = c.y + (dy / d) * lim;
    k.v *= -0.3;
    cancelDrift(k);
    locate(k, g);
    if (k.surf === "wall") { k.x = c.x; k.y = c.y; locate(k, g); } // filet de sécurité
  }
}

/**
 * Le « bump » entre karts (R30) : deux centres à moins de `r` m se repoussent ; `loss` = part de la vitesse perdue
 * en rentrant de plein fouet dans un kart collé (proportionnelle au chevauchement) ; au plus `max` m de poussée par appel.
 */
export const BUMP = { r: 1.6, loss: 0.3, max: 0.5 } as const;

/**
 * Pousse `k` hors des karts `others` dont le centre est à moins de BUMP.r, le long de la droite qui sépare les centres,
 * de la MOITIÉ du chevauchement : chacun ne pousse que lui-même (le navigateur son kart, le serveur ses bots), l'autre
 * fait l'autre moitié de son côté, si bien que deux karts finissent à BUMP.r l'un de l'autre, sans rebond. Au plus
 * BUMP.max m par appel (la position envoyée reste sous le plafond du serveur). Celui qui rentre dans l'autre perd un
 * peu de vitesse ; celui qu'on pousse par derrière, rien. Jamais au-delà du mur (wallDist). Vrai s'il a été poussé.
 */
export function bump(k: KartPhys, others: Iterable<{ x: number; y: number }>, g: TrackGeom): boolean {
  const hx = Math.cos(k.a), hy = Math.sin(k.a);
  let px = 0, py = 0, slow = 0;
  for (const o of others) {
    const dx = k.x - o.x, dy = k.y - o.y, d = Math.hypot(dx, dy);
    if (d >= BUMP.r || d < 1e-6) continue;          // centres confondus : pas de direction, on attend le pas suivant
    const nx = dx / d, ny = dy / d, over = BUMP.r - d;
    px += (nx * over) / 2; py += (ny * over) / 2;
    const into = -(nx * hx + ny * hy);              // 1 : l'autre est droit devant moi
    if (k.v > 0 && into > 0) slow = Math.max(slow, (BUMP.loss * into * over) / BUMP.r);
  }
  if (!px && !py) return false;
  const m = Math.hypot(px, py);
  if (m > BUMP.max) { px *= BUMP.max / m; py *= BUMP.max / m; }
  k.x += px; k.y += py;
  k.v *= 1 - slow;
  locate(k, g);
  const lim = wallDist(g) - WALL_LIMIT_PAD;
  if (Math.abs(k.off) > lim) {                      // poussé contre le mur : on reste juste en deçà (comme stepKart)
    const c = pointAt(g, k.s, 0), dx = k.x - c.x, dy = k.y - c.y, d = Math.hypot(dx, dy) || 1;
    k.x = c.x + (dx / d) * lim; k.y = c.y + (dy / d) * lim;
    locate(k, g);
  }
  return true;
}

// Relâcher (ou perdre le dérapage) : mini-turbo selon la charge.
function endDrift(k: KartPhys, now: number): void {
  if (k.driftDir !== 0) {
    if (k.driftMs >= SPARK2_MS) boost(k, now, 1200, 1.3);
    else if (k.driftMs >= SPARK1_MS) boost(k, now, 600, 1.3);
  }
  k.driftDir = 0; k.driftMs = 0;
}

// Mur ou toupie : le dérapage est perdu, sans mini-turbo (se faire frapper ne rapporte rien).
function cancelDrift(k: KartPhys): void {
  k.driftDir = 0; k.driftMs = 0;
}

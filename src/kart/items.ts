// Les objets : métadonnées, tirage selon le rang, simulation des projectiles.
// Pur et déterministe : exécuté à l'identique dans chaque navigateur et sur le serveur.
import type { ItemKind, Shot } from "../shared";
import { boost, type KartPhys } from "./physics";
import { pointAt, project, surface, wallDist, type TrackGeom } from "./track";

export const ITEMS: Record<ItemKind, { emoji: string; name: string; desc: string }> = {
  chili: { emoji: "🌶️", name: "Piment fort", desc: "Un bon coup de feu : turbo court." },
  chili3: { emoji: "🌶️", name: "Trio de piments", desc: "Trois turbos à utiliser un à un." },
  meatball: { emoji: "🧆", name: "Boulette de viande", desc: "Roule tout droit et rebondit sur les murs." },
  sprout: { emoji: "🥬", name: "Chou de Bruxelles chercheur", desc: "Suit la piste, puis fonce sur un rival proche." },
  syrup: { emoji: "🍁", name: "Flaque de sirop d'érable", desc: "Colle ceux qui roulent dedans." },
  mustard: { emoji: "🌭", name: "Giclée de moutarde", desc: "Aveugle les karts devant toi." },
  lettuce: { emoji: "🥗", name: "Bouclier de laitue", desc: "Te protège du prochain coup." },
  sugar: { emoji: "🍬", name: "Rush de sucre", desc: "Un long turbo pour remonter." },
  pie: { emoji: "🥧", name: "Tourtière volante", desc: "Vole jusqu'au meneur et lui tombe dessus." },
};

/**
 * Pas fixe de la simulation des tirs, compté depuis `shot.at` : le serveur et chaque navigateur avancent un tir par pas
 * de cette durée exactement (le reste attend le pas suivant), si bien qu'au même instant simulé tous ont le même état.
 */
export const SHOT_STEP_MS = 1000 / 30;

export const SHOT = { meatballSpeed: 55, sproutSpeed: 48, meatballMs: 8000, syrupMs: 40_000, hitRadius: 2.2, pieMs: 2500, mustardMs: 3000, sugarMs: 6000, spinMs: 1200, stickyMs: 1500 };

export function itemTier(rank: number, total: number): "head" | "middle" | "back" {
  if (total <= 1) return "head";
  const f = (rank - 1) / (total - 1);
  return f < 0.25 ? "head" : f <= 0.75 ? "middle" : "back";
}

const TABLES: Record<"head" | "middle" | "back", [ItemKind, number][]> = {
  head: [["chili", 25], ["meatball", 30], ["syrup", 25], ["lettuce", 20]],
  middle: [["chili", 15], ["chili3", 15], ["meatball", 20], ["sprout", 15], ["syrup", 10], ["mustard", 15], ["lettuce", 10]],
  back: [["chili3", 25], ["sprout", 20], ["mustard", 15], ["sugar", 25], ["chili", 5], ["pie", 10]],
};

export function rollItem(rank: number, total: number, rand: () => number, pieFlying = false): ItemKind {
  const canPie = !pieFlying && rank >= total - 1;
  const table = TABLES[itemTier(rank, total)].map(([k, w]) => [canPie || k !== "pie" ? k : "chili3", w] as [ItemKind, number]);
  const sum = table.reduce((a, [, w]) => a + w, 0);
  let r = rand() * sum;
  for (const [k, w] of table) { if (r < w) return k; r -= w; }
  return table[table.length - 1]![0];
}

export interface ShotSim { x: number; y: number; a: number; hint: number; alive: boolean; bounces: number; age: number /* ms */ }

const MAX_BOUNCES = 3;
const WALL_LIMIT_PAD = 0.05;
const SPROUT_SIGHT = 30;   // m : en deçà, le chou fonce sur sa cible
const SPROUT_LOOK = 12;    // m : visée devant sur la ligne centrale

export function initShot(shot: Shot, g: TrackGeom): ShotSim {
  return { x: shot.x, y: shot.y, a: shot.a, hint: project(g, shot.x, shot.y).i, alive: true, bounces: 0, age: 0 };
}

export function stepShot(sim: ShotSim, shot: Shot, dt: number, g: TrackGeom, targetPos?: { x: number; y: number }): void {
  if (!sim.alive) return;
  sim.age += dt * 1000;
  if (shot.kind === "syrup") { if (sim.age >= SHOT.syrupMs) sim.alive = false; return; }
  if (sim.age >= SHOT.meatballMs) { sim.alive = false; return; }

  const pr = project(g, sim.x, sim.y, sim.hint);
  sim.hint = pr.i;
  if (shot.kind === "sprout") {
    let tx: number, ty: number;
    if (targetPos && Math.hypot(targetPos.x - sim.x, targetPos.y - sim.y) < SPROUT_SIGHT) { tx = targetPos.x; ty = targetPos.y; }
    else { const q = pointAt(g, pr.s + SPROUT_LOOK, 0); tx = q.x; ty = q.y; }
    sim.a = Math.atan2(ty - sim.y, tx - sim.x);
  }
  const speed = shot.kind === "meatball" ? SHOT.meatballSpeed : SHOT.sproutSpeed;
  sim.x += Math.cos(sim.a) * speed * dt;
  sim.y += Math.sin(sim.a) * speed * dt;

  if (shot.kind !== "meatball") return;
  const q = project(g, sim.x, sim.y, sim.hint);
  sim.hint = q.i;
  if (surface(g, q.off) !== "wall") return;
  // Réflexion par rapport à la normale du mur, prise le long de la droite qui relie le point à la ligne
  // centrale (indépendant du signe de `off`, voir physics.ts).
  const c = pointAt(g, q.s, 0);
  const dx = sim.x - c.x, dy = sim.y - c.y, d = Math.hypot(dx, dy) || 1;
  const nx = dx / d, ny = dy / d;
  const lim = wallDist(g) - WALL_LIMIT_PAD;
  sim.x = c.x + nx * lim; sim.y = c.y + ny * lim;
  const vx = Math.cos(sim.a), vy = Math.sin(sim.a), dot = vx * nx + vy * ny;
  if (dot > 0) sim.a = Math.atan2(vy - 2 * dot * ny, vx - 2 * dot * nx);
  sim.hint = project(g, sim.x, sim.y, sim.hint).i;
  if (++sim.bounces >= MAX_BOUNCES) sim.alive = false;
}

/**
 * Un tir en jeu, simulé jusqu'à `t` = shot.at + k × SHOT_STEP_MS (heure serveur). `armed` : vu par CET observateur, le
 * tir s'est déjà éloigné de son lanceur (sparesOwner) ; chaque navigateur et le serveur ont leur propre copie.
 */
export interface LiveShot { shot: Shot; sim: ShotSim; t: number; armed: boolean }

export function liveShot(shot: Shot, g: TrackGeom): LiveShot {
  return { shot, sim: initShot(shot, g), t: shot.at, armed: false };
}

/**
 * Avance un tir à pas fixe (SHOT_STEP_MS) de `live.t` jusqu'à `now` (heure serveur) ; le reste attend l'appel suivant.
 * Le serveur et chaque navigateur passent par ici : au même instant simulé, ils ont le même état, quel que soit leur
 * rythme. `targetOf` donne la position de la cible du chou ; après chaque pas, `onStep` peut arrêter (vrai : touché, retiré).
 */
export function advanceShot(live: LiveShot, now: number, g: TrackGeom, targetOf: (id: string) => { x: number; y: number } | undefined, onStep?: () => boolean): void {
  const target = live.shot.target;
  while (live.sim.alive && now - live.t >= SHOT_STEP_MS) {
    stepShot(live.sim, live.shot, SHOT_STEP_MS / 1000, g, target === undefined ? undefined : targetOf(target));
    live.t += SHOT_STEP_MS;
    if (onStep?.()) return;
  }
}

/** m : un tir ne touche son lanceur qu'après s'être éloigné de lui, une fois, de plus que ça (R32). */
export const OWN_CLEAR = SHOT.hitRadius + 1;

/**
 * Ce tir épargne-t-il ce kart parce que c'est le sien? Le navigateur (pour son kart) et le serveur (pour ses bots)
 * l'appellent à chaque pas avec la position du kart : c'est aussi ce qui arme le tir.
 * - Le chou de Bruxelles chercheur : toujours (il fonce sur un rival que le lanceur voit en retard, donc parfois juste
 *   derrière lui, et revient sur lui).
 * - La boulette et le sirop : tant qu'ils ne se sont pas, une fois, éloignés de lui de plus de OWN_CLEAR m (sans heure
 *   de grâce : la latence n'y change rien). La boulette doit en plus être DEVANT lui dans son sens de marche : partie
 *   de la dernière position que le serveur avait acceptée, elle naît jusqu'à 5 m derrière un kart qui file et doit le
 *   dépasser avant de compter. Lancée vers l'arrière, elle s'arme en s'éloignant ; revenue d'un rebond, elle touche.
 */
export function sparesOwner(live: LiveShot, id: string, pos: { x: number; y: number }): boolean {
  if (live.shot.owner !== id) return false;
  if (live.shot.kind === "sprout") return true;
  if (!live.armed) {
    const dx = live.sim.x - pos.x, dy = live.sim.y - pos.y;
    const ahead = live.shot.kind !== "meatball" || dx * Math.cos(live.sim.a) + dy * Math.sin(live.sim.a) > 0;
    if (ahead && Math.hypot(dx, dy) > OWN_CLEAR) live.armed = true;
  }
  return !live.armed;
}

/** L'effet local d'un objet qu'on utilise : piment (et trio, un à la fois), laitue, sucre. Le reste est un tir ou une attaque. */
export function applyOwnItem(k: KartPhys, item: ItemKind, now: number): void {
  if (item === "chili" || item === "chili3") boost(k, now, 1500, 1.4);
  else if (item === "lettuce") k.shield = true;
  else if (item === "sugar") k.starUntil = now + SHOT.sugarMs;
}

/** Un coup reçu. Faux : paré (étoile, ou bouclier qui saute) ; vrai : le coup porte (la moutarde n'a pas d'effet physique). */
export function applyHit(k: KartPhys, kind: ItemKind, now: number): boolean {
  if (now < k.starUntil) return false;
  if (k.shield) { k.shield = false; return false; }
  if (kind === "meatball" || kind === "sprout" || kind === "pie" || kind === "sugar") k.spinUntil = now + SHOT.spinMs;
  else if (kind === "syrup") k.stickyUntil = now + SHOT.stickyMs;
  return true;
}

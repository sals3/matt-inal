// Les pilotes de l'ordinateur : pur et déterministe. Le serveur les fait rouler à pas fixe (race.ts) ;
// ils passent par la même physique que les humains (stepKart) et ne reçoivent que des touches (Input).
import type { ItemKind, KartId, KartSnap, PilotId } from "../shared";
import { boost, KARTS, newKart, stepKart, type Input, type KartPhys } from "./physics";
import { pointAt, project, type TrackGeom } from "./track";

export const BOT_NAMES: Record<PilotId, string> = {
  poutine: "Capitaine Fromage-en-Grains",
  hotdog: "Sir Moutarde-Relish",
  pizza: "Pépé Péperoni",
  taco: "Taco-Tonnerre",
  sushi: "Maki-Maki Turbo",
  croissant: "Croissant-Express",
  beigne: "Docteur Beigne-Glacé",
  brocoli: "Robo-Brocoli",
};

export interface Bot {
  id: string; pilot: PilotId; kart: KartId; k: KartPhys;
  skill: number;        // 0,9..0,98 : fraction de la vitesse max visée
  line: number;         // décalage latéral préféré (m, positif à gauche)
  item: ItemKind | null; itemAt: number;   // miroir de la main du Racer (le serveur fait foi) ; heure de réception
  useAt: number;        // heure où il compte s'en servir (2 à 6 s après réception)
}

/** Pas fixe de la simulation des bots côté serveur : la même que celle validée par les tests de tour. */
export const BOT_STEP_MS = 1000 / 60;

const LOOK_MIN = 12, LOOK_V = 0.6;     // m : on vise à 12 + v·0,6 devant
const BRAKE_ANGLE = 0.6, BRAKE_V = 15; // rad, m/s
const CURVE_LOOK = 40;                 // m : on regarde la courbe plus loin pour lever le pied
const PAD_REACH = 3;                   // m : un turbo de piste se prend à moins de 3 m
const ELASTIC_BEHIND = 150, ELASTIC_AHEAD = 100;
const USE_MIN_MS = 2000, USE_SPAN_MS = 4000, FRONT_RANGE = 40;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export function newBot(id: string, pilot: PilotId, kart: KartId, pose: { x: number; y: number; a: number }, skill: number, line: number): Bot {
  return { id, pilot, kart, k: newKart(pose), skill, line, item: null, itemAt: 0, useAt: 0 };
}

/** Facteur élastique : plus de 150 m derrière le meneur humain en course → ×1,06, plus de 100 m devant → ×0,92. `leadProg` non fini : aucun humain en course. */
export function elastic(leadProg: number, myProg: number): number {
  if (!Number.isFinite(leadProg)) return 1;
  if (leadProg - myProg > ELASTIC_BEHIND) return 1.06;
  if (myProg - leadProg > ELASTIC_AHEAD) return 0.92;
  return 1;
}

/** Les touches du bot à cet instant : il vise la ligne centrale devant lui, freine dans les virages serrés, dérape dans les longs. */
export function botInput(b: Bot, g: TrackGeom, leadProg: number, myProg: number, now: number, _rand: () => number): Input {
  const k = b.k, p = project(g, k.x, k.y, k.hint);
  const look = LOOK_MIN + Math.max(0, k.v) * LOOK_V;
  const t = pointAt(g, p.s + look, b.line);
  const diff = wrap(Math.atan2(t.y - k.y, t.x - k.x) - k.a);
  // Courbe plus loin devant : on lève le pied avant d'y arriver.
  const bend = Math.abs(wrap(pointAt(g, p.s + CURVE_LOOK).a - pointAt(g, p.s).a));
  const vmax = KARTS[b.kart].vmax;
  const target = Math.min(vmax, vmax * b.skill * elastic(leadProg, myProg)) * (1 - Math.min(0.35, bend * 0.45));
  const turning = Math.abs(diff);
  const left = diff < -0.04, right = diff > 0.04;
  const sign = diff < 0 ? -1 : 1;
  const drift = k.v > 12 && (k.driftDir === 0 ? turning > 0.3 : k.driftDir === sign && turning > 0.12);
  const brake = turning > BRAKE_ANGLE && k.v > BRAKE_V;
  return { up: !brake && (k.v < target || now < k.boostUntil), down: brake, left, right, drift };
}

/** Un pas : touches, turbo de piste (à moins de 3 m d'un tapis), physique. */
export function stepBot(b: Bot, g: TrackGeom, dt: number, now: number, leadProg: number, myProg: number, rand: () => number): void {
  const inp = botInput(b, g, leadProg, myProg, now, rand);
  for (const pad of g.pads) if (Math.hypot(pad.x - b.k.x, pad.y - b.k.y) < PAD_REACH) { boost(b.k, now, 1000, 1.4); break; }
  stepKart(b.k, inp, dt, now, g, b.kart);
}

/** Un objet reçu à `now` : on tire l'heure où il s'en servira. */
export function scheduleUse(b: Bot, now: number, rand: () => number): void {
  b.itemAt = now;
  b.useAt = now + USE_MIN_MS + rand() * USE_SPAN_MS;
}

/** Veut-il s'en servir maintenant, et vers l'arrière ? Boulette devant si un kart est à moins de 40 m devant, sinon derrière ; sirop toujours derrière. */
export function botWantsToUse(b: Bot, ahead: KartSnap | null, _behind: KartSnap | null, now: number, _rand: () => number): { use: boolean; back: boolean } {
  if (!b.item || now < b.useAt) return { use: false, back: false };
  if (b.item === "syrup") return { use: true, back: true };
  if (b.item === "meatball") return { use: true, back: !(ahead && Math.hypot(ahead.x - b.k.x, ahead.y - b.k.y) < FRONT_RANGE) };
  if ((b.item === "pie" || b.item === "mustard") && !ahead) return { use: false, back: false };   // personne à viser : on attend
  return { use: true, back: false };
}

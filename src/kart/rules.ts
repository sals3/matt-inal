// Tours, progression et classement du Grand Prix. TypeScript pur : serveur (Bun) comme navigateur.
import type { Question } from "../shared";
import type { TrackGeom } from "./track";

export const GARAGE_MS = 20_000, COUNTDOWN_MS = 4_000, FINISH_GRACE_MS = 30_000, GRID = 8, GRID_MAX = 12;

const BEHIND = 30, AHEAD = 60;   // fenêtre de franchissement d'un point de passage (m)

/** Nombre de tours : 1..4, 3 par défaut. */
export const kartLaps = (q: Pick<Question, "data">): number => {
  const n = Math.round(q.data.laps ?? 3);
  return Number.isFinite(n) ? Math.min(4, Math.max(1, n)) : 3;
};

/** Ce que la course retient d'un pilote (consommé par le pointage). `time` en ms depuis le feu vert, `prog` de 0 à 1. */
export interface KartRun { finish: boolean; time?: number; prog: number }

/** `lap` commence à 1 ; `next` = prochain point de passage à franchir ; `s` = dernière abscisse vue. */
export interface LapState { lap: number; next: number; s: number }

/** Sur la grille, juste derrière la ligne (s négatif = avant la ligne). */
export function startLap(): LapState { return { lap: 1, next: 1, s: -6 }; }

/** Ne compte un point de passage que franchi vers l'avant, dans l'ordre. */
export function advanceLap(st: LapState, s: number, g: TrackGeom, laps = Infinity): LapState {
  if (st.lap > laps) return st;   // arrivé : l'état est figé
  const prev = st.s;
  let { lap, next } = st;
  const cp = g.cps[next]!;
  const crossed = next === 0
    ? prev > g.len - BEHIND && s < AHEAD
    : prev >= cp - BEHIND && prev < cp && s >= cp && s < cp + AHEAD;
  if (crossed) {
    if (next === 0) { lap++; next = 1; } else next = (next + 1) % g.cps.length;
  }
  return { lap, next, s };
}

/** Distance parcourue : (tour−1)·len + s ; derrière la ligne (next = 1, s dans la 2e moitié) : (tour−2)·len + s. */
export function progress(st: LapState, g: TrackGeom): number {
  if (st.s < 0) return st.s;
  if (st.next === 1 && st.s > g.len / 2) return (st.lap - 2) * g.len + st.s;   // encore derrière la ligne
  return (st.lap - 1) * g.len + st.s;
}

/** Fraction de la course entière, bornée à 0..1. */
export function raceFraction(st: LapState, g: TrackGeom, laps: number): number {
  return Math.min(1, Math.max(0, progress(st, g) / (laps * g.len)));
}

export const isFinished = (st: LapState, laps: number): boolean => st.lap > laps;

/** Les arrivés d'abord (par heure d'arrivée), puis les autres par progression. */
export function rankIds(entries: { id: string; prog: number; finishedAt?: number }[]): string[] {
  return [...entries].sort((a, b) => {
    const fa = a.finishedAt !== undefined, fb = b.finishedAt !== undefined;
    if (fa && fb) return a.finishedAt! - b.finishedAt!;
    if (fa !== fb) return fa ? -1 : 1;
    return b.prog - a.prog;
  }).map((e) => e.id);
}

/** Fenêtre du bonus vitesse : depuis le feu vert. */
export const kartWindowMs = (q: Pick<Question, "timeLimit">): number => q.timeLimit * 1000 - GARAGE_MS - COUNTDOWN_MS;

// La logique pure du client de course (sans DOM, testée sous `bun test`) : instantanés des autres karts et
// interpolation, coups reçus que détecte le navigateur de la victime, tours et place à l'affichage, feux,
// touches, roulette d'objet. client.ts s'en sert à chaque image.
import type { ItemKind, KartSnap } from "../../src/shared";
import { ITEMS, SHOT, sparesOwner, type LiveShot } from "../../src/kart/items";
import { FX, type Input } from "../../src/kart/physics";
import { advanceLap, COUNTDOWN_MS, startLap, type LapState } from "../../src/kart/rules";
import type { TrackGeom } from "../../src/kart/track";
import type { Cam } from "./camera";
import type { SpriteDraw } from "./render";

/** Les autres karts s'affichent avec ce retard (ms) : il y a presque toujours un instantané de chaque côté. */
export const INTERP_MS = 100;
/** Au-delà du dernier instantané (réseau en retard), on prolonge le mouvement au plus ce temps-là (ms). */
export const EXTRAP_MS = 150;
const SNAP_KEEP = 10;
/** Un kart au sucre bouscule à moins de 2 m. */
export const SUGAR_REACH = 2;
export const ROULETTE_MS = 1500;

export interface Snapshot { at: number; k: KartSnap[] }
/** Un kart vu à un instant donné ; `w` = vitesse de rotation (rad/s), pour braquer ses roues. */
export type Seen = KartSnap & { w: number };

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Range un instantané par heure serveur ; on garde les SNAP_KEEP plus récents. */
export function pushSnap(buf: Snapshot[], s: Snapshot): void {
  let i = buf.length;
  while (i > 0 && buf[i - 1]!.at > s.at) i--;
  buf.splice(i, 0, s);
  if (buf.length > SNAP_KEEP) buf.splice(0, buf.length - SNAP_KEEP);
}

/**
 * Les karts à l'heure serveur `t` : interpolés entre les deux instantanés qui l'encadrent (angle par le plus court
 * chemin), le plus ancien tel quel avant le premier, prolongés en ligne droite au plus EXTRAP_MS après le dernier.
 * Les champs discrets (place, tour, effets) viennent de l'instantané le plus proche.
 */
export function interpolate(buf: readonly Snapshot[], t: number): Map<string, Seen> {
  const out = new Map<string, Seen>();
  if (!buf.length) return out;
  const last = buf[buf.length - 1]!;
  if (t >= last.at) {
    const dt = Math.min(t - last.at, EXTRAP_MS) / 1000;
    for (const k of last.k) out.set(k.id, { ...k, x: k.x + Math.cos(k.a) * k.v * dt, y: k.y + Math.sin(k.a) * k.v * dt, w: 0 });
    return out;
  }
  if (t <= buf[0]!.at) {
    for (const k of buf[0]!.k) out.set(k.id, { ...k, w: 0 });
    return out;
  }
  let i = buf.length - 2;
  while (i > 0 && buf[i]!.at > t) i--;
  const A = buf[i]!, B = buf[i + 1]!, span = B.at - A.at, u = span > 0 ? (t - A.at) / span : 1;
  const before = new Map(A.k.map((k) => [k.id, k]));
  for (const b of B.k) {
    const a = before.get(b.id);
    if (!a) { out.set(b.id, { ...b, w: 0 }); continue; }
    const da = wrap(b.a - a.a), near = u < 0.5 ? a : b;
    out.set(b.id, {
      ...near, x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, a: a.a + da * u, v: a.v + (b.v - a.v) * u,
      w: span > 0 ? da / (span / 1000) : 0,
    });
  }
  for (const a of A.k) if (!out.has(a.id)) out.set(a.id, { ...a, w: 0 });
  return out;
}

/**
 * Un tir me touche-t-il? À moins de SHOT.hitRadius ; mes propres tirs m'épargnent (sparesOwner, la même règle que pour
 * les bots au serveur : tant qu'ils ne se sont pas éloignés de moi, et toujours pour le chou de Bruxelles chercheur) ;
 * un tir déjà paré (bouclier, étoile) passe à travers mon kart. Appelé à chaque pas du tir : c'est ce qui l'arme.
 */
export function shotHitsMe(live: LiveShot, me: { x: number; y: number }, myId: string, ignored: ReadonlySet<string>): boolean {
  if (ignored.has(live.shot.id)) return false;
  if (sparesOwner(live, myId, me)) return false;
  return Math.hypot(live.sim.x - me.x, live.sim.y - me.y) < SHOT.hitRadius;
}

/** Le kart au sucre qui me bouscule (à moins de SUGAR_REACH m), sauf moi et ceux déjà comptés pour leur rush en cours. */
export function sugarBump(karts: Iterable<KartSnap>, me: { x: number; y: number }, myId: string, done: ReadonlySet<string>): string | null {
  for (const k of karts) {
    if (k.id === myId || !(k.fx & FX.SUGAR) || done.has(k.id)) continue;
    if (Math.hypot(k.x - me.x, k.y - me.y) < SUGAR_REACH) return k.id;
  }
  return null;
}

/**
 * Les tours à la reprise (reconnexion, onglet rechargé, ou tour local qui s'écarte de celui du serveur), d'après le
 * tour que le serveur a compté et la position : le prochain point de passage est le premier devant. Tour 1, juste
 * derrière la ligne : c'est la grille (comme au départ, franchir la ligne ne compte pas). Si on était plutôt à la fin
 * du premier tour, le tour du serveur corrige l'affichage peu après la ligne.
 */
export function resumeLap(lap: number, s: number, g: TrackGeom, laps: number): LapState {
  if (lap <= 1 && s > g.len - 60) return advanceLap(startLap(), s, g, laps);
  const n = g.cps.length;
  return { lap, next: (Math.floor(s / (g.len / n)) + 1) % n, s };
}

/** Le tour affiché : celui en cours, de 1 au nombre de tours. */
export const lapShown = (st: LapState, laps: number): number => Math.max(1, Math.min(laps, st.lap));

/** La place en gros (« 1er », « 3e ») et le total (« /8 »). */
export function placeLabel(place: number, total: number): { big: string; of: string } {
  return { big: place === 1 ? "1er" : `${place}e`, of: `/${total}` };
}

/**
 * Les feux de départ (COUNTDOWN_MS = 4 s avant le feu vert) : 0 = feux éteints (« Prêts? »), puis 3, 2, 1 (le départ
 * canon tombe dans le « 1 »), et "go" pendant la seconde qui suit le feu vert. Null au garage et ensuite.
 */
export function lights(now: number, go: number): 0 | 1 | 2 | 3 | "go" | null {
  if (now < go - COUNTDOWN_MS || now >= go + 1000) return null;
  if (now >= go) return "go";
  const n = Math.ceil((go - now) / 1000);
  return n >= 4 ? 0 : (n as 1 | 2 | 3);
}

/** « Fin de la course dans N s » : secondes entières qui restent avant la fin forcée (heure serveur), null sans fin fixée. */
export const endCountdown = (endAt: number | null, now: number): number | null => (endAt === null ? null : Math.max(0, Math.ceil((endAt - now) / 1000)));

// Position physique des touches (KeyboardEvent.code) : WASD reste en place sur un clavier AZERTY.
const KEYS: Record<string, keyof Input | "use"> = {
  ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down", ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right",
  Space: "drift", ShiftLeft: "drift", ShiftRight: "drift",
  KeyX: "use", KeyE: "use", ControlLeft: "use", ControlRight: "use",
};

/** Ce que fait une touche du jeu (null : pas une touche du jeu). */
export const keyAction = (code: string): keyof Input | "use" | null => (Object.hasOwn(KEYS, code) ? KEYS[code]! : null);

/**
 * La touche du jeu d'un événement clavier, ou null s'il revient au navigateur : avec Cmd ou Alt, ou avec Ctrl sur une
 * autre touche que Ctrl (Ctrl seul est une touche d'objet), c'est un raccourci (Ctrl+W, Cmd+R, Alt+←…). Relâcher une
 * touche du jeu compte toujours : ↑ lâchée en tenant Ctrl ne reste pas enfoncée.
 */
export function gameKey(e: { type: string; code: string; metaKey: boolean; altKey: boolean; ctrlKey: boolean }): keyof Input | "use" | null {
  const shortcut = e.metaKey || e.altKey || (e.ctrlKey && !e.code.startsWith("Control"));
  return shortcut && e.type !== "keyup" ? null : keyAction(e.code);
}

/** Le kart que regarde le spectateur : le mieux placé encore en course ; si tout le monde est arrivé, le premier. */
export function leaderToWatch(karts: Iterable<KartSnap>): KartSnap | null {
  let best: KartSnap | null = null, first: KartSnap | null = null;
  for (const k of karts) {
    if (!first || k.place < first.place) first = k;
    if (!(k.fx & FX.DONE) && (!best || k.place < best.place)) best = k;
  }
  return best ?? first;
}

const POOL = (Object.keys(ITEMS) as ItemKind[]).filter((k) => k !== "chili3").map((k) => ITEMS[k].emoji);

/**
 * La roulette de la case d'objet : elle défile en ralentissant pendant ROULETTE_MS (de 14 à 3 images par seconde),
 * puis s'arrête sur l'objet reçu.
 */
export function roulette(item: ItemKind, since: number, now: number): { emoji: string; done: boolean } {
  const e = (now - since) / 1000;
  if (e >= ROULETTE_MS / 1000) return { emoji: ITEMS[item].emoji, done: true };
  const t = Math.max(0, e), b = 11 / (2 * (ROULETTE_MS / 1000));
  return { emoji: POOL[Math.floor(14 * t - b * t * t) % POOL.length]!, done: false };
}

/** Les touches du kart : clavier et boutons tactiles. Au tactile, l'accélérateur est toujours enfoncé ; rien pendant un patinage. */
export function driveInput(keys: Input, touch: { left: boolean; right: boolean; drift: boolean }, touchMode: boolean, now: number, stallUntil: number): Input {
  return {
    up: (keys.up || touchMode) && now >= stallUntil,
    down: keys.down,
    left: keys.left || touch.left,
    right: keys.right || touch.right,
    drift: keys.drift || touch.drift,
  };
}

/** Sous le bas de l'écran (≈ 6 m devant la caméra), un sprite s'efface entre NEAR_FADE et NEAR_GONE m de profondeur. */
export const NEAR_FADE = 4.5, NEAR_GONE = 2;

/**
 * Un sprite collé sur la caméra (une boîte qu'on frôle, un arbre au bord) remplirait l'écran : pâli, puis retiré.
 * Liste neuve, sprites pâlis copiés : ceux qu'on reçoit (le décor, construit une fois) ne sont jamais modifiés.
 */
export function nearFade(list: readonly SpriteDraw[], cam: Cam): SpriteDraw[] {
  const ca = Math.cos(cam.a), sa = Math.sin(cam.a), out: SpriteDraw[] = [];
  for (const sp of list) {
    const f = ((sp.x - cam.x) * ca + (sp.y - cam.y) * sa - NEAR_GONE) / (NEAR_FADE - NEAR_GONE);
    if (f >= 1) out.push(sp);
    else if (f > 0) out.push({ ...sp, draw: (c, px, view) => { c.globalAlpha *= f; sp.draw(c, px, view); } });
  }
  return out;
}

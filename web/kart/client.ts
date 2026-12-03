// Le client de course du Grand Prix (navigateur, sans React) : boucle requestAnimationFrame, touches, kart local
// (la physique partagée de src/kart), instantanés des autres karts interpolés, tirs simulés à pas fixe, coups reçus,
// objets, envois au serveur, caméra, rendu, mini-carte et moteur. KartGame.tsx le crée, lui passe l'état public et
// les messages de course, et affiche le HUD qu'il publie. Toutes les heures sont en heure serveur (ms).
import type { ClientMsg, ItemKind, KartId, KartPublic, PilotId, Player, PublicState, Question, TrackId } from "../../src/shared";
import { advanceShot, applyHit, applyOwnItem, ITEMS, liveShot, SHOT, type LiveShot } from "../../src/kart/items";
import { boost, bump, FX, kartFx, newKart, padBoost, startBoost, stepKart, type Input, type KartPhys } from "../../src/kart/physics";
import { advanceLap, kartLaps, startLap, type LapState } from "../../src/kart/rules";
import { gridSlot, pointAt, project, trackGeom, TRACKS, type TrackGeom } from "../../src/kart/track";
import { sfx, type KartMsg } from "../lib";
import { createEngine } from "./audio";
import { prebuildBackdrop } from "./backdrop";
import { chaseCam } from "./camera";
import { buildFloor, drawSprites, drawWorld, type Floor, type SpriteDraw } from "./render";
import {
  driveInput, endCountdown, gameKey, INTERP_MS, interpolate, lapShown, leaderToWatch, lights, nearFade, pushSnap, resumeLap, roulette,
  shotHitsMe, sugarBump, type Seen, type Snapshot,
} from "./sim";
import { drawBox, drawDecor, drawRacer, drawShot, PILOTS } from "./sprites";

/** Tailles des sprites, en mètres (largeur et hauteur de la boîte de drawSprites). Le kart : 1,8 m, le cadrage de camera.ts. */
export const SPRITE_M = { kart: 1.8, box: 2.4, meatball: 1.3, sprout: 1.3, syrup: 4.6, pie: 2.2 } as const;
const DECOR_M: Record<string, number> = { table: 4.2, distributrice: 4.6, ketchup: 3.6, erable: 10, sapin: 9, chaudiere: 2.6, cabane: 9.5 };

const SEND_MS = 66;            // une position au serveur toutes les 66 ms (≈ 15/s)
const STEP = 1 / 120;          // sous-pas de la physique locale : même conduite à 60, 120 ou 144 i/s
const BOX_REACH = 1.8;         // m : on passe dans une boîte
const BOX_AGAIN_MS = 3000;     // comme le serveur : la même boîte, pas avant 3 s
const HIT_FRESH_MS = 150;      // on ne vérifie les coups que sur les pas récents (pas pendant un rattrapage)
const CAM_TURN = 5;            // la caméra rattrape l'angle du kart (1/s) : en dérapage, on voit le kart de trois quarts
const FINISH_SHOW_MS = 3500;   // « 🏁 2e! » en gros, puis vue spectateur
const PIE_HIGH = 26;           // m : la tourtière tombe de là
const HOP_MS = 260, HOP_M = 0.35;
const LAP_TRUST_MS = 1500;     // au-delà, le tour du serveur l'emporte sur le compte local
const ROCKET = { ms: 1200, mul: 1.4 }, STALL_MS = 800;
const FINISH_BRAKE = 6;        // m/s² en plus de la traînée : après la ligne, le kart s'arrête en 2 à 3 s
const NO_INPUT: Input = { up: false, down: false, left: false, right: false, drift: false };

export type TouchAction = "left" | "right" | "drift" | "use";
export type Lights = ReturnType<typeof lights>;

/** Ce que l'écran affiche par-dessus le canvas (publié seulement quand ça change). */
export interface Hud {
  mode: "wait" | "race" | "watch";
  place: number; total: number; lap: number; laps: number;
  item: ItemKind | null; face: string; n: number; rolling: boolean;   // face : l'emoji de la case (roulette ou objet)
  time: string;
  lights: Lights;
  msg: string; bubble: string;
  mustard: boolean; pieWarn: boolean; wrongWay: boolean;
  finish: number | null; finishBig: boolean;
  endIn: number | null;   // fin forcée (30 s après le premier arrivé) : secondes qui restent, pour qui roule encore
  watching: string | null;
  over: boolean;
}

/* ---------- Préparation de la piste (au garage) ---------- */

const floors = new Map<TrackId, Floor>();

export const trackOf = (q: Question): TrackId => (q.data.track && Object.hasOwn(TRACKS, q.data.track) ? q.data.track : "cafeteria");

export function floorFor(id: TrackId): Floor {
  let f = floors.get(id);
  if (!f) { f = buildFloor(trackGeom(id)); floors.set(id, f); }
  return f;
}

/** Texture du sol et panorama construits d'avance, une fois la police d'affichage chargée : rien de lourd en course. */
export async function prepareTrack(id: TrackId): Promise<void> {
  try { await document.fonts.load(`30px "Shrikhand"`); } catch { /* police absente : tant pis */ }
  floorFor(id);
  prebuildBackdrop(trackGeom(id));
}

/* ---------- Un client par question ---------- */

let kept: { key: string; client: RaceClient } | null = null;

/**
 * Le client de course de la question en cours (clé : question et heure de départ). L'écran de course peut être démonté
 * puis remonté en pleine course (profil ouvert, puis fermé) : il retrouve le même client, avec son objet en main, ses
 * tirs et son kart, et useGame lui rejoue les messages reçus entre-temps. Une autre question en crée un neuf.
 */
export function raceClientFor(key: string, make: () => RaceClient): RaceClient {
  if (kept?.key !== key) kept = { key, client: make() };
  return kept.client;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const r2 = (n: number) => Math.round(n * 100) / 100;
export const chrono = (ms: number) => {
  const t = Math.max(0, Math.floor(ms / 100)), s = Math.floor(t / 10);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}.${t % 10}`;
};

interface Pie { from: string; to: string; land: number; done: boolean }

export class RaceClient {
  private g: TrackGeom;
  private track: TrackId;
  private laps: number;
  private s: PublicState | null = null;
  private done = false;
  // Le kart local.
  private kart: KartPhys | null = null;
  private kartId: KartId = "lunch";
  private pilot: PilotId = "poutine";
  private lap: LapState = startLap();
  private started = false;
  private stallUntil = 0;
  private upSince: number | null = null;
  private keys: Input = { up: false, down: false, left: false, right: false, drift: false };
  private touch = { left: false, right: false, drift: false };
  private touchMode = false;
  private steer = 0;
  private hopAt = -Infinity;
  private lastSend = -Infinity;
  private wrongSince = 0;
  private lapOffSince = 0;
  // Le monde vu du serveur.
  private snaps: Snapshot[] = [];
  private shots = new Map<string, LiveShot>();
  private gone = new Set<string>();
  private passThrough = new Set<string>();
  private pies: Pie[] = [];
  private sugarDone = new Set<string>();
  private boxHidden: number[];
  private bursts: { x: number; y: number; at: number }[] = [];
  // L'objet en main.
  private item: ItemKind | null = null;
  private itemN = 0;
  private rollFrom = -Infinity;
  private rollSounded = true;
  private boxAskAt = -Infinity;
  private useLockUntil = 0;
  private pieAsked = false;
  private pieSeen = false;
  // Affichage.
  private finishPlace: number | null = null;
  private finishAt = 0;
  private mustardUntil = 0;
  private msg = ""; private msgUntil = 0;
  private bubble = ""; private bubbleUntil = 0; private lastQuip = -Infinity;
  private lastPlace = 0;
  private lastLights: Lights = null;
  private lastBoost = 0; private boostSfxAt = -Infinity;
  private hud: Hud | null = null;
  private onHud: ((h: Hud) => void) | null = null;
  // Rendu.
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private mini: HTMLCanvasElement | null = null;
  private miniBase: { cv: HTMLCanvasElement; size: number; k: number; x0: number; y0: number } | null = null;
  private floor: Floor | null = null;
  private decor: SpriteDraw[];
  private raf = 0;
  private lastT = 0;
  private camA: number | null = null;
  private camId = "";
  private fov = 0;
  private now = 0;
  private off = 0; private offSet = false;
  private engine = createEngine();
  private seen = new Map<string, Seen>();

  /** `send` : envoi silencieux (hors ligne, rien ne part ; le bandeau « Connexion perdue » suffit, pas de toast par message). */
  constructor(private o: { q: Question; me: Player; offset: { current: number }; send: (m: ClientMsg) => unknown }) {
    this.track = trackOf(o.q);
    this.g = trackGeom(this.track);
    this.laps = kartLaps(o.q);
    this.boxHidden = this.g.boxes.map(() => 0);
    this.decor = this.g.def.theme.decor.map((d) => {
      const p = pointAt(this.g, d.s * this.g.len, d.off);
      return { x: p.x, y: p.y, size: DECOR_M[d.kind] ?? 4, draw: (c: CanvasRenderingContext2D, px: number) => drawDecor(c, d.kind, px) };
    });
  }

  /* ----- Entrées de KartGame ----- */

  update(s: PublicState, done: boolean): void {
    this.s = s;
    this.done = done;
    const f = s.kart?.finished.find((x) => x.id === this.o.me.id);
    if (f && this.finishPlace === null) this.finished(f.place);
  }

  message(m: KartMsg): void {
    const now = this.serverNow(), me = this.o.me.id;
    if (m.t === "karts") { pushSnap(this.snaps, { at: m.at, k: m.k }); return; }
    if (m.t === "kitem") {
      const had = this.item;
      this.item = m.item;
      this.itemN = m.item ? m.n ?? 1 : 0;
      this.useLockUntil = 0;
      if (m.item && !had && now - this.boxAskAt < 3000) { this.rollFrom = now; this.rollSounded = false; }
      if (!m.item && this.pieAsked && !this.pieSeen) this.say("🥧 Personne devant : ta tourtière tombe dans le vide!");
      this.pieAsked = false;
      return;
    }
    const ev = m.ev;
    if (ev.k === "shot") {
      if (!this.shots.has(ev.shot.id) && !this.gone.has(ev.shot.id)) this.shots.set(ev.shot.id, liveShot(ev.shot, this.g));
    } else if (ev.k === "gone") {
      this.shots.delete(ev.id); this.gone.add(ev.id);
    } else if (ev.k === "mustard") {
      if (ev.from === me) this.say(`🌭 Moutarde! ${ev.to.length ? `${ev.to.length} kart${ev.to.length > 1 ? "s" : ""} aveuglé${ev.to.length > 1 ? "s" : ""}` : "Personne devant…"}`);
      else if (ev.to.includes(me) && this.driving(now) && applyHit(this.kart!, "mustard", now)) {
        this.mustardUntil = now + SHOT.mustardMs;
        this.o.send({ t: "khit", qid: this.o.q.id, item: "mustard", by: ev.from });
        sfx("hit");
      }
    } else if (ev.k === "pie") {
      this.pies.push({ from: ev.from, to: ev.to, land: ev.land, done: false });
      if (ev.from === me) { this.pieSeen = true; this.say(`🥧 Ta tourtière vole vers ${this.nameOf(ev.to)}!`); }
      else if (ev.to === me) this.say("🥧 Une tourtière fonce sur toi!");
    } else if (ev.k === "hit") {
      const e = ITEMS[ev.item].emoji;
      if (ev.to === me) {
        this.say(ev.by === me ? `${e} Tu t'es eu toi-même!` : `${e} ${this.nameOf(ev.by)} t'a eu!`);
        this.quip("hit", now);
      } else if (ev.by === me) this.say(`${e} T'as eu ${this.nameOf(ev.to)}!`);
    } else if (ev.k === "finish" && ev.id === me) this.finished(ev.place);
  }

  /** Écran tactile (détecté par KartGame, ou premier toucher) : l'accélérateur est automatique dès le feu vert. */
  setTouch(on: boolean): void {
    this.touchMode = on;
  }

  /** Boutons tactiles. */
  press(a: TouchAction, down: boolean): void {
    this.touchMode = true;
    if (a === "use") { if (down) this.use(false); return; }
    this.touch[a] = down;
    if (a === "drift" && down) this.hopAt = this.serverNow();
  }

  /** Branche le canvas de course (et la mini-carte) : la boucle, les touches et le moteur démarrent. */
  attach(canvas: HTMLCanvasElement, mini: HTMLCanvasElement | null, onHud: (h: Hud) => void): void {
    this.detach();
    this.canvas = canvas; this.ctx = canvas.getContext("2d"); this.mini = mini; this.onHud = onHud; this.hud = null;
    this.floor = floorFor(this.track);
    addEventListener("keydown", this.onKey);
    addEventListener("keyup", this.onKey);
    addEventListener("blur", this.onBlur);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.lastT = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  detach(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    removeEventListener("keydown", this.onKey);
    removeEventListener("keyup", this.onKey);
    removeEventListener("blur", this.onBlur);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.onBlur();
    this.engine.stop();
    this.canvas = null; this.ctx = null; this.mini = null; this.onHud = null;
  }

  /* ----- Touches ----- */

  private onKey = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.isContentEditable || el.matches?.("input, textarea, select"))) return;
    const a = gameKey(e);
    if (!a) return;
    e.preventDefault();
    const down = e.type === "keydown";
    if (a === "use") { if (down && !e.repeat) this.use(this.keys.down); return; }
    if (a === "up" && down !== this.keys.up) this.upSince = down ? this.serverNow() : null;
    if (a === "drift" && down && !this.keys.drift) this.hopAt = this.serverNow();
    this.keys[a] = down;
  };

  private onBlur = () => {
    this.keys = { up: false, down: false, left: false, right: false, drift: false };
    this.touch = { left: false, right: false, drift: false };
    this.upSince = null;
  };

  // Onglet caché : requestAnimationFrame s'arrête, donc plus d'engine.set ; on coupe le moteur ici (il repart au retour).
  private onVisibility = () => {
    if (!document.hidden) return;
    this.engine.stop();
    this.onBlur();
  };

  /* ----- La boucle ----- */

  private frame = (t: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, Math.max(0, (t - this.lastT) / 1000));
    this.lastT = t;
    this.now = this.tick();
    const kp = this.s?.kart;
    if (kp) this.logic(this.now, t, dt, kp);
    this.render(this.now, dt);
    this.publish(this.now);
  };

  /** L'horloge serveur, lissée : l'écart suit `offset` d'au plus 2 ms par image (pas de saut dans l'interpolation). */
  private tick(): number {
    const target = this.o.offset.current;
    if (!this.offSet || Math.abs(target - this.off) > 1000) { this.off = target; this.offSet = true; }
    else this.off += Math.max(-2, Math.min(2, target - this.off));
    return Date.now() + this.off;
  }

  private serverNow(): number { return this.offSet ? Date.now() + this.off : Date.now() + this.o.offset.current; }

  private isRacer(kp: KartPublic): boolean {
    const me = this.o.me.id;
    return kp.order.length ? kp.order.includes(me) : !!kp.entries[me];
  }

  /** Mon kart roule : en course, après le feu vert, pas encore arrivé, chrono pas écoulé. */
  private driving(now: number): boolean {
    const kp = this.s?.kart;
    return !!this.kart && !!kp && now >= kp.go && this.finishPlace === null && !this.done;
  }

  private logic(now: number, t: number, dt: number, kp: KartPublic): void {
    if (this.isRacer(kp) && !this.kart) this.mount(now, kp);
    const k = this.kart;
    if (k && !this.started && now >= kp.go) this.launch(kp.go);
    const driving = this.driving(now);
    if (driving) this.drive(now, dt, k!);
    else if (k && this.started) this.coast(dt, now, k);
    this.stepShots(now, driving);
    this.landPies(now, driving);
    if (driving) {
      this.sugar(now, k!);
      this.boxes(now, k!);
      if (t - this.lastSend >= SEND_MS) {
        this.lastSend = t;
        this.o.send({ t: "kpos", qid: this.o.q.id, x: r2(k!.x), y: r2(k!.y), a: Math.round(k!.a * 1000) / 1000, v: Math.round(k!.v * 10) / 10, fx: kartFx(k!, now) });
      }
    }
    this.engine.set(k && this.mode(now) === "race" ? k.v : 0, !!k && now < k.boostUntil, !!k && this.mode(now) === "race" && !this.done);
    const lt = lights(now, kp.go);
    if (lt !== this.lastLights) {
      if (lt === 1 || lt === 2 || lt === 3) sfx("count");
      else if (lt === "go") sfx("good");
      this.lastLights = lt;
    }
  }

  /**
   * Mon kart apparaît : sur la grille avant le feu vert ; en pleine course (reconnexion, onglet rechargé), là où le
   * serveur m'a vu en dernier (mon entrée du premier instantané reçu), jamais sur la grille.
   */
  private mount(now: number, kp: KartPublic): void {
    const me = this.o.me.id, mine = this.snaps.at(-1)?.k.find((x) => x.id === me);
    const e = kp.entries[me];
    if (e) { this.kartId = e.kart; this.pilot = e.pilot; }
    if (now >= kp.go) {
      if (!mine) return;                          // on attend l'instantané (welcome en envoie un)
      this.kart = newKart(mine);
      this.kart.v = mine.v;
      const p = project(this.g, mine.x, mine.y);
      this.lap = resumeLap(mine.lap, p.s, this.g, this.laps);
      this.started = true;
    } else {
      const slot = kp.order.indexOf(me);
      if (!mine && slot < 0) return;
      const pose = mine ?? gridSlot(this.g, slot);
      this.kart = newKart(pose);
      this.lap = advanceLap(startLap(), project(this.g, pose.x, pose.y).s, this.g, this.laps);
    }
    const p = project(this.g, this.kart.x, this.kart.y);
    Object.assign(this.kart, { hint: p.i, s: p.s, off: p.off });
    this.camA = this.kart.a;
  }

  /** Le feu vert : départ canon (accélérer dans le « 1 ») ou patinage (accélérateur tenu trop tôt). Pas au cellulaire. */
  private launch(go: number): void {
    this.started = true;
    const r = startBoost(this.keys.up ? this.upSince : null, go);
    if (r === "rocket") { boost(this.kart!, go, ROCKET.ms, ROCKET.mul); this.say("🚀 Départ canon!"); }
    else if (r === "spin") { this.stallUntil = go + STALL_MS; this.say("💨 Trop tôt : tu patines!"); }
  }

  private drive(now: number, dt: number, k: KartPhys): void {
    const inp = driveInput(this.keys, this.touch, this.touchMode, now, this.stallUntil);
    padBoost(k, this.g, now);
    const n = Math.max(1, Math.ceil(dt / STEP));
    for (let i = 0; i < n; i++) stepKart(k, inp, dt / n, now, this.g, this.kartId);
    // R30 : poussé hors des karts tels qu'on les voit à l'écran (interpolés), bots compris ; les arrivés ne comptent plus.
    const me = this.o.me.id, shown = interpolate(this.snaps, now - INTERP_MS);
    bump(k, [...shown.values()].filter((o) => o.id !== me && !(o.fx & FX.DONE)), this.g);
    if (k.boostUntil > this.lastBoost + 100 && now - this.boostSfxAt > 400) { sfx("boost"); this.boostSfxAt = now; }
    this.lastBoost = k.boostUntil;
    const target = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
    this.steer += (target - this.steer) * Math.min(1, dt * 10);
    const before = this.lap.lap;
    this.lap = advanceLap(this.lap, k.s, this.g, this.laps);
    // Le tour local s'écarte de celui du serveur depuis plus de LAP_TRUST_MS (reprise ambiguë, position refusée) : on reprend le sien.
    const srv = this.snaps.at(-1)?.k.find((x) => x.id === this.o.me.id)?.lap;
    if (srv === undefined || Math.min(this.lap.lap, this.laps) === srv) this.lapOffSince = 0;
    else if (!this.lapOffSince) this.lapOffSince = now;
    else if (now - this.lapOffSince > LAP_TRUST_MS) { this.lap = resumeLap(srv, k.s, this.g, this.laps); this.lapOffSince = 0; }
    if (this.lap.lap > before) {
      if (this.lap.lap > this.laps) this.say("🏁 Arrivée!");
      else if (this.lap.lap === this.laps) this.say("🏁 Dernier tour!");
      else this.say(`Tour ${this.lap.lap}/${this.laps}`);
    }
    // Mauvais sens : de dos à la piste depuis plus d'une seconde.
    const back = Math.abs(wrap(k.a - pointAt(this.g, k.s).a)) > 2.2 && Math.abs(k.v) > 3;
    this.wrongSince = back ? this.wrongSince || now : 0;
  }

  /** Arrivé (ou chrono écoulé) : le kart roule sur son erre jusqu'à l'arrêt, sans touches ni envois au serveur. */
  private coast(dt: number, now: number, k: KartPhys): void {
    if (k.v === 0) return;
    const n = Math.max(1, Math.ceil(dt / STEP));
    for (let i = 0; i < n; i++) stepKart(k, NO_INPUT, dt / n, now, this.g, this.kartId);
    k.v = k.v > 0 ? Math.max(0, k.v - FINISH_BRAKE * dt) : Math.min(0, k.v + FINISH_BRAKE * dt);
  }

  /** Utilise l'objet en main (vers l'arrière si ↓ est tenue) : l'effet local tout de suite, le reste par le serveur. */
  private use(back: boolean): void {
    const now = this.serverNow(), k = this.kart, item = this.item;
    if (!k || !item || !this.driving(now) || now < this.useLockUntil || !roulette(item, this.rollFrom, now).done) return;
    this.useLockUntil = now + 1000;
    this.o.send({ t: "kuse", qid: this.o.q.id, ...(back ? { back: true } : {}) });
    applyOwnItem(k, item, now);
    if (item === "pie") { this.pieAsked = true; this.pieSeen = false; }
    else if (item === "lettuce") this.say("🥗 Bouclier de laitue!");
    else if (item === "sugar") this.say("🍬 Rush de sucre!");
  }

  /** Les tirs avancent à pas fixe en heure serveur (comme sur le serveur) ; mon navigateur détecte ceux qui me touchent. */
  private stepShots(now: number, driving: boolean): void {
    let present: Map<string, Seen> | null = null;
    const me = this.o.me.id, k = this.kart;
    const targetOf = (id: string) => {
      if (id === me && k) return k;
      present ??= interpolate(this.snaps, now);
      return present.get(id);
    };
    for (const [id, live] of this.shots) {
      advanceShot(live, now, this.g, targetOf, () => driving && now - live.t < HIT_FRESH_MS && this.shotOnMe(live, now));
      if (!live.sim.alive) { this.shots.delete(id); this.gone.add(id); }
    }
  }

  /** Touché : l'effet tout de suite et khit ; paré (étoile, bouclier) : le tir passe à travers mon kart. */
  private shotOnMe(live: LiveShot, now: number): boolean {
    const k = this.kart!;
    if (!shotHitsMe(live, k, this.o.me.id, this.passThrough)) return false;
    const star = now < k.starUntil;
    if (!applyHit(k, live.shot.kind, now)) {
      this.passThrough.add(live.shot.id);
      if (!star) this.say("🥗 Ta laitue a pris le coup!");
      return false;
    }
    this.o.send({ t: "khit", qid: this.o.q.id, item: live.shot.kind, shot: live.shot.id });
    this.shots.delete(live.shot.id); this.gone.add(live.shot.id);
    sfx("hit");
    return true;
  }

  /** La tourtière tombe : sur moi à l'atterrissage, l'effet et khit. On la garde un instant pour l'éclaboussure. */
  private landPies(now: number, driving: boolean): void {
    for (const p of this.pies) {
      if (p.done || now < p.land) continue;
      p.done = true;
      if (p.to === this.o.me.id && driving && applyHit(this.kart!, "pie", now)) {
        this.o.send({ t: "khit", qid: this.o.q.id, item: "pie", by: p.from });
        sfx("hit");
      }
    }
    if (this.pies.length) this.pies = this.pies.filter((p) => now < p.land + 700);
  }

  /** Bousculé par un kart au sucre (une fois par rush) : toupie et khit. */
  private sugar(now: number, k: KartPhys): void {
    const near = interpolate(this.snaps, now);
    const by = sugarBump(near.values(), k, this.o.me.id, this.sugarDone);
    if (by) {
      this.sugarDone.add(by);
      if (applyHit(k, "sugar", now)) { this.o.send({ t: "khit", qid: this.o.q.id, item: "sugar", by }); sfx("hit"); }
    }
    for (const id of this.sugarDone) if (!((near.get(id)?.fx ?? 0) & FX.SUGAR)) this.sugarDone.delete(id);
  }

  /** Les boîtes : on les fait éclater en passant ; on n'en demande une que les mains vides. */
  private boxes(now: number, k: KartPhys): void {
    this.g.boxes.forEach((b, i) => {
      if (now < this.boxHidden[i]! || Math.hypot(b.x - k.x, b.y - k.y) > BOX_REACH) return;
      this.boxHidden[i] = now + BOX_AGAIN_MS;
      this.bursts.push({ x: b.x, y: b.y, at: now });
      sfx("pop");
      if (!this.item && now >= this.useLockUntil) { this.o.send({ t: "kbox", qid: this.o.q.id, box: i }); this.boxAskAt = now; }
    });
  }

  private finished(place: number): void {
    this.finishPlace = place;
    this.finishAt = this.serverNow();
    sfx("fanfare");
  }

  /* ----- Affichage ----- */

  private mode(now: number): Hud["mode"] {
    const kp = this.s?.kart;
    if (!kp || !this.isRacer(kp)) return "watch";
    if (this.finishPlace !== null && now - this.finishAt > FINISH_SHOW_MS) return "watch";
    return this.kart ? "race" : "wait";
  }

  private say(text: string, ms = 2200): void {
    this.msg = text;
    this.msgUntil = this.serverNow() + ms;
  }

  private quip(kind: "pass" | "hit", now: number): void {
    if (kind === "pass" && now - this.lastQuip < 8000) return;
    this.lastQuip = now;
    this.bubble = PILOTS[this.pilot].quips[kind];
    this.bubbleUntil = now + 1800;
  }

  private nameOf(id: string): string {
    return this.s?.players[id]?.name ?? this.s?.kart?.entries[id]?.bot ?? "Quelqu'un";
  }

  private colorOf(id: string, pilot: PilotId): string {
    const c = this.s?.players[id]?.color;
    return c && /^#[0-9a-f]{6}$/i.test(c) ? c : PILOTS[pilot].colors.main;
  }

  /** Le kart que suit la caméra : le mien en course ; sinon le meneur encore en course. */
  private camTarget(now: number, seen: Map<string, Seen>): { id: string; x: number; y: number; a: number } | null {
    if (this.kart && this.mode(now) === "race") return { id: this.o.me.id, x: this.kart.x, y: this.kart.y, a: this.kart.a };
    const lead = leaderToWatch(seen.values());
    return lead && { id: lead.id, x: lead.x, y: lead.y, a: lead.a };
  }

  private render(now: number, dt: number): void {
    const cv = this.canvas, c = this.ctx;
    if (!cv || !c || !this.floor) return;
    const dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const seen = (this.seen = interpolate(this.snaps, now - INTERP_MS));
    const start = pointAt(this.g, this.g.len - 16);
    const tgt = this.camTarget(now, seen) ?? { id: "", ...start };
    if (this.camA === null || tgt.id !== this.camId) this.camA = tgt.a;
    else this.camA += wrap(tgt.a - this.camA) * Math.min(1, dt * CAM_TURN);
    this.camId = tgt.id;
    const boosted = !!this.kart && now < this.kart.boostUntil && tgt.id === this.o.me.id;
    this.fov += ((boosted ? 1 : 0) - this.fov) * Math.min(1, dt * 4);
    const cam = chaseCam({ x: tgt.x, y: tgt.y, a: this.camA }, w, h);
    cam.focal *= 1 - 0.08 * this.fov;                  // turbo : le champ s'élargit, ça file
    drawWorld(c, cam, this.floor, this.g, now);
    const list = nearFade(this.sprites(now, seen), cam), mine = this.mySprite(now);
    if (mine) list.push(mine);                         // mon kart, toujours à CAM_DIST devant : jamais pâli
    drawSprites(c, cam, list);
    this.drawMini(seen);
  }

  private sprites(now: number, seen: Map<string, Seen>): SpriteDraw[] {
    const list: SpriteDraw[] = [...this.decor], me = this.o.me.id, kp = this.s?.kart;
    this.g.boxes.forEach((b, i) => {
      if (now >= this.boxHidden[i]!) list.push({ x: b.x, y: b.y, size: SPRITE_M.box, draw: (c, px) => drawBox(c, px, now + i * 370) });
    });
    for (const live of this.shots.values()) {
      const kind = live.shot.kind;
      list.push({ x: live.sim.x, y: live.sim.y, size: SPRITE_M[kind], draw: (c, px) => drawShot(c, kind, px, now) });
    }
    const local = this.kart && this.mode(now) === "race";
    for (const k of seen.values()) {
      const e = kp?.entries[k.id];
      if (!e || (local && k.id === me)) continue;
      const color = this.colorOf(k.id, e.pilot), name = k.id === me ? "Toi" : e.bot ?? this.nameOf(k.id), steer = Math.max(-1, Math.min(1, k.w / 2.5));
      list.push({
        x: k.x, y: k.y, size: SPRITE_M.kart, heading: k.a,
        draw: (c, px, view) => {
          if (k.fx & FX.DONE) c.globalAlpha *= 0.55;      // arrivé : il n'est plus dans la course
          drawRacer(c, e.pilot, e.kart, color, view, px, { fx: k.fx, now, steer });
          if (px >= 40) tag(c, name, px);
        },
      });
    }
    for (const p of this.pies) {
      const pos = p.to === me && local ? this.kart! : seen.get(p.to);
      if (!pos) continue;
      const f = Math.min(1, 1 - (p.land - now) / SHOT.pieMs);
      list.push({ x: pos.x, y: pos.y, size: 0.8 + f * 2.6, draw: (c, px) => pieShadow(c, px, f) });
      if (now < p.land) list.push({ x: pos.x, y: pos.y, z: PIE_HIGH * (1 - f) ** 1.6, size: SPRITE_M.pie, draw: (c, px) => drawShot(c, "pie", px, now) });
      else list.push({ x: pos.x, y: pos.y, size: 3, draw: (c, px) => splat(c, px, (now - p.land) / 700) });
    }
    this.bursts = this.bursts.filter((b) => now - b.at < 450);
    for (const b of this.bursts) list.push({ x: b.x, y: b.y, size: 3, draw: (c, px) => burst(c, px, (now - b.at) / 450) });
    return list;
  }

  /** Mon kart (en course seulement ; sinon il est dans les instantanés comme les autres). */
  private mySprite(now: number): SpriteDraw | null {
    if (!this.kart || this.mode(now) !== "race") return null;
    const k = this.kart, fx = kartFx(k, now), hop = Math.max(0, 1 - (now - this.hopAt) / HOP_MS);
    const color = this.colorOf(this.o.me.id, this.pilot), steer = this.steer;
    return {
      x: k.x, y: k.y, z: Math.sin(hop * Math.PI) * HOP_M, size: SPRITE_M.kart, heading: k.a,
      draw: (c, px, view) => drawRacer(c, this.pilot, this.kartId, color, view, px, { fx, now, steer }),
    };
  }

  /** La mini-carte : la piste vue de dessus (dessinée une fois par taille), les karts en pastilles. */
  private drawMini(seen: Map<string, Seen>): void {
    const mc = this.mini;
    if (!mc) return;
    const dpr = devicePixelRatio || 1, size = mc.clientWidth;
    if (!size) return;
    if (!this.miniBase || this.miniBase.size !== size) this.miniBase = miniTrack(this.g, size, dpr);
    const b = this.miniBase, c = mc.getContext("2d")!;
    if (mc.width !== b.cv.width) { mc.width = b.cv.width; mc.height = b.cv.height; }
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, mc.width, mc.height);
    c.drawImage(b.cv, 0, 0);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const me = this.o.me.id, kp = this.s?.kart, dot = (x: number, y: number, r: number, fill: string, ring: string) => {
      c.beginPath(); c.arc((x - b.x0) * b.k, (y - b.y0) * b.k, r, 0, Math.PI * 2);
      c.fillStyle = fill; c.fill(); c.lineWidth = 1.5; c.strokeStyle = ring; c.stroke();
    };
    const local = this.kart && this.mode(this.now) === "race";
    for (const k of seen.values()) {
      const e = kp?.entries[k.id];
      if (!e || (local && k.id === me)) continue;
      c.globalAlpha = k.fx & FX.DONE ? 0.45 : 1;
      dot(k.x, k.y, k.id === me ? 4.5 : 3.4, this.colorOf(k.id, e.pilot), k.id === me ? "#fff" : "rgba(20,14,44,.8)");
    }
    c.globalAlpha = 1;
    if (local) dot(this.kart!.x, this.kart!.y, 5, this.colorOf(me, this.pilot), "#fff");
  }

  private publish(now: number): void {
    const kp = this.s?.kart;
    if (!this.onHud || !kp) return;
    const me = this.o.me.id, mode = this.mode(now), latest = this.snaps.at(-1)?.k ?? [];
    let watching: string | null = null, place = 0, lap = lapShown(this.lap, this.laps);
    if (mode === "watch") {
      const lead = leaderToWatch(this.seen.values());
      if (lead) { watching = lead.id === me ? "Toi" : this.nameOf(lead.id); place = lead.place; lap = Math.min(this.laps, lead.lap); }
    } else {
      place = this.finishPlace ?? latest.find((k) => k.id === me)?.place ?? kp.order.indexOf(me) + 1;
      if (place > 0 && this.lastPlace > 0 && place < this.lastPlace && mode === "race") this.quip("pass", now);
      this.lastPlace = place;
    }
    const mine = kp.finished.find((f) => f.id === me);
    const time = mine ? mine.time : Math.min(now, this.s!.deadline) - kp.go;
    const roll = this.item ? roulette(this.item, this.rollFrom, now) : null, rolling = !!roll && !roll.done;
    if (roll?.done && !this.rollSounded) { this.rollSounded = true; sfx("item"); }
    const next: Hud = {
      mode, place, total: kp.order.length || Object.keys(kp.entries).length, lap, laps: this.laps,
      item: this.item, face: roll?.emoji ?? "", n: this.itemN, rolling,
      time: chrono(time),
      lights: lights(now, kp.go),
      msg: now < this.msgUntil ? this.msg : "",
      bubble: now < this.bubbleUntil && mode === "race" ? this.bubble : "",
      mustard: now < this.mustardUntil,
      pieWarn: this.pies.some((p) => p.to === me && now < p.land) && mode === "race",
      wrongWay: mode === "race" && this.wrongSince > 0 && now - this.wrongSince > 1000,
      finish: this.finishPlace, finishBig: this.finishPlace !== null && now - this.finishAt < FINISH_SHOW_MS,
      endIn: mode === "race" && this.finishPlace === null && !this.done ? endCountdown(kp.endAt, now) : null,
      watching,
      over: this.done && this.finishPlace === null,
    };
    const h = this.hud;
    if (h && (Object.keys(next) as (keyof Hud)[]).every((key) => h[key] === next[key])) return;
    this.hud = next;
    this.onHud(next);
  }
}

/* ---------- Petits dessins de la course ---------- */

/** Le nom au-dessus d'un kart. */
function tag(c: CanvasRenderingContext2D, name: string, px: number): void {
  const fs = Math.max(10, Math.min(15, px * 0.11));
  c.font = `700 ${fs}px "Instrument Sans", system-ui, sans-serif`;
  c.textAlign = "center"; c.textBaseline = "bottom";
  c.lineWidth = 3; c.strokeStyle = "rgba(20,14,44,.85)"; c.lineJoin = "round";
  c.strokeText(name, 0, -px * 0.9);
  c.fillStyle = "#fff"; c.fillText(name, 0, -px * 0.9);
}

/** L'ombre de la tourtière qui grossit et fonce à mesure qu'elle tombe (f de 0 à 1). */
function pieShadow(c: CanvasRenderingContext2D, px: number, f: number): void {
  c.fillStyle = `rgba(20,14,44,${(0.15 + f * 0.4).toFixed(3)})`;
  c.beginPath(); c.ellipse(0, -px * 0.08, px / 2, px * 0.13, 0, 0, Math.PI * 2); c.fill();
}

/** L'éclaboussure de la tourtière qui s'écrase (t de 0 à 1). */
function splat(c: CanvasRenderingContext2D, px: number, t: number): void {
  c.globalAlpha *= 1 - t;
  c.fillStyle = "#e8b36a";
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2, r = px * (0.12 + t * 0.4);
    c.beginPath(); c.arc(Math.cos(a) * r, -px * 0.15 + Math.sin(a) * r * 0.35 - t * px * 0.3, px * 0.06 * (1 - t * 0.5), 0, Math.PI * 2); c.fill();
  }
}

/** Une boîte qui éclate : des étoiles qui s'envolent (t de 0 à 1). */
function burst(c: CanvasRenderingContext2D, px: number, t: number): void {
  c.globalAlpha *= 1 - t;
  const cols = ["#ff4f8b", "#ffd23f", "#ffffff", "#7fd3f7"];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + i, r = px * (0.1 + t * 0.45);
    c.fillStyle = cols[i % 4]!;
    c.fillRect(Math.cos(a) * r - px * 0.025, -px * 0.35 + Math.sin(a) * r * 0.6 - px * 0.025, px * 0.05, px * 0.05);
  }
}

/** La piste de la mini-carte, dessinée une fois pour une taille : route large, bordure, ligne de départ. */
function miniTrack(g: TrackGeom, size: number, dpr: number) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < g.n; i++) { minX = Math.min(minX, g.x[i]!); maxX = Math.max(maxX, g.x[i]!); minY = Math.min(minY, g.y[i]!); maxY = Math.max(maxY, g.y[i]!); }
  const pad = 8, k = (size - 2 * pad) / Math.max(maxX - minX, maxY - minY);
  const x0 = (minX + maxX) / 2 - size / 2 / k, y0 = (minY + maxY) / 2 - size / 2 / k;
  const cv = document.createElement("canvas");
  cv.width = Math.round(size * dpr); cv.height = Math.round(size * dpr);
  const c = cv.getContext("2d")!;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.beginPath();
  for (let i = 0; i <= g.n; i++) { const j = i % g.n, x = (g.x[j]! - x0) * k, y = (g.y[j]! - y0) * k; if (i) c.lineTo(x, y); else c.moveTo(x, y); }
  c.closePath();
  c.lineJoin = "round";
  c.lineWidth = Math.max(5, g.def.width * k) + 4; c.strokeStyle = "rgba(20,14,44,.55)"; c.stroke();
  c.lineWidth = Math.max(5, g.def.width * k); c.strokeStyle = "rgba(255,255,255,.92)"; c.stroke();
  const s0 = pointAt(g, 0), half = g.def.width / 2;
  c.lineWidth = 3; c.strokeStyle = "#1d1530";
  c.beginPath();
  c.moveTo((s0.x + Math.sin(s0.a) * half - x0) * k, (s0.y - Math.cos(s0.a) * half - y0) * k);
  c.lineTo((s0.x - Math.sin(s0.a) * half - x0) * k, (s0.y + Math.cos(s0.a) * half - y0) * k);
  c.stroke();
  return { cv, size, k, x0, y0 };
}

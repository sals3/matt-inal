// La course côté serveur : garage, grille, feu vert, positions des pilotes, tours et arrivée.
// Aucune dépendance au jeu ni à la base : tout passe par les rappels de `KartRaceOpts`
// (testable avec une horloge simulée et `autoTick: false`).
import type { ItemKind, KartEntry, KartId, KartPublic, KartSnap, PilotId, Player, Question, ServerMsg, TrackId } from "../shared";
import { FX, KARTS, VMAX_ABS } from "./physics";
import {
  advanceLap, COUNTDOWN_MS, FINISH_GRACE_MS, GARAGE_MS, GRID, GRID_MAX, isFinished, kartLaps, progress, raceFraction, rankIds, startLap,
  type KartRun, type LapState,
} from "./rules";
import { gridSlot, project, trackGeom, TRACKS, type TrackGeom } from "./track";

export interface KartRaceOpts {
  q: Question; startedAt: number; racers: Player[];             // présents au début de la question
  now: () => number; rand: () => number;
  publish: (m: ServerMsg) => void; publishTo: (id: string, m: ServerMsg) => void;
  onFinish: (id: string, run: KartRun, at: number) => void;      // at : ms depuis startedAt (pour saveAnswers)
  onEnd: () => void;                                             // course finie (tous arrivés ou fin forcée) → Game.doReveal()
  onChange: () => void;                                          // l'état public a changé → Game.broadcastSoon()
  autoTick?: boolean;                                            // false dans les tests : on appelle tick() à la main
}

const PILOTS: PilotId[] = ["poutine", "hotdog", "pizza", "taco", "sushi", "croissant", "beigne", "brocoli"];
const KART_IDS = Object.keys(KARTS) as KartId[];
const TICK_MS = 1000 / 30;     // 30 tics par seconde, un instantané sur deux (15/s)
const POS_MIN_MS = 40;         // au plus une position par 40 ms
const POS_SLACK = 3;           // m tolérés en plus de VMAX_ABS × dt
const READY_MIN_MS = 3000;     // tout le monde prêt : jamais de feu vert avant startedAt + 3 s
const LAP_STEP = 20;           // m : un long déplacement accepté est compté par pas d'au plus 20 m (points de passage)

type PosMsg = { x: number; y: number; a: number; v: number; fx: number };

/** Un kart sur la grille : dernière position acceptée et tours comptés par le serveur. */
interface Racer {
  id: string; bot: boolean;
  x: number; y: number; a: number; v: number; fx: number;
  at: number;            // heure serveur de la dernière position acceptée (le feu vert pour la case de départ)
  hint: number;          // échantillon de la dernière projection (accélère project)
  lap: LapState;
  finishedAt?: number;   // heure serveur de l'arrivée
  pending?: PosMsg;      // position la plus récente reçue, appliquée au prochain tic
}

const round = (n: number, k: number) => Math.round(n * k) / k;

function shuffle<T>(a: T[], rand: () => number): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
const pickOne = <T>(a: readonly T[], rand: () => number): T => a[Math.floor(rand() * a.length)]!;

export class KartRace {
  private g: TrackGeom;
  private laps: number;
  private go: number;
  /** Ordre d'arrivée au garage (les premiers ont leur place si on dépasse GRID_MAX). */
  private entries = new Map<string, KartEntry>();
  /** Noms des humains (pour le fil) ; les bots ont le leur dans `entries`. */
  private names = new Map<string, string>();
  /** Humains dont le dernier onglet s'est fermé : ils ne bloquent ni le départ avancé ni la fin de course. */
  private gone = new Set<string>();
  private order: string[] = [];
  private gridFixed = false;
  private racers = new Map<string, Racer>();
  private finished: KartPublic["finished"] = [];
  private endAt: number | null = null;
  private final: KartPublic["final"] = null;
  private ticks = 0;
  private ended = false;
  private stopped = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private o: KartRaceOpts) {
    const track: TrackId = o.q.data.track && Object.hasOwn(TRACKS, o.q.data.track) ? o.q.data.track : "cafeteria";
    this.g = trackGeom(track);
    this.laps = kartLaps(o.q);
    this.go = o.startedAt + GARAGE_MS + COUNTDOWN_MS;
    for (const p of o.racers) this.add(p);
    if (o.autoTick !== false) this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  /* ----- Garage ----- */

  /** Pendant le garage seulement ; après : spectateur. */
  join(p: Player): void {
    if (this.stopped) return;
    this.sync(this.o.now());
    this.gone.delete(p.id);   // revenu : on l'attend de nouveau (au garage comme en course)
    if (this.gridFixed || this.entries.has(p.id)) return;
    if (this.add(p)) this.o.onChange();
  }

  /** Dernier onglet fermé : il garde sa place et son kart, mais on ne l'attend plus. */
  leave(id: string): void {
    if (this.stopped || !this.entries.has(id) || this.entries.get(id)!.bot) return;
    const now = this.o.now();
    this.sync(now);
    this.gone.add(id);
    if (!this.gridFixed) {
      const go = this.go;
      this.checkReady(now);
      if (this.go !== go) this.o.onChange();
    } else {
      this.checkAllFinished();
    }
  }

  pick(id: string, pilot: PilotId, kart: KartId, ready?: boolean): string | null {
    if (this.stopped) return "La course est terminée.";
    const now = this.o.now();
    this.sync(now);
    if (this.gridFixed) return "Trop tard : la grille est déjà formée!";
    const e = this.entries.get(id);
    if (!e) return "Tu regardes cette course-là.";
    if (!PILOTS.includes(pilot) || !Object.hasOwn(KARTS, kart)) return "Choix de pilote ou de kart invalide.";
    e.pilot = pilot;
    e.kart = kart;
    if (ready !== undefined) e.ready = !!ready;
    this.checkReady(now);
    this.o.onChange();
    return null;
  }

  /* ----- Course ----- */

  /**
   * Position envoyée par le navigateur d'un pilote. Gardée en attente et appliquée au prochain tic :
   * la plus récente l'emporte, si bien qu'une rafale après un gel réseau se résume à sa dernière position.
   */
  pos(id: string, m: PosMsg): void {
    if (this.stopped) return;
    const now = this.o.now();
    this.sync(now);
    const r = this.racers.get(id);
    if (!r || r.bot || r.finishedAt !== undefined || now < this.go) return;
    if (![m.x, m.y, m.a, m.v, m.fx].every(Number.isFinite)) return;
    r.pending = { x: m.x, y: m.y, a: m.a, v: m.v, fx: m.fx };
  }

  box(_id: string, _box: number): string | null { return null; }                       // tâche 8
  use(_id: string, _back: boolean): string | null { return null; }                     // tâche 8
  hit(_id: string, _m: { item: ItemKind; shot?: string; by?: string }): void {}        // tâche 8

  /** Grille au décompte, instantané un tic sur deux, fin forcée 30 s après le premier humain. */
  tick(): void {
    if (this.stopped) return;
    const now = this.o.now();
    this.sync(now);
    for (const r of this.racers.values()) if (r.pending && now - r.at >= POS_MIN_MS) this.apply(r, now);   // au plus une position par 40 ms
    if (this.gridFixed && ++this.ticks % 2 === 0) this.o.publish({ t: "karts", at: now, k: this.snaps() });
    if (this.endAt !== null && now >= this.endAt) this.end();
  }

  publicState(): KartPublic {
    return {
      track: this.g.def.id, laps: this.laps, go: this.go,
      entries: Object.fromEntries([...this.entries].map(([id, e]) => [id, { ...e }])),
      order: [...this.order],
      finished: this.finished.map((f) => ({ ...f })),
      endAt: this.endAt,
      final: this.final && this.final.map((f) => ({ ...f })),
    };
  }

  /** Dernière position acceptée (reconnexion : on repart d'où le serveur nous a vus, pas de la grille). */
  selfState(id: string): KartSnap | null {
    const r = this.racers.get(id);
    return r ? this.snap(r, this.places().get(id)!) : null;
  }

  /** À l'ouverture d'un socket pendant la course : l'objet en main et l'instantané courant. */
  welcome(_id: string): ServerMsg[] {
    if (this.stopped) return [];
    const out: ServerMsg[] = [{ t: "kitem", item: null }];   // tâche 8 : l'objet porté
    if (this.gridFixed) out.push({ t: "karts", at: this.o.now(), k: this.snaps() });
    return out;
  }

  /** Humains pas encore arrivés qui ont quitté la grille, notés selon leur progression à la révélation. */
  results(): { id: string; run: KartRun; at: number }[] {
    return this.order.flatMap((id) => {
      const r = this.racers.get(id)!;
      if (r.bot || r.finishedAt !== undefined) return [];
      const prog = raceFraction(r.lap, this.g, this.laps);
      return prog > 0 ? [{ id, run: { finish: false, prog }, at: r.at - this.o.startedAt }] : [];
    });
  }

  /** Arrête tous les timers et fige le classement final (bots compris). */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.stopped) return;
    this.stopped = true;
    this.final = this.ranking().map((id, k) => {
      const r = this.racers.get(id)!;
      return { id, place: k + 1, time: r.finishedAt === undefined ? undefined : r.finishedAt - this.go, prog: raceFraction(r.lap, this.g, this.laps) };
    });
  }

  /* ----- Interne ----- */

  /** Inscrit un humain au garage : pilote tiré parmi ceux pas encore pris, kart équilibré. L'auteur de la question regarde. */
  private add(p: Player): boolean {
    if (p.id === this.o.q.authorId || this.entries.has(p.id)) return false;
    const taken = new Set([...this.entries.values()].map((e) => e.pilot));
    const free = PILOTS.filter((x) => !taken.has(x));
    this.entries.set(p.id, { pilot: pickOne(free.length ? free : PILOTS, this.o.rand), kart: "lunch", ready: false });
    this.names.set(p.id, p.name);
    return true;
  }

  /** Tous les humains présents sont prêts : on passe au décompte sans attendre la fin du garage. */
  private checkReady(now: number): void {
    const present = [...this.entries].filter(([id]) => !this.gone.has(id));
    if (!present.length || !present.every(([, e]) => e.ready)) return;
    this.go = Math.min(this.go, Math.max(now + COUNTDOWN_MS, this.o.startedAt + READY_MIN_MS));
    this.sync(now);
  }

  /** La grille se fixe au début du décompte (go − COUNTDOWN_MS). */
  private sync(now: number): void {
    if (!this.gridFixed && now >= this.go - COUNTDOWN_MS) this.fixGrid();
  }

  /** Humains mélangés derrière, bots devant (pilotes restants), au plus GRID_MAX karts. */
  private fixGrid(): void {
    const { rand, q } = this.o;
    this.gridFixed = true;
    const humans = shuffle([...this.entries.keys()].slice(0, GRID_MAX), rand);
    for (const id of [...this.entries.keys()]) if (!humans.includes(id)) this.entries.delete(id);   // de trop : spectateur
    const taken = new Set(humans.map((id) => this.entries.get(id)!.pilot));
    const free = shuffle(PILOTS.filter((x) => !taken.has(x)), rand);
    const bots = Array.from({ length: q.data.bots === false ? 0 : Math.max(0, GRID - humans.length) }, (_, k) => {
      const id = `bot:${k + 1}`, pilot = free[k] ?? pickOne(PILOTS, rand);
      this.entries.set(id, { pilot, kart: pickOne(KART_IDS, rand), ready: true, bot: pilot });   // tâche 9 : vrais noms
      return id;
    });
    this.order = [...bots, ...humans];
    this.order.forEach((id, slot) => {
      const c = gridSlot(this.g, slot), p = project(this.g, c.x, c.y);
      this.racers.set(id, {
        id, bot: slot < bots.length, x: c.x, y: c.y, a: c.a, v: 0, fx: 0,
        at: this.go, hint: p.i, lap: advanceLap(startLap(), p.s, this.g, this.laps),
      });
    });
    this.o.onChange();
  }

  /** Applique la position en attente : plafonnée en vitesse, tours comptés par le serveur. */
  private apply(r: Racer, now: number): void {
    const m = r.pending!;
    r.pending = undefined;
    const cap = (VMAX_ABS * (now - r.at)) / 1000 + POS_SLACK;
    if (Math.hypot(m.x - r.x, m.y - r.y) > cap) return;   // pas de téléportation : on garde l'ancienne
    const p = project(this.g, m.x, m.y, r.hint);
    Object.assign(r, {
      x: m.x, y: m.y, a: m.a, v: Math.max(-VMAX_ABS, Math.min(VMAX_ABS, m.v)), fx: m.fx & (FX.DONE - 1),
      at: now, hint: p.i, lap: this.advance(r.lap, p.s, cap),
    });
    if (isFinished(r.lap, this.laps)) this.finish(r, now);
  }

  /**
   * Avance les tours vers l'avant par pas d'au plus LAP_STEP : un long déplacement accepté ne saute pas de point
   * de passage. Seulement si la distance LE LONG DE LA PISTE tient elle aussi sous le plafond `cap` : un saut
   * par-dessus le mur (court à vol d'oiseau, long sur la piste) ne compte pas les points de passage sautés.
   */
  private advance(st: LapState, s: number, cap: number): LapState {
    const { len } = this.g, from = st.s;
    const ds = (((s - from) % len) + len) % len;   // distance vers l'avant
    if (ds > LAP_STEP && ds <= Math.min(cap, len / 2)) {
      const n = Math.ceil(ds / LAP_STEP);
      for (let k = 1; k < n; k++) st = advanceLap(st, (from + (ds * k) / n) % len, this.g, this.laps);
    }
    return advanceLap(st, s, this.g, this.laps);
  }

  private finish(r: Racer, now: number): void {
    r.finishedAt = now;
    const place = this.finished.length + 1, time = now - this.go, name = this.entries.get(r.id)?.bot ?? this.names.get(r.id) ?? "Quelqu'un";
    this.finished.push({ id: r.id, place, time });
    if (!r.bot) this.o.onFinish(r.id, { finish: true, time, prog: 1 }, now - this.o.startedAt);
    this.o.publish({ t: "kev", ev: { k: "finish", id: r.id, place } });
    this.o.publish({ t: "toast", msg: place === 1 ? `🏁 ${name} gagne le Grand Prix!` : `🏁 ${name} arrive ${place}e.` });
    if (!r.bot && this.endAt === null) this.endAt = now + FINISH_GRACE_MS;
    this.o.onChange();
    this.checkAllFinished();
  }

  /** Tous les humains encore là sont arrivés : la course est finie. */
  private checkAllFinished(): void {
    const present = [...this.racers.values()].filter((x) => !x.bot && !this.gone.has(x.id));
    if (present.length && present.every((x) => x.finishedAt !== undefined)) this.end();
  }

  private end(): void {
    if (this.ended) return;
    this.ended = true;
    this.o.onEnd();
  }

  /** Les arrivés d'abord (par heure d'arrivée), puis les autres par progression. */
  private ranking(): string[] {
    return rankIds(this.order.map((id) => {
      const r = this.racers.get(id)!;
      return { id, prog: progress(r.lap, this.g), finishedAt: r.finishedAt };
    }));
  }

  private places(): Map<string, number> {
    return new Map(this.ranking().map((id, k) => [id, k + 1]));
  }

  private snap(r: Racer, place: number): KartSnap {
    return {
      id: r.id, x: round(r.x, 100), y: round(r.y, 100), a: round(r.a, 1000), v: round(r.v, 10),
      lap: Math.min(r.lap.lap, this.laps), place, fx: r.fx | (r.finishedAt === undefined ? 0 : FX.DONE),
    };
  }

  private snaps(): KartSnap[] {
    const places = this.places();
    return this.order.map((id) => this.snap(this.racers.get(id)!, places.get(id)!));
  }
}

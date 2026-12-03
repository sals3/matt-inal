// La course côté serveur : garage, grille, feu vert, positions des pilotes, tours, objets et arrivée.
// Aucune dépendance au jeu ni à la base : tout passe par les rappels de `KartRaceOpts`
// (testable avec une horloge simulée et `autoTick: false`).
import type { ItemKind, KartEntry, KartId, KartPublic, KartSnap, PilotId, Player, Question, ServerMsg, Shot, TrackId } from "../shared";
import { BOT_NAMES, BOT_STEP_MS, botWantsToUse, newBot, scheduleUse, stepBot, type Bot } from "./bots";
import { advanceShot, applyHit, applyOwnItem, ITEMS, liveShot, rollItem, SHOT, sparesOwner, type LiveShot } from "./items";
import { bump, FX, KARTS, kartFx, VMAX_ABS } from "./physics";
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
  onEnd: (why: KartEnd) => void;                                 // course finie → Game.doReveal() (après 4 s si tous arrivés)
  onChange: () => void;                                          // l'état public a changé → Game.broadcastSoon()
  autoTick?: boolean;                                            // false dans les tests : on appelle tick() à la main
}

/** Pourquoi la course finit : tous les humains présents sont arrivés, ou 30 s se sont écoulées depuis le premier (fin forcée). */
export type KartEnd = "finished" | "grace";

const PILOTS: PilotId[] = ["poutine", "hotdog", "pizza", "taco", "sushi", "croissant", "beigne", "brocoli"];
const KART_IDS = Object.keys(KARTS) as KartId[];
const TICK_MS = 1000 / 30;     // 30 tics par seconde, un instantané sur deux (15/s)
const POS_MIN_MS = 40;         // au plus une position par 40 ms
const POS_SLACK = 3;           // m tolérés en plus de VMAX_ABS × dt
const READY_MIN_MS = 3000;     // tout le monde prêt : jamais de feu vert avant startedAt + 3 s
const LAP_STEP = 20;           // m : un long déplacement accepté est compté par pas d'au plus 20 m (points de passage)
const BOX_REACH = 8;           // m : une boîte se ramasse à au plus 8 m de la dernière position acceptée
const BOX_AGAIN_MS = 3000;     // la même boîte, pour le même pilote : pas avant 3 s
const SYRUP_BACK = 3;          // m : le sirop est déposé derrière le kart
const HIT_SLACK_MS = 2000;     // marge réseau pour se dire touché par une moutarde, une tourtière ou un sucre
const BUMP_FRESH_MS = 300;     // la dernière position d'un humain pousse les bots tant qu'elle a moins de 300 ms (pas de mur invisible)
const SUGAR_BOT_REACH = 2.8;   // m : un kart au sucre bouscule un bot (2 m dans les navigateurs ; ici plus : la position des humains a du retard)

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
  item: ItemKind | null; // objet en main : le serveur fait foi
  n: number;             // utilisations qui restent (3 pour le trio de piments)
  boxAt: Map<number, number>;   // boîte → heure où ce pilote l'a prise
}

/**
 * Un coup sans projectile (moutarde, tourtière, sucre) : les karts visés (`null` : n'importe qui d'autre, pour le sucre)
 * peuvent s'en dire touchés jusqu'à `until`, chacun une seule fois.
 */
interface Attack { by: string; item: ItemKind; to: string[] | null; until: number; hit: Set<string>; land?: number /* tourtière : heure d'atterrissage */ }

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
  private shots = new Map<string, LiveShot>();
  private shotSeq = 0;
  private attacks: Attack[] = [];
  /** Les pilotes de l'ordinateur (leur Racer fait foi pour la position et la main) et l'heure simulée jusqu'où ils ont roulé. */
  private bots = new Map<string, Bot>();
  private botAt = 0;
  /** Atterrissage de la dernière tourtière lancée : une seule dans les airs à la fois. */
  private pieLand = 0;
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
    if (this.ended) return;   // course finie : plus de tours ni d'arrivées, même dans l'attente de la révélation
    const r = this.racers.get(id);
    if (!r || r.bot || r.finishedAt !== undefined || now < this.go) return;
    if (![m.x, m.y, m.a, m.v, m.fx].every(Number.isFinite)) return;
    r.pending = { x: m.x, y: m.y, a: m.a, v: m.v, fx: m.fx };
  }

  /**
   * Boîte à surprises : à portée, mains vides, pas la même deux fois en 3 s ; l'objet est tiré selon le rang courant.
   * La raison d'un refus sert aux tests : server.ts ne la renvoie pas (traverser une rangée en portant un objet, c'est normal).
   */
  box(id: string, i: number): string | null {
    if (this.stopped) return "La course est terminée.";
    const now = this.o.now();
    this.sync(now);
    const r = this.racers.get(id);
    if (!r) return "Tu regardes cette course-là.";
    if (now < this.go) return "Attends le feu vert!";
    this.fresh(r, now);
    return this.take(r, i, now);
  }

  /** Les règles d'une boîte, pour un humain comme pour un bot : le tirage dépend du rang courant. */
  private take(r: Racer, i: number, now: number): string | null {
    if (r.finishedAt !== undefined) return "Ta course est finie!";
    const b: TrackGeom["boxes"][number] | undefined = Number.isInteger(i) ? this.g.boxes[i] : undefined;
    if (!b) return "Cette boîte-là n'existe pas.";
    if (Math.hypot(b.x - r.x, b.y - r.y) > BOX_REACH) return "Trop loin de la boîte!";
    if (r.item) return "T'as déjà un objet!";
    if (now - (r.boxAt.get(i) ?? -Infinity) < BOX_AGAIN_MS) return "Cette boîte-là est vide pour l'instant.";
    r.boxAt.set(i, now);
    r.item = rollItem(this.places().get(r.id)!, this.order.length, this.o.rand, now < this.pieLand);
    r.n = r.item === "chili3" ? 3 : 1;
    this.hand(r, now);
    if (!r.bot) this.o.publishTo(r.id, this.itemMsg(r));
    return null;
  }

  /** Utilise l'objet en main : un tir ou une attaque annoncés à tous, ou un effet local ; la main est renvoyée en privé. */
  use(id: string, back: boolean): string | null {
    if (this.stopped) return "La course est terminée.";
    const now = this.o.now();
    this.sync(now);
    const r = this.racers.get(id);
    if (!r) return "Tu regardes cette course-là.";
    this.fresh(r, now);
    if (r.finishedAt !== undefined) return "Ta course est finie!";
    if (!r.item) return "T'as rien dans les mains!";
    this.spend(r, back, now);
    return null;
  }

  /** Une utilisation de l'objet en main (humain ou bot) : l'effet, puis la main renvoyée en privé à l'humain. */
  private spend(r: Racer, back: boolean, now: number): void {
    const item = r.item!;
    if (--r.n <= 0) r.item = null;
    this.launch(r, item, back, now);
    const bot = this.bots.get(r.id);
    if (bot) applyOwnItem(bot.k, item, now); else this.o.publishTo(r.id, this.itemMsg(r));
    this.hand(r, now);
  }

  /** Le miroir de la main d'un bot suit toujours celle du Racer ; chaque nouvelle main (ou le piment suivant d'un trio) a son heure d'emploi. */
  private hand(r: Racer, now: number): void {
    const bot = this.bots.get(r.id);
    if (!bot) return;
    bot.item = r.item;
    if (r.item) scheduleUse(bot, now, this.o.rand);
  }

  /**
   * Le navigateur du kart touché le dit. On ne remet pas en doute qui est touché : on vérifie seulement que le tir
   * (ou l'attaque de l'auteur) existe encore et que l'objet correspond. Un même tir ne compte qu'une fois.
   */
  hit(id: string, m: { item: ItemKind; shot?: string; by?: string }): void {
    if (this.stopped) return;
    const now = this.o.now();
    this.sync(now);
    const r = this.racers.get(id);
    if (!r || r.bot || !Object.hasOwn(ITEMS, m.item)) return;
    if (m.shot !== undefined) {
      const s = this.shots.get(m.shot);
      if (!s || s.shot.kind !== m.item) return;
      this.removeShot(s.shot.id, id);
      this.strike(s.shot.owner, id, s.shot.kind);
      return;
    }
    const a = this.attacks.find((x) =>
      x.by === m.by && x.item === m.item && now <= x.until && !x.hit.has(id) && (x.to ? x.to.includes(id) : x.by !== id));
    if (!a) return;
    a.hit.add(id);
    this.strike(a.by, id, a.item);
  }

  /** Fin forcée et grille au décompte (sync), positions en attente, bots, tirs, instantané un tic sur deux. */
  tick(): void {
    if (this.stopped) return;
    const now = this.o.now();
    this.sync(now);
    for (const r of this.racers.values()) this.fresh(r, now);
    this.stepBots(now);
    this.botItems(now);
    this.stepShots(now);
    this.landPies(now);
    this.sugarOnBots(now);
    if (this.attacks.length) this.attacks = this.attacks.filter((a) => now <= a.until);
    if (this.gridFixed && ++this.ticks % 2 === 0) this.o.publish({ t: "karts", at: now, k: this.snaps() });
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

  /** À l'ouverture d'un socket pendant la course : l'objet en main, l'instantané courant et les tirs encore en jeu. */
  welcome(id: string): ServerMsg[] {
    if (this.stopped) return [];
    const r = this.racers.get(id);
    const out: ServerMsg[] = [r ? this.itemMsg(r) : { t: "kitem", item: null }];
    if (this.gridFixed) out.push({ t: "karts", at: this.o.now(), k: this.snaps() });
    for (const { shot } of this.shots.values()) out.push({ t: "kev", ev: { k: "shot", shot } });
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

  /**
   * Met la course à l'heure, à chaque message comme à chaque tic : la grille se fixe au début du décompte
   * (go − COUNTDOWN_MS) ; la fin forcée tombe dès endAt, AVANT d'appliquer quoi que ce soit (une position en attente
   * qui franchirait la ligne après la fin ne compte pas).
   */
  private sync(now: number): void {
    if (!this.gridFixed && now >= this.go - COUNTDOWN_MS) this.fixGrid();
    if (this.endAt !== null && now >= this.endAt) this.end("grace");
  }

  /** Humains mélangés derrière, bots devant (pilotes restants), au plus GRID_MAX karts. */
  private fixGrid(): void {
    const { rand, q } = this.o;
    this.gridFixed = true;
    const humans = shuffle([...this.entries.keys()].slice(0, GRID_MAX), rand);
    for (const id of [...this.entries.keys()]) if (!humans.includes(id)) this.entries.delete(id);   // de trop : spectateur
    const taken = new Set(humans.map((id) => this.entries.get(id)!.pilot));
    const free = shuffle(PILOTS.filter((x) => !taken.has(x)), rand);
    const botIds = Array.from({ length: q.data.bots === false ? 0 : Math.max(0, GRID - humans.length) }, (_, k) => {
      const id = `bot:${k + 1}`, pilot = free[k] ?? pickOne(PILOTS, rand);
      this.entries.set(id, { pilot, kart: pickOne(KART_IDS, rand), ready: true, bot: BOT_NAMES[pilot] });
      return id;
    });
    this.order = [...botIds, ...humans];
    this.order.forEach((id, slot) => {
      const c = gridSlot(this.g, slot), p = project(this.g, c.x, c.y);
      this.racers.set(id, {
        id, bot: slot < botIds.length, x: c.x, y: c.y, a: c.a, v: 0, fx: 0,
        at: this.go, hint: p.i, lap: advanceLap(startLap(), p.s, this.g, this.laps),
        item: null, n: 0, boxAt: new Map(),
      });
    });
    for (const id of botIds) {
      const r = this.racers.get(id)!, e = this.entries.get(id)!;
      this.bots.set(id, newBot(id, e.pilot, e.kart, r, 0.9 + rand() * 0.08, (rand() - 0.5) * 5));
    }
    this.botAt = this.go;
    this.o.onChange();
  }

  /** Applique la position en attente si la cadence le permet (au plus une par 40 ms). */
  private fresh(r: Racer, now: number): void {
    if (r.pending && now - r.at >= POS_MIN_MS) this.apply(r, now);
  }

  /** Applique la position en attente : plafonnée en vitesse, tours comptés par le serveur. */
  private apply(r: Racer, now: number): void {
    const m = r.pending!;
    r.pending = undefined;
    if (this.ended) return;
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
    const place = this.finished.length + 1, time = now - this.go, name = this.nameOf(r.id);
    this.finished.push({ id: r.id, place, time });
    if (!r.bot) this.o.onFinish(r.id, { finish: true, time, prog: 1 }, now - this.o.startedAt);
    this.o.publish({ t: "kev", ev: { k: "finish", id: r.id, place } });
    this.o.publish({ t: "toast", msg: place === 1 ? `🏁 ${name} gagne le Grand Prix!` : `🏁 ${name} arrive ${place}e.` });
    if (!r.bot && this.endAt === null) this.endAt = now + FINISH_GRACE_MS;
    this.o.onChange();
    this.checkAllFinished();
  }

  /** L'effet d'un objet utilisé ; chili, chili3 et lettuce n'ont qu'un effet local (rien à annoncer). */
  private launch(r: Racer, item: ItemKind, back: boolean, now: number): void {
    const from = { owner: r.id, x: r.x, y: r.y, a: r.a, at: now };
    if (item === "meatball") this.addShot({ ...from, kind: "meatball", a: back ? r.a + Math.PI : r.a });
    else if (item === "sprout") {
      const target = this.ahead(r.id).at(-1);   // le kart juste devant ; personne devant : il part tout droit
      this.addShot({ ...from, kind: "sprout", ...(target === undefined ? {} : { target }) });
    } else if (item === "syrup") {
      this.addShot({ ...from, kind: "syrup", x: r.x - Math.cos(r.a) * SYRUP_BACK, y: r.y - Math.sin(r.a) * SYRUP_BACK });
    } else if (item === "mustard") {
      const to = this.ahead(r.id);
      this.attacks.push({ by: r.id, item, to, until: now + SHOT.mustardMs + HIT_SLACK_MS, hit: new Set() });
      this.o.publish({ t: "kev", ev: { k: "mustard", from: r.id, to: [...to] } });
    } else if (item === "pie") {
      const to = this.ahead(r.id)[0];           // le meneur ; personne devant : elle tombe dans le vide
      if (to === undefined) return;
      const land = now + SHOT.pieMs;
      this.pieLand = Math.max(this.pieLand, land);
      this.attacks.push({ by: r.id, item, to: [to], until: land + HIT_SLACK_MS, hit: new Set(), land });
      this.o.publish({ t: "kev", ev: { k: "pie", from: r.id, to, land } });
    } else if (item === "sugar") {              // effet local, mais ceux qu'il bouscule s'en disent touchés
      this.attacks.push({ by: r.id, item, to: null, until: now + SHOT.sugarMs + HIT_SLACK_MS, hit: new Set() });
    }
  }

  /**
   * Karts encore en course devant `id` dans le classement courant, du meneur au plus proche. Les arrivés comptent
   * dans le classement mais ne sont plus visés ; comme ils sont classés en tête, le plus proche devant est toujours
   * soit le kart juste devant, soit personne.
   */
  private ahead(id: string): string[] {
    const rank = this.ranking();
    return rank.slice(0, rank.indexOf(id)).filter((x) => this.racers.get(x)!.finishedAt === undefined);
  }

  private addShot(s: Omit<Shot, "id">): void {
    const shot: Shot = { id: `s${++this.shotSeq}`, ...s };
    this.shots.set(shot.id, liveShot(shot, this.g));
    this.o.publish({ t: "kev", ev: { k: "shot", shot } });
  }

  /**
   * Fait avancer les tirs à pas fixe jusqu'à `now` (advanceShot, comme dans les navigateurs) : l'état ne dépend pas
   * du rythme des tics. Fin de vie → gone.
   */
  private stepShots(now: number): void {
    for (const [id, s] of this.shots) {
      // Retiré s'il touche un bot : on s'arrête là, pas de deuxième gone.
      advanceShot(s, now, this.g, (t) => this.racers.get(t), () => { this.shotOnBots(s, now); return !this.shots.has(id); });
      if (!s.sim.alive && this.shots.has(id)) this.removeShot(id);
    }
  }

  /**
   * Un tir qui touche un bot (même rayon et même règle du lanceur que dans les navigateurs : sparesOwner, appelé à
   * chaque pas, arme le tir de son bot) est toujours consommé ; il ne compte que si le coup porte (ni étoile ni bouclier).
   */
  private shotOnBots(s: LiveShot, now: number): void {
    for (const r of this.racers.values()) {
      if (!r.bot || r.finishedAt !== undefined) continue;
      if (sparesOwner(s, r.id, r)) continue;
      if (Math.hypot(s.sim.x - r.x, s.sim.y - r.y) > SHOT.hitRadius) continue;
      if (this.hitBot(r, s.shot.kind, now)) { this.removeShot(s.shot.id, r.id); this.strike(s.shot.owner, r.id, s.shot.kind); }
      else this.removeShot(s.shot.id);
      return;
    }
  }

  private hitBot(r: Racer, kind: ItemKind, now: number): boolean {
    const bot = this.bots.get(r.id)!, landed = applyHit(bot.k, kind, now);
    r.fx = kartFx(bot.k, now);
    return landed;
  }

  /** Les tourtières qui tombent sur un bot : l'effet et le coup se règlent ici, au moment de l'atterrissage. */
  private landPies(now: number): void {
    for (const a of this.attacks) {
      const to = a.land !== undefined && now >= a.land ? a.to?.[0] : undefined;
      if (to === undefined || a.hit.has(to)) continue;
      const r = this.racers.get(to);
      if (!r?.bot || r.finishedAt !== undefined) continue;
      a.hit.add(to);
      if (this.hitBot(r, "pie", now)) this.strike(a.by, to, "pie");
    }
  }

  /**
   * Les karts au sucre (humains ou bots) qui frôlent un bot le font tourner, côté serveur : une fois par bot et par rush
   * (le `hit` de l'attaque du sucre), jamais le kart au sucre lui-même, et seulement pour un rush annoncé (un fx SUGAR
   * sans sucre utilisé ne fait rien). Les humains bousculés le détectent eux-mêmes (sugarBump dans leur navigateur).
   */
  private sugarOnBots(now: number): void {
    for (const a of this.attacks) {
      if (a.item !== "sugar" || now > a.until) continue;
      const s = this.racers.get(a.by);
      if (!s || !(s.fx & FX.SUGAR) || s.finishedAt !== undefined) continue;
      for (const r of this.racers.values()) {
        if (!r.bot || r.id === a.by || r.finishedAt !== undefined || a.hit.has(r.id)) continue;
        if (Math.hypot(r.x - s.x, r.y - s.y) > SUGAR_BOT_REACH) continue;
        a.hit.add(r.id);
        if (this.hitBot(r, "sugar", now)) this.strike(a.by, r.id, "sugar");
      }
    }
  }

  /** Fait rouler les bots à pas fixe (BOT_STEP_MS) jusqu'à `now` ; le reste attend le prochain tic. Immobiles avant le feu vert. */
  private stepBots(now: number): void {
    if (!this.gridFixed || now < this.go || !this.bots.size) return;
    const humans = [...this.racers.values()].filter((r) => !r.bot && r.finishedAt === undefined && !this.gone.has(r.id));
    const lead = humans.length ? Math.max(...humans.map((r) => progress(r.lap, this.g))) : NaN;
    while (now - this.botAt >= BOT_STEP_MS) {
      this.botAt += BOT_STEP_MS;
      for (const [id, bot] of this.bots) stepBot(bot, this.g, BOT_STEP_MS / 1000, this.botAt, lead, progress(this.racers.get(id)!.lap, this.g), this.o.rand);
      this.bumpBots();
      for (const [id, bot] of this.bots) {
        const r = this.racers.get(id)!, k = bot.k;
        Object.assign(r, { x: k.x, y: k.y, a: k.a, v: k.v, hint: k.hint, fx: kartFx(k, this.botAt), at: this.botAt });
        if (this.ended) continue;   // course finie : ils roulent encore à l'écran, mais plus rien ne compte
        r.lap = advanceLap(r.lap, k.s, this.g, this.laps);
        if (r.finishedAt === undefined && isFinished(r.lap, this.laps)) this.finish(r, this.botAt);
      }
    }
  }

  /**
   * R30 : les bots se repoussent entre eux et s'écartent des humains (leur dernière position acceptée, si elle est
   * fraîche ; c'est le navigateur de l'humain qui le pousse, lui). Toutes les poussées partent des positions d'avant
   * (même résultat quel que soit l'ordre des bots). Les arrivés ne poussent plus et ne sont plus poussés.
   */
  private bumpBots(): void {
    const humans = [...this.racers.values()].filter((r) => !r.bot && r.finishedAt === undefined && this.botAt - r.at < BUMP_FRESH_MS);
    const bots = [...this.bots.values()].filter((b) => this.racers.get(b.id)!.finishedAt === undefined);
    const was = bots.map((b) => ({ x: b.k.x, y: b.k.y }));
    bots.forEach((b, i) => bump(b.k, [...humans, ...was.filter((_, j) => j !== i)], this.g));
  }

  /** Boîtes et objets des bots : mêmes règles que les humains (`take`, `spend`), jamais de message privé. Les arrivés ne jouent plus. */
  private botItems(now: number): void {
    if (!this.gridFixed || now < this.go) return;
    for (const [id, bot] of this.bots) {
      const r = this.racers.get(id)!;
      if (r.finishedAt !== undefined) continue;
      if (!r.item) {
        for (let i = 0; i < this.g.boxes.length && !r.item; i++) {
          const b = this.g.boxes[i]!;
          if (Math.hypot(b.x - r.x, b.y - r.y) <= BOX_REACH) this.take(r, i, now);
        }
      }
      bot.item = r.item;   // le Racer fait foi
      if (!r.item || now < bot.useAt) continue;
      const rank = this.ranking().filter((x) => this.racers.get(x)!.finishedAt === undefined), me = rank.indexOf(id);
      const snapOf = (x: string | undefined) => (x === undefined ? null : this.snap(this.racers.get(x)!, 0));
      const w = botWantsToUse(bot, snapOf(rank[me - 1]), snapOf(rank[me + 1]), now, this.o.rand);
      if (w.use) this.spend(r, w.back, now);
    }
  }

  private removeShot(id: string, hit?: string): void {
    this.shots.delete(id);
    this.o.publish({ t: "kev", ev: hit === undefined ? { k: "gone", id } : { k: "gone", id, hit } });
  }

  /**
   * Annonce un coup (le fil de Matt le raconte) et le toaste : « 🥬 Kevin a eu Julie! ». Entre deux bots, pas de toast
   * (le fil suffit) ; chez les humains concernés non plus (`quiet` : leur HUD dit déjà « X t'a eu! » ou « T'as eu X! »).
   */
  private strike(by: string, to: string, item: ItemKind): void {
    const e = ITEMS[item].emoji;
    this.o.publish({ t: "kev", ev: { k: "hit", by, to, item } });
    const quiet = [...new Set([by, to])].filter((id) => !this.entries.get(id)?.bot);
    if (!quiet.length) return;
    this.o.publish({ t: "toast", msg: by === to ? `${e} ${this.nameOf(to)} a eu… ${this.nameOf(to)}!` : `${e} ${this.nameOf(by)} a eu ${this.nameOf(to)}!`, quiet });
  }

  private nameOf(id: string): string {
    return this.entries.get(id)?.bot ?? this.names.get(id) ?? "Quelqu'un";
  }

  /** La main d'un pilote, pour lui seul (n : piments qui restent du trio). */
  private itemMsg(r: Racer): ServerMsg {
    return r.item === "chili3" ? { t: "kitem", item: r.item, n: r.n } : { t: "kitem", item: r.item };
  }

  /** Tous les humains encore là sont arrivés : la course est finie. */
  private checkAllFinished(): void {
    const present = [...this.racers.values()].filter((x) => !x.bot && !this.gone.has(x.id));
    if (present.length && present.every((x) => x.finishedAt !== undefined)) this.end("finished");
  }

  private end(why: KartEnd): void {
    if (this.ended) return;
    this.ended = true;
    this.o.onEnd(why);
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

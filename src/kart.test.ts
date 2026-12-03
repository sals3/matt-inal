import { describe, expect, test } from "bun:test";
import { gridSlot, pointAt, project, surface, trackGeom, wallDist } from "./kart/track";
import { BUMP, bump, FX, KARTS, kartFx, newKart, PAD, padBoost, startBoost, stepKart, type Input, type KartPhys } from "./kart/physics";
import { advanceLap, COUNTDOWN_MS, FINISH_GRACE_MS, GARAGE_MS, isFinished, kartLaps, kartWindowMs, progress, rankIds, raceFraction, startLap, type KartRun, type LapState } from "./kart/rules";
import { advanceShot, applyHit, applyOwnItem, liveShot, OWN_CLEAR, SHOT, SHOT_STEP_MS, initShot, itemTier, rollItem, stepShot, type LiveShot } from "./kart/items";
import { BOT_NAMES, newBot, stepBot } from "./kart/bots";
import { KartRace } from "./kart/race";
import { chaseCam, rowToWorld, toScreen, viewOf } from "../web/kart/camera";
import { isKartArt } from "./kart/art";
import { driveInput, endCountdown, gameKey, interpolate, keyAction, lapShown, leaderToWatch, lights, nearFade, NEAR_FADE, NEAR_GONE, placeLabel, pushSnap, resumeLap, roulette, ROULETTE_MS, shotHitsMe, sugarBump, type Snapshot } from "../web/kart/sim";
import { createEngine } from "../web/kart/audio";
import { RaceClient, raceClientFor, type Hud } from "../web/kart/client";
import { showsToast, wsSend } from "../web/lib";
import type { ClientMsg, ItemKind, KartEvent, KartId, KartSnap, Player, PublicState, QData, Question, ServerMsg, Shot } from "./shared";

describe.each(["cafeteria", "cabane"] as const)("piste %s", (id) => {
  const g = trackGeom(id);
  test("tour de 700 à 1 100 m, boucle fermée", () => {
    expect(g.len).toBeGreaterThan(700); expect(g.len).toBeLessThan(1100);
    expect(Math.hypot(g.x[0]! - g.x[g.n - 1]!, g.y[0]! - g.y[g.n - 1]!)).toBeLessThan(3);
  });
  test("projection d'un point de la ligne et d'un point décalé", () => {
    for (const s of [0, g.len * 0.37, g.len * 0.81]) {
      const p = pointAt(g, s, 0), q = project(g, p.x, p.y);
      expect(Math.abs(q.s - s)).toBeLessThan(1); expect(Math.abs(q.off)).toBeLessThan(0.5);
      const side = pointAt(g, s, 5);
      expect(project(g, side.x, side.y).off).toBeCloseTo(5, 0);
    }
  });
  test("surfaces", () => {
    expect(surface(g, 0)).toBe("road"); expect(surface(g, g.def.width / 2 + 1)).toBe("curb");
    expect(surface(g, -(g.def.width / 2 + 8))).toBe("off"); expect(surface(g, g.def.width / 2 + 20)).toBe("wall");
  });
  test("12 cases de grille distinctes, sur la route, derrière la ligne", () => {
    const slots = Array.from({ length: 12 }, (_, k) => gridSlot(g, k));
    for (const [k, p] of slots.entries()) {
      const q = project(g, p.x, p.y);
      expect(surface(g, q.off)).toBe("road");
      expect(q.s).toBeGreaterThan(g.len - 80);
      for (const o of slots.slice(k + 1)) expect(Math.hypot(o.x - p.x, o.y - p.y)).toBeGreaterThan(3);
    }
  });
  test("la piste ne se recoupe pas (deux bouts éloignés sur la ligne sont à plus d'une largeur + hors-piste)", () => {
    for (let i = 0; i < g.n; i += 5) for (let j = i + 40; j < g.n - 40 + Math.min(i, 40); j += 5)
      expect(Math.hypot(g.x[i]! - g.x[j]!, g.y[i]! - g.y[j]!)).toBeGreaterThan(g.def.width + 30);
  });
});

describe("physique d'un kart", () => {
  const g = trackGeom("cafeteria");
  const at = (s: number) => newKart(pointAt(g, s));
  const run = (k: KartPhys, inp: Partial<Input>, secs: number, kart: KartId = "lunch", t0 = 0) => {
    for (let i = 0; i < secs * 60; i++) stepKart(k, { up: false, down: false, left: false, right: false, drift: false, ...inp }, 1 / 60, t0 + (i * 1000) / 60, g, kart);
  };
  test("accélère vers vmax sans la dépasser", () => {
    const k = at(10); run(k, { up: true }, 1);
    expect(k.v).toBeGreaterThan(8); run(k, { up: true }, 8);
    expect(k.v).toBeLessThanOrEqual(KARTS.lunch.vmax + 0.01);
  });
  test("le grille-pain accélère plus vite, le chariot va plus vite", () => {
    const t = at(10), c = at(10); run(t, { up: true }, 1, "toaster"); run(c, { up: true }, 1, "chariot");
    expect(t.v).toBeGreaterThan(c.v);
  });
  test("hors-piste : plafonné à 45 %", () => {
    const p = pointAt(g, 100, g.def.width / 2 + 8); const k = newKart(p); k.v = 28;
    run(k, { up: true }, 2); expect(k.v).toBeLessThanOrEqual(KARTS.lunch.vmax * 0.45 + 0.5);
  });
  test("tourner change la direction", () => { const k = at(10); k.v = 20; const a0 = k.a; run(k, { up: true, left: true }, 0.5); expect(k.a).not.toBeCloseTo(a0, 1); });
  test("dérapage tenu 2 s puis relâché : mini-turbo orange", () => {
    const k = at(10); k.v = 25; run(k, { up: true, left: true, drift: true }, 2);
    expect(kartFx(k, 2000) & FX.SPARK2).toBeTruthy();
    run(k, { up: true }, 1 / 60, "lunch", 2000);
    expect(k.boostUntil).toBeGreaterThan(2000 + 1100);
  });
  test("toupie : pas de contrôle, vitesse réduite", () => { const k = at(10); k.v = 25; k.spinUntil = 1000; run(k, { up: true }, 0.3); expect(k.v).toBeLessThan(8); });
  test("un dt énorme (onglet en arrière-plan) est plafonné", () => { const k = at(10); k.v = 28; const x0 = k.x, y0 = k.y; stepKart(k, { up: true, down: false, left: false, right: false, drift: false }, 5, 0, g, "lunch"); expect(Math.hypot(k.x - x0, k.y - y0)).toBeLessThan(2); });
  test("départ canon", () => {
    expect(startBoost(9600, 10000)).toBe("rocket"); expect(startBoost(8000, 10000)).toBe("spin");
    expect(startBoost(null, 10000)).toBe("none"); expect(startBoost(10200, 10000)).toBe("none");
  });
  test("un mur replace le kart sur la piste, sans importer le côté ni la piste", () => {
    for (const id of ["cafeteria", "cabane"] as const) {
      const tg = trackGeom(id);
      for (let s = 0; s < tg.len; s += 37) {
        const k = newKart(pointAt(tg, s, 5)); k.v = 40;
        k.a += Math.PI / 2 * (s % 2 ? 1 : -1);
        for (let i = 0; i < 240; i++) {
          stepKart(k, { up: true, down: false, left: false, right: false, drift: false }, 1 / 60, i * 16.7, tg, "chariot");
          expect(k.surf).not.toBe("wall");
        }
      }
    }
  });
  test("une toupie en plein dérapage chargé ne donne pas de mini-turbo", () => {
    const k = at(10); k.v = 25; run(k, { up: true, left: true, drift: true }, 2);
    expect(k.driftMs).toBeGreaterThanOrEqual(1800);
    const before = k.boostUntil; k.spinUntil = 5000;
    run(k, { up: true, left: true, drift: true }, 1 / 60, "lunch", 2000);
    expect(k.boostUntil).toBe(before); expect(k.driftDir).toBe(0);
  });
  test("le mur arrête le kart juste en deçà de wallDist, sans le téléporter", () => {
    for (const id of ["cafeteria", "cabane"] as const) {
      const tg = trackGeom(id), wd = wallDist(tg);
      for (const side of [1, -1]) {
        const k = newKart(pointAt(tg, 10, 5 * side)); k.v = 40; k.a += (Math.PI / 2) * side * -1;
        let hit = false;
        for (let i = 0; i < 120 && !hit; i++) {
          stepKart(k, { up: true, down: false, left: false, right: false, drift: false }, 1 / 60, i * 16.7, tg, "chariot");
          hit = k.v < 0;
        }
        expect(hit).toBe(true);
        expect(k.surf).not.toBe("wall");
        expect(Math.abs(k.off)).toBeGreaterThanOrEqual(wd - 1.5); expect(Math.abs(k.off)).toBeLessThanOrEqual(wd);
      }
    }
  });
  test("un mur en plein dérapage chargé ne donne pas de mini-turbo", () => {
    const k = at(10); k.v = 25; run(k, { up: true, left: true, drift: true }, 2);
    expect(k.driftMs).toBeGreaterThanOrEqual(1800);
    const before = k.boostUntil;
    const p = pointAt(g, 100, g.def.width / 2 + 15.4); k.x = p.x; k.y = p.y; k.a = p.a - Math.PI / 2; k.v = 20; k.hint = 0;
    let hit = false;
    for (let i = 0; i < 30 && !hit; i++) {
      stepKart(k, { up: true, down: false, left: true, right: false, drift: true }, 1 / 60, 2000 + i * 16.7, g, "lunch");
      hit = k.v < 0;
    }
    expect(hit).toBe(true); expect(k.boostUntil).toBe(before); expect(k.driftDir).toBe(0);
  });
});

describe("R30 : le « bump » entre karts (fonction pure, la même au serveur et dans le navigateur)", () => {
  const g = trackGeom("cafeteria");
  const kartAt = (s: number, off = 0, v = 0) => { const p = pointAt(g, s, off), k = newKart(p); k.v = v; k.hint = project(g, p.x, p.y).i; return k; };
  const pos = (k: KartPhys) => ({ x: k.x, y: k.y });

  test("séparation symétrique : chacun fait la moitié du chemin, et les deux finissent à BUMP.r l'un de l'autre", () => {
    const a = kartAt(40, 0.5), b = kartAt(40, -0.5), a0 = pos(a), b0 = pos(b);
    expect(bump(a, [b0], g)).toBe(true);
    expect(bump(b, [a0], g)).toBe(true);
    expect(a.x - a0.x).toBeCloseTo(-(b.x - b0.x), 9); expect(a.y - a0.y).toBeCloseTo(-(b.y - b0.y), 9);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeCloseTo(BUMP.r, 6);
    expect(a.off).toBeGreaterThan(0.5); expect(b.off).toBeLessThan(-0.5);   // chacun de son côté
  });

  test("aucun effet au-delà du rayon", () => {
    const a = kartAt(40, 0, 20), before = { ...a };
    expect(bump(a, [{ x: a.x + BUMP.r + 0.01, y: a.y }, { x: a.x, y: a.y - BUMP.r - 0.01 }], g)).toBe(false);
    expect(a).toEqual(before);
    expect(bump(a, [], g)).toBe(false);
  });

  test("celui qui rentre dans l'autre perd un peu de vitesse ; celui qu'on pousse par derrière, rien", () => {
    const rear = kartAt(40, 0, 25), front = kartAt(41.2, 0, 25), r0 = pos(rear), f0 = pos(front);
    bump(rear, [f0], g); bump(front, [r0], g);
    expect(rear.v).toBeLessThan(25); expect(rear.v).toBeGreaterThan(25 * 0.9);
    expect(front.v).toBe(25);
    expect(rear.s).toBeLessThan(40); expect(front.s).toBeGreaterThan(41.2);
  });

  test("jamais au-delà du mur, d'un côté comme de l'autre", () => {
    const lim = wallDist(g);
    for (const side of [1, -1]) {
      const k = kartAt(40, side * (lim - 0.3));
      const o = pointAt(g, 40, side * (lim - 1));                // poussé vers le mur par un kart à l'intérieur
      for (let i = 0; i < 20; i++) bump(k, [o], g);
      expect(Math.abs(k.off)).toBeLessThan(lim);
      expect(k.surf).not.toBe("wall");
    }
  });

  test("en peloton : pas de va-et-vient, les karts s'écartent doucement et se stabilisent", () => {
    const pack = [kartAt(60, 0), kartAt(60.5, 0.6), kartAt(59.6, -0.5), kartAt(60.3, -0.9), kartAt(59.8, 0.9)];
    let lastMove = Infinity;
    for (let it = 0; it < 120; it++) {
      const before = pack.map(pos);
      pack.forEach((k, i) => bump(k, before.filter((_, j) => j !== i), g));
      const move = pack.reduce((m, k, i) => m + Math.hypot(k.x - before[i]!.x, k.y - before[i]!.y), 0);
      for (const k of pack) expect(Math.hypot(k.x - before[pack.indexOf(k)]!.x, k.y - before[pack.indexOf(k)]!.y)).toBeLessThanOrEqual(BUMP.max + 1e-9);
      if (it > 3) expect(move).toBeLessThanOrEqual(lastMove + 1e-6);   // ça se calme, ça ne repart pas
      lastMove = move;
    }
    expect(lastMove).toBeLessThan(1e-3);
    for (let i = 0; i < pack.length; i++) for (let j = i + 1; j < pack.length; j++) {
      expect(Math.hypot(pack[i]!.x - pack[j]!.x, pack[i]!.y - pack[j]!.y)).toBeGreaterThan(BUMP.r - 0.01);
    }
  });
});

describe("tours et classement", () => {
  const g = trackGeom("cabane");
  const drive = (st: LapState, from: number, to: number, step = 5) => { for (let s = from; s <= to; s += step) st = advanceLap(st, ((s % g.len) + g.len) % g.len, g); return st; };
  test("un tour complet vers l'avant fait passer au tour 2", () => { expect(drive(startLap(), g.len - 20, g.len * 2 + 10).lap).toBe(2); });
  test("reculer à travers la ligne ne compte pas", () => { let st = drive(startLap(), g.len - 20, g.len + 20); st = advanceLap(st, g.len - 10, g); expect(st.lap).toBe(1); });
  test("couper la piste (sauter des points de passage) ne compte pas", () => {
    let st = drive(startLap(), g.len - 20, g.len + g.cps[2]! + 5);
    st = advanceLap(st, g.cps[6]! + 2, g); st = drive(st, g.cps[6]! + 2, g.len + 10);
    expect(st.lap).toBe(1);
  });
  test("progression négative sur la grille, puis croissante", () => { const st = advanceLap(startLap(), g.len - 15, g); expect(progress(st, g)).toBeCloseTo(-15, 0); });
  test("reculer à travers la ligne au tour 2 ne fait pas sauter la progression", () => {
    let st = drive(startLap(), g.len - 20, g.len * 2 + 10);
    const before = progress(st, g);
    st = advanceLap(st, g.len - 10, g);
    expect(st.lap).toBe(2);
    expect(progress(st, g)).toBeLessThan(before); expect(progress(st, g)).toBeLessThan(g.len);
  });
  test("arrivé : la progression reste figée au-delà de la ligne d'arrivée", () => {
    let st = startLap();
    for (let s = g.len - 20; s <= g.len * 3 + 400; s += 5) {
      st = advanceLap(st, ((s % g.len) + g.len) % g.len, g, 2);
      if (isFinished(st, 2)) { expect(progress(st, g)).toBeGreaterThanOrEqual(2 * g.len); expect(raceFraction(st, g, 2)).toBe(1); }
    }
    expect(isFinished(st, 2)).toBe(true);
  });
  test("classement : arrivés d'abord, puis progression", () => {
    expect(rankIds([{ id: "a", prog: 900 }, { id: "b", prog: 2000, finishedAt: 50 }, { id: "c", prog: 2000, finishedAt: 40 }, { id: "d", prog: 1200 }])).toEqual(["c", "b", "d", "a"]);
  });
  test("fenêtre du bonus vitesse : depuis le feu vert", () => { expect(kartWindowMs({ timeLimit: 180 })).toBe(156_000); });
  test("arrivée après le nombre de tours, fraction bornée, tours bornés", () => {
    const st = drive(startLap(), g.len - 20, g.len * 3 + 10);
    expect(isFinished(st, 2)).toBe(true); expect(isFinished(st, 3)).toBe(false);
    expect(raceFraction(startLap(), g, 3)).toBe(0); expect(raceFraction(st, g, 2)).toBe(1);
    expect(kartLaps({ data: {} as never })).toBe(3); expect(kartLaps({ data: { laps: 9 } as never })).toBe(4);
  });
});

describe("objets", () => {
  test("le premier n'a jamais d'objet de remontée", () => {
    for (let r = 0; r < 1; r += 0.01) expect(["chili", "meatball", "syrup", "lettuce"]).toContain(rollItem(1, 8, () => r));
  });
  test("le dernier peut avoir la tourtière, pas si une vole déjà", () => {
    const all = new Set(Array.from({ length: 100 }, (_, i) => rollItem(8, 8, () => i / 100)));
    expect(all.has("pie")).toBe(true); expect(all.has("sugar")).toBe(true);
    expect(new Set(Array.from({ length: 100 }, (_, i) => rollItem(8, 8, () => i / 100, true))).has("pie")).toBe(false);
  });
  test("le 6e sur 8 n'a pas la tourtière", () => {
    expect(new Set(Array.from({ length: 100 }, (_, i) => rollItem(6, 8, () => i / 100))).has("pie")).toBe(false);
  });
  test("seul en course : table de tête", () => { expect(itemTier(1, 1)).toBe("head"); });
  test("la boulette roule tout droit puis rebondit sur le mur sans sortir", () => {
    const g = trackGeom("cafeteria"); const p = pointAt(g, 50);
    const shot: Shot = { id: "s", kind: "meatball", owner: "a", x: p.x, y: p.y, a: p.a + 1.2, at: 0 };
    const sim = initShot(shot, g);
    for (let i = 0; i < 120; i++) { stepShot(sim, shot, 1 / 60, g); expect(surface(g, project(g, sim.x, sim.y, sim.hint).off)).not.toBe("wall"); }
    expect(sim.bounces).toBeGreaterThan(0);
  });
  test("le chou rattrape sa cible", () => {
    const g = trackGeom("cafeteria"); const p = pointAt(g, 50), t = pointAt(g, 140, 3);
    const shot: Shot = { id: "c", kind: "sprout", owner: "a", x: p.x, y: p.y, a: p.a, at: 0, target: "b" };
    const sim = initShot(shot, g);
    for (let i = 0; i < 240 && Math.hypot(sim.x - t.x, sim.y - t.y) > SHOT.hitRadius; i++) stepShot(sim, shot, 1 / 60, g, t);
    expect(Math.hypot(sim.x - t.x, sim.y - t.y)).toBeLessThanOrEqual(SHOT.hitRadius);
  });
});

describe("le pas fixe partagé des tirs (serveur et navigateurs)", () => {
  const g = trackGeom("cafeteria"), p = pointAt(g, 50);
  const ball = (): Shot => ({ id: "s", kind: "meatball", owner: "a", x: p.x, y: p.y, a: p.a + 0.6, at: 1000 });
  /** Avance la même boulette jusqu'à `end` avec des appels espacés de `gap(i)` ms. */
  const run = (gap: (i: number) => number, end: number) => {
    const live = liveShot(ball(), g);
    for (let i = 0, now = 1000; now < end; i++) { now = Math.min(end, now + gap(i)); advanceShot(live, now, g, () => undefined); }
    return live;
  };
  test("part de shot.at, avance par pas de SHOT_STEP_MS et ne dépasse jamais now", () => {
    const live = liveShot(ball(), g);
    expect(live.t).toBe(1000);
    advanceShot(live, 1000 + SHOT_STEP_MS * 2.5, g, () => undefined);
    expect(live.t).toBeCloseTo(1000 + SHOT_STEP_MS * 2, 6);
    expect(live.sim.age).toBeCloseTo(SHOT_STEP_MS * 2, 6);
  });
  test("même état au même instant, quel que soit le rythme des appels (60 i/s, saccadé, un seul appel en retard)", () => {
    const end = 1000 + 1500;
    const steady = run(() => 1000 / 60, end);
    const jittery = run((i) => [34, 3, 50, 17, 61, 8, 33][i % 7]!, end);
    const late = run(() => 5000, end);
    expect(steady.sim.bounces).toBeGreaterThan(0);
    expect(jittery.t).toBe(steady.t); expect(jittery.sim).toEqual(steady.sim);
    expect(late.t).toBe(steady.t); expect(late.sim).toEqual(steady.sim);
  });
  test("le rappel après chaque pas peut arrêter la simulation (touché)", () => {
    const live = liveShot(ball(), g);
    let n = 0;
    advanceShot(live, 5000, g, () => undefined, () => ++n === 3);
    expect(n).toBe(3);
    expect(live.t).toBeCloseTo(1000 + 3 * SHOT_STEP_MS, 6);
  });
  test("le chou suit la position que donne targetOf pour sa cible", () => {
    const t = pointAt(g, 140, 3), asked: string[] = [];
    const live = liveShot({ id: "c", kind: "sprout", owner: "a", x: p.x, y: p.y, a: p.a, at: 0, target: "b" }, g);
    advanceShot(live, 4000, g, (id) => { asked.push(id); return t; }, () => Math.hypot(live.sim.x - t.x, live.sim.y - t.y) <= SHOT.hitRadius);
    expect(new Set(asked)).toEqual(new Set(["b"]));
    expect(Math.hypot(live.sim.x - t.x, live.sim.y - t.y)).toBeLessThanOrEqual(SHOT.hitRadius);
  });
});

describe("plaques turbo (mêmes valeurs pour les humains et les bots)", () => {
  test("à moins de 3 m d'une plaque : turbo 1 000 ms ×1,4 ; ailleurs : rien", () => {
    expect(PAD).toEqual({ reach: 3, ms: 1000, mul: 1.4 });
    const g = trackGeom("cabane"), pad = g.pads[1]!;
    const on = newKart({ x: pad.x + 2, y: pad.y, a: pad.a });
    expect(padBoost(on, g, 5000)).toBe(true);
    expect(on.boostUntil).toBe(6000); expect(on.boostMul).toBe(1.4);
    const off = newKart({ x: pad.x + 4, y: pad.y, a: pad.a });
    expect(padBoost(off, g, 5000)).toBe(false); expect(off.boostUntil).toBe(0);
  });
});

describe("effets des objets (purs)", () => {
  const fresh = () => newKart({ x: 0, y: 0, a: 0 });
  test("applyOwnItem : piment et trio → turbo ×1,4 ; laitue → bouclier ; sucre → étoile ; le reste rien", () => {
    for (const item of ["chili", "chili3"] as const) {
      const k = fresh(); applyOwnItem(k, item, 1000);
      expect(k.boostUntil).toBe(2500); expect(k.boostMul).toBe(1.4);
    }
    const l = fresh(); applyOwnItem(l, "lettuce", 1000); expect(l.shield).toBe(true);
    const s = fresh(); applyOwnItem(s, "sugar", 1000); expect(s.starUntil).toBe(1000 + SHOT.sugarMs);
    for (const item of ["meatball", "sprout", "syrup", "mustard", "pie"] as const) expect(fresh()).toEqual((() => { const k = fresh(); applyOwnItem(k, item, 1000); return k; })());
  });
  test("applyHit : toupie, collant, moutarde sans effet physique, bouclier consommé, étoile immunisée", () => {
    for (const kind of ["meatball", "sprout", "pie", "sugar"] as const) {
      const k = fresh(); expect(applyHit(k, kind, 1000)).toBe(true); expect(k.spinUntil).toBe(1000 + SHOT.spinMs);
    }
    const sy = fresh(); expect(applyHit(sy, "syrup", 1000)).toBe(true); expect(sy.stickyUntil).toBe(1000 + SHOT.stickyMs); expect(sy.spinUntil).toBe(0);
    const mu = fresh(); expect(applyHit(mu, "mustard", 1000)).toBe(true); expect(mu).toEqual(fresh());
    const sh = fresh(); sh.shield = true;
    expect(applyHit(sh, "meatball", 1000)).toBe(false); expect(sh.shield).toBe(false); expect(sh.spinUntil).toBe(0);
    expect(applyHit(sh, "meatball", 1000)).toBe(true);
    const st = fresh(); st.starUntil = 2000; st.shield = true;
    expect(applyHit(st, "meatball", 1500)).toBe(false); expect(st.shield).toBe(true); expect(st.spinUntil).toBe(0);
    expect(applyHit(st, "meatball", 2000)).toBe(false);   // le bouclier prend alors le coup
    expect(applyHit(st, "meatball", 2000)).toBe(true);
  });
  test("R32 : un tir ne touche son lanceur qu'après s'en être éloigné de plus de hitRadius + 1 m", () => { expect(OWN_CLEAR).toBe(SHOT.hitRadius + 1); });
});

describe("les bots", () => {
  test("un nom original par pilote", () => {
    const names = Object.values(BOT_NAMES);
    expect(Object.keys(BOT_NAMES).sort()).toEqual(["beigne", "brocoli", "croissant", "hotdog", "pizza", "poutine", "sushi", "taco"]);
    expect(new Set(names).size).toBe(8);
    expect(BOT_NAMES.brocoli).toBe("Robo-Brocoli");
  });
  test.each(["cafeteria", "cabane"] as const)("un bot fait un tour de %s en moins de 55 s sans rester coincé", (id) => {
    const g = trackGeom(id);
    for (const kart of ["chariot", "lunch", "toaster"] as const) {
      const c = gridSlot(g, 0), bot = newBot("bot:1", "taco", kart, c, 0.9, 0), rand = () => 0.5;
      let st = advanceLap(startLap(), project(g, c.x, c.y).s, g, 2), slow = 0, t = 0;
      for (; t < 55_000 && st.lap < 2; t += 1000 / 60) {
        stepBot(bot, g, 1 / 60, t, NaN, progress(st, g), rand);
        st = advanceLap(st, bot.k.s, g, 2);
        slow = t > 2000 && bot.k.v < 3 ? slow + 1000 / 60 : 0;
        expect(slow).toBeLessThan(3000);
      }
      expect(st.lap).toBe(2);
    }
  });
});

describe("la course côté serveur", () => {
  const player = (id: string): Player => ({ id, name: id.toUpperCase(), emoji: "🙂", color: "#123456" });
  // Hasard à graine fixe : les tests ne dépendent pas de Math.random.
  const seeded = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  function setup(ids: string[], data: Partial<QData> = {}, autoTick = false) {
    const clock = { t: 0 };
    const rng = { fn: seeded(42) };   // remplaçable : les tests d'objets forcent le tirage
    const log = { msgs: [] as ServerMsg[], priv: [] as { id: string; m: ServerMsg }[], finishes: [] as { id: string; run: KartRun; at: number }[], ends: 0, why: [] as string[], changes: 0 };
    const q: Question = {
      id: "q1", type: "kart", prompt: "Grand Prix", emoji: "🏎️", imageId: null, timeLimit: 180, speedBonus: true, doublePoints: false,
      data: { track: "cafeteria", laps: 3, bots: true, ...data },
    };
    const race = new KartRace({
      q, startedAt: 0, racers: ids.map(player), now: () => clock.t, rand: () => rng.fn(),
      publish: (m) => log.msgs.push(m), publishTo: (id, m) => log.priv.push({ id, m }),
      onFinish: (id, run, at) => log.finishes.push({ id, run, at }),
      onEnd: (why) => { log.ends++; log.why.push(why); }, onChange: () => log.changes++, autoTick,
    });
    return { race, clock, log, rng, g: trackGeom(q.data.track!) };
  }
  type Setup = ReturnType<typeof setup>;
  const readyAll = ({ race }: Setup, ids: string[]) => { for (const id of ids) expect(race.pick(id, "taco", "lunch", true)).toBeNull(); };
  const posAt = (g: Setup["g"], s: number) => { const p = pointAt(g, s); return { x: p.x, y: p.y, a: p.a, v: 40, fx: 0 }; };
  const sOf = ({ race, g }: Setup, id: string) => { const k = race.selfState(id)!; return project(g, k.x, k.y).s; };
  /** Fait rouler les karts le long de la ligne centrale à 40 m/s, par pas de 50 ms (tick entre chaque), jusqu'à `until()`. */
  function drive(k: Setup, ids: string[], until: () => boolean, maxSteps = 2000) {
    const s = new Map(ids.map((id) => [id, sOf(k, id)]));
    for (let i = 0; i < maxSteps && !until(); i++) {
      k.clock.t += 50;
      for (const id of ids) { s.set(id, s.get(id)! + 2); k.race.pos(id, posAt(k.g, s.get(id)!)); }
      k.race.tick();
    }
  }

  test("garage : choix, prêt → départ avancé", () => {
    const k = setup(["a", "b"]);
    const st0 = k.race.publicState();
    expect(st0.go).toBe(GARAGE_MS + COUNTDOWN_MS);
    expect(st0.order).toEqual([]);
    // Choix par défaut : pilotes différents (tirés parmi ceux pas encore pris), kart équilibré.
    expect(st0.entries.a!.pilot).not.toBe(st0.entries.b!.pilot);
    expect(st0.entries.a!.kart).toBe("lunch"); expect(st0.entries.b!.kart).toBe("lunch");
    expect(st0.entries.a!.ready).toBe(false);
    expect(k.race.pick("a", "taco", "toaster", true)).toBeNull();
    expect(k.race.publicState().go).toBe(GARAGE_MS + COUNTDOWN_MS);   // b n'est pas encore prêt
    k.clock.t = 2000;
    expect(k.race.pick("b", "sushi", "chariot", true)).toBeNull();
    const st = k.race.publicState();
    expect(st.go).toBe(6000);
    expect(st.entries.a).toEqual({ pilot: "taco", kart: "toaster", ready: true });
    expect(st.entries.b).toEqual({ pilot: "sushi", kart: "chariot", ready: true });
    expect(st.order).toHaveLength(8);                                  // grille fixée au décompte
    expect(k.log.changes).toBeGreaterThan(0);
    // Trop tard pour changer d'idée : les feux sont allumés.
    expect(k.race.pick("a", "beigne", "lunch")).toBeString();
    expect(k.race.publicState().entries.a!.pilot).toBe("taco");
    expect(k.race.pick("a", "nimporte" as never, "lunch")).toBeString();
  });

  test("même pilote permis pour deux joueurs", () => {
    const k = setup(["a", "b"]);
    expect(k.race.pick("a", "poutine", "lunch")).toBeNull();
    expect(k.race.pick("b", "poutine", "chariot")).toBeNull();
    const { entries } = k.race.publicState();
    expect(entries.a!.pilot).toBe("poutine"); expect(entries.b!.pilot).toBe("poutine");
    expect(entries.a!.ready).toBe(false);
  });

  test("grille : 3 humains + 5 bots ; 11 humains → 0 bot ; bots: false → 0 bot ; 13 humains → 12 karts", () => {
    const grid = (n: number, data: Partial<QData> = {}) => {
      const ids = Array.from({ length: n }, (_, i) => `p${i}`);
      const k = setup(ids, data);
      k.clock.t = GARAGE_MS;   // go − COUNTDOWN_MS
      k.race.tick();
      const st = k.race.publicState();
      const bots = st.order.filter((id) => st.entries[id]!.bot);
      return { st, ids, bots, k };
    };
    const three = grid(3);
    expect(three.st.order).toHaveLength(8);
    expect(three.bots).toHaveLength(5);
    expect(three.st.order.slice(0, 5)).toEqual(three.bots);            // bots devant
    expect([...three.st.order.slice(5)].sort()).toEqual(["p0", "p1", "p2"]);   // humains derrière
    for (const id of three.bots) { expect(three.st.entries[id]!.ready).toBe(true); expect(three.st.entries[id]!.bot).toBeString(); }
    // Les bots sont dans l'instantané, sur leur case.
    three.k.race.tick();
    const snaps = three.k.log.msgs.filter((m) => m.t === "karts");
    expect(snaps.length).toBeGreaterThan(0);
    const last = snaps[snaps.length - 1] as Extract<ServerMsg, { t: "karts" }>;
    expect(last.k.map((s) => s.id).sort()).toEqual([...three.st.order].sort());
    const slot0 = gridSlot(three.k.g, 0), snap0 = last.k.find((s) => s.id === three.st.order[0])!;
    expect(Math.hypot(snap0.x - slot0.x, snap0.y - slot0.y)).toBeLessThan(0.1);

    const eleven = grid(11);
    expect(eleven.st.order).toHaveLength(11); expect(eleven.bots).toHaveLength(0);
    const noBots = grid(3, { bots: false });
    expect(noBots.st.order).toHaveLength(3); expect(noBots.bots).toHaveLength(0);
    const thirteen = grid(13);
    expect(thirteen.st.order).toHaveLength(12); expect(thirteen.bots).toHaveLength(0);
    expect(new Set(thirteen.st.order).size).toBe(12);
    const left = thirteen.ids.filter((id) => !thirteen.st.order.includes(id));
    expect(left).toHaveLength(1);
    expect(thirteen.st.entries[left[0]!]).toBeUndefined();               // le 13e regarde
    expect(thirteen.k.race.selfState(left[0]!)).toBeNull();
  });

  test("positions ignorées avant le feu vert", () => {
    const k = setup(["a", "b"]);
    readyAll(k, ["a", "b"]);
    const { go, order } = k.race.publicState();
    expect(go).toBe(COUNTDOWN_MS);
    const slot = gridSlot(k.g, order.indexOf("a"));
    k.clock.t = go - 500;
    k.race.tick();
    k.race.pos("a", posAt(k.g, sOf(k, "a") + 10));
    k.race.tick();
    let me = k.race.selfState("a")!;
    expect(Math.hypot(me.x - slot.x, me.y - slot.y)).toBeLessThan(0.1);
    expect(me.v).toBe(0);
    k.clock.t = go + 100;                                // pas gardée en attente pour après le feu vert
    k.race.tick();
    me = k.race.selfState("a")!;
    expect(Math.hypot(me.x - slot.x, me.y - slot.y)).toBeLessThan(0.1);
  });

  test("pas de téléportation", () => {
    const k = setup(["a", "b"]);
    readyAll(k, ["a", "b"]);
    const { go } = k.race.publicState();
    const s0 = sOf(k, "a"), start = k.race.selfState("a")!;
    k.clock.t = go + 1000;
    k.race.pos("a", posAt(k.g, s0 + 200));                // à ~200 m : plus que 46 m/s × 1 s + 3 m
    k.race.tick();
    let me = k.race.selfState("a")!;
    expect(Math.hypot(me.x - start.x, me.y - start.y)).toBeLessThan(0.1);
    const p20 = posAt(k.g, s0 + 20);
    k.race.pos("a", p20);                                // à ~20 m : accepté
    k.race.tick();
    me = k.race.selfState("a")!;
    expect(me.x).toBeCloseTo(p20.x, 1); expect(me.y).toBeCloseTo(p20.y, 1); expect(me.v).toBe(40);
    k.clock.t += 10;                                     // au plus une position par 40 ms : elle attend
    const p21 = posAt(k.g, s0 + 21), p22 = posAt(k.g, s0 + 22);
    k.race.pos("a", p21);
    k.race.tick();
    expect(k.race.selfState("a")!.x).toBeCloseTo(p20.x, 1);
    k.race.pos("a", p22);                                // la plus récente remplace celle en attente
    k.clock.t += 30;                                     // 40 ms après la dernière acceptée
    k.race.tick();
    expect(k.race.selfState("a")!.x).toBeCloseTo(p22.x, 1);
  });

  test("rafale après un gel réseau : la position la plus récente l'emporte, aucun tour perdu", () => {
    const k = setup(["a", "b"], { laps: 1 });
    readyAll(k, ["a", "b"]);
    k.clock.t = k.race.publicState().go;
    const s0 = sOf(k, "a");
    let s = s0;
    const next = () => { k.clock.t += 50; s += 1.5; return { ...posAt(k.g, s), v: 30 }; };   // 30 m/s, une position par 50 ms
    const send = (m: ReturnType<typeof next>) => { k.race.pos("a", m); k.race.tick(); };
    while (s < k.g.len + k.g.cps[2]! - 40) send(next());
    // Gel d'une seconde : le serveur ne reçoit rien, puis les 20 positions arrivent d'un coup.
    const queued = Array.from({ length: 20 }, () => { const m = next(); k.race.tick(); return m; });
    for (const m of queued) k.race.pos("a", m);
    k.race.tick();
    const last = queued[queued.length - 1]!;
    let me = k.race.selfState("a")!;
    expect(Math.hypot(me.x - last.x, me.y - last.y)).toBeLessThan(0.1);
    let behind = 0, worst = 0;
    while (!k.log.finishes.length && s < s0 + 2.5 * k.g.len) {
      const m = next();
      send(m);
      me = k.race.selfState("a")!;
      behind = Math.hypot(me.x - m.x, me.y - m.y) > 0.1 ? behind + 1 : 0;
      worst = Math.max(worst, behind);
    }
    expect(worst).toBeLessThanOrEqual(2);                // jamais figé plus de ~100 ms
    expect(k.log.finishes).toHaveLength(1);
    expect(s - s0).toBeLessThan(k.g.len + 60);           // un tour (plus le bout de grille), pas deux
  });

  test("un long déplacement accepté compte quand même le point de passage franchi", () => {
    const k = setup(["a", "b"], { laps: 1 });
    readyAll(k, ["a", "b"]);
    k.clock.t = k.race.publicState().go;
    const s0 = sOf(k, "a");
    let s = s0;
    const send = (ds: number, ms: number) => { k.clock.t += ms; s += ds; k.race.pos("a", { ...posAt(k.g, s), v: 40 }); k.race.tick(); };
    while (s < k.g.len + k.g.cps[3]! - 35) send(2, 50);
    send(70, 1500);                                      // ≤ 46 m/s × 1,5 s + 3 m : de cp3 − 35 à cp3 + 35 d'un coup
    const me = k.race.selfState("a")!, p = posAt(k.g, s);
    expect(Math.hypot(me.x - p.x, me.y - p.y)).toBeLessThan(0.1);
    while (!k.log.finishes.length && s < s0 + 2.5 * k.g.len) send(2, 50);
    expect(k.log.finishes).toHaveLength(1);
    expect(s - s0).toBeLessThan(k.g.len + 60);           // cp3 compté : arrivée au premier passage de la ligne
  });

  test("sauter par-dessus le mur ne compte pas les points de passage sautés", () => {
    // La Cabane : de s = 382 à s = 774, 77 m à vol d'oiseau mais 392 m de piste (4 points de passage).
    const k = setup(["a", "b"], { track: "cabane", laps: 1 });
    readyAll(k, ["a", "b"]);
    k.clock.t = k.race.publicState().go;
    let s = sOf(k, "a");
    const send = (ds: number, ms: number) => { k.clock.t += ms; s += ds; k.race.pos("a", { ...posAt(k.g, s), v: 40 }); k.race.tick(); };
    while (s < k.g.len + 382) send(2, 50);
    send(k.g.len + 774 - s, 1800);                       // sous le plafond de vitesse : accepté…
    const me = k.race.selfState("a")!, p = posAt(k.g, s);
    expect(Math.hypot(me.x - p.x, me.y - p.y)).toBeLessThan(0.1);
    while (s < 2 * k.g.len + 40) send(2, 50);            // …mais la ligne ne compte pas
    expect(k.log.finishes).toHaveLength(0);
  });

  test("parti du garage : il ne bloque plus le départ avancé", () => {
    const k = setup(["a", "b", "c"]);
    k.race.leave("b");
    k.clock.t = 1000;
    expect(k.race.pick("a", "taco", "lunch", true)).toBeNull();
    expect(k.race.publicState().go).toBe(GARAGE_MS + COUNTDOWN_MS);   // c n'est pas prêt
    k.clock.t = 2000;
    expect(k.race.pick("c", "sushi", "lunch", true)).toBeNull();
    expect(k.race.publicState().go).toBe(6000);                       // on n'attend pas b
    expect(k.race.publicState().order).toHaveLength(8);
    // Les autres sont prêts, puis le dernier pas prêt s'en va : le départ avance.
    const k2 = setup(["a", "b"]);
    expect(k2.race.pick("a", "taco", "lunch", true)).toBeNull();
    k2.clock.t = 1500;
    k2.race.leave("b");
    expect(k2.race.publicState().go).toBe(5500);
    // Il revient au garage : on l'attend de nouveau.
    const k3 = setup(["a", "b"]);
    k3.race.leave("b");
    k3.race.join(player("b"));
    expect(k3.race.pick("a", "taco", "lunch", true)).toBeNull();
    expect(k3.race.publicState().go).toBe(GARAGE_MS + COUNTDOWN_MS);
  });

  test("parti en pleine course : il ne bloque plus la fin, il garde son kart", () => {
    const start = () => {
      const k = setup(["a", "b"], { laps: 1 });
      readyAll(k, ["a", "b"]);
      k.clock.t = k.race.publicState().go;
      return k;
    };
    // b roule un peu puis s'en va ; a arrive : fin tout de suite.
    const k = start();
    drive(k, ["a", "b"], () => false, 20);
    k.race.leave("b");
    expect(k.log.ends).toBe(0);
    drive(k, ["a"], () => k.log.finishes.length > 0);
    expect(k.log.ends).toBe(1);
    expect(k.clock.t).toBeLessThan(k.race.publicState().endAt!);
    expect(k.race.publicState().order).toContain("b");
    expect(k.race.results().map((r) => r.id)).toEqual(["b"]);        // noté selon sa progression
    // a arrive d'abord, b s'en va ensuite : fin au départ de b.
    const k2 = start();
    drive(k2, ["a"], () => k2.log.finishes.length > 0);
    expect(k2.log.ends).toBe(0);
    k2.race.leave("b");
    expect(k2.log.ends).toBe(1);
    // b revient en pleine course : on l'attend de nouveau.
    const k3 = start();
    k3.race.leave("b");
    k3.race.join(player("b"));
    drive(k3, ["a"], () => k3.log.finishes.length > 0);
    expect(k3.log.ends).toBe(0);
  });

  test("arrivée : onFinish avec le temps depuis le feu vert, puis fin 30 s après le premier", () => {
    const k = setup(["a", "b"], { laps: 1 });
    readyAll(k, ["a", "b"]);
    const { go } = k.race.publicState();
    k.clock.t = go;
    k.race.tick();
    drive(k, ["a"], () => k.log.finishes.length > 0);
    const tArr = k.clock.t;
    expect(k.log.finishes).toHaveLength(1);
    const f = k.log.finishes[0]!;
    expect(f.id).toBe("a");
    expect(f.run.finish).toBe(true); expect(f.run.prog).toBe(1);
    expect(f.run.time).toBe(tArr - go);
    expect(f.run.time!).toBeGreaterThan(20_000);          // un vrai tour (≈ 1 km à 40 m/s)
    expect(f.at).toBe(tArr);                              // ms depuis startedAt (0)
    const st = k.race.publicState();
    expect(st.finished).toEqual([{ id: "a", place: 1, time: tArr - go }]);
    expect(st.endAt).toBe(tArr + FINISH_GRACE_MS);
    expect(k.log.msgs).toContainEqual({ t: "kev", ev: { k: "finish", id: "a", place: 1 } });
    expect(k.log.msgs).toContainEqual({ t: "toast", msg: "🏁 A gagne le Grand Prix!" });
    expect(k.race.selfState("a")!.fx & FX.DONE).toBeTruthy();
    expect(k.log.ends).toBe(0);                           // b roule encore
    // Continuer à rouler après l'arrivée ne compte pas une deuxième fois.
    drive(k, ["a"], () => false, 40);
    expect(k.log.finishes).toHaveLength(1);
    k.clock.t = st.endAt! - 1;
    k.race.tick();
    expect(k.log.ends).toBe(0);
    k.clock.t = st.endAt!;
    k.race.tick();
    expect(k.log.ends).toBe(1);
    expect(k.log.why).toEqual(["grace"]);               // fin forcée : Game révèle sans le délai de 4 s
    k.race.tick();
    expect(k.log.ends).toBe(1);
  });

  test("R31 : après la fin forcée, plus d'arrivée ni de tour compté (même une position en attente au tic de la fin)", () => {
    const k = setup(["a", "b"], { laps: 1 });
    readyAll(k, ["a", "b"]);
    k.clock.t = k.race.publicState().go;
    drive(k, ["a", "b"], () => k.log.finishes.length > 0);   // a part 3,5 m devant b : b est juste avant la ligne
    const { endAt } = k.race.publicState();
    k.clock.t = endAt!;
    k.race.pos("b", posAt(k.g, sOf(k, "b") + 6));      // franchirait la ligne
    k.race.tick();
    expect(k.log.ends).toBe(1);
    expect(k.log.why).toEqual(["grace"]);
    expect(k.log.finishes.map((f) => f.id)).toEqual(["a"]);
    expect(k.race.publicState().finished.map((f) => f.id)).toEqual(["a"]);
    expect(k.log.msgs.some((m) => m.t === "kev" && m.ev.k === "finish" && m.ev.id === "b")).toBe(false);
    const before = k.race.selfState("b")!;
    k.clock.t += 50;
    k.race.pos("b", posAt(k.g, sOf(k, "b") + 8));      // après la fin : ignorée
    k.race.tick();
    expect(k.race.selfState("b")).toEqual(before);
    expect(k.log.finishes).toHaveLength(1);
    expect(k.race.results().map((r) => r.id)).toEqual(["b"]);   // noté selon sa progression
  });

  test("tous les humains arrivés → onEnd tout de suite", () => {
    const k = setup(["a", "b"], { laps: 1 });
    readyAll(k, ["a", "b"]);
    const { go } = k.race.publicState();
    k.clock.t = go;
    drive(k, ["a", "b"], () => k.log.finishes.length > 0);
    expect(k.log.finishes).toHaveLength(1);
    expect(k.log.ends).toBe(0);
    const { endAt } = k.race.publicState();
    drive(k, ["a", "b"], () => k.log.finishes.length > 1);
    expect(k.log.finishes.map((f) => f.id)).toEqual(["a", "b"]);   // a part 3,5 m devant b
    expect(k.log.ends).toBe(1);
    expect(k.log.why).toEqual(["finished"]);            // tous arrivés : Game laisse voir la fin 4 s
    expect(k.clock.t).toBeLessThan(endAt!);
    expect(k.race.publicState().finished.map((f) => f.place)).toEqual([1, 2]);
    expect(k.log.msgs).toContainEqual({ t: "toast", msg: "🏁 B arrive 2e." });
  });

  test("joueur arrivé après le feu vert : spectateur", () => {
    const k = setup(["a", "b"]);
    k.clock.t = GARAGE_MS - 1;
    k.race.join(player("y"));                            // encore au garage : il court
    expect(k.race.publicState().entries.y!.kart).toBe("lunch");
    k.clock.t = GARAGE_MS + 1;                           // après go − COUNTDOWN_MS
    k.race.join(player("z"));
    k.race.tick();
    const st = k.race.publicState();
    expect(st.order).toContain("y");
    expect(st.order).not.toContain("z");
    expect(st.entries.z).toBeUndefined();
    expect(k.race.pick("z", "taco", "lunch", true)).toBeString();
    k.clock.t = st.go + 1000;
    k.race.pos("z", posAt(k.g, 50));
    expect(k.race.selfState("z")).toBeNull();
    k.race.tick(); k.race.tick();
    const snaps = k.log.msgs.filter((m): m is Extract<ServerMsg, { t: "karts" }> => m.t === "karts");
    expect(snaps.length).toBeGreaterThan(0);
    for (const m of snaps) expect(m.k.some((s) => s.id === "z")).toBe(false);
  });

  test("révéler en pleine course : results() donne la progression, stop() arrête les timers", async () => {
    const k = setup(["a", "b"], {}, true);
    try {
      readyAll(k, ["a", "b"]);
      const { go } = k.race.publicState();
      k.clock.t = go;
      drive(k, ["a"], () => false, 150);                 // ≈ 300 m sur 3 tours
      const res = k.race.results();
      expect(res).toHaveLength(1);                       // b n'a pas quitté la grille
      expect(res[0]!.id).toBe("a");
      expect(res[0]!.run.finish).toBe(false);
      expect(res[0]!.run.prog).toBeGreaterThan(0); expect(res[0]!.run.prog).toBeLessThan(1);
      expect(res[0]!.at).toBe(k.clock.t);                // dernière position acceptée, depuis startedAt
      const count = () => k.log.msgs.filter((m) => m.t === "karts").length;
      const before = count();
      await sleep(150);                                  // le tick tourne tout seul (30/s)
      expect(count()).toBeGreaterThan(before);
      expect(k.race.publicState().final).toBeNull();
      k.race.stop();
      const final = k.race.publicState().final!;
      expect(final).toHaveLength(8);                     // bots compris
      expect(final[0]!.id).toBe("a");
      expect(final.map((f) => f.place)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      expect(final[0]!.prog).toBeCloseTo(res[0]!.run.prog, 5);
      expect(final[0]!.time).toBeUndefined();
      const n = k.log.msgs.length;
      await sleep(150);
      expect(k.log.msgs.length).toBe(n);                 // plus rien ne tourne
      expect(k.race.results()[0]!.run.prog).toBeCloseTo(res[0]!.run.prog, 5);
    } finally {
      k.race.stop();
    }
  });

  test("reconnexion : selfState donne la dernière position acceptée", () => {
    const k = setup(["a", "b"]);
    readyAll(k, ["a", "b"]);
    expect(k.race.selfState("personne")).toBeNull();
    const { go } = k.race.publicState();
    k.clock.t = go;
    drive(k, ["a"], () => false, 40);                    // ≈ 80 m
    const s = sOf(k, "a"), p = posAt(k.g, s + 2);
    k.clock.t += 50;
    k.race.pos("a", { ...p, v: 31.5, fx: FX.DRIFT });
    k.race.tick();
    k.clock.t += 50;
    k.race.pos("a", posAt(k.g, s + 300));                // rejetée
    k.race.tick();
    const me = k.race.selfState("a")!;
    expect(me.id).toBe("a");
    expect(me.x).toBeCloseTo(p.x, 1); expect(me.y).toBeCloseTo(p.y, 1); expect(me.a).toBeCloseTo(p.a, 2);
    expect(me.v).toBeCloseTo(31.5, 1); expect(me.fx).toBe(FX.DRIFT);
    expect(me.lap).toBe(1);
    expect(me.place).toBe(1);                            // devant les bots restés sur la grille
    // À l'ouverture d'un socket : l'objet en main et l'instantané courant.
    const hello = k.race.welcome("a");
    expect(hello).toContainEqual({ t: "kitem", item: null });
    const snap = hello.find((m): m is Extract<ServerMsg, { t: "karts" }> => m.t === "karts")!;
    expect(snap.k).toHaveLength(8);
    expect(snap.k.find((x) => x.id === "a")).toEqual(me);
  });

  /* ----- Objets ----- */

  const kevs = (k: Setup, from = 0) => k.log.msgs.slice(from).flatMap((m) => (m.t === "kev" ? [m.ev] : []));
  const shotOf = (e: KartEvent | undefined) => { if (e?.k !== "shot") throw new Error("événement shot attendu"); return e.shot; };
  /** Fait avancer `id` le long de la ligne centrale jusqu'à l'abscisse `s` (2 m par 50 ms, un tic entre chaque). */
  const forwardTo = (k: Setup, id: string, s: number) => {
    let cur = sOf(k, id);
    for (let left = (((s - cur) % k.g.len) + k.g.len) % k.g.len; left > 1e-9; left -= 2) {
      k.clock.t += 50; cur += Math.min(2, left); k.race.pos(id, posAt(k.g, cur)); k.race.tick();
    }
  };
  /** Sur la ligne centrale à la hauteur de la rangée : la boîte 4r+1 est à 1,6 m, la 4r+3 à 4,8 m. */
  const toBox = (k: Setup, id: string, box: number) => forwardTo(k, id, k.g.boxes[box]!.s);
  const rollFor = (place: number, total: number, item: ItemKind) => {
    const v = Array.from({ length: 200 }, (_, i) => i / 200).find((x) => rollItem(place, total, () => x) === item);
    if (v === undefined) throw new Error(`${item} impossible au rang ${place}/${total}`);
    return v;
  };
  /** Ramasse la boîte (le kart doit être dessus) en forçant le tirage de `item` au rang courant. */
  function give(k: Setup, id: string, box: number, item: ItemKind) {
    const v = rollFor(k.race.selfState(id)!.place, k.race.publicState().order.length, item), saved = k.rng.fn;
    k.rng.fn = () => v;
    expect(k.race.box(id, box)).toBeNull();
    k.rng.fn = saved;
    expect(k.log.priv.at(-1)!.m).toMatchObject({ t: "kitem", item });
  }
  /** Course sans bots, au feu vert. */
  function started(ids: string[], data: Partial<QData> = {}) {
    const k = setup(ids, { bots: false, ...data });
    readyAll(k, ids);
    k.clock.t = k.race.publicState().go;
    return k;
  }

  test("boîte : trop loin refusée, proche → kitem privé, refusée en portant un objet, pas la même avant 3 s", () => {
    const k = started(["a", "b"]);
    expect(k.race.box("a", 1)).toBeString();             // sur la grille : à plus de 8 m
    expect(k.race.box("a", 99)).toBeString();            // pas de boîte 99
    expect(k.race.box("a", 1.5)).toBeString();
    expect(k.log.priv).toHaveLength(0);
    forwardTo(k, "a", k.g.boxes[1]!.s - 12);
    expect(k.race.box("a", 1)).toBeString();             // à 12 m : trop loin
    k.clock.t += 300;
    k.race.pos("a", posAt(k.g, k.g.boxes[1]!.s));        // pas encore de tic : la position en attente compte d'abord
    expect(k.race.box("a", 1)).toBeNull();
    expect(k.log.priv).toHaveLength(1);
    const { id, m } = k.log.priv[0]!;
    expect(id).toBe("a");
    if (m.t !== "kitem" || !m.item) throw new Error("objet attendu");
    expect(["chili", "meatball", "syrup", "lettuce"]).toContain(m.item);   // premier sur 2 : table de tête
    expect(m).toEqual({ t: "kitem", item: m.item });                       // n seulement pour le trio
    expect(k.log.msgs.some((x) => x.t === "kitem")).toBe(false);           // privé : rien de diffusé
    expect(k.race.welcome("a")).toContainEqual(m);                         // reconnexion : l'objet en main
    expect(k.race.box("a", 2)).toBeString();             // à 1,6 m aussi, mais il porte déjà un objet
    expect(k.log.priv).toHaveLength(1);
    expect(k.race.use("a", false)).toBeNull();
    expect(k.race.box("a", 1)).toBeString();             // la même boîte, tout de suite après
    expect(k.race.box("a", 2)).toBeNull();               // une autre boîte : oui
    expect(k.race.use("a", false)).toBeNull();
    k.clock.t += 2999;
    expect(k.race.box("a", 1)).toBeString();
    k.clock.t += 1;
    expect(k.race.box("a", 1)).toBeNull();               // 3 s après
    expect(k.log.priv).toHaveLength(5);                  // 3 objets, 2 mains vides
    expect(k.race.box("personne", 1)).toBeString();
  });

  test("use sans objet : « T'as rien dans les mains! »", () => {
    const k = started(["a", "b"]);
    expect(k.race.use("a", false)).toBe("T'as rien dans les mains!");
    expect(k.race.use("personne", false)).toBeString();
    expect(kevs(k)).toHaveLength(0);
    expect(k.log.priv).toHaveLength(0);
  });

  test("boulette : shot avec owner ; hit → gone (avec hit) puis hit et toast, un même tir une seule fois", () => {
    const k = started(["a", "b"]);
    toBox(k, "a", 1);
    give(k, "a", 1, "meatball");
    const me = k.race.selfState("a")!, from = k.log.msgs.length;
    expect(k.race.use("a", false)).toBeNull();
    const ev = kevs(k, from);
    expect(ev).toHaveLength(1);
    const shot = shotOf(ev[0]);
    expect(shot).toMatchObject({ kind: "meatball", owner: "a", at: k.clock.t });
    expect(shot.x).toBeCloseTo(me.x, 1); expect(shot.y).toBeCloseTo(me.y, 1); expect(shot.a).toBeCloseTo(me.a, 2);   // devant
    expect(k.log.priv.at(-1)).toEqual({ id: "a", m: { t: "kitem", item: null } });
    // Mauvais objet, objet inconnu, spectateur, tir inconnu : ignorés.
    const n0 = k.log.msgs.length;
    k.race.hit("b", { item: "sprout", shot: shot.id });
    k.race.hit("b", { item: "banane" as ItemKind, shot: shot.id });
    k.race.hit("personne", { item: "meatball", shot: shot.id });
    k.race.hit("b", { item: "meatball", shot: "nimporte" });
    k.race.hit("b", { item: "meatball", by: "a" });     // une boulette se valide par son tir
    expect(k.log.msgs.length).toBe(n0);
    k.race.hit("b", { item: "meatball", shot: shot.id });
    expect(k.log.msgs.slice(n0)).toEqual([
      { t: "kev", ev: { k: "gone", id: shot.id, hit: "b" } },
      { t: "kev", ev: { k: "hit", by: "a", to: "b", item: "meatball" } },
      { t: "toast", msg: "🧆 A a eu B!", quiet: ["a", "b"] },   // leur HUD le dit déjà : pas de toast chez eux
    ]);
    k.race.hit("b", { item: "meatball", shot: shot.id });   // un même tir ne compte qu'une fois
    k.race.hit("a", { item: "meatball", shot: shot.id });
    expect(k.log.msgs.length).toBe(n0 + 3);
    k.clock.t += SHOT.meatballMs + 100;                  // retiré : pas de deuxième gone en fin de vie
    k.race.tick();
    expect(kevs(k, n0 + 3)).toHaveLength(0);
    // Sa propre boulette (revenue d'un rebond) : ça compte aussi.
    give(k, "a", 2, "meatball");
    expect(k.race.use("a", false)).toBeNull();
    k.race.hit("a", { item: "meatball", shot: shotOf(kevs(k).at(-1)).id });
    expect(k.log.msgs.at(-1)).toEqual({ t: "toast", msg: "🧆 A a eu… A!", quiet: ["a"] });
  });

  test("tirs simulés au tic : sirop 3 m derrière, boulette vers l'arrière, gone en fin de vie, renvoyés à la reconnexion", () => {
    const k = started(["a", "b"]);
    toBox(k, "a", 1);
    give(k, "a", 1, "syrup");
    const me = k.race.selfState("a")!, from = k.log.msgs.length;
    expect(k.race.use("a", false)).toBeNull();
    const syrup = shotOf(kevs(k, from)[0]);
    expect(syrup).toMatchObject({ kind: "syrup", owner: "a" });
    const dx = syrup.x - me.x, dy = syrup.y - me.y;
    expect(dx * Math.cos(me.a) + dy * Math.sin(me.a)).toBeCloseTo(-3, 1);   // 3 m derrière, dans l'axe
    expect(Math.hypot(dx, dy)).toBeCloseTo(3, 1);
    k.clock.t += 3000;
    give(k, "a", 1, "meatball");
    expect(k.race.use("a", true)).toBeNull();
    const ball = shotOf(kevs(k, from).at(-1));
    expect(ball.kind).toBe("meatball");
    expect(Math.cos(ball.a - me.a)).toBeCloseTo(-1, 3);                     // vers l'arrière
    expect(k.race.welcome("b")).toEqual(expect.arrayContaining([{ t: "kev", ev: { k: "shot", shot: syrup } }, { t: "kev", ev: { k: "shot", shot: ball } }]));
    // Tics de 50 ms (en retard sur les 33 ms prévues) jusqu'après la fin de vie du sirop.
    const gone = new Map<string, number>();
    while (k.clock.t < syrup.at + SHOT.syrupMs + 500) {
      k.clock.t += 50;
      const n = k.log.msgs.length;
      k.race.tick();
      for (const e of kevs(k, n)) if (e.k === "gone") { expect(e.hit).toBeUndefined(); expect(gone.has(e.id)).toBe(false); gone.set(e.id, k.clock.t); }
    }
    expect([...gone.keys()].sort()).toEqual([ball.id, syrup.id].sort());
    expect(gone.get(ball.id)! - ball.at).toBeLessThanOrEqual(SHOT.meatballMs + 50);
    expect(gone.get(syrup.id)! - syrup.at).toBeGreaterThanOrEqual(SHOT.syrupMs);
    expect(gone.get(syrup.id)! - syrup.at).toBeLessThanOrEqual(SHOT.syrupMs + 50);
    expect(k.race.welcome("b").some((m) => m.t === "kev")).toBe(false);
    const n = k.log.msgs.length;
    k.race.hit("b", { item: "syrup", shot: syrup.id });  // disparu : ignoré
    expect(k.log.msgs.length).toBe(n);
  });

  test("tirs à pas fixe : la même boulette sous deux rythmes de tics a le même état au même instant simulé", () => {
    const run = (gap: (i: number) => number) => {
      const k = started(["a", "b"]);
      toBox(k, "a", 1);
      give(k, "a", 1, "meatball");
      k.clock.t += 50;
      const p = posAt(k.g, k.g.boxes[1]!.s);
      k.race.pos("a", { ...p, a: p.a + 0.5 });           // en biais : elle tape le mur
      expect(k.race.use("a", false)).toBeNull();
      const shot = shotOf(kevs(k).at(-1)), end = shot.at + 1500;
      for (let i = 0; k.clock.t < end; i++) { k.clock.t = Math.min(end, k.clock.t + gap(i)); k.race.tick(); }
      return k.race["shots"].get(shot.id)!;
    };
    const steady = run((i) => (i % 3 === 2 ? 34 : 33));    // Date.now() + setInterval(…, 33,3) : 33, 33, 34…
    const jittery = run((i) => [34, 33, 34, 34, 17, 50, 33, 8, 61][i % 9]!);
    expect(steady.sim.alive).toBe(true);
    expect(steady.sim.bounces).toBeGreaterThan(0);
    expect(jittery.t).toBe(steady.t);
    expect(jittery.sim).toEqual(steady.sim);
  });

  test("moutarde → to = exactement les karts devant ; chou → le kart juste devant, tout droit si premier", () => {
    const k = started(["a", "b", "c", "d"]);
    toBox(k, "a", 5);                                    // 2e rangée (mi-tour)
    forwardTo(k, "c", 300);
    toBox(k, "b", 1);                                    // 1re rangée ; d reste sur la grille
    expect(k.race.selfState("b")!.place).toBe(3);
    give(k, "b", 1, "mustard");
    let from = k.log.msgs.length;
    expect(k.race.use("b", false)).toBeNull();
    const ev = kevs(k, from);
    expect(ev).toHaveLength(1);
    if (ev[0]!.k !== "mustard") throw new Error("moutarde attendue");
    expect(ev[0]!.from).toBe("b");
    expect([...ev[0]!.to].sort()).toEqual(["a", "c"]);
    // Ceux qui l'ont reçue s'en disent touchés : une fois chacun ; d (derrière) ne peut pas.
    from = k.log.msgs.length;
    k.race.hit("c", { item: "mustard", by: "b" });
    k.race.hit("c", { item: "mustard", by: "b" });
    k.race.hit("d", { item: "mustard", by: "b" });
    k.race.hit("a", { item: "pie", by: "b" });           // b n'a pas lancé de tourtière
    k.race.hit("a", { item: "mustard", by: "personne" });
    expect(k.log.msgs.slice(from)).toEqual([
      { t: "kev", ev: { k: "hit", by: "b", to: "c", item: "mustard" } },
      { t: "toast", msg: "🌭 B a eu C!", quiet: ["b", "c"] },
    ]);
    give(k, "b", 2, "sprout");
    from = k.log.msgs.length;
    expect(k.race.use("b", false)).toBeNull();
    expect(shotOf(kevs(k, from)[0])).toMatchObject({ kind: "sprout", owner: "b", target: "c" });
    // Gardé jusqu'à passer premier : personne devant, le chou part tout droit.
    give(k, "b", 3, "sprout");
    forwardTo(k, "b", k.g.boxes[5]!.s + 40);
    expect(k.race.selfState("b")!.place).toBe(1);
    from = k.log.msgs.length;
    expect(k.race.use("b", false)).toBeNull();
    const free = shotOf(kevs(k, from).find((e) => e.k === "shot"));
    expect(free.kind).toBe("sprout");
    expect(free.target).toBeUndefined();
  });

  test("tourtière → to = le meneur ; pas de deuxième pendant le vol ; trio de piments ; les arrivés ne sont plus visés", () => {
    const k = started(["a", "b", "c"], { laps: 1 });
    forwardTo(k, "a", 600);
    forwardTo(k, "c", 300);
    toBox(k, "b", 1);
    give(k, "b", 1, "pie");
    let from = k.log.msgs.length;
    expect(k.race.use("b", false)).toBeNull();
    const land = k.clock.t + SHOT.pieMs;
    expect(kevs(k, from)).toEqual([{ k: "pie", from: "b", to: "a", land }]);
    // Pendant le vol, le tirage qui donnerait la tourtière donne le trio de piments.
    const pie = rollFor(3, 3, "pie");
    k.rng.fn = () => pie;
    expect(k.race.box("b", 2)).toBeNull();
    expect(k.log.priv.at(-1)).toEqual({ id: "b", m: { t: "kitem", item: "chili3", n: 3 } });
    expect(k.race.use("b", false)).toBeNull();
    expect(k.log.priv.at(-1)!.m).toEqual({ t: "kitem", item: "chili3", n: 2 });
    expect(k.race.welcome("b")).toContainEqual({ t: "kitem", item: "chili3", n: 2 });
    expect(k.race.use("b", false)).toBeNull();
    expect(k.log.priv.at(-1)!.m).toEqual({ t: "kitem", item: "chili3", n: 1 });
    expect(k.race.use("b", false)).toBeNull();
    expect(k.log.priv.at(-1)!.m).toEqual({ t: "kitem", item: null });
    expect(k.race.use("b", false)).toBe("T'as rien dans les mains!");
    expect(kevs(k, from)).toHaveLength(1);               // les piments : effet local, rien de diffusé
    // Elle tombe : seul le meneur visé peut s'en dire touché, une fois.
    k.clock.t = land;
    from = k.log.msgs.length;
    k.race.hit("c", { item: "pie", by: "b" });
    k.race.hit("a", { item: "pie", by: "b" });
    k.race.hit("a", { item: "pie", by: "b" });
    expect(k.log.msgs.slice(from)).toEqual([
      { t: "kev", ev: { k: "hit", by: "b", to: "a", item: "pie" } },
      { t: "toast", msg: "🥧 B a eu A!", quiet: ["b", "a"] },
    ]);
    expect(k.race.box("b", 3)).toBeNull();               // posée : la tourtière est de nouveau possible
    expect(k.log.priv.at(-1)!.m).toEqual({ t: "kitem", item: "pie" });
    k.rng.fn = seeded(7);
    // a passe la ligne : la tourtière va au meneur encore en course.
    drive(k, ["a"], () => k.log.finishes.length > 0);
    expect(k.log.finishes.map((f) => f.id)).toEqual(["a"]);
    from = k.log.msgs.length;
    expect(k.race.use("b", false)).toBeNull();
    expect(kevs(k, from)).toEqual([{ k: "pie", from: "b", to: "c", land: k.clock.t + SHOT.pieMs }]);
    expect(k.race.box("a", 1)).toBeString();             // arrivé : plus d'objets
  });

  test("piment, laitue, sucre : effets locaux ; un coup de sucre compte une fois par kart", () => {
    const k = started(["a", "b"]);
    toBox(k, "a", 5);
    toBox(k, "b", 1);
    const from = k.log.msgs.length;
    give(k, "a", 5, "lettuce"); expect(k.race.use("a", false)).toBeNull();
    give(k, "a", 6, "chili"); expect(k.race.use("a", false)).toBeNull();
    give(k, "b", 1, "sugar"); expect(k.race.use("b", false)).toBeNull();
    expect(kevs(k, from)).toHaveLength(0);
    k.race.hit("b", { item: "sugar", by: "b" });         // pas soi-même
    k.race.hit("a", { item: "sugar", by: "b" });
    k.race.hit("a", { item: "sugar", by: "b" });
    k.race.hit("b", { item: "sugar", by: "a" });         // a n'a pas de sucre
    expect(k.log.msgs.slice(from)).toEqual([
      { t: "kev", ev: { k: "hit", by: "b", to: "a", item: "sugar" } },
      { t: "toast", msg: "🍬 B a eu A!", quiet: ["b", "a"] },
    ]);
  });
  /* ----- Bots ----- */

  /** Course avec bots (7 bots + les humains), au feu vert, grille fixée. */
  function withBots(ids: string[], data: Partial<QData> = {}) {
    const k = setup(ids, data);
    readyAll(k, ids);
    k.clock.t = k.race.publicState().go;
    k.race.tick();
    return k;
  }
  type Priv = { racers: Map<string, { item: ItemKind | null; n: number; fx: number; x: number; y: number; a: number }>; bots: Map<string, { item: ItemKind | null; useAt: number; k: { shield: boolean; starUntil: number } }> };
  const priv = (k: Setup) => k.race as unknown as Priv;
  const tickFor = (k: Setup, ms: number, step = 1000 / 30) => { for (const end = k.clock.t + ms; k.clock.t < end;) { k.clock.t = Math.min(end, k.clock.t + step); k.race.tick(); } };

  test("course de 1 tour, 7 bots et 1 humain immobile : les 7 bots arrivent, la course continue jusqu'à l'arrivée de l'humain", () => {
    const k = withBots(["a"], { laps: 1 });
    expect(k.race.publicState().order).toHaveLength(8);
    let t = 0;
    for (; t < 150_000 && k.race.publicState().finished.length < 7; t += 1000 / 30) tickFor(k, 1000 / 30);
    const st = k.race.publicState();
    expect(st.finished.map((f) => f.place)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(st.finished.every((f) => st.entries[f.id]!.bot)).toBe(true);
    expect(t).toBeLessThan(150_000);
    expect(k.log.finishes).toHaveLength(0);              // un bot n'est pas un joueur
    expect(st.endAt).toBeNull(); expect(k.log.ends).toBe(0);
    tickFor(k, 40_000);                                  // l'humain n'a pas bougé : pas de fin
    expect(k.race.publicState().endAt).toBeNull(); expect(k.log.ends).toBe(0);
    drive(k, ["a"], () => k.log.ends > 0);
    expect(k.log.finishes.map((f) => f.id)).toEqual(["a"]);
    expect(k.log.ends).toBe(1);
    expect(k.race.publicState().finished).toHaveLength(8);
    expect(k.race.publicState().finished.at(-1)!.id).toBe("a");
  });

  test("un tir qui touche un bot : gone avec hit, hit, toast, le bot tourne sur lui-même", () => {
    const k = withBots(["a"]);
    priv(k).racers.get("a")!.item = "meatball"; priv(k).racers.get("a")!.n = 1;
    const from = k.log.msgs.length;
    expect(k.race.use("a", false)).toBeNull();
    const shot = shotOf(kevs(k, from)[0]);
    let hit: KartEvent | undefined;
    for (let i = 0; i < 12 && !hit; i++) { tickFor(k, 1000 / 30); hit = kevs(k, from).find((e) => e.k === "gone"); }
    if (hit?.k !== "gone") throw new Error("gone attendu");
    expect(hit.id).toBe(shot.id);
    const bot = hit.hit!;
    expect(k.race.publicState().entries[bot]!.bot).toBeString();
    expect(kevs(k, from)).toContainEqual({ k: "hit", by: "a", to: bot, item: "meatball" });
    expect(k.log.msgs).toContainEqual({ t: "toast", msg: `🧆 A a eu ${BOT_NAMES[k.race.publicState().entries[bot]!.pilot]}!`, quiet: ["a"] });
    expect(k.race.selfState(bot)!.fx & FX.SPIN).toBe(FX.SPIN);
    expect(kevs(k, from).filter((e) => e.k === "gone")).toHaveLength(1);
    tickFor(k, 1000);
    expect(kevs(k, from).filter((e) => e.k === "hit")).toHaveLength(1);   // une seule fois
  });

  test("la boulette d'un bot ne le touche pas au départ (pas encore éloignée de lui), elle part vers l'avant s'il y a un kart à moins de 40 m", () => {
    const k = withBots(["a"]);
    const bot = k.race.publicState().order[2]!;           // 3e case : des karts juste devant
    priv(k).racers.get(bot)!.item = "meatball"; priv(k).racers.get(bot)!.n = 1;
    priv(k).bots.get(bot)!.useAt = 0;
    const from = k.log.msgs.length;
    tickFor(k, 1000 / 30);
    const shot = shotOf(kevs(k, from).find((e) => e.k === "shot"));
    expect(shot.owner).toBe(bot);
    expect(Math.cos(shot.a - priv(k).racers.get(bot)!.a)).toBeGreaterThan(0.9);   // vers l'avant
    expect(priv(k).racers.get(bot)!.item).toBeNull();
    tickFor(k, 500);
    expect(kevs(k, from).filter((e) => e.k === "hit" && e.to === bot)).toHaveLength(0);
    expect(k.race.selfState(bot)!.fx & FX.SPIN).toBe(0);
  });

  test("R32 : le chou de Bruxelles chercheur d'un bot ne le touche jamais ; sa boulette, si, une fois qu'elle s'est éloignée de lui", () => {
    for (const kind of ["sprout", "meatball"] as const) {
      const k = withBots(["a"]);
      const bot = k.race.publicState().order[2]!, r = priv(k).racers.get(bot)!;
      r.item = kind; r.n = 1;
      priv(k).bots.get(bot)!.useAt = 0;
      tickFor(k, 1000 / 30);
      const live = [...(k.race as unknown as { shots: Map<string, LiveShot> }).shots.values()].find((s) => s.shot.owner === bot)!;
      expect(live.armed).toBe(false);                       // partie de son nez : pas encore éloignée de lui
      const side = r.a + Math.PI / 2, from = k.log.msgs.length;   // vers le hors-piste, côté droit : personne là
      live.sim.x = r.x + Math.cos(side) * 10; live.sim.y = r.y + Math.sin(side) * 10; live.sim.a = side;   // s'éloigne de lui
      tickFor(k, 40);                                       // au moins un pas de tir (sparesOwner l'arme au serveur)
      expect(live.armed).toBe(kind === "meatball");
      live.sim.x = r.x; live.sim.y = r.y; live.sim.a = r.a;   // puis revient sur lui
      tickFor(k, 40);
      expect(kevs(k, from).filter((e) => e.k === "hit" && e.to === bot)).toHaveLength(kind === "sprout" ? 0 : 1);
    }
  });

  test("R30 : les bots se poussent entre eux et s'écartent d'un humain ; rien sur la grille avant le feu vert ; les arrivés ne poussent plus", () => {
    const k = setup(["a"]);
    readyAll(k, ["a"]);
    const { go } = k.race.publicState();
    k.clock.t = go - 1500;                                // grille fixée, feux allumés
    k.race.tick();
    const order = k.race.publicState().order, grid = order.map((id) => k.race.selfState(id)!);
    k.clock.t = go - 10;
    k.race.tick();
    expect(order.map((id) => k.race.selfState(id))).toEqual(grid);   // rien ne bouge avant le feu vert
    k.clock.t = go;
    k.race.tick();
    const p = priv(k), kOf = (id: string) => (p.bots.get(id) as unknown as { k: KartPhys }).k;
    // Deux bots l'un sur l'autre (0,6 m) : ils s'écartent, chacun de son côté.
    const b1 = kOf(order[0]!), b2 = kOf(order[1]!);
    Object.assign(b2, { x: b1.x + Math.cos(b1.a + Math.PI / 2) * 0.6, y: b1.y + Math.sin(b1.a + Math.PI / 2) * 0.6, a: b1.a, v: b1.v });
    tickFor(k, 100);
    expect(Math.hypot(b1.x - b2.x, b1.y - b2.y)).toBeGreaterThan(BUMP.r - 0.2);
    // Un bot qui arrive sur la dernière position d'un humain s'en écarte (l'humain, c'est son navigateur qui le pousse).
    const human = k.race.selfState("a")!, b3 = kOf(order[6]!);
    k.clock.t += 50;
    k.race.pos("a", { x: human.x, y: human.y, a: human.a, v: 0, fx: 0 });
    Object.assign(b3, { x: human.x + 0.5, y: human.y, v: 0 });
    tickFor(k, 50);
    expect(Math.hypot(b3.x - human.x, b3.y - human.y)).toBeGreaterThan(1);
    expect(k.race.selfState("a")!.x).toBe(human.x);       // le serveur ne déplace jamais un humain
    // Une position qui n'arrive plus (onglet fermé, réseau coupé) ne pousse plus personne : pas de mur invisible.
    tickFor(k, 400);
    const b4 = kOf(order[5]!);
    Object.assign(b4, { x: human.x - 0.5, y: human.y, v: 0 });
    tickFor(k, 40);
    expect(Math.hypot(b4.x - human.x, b4.y - human.y)).toBeLessThan(0.7);
    // Arrivé : il ne pousse plus non plus.
    k.clock.t += 50;
    k.race.pos("a", { x: human.x, y: human.y, a: human.a, v: 0, fx: 0 });
    k.race.tick();
    (p.racers.get("a") as unknown as { finishedAt?: number }).finishedAt = k.clock.t;
    Object.assign(b4, { x: human.x - 0.5, y: human.y, v: 0 });
    tickFor(k, 40);
    expect(Math.hypot(b4.x - human.x, b4.y - human.y)).toBeLessThan(0.7);
  });

  test("le rush de sucre fait tourner les bots qu'il bouscule : une fois par bot et par rush, jamais le kart au sucre, pas sans rush annoncé", () => {
    const k = withBots(["a"]);
    const order = k.race.publicState().order, bot = order[6]!, other = order[5]!;
    const hits = (from: number, to: string) => kevs(k, from).filter((e) => e.k === "hit" && e.to === to);
    const besideBot = (fx: number) => {                   // a se colle à 2,2 m du bot (plus loin que le « bump »)
      const b = k.race.selfState(bot)!, side = b.a + Math.PI / 2;
      k.clock.t += 200;
      k.race.pos("a", { x: b.x + Math.cos(side) * 2.2, y: b.y + Math.sin(side) * 2.2, a: b.a, v: 10, fx });
      k.race.tick();
    };
    // Un fx SUGAR sans rush annoncé (aucun sucre utilisé) : rien.
    let from = k.log.msgs.length;
    besideBot(FX.SUGAR);
    expect(hits(from, bot)).toHaveLength(0);
    expect(k.race.selfState(bot)!.fx & FX.SPIN).toBe(0);
    // a utilise son sucre : le bot qu'il frôle tourne, une seule fois pour ce rush.
    priv(k).racers.get("a")!.item = "sugar"; priv(k).racers.get("a")!.n = 1;
    priv(k).bots.get(bot)!.k.shield = false;
    expect(k.race.use("a", false)).toBeNull();
    from = k.log.msgs.length;
    besideBot(FX.SUGAR);
    expect(hits(from, bot)).toEqual([{ k: "hit", by: "a", to: bot, item: "sugar" }]);
    expect(k.race.selfState(bot)!.fx & FX.SPIN).toBe(FX.SPIN);
    besideBot(FX.SUGAR);
    tickFor(k, 300);
    expect(hits(from, bot)).toHaveLength(1);
    // Un bot au sucre fait tourner un autre bot qu'il frôle, jamais lui-même.
    const sweet = priv(k).racers.get(other)!;
    sweet.item = "sugar"; sweet.n = 1; priv(k).bots.get(other)!.useAt = 0;
    tickFor(k, 70);                                       // il s'en sert, puis son fx suit au pas de bot suivant
    expect(sweet.item).toBeNull();
    expect(sweet.fx & FX.SUGAR).toBe(FX.SUGAR);
    const victim = order[4]!, vk = (priv(k).bots.get(victim) as unknown as { k: KartPhys }).k, sk = (priv(k).bots.get(other) as unknown as { k: KartPhys }).k;
    vk.shield = false;
    Object.assign(vk, { x: sk.x + Math.cos(sk.a + Math.PI / 2) * 2.2, y: sk.y + Math.sin(sk.a + Math.PI / 2) * 2.2, a: sk.a, v: sk.v });
    from = k.log.msgs.length;
    tickFor(k, 1000 / 30);
    expect(hits(from, victim)).toEqual([{ k: "hit", by: other, to: victim, item: "sugar" }]);
    expect(k.log.msgs.slice(from).some((m) => m.t === "toast")).toBe(false);   // entre bots : le fil de Matt suffit, pas de toast
    expect(hits(from, other)).toHaveLength(0);
    expect(k.race.selfState(other)!.fx & FX.SPIN).toBe(0);
  });

  test("un bot ramasse une boîte (rien en privé), puis s'en sert 2 à 6 s plus tard", () => {
    const k = withBots(["a"]);
    const since = new Map<string, number>(), used: number[] = [];   // bot → heure où il a reçu (ou fini de se servir)
    for (let i = 0; i < 1800 && used.length < 3; i++) {
      const before = new Map([...priv(k).racers].map(([id, r]) => [id, { item: r.item, n: r.n }]));
      tickFor(k, 1000 / 30);
      for (const [id, r] of priv(k).racers) {
        if (id === "a") continue;
        const was = before.get(id)!;
        if (!was.item && r.item) { since.set(id, k.clock.t); expect(priv(k).bots.get(id)!.item).toBe(r.item); }
        else if (was.item && (r.item !== was.item || r.n < was.n)) { used.push(k.clock.t - since.get(id)!); since.set(id, k.clock.t); }
      }
    }
    const got = since;
    expect(got.size).toBeGreaterThan(0);
    expect(used.length).toBeGreaterThan(0);
    for (const d of used) { expect(d).toBeGreaterThanOrEqual(2000); expect(d).toBeLessThan(6100); }
    expect(k.log.priv.filter((p) => p.id.startsWith("bot:"))).toHaveLength(0);
  });

  test("une tourtière qui tombe sur un bot meneur le fait tourner, côté serveur, à l'atterrissage", () => {
    const k = withBots(["a"]);
    const leader = k.race.publicState().order[0]!;
    priv(k).bots.get(leader)!.k.shield = false;
    priv(k).racers.get("a")!.item = "pie"; priv(k).racers.get("a")!.n = 1;
    const from = k.log.msgs.length;
    expect(k.race.use("a", false)).toBeNull();
    const ev = kevs(k, from)[0]!;
    if (ev.k !== "pie") throw new Error("tourtière attendue");
    expect(ev.to).toBe(leader);
    tickFor(k, ev.land - k.clock.t - 40);
    expect(kevs(k, from).some((e) => e.k === "hit")).toBe(false);
    tickFor(k, 80);
    expect(kevs(k, from)).toContainEqual({ k: "hit", by: "a", to: leader, item: "pie" });
    expect(k.race.selfState(leader)!.fx & FX.SPIN).toBe(FX.SPIN);
    tickFor(k, 500);
    expect(kevs(k, from).filter((e) => e.k === "hit")).toHaveLength(1);
  });
});

describe("la caméra derrière le kart (fonctions pures)", () => {
  const W = 1280, H = 720;
  const kart = { x: 30, y: -12, a: 0.7 };
  const cam = chaseCam(kart, W, H);
  const fwd = (c: typeof cam, d: number, right = 0) =>
    [c.x + Math.cos(c.a) * d - Math.sin(c.a) * right, c.y + Math.sin(c.a) * d + Math.cos(c.a) * right] as const;

  test("un point 20 m devant la caméra, centré : au milieu de l'écran, sous l'horizon", () => {
    const p = toScreen(cam, ...fwd(cam, 20))!;
    expect(p).not.toBeNull();
    expect(p.sx).toBeCloseTo(W / 2, 3);
    expect(p.sy).toBeGreaterThan(cam.horizon);
    expect(p.depth).toBeCloseTo(20, 6);
  });
  test("plus loin : plus petit et plus près de l'horizon", () => {
    const near = toScreen(cam, ...fwd(cam, 20))!, far = toScreen(cam, ...fwd(cam, 60))!;
    expect(far.scale).toBeLessThan(near.scale);
    expect(far.sy).toBeLessThan(near.sy);
    expect(far.sy).toBeGreaterThan(cam.horizon);
  });
  test("un point derrière la caméra (ou collé dessus) : null", () => {
    expect(toScreen(cam, ...fwd(cam, -5))).toBeNull();
    expect(toScreen(cam, ...fwd(cam, 0.01))).toBeNull();
  });
  test("la ligne juste sous l'horizon est plus loin que celle du bas de l'écran", () => {
    const dist = (r: { x0: number; y0: number; x1: number; y1: number }) => Math.hypot((r.x0 + r.x1) / 2 - cam.x, (r.y0 + r.y1) / 2 - cam.y);
    const top = rowToWorld(cam, cam.horizon + 1)!, bottom = rowToWorld(cam, cam.h2 - 1)!;
    expect(dist(top)).toBeGreaterThan(dist(bottom));
    expect(rowToWorld(cam, cam.horizon)).toBeNull();
    // les bouts de la ligne retombent sur les bords de l'écran
    const l = toScreen(cam, bottom.x0, bottom.y0)!, r = toScreen(cam, bottom.x1, bottom.y1)!;
    expect(l.sx).toBeCloseTo(0, 3); expect(r.sx).toBeCloseTo(W, 3); expect(l.sy).toBeCloseTo(cam.h2 - 1, 3);
  });
  test("sens : un point à droite du pilote est à droite de l'écran (a = 0 et a = π/2)", () => {
    for (const a of [0, Math.PI / 2]) {
      const k = { x: 0, y: 0, a }, c = chaseCam(k, W, H);
      // 20 m devant le kart, 5 m à sa droite : droite = (−sin a, cos a)
      const p = toScreen(c, k.x + Math.cos(a) * 20 - Math.sin(a) * 5, k.y + Math.sin(a) * 20 + Math.cos(a) * 5)!;
      expect(p.sx).toBeGreaterThan(W / 2);
      const q = toScreen(c, k.x + Math.cos(a) * 20 + Math.sin(a) * 5, k.y + Math.sin(a) * 20 - Math.cos(a) * 5)!;
      expect(q.sx).toBeLessThan(W / 2);
    }
  });
  test("le kart suivi est dans le tiers du bas, environ un cinquième de la largeur", () => {
    const p = toScreen(cam, kart.x, kart.y)!;
    expect(p.sx).toBeCloseTo(W / 2, 3);
    expect(p.sy).toBeGreaterThan((H * 2) / 3); expect(p.sy).toBeLessThan(H);
    expect(1.8 * p.scale).toBeGreaterThan(W / 6); expect(1.8 * p.scale).toBeLessThan(W / 4);
  });
  test("viewOf : 0 de dos, 2 vers la droite de l'écran, 4 de face, 6 vers la gauche, bouclage à ±π", () => {
    expect(viewOf(0, 0)).toBe(0);
    expect(viewOf(0, Math.PI / 2)).toBe(2);
    expect(viewOf(0, Math.PI)).toBe(4);
    expect(viewOf(0, -Math.PI)).toBe(4);
    expect(viewOf(0, -Math.PI / 2)).toBe(6);
    expect(viewOf(1, 1 + Math.PI / 4)).toBe(1);
    expect(viewOf(1, 1 - Math.PI / 4)).toBe(7);
    expect(viewOf(Math.PI - 0.1, -Math.PI + 0.1)).toBe(0);   // de part et d'autre de ±π : même direction
    expect(viewOf(-Math.PI + 0.1, Math.PI - 0.1)).toBe(0);
    expect(viewOf(0.3, 0.3 + 4 * Math.PI)).toBe(0);
    expect(viewOf(0, Math.PI / 8 - 0.01)).toBe(0); expect(viewOf(0, Math.PI / 8 + 0.01)).toBe(1);
  });
});

describe("les illustrations du Grand Prix (/kart-art/:file)", () => {
  test("accepte les 8 pilotes et le logo, en .png", () => {
    for (const f of ["poutine", "hotdog", "pizza", "taco", "sushi", "croissant", "beigne", "brocoli", "logo"]) expect(isKartArt(`${f}.png`)).toBe(true);
  });
  test("refuse les chemins qui sortent du dossier", () => {
    for (const f of ["../poutine.png", "..%2Fpoutine.png", "../../src/server.ts", "art/poutine.png", "/poutine.png", "poutine.png/..", "..\\poutine.png"]) expect(isKartArt(f)).toBe(false);
  });
  test("refuse les autres extensions et les autres noms", () => {
    for (const f of ["poutine.jpg", "poutine.png.exe", "poutine.PNG", "poutine", "logo.svg", "steak.png", "poutinex.png", "xpoutine.png", "", ".png"]) expect(isKartArt(f)).toBe(false);
  });
});

describe("le client de course (fonctions pures)", () => {
  const snap = (id: string, x: number, y: number, a = 0, more: Partial<KartSnap> = {}): KartSnap => ({ id, x, y, a, v: 20, lap: 1, place: 1, fx: 0, ...more });
  test("pushSnap : ordre chronologique, au plus 10 instantanés, un vieux en retard est rangé à sa place", () => {
    const buf: Snapshot[] = [];
    for (let i = 0; i < 14; i++) pushSnap(buf, { at: 1000 + i * 66, k: [] });
    expect(buf.length).toBe(10);
    expect(buf[0]!.at).toBe(1000 + 4 * 66);
    pushSnap(buf, { at: 1000 + 9.5 * 66, k: [] });
    expect(buf.map((b) => b.at)).toEqual([...buf.map((b) => b.at)].sort((a, b) => a - b));
    expect(buf.length).toBe(10);
  });
  test("interpolation entre deux instantanés, angle par le plus court chemin, vitesse de rotation", () => {
    const buf: Snapshot[] = [];
    pushSnap(buf, { at: 1000, k: [snap("a", 0, 0, 3.1)] });
    pushSnap(buf, { at: 1100, k: [snap("a", 10, 4, -3.1)] });
    const m = interpolate(buf, 1050).get("a")!;
    expect(m.x).toBeCloseTo(5, 6); expect(m.y).toBeCloseTo(2, 6);
    expect(Math.cos(m.a)).toBeCloseTo(-1, 3);                          // ±π, pas 0
    expect(m.w).toBeCloseTo((2 * Math.PI - 6.2) / 0.1, 3);              // +0,083 rad en 100 ms
  });
  test("interpolation : avant le premier instantané on le garde ; après le dernier on extrapole au plus 150 ms", () => {
    const buf: Snapshot[] = [];
    pushSnap(buf, { at: 1000, k: [snap("a", 0, 0)] });
    pushSnap(buf, { at: 1066, k: [snap("a", 2, 0), snap("b", 50, 0)] });
    expect(interpolate(buf, 900).get("a")!.x).toBe(0);
    expect(interpolate(buf, 1033).get("b")!.x).toBe(50);              // seulement dans le plus récent
    expect(interpolate(buf, 1066 + 100).get("a")!.x).toBeCloseTo(2 + 20 * 0.1, 6);
    expect(interpolate(buf, 1066 + 1000).get("a")!.x).toBeCloseTo(2 + 20 * 0.15, 6);
    expect(interpolate([], 1000).size).toBe(0);
  });
  test("un tir me touche : rayon SHOT.hitRadius, un tir paré passe à travers ; le mien seulement une fois éloigné de moi (R32)", () => {
    const g = trackGeom("cafeteria"), p = pointAt(g, 50);
    const live = liveShot({ id: "s1", kind: "meatball", owner: "b", x: p.x, y: p.y, a: p.a, at: 0 }, g);
    const none = new Set<string>();
    expect(shotHitsMe(live, { x: p.x + SHOT.hitRadius - 0.1, y: p.y }, "a", none)).toBe(true);
    expect(shotHitsMe(live, { x: p.x + SHOT.hitRadius + 0.1, y: p.y }, "a", none)).toBe(false);
    expect(shotHitsMe(live, p, "a", new Set(["s1"]))).toBe(false);
    const mine = liveShot({ id: "s2", kind: "meatball", owner: "a", x: p.x, y: p.y, a: p.a, at: 0 }, g);
    mine.sim.age = 5000;                                   // vieille, mais jamais éloignée de moi : pas d'heure de grâce
    expect(shotHitsMe(mine, p, "a", none)).toBe(false);
    const behind = { x: p.x - Math.cos(p.a) * 6, y: p.y - Math.sin(p.a) * 6 };
    expect(shotHitsMe(mine, behind, "a", none)).toBe(false);   // 6 m devant moi, elle s'éloigne : maintenant armée
    expect(shotHitsMe(mine, p, "a", none)).toBe(true);
    // Loin DERRIÈRE moi en me fonçant dessus (partie d'une position en retard) : pas armée pour autant.
    const late = liveShot({ id: "s4", kind: "meatball", owner: "a", x: p.x, y: p.y, a: p.a, at: 0 }, g);
    const ahead = { x: p.x + Math.cos(p.a) * 6, y: p.y + Math.sin(p.a) * 6 };
    expect(shotHitsMe(late, ahead, "a", none)).toBe(false);
    expect(shotHitsMe(late, p, "a", none)).toBe(false);
    // Le sirop : armé dès que je m'en suis éloigné ; si je recule dedans ensuite, il me colle.
    const syrup = liveShot({ id: "s5", kind: "syrup", owner: "a", x: p.x, y: p.y, a: p.a, at: 0 }, g);
    expect(shotHitsMe(syrup, p, "a", none)).toBe(false);
    expect(shotHitsMe(syrup, ahead, "a", none)).toBe(false);
    expect(shotHitsMe(syrup, p, "a", none)).toBe(true);
  });
  test("mon chou de Bruxelles chercheur ne me touche jamais, même éloigné puis revenu (il vise un rival que je vois en retard)", () => {
    const g = trackGeom("cafeteria"), p = pointAt(g, 50);
    const mine = liveShot({ id: "s3", kind: "sprout", owner: "a", target: "b", x: p.x, y: p.y, a: p.a, at: 0 }, g);
    expect(shotHitsMe(mine, { x: p.x - 10, y: p.y }, "a", new Set())).toBe(false);
    expect(shotHitsMe(mine, p, "a", new Set())).toBe(false);
    expect(shotHitsMe(mine, p, "b", new Set())).toBe(true);
  });
  test("R32 : ma boulette ne me touche jamais quand je file, même partie d'une position que le serveur avait reçue en retard", () => {
    const g = trackGeom("cafeteria"), none = new Set<string>();
    // Je roule sur la ligne centrale (la grande ligne droite du départ) et j'appuie à T = 0 (heure serveur). Le serveur
    // la fait partir de ma dernière position acceptée (vieille de `a` ms) à l'heure L (latence aller) ; je la reçois à 2L.
    for (const v of [28, 39.2, 42, 46]) for (const L of [0, 20, 50, 80, 120]) for (const a of [0, 50, 100]) {
      const at = (t: number) => pointAt(g, 10 + (v * t) / 1000), spawn = at(-a);
      const live = liveShot({ id: "s", kind: "meatball", owner: "me", x: spawn.x, y: spawn.y, a: spawn.a, at: L }, g);
      let hit = false, closest = Infinity;
      for (let now = 2 * L; now < 2600 && !hit; now += 1000 / 60) {   // assez longtemps pour qu'elle me dépasse
        const me = at(now);
        advanceShot(live, now, g, () => undefined, () => {
          closest = Math.min(closest, Math.hypot(live.sim.x - me.x, live.sim.y - me.y));
          return (hit = shotHitsMe(live, me, "me", none));
        });
      }
      expect({ v, L, a, hit }).toEqual({ v, L, a, hit: false });
      expect(live.armed).toBe(true);                        // elle m'a dépassé, puis s'est éloignée devant
      expect(closest).toBeLessThan(OWN_CLEAR);              // elle me frôle (la piste tourne un peu : pas toujours en plein centre)
      if (v === 42 && L === 50 && a === 50) expect(closest).toBeLessThan(SHOT.hitRadius);   // le cas de la revue : en plein dedans
    }
  });
  test("R32 : ma boulette lancée vers l'arrière, qui revient d'un rebond après s'être éloignée, me touche", () => {
    const g = trackGeom("cafeteria"), c = pointAt(g, 60), none = new Set<string>();
    const back = c.a + Math.PI / 2;                          // arrêté de travers : l'arrière vers le mur
    const live = liveShot({ id: "s", kind: "meatball", owner: "me", x: c.x, y: c.y, a: back, at: 0 }, g);
    let hit = false, far = 0;
    for (let now = 0; now < 2000 && !hit; now += 1000 / 60) {
      advanceShot(live, now, g, () => undefined, () => {
        far = Math.max(far, Math.hypot(live.sim.x - c.x, live.sim.y - c.y));
        return (hit = shotHitsMe(live, c, "me", none));
      });
    }
    expect(far).toBeGreaterThan(OWN_CLEAR);
    expect(live.sim.bounces).toBe(1);
    expect(hit).toBe(true);
  });
  test("bousculé par un kart au sucre à moins de 2 m (une fois par kart, jamais par soi-même)", () => {
    const me = { x: 0, y: 0 };
    const karts = [snap("me", 0, 0, 0, { fx: FX.SUGAR }), snap("far", 2.5, 0, 0, { fx: FX.SUGAR }), snap("plain", 1, 0), snap("sweet", 0, 1.5, 0, { fx: FX.SUGAR | FX.BOOST })];
    expect(sugarBump(karts, me, "me", new Set())).toBe("sweet");
    expect(sugarBump(karts, me, "me", new Set(["sweet"]))).toBeNull();
  });
  test("reprise en pleine course : tour du serveur, prochain point de passage d'après la position ; sur la grille : comme au départ", () => {
    const g = trackGeom("cafeteria"), step = (st: ReturnType<typeof startLap>, from: number, to: number) => {
      for (let s = from; s <= to; s += 5) st = advanceLap(st, ((s % g.len) + g.len) % g.len, g, 3);
      return st;
    };
    const grid = resumeLap(1, g.len - 10, g, 3);
    expect(grid).toEqual(advanceLap(startLap(), g.len - 10, g, 3));
    expect(step(grid, g.len - 10, g.len + 20).lap).toBe(1);             // franchir la ligne au départ ne compte pas, même après 40 s sur la grille
    const mid = resumeLap(2, g.len * 0.3, g, 3);
    expect(mid).toEqual({ lap: 2, next: 3, s: g.len * 0.3 });
    expect(step(mid, g.len * 0.3, g.len + 10).lap).toBe(3);             // la ligne franchie : tour suivant
    const late = resumeLap(2, g.len - 10, g, 3);                         // fin du 2e tour : la ligne compte
    expect(step(late, g.len - 10, g.len + 20).lap).toBe(3);
    expect(lapShown({ lap: 4, next: 1, s: 0 }, 3)).toBe(3);
    expect(lapShown({ lap: 0, next: 1, s: -6 }, 3)).toBe(1);
  });
  test("place affichée : « 1er », « 3e », sur le total", () => {
    expect(placeLabel(1, 8)).toEqual({ big: "1er", of: "/8" });
    expect(placeLabel(3, 12)).toEqual({ big: "3e", of: "/12" });
  });
  test("feux : rien au garage, prêts, 3, 2, 1 (le départ canon tombe dans le « 1 »), PARTEZ une seconde", () => {
    const go = 30_000;
    expect(lights(go - 4001, go)).toBeNull();
    expect(lights(go - 4000, go)).toBe(0);
    expect(lights(go - 3000, go)).toBe(3); expect(lights(go - 1001, go)).toBe(2);
    expect(lights(go - 600, go)).toBe(1); expect(lights(go - 1, go)).toBe(1);
    expect(lights(go, go)).toBe("go"); expect(lights(go + 999, go)).toBe("go");
    expect(lights(go + 1000, go)).toBeNull();
  });
  test("touches : flèches, WASD (position physique), Espace ou Maj pour déraper, X, E ou Ctrl pour l'objet", () => {
    expect(["ArrowUp", "KeyW", "ArrowDown", "KeyS", "ArrowLeft", "KeyA", "ArrowRight", "KeyD"].map(keyAction)).toEqual(["up", "up", "down", "down", "left", "left", "right", "right"]);
    expect(["Space", "ShiftLeft", "ShiftRight"].map(keyAction)).toEqual(["drift", "drift", "drift"]);
    expect(["KeyX", "KeyE", "ControlLeft", "ControlRight"].map(keyAction)).toEqual(["use", "use", "use", "use"]);
    expect(keyAction("KeyQ")).toBeNull(); expect(keyAction("Enter")).toBeNull();
  });
  test("raccourcis du navigateur : avec Cmd, Alt, ou Ctrl + une autre touche, la touche passe au navigateur ; Ctrl seul reste l'objet", () => {
    const ev = (code: string, mods: Partial<Record<"metaKey" | "altKey" | "ctrlKey", boolean>> = {}, type = "keydown") => ({ type, code, metaKey: false, altKey: false, ctrlKey: false, ...mods });
    expect(gameKey(ev("ArrowUp"))).toBe("up");
    expect(gameKey(ev("KeyX"))).toBe("use");
    expect(gameKey(ev("KeyW", { ctrlKey: true }))).toBeNull();       // Ctrl+W : fermer l'onglet
    expect(gameKey(ev("KeyR", { ctrlKey: true }))).toBeNull();
    expect(gameKey(ev("KeyD", { metaKey: true }))).toBeNull();       // Cmd+D
    expect(gameKey(ev("ArrowLeft", { altKey: true }))).toBeNull();   // Alt+← : page précédente
    expect(gameKey(ev("Space", { metaKey: true }))).toBeNull();
    expect(gameKey(ev("ControlLeft", { ctrlKey: true }))).toBe("use");
    expect(gameKey(ev("ControlRight", { ctrlKey: true }))).toBe("use");
    expect(gameKey(ev("KeyQ"))).toBeNull();
    // Relâcher une touche compte toujours (sinon ↑ resterait enfoncée si on la lâche en tenant Ctrl).
    expect(gameKey(ev("ArrowUp", { ctrlKey: true }, "keyup"))).toBe("up");
    expect(gameKey(ev("KeyA", { metaKey: true }, "keyup"))).toBe("left");
  });
  test("caméra du spectateur : le meneur encore en course ; tout le monde arrivé : le premier", () => {
    const k = [snap("a", 0, 0, 0, { place: 1, fx: FX.DONE }), snap("b", 0, 0, 0, { place: 3 }), snap("c", 0, 0, 0, { place: 2 })];
    expect(leaderToWatch(k)!.id).toBe("c");
    expect(leaderToWatch(k.map((x) => ({ ...x, fx: FX.DONE })))!.id).toBe("a");
    expect(leaderToWatch([])).toBeNull();
  });
  test("roulette d'objet : 1,5 s qui défile, puis l'objet reçu", () => {
    const seen = new Set<string>();
    for (let t = 0; t < ROULETTE_MS; t += 20) { const r = roulette("pie", 1000, 1000 + t); expect(r.done).toBe(false); seen.add(r.emoji); }
    expect(seen.size).toBeGreaterThan(4);
    expect(ROULETTE_MS).toBe(1500);
    expect(roulette("pie", 1000, 1000 + ROULETTE_MS)).toEqual({ emoji: "🥧", done: true });
  });
});

describe("le client de course : décor, tactile, moteur, envois", () => {
  test("nearFade : pâlit entre NEAR_FADE et NEAR_GONE m, retire plus près, sans jamais modifier les sprites reçus", () => {
    const cam = chaseCam({ x: 0, y: 0, a: 0 }, 1280, 720);
    const alphas: number[] = [];
    const at = (depth: number) => ({ x: cam.x + depth, y: 0, size: 4, draw: (c: CanvasRenderingContext2D) => { alphas.push(c.globalAlpha); } });
    const decor = [at(10), at(3.25), at(1)];          // le décor : construit une fois, repassé à chaque image
    const draws = decor.map((d) => d.draw);
    const f = (3.25 - NEAR_GONE) / (NEAR_FADE - NEAR_GONE);
    for (let frame = 0; frame < 3; frame++) {
      const out = nearFade(decor, cam);
      expect(out.length).toBe(2);
      alphas.length = 0;
      for (const sp of out) sp.draw({ globalAlpha: 1 } as CanvasRenderingContext2D, 40, 0);
      expect(alphas[0]).toBe(1);
      expect(alphas[1]).toBeCloseTo(f, 9);            // pâli une fois, pas f², f³… d'une image à l'autre
    }
    expect(decor.map((d) => d.draw)).toEqual(draws);
  });

  test("driveInput : au tactile l'accélérateur reste enfoncé, le patinage le relâche, clavier et boutons s'additionnent", () => {
    const none: Input = { up: false, down: false, left: false, right: false, drift: false }, off = { left: false, right: false, drift: false };
    expect(driveInput(none, off, false, 0, 0).up).toBe(false);
    expect(driveInput(none, off, true, 0, 0).up).toBe(true);
    expect(driveInput({ ...none, up: true }, off, false, 500, 800).up).toBe(false);
    expect(driveInput({ ...none, down: true }, { ...off, left: true }, true, 0, 0)).toEqual({ up: true, down: true, left: true, right: false, drift: false });
  });

  const me = { id: "me", name: "Moi", emoji: "🦊", color: "#C2255C", avatarId: null } as Player;
  const q = { id: "q1", type: "kart", prompt: "GP", data: { track: "cafeteria", laps: 1, bots: false }, timeLimit: 240 } as unknown as Question;
  const GO = 1_000_000;
  const state = {
    phase: "question", deadline: GO + 240_000,
    kart: { track: "cafeteria", laps: 1, go: GO, entries: { me: { pilot: "poutine", kart: "lunch", ready: true } }, order: ["me"], finished: [], endAt: null, final: null },
  } as unknown as PublicState;
  // La boucle du client sans canvas : seulement la logique (montage, feu vert, pilotage), à 60 images/s.
  const run = (c: RaceClient, from: number, to: number) => {
    for (let t = from; t <= to; t += 1000 / 60) (c as unknown as { logic(n: number, t: number, dt: number, kp: unknown): void }).logic(t, t, 1 / 60, state.kart);
  };
  const kartOf = (c: RaceClient) => (c as unknown as { kart: KartPhys | null; stallUntil: number });

  test("au tactile (écran tactile détecté), le kart part au feu vert sans toucher un bouton, sans patinage", () => {
    const c = new RaceClient({ q, me, offset: { current: 0 }, send: () => true });
    c.setTouch(true);
    c.update(state, false);
    run(c, GO - 2500, GO - 20);
    expect(kartOf(c).kart!.v).toBe(0);              // sur la grille pendant les feux
    run(c, GO, GO + 1000);
    expect(kartOf(c).kart!.v).toBeGreaterThan(5);
    expect(kartOf(c).stallUntil).toBeLessThanOrEqual(GO);
  });

  test("R31 : en course, « Fin de la course dans N s » tant que endAt est fixé ; rien avant, ni une fois arrivé", () => {
    expect(endCountdown(null, 5000)).toBeNull();
    expect(endCountdown(17_300, 5000)).toBe(13);
    expect(endCountdown(17_300, 17_000)).toBe(1);
    expect(endCountdown(17_300, 19_000)).toBe(0);
    const c = new RaceClient({ q, me, offset: { current: 0 }, send: () => true });
    c.setTouch(true);
    c.update(state, false);
    run(c, GO - 2500, GO + 1000);
    const huds: Hud[] = [], pub = c as unknown as { onHud: (h: Hud) => void; publish(now: number): void };
    pub.onHud = (h) => huds.push(h);
    pub.publish(GO + 1000);
    expect(huds.at(-1)!.endIn).toBeNull();          // personne n'est arrivé
    c.update({ ...state, kart: { ...state.kart!, endAt: GO + 31_000 } } as PublicState, false);
    pub.publish(GO + 1000);
    expect(huds.at(-1)!.endIn).toBe(30);
    pub.publish(GO + 30_100);
    expect(huds.at(-1)!.endIn).toBe(1);
    c.message({ t: "kev", ev: { k: "finish", id: "me", place: 2 } });
    pub.publish(GO + 30_200);
    expect(huds.at(-1)!.endIn).toBeNull();          // arrivé : il ne court plus contre la montre
  });

  test("R30 : mon kart est poussé hors d'un kart affiché (interpolé) trop près, après le feu vert seulement", () => {
    const c = new RaceClient({ q, me, offset: { current: 0 }, send: () => true });
    c.setTouch(true);
    c.update(state, false);
    const g = trackGeom("cafeteria"), slot = gridSlot(g, 0), ahead = { x: slot.x + Math.cos(slot.a) * 1.7, y: slot.y + Math.sin(slot.a) * 1.7 };
    c.message({ t: "karts", at: GO - 3000, k: [{ id: "x", x: ahead.x, y: ahead.y, a: slot.a, v: 0, lap: 1, place: 1, fx: 0 }] });
    run(c, GO - 2500, GO - 20);
    const k = kartOf(c).kart!;
    expect(k.x).toBeCloseTo(slot.x, 6); expect(k.y).toBeCloseTo(slot.y, 6);   // sur la grille : rien
    let closest = Infinity;
    for (let t = GO; t <= GO + 600; t += 1000 / 60) {
      run(c, t, t);
      closest = Math.min(closest, Math.hypot(k.x - ahead.x, k.y - ahead.y));
    }
    expect(closest).toBeGreaterThan(BUMP.r - 0.25);           // sans bump, il roulait à travers (0 m)
    expect(closest).toBeLessThan(BUMP.r);
  });

  test("à l'arrivée, mon kart roule sur son erre jusqu'à l'arrêt (pas figé sur la ligne), sans plus envoyer de position", () => {
    const sent: ClientMsg[] = [];
    const c = new RaceClient({ q, me, offset: { current: 0 }, send: (m) => sent.push(m) });
    c.setTouch(true);
    c.update(state, false);
    run(c, GO - 2500, GO + 2000);
    const k = kartOf(c).kart!, v0 = k.v, p0 = { x: k.x, y: k.y }, kpos = () => sent.filter((m) => m.t === "kpos").length;
    expect(v0).toBeGreaterThan(15);
    c.message({ t: "kev", ev: { k: "finish", id: "me", place: 1 } });
    const n = kpos();
    run(c, GO + 2000 + 1000 / 60, GO + 2500);
    expect(Math.hypot(k.x - p0.x, k.y - p0.y)).toBeGreaterThan(3);   // il avance encore
    expect(k.v).toBeLessThan(v0); expect(k.v).toBeGreaterThan(0);
    run(c, GO + 2500, GO + 5500);
    expect(k.v).toBe(0);                                               // arrêté pendant le « 🏁 1er! »
    expect(kpos()).toBe(n);                                            // plus rien n'est envoyé après l'arrivée
  });

  test("au clavier, sans toucher l'accélérateur, le kart reste sur la grille", () => {
    const c = new RaceClient({ q, me, offset: { current: 0 }, send: () => true });
    c.update(state, false);
    run(c, GO - 2500, GO + 1000);
    expect(kartOf(c).kart!.v).toBe(0);
  });

  test("l'écran de course démonté puis remonté en pleine course (profil ouvert, puis fermé) retrouve son client et l'objet en main", () => {
    const make = () => new RaceClient({ q, me, offset: { current: 0 }, send: () => true });
    const held = (c: RaceClient) => (c as unknown as { item: ItemKind | null; itemN: number });
    const a = raceClientFor("q1:1000", make);
    a.setTouch(true);
    a.update(state, false);
    run(a, GO - 2500, GO + 1000);
    a.message({ t: "kitem", item: "chili3", n: 3 });   // reçu avant le démontage : le serveur ne le renverra pas
    const b = raceClientFor("q1:1000", make);           // remontage : même question, même départ
    expect(b).toBe(a);
    expect(held(b)).toMatchObject({ item: "chili3", itemN: 3 });
    expect(kartOf(b).kart!.v).toBeGreaterThan(5);
    const c = raceClientFor("q1:2000", make);           // la même question rejouée plus tard : un client neuf
    expect(c).not.toBe(a);
    expect(held(c).item).toBeNull();
  });

  function fakeAudio() {
    type N = { kind: string; started: boolean; stopped: number | null };
    const made: N[] = [];
    const param = () => ({ value: 0, setTargetAtTime() {}, cancelScheduledValues() {} });
    const node = (kind: string) => {
      const n = { kind, started: false, stopped: null as number | null, frequency: param(), Q: param(), gain: param(), type: "", connect: (x: unknown) => x, start() { n.started = true; }, stop(t: number) { n.stopped = t; } };
      made.push(n);
      return n;
    };
    const ctx = { currentTime: 0, destination: {}, createOscillator: () => node("osc"), createGain: () => node("gain"), createBiquadFilter: () => node("filter") };
    return { ctx: ctx as unknown as AudioContext, oscs: () => made.filter((n) => n.kind === "osc") };
  }

  test("le moteur s'arrête pour vrai (oscillateurs stoppés) à l'arrivée, son coupé ou onglet caché, et repart ensuite", () => {
    const a = fakeAudio();
    let sound = true, hidden = false;
    const e = createEngine({ ctx: () => a.ctx, soundOn: () => sound, hidden: () => hidden });
    const live = () => a.oscs().filter((o) => o.started && o.stopped === null).length;
    e.set(20, false, true);
    expect(live()).toBe(2);
    e.set(20, false, false);                         // course finie : pas de nœuds à volume nul qui tournent
    expect(live()).toBe(0);
    e.set(20, false, true);
    expect(live()).toBe(2);
    hidden = true; e.set(20, false, true);
    expect(live()).toBe(0);
    hidden = false; e.set(20, false, true);
    expect(live()).toBe(2);
    sound = false; e.set(20, false, true);
    expect(live()).toBe(0);
    e.stop();
    expect(a.oscs().length).toBe(6);
  });

  test("toasts du Grand Prix : un coup qui me concerne ne s'affiche pas chez moi (mon HUD le dit) ; ailleurs et chez Matt, oui", () => {
    const m: Extract<ServerMsg, { t: "toast" }> = { t: "toast", msg: "🧆 A a eu B!", quiet: ["a", "b"] };
    expect(showsToast(m, "a")).toBe(false);
    expect(showsToast(m, "b")).toBe(false);
    expect(showsToast(m, "c")).toBe(true);
    expect(showsToast(m, undefined)).toBe(true);         // l'écran de Matt
    expect(showsToast({ t: "toast", msg: "🏁 A gagne le Grand Prix!" }, "a")).toBe(true);
  });

  test("wsSend : socket fermé, rien ne part et pas de toast ; ouvert, le message part en JSON", () => {
    const sent: string[] = [];
    const ws = (readyState: number) => ({ readyState, send: (d: string) => sent.push(d) }) as unknown as WebSocket;
    const m: ClientMsg = { t: "kpos", qid: "q1", x: 1, y: 2, a: 0, v: 3, fx: 0 };
    expect(wsSend(null, m)).toBe(false);
    expect(wsSend(ws(WebSocket.CONNECTING), m)).toBe(false);
    expect(wsSend(ws(WebSocket.CLOSED), m)).toBe(false);
    expect(sent).toEqual([]);
    expect(wsSend(ws(WebSocket.OPEN), m)).toBe(true);
    expect(JSON.parse(sent[0]!)).toEqual(m);
  });
});

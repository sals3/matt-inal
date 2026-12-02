import { describe, expect, test } from "bun:test";
import { gridSlot, pointAt, project, surface, trackGeom, wallDist } from "./kart/track";
import { FX, KARTS, kartFx, newKart, startBoost, stepKart, type Input, type KartPhys } from "./kart/physics";
import { advanceLap, isFinished, kartLaps, kartWindowMs, progress, rankIds, raceFraction, startLap, type LapState } from "./kart/rules";
import { SHOT, initShot, itemTier, rollItem, stepShot } from "./kart/items";
import type { KartId, Shot } from "./shared";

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

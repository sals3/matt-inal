import { describe, expect, test } from "bun:test";
import { gridSlot, pointAt, project, surface, trackGeom } from "./kart/track";
import { FX, KARTS, kartFx, newKart, startBoost, stepKart, type Input, type KartPhys } from "./kart/physics";
import type { KartId } from "./shared";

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

import { describe, expect, test } from "bun:test";
import { gridSlot, pointAt, project, surface, trackGeom } from "./kart/track";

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

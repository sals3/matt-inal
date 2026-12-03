import { describe, expect, test } from "bun:test";
import { authorBonus, closestStep, hintsAt, scoreQuestion, speedBonus, validAnswer } from "./scoring";
import { fuzzyMatch, mondayOf, upcomingWeekdays, type Question } from "./shared";

const q = (over: Partial<Question>): Question => ({
  id: "q1", type: "mc", prompt: "?", emoji: "", imageId: null, timeLimit: 20,
  speedBonus: true, doublePoints: false, data: { choices: ["a", "b", "c", "d"], correct: 1 }, ...over,
});

describe("bonus vitesse", () => {
  test("plafonné à 200 et nul à la fin", () => {
    expect(speedBonus(0, 20000)).toBe(200);
    expect(speedBonus(10000, 20000)).toBe(100);
    expect(speedBonus(25000, 20000)).toBe(0);
  });
});

describe("choix multiple", () => {
  test("bonne réponse + vitesse, mauvaise réponse = 0", () => {
    const r = scoreQuestion(q({}), [
      { playerId: "a", value: 1, at: 0 },
      { playerId: "b", value: 2, at: 0 },
    ]);
    expect(r.points).toEqual({ a: 1300, b: 0 });
    expect(r.counts).toEqual([0, 1, 1, 0]);
    expect(r.correct).toEqual([1]);
    expect(r.nobody).toBe(false);
  });
  test("points doubles", () => {
    const r = scoreQuestion(q({ doublePoints: true, speedBonus: false }), [{ playerId: "a", value: 1, at: 5000 }]);
    expect(r.points.a).toBe(2200);
  });
  test("personne ne trouve : Matt marque", () => {
    const r = scoreQuestion(q({}), [{ playerId: "a", value: 0, at: 0 }]);
    expect(r.nobody).toBe(true);
  });
});

describe("majorité l'emporte", () => {
  test("égalité : les deux choix majoritaires gagnent", () => {
    const r = scoreQuestion(q({ type: "majority", data: { choices: ["a", "b", "c"] } }), [
      { playerId: "a", value: 0, at: 20000 },
      { playerId: "b", value: 1, at: 20000 },
      { playerId: "c", value: 2, at: 20000 },
      { playerId: "d", value: 0, at: 20000 },
      { playerId: "e", value: 1, at: 20000 },
    ]);
    expect(r.correct).toEqual([0, 1]);
    expect(r.points).toEqual({ a: 1100, b: 1100, c: 0, d: 1100, e: 1100 });
  });
});

describe("le plus proche", () => {
  const cq = q({ type: "closest", speedBonus: false, data: { answer: 3, min: 0, max: 8 } });
  test("paliers et minimum garanti pour le plus proche", () => {
    const r = scoreQuestion(cq, [
      { playerId: "exact", value: 3, at: 0 },
      { playerId: "un", value: 4, at: 0 },
      { playerId: "deux", value: 1, at: 0 },
      { playerId: "loin", value: 8, at: 0 },
    ]);
    expect(r.points).toEqual({ exact: 1100, un: 700, deux: 400, loin: 0 });
    expect(r.answer).toBe(3);
  });
  test("si personne n'est exact, le plus proche reçoit au moins 500", () => {
    const r = scoreQuestion(q({ type: "closest", speedBonus: false, data: { answer: 100, min: 0, max: 300 } }), [
      { playerId: "a", value: 160, at: 0 },
      { playerId: "b", value: 250, at: 0 },
    ]);
    expect(r.points.a).toBe(600);
    expect(r.points.b).toBe(0);
  });
  test("tolérance proportionnelle à l'étendue", () => {
    expect(closestStep(0, 8)).toBe(1);
    expect(closestStep(0, 300)).toBe(15);
  });
  test("une estimation hors bornes est ramenée dans l'intervalle", () => {
    expect(validAnswer(cq, 99)).toBe(8);
    expect(validAnswer(cq, "abc")).toBeUndefined();
  });
});

describe("mercredi musical", () => {
  const mq = q({
    type: "music", timeLimit: 60, speedBonus: false,
    data: { title: "Ode à la joie", alts: ["Hymne à la joie"], artist: "Ludwig van Beethoven", year: 1824, hints: ["a", "b", "c"] },
  });
  test("orthographe approximative acceptée", () => {
    expect(fuzzyMatch("ode a la joi", ["Ode à la joie"]).ok).toBe(true);
    expect(fuzzyMatch("bethoven", ["Ludwig van Beethoven"]).ok).toBe(true);
    expect(fuzzyMatch("la macarena", ["Ode à la joie"]).ok).toBe(false);
  });
  test("titre 70 %, artiste 30 %, année +200", () => {
    const r = scoreQuestion(mq, [
      { playerId: "tout", value: { title: "Hymne à la joie", artist: "Beethoven", year: 1830 }, at: 1000 },
      { playerId: "titre", value: { title: "ode a la joie", artist: "", year: null }, at: 1000 },
    ]);
    expect(r.points.tout).toBe(1300);
    expect(r.points.titre).toBe(800);
  });
  test("chaque indice débloqué enlève 150 pts", () => {
    expect(hintsAt(mq, 14000)).toBe(0);
    expect(hintsAt(mq, 15000)).toBe(1);
    expect(hintsAt(mq, 46000)).toBe(3);
    const r = scoreQuestion(mq, [{ playerId: "a", value: { title: "Ode à la joie", artist: "Beethoven", year: null }, at: 31000 }]);
    expect(r.points.a).toBe(800);
  });
});

describe("mode 100 % cerveau", () => {
  test("quitter l'onglet : pas de bonus vitesse ni de prime, mais la bonne réponse compte", () => {
    const r = scoreQuestion(q({}), [
      { playerId: "cerveau", value: 1, at: 0 },
      { playerId: "robot", value: 1, at: 0, away: true },
    ]);
    expect(r.points).toEqual({ cerveau: 1300, robot: 1000 });
    expect(r.away).toEqual(["robot"]);
    expect(r.detail.robot).toContain("🤖");
  });
  test("mode strict : quitter l'onglet donne 0", () => {
    const r = scoreQuestion(q({ data: { choices: ["a", "b"], correct: 1, strict: true } }), [{ playerId: "robot", value: 1, at: 0, away: true }]);
    expect(r.points.robot).toBe(0);
    expect(r.nobody).toBe(true);
  });
});

describe("power-ups", () => {
  test("🍄 double ou rien : ×2 si bonne réponse, −300 sinon", () => {
    const r = scoreQuestion(q({ speedBonus: false }), [
      { playerId: "ok", value: 1, at: 0, double: true },
      { playerId: "ko", value: 0, at: 0, double: true },
    ]);
    expect(r.points).toEqual({ ok: 2200, ko: -300 });
  });
  test("⏸️ gel : le bonus vitesse reste au maximum pendant 10 s", () => {
    const r = scoreQuestion(q({}), [
      { playerId: "gel", value: 1, at: 10_000, freeze: true },
      { playerId: "normal", value: 1, at: 10_000 },
    ]);
    expect(r.points).toEqual({ gel: 1300, normal: 1200 });
  });
  test("💙 carapace : plus de bonus vitesse ; 👑 couronne : bonus divisé par deux", () => {
    const r = scoreQuestion(q({}), [
      { playerId: "touche", value: 1, at: 0, shelled: true },
      { playerId: "roi", value: 1, at: 0, crowned: true },
    ]);
    expect(r.points).toEqual({ touche: 1100, roi: 1200 });
  });
  test("question de l'équipe bien dosée : 300 pts à l'auteur", () => {
    expect(authorBonus({ a: 1000, b: 0, c: 1000, d: 0 })).toEqual({ bonus: 300, rate: 0.5 });
    expect(authorBonus({ a: 1000, b: 1000, c: 1000 }).bonus).toBe(0);
    expect(authorBonus({ a: 0 }).bonus).toBe(0);
  });
});

describe("jeux télé", () => {
  test("💀 mort subite : ×1,5 si bonne réponse, −300 sinon", () => {
    const r = scoreQuestion(q({ speedBonus: false, data: { choices: ["a", "b", "c", "d"], correct: 1, sudden: true } }), [
      { playerId: "ok", value: 1, at: 0 },
      { playerId: "ko", value: 0, at: 0 },
    ]);
    expect(r.points).toEqual({ ok: 1650, ko: -300 });
  });
  test("🎰 question à enjeu : 500 + la mise si bonne réponse, −la mise sinon, mise plafonnée à 1 000", () => {
    const r = scoreQuestion(q({ data: { choices: ["a", "b", "c", "d"], correct: 1, stake: true } }), [
      { playerId: "audace", value: 1, at: 0, stake: 5000 },
      { playerId: "prudent", value: 1, at: 0 },
      { playerId: "perdu", value: 2, at: 0, stake: 400 },
    ]);
    expect(r.points).toEqual({ audace: 1500, prudent: 500, perdu: -400 });
  });
});

describe("semaines", () => {
  test("le lundi de la semaine", () => {
    expect(mondayOf("2026-10-29")).toBe("2026-10-26");
    expect(mondayOf("2026-10-26")).toBe("2026-10-26");
    expect(mondayOf("2026-11-01")).toBe("2026-10-26");
  });
});

describe("dates", () => {
  test("seulement des jours de semaine", () => {
    const days = upcomingWeekdays(6, new Date("2026-10-30T15:00:00Z"));
    expect(days).toEqual(["2026-10-30", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"]);
  });
});

const kq = (o: Partial<Question> = {}): Question => ({ id: "k", type: "kart", prompt: "", emoji: "", imageId: null, timeLimit: 180, speedBonus: false, doublePoints: false, data: { track: "cafeteria", laps: 3 }, ...o });
test("kart : podium entre humains, part de 700 pour les autres", () => {
  const r = scoreQuestion(kq(), [
    { playerId: "b", value: { finish: true, time: 130_000, prog: 1 }, at: 160_000 },
    { playerId: "a", value: { finish: true, time: 120_000, prog: 1 }, at: 150_000 },
    { playerId: "c", value: { finish: false, prog: 0.5 }, at: 170_000 },
  ]);
  expect(r.points).toEqual({ a: 1300, b: 1200, c: 450 });
  expect(r.detail.a).toStartWith("🏁 1er en 2:00"); expect(r.detail.c).toStartWith("🏎️ 50 % de la course");
});
test("kart : bonus vitesse depuis le feu vert, points doubles", () => {
  const r = scoreQuestion(kq({ speedBonus: true, doublePoints: true }), [{ playerId: "a", value: { finish: true, time: 78_000, prog: 1 }, at: 102_000 }]);
  expect(r.points.a).toBe((1000 + 100 + 200) * 2 + 100 * 2); // 78 s sur une fenêtre de 156 s → 100
});

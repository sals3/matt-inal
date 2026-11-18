import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { unlinkSync } from "node:fs";
import { openStore, Store } from "./db";
import type { Question } from "./shared";

const DAY = "2026-11-18";
const q = (prompt: string): Question =>
  ({ id: "", type: "mc", prompt, emoji: "", imageId: null, timeLimit: 20, speedBonus: true, doublePoints: false, data: { choices: ["A", "B"], correct: 0 } }) as Question;

test("quiz bonus : plusieurs quiz le même jour, chacun dans son créneau", () => {
  const store = openStore(":memory:", DAY);
  const matin = store.saveQuiz(DAY, 0, "Quiz du matin", "ready", [q("Matin?")]);
  const bonus = store.saveQuiz(DAY, 1, "Bonus de l'aprèm", "ready", [q("Bonus?"), q("Encore?")]);
  expect(bonus.id).not.toBe(matin.id);
  expect(store.quizByDay(DAY)!.theme).toBe("Quiz du matin");
  expect(store.quizByDay(DAY, 1)!.questions).toHaveLength(2);
  expect(store.quizzes(DAY, DAY).map((x) => [x.slot, x.count])).toEqual([[0, 1], [1, 2]]);

  // Réenregistrer un créneau le met à jour sans toucher à l'autre.
  store.saveQuiz(DAY, 1, "Bonus modifié", "ready", [q("Bonus?")]);
  expect(store.quizByDay(DAY, 1)!.id).toBe(bonus.id);
  expect(store.quizByDay(DAY)!.questions).toHaveLength(1);

  // Le prochain quiz du jour : le matin, puis le bonus une fois le matin joué.
  expect(store.nextQuizOfDay(DAY)!.slot).toBe(0);
  store.setQuizStatus(matin.id, "played");
  expect(store.nextQuizOfDay(DAY)!.slot).toBe(1);
  store.setQuizStatus(bonus.id, "played");
  expect(store.nextQuizOfDay(DAY)!.slot).toBe(0);

  store.deleteQuiz(DAY, 1);
  expect(store.quizByDay(DAY, 1)).toBeNull();
  expect(store.quizByDay(DAY)).not.toBeNull();
});

test("migration : une ancienne base (un quiz par jour) garde ses quiz et accepte les bonus", () => {
  // Une base sur disque créée avec l'ancien schéma, puis rouverte par openStore (qui migre).
  const path = `/tmp/matt-inal-migration-${crypto.randomUUID()}.db`;
  const file = new Database(path, { create: true });
  file.exec(`
    create table quizzes (id text primary key, day text not null unique, theme text not null default '', status text not null default 'draft', updated_at integer not null);
    create table questions (
      id text primary key, quiz_id text not null references quizzes(id) on delete cascade,
      pos integer not null, type text not null, prompt text not null, emoji text not null default '',
      image_id text, data text not null, time_limit integer not null,
      speed_bonus integer not null default 1, double_points integer not null default 0
    );
    insert into quizzes values ('old', '${DAY}', 'Ancien', 'played', 1);
    insert into questions (id, quiz_id, pos, type, prompt, data, time_limit) values ('q1', 'old', 0, 'mc', 'Vieille question', '{"choices":["A","B"],"correct":0}', 20);
  `);
  file.close();

  const store: Store = openStore(path, DAY);
  try {
    const old = store.quizByDay(DAY)!;
    expect(old.id).toBe("old");
    expect(old.slot).toBe(0);
    expect(old.questions.map((x) => x.prompt)).toEqual(["Vieille question"]);
    store.saveQuiz(DAY, 1, "Bonus", "ready", [q("Nouveau?")]);
    expect(store.quizzes(DAY, DAY)).toHaveLength(2);
    // Les clés étrangères (cascade) fonctionnent toujours après la reconstruction.
    store.deleteQuiz(DAY, 0);
    expect(store.db.query("select count(*) as n from questions where quiz_id = 'old'").get()).toEqual({ n: 0 });
  } finally {
    store.db.close();
    for (const ext of ["", "-wal", "-shm"]) try { unlinkSync(path + ext); } catch {}
  }
});

test("Métronome : manquer un quiz bonus ne fait pas perdre le trophée des standups", () => {
  const MON = "2026-11-16";
  const store = openStore(":memory:", MON);
  const julie = store.createPlayer("Julie", "🐙", "#000").player;
  const kevin = store.createPlayer("Kevin", "🦀", "#000").player;
  const play = (day: string, slot: number, ids: string[]) => {
    const quiz = store.saveQuiz(day, slot, "", "ready", [q("?")]);
    const g = store.createGame(quiz.id, day);
    store.saveAnswers(g, quiz.questions[0]!.id, ids.map((playerId) => ({ playerId, value: 0, ms: 1000, points: 1000, away: false })));
    store.endGame(g);
  };
  play(MON, 0, [julie.id, kevin.id]);
  play("2026-11-17", 0, [julie.id, kevin.id]);
  play("2026-11-17", 1, [julie.id]);
  const metronome = store.trophies(MON).trophies.find((t) => t.id === "metronome")!;
  expect(metronome.winners.map((p) => p.name).sort()).toEqual(["Julie", "Kevin"]);
  expect(metronome.value).toBe("2 sur 2");
});

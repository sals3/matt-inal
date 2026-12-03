import { describe, expect, test } from "bun:test";
import { openStore } from "./db";
import { Game } from "./game";
import type { Player, Question, ServerMsg } from "./shared";

const DAY = "2026-11-18";
const kartQ = (): Question => ({ id: "", type: "kart", prompt: "Grand Prix", emoji: "🏎️", imageId: null, timeLimit: 180, speedBonus: true, doublePoints: false, data: { track: "cafeteria", laps: 3, bots: true } });
const julie: Player = { id: "julie", name: "Julie", emoji: "🙂", color: "#123456" };

function setup(count = 1) {
  const store = openStore(":memory:", DAY);
  const quiz = store.saveQuiz(DAY, 0, "Test", "ready", Array.from({ length: count }, kartQ));
  const msgs: ServerMsg[] = [];
  const game = new Game(store, (m) => msgs.push(m));
  game.join(julie);
  game.open(quiz.id);
  return { game, msgs };
}
/** Simule la fin de course (le rappel que KartRace appelle) : tous les humains arrivés, ou fin forcée 30 s après le premier. */
const endRace = (game: Game, why: "finished" | "grace" = "finished") => (game.kart as unknown as { o: { onEnd: (w: string) => void } }).o.onEnd(why);

describe("Grand Prix dans la partie", () => {

  test("R24 : après la dernière arrivée, la révélation attend 4 s (le chrono et « Révéler maintenant » passent avant)", async () => {
    const { game } = setup();
    game.next();
    expect(game.phase).toBe("question");
    endRace(game);
    await Bun.sleep(1500);
    expect(game.phase).toBe("question");   // l'ancien délai de 900 ms est dépassé
    await Bun.sleep(2300);
    expect(game.phase).toBe("question");   // 3,8 s : pas encore
    await Bun.sleep(500);
    expect(game.phase).toBe("reveal");
    game.close();
  }, 10_000);

  test("R31 : fin forcée (30 s après le premier arrivé) → révélation en 900 ms, sans le délai de 4 s", async () => {
    const { game } = setup();
    game.next();
    endRace(game, "grace");
    await Bun.sleep(700);
    expect(game.phase).toBe("question");
    await Bun.sleep(450);
    expect(game.phase).toBe("reveal");
    game.close();
  }, 10_000);

  test("« Révéler maintenant » passe avant le délai, et le minuteur d'arrivée est arrêté", async () => {
    const { game } = setup(2);
    game.next();
    endRace(game);
    expect(game.doReveal()).toBeNull();
    expect(game.phase).toBe("reveal");
    game.next();                           // question 2 : le minuteur de la 1re ne doit pas la révéler
    await Bun.sleep(4300);
    expect(game.phase).toBe("question");
    game.close();
  }, 10_000);

  test("le podium efface la course (state().kart est null)", () => {
    const { game } = setup();
    game.next();
    game.doReveal();
    expect(game.state().kart?.final).not.toBeNull();   // à la révélation, le classement final est encore là
    game.next();
    expect(game.phase).toBe("podium");
    expect(game.kart).toBeNull();
    expect(game.state().kart).toBeNull();
  });
});

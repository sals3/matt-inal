import { raceLevel } from "./race";
import { SCENES } from "./scenes";
import { TYPES, type Question } from "./shared";

const clean = (s: unknown, max: number) => String(s ?? "").trim().slice(0, max);

const TYPE_IDS = new Set(TYPES.map((t) => t.id));
export function cleanQuestion(raw: any, opts: { isPlayer: (id: string) => boolean; hasScene: (id: string) => boolean }): Question | null {
  if (!raw || !TYPE_IDS.has(raw.type)) return null;
  const d = raw.data ?? {};
  const strs = (a: unknown, n: number) => (Array.isArray(a) ? a.slice(0, n).map((s) => clean(s, 80)) : []);
  const num = (v: unknown, dflt: number) => (Number.isFinite(Number(v)) ? Number(v) : dflt);
  const data: Question["data"] = {};
  if (raw.type === "closest") Object.assign(data, { answer: num(d.answer, 0), min: num(d.min, 0), max: num(d.max, 10) });
  else if (raw.type === "hunt") {
    const clamp = (v: unknown, lo: number, hi: number, dflt: number) => Math.min(hi, Math.max(lo, num(v, dflt)));
    const scene = typeof d.scene === "string" && opts.hasScene(d.scene) ? d.scene : undefined;
    const spots = (Array.isArray(d.spots) ? d.spots : []).slice(0, 8)
      .map((s: any) => ({ label: clean(s?.label, 40), x: clamp(s?.x, 0, 1, 0.5), y: clamp(s?.y, 0, 1, 0.5), r: clamp(s?.r, 0.015, 0.2, 0.04) }))
      .filter((s: { label: string }) => s.label);
    Object.assign(data, { spots, ratio: scene ? SCENES[scene]!.ratio : clamp(d.ratio, 0.3, 3, 1.5), ...(scene ? { scene } : {}) });
  } else if (raw.type === "race") {
    Object.assign(data, { seed: Math.abs(Math.trunc(num(d.seed, 1))) % 2 ** 31, level: raceLevel(d.level) });
  } else if (raw.type === "kart") {
    Object.assign(data, { track: d.track === "cabane" ? "cabane" : "cafeteria", laps: Math.min(4, Math.max(1, Math.trunc(num(d.laps, 3)))), bots: d.bots !== false });
  } else if (raw.type === "music") {
    Object.assign(data, {
      title: clean(d.title, 120), artist: clean(d.artist, 120), alts: strs(d.alts, 10).filter(Boolean),
      year: Number.isInteger(Number(d.year)) && Number(d.year) > 0 ? Number(d.year) : null,
      hints: strs(d.hints, 3), mode: d.mode === "rec" ? "rec" : "live", style: clean(d.style, 40), audioId: d.audioId ? clean(d.audioId, 32) : null,
    });
  } else {
    const n = raw.type === "tf" ? 2 : 4;
    const choices = strs(d.choices, n);
    while (choices.length < n) choices.push("");
    Object.assign(data, { choices });
    if (raw.type !== "majority") data.correct = Math.min(n - 1, Math.max(0, Math.trunc(num(d.correct, 0))));
  }
  if (d.strict) data.strict = true;
  // Mort subite et question à enjeu : pas au Mercredi musical, et jamais les deux à la fois.
  if (!["music", "hunt", "race", "kart"].includes(raw.type)) {
    if (d.stake) data.stake = true;
    else if (d.sudden) data.sudden = true;
  }
  return {
    id: clean(raw.id, 32),
    type: raw.type,
    prompt: clean(raw.prompt, 300),
    emoji: clean(raw.emoji, 24),
    imageId: raw.imageId ? clean(raw.imageId, 32) : null,
    // Grand Prix : de 120 s (le minimum de l'éditeur ; une course ne tient pas en moins) à 240 s.
    timeLimit: Math.min(raw.type === "kart" ? 240 : 120, Math.max(raw.type === "kart" ? 120 : 5, Math.trunc(num(raw.timeLimit, 20)))),
    speedBonus: raw.speedBonus !== false,
    doublePoints: !!raw.doublePoints,
    data,
    authorId: raw.authorId && opts.isPlayer(String(raw.authorId)) ? String(raw.authorId) : null,
  };
}

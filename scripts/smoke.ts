// Partie complète de bout en bout contre un serveur LOCAL : Matt + 3 joueurs robots,
// stickers, sortie d'onglet, gravure de la Coupe. Ne jamais lancer contre la production
// (le test termine la saison en cours).
// Usage : ADMIN_PIN=… TEAM_CODE=MATIN bun scripts/smoke.ts   (base de données vierge recommandée)
import type { Performance, Player, PowerInventory, PublicState, Question, Season, ServerMsg, Submission, WeekDistribution, WeekTrophies } from "../src/shared";
import { addDays, dayStr } from "../src/shared";
import { gridSlot, pointAt, project, trackGeom } from "../src/kart/track";

const BASE = process.env.BASE ?? "http://localhost:3000";
const PIN = process.env.ADMIN_PIN ?? "1234";
const TEAM = process.env.TEAM_CODE ?? "MATIN";
if (!/^http:\/\/(localhost|127\.0\.0\.1)/.test(BASE)) { console.error("Ce test termine la saison : seulement contre un serveur local."); process.exit(1); }

async function call<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.json !== undefined) headers.set("content-type", "application/json");
  const res = await fetch(BASE + path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
  const data = await res.json();
  if (!res.ok) throw new Error(`${path} → ${res.status} ${JSON.stringify(data)}`);
  return data as T;
}
const assert = (ok: unknown, msg: string) => { if (!ok) { console.error("❌", msg); process.exit(1); } console.log("✓", msg); };

function client(query: string) {
  const ws = new WebSocket(`${BASE.replace(/^http/, "ws")}/ws?${query}`);
  let last: PublicState | null = null;
  const reacts: Extract<ServerMsg, { t: "react" }>[] = [];
  const powers: Extract<ServerMsg, { t: "power" }>[] = [];
  const errors: string[] = [];
  const helpMsgs: Extract<ServerMsg, { t: "help" }>[] = [];
  const taps: Extract<ServerMsg, { t: "tap" }>[] = [];
  const karts: Extract<ServerMsg, { t: "karts" }>[] = [];
  const waiters: { pred: (s: PublicState) => boolean; resolve: (s: PublicState) => void }[] = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data)) as ServerMsg;
    if (m.t === "error") errors.push(m.msg);
    if (m.t === "react") reacts.push(m);
    if (m.t === "power") powers.push(m);
    if (m.t === "help") helpMsgs.push(m);
    if (m.t === "tap") taps.push(m);
    if (m.t === "karts") { karts.push(m); if (karts.length > 400) karts.shift(); }
    if (m.t !== "state") return;
    last = m.s;
    for (const w of [...waiters]) if (w.pred(m.s)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m.s); }
  };
  const until = (pred: (s: PublicState) => boolean, ms = 8000) =>
    new Promise<PublicState>((resolve, reject) => {
      if (last && pred(last)) return resolve(last);
      waiters.push({ pred, resolve });
      setTimeout(() => reject(new Error("délai dépassé")), ms);
    });
  const open = new Promise((r) => (ws.onopen = r));
  return { ws, until, open, reacts, powers, errors, helpMsgs, taps, karts, send: (m: unknown) => ws.send(JSON.stringify(m)) };
}

const admin = (await call<{ token: string }>("/api/admin/login", { method: "POST", json: { pin: PIN } })).token;
const A = { "x-admin": admin };

const seasons0 = await call<Season[]>("/api/seasons", { headers: A });
assert(seasons0.filter((s) => s.status === "legacy").length === 2 && seasons0.some((s) => s.status === "open" && s.num === 3), "les saisons 1 et 2 attendent leur gravure, la saison 3 est ouverte");

const quiz = await call<{ id: string; questions: { id: string }[] }>(`/api/quizzes/${dayStr()}`, {
  method: "PUT", headers: A, json: {
    theme: "Test de fumée", status: "ready", questions: [
      { type: "zoom", prompt: "C'est quoi?", emoji: "🍩", timeLimit: 15, data: { choices: ["Beigne", "Bagel", "Bouée", "Pneu"], correct: 0 } },
      { type: "closest", prompt: "Combien de cafés?", emoji: "☕", timeLimit: 15, data: { answer: 3, min: 0, max: 8 } },
      { type: "music", prompt: "Devine la toune", timeLimit: 30, data: { title: "Ode à la joie", artist: "Beethoven", year: 1824, hints: ["Allemand", "Europe", "Neuvième"], strict: true } },
    ],
  },
});
assert(quiz.questions.length === 3, "Matt enregistre un quiz de 3 questions");

const names = ["Robot Julie", "Robot Kevin", "Robot Émilie"];
const bots: (ReturnType<typeof client> & { id: string; token: string })[] = [];
for (const name of names) {
  const r = await call<{ token: string; player: { id: string } }>("/api/join", { method: "POST", json: { teamCode: TEAM, name, emoji: "🤖", color: "#4655C8" } });
  bots.push({ ...client(`token=${r.token}`), id: r.player.id, token: r.token });
}
const [julie, kevin, emilie] = bots as [typeof bots[0], typeof bots[0], typeof bots[0]];
const P = (b: typeof julie) => ({ authorization: `Bearer ${b.token}` });
/** Position d'un choix : l'ordre est mélangé à chaque partie. */
const pick = (st: PublicState, label: string) => st.question!.data.choices!.indexOf(label);

// Pseudos uniques : pas de sosie du premier.
const refused = async (path: string, init: Parameters<typeof call>[1]) => { try { await call(path, init); return false; } catch (e) { return String(e).includes("409"); } };
assert(await refused("/api/join", { method: "POST", json: { teamCode: TEAM, name: "robot JULIE", emoji: "🤡", color: "#000" } }), "pseudo en double refusé à l'inscription (casse)");
assert(await refused("/api/join", { method: "POST", json: { teamCode: TEAM, name: "Rоbot Julie", emoji: "🤡", color: "#000" } }), "pseudo sosie refusé (o cyrillique)");
assert(await refused("/api/me", { method: "PATCH", headers: P(emilie), json: { name: "Robot Julié", emoji: "🤖", color: "#4655C8", avatarId: null } }), "renommer en pseudo pris : refusé");

// Code de récupération : on se reconnecte sur un « autre appareil ».
const { code } = await call<{ code: string }>("/api/me/recovery", { headers: P(kevin) });
const back = await call<{ player: Player; token: string }>("/api/recover", { method: "POST", json: { code: code.toUpperCase().replaceAll("-", " ") } });
assert(back.player.id === kevin.id && back.token === kevin.token, `code de récupération (${code.split("-").length} morceaux) : Kevin retrouve son compte`);

// Caricature et sticker téléversés par un joueur (un PNG 1×1).
const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
const media = await call<{ id: string }>("/api/media", { method: "POST", headers: { authorization: `Bearer ${kevin.token}`, "content-type": "image/png" }, body: png });
const me = await call<Player>("/api/me", { method: "PATCH", headers: { authorization: `Bearer ${kevin.token}` }, json: { name: "Robot Kevin", emoji: "🤖", color: "#4655C8", avatarId: media.id } });
assert(me.avatarId === media.id, "un joueur téléverse sa caricature");
const sticker = await call<{ id: string }>("/api/stickers", { method: "POST", headers: { authorization: `Bearer ${kevin.token}` }, json: { mediaId: media.id, name: "Face de Matt" } });

const host = client(`admin=${admin}`);
await Promise.all([host.open, ...bots.map((b) => b.open)]);
await host.until((s) => s.presence.length >= 3);
kevin.send({ t: "react", sticker: sticker.id, target: julie.id });
await Bun.sleep(300);
assert(host.reacts.some((r) => r.sticker === sticker.id && r.target === julie.id && r.playerId === kevin.id), "Kevin lance un sticker sur Julie, tout le monde le voit");

host.send({ t: "host", action: "open", quizId: quiz.id });
await host.until((s) => s.phase === "lobby");

// Q1 : zoom.
host.send({ t: "host", action: "next" });
let s = await julie.until((x) => x.phase === "question" && x.qIndex === 0);
assert(s.question?.data.correct === undefined, "la bonne réponse n'est pas envoyée aux joueurs avant la révélation");
julie.send({ t: "answer", qid: s.question!.id, value: pick(s, "Beigne") });
kevin.send({ t: "answer", qid: s.question!.id, value: pick(s, "Pneu") });
emilie.send({ t: "answer", qid: s.question!.id, value: pick(s, "Beigne") });
s = await host.until((x) => x.phase === "reveal" && x.qIndex === 0);
assert(s.reveal!.points[julie.id]! > 1100 && s.reveal!.points[kevin.id] === 0, "révélation automatique, bonne réponse + vitesse + prime cerveau");

// Q2 : Émilie quitte l'onglet avant de répondre.
host.send({ t: "host", action: "next" });
s = await emilie.until((x) => x.phase === "question" && x.qIndex === 1);
emilie.send({ t: "away" });
await host.until((x) => x.away.includes(emilie.id));
julie.send({ t: "answer", qid: s.question!.id, value: 5 });
kevin.send({ t: "answer", qid: s.question!.id, value: 3 });
emilie.send({ t: "answer", qid: s.question!.id, value: 2 });
s = await host.until((x) => x.phase === "reveal" && x.qIndex === 1);
assert(s.reveal!.away.includes(emilie.id) && s.reveal!.points[emilie.id] === 600, "🤖 sortie d'onglet : pas de bonus vitesse ni de prime cerveau (600 pts)");
assert(s.reveal!.points[kevin.id]! >= 1100, "le plus proche : réponse exacte récompensée");

// Q3 : Mercredi musical en mode cerveau strict.
host.send({ t: "host", action: "next" });
s = await julie.until((x) => x.phase === "question" && x.qIndex === 2);
assert(s.question!.data.title === undefined && s.question!.data.strict === true, "le titre est caché, le mode strict est annoncé");
julie.send({ t: "away" });
await host.until((x) => x.away.includes(julie.id));
julie.send({ t: "answer", qid: s.question!.id, value: { title: "Ode à la joie", artist: "Beethoven", year: 1824 } });
emilie.send({ t: "answer", qid: s.question!.id, value: { title: "ode a la joi", artist: "bethoven", year: 1820 } });
await host.until((x) => x.answered.length === 2);
host.send({ t: "host", action: "reveal" });
s = await host.until((x) => x.phase === "reveal" && x.qIndex === 2);
assert(s.reveal!.points[emilie.id] === 1300, "orthographe approximative acceptée + prime cerveau (1 300 pts)");
assert(s.reveal!.points[julie.id] === 0, "mode cerveau strict : Julie a quitté l'onglet, 0 point");

host.send({ t: "host", action: "next" });
s = await host.until((x) => x.phase === "podium");
console.log("   Podium :", Object.entries(s.totals).map(([id, p]) => `${s.players[id]?.name} ${p}`).join(" · "));
assert(Object.entries(s.totals).sort((a, b) => b[1] - a[1])[0]![0] === emilie.id, "Robot Émilie gagne la journée");
host.send({ t: "host", action: "close" });
await host.until((x) => x.phase === "idle");

// ---------- Deuxième partie : power-ups, question de l'équipe, applaudimètre ----------
const dist = await call<WeekDistribution>("/api/powers/redistribute", { method: "POST", headers: A });
const tierOf = (id: string) => dist.rows.find((r) => r.player.id === id)?.tier;
assert(tierOf(emilie.id) === "crown" && tierOf(kevin.id) === "last" && tierOf(julie.id) === "middle", "boîtes à items : couronne pour Émilie (1re), carapace pour Kevin (dernier)");
const invK = await call<PowerInventory>("/api/powers", { headers: P(kevin) });
assert(["fifty", "freeze", "double", "shell"].every((k) => invK.items.some((i) => i.kind === k && i.left === 1)), "Kevin reçoit 50/50, Gel, Double ou rien et la carapace bleue");

await call("/api/submissions", { method: "POST", headers: P(julie), json: { question: { type: "mc", prompt: "Capitale de l'Australie?", emoji: "🦘", data: { choices: ["Sydney", "Canberra", "Melbourne", "Perth"], correct: 1 } } } });
const inbox = await call<Submission[]>("/api/submissions", { headers: A });
assert(inbox.length === 1 && inbox[0]!.player.id === julie.id, "Matt reçoit la question de Julie dans sa boîte");
const accepted = await call<Submission>(`/api/submissions/${inbox[0]!.id}`, { method: "PATCH", headers: A, json: { status: "accepted" } });
const day2 = addDays(dayStr(), 1);
const quiz2 = await call<{ id: string }>(`/api/quizzes/${day2}`, {
  method: "PUT", headers: A, json: {
    theme: "Power-ups", status: "ready", questions: [
      { ...accepted.question, id: "", authorId: julie.id },
      { type: "mc", prompt: "Combien de pattes a une araignée?", emoji: "🕷️", timeLimit: 15, data: { choices: ["6", "8", "10", "12"], correct: 1 } },
      { type: "music", prompt: "Devine la toune", timeLimit: 20, data: { title: "Alouette", artist: "Traditionnel", hints: [] } },
    ],
  },
});
host.send({ t: "host", action: "open", quizId: quiz2.id });
await host.until((x) => x.phase === "lobby" && x.crownId === emilie.id);

// Q1 : la question de Julie. Elle ne peut pas répondre ; Kevin joue Double ou rien et se trompe.
host.send({ t: "host", action: "next" });
s = await kevin.until((x) => x.phase === "question" && x.qIndex === 0);
assert(s.question!.authorId === julie.id, "la question est signée Julie");
julie.send({ t: "answer", qid: s.question!.id, value: pick(s, "Canberra") });
kevin.send({ t: "power", kind: "double" });
await host.until((x) => x.powers[kevin.id] === "double");
kevin.send({ t: "power", kind: "shell" });
await Bun.sleep(200);
assert(julie.errors.some((e) => e.includes("ta question")) && kevin.errors.some((e) => e.includes("Un seul power-up")), "Julie ne peut pas répondre à sa question ; un seul power-up par question");
kevin.send({ t: "answer", qid: s.question!.id, value: pick(s, "Sydney") });
emilie.send({ t: "answer", qid: s.question!.id, value: pick(s, "Canberra") });
s = await host.until((x) => x.phase === "reveal" && x.qIndex === 0);
assert(s.reveal!.points[kevin.id] === -300, "🍄 Double ou rien… rien : Kevin perd 300");
assert(s.reveal!.author?.id === julie.id && s.reveal!.author.bonus === 300, "question bien dosée (50 %) : Julie gagne 300");
const e1 = s.reveal!.points[emilie.id]!;
assert(e1 > 1100 && e1 <= 1200, `👑 couronne lourde : bonus vitesse d'Émilie divisé par deux (${e1})`);

// Q2 : carapace bleue sur Émilie, 50/50 pour Julie.
host.send({ t: "host", action: "next" });
s = await julie.until((x) => x.phase === "question" && x.qIndex === 1);
kevin.send({ t: "power", kind: "shell" });
s = await host.until((x) => x.shell?.to === emilie.id);
assert(s.shell?.from === kevin.id, "💙 Kevin lance la carapace bleue sur Émilie (1re)");
julie.send({ t: "power", kind: "fifty" });
await Bun.sleep(200);
const removed = julie.powers.find((p) => p.kind === "fifty")?.removed ?? [];
assert(removed.length === 2 && !removed.includes(pick(s, "8")), "🎯 50/50 : deux mauvaises réponses retirées, en privé pour Julie");
for (const b of bots) b.send({ t: "answer", qid: s.question!.id, value: pick(s, "8") });
s = await host.until((x) => x.phase === "reveal" && x.qIndex === 1);
assert(s.reveal!.points[emilie.id] === 1100, "Émilie touchée : plus de bonus vitesse (1 100)");

// Q3 : Mercredi musical et applaudimètre.
host.send({ t: "host", action: "next" });
s = await julie.until((x) => x.phase === "question" && x.qIndex === 2);
for (const b of bots) b.send({ t: "answer", qid: s.question!.id, value: { title: "alouette", artist: "", year: null } });
s = await host.until((x) => x.phase === "reveal" && x.qIndex === 2);
kevin.send({ t: "rate", stars: 5 });
julie.send({ t: "rate", stars: 4 });
s = await host.until((x) => x.applause?.count === 2);
assert(s.applause!.avg === 4.5, "applaudimètre : 4,5 ★ pour Matt");
host.send({ t: "host", action: "next" });
await host.until((x) => x.phase === "podium");
host.send({ t: "host", action: "close" });
await host.until((x) => x.phase === "idle");

// ---------- Troisième partie : mort subite, coup de main, question à enjeu ----------
const day3 = addDays(dayStr(), 2);
const quiz3 = await call<{ id: string; questions: Question[] }>(`/api/quizzes/${day3}`, {
  method: "PUT", headers: A, json: {
    theme: "Jeux télé", status: "ready", questions: [
      { type: "mc", prompt: "Plus haut sommet du Québec?", emoji: "⛰️", timeLimit: 20, data: { choices: ["Mont D'Iberville", "Mont Tremblant", "Mont Royal", "Mont Albert"], correct: 0, sudden: true } },
      { type: "mc", prompt: "Combien de provinces au Canada?", emoji: "🍁", timeLimit: 20, data: { choices: ["8", "10", "12", "13"], correct: 1, stake: true } },
    ],
  },
});
assert(quiz3.questions[0]!.data.sudden && quiz3.questions[1]!.data.stake, "Matt marque une mort subite et une question à enjeu");
host.send({ t: "host", action: "open", quizId: quiz3.id });
await host.until((x) => x.phase === "lobby");

// Q1 : mort subite. Émilie appelle Julie à l'aide avant de répondre.
host.send({ t: "host", action: "next" });
s = await emilie.until((x) => x.phase === "question" && x.qIndex === 0);
emilie.send({ t: "help", target: julie.id });
await host.until((x) => x.helps[emilie.id] === julie.id);
julie.send({ t: "answer", qid: s.question!.id, value: pick(s, "Mont D'Iberville") });
await Bun.sleep(300);
assert(emilie.helpMsgs.some((h) => h.helper === julie.id && h.answered && h.pick === pick(s, "Mont D'Iberville")), "🤝 Émilie voit la réponse de Julie dès qu'elle répond, en privé");
assert(!kevin.helpMsgs.length, "personne d'autre ne voit la réponse de Julie");
emilie.send({ t: "answer", qid: s.question!.id, value: pick(s, "Mont D'Iberville") });
kevin.send({ t: "answer", qid: s.question!.id, value: pick(s, "Mont Royal") });
s = await host.until((x) => x.phase === "reveal" && x.qIndex === 0);
assert(s.reveal!.points[kevin.id] === -300, "💀 mort subite : mauvaise réponse −300");
const j1 = s.reveal!.points[julie.id]!, e1b = s.reveal!.points[emilie.id]!;
assert(j1 >= 1650 + 100 && e1b >= 1650 - 300, `💀 bonnes réponses ×1,5 ; 🤝 Julie gagne +100 pour son coup de main (${j1})`);

// Q2 : question à enjeu.
host.send({ t: "host", action: "next" });
s = await julie.until((x) => x.phase === "question" && x.qIndex === 1);
emilie.send({ t: "help", target: kevin.id });
await Bun.sleep(200);
assert(emilie.errors.some((e) => e.includes("déjà utilisé ton coup de main")), "un seul coup de main par partie");
julie.send({ t: "answer", qid: s.question!.id, value: pick(s, "10"), stake: 1000 });
kevin.send({ t: "answer", qid: s.question!.id, value: pick(s, "8"), stake: 200 });
emilie.send({ t: "answer", qid: s.question!.id, value: pick(s, "10") });
s = await host.until((x) => x.phase === "reveal" && x.qIndex === 1);
assert(s.reveal!.points[julie.id] === 1500 && s.reveal!.points[kevin.id] === -200 && s.reveal!.points[emilie.id] === 500, "🎰 enjeu : Julie mise 1 000 et gagne 1 500, Kevin perd sa mise de 200, Émilie sans mise gagne 500");
host.send({ t: "host", action: "next" });
await host.until((x) => x.phase === "podium");
host.send({ t: "host", action: "close" });
await host.until((x) => x.phase === "idle");

const palm = await call<Performance[]>("/api/palmares", { headers: A });
assert(palm[0]?.title === "Alouette" && palm[0].avg === 4.5, "la performance entre au palmarès de Matt");
const tro = await call<{ current: WeekTrophies }>("/api/trophies", { headers: A });
console.log("   Trophées :", tro.current.trophies.map((t) => `${t.emoji} ${t.name} → ${t.winners.map((w) => w.name).join(", ")}`).join(" · "));
assert(tro.current.trophies.some((t) => t.id === "saboteur" && t.winners[0]?.id === kevin.id), "trophées de la semaine : Kevin est Le Saboteur");
const used = (await call<WeekDistribution>("/api/powers/week", { headers: A })).rows.find((r) => r.player.id === kevin.id)!.used;
assert(used.includes("double") && used.includes("shell"), "les items utilisés sont barrés dans la distribution");

// Coupe : Matt grave la saison 2, puis termine la saison 3.
const s2 = seasons0.find((x) => x.num === 2)!;
await call(`/api/seasons/${s2.id}`, { method: "PATCH", headers: A, json: { num: 2, name: "Saison 2", championName: "Robot Julie", championId: julie.id, championPoints: 42000 } });
let players = await call<Player[]>("/api/players", { headers: A });
assert(players.find((p) => p.id === julie.id)?.champ, "Julie, championne de la saison 2, porte l'anneau");
const closed = await call<{ closed: Season; opened: Season }>("/api/seasons/close", { method: "POST", headers: A });
assert(closed.closed.championId === emilie.id && closed.opened.num === 4, "fin de la saison 3 : Émilie gravée sur la Coupe, la saison 4 commence");
players = await call<Player[]>("/api/players", { headers: A });
assert(players.find((p) => p.id === emilie.id)?.champ && !players.find((p) => p.id === julie.id)?.champ, "l'anneau passe à la nouvelle championne");
// (La 2e partie a été jouée sur le quiz de demain : elle compte donc dans la saison 4.)
const lb = await call<{ cup: Season[]; season: Season }>(`/api/leaderboard`, { headers: A });
assert(lb.cup.length === 3 && lb.season.num === 4, "la Coupe a 3 plaques et la saison 4 est ouverte");

// 🔎 Chasse aux trésors : Julie trouve tout, Kevin clique au hasard et se fait étourdir, Émilie trouve un objet.
const quiz4 = await call<{ id: string }>(`/api/quizzes/${addDays(dayStr(), 3)}`, {
  method: "PUT", headers: A, json: {
    theme: "Chasse", status: "ready", questions: [
      { type: "hunt", prompt: "Trouve les objets cachés!", timeLimit: 30, data: { scene: "recif", spots: [{ label: "La tasse", x: 0.2, y: 0.5, r: 0.03 }, { label: "Le beigne", x: 0.6, y: 0.3, r: 0.03 }] } },
    ],
  },
});
host.send({ t: "host", action: "open", quizId: quiz4.id });
await host.until((x) => x.phase === "lobby");
host.send({ t: "host", action: "next" });
s = await julie.until((x) => x.phase === "question" && x.question?.type === "hunt");
assert(s.question!.data.spots?.length === 2 && s.question!.data.spots.every((p) => p.x === -1), "🔎 chasse : la liste des objets est envoyée, pas leurs cachettes");
const hq = s.question!.id;
kevin.send({ t: "tap", qid: hq, x: 0.9, y: 0.9 });
await Bun.sleep(150);
kevin.send({ t: "tap", qid: hq, x: 0.2, y: 0.5 });
await Bun.sleep(150);
assert(kevin.taps.length === 1 && kevin.taps[0]!.hit === null && kevin.taps[0]!.stunMs, "clic dans le vide : Kevin est étourdi, son clic suivant ne compte pas");
julie.send({ t: "tap", qid: hq, x: 0.205, y: 0.505 });
julie.send({ t: "tap", qid: hq, x: 0.6, y: 0.3 });
emilie.send({ t: "tap", qid: hq, x: 0.6, y: 0.31 });
s = await host.until((x) => x.hunt[julie.id] === 2 && x.hunt[emilie.id] === 1);
await Bun.sleep(150);
assert(julie.taps.filter((t) => t.hit !== null).length === 2 && s.answered.includes(julie.id), "Julie trouve les 2 objets ; la course s'affiche en direct");
host.send({ t: "host", action: "reveal" });
s = await host.until((x) => x.phase === "reveal" && x.question?.type === "hunt");
assert(s.question!.data.spots?.[0]?.x === 0.2, "à la révélation, les cachettes sont montrées");
assert(s.reveal!.points[julie.id]! > 1250 && s.reveal!.points[emilie.id] === 450 && s.reveal!.points[kevin.id] === undefined,
  `pointage de la chasse : Julie ${s.reveal!.points[julie.id]} (tout + vitesse + cerveau), Émilie 450 (1 objet sur 2 + cerveau), Kevin bredouille`);
host.send({ t: "host", action: "next" });
await host.until((x) => x.phase === "podium");
host.send({ t: "host", action: "close" });
await host.until((x) => x.phase === "idle");

// 🏁 La grande course : Julie tente de se téléporter, Kevin se fait croquer, Émilie nage tranquille.
const quiz5 = await call<{ id: string }>(`/api/quizzes/${addDays(dayStr(), 4)}`, {
  method: "PUT", headers: A, json: { theme: "Course", status: "ready", questions: [{ type: "race", prompt: "La grande course!", timeLimit: 60, data: { seed: 42, level: "calme" } }] },
});
host.send({ t: "host", action: "open", quizId: quiz5.id });
await host.until((x) => x.phase === "lobby");
host.send({ t: "host", action: "next" });
s = await julie.until((x) => x.phase === "question" && x.question?.type === "race");
const rq = s.question!.id;
assert(s.question!.data.seed === 42 && s.question!.data.level === "calme", "🏁 course : tout le monde reçoit la même graine de parcours");
julie.send({ t: "race", qid: rq, d: 300, lives: 3 });
await Bun.sleep(150);
assert(!(await host.until((x) => !!x)).race[julie.id], "pendant le décompte 3, 2, 1, personne ne nage");
await Bun.sleep(3900);
julie.send({ t: "race", qid: rq, d: 600, lives: 3 });
kevin.send({ t: "race", qid: rq, d: 30, lives: 0 });
emilie.send({ t: "race", qid: rq, d: 25, lives: 5 });
s = await host.until((x) => !!x.race[julie.id] && !!x.race[emilie.id] && x.race[kevin.id]?.done === "eaten");
assert(s.race[julie.id]!.d < 300 && !s.race[julie.id]!.done, `pas de téléportation : Julie plafonnée à ${s.race[julie.id]!.d} m au lieu de 600`);
assert(s.race[emilie.id]!.lives === 3 && s.answered.includes(kevin.id), "les vies ne remontent pas ; Kevin croqué a fini sa course");
host.send({ t: "host", action: "reveal" });
s = await host.until((x) => x.phase === "reveal" && x.question?.type === "race");
assert(s.reveal!.detail[kevin.id]?.includes("Croqué") && s.reveal!.points[emilie.id]! > 0 && s.reveal!.points[julie.id]! > s.reveal!.points[emilie.id]!,
  `classement de la course : Julie ${s.reveal!.points[julie.id]}, Émilie ${s.reveal!.points[emilie.id]}, Kevin ${s.reveal!.points[kevin.id]} (croqué)`);
host.send({ t: "host", action: "next" });
await host.until((x) => x.phase === "podium");
host.send({ t: "host", action: "close" });
await host.until((x) => x.phase === "idle");

// 🌭 Le Grand Prix Merguez-di : Julie roule pour vrai le long de la piste, Kevin et Émilie restent au garage.
const quiz6 = await call<{ id: string }>(`/api/quizzes/${addDays(dayStr(), 5)}`, {
  method: "PUT", headers: A, json: { theme: "Grand Prix", status: "ready", questions: [{ type: "kart", prompt: "Le Grand Prix!", timeLimit: 120, data: { track: "cafeteria", laps: 1, bots: true } }] },
});
host.send({ t: "host", action: "open", quizId: quiz6.id });
await host.until((x) => x.phase === "lobby");
host.send({ t: "host", action: "next" });
s = await julie.until((x) => x.phase === "question" && x.question?.type === "kart");
const kq = s.question!.id;
const go0 = s.kart!.go;
assert(s.kart!.track === "cafeteria" && s.kart!.laps === 1, "🌭 grand prix : la piste et le nombre de tours sont annoncés");
const geom = trackGeom("cafeteria");
const far = pointAt(geom, geom.len / 2);
julie.send({ t: "kpos", qid: kq, x: far.x, y: far.y, a: far.a, v: 30, fx: 0 });
const picks: [typeof julie, "taco" | "poutine" | "sushi", "toaster" | "chariot" | "lunch"][] = [[julie, "taco", "toaster"], [kevin, "poutine", "chariot"], [emilie, "sushi", "lunch"]];
for (const [b, pilot, kart] of picks) b.send({ t: "kpick", qid: kq, pilot, kart, ready: true });
s = await host.until((x) => !!x.kart && x.kart.go < go0 && Object.values(x.kart.entries).filter((e) => e.ready && !e.bot).length === 3);
julie.send({ t: "kpos", qid: kq, x: far.x, y: far.y, a: far.a, v: 30, fx: 0 }); // encore avant le feu vert, grille déjà fixée
await Bun.sleep(Math.max(0, s.kart!.go - Date.now()) + 150);
const first = julie.karts.find((m) => m.k.some((k) => k.id === julie.id))?.k.find((k) => k.id === julie.id);
const slot = gridSlot(geom, s.kart!.order.indexOf(julie.id));
assert(first && Math.hypot(first.x - slot.x, first.y - slot.y) < 5 && Math.hypot(first.x - far.x, first.y - far.y) > 100,
  "avant le feu vert, une position lointaine est ignorée : Julie reste sur sa case de grille");
assert(s.kart!.go - go0 < 0 && s.kart!.order.length > 3, `tout le monde est prêt : le feu vert avance (${s.kart!.order.length} karts sur la grille, bots compris)`);
// Julie part de sa case de grille (derrière la ligne) : on déroule s de −len à len × tours.
const g0 = julie.karts.at(-1)?.k.find((k) => k.id === julie.id);
if (!g0) throw new Error("pas de kart de Julie");
const proj = project(geom, g0.x, g0.y);
let ds = proj.s > geom.len / 2 ? proj.s - geom.len : proj.s;
let teleported = false, tpRejected = false;
while (ds < geom.len) {
  ds += 2; // 40 m/s × 50 ms
  const p = pointAt(geom, ds);
  julie.send({ t: "kpos", qid: kq, x: p.x, y: p.y, a: p.a, v: 40, fx: 0 });
  if (!teleported && ds > 300) {
    teleported = true;
    const tp = pointAt(geom, ds + 250);
    julie.send({ t: "kpos", qid: kq, x: tp.x, y: tp.y, a: tp.a, v: 40, fx: 0 });
    await Bun.sleep(300); // le temps d'un instantané : Julie doit rester sur la piste, pas 250 m plus loin
    const me = julie.karts.at(-1)?.k.find((k) => k.id === julie.id);
    tpRejected = !!me && Math.hypot(me.x - tp.x, me.y - tp.y) > 100;
  }
  await Bun.sleep(50);
}
assert(teleported && tpRejected, "après le feu vert, une position téléportée 250 m plus loin est rejetée");
s = await host.until((x) => !!x.kart?.finished.some((f) => f.id === julie.id), 6000);
assert(s.kart!.finished[0]!.id === julie.id && s.kart!.finished[0]!.place === 1, `Julie franchit l'arrivée en 1re place (${(s.kart!.finished[0]!.time / 1000).toFixed(1)} s)`);
const lastK = julie.karts.at(-1)!;
assert(lastK.k.some((k) => k.id.startsWith("bot:")), `les bots roulent : ${lastK.k.filter((k) => k.id.startsWith("bot:")).length} dans les messages karts`);
host.send({ t: "host", action: "reveal" }); // Kevin et Émilie ne finissent pas : on évite d'attendre les 30 s de grâce
s = await host.until((x) => x.phase === "reveal" && x.question?.type === "kart");
assert(s.reveal!.points[julie.id]! >= 1200, `révélation : Julie ${s.reveal!.points[julie.id]} pts (1 000 + vitesse + podium)`);
assert(s.kart!.final!.some((f) => f.id.startsWith("bot:")) && s.kart!.final![0]!.id === julie.id, `le classement final compte ${s.kart!.final!.length} karts, bots compris, Julie en tête`);
host.send({ t: "host", action: "next" });
await host.until((x) => x.phase === "podium");
host.send({ t: "host", action: "close" });
await host.until((x) => x.phase === "idle");

// Ménage : Matt supprime une partie, un joueur et un quiz de test.
const games = await call<{ id: string; day: string }[]>("/api/games", { headers: A });
for (const g of games.filter((g) => g.day > dayStr())) await call(`/api/games/${g.id}`, { method: "DELETE", headers: A });
const lb4 = await call<{ standings: unknown[]; games: number }>(`/api/leaderboard`, { headers: A });
assert(lb4.standings.length === 0 && lb4.games === 0, "partie supprimée : ses points sortent du classement");
for (const c of [host, ...bots]) c.ws.close();
await Bun.sleep(300);
await call(`/api/players/${kevin.id}`, { method: "DELETE", headers: A });
players = await call<Player[]>("/api/players", { headers: A });
assert(!players.some((p) => p.id === kevin.id) && (await call<unknown[]>("/api/stickers", { headers: A })).length === 1, "joueur supprimé ; son sticker reste");
await call(`/api/quizzes/${dayStr()}`, { method: "DELETE", headers: A });
assert((await call<unknown>(`/api/quizzes/${dayStr()}`, { headers: A })) === null && (await call<unknown[]>("/api/games", { headers: A })).length === 0, "quiz supprimé avec sa partie");
console.log("🎉 Partie de test complète réussie");
process.exit(0);

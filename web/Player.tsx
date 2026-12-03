import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { type Player, type PowerKind, type PublicState } from "../src/shared";
import { ApplauseStars, HelpBox, ItemBoxReveal, ItemsCard, PowerBar, PowerLine, RecoverForm, RecoveryBox, ShellBanner, StakePicker, SubmitQuestion, useInventory } from "./fun";
import { api, auth, AVATARS, COLORS, confetti, frDay, fmt, ord, sfx, signed, toast, uploadImage, useAwayWatch, useCountdown, useGame } from "./lib";
import { HuntBoard } from "./hunt";
import { KartGame } from "./kart/KartGame";
import { RaceGame } from "./race";
import { Avatar, FloatingReactions, Podium, QHead, RevealPanel, Shape, SHAPE_NAMES, TeaseBar, Timer, Visual } from "./ui";

export function PlayerPage() {
  const [me, setMe] = useState<Player | null>(null);
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    if (!auth.token) { setChecked(true); return; }
    api<Player>("/api/me").then(setMe).catch((e) => { if (e.status === 401) auth.token = ""; }).finally(() => setChecked(true));
  }, []);
  const [recovering, setRecovering] = useState(false);
  if (!checked) return <div className="loading">Chargement…</div>;
  if (!me && recovering) return <RecoverForm onDone={setMe} onCancel={() => setRecovering(false)} />;
  if (!me) return <><ProfileForm onDone={setMe} /><p className="center-link"><button className="linkish" onClick={() => setRecovering(true)}>Déjà dans l'équipe sur un autre appareil? Entre ton code de récupération</button></p></>;
  return <PlayerGame me={me} setMe={setMe} />;
}

/** Première visite (code d'équipe + profil) ou modification du profil. */
export function ProfileForm({ me, onDone, onCancel }: { me?: Player; onDone: (p: Player) => void; onCancel?: () => void }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState(me?.name ?? "");
  const [emoji, setEmoji] = useState(me?.emoji ?? AVATARS[(Math.random() * AVATARS.length) | 0]!);
  const [color, setColor] = useState(me?.color ?? COLORS[(Math.random() * COLORS.length) | 0]!);
  const [avatarId, setAvatarId] = useState<string | null>(me?.avatarId ?? null);
  const [busy, setBusy] = useState(false);
  const addPhoto = async (f: File) => {
    setBusy(true);
    try { setAvatarId(await uploadImage(f, 512, true)); } catch (err) { toast((err as Error).message); }
    finally { setBusy(false); }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (me) onDone(await api<Player>("/api/me", { method: "PATCH", body: { name, emoji, color, avatarId } }));
      else {
        const r = await api<{ player: Player; token: string }>("/api/join", { body: { teamCode: code, name, emoji, color } });
        auth.token = r.token;
        onDone(r.player);
        toast(`Bienvenue dans l'équipe, ${r.player.name}!`);
      }
    } catch (err) { toast((err as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <form className="card center-card" onSubmit={submit}>
      <p className="eyebrow">{me ? "Ton profil" : "Bienvenue au Matt'inal"}</p>
      <h2 className="display title-lg">{me ? "Change ton look" : "Rejoins l'équipe"}</h2>
      {!me && (
        <div className="field"><label htmlFor="team">Code d'équipe</label>
          <input id="team" className="input code-input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} autoComplete="off" spellCheck={false} required autoFocus />
          <span className="muted small">Matt te le donne dans le chat Teams.</span></div>
      )}
      <div className="field"><label htmlFor="name">Ton nom</label><input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} required /></div>
      {me ? (
        <div className="field"><span className="flabel">Ta photo ou ta caricature</span>
          <div className="row">
            <Avatar p={{ ...me, name, emoji, color, avatarId }} size="xl" />
            <label className="btn sm">{avatarId ? "Changer l'image" : "Téléverser une image"}<input type="file" accept="image/png,image/webp,image/jpeg,image/gif" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void addPhoto(f); e.target.value = ""; }} /></label>
            {avatarId && <button type="button" className="btn sm ghost" onClick={() => setAvatarId(null)}>Revenir à l'emoji</button>}
          </div>
          <span className="muted small">Une image carrée, visage centré. Les PNG détourés rendent super bien.</span>
        </div>
      ) : <p className="muted small">Tu pourras ajouter ta caricature ensuite, dans ton profil.</p>}
      {me && <RecoveryBox />}
      <div className="field"><span className="flabel">{avatarId ? "Ton emoji (de secours)" : "Ton avatar"}</span>
        <div className="emoji-grid" role="radiogroup" aria-label="Avatar">
          {AVATARS.map((a) => <button type="button" key={a} role="radio" aria-checked={a === emoji} className="emoji-opt" onClick={() => setEmoji(a)}>{a}</button>)}
        </div></div>
      <div className="field"><span className="flabel">Ta couleur</span>
        <div className="color-row" role="radiogroup" aria-label="Couleur">
          {COLORS.map((c) => <button type="button" key={c} role="radio" aria-checked={c === color} aria-label={c} className="color-opt" style={{ "--c": c } as CSSProperties} onClick={() => setColor(c)} />)}
        </div></div>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <span className="row" style={{ gap: 8 }}><Avatar p={{ id: me?.id ?? "", name, emoji, color, avatarId, champ: me?.champ }} size="lg" /><b>{name || "Toi"}</b></span>
        <span className="row">{onCancel && <button type="button" className="btn ghost" onClick={onCancel}>Annuler</button>}<button className="btn primary" disabled={busy}>{me ? "Enregistrer" : "C'est parti"}</button></span>
      </div>
    </form>
  );
}

function PlayerGame({ me, setMe }: { me: Player; setMe: (p: Player) => void }) {
  const g = useGame("player", me.id);
  const s = g.state;
  const [editing, setEditing] = useState(false);
  const [proposing, setProposing] = useState(false);
  const tease = (m: { e?: string; sticker?: string; target?: string }) => g.send({ t: "react", ...m });
  const prevPhase = useRef<string>("");
  // La boîte à items se recharge à chaque question (un item a pu être utilisé).
  const [inv] = useInventory(`${s?.gameId}-${s?.qIndex}-${s?.phase === "reveal"}`);
  const [showBox, setShowBox] = useState(false);
  useEffect(() => { if (inv && !inv.seen && (inv.items.length || inv.tier === "crown")) setShowBox(true); }, [inv?.week, inv?.seen]);

  // Sons et confettis aux changements de phase.
  useEffect(() => {
    if (!s || s.phase === prevPhase.current) return;
    prevPhase.current = s.phase;
    if (s.phase === "reveal") { const p = s.reveal?.points[me.id]; if (p && p > 0) { sfx("good"); confetti(60); } else if (p !== undefined) sfx("bad"); }
    if (s.phase === "podium") { sfx("fanfare"); confetti(); }
    if (s.phase === "question") sfx("count");
  }, [s, me.id]);

  if (editing) return <ProfileForm me={me} onDone={(p) => { setMe(p); setEditing(false); }} onCancel={() => setEditing(false)} />;

  return (
    <div className={`player${s?.phase === "question" && s.question?.type === "kart" ? " kart" : ""}`}>
      <div className={`stage${s?.question?.type === "music" && (s.phase === "question" || s.phase === "reveal") ? " music" : ""}`}>
        {!s ? <div className="lobby"><p className="muted">Connexion à la partie…</p></div>
          : s.phase === "idle" ? (proposing ? <SubmitQuestion onClose={() => setProposing(false)} /> : <Idle me={me} onPropose={() => setProposing(true)} />)
          : s.phase === "lobby" ? <Lobby s={s} />
          : s.phase === "question" ? <QuestionView key={s.question!.id} s={s} me={me} g={g} inv={inv} />
          : s.phase === "reveal" ? <RevealView s={s} me={me} onRate={(n) => g.send({ t: "rate", stars: n })} />
          : <PodiumView s={s} me={me} />}
        {!g.connected && s && <p className="offline">Connexion perdue. On se reconnecte…</p>}
      </div>
      <aside className="side">
        <div className="card">
          <div className="profile"><Avatar p={me} size="lg" /><div><b style={{ fontSize: 18 }}>{me.name}</b>{me.champ && <span className="champ-tag">👑 Champion en titre</span>}<br /><button className="linkish" onClick={() => setEditing(true)}>Modifier mon profil</button></div></div>
        </div>
        <ItemsCard inv={inv} crownId={s?.crownId} meId={me.id} onOpen={() => setShowBox(true)} />
        <div className="card"><h3>Charrier l'équipe</h3><TeaseBar send={tease} players={s?.presence ?? []} meId={me.id} /></div>
        <div className="card">
          <h3>Points du jour</h3>
          {s && s.phase !== "idle" ? (
            <div className="plist">
              {Object.entries(s.totals).sort((a, b) => b[1] - a[1]).map(([id, p], i) => (
                <div key={id} className={`prow${id === me.id ? " me" : ""}`}><span className="r">{i + 1}</span><Avatar p={s.players[id]} size="sm" /><span>{s.players[id]?.name}</span><span className="p">{fmt(p)}</span></div>
              ))}
              {!Object.keys(s.totals).length && <p className="muted small">Les points s'afficheront après la première question.</p>}
            </div>
          ) : <p className="muted small" style={{ marginTop: 8 }}>Pas de partie en cours. Les points du jour s'affichent ici en direct.</p>}
        </div>
      </aside>
      <FloatingReactions onReact={g.onReact} players={s?.players ?? {}} />
      {showBox && inv && <ItemBoxReveal inv={inv} onClose={() => setShowBox(false)} />}
    </div>
  );
}

function Idle({ me, onPropose }: { me: Player; onPropose: () => void }) {
  const [today, setToday] = useState<{ day: string; quiz: { theme: string; count: number; status: string; bonus: boolean } | null } | null>(null);
  useEffect(() => { api<typeof today>("/api/today").then(setToday).catch(() => {}); }, []);
  return (
    <>
      <div><p className="eyebrow">{today ? frDay(today.day) : " "}</p><h1 className="hello">Bon matin, <em>{me.name}!</em></h1></div>
      <p className="lede">
        {today?.quiz && today.quiz.status !== "played"
          ? <>Matt a préparé {today.quiz.bonus ? <>un <strong>quiz bonus</strong> de </> : null}<strong>{today.quiz.count} question{today.quiz.count > 1 ? "s" : ""}</strong>{today.quiz.theme ? <> ({today.quiz.theme})</> : null}. La partie s'ouvre ici dès qu'il la lance{today.quiz.bonus ? "" : " au standup"} : garde cette page ouverte.</>
          : today?.quiz?.status === "played" ? <>Les quiz d'aujourd'hui sont déjà joués. Va voir le classement, et à demain!</>
          : <>Pas encore de quiz pour aujourd'hui. Dès que Matt lance une partie, elle apparaît ici automatiquement.</>}
      </p>
      <div className="how">
        <div><b>Tout le monde répond en même temps</b><span>Sur ton écran, sans lever la main.</span></div>
        <div><b>La bonne réponse avant la vitesse</b><span>1 000 pts pour avoir raison, 200 max pour la vitesse.</span></div>
        <div><b>Une nouvelle saison chaque mois</b><span>Le classement repart à zéro le 1er.</span></div>
      </div>
      <div className="row">
        <a className="btn" href="#/classement">Voir le classement</a>
        <button className="btn" onClick={onPropose}>📬 Proposer une question à Matt</button>
      </div>
    </>
  );
}

function Lobby({ s }: { s: PublicState }) {
  return (
    <div className="lobby">
      <p className="eyebrow">{s.quiz?.theme || "Quiz du matin"}</p>
      <h2 className="display title-lg">T'es dans la partie!</h2>
      <p className="muted">Matt va lancer la première question dans un instant.</p>
      <div className="lobby-avs">{s.presence.map((p) => <div key={p.id} className="lobby-av"><Avatar p={p} size="lg" /><span>{p.name}</span></div>)}</div>
      <p className="muted mono">{s.presence.length} connecté{s.presence.length > 1 ? "s" : ""} · {s.qCount} question{s.qCount > 1 ? "s" : ""}</p>
    </div>
  );
}

function QuestionView({ s, me, g, inv }: { s: PublicState; me: Player; g: ReturnType<typeof useGame>; inv: ReturnType<typeof useInventory>[0] }) {
  const q = s.question!;
  const { left, frac } = useCountdown(s, g.offset);
  const answered = s.answered.includes(me.id);
  const mine = q.authorId === me.id;
  const [pick, setPick] = useState<number | null>(null);
  const [guess, setGuess] = useState(Math.round(((q.data.min ?? 0) + (q.data.max ?? 10)) / 2));
  const [music, setMusic] = useState({ title: "", artist: "", year: "" });
  const [removed, setRemoved] = useState<number[]>([]);
  const lastSec = useRef(99);
  const done = answered || left <= 0 || mine;
  useEffect(() => g.onPower((p) => { if (p.kind === "fifty" && p.removed) setRemoved(p.removed); sfx("lock"); }), [g.onPower]);
  const usePower = (kind: PowerKind) => g.send({ t: "power", kind });
  const wentAway = s.away.includes(me.id);
  const flagAway = useCallback(() => g.send({ t: "away" }), [g.send]);
  useAwayWatch(!done, flagAway);

  const sec = Math.ceil(left / 1000);
  useEffect(() => { if (sec !== lastSec.current) { lastSec.current = sec; if (sec <= 5 && sec > 0 && !done) sfx("tick"); } }, [sec, done]);

  const [stake, setStake] = useState(0);
  const answer = (value: unknown) => { if (done) return; g.send({ t: "answer", qid: q.id, value, ...(q.data.stake ? { stake } : {}) }); sfx("lock"); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).matches("input, textarea, select")) return;
      const k = Number(e.key) - 1;
      if (q.data.choices && k >= 0 && k < q.data.choices.length && !done && !removed.includes(k)) { setPick(k); answer(k); }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  const zoom = q.type === "zoom" && !answered ? 1 + 6 * frac : 1;
  const blur = q.type === "zoom" && !answered ? 7 * frac : 0;
  const tip = { zoom: "L'image dézoome avec le temps : plus tu réponds tôt, plus le bonus est gros.", majority: "Pas de bonne réponse : tu gagnes si tu choisis comme la majorité.", closest: "Le plus proche gagne au moins 500 pts.", race: "Change de couloir (flèches ↑ ↓, ou touche le haut ou le bas du jeu). Évite les requins, les filets et les méduses ; attrape les ⚡.", hunt: "Clique les objets dans le décor. Un clic dans le vide t'étourdit 1,5 s : pas de clics au hasard!", kart: "Flèches (ou WASD) pour piloter, Espace pour déraper (relâche pour un mini-turbo), X pour lancer ton objet. Au cell, l'accélération est automatique : touche les boutons.", music: "Matt joue en direct. Chaque indice débloqué enlève 150 pts. L'orthographe approximative est acceptée." }[q.type as string];

  return (
    <>
      <QHead s={s} right={<Timer left={left} frac={frac} />} />
      <ShellBanner s={s} />
      {!["hunt", "race", "kart"].includes(q.type) && <Visual q={q} zoom={zoom} blur={blur} tag={q.type === "music" ? "Matt · en direct" : undefined} />}
      <h2 className="prompt">{q.prompt}</h2>
      {tip && !mine && <p className="muted small">{tip}</p>}
      {q.authorId && !mine && s.players[q.authorId] && <p className="small author-line">📬 Question proposée par <b>{s.players[q.authorId]!.name}</b></p>}

      {q.data.sudden && !mine && !done && <p className="sudden-note">💀 <b>Mort subite</b> : bonne réponse ×1,5, mauvaise réponse −300. Dans le doute, tu peux ne pas répondre.</p>}
      {q.data.stake && !mine && <StakePicker stake={stake} setStake={setStake} disabled={done} />}
      {mine ? (
        <div className="own-q"><span className="big-emoji">🍿</span><p><b>C'est ta question!</b> Tu ne peux pas y répondre. Si 30 à 70 % de l'équipe trouve, tu gagnes 300 pts. Croise les doigts.</p></div>
      ) : q.type === "hunt" ? (
        <HuntBoard key={q.id} q={q} done={done} send={g.send} onTap={g.onTap} />
      ) : q.type === "race" ? (
        <RaceGame key={q.id} q={q} s={s} me={me} offset={g.offset} done={done} send={g.send} />
      ) : q.type === "kart" ? (
        <KartGame key={q.id} q={q} s={s} me={me} offset={g.offset} done={done} send={g.send} trySend={g.trySend} onKart={g.onKart} />
      ) : q.type === "closest" ? (
        <div className="guess">
          <div className="guess-num">{guess}</div>
          <input className="range" type="range" min={q.data.min} max={q.data.max} value={guess} disabled={done} onChange={(e) => setGuess(Number(e.target.value))} aria-label="Ton estimation" />
          <div className="row"><span className="mono muted">{q.data.min}</span>
            <input className="input num-in" type="number" min={q.data.min} max={q.data.max} value={guess} disabled={done} onChange={(e) => setGuess(Number(e.target.value))} aria-label="Ton estimation (nombre)" />
            <button className="btn primary" disabled={done} onClick={() => answer(guess)}>Valider</button><span className="mono muted">{q.data.max}</span></div>
        </div>
      ) : q.type === "music" ? (
        <form className="music-form" onSubmit={(e) => { e.preventDefault(); answer({ ...music, year: Number(music.year) || null }); }}>
          <div className="hints">
            {(q.data.hints ?? []).map((h, i) => <div key={i} className="hint on"><b>Indice {i + 1}</b><span>{h}</span></div>)}
            {!q.data.hints?.length && <div className="hint"><b>Indices</b><span>Ils apparaissent pendant le chrono.</span></div>}
          </div>
          <div className="mgrid">
            <div className="field"><label htmlFor="m-title">Titre</label><input id="m-title" className="input" value={music.title} disabled={done} onChange={(e) => setMusic({ ...music, title: e.target.value })} autoComplete="off" /></div>
            <div className="field"><label htmlFor="m-artist">Artiste ou compositeur</label><input id="m-artist" className="input" value={music.artist} disabled={done} onChange={(e) => setMusic({ ...music, artist: e.target.value })} autoComplete="off" /></div>
            <div className="field"><label htmlFor="m-year">Année (bonus)</label><input id="m-year" className="input" type="number" inputMode="numeric" value={music.year} disabled={done} onChange={(e) => setMusic({ ...music, year: e.target.value })} /></div>
          </div>
          <button className="btn primary" disabled={done}>Envoyer ma réponse</button>
        </form>
      ) : (
        <div className={`tiles${done ? " locked" : ""}`}>
          {(q.data.choices ?? []).map((c, k) => (
            <button key={k} className={`tile t${k}${pick === k ? " picked" : ""}${removed.includes(k) ? " gone" : ""}`} disabled={done || removed.includes(k)} onClick={() => { setPick(k); answer(k); }} aria-label={`${SHAPE_NAMES[k]} : ${c}`}>
              <Shape k={k} /><span>{c}</span><span className="k">{k + 1}</span>
            </button>
          ))}
        </div>
      )}

      {!mine && left > 0 && <PowerBar inv={inv} q={q} used={s.powers[me.id]} answered={answered} onUse={usePower} />}
      {!mine && left > 0 && <HelpBox s={s} meId={me.id} q={q} done={done} onAsk={(target) => g.send({ t: "help", target })} onHelp={g.onHelp} />}
      <PowerLine s={s} />
      {wentAway && !done && <p className="robots">🤖 T'as quitté le quiz : l'équipe le sait{q.data.strict ? ", et en mode cerveau strict, cette question vaut 0." : ". Bonne réponse quand même, mais sans bonus vitesse ni prime cerveau."}</p>}
      {!wentAway && !done && <p className="muted small brain-note">🧠 Reste sur le quiz (cet onglet, cette fenêtre) jusqu'à ta réponse pour la prime cerveau (+100).{q.data.strict ? " Mode strict : quitter le quiz donne 0." : ""}</p>}
      {done && (
        <div className="lockmsg">
          {answered ? (q.type === "hunt" ? "Tout trouvé!" : q.type === "race" || q.type === "kart" ? "Ta course est finie." : "Réponse verrouillée.") : "Temps écoulé!"} En attente des autres…
          <span className="mono">{s.answered.length} / {s.presence.length}</span>
          <span className="row" style={{ gap: 4 }}>{s.answered.map((id) => <Avatar key={id} p={s.players[id]} size="sm" />)}</span>
        </div>
      )}
    </>
  );
}

function RevealView({ s, me, onRate }: { s: PublicState; me: Player; onRate: (n: number) => void }) {
  const r = s.reveal!, q = s.question!;
  const author = r.author?.id === me.id ? r.author : null;
  const pts = author ? author.bonus : r.points[me.id];
  const didAnswer = pts !== undefined;
  const ok = (pts ?? 0) > 0;
  const title = author ? (author.bonus ? "Question bien dosée!" : "Pas assez dosée…")
    : q.type === "race" ? (r.detail[me.id]?.startsWith("🏁") ? "À l'arrivée!" : r.detail[me.id]?.startsWith("🦈") ? "Croqué!" : didAnswer ? "Belle nage!" : "Resté au quai!")
    : q.type === "kart" ? (/^🏁 [123](er|e) /.test(r.detail[me.id] ?? "") ? "Sur le podium!" : r.detail[me.id]?.startsWith("🏁") ? "Au fil d'arrivée!" : didAnswer ? "Belle course!" : "Resté au garage!")
    : q.type === "hunt" ? (!didAnswer ? "Bredouille!" : r.detail[me.id]?.startsWith("Tout trouvé") ? "Tout trouvé!" : ok ? "Pas mal, l'œil!" : "Bredouille!")
    : !didAnswer ? "Trop tard!" : q.type === "majority" ? (ok ? "Tu penses comme la gang!" : "Esprit libre!") : q.type === "closest" ? (r.detail[me.id] === "Dans le mille" ? "Dans le mille!" : ok ? "Pas loin!" : "Matt t'a eu.") : ok ? "Bonne réponse!" : "Oups!";
  const last = s.qIndex === s.qCount - 1;
  return (
    <>
      <QHead s={s} right={<span className="eyebrow">Réponse révélée</span>} />
      <div className={`reveal-top${["hunt", "race", "kart"].includes(q.type) ? " solo" : ""}`}>
        {!["hunt", "race", "kart"].includes(q.type) && <Visual q={q} small tag={q.type === "music" ? "Matt · en direct" : undefined} />}
        <div className="verdict-box">
          <h2 className={`verdict${ok ? " ok" : ""}`}>{title}</h2>
          <div className={`gain${(pts ?? 0) < 0 ? " neg" : !pts ? " zero" : ""}`}>{signed(pts ?? 0)} pts</div>
          {author ? <p className="muted">{Math.round(author.rate * 100)} % de l'équipe a trouvé (il fallait entre 30 et 70 %).</p> : didAnswer && <p className="muted">{r.detail[me.id]}</p>}
        </div>
      </div>
      {q.type === "music" && <ApplauseStars s={s} onRate={onRate} />}
      <RevealPanel s={s} meId={me.id} />
      <p className="muted small next-row">{last ? "Dernière question! Matt va dévoiler le podium." : "Matt lance la prochaine question quand tout le monde a fini de rire."}</p>
    </>
  );
}

function PodiumView({ s, me }: { s: PublicState; me: Player }) {
  const order = Object.entries(s.totals).sort((a, b) => b[1] - a[1]);
  const mine = order.findIndex(([id]) => id === me.id) + 1;
  const winner = order[0] && s.players[order[0][0]];
  return (
    <div className="podium-screen">
      <p className="eyebrow">Podium du {s.quiz ? frDay(s.quiz.day, { weekday: "long", day: "numeric", month: "long" }) : "jour"}</p>
      <h2 className="display title-lg sun">{winner ? (winner.id === me.id ? "Tu gagnes la journée!" : `${winner.name} gagne la journée!`) : "Fin de la partie"}</h2>
      <Podium s={s} meId={me.id} />
      {mine > 0 && <p className="summary">Toi : <b>{ord(mine)}</b> aujourd'hui avec <b className="mono">{fmt(s.totals[me.id] ?? 0)}</b> pts.</p>}
      <a className="btn primary" href="#/classement">Voir le classement de la saison</a>
    </div>
  );
}

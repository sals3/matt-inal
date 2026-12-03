// 🏎️ Le Grand Prix sur l'écran de Matt : la grille du garage, puis la carte en direct (classement, fil des événements,
// fin forcée), et à la révélation le classement final bots compris.
import { useEffect, useRef, useState, type JSX } from "react";
import type { KartEntry, KartPublic, KartSnap, PublicState } from "../../src/shared";
import { ITEMS } from "../../src/kart/items";
import { KARTS } from "../../src/kart/physics";
import { COUNTDOWN_MS } from "../../src/kart/rules";
import { TRACKS } from "../../src/kart/track";
import { signed, useNow, type KartFn } from "../lib";
import { Avatar } from "../ui";
import { chrono } from "./client";
import { KartMap } from "./KartMap";
import { KartLogo, PortraitImg } from "./Portrait";
import { lights } from "./sim";
import { PILOTS } from "./sprites";

/** Nom affiché d'un pilote : le prénom du joueur, ou le nom du bot (🤖). */
const nameOf = (s: PublicState, id: string, mark = true): string => {
  const e = s.kart?.entries[id];
  return e?.bot ? `${mark ? "🤖 " : ""}${e.bot}` : s.players[id]?.name ?? "?";
};

type Lite = Pick<PublicState, "players">;
function Who({ s, id, e, size = "sm" }: { s: Lite; id: string; e?: KartEntry; size?: "sm" | "" }): JSX.Element {
  return e?.bot ? <span className="av sm bot" aria-hidden="true">🤖</span> : <Avatar p={s.players[id]} size={size} />;
}

/** Les kart en direct : le garage ressemble à une grille de départ, puis la carte prend la place. */
export function KartLive({ s, onKart, offset }: { s: PublicState; onKart: (f: KartFn) => () => void; offset?: { current: number } }): JSX.Element {
  const kp = s.kart;
  const now = useNow(200) + (offset?.current ?? 0);
  if (!kp) return <p className="muted">Les karts s'installent…</p>;
  if (now < kp.go - COUNTDOWN_MS) return <KartGrid s={s} kp={kp} left={Math.max(0, Math.ceil((kp.go - COUNTDOWN_MS - now) / 1000))} />;
  return <KartRaceLive s={s} kp={kp} onKart={onKart} now={now} />;
}

/** Garage : la grille des pilotes choisis, avec portraits. */
function KartGrid({ s, kp, left }: { s: PublicState; kp: KartPublic; left: number }): JSX.Element {
  const track = TRACKS[kp.track];
  const humans = Object.entries(kp.entries).filter(([, e]) => !e.bot);
  const ready = humans.filter(([, e]) => e.ready).length;
  return (
    <div className="kgrid-wrap">
      <div className="garage-head">
        <div>
          <KartLogo />
          <p className="eyebrow">🏁 Le garage · {track.name} · {kp.laps} tour{kp.laps > 1 ? "s" : ""}</p>
          <p className="muted small">{track.blurb}</p>
        </div>
        <div className={`garage-clock mono${left <= 5 ? " low" : ""}`} aria-live="polite">Départ dans {left} s · {ready}/{humans.length} prêts</div>
      </div>
      <div className="kgrid">
        {humans.map(([id, e]) => (
          <div key={id} className={`kcard${e.ready ? " ready" : ""}`}>
            <PortraitImg pilot={e.pilot} size={84} />
            <span className="kname"><Avatar p={s.players[id]} size="sm" /> {s.players[id]?.name ?? "?"}</span>
            <span className="muted small">{PILOTS[e.pilot].name} · <span aria-label={KARTS[e.kart].name}>{KARTS[e.kart].emoji}</span> {KARTS[e.kart].name}</span>
            <span className="kready">{e.ready ? "✔ Prêt!" : "Choisit…"}</span>
          </div>
        ))}
        {!humans.length && <p className="muted">Personne au garage pour l'instant.</p>}
      </div>
    </div>
  );
}

type Feed = { id: number; text: string };

/** Course : carte, classement, fil des événements, fin forcée. */
function KartRaceLive({ s, kp, onKart, now }: { s: PublicState; kp: KartPublic; onKart: (f: KartFn) => () => void; now: number }): JSX.Element {
  const snaps = useRef<KartSnap[]>([]);
  const [rank, setRank] = useState<KartSnap[]>([]);
  const [feed, setFeed] = useState<Feed[]>([]);
  const sRef = useRef(s);
  sRef.current = s;

  useEffect(() => {
    let n = 0;
    const say = (text: string) => setFeed((f) => [...f.slice(-5), { id: n++, text }]);
    const off = onKart((m) => {
      if (m.t === "karts") { snaps.current = m.k; return; }
      if (m.t !== "kev") return;
      const ev = m.ev, who = (id: string) => nameOf(sRef.current, id);
      if (ev.k === "hit") say(ev.by === ev.to ? `${ITEMS[ev.item].emoji} ${who(ev.to)} a eu… ${who(ev.to)}!` : `${ITEMS[ev.item].emoji} ${who(ev.by)} a eu ${who(ev.to)}!`);
      else if (ev.k === "finish") say(ev.place === 1 ? `🏁 ${who(ev.id)} gagne le Grand Prix!` : `🏁 ${who(ev.id)} arrive ${ev.place}e.`);
      else if (ev.k === "mustard") say(`🟡 ${who(ev.from)} masque l'écran de ${ev.to.length} adversaire${ev.to.length > 1 ? "s" : ""}!`);
      else if (ev.k === "pie") say(`🥧 ${who(ev.from)} lance une tourtière sur ${who(ev.to)}!`);
    });
    // Le classement se rafraîchit 4 fois par seconde : assez pour le lire, sans faire de React à 15 images/s.
    const tick = setInterval(() => setRank([...snaps.current].sort((a, b) => a.place - b.place)), 250);
    return () => { off(); clearInterval(tick); };
  }, [onKart]);

  const light = lights(now, kp.go);
  const track = TRACKS[kp.track];
  const done = new Map(kp.finished.map((f) => [f.id, f]));
  const endIn = kp.endAt ? Math.max(0, Math.ceil((kp.endAt - now) / 1000)) : null;
  return (
    <div className="klive">
      <div className="kmap-box">
        <KartMap track={kp.track} s={s} snaps={snaps} />
        {light !== null && <div className={`klight${light === "go" ? " go" : ""}`} aria-live="assertive">{light === 0 ? "Prêts?" : light === "go" ? "Go!" : light}</div>}
      </div>
      <div className="kside">
        <p className="eyebrow">{track.name} · {kp.laps} tour{kp.laps > 1 ? "s" : ""}</p>
        {endIn !== null && <p className="kend" role="status">⏱️ Fin de la course dans <b className="mono">{endIn} s</b></p>}
        <ol className="kranking">
          {(rank.length ? rank : kp.order.map((id, i) => ({ id, place: i + 1, lap: 1 }) as KartSnap)).map((k) => {
            const e = kp.entries[k.id], f = done.get(k.id);
            return (
              <li key={k.id} className={f ? "done" : ""}>
                <b className="mono kplace">{f ? f.place : k.place}</b>
                {e && <PortraitImg pilot={e.pilot} size={28} />}
                <span className="kn">{nameOf(s, k.id)}</span>
                <span className="mono small">{f ? `🏁 ${chrono(f.time)}` : `Tour ${Math.min(k.lap, kp.laps)}/${kp.laps}`}</span>
              </li>
            );
          })}
        </ol>
        <ul className="kfeed" aria-label="Derniers événements">
          {feed.slice().reverse().map((f) => <li key={f.id}>{f.text}</li>)}
          {!feed.length && <li className="muted">La course vient de partir…</li>}
        </ul>
      </div>
    </div>
  );
}

/** Révélation : le classement final, bots compris (🤖), avec temps ou progression et points. */
export function KartReveal({ s, meId }: { s: PublicState; meId?: string }): JSX.Element {
  const r = s.reveal!, kp = s.kart, final = kp?.final;
  if (!kp || !final) return <p className="muted">Le classement arrive…</p>;
  // Révélé pendant le garage : la grille ne s'est jamais formée, personne n'a pris la piste.
  if (!final.length) return <p className="muted">🏁 Course annulée avant le départ : personne n'a pris la piste.</p>;
  return (
    <ol className="kreveal">
      {final.map((f) => {
        const e = kp.entries[f.id], pts = r.points[f.id];
        return (
          <li key={f.id} className={`ma-row kr${f.id === meId ? " me" : ""}${e?.bot ? " bot" : ""}`}>
            <b className="mono kplace">{f.place}</b>
            {e && <PortraitImg pilot={e.pilot} size={34} />}
            <span className="ma-txt">
              <b><Who s={s} id={f.id} e={e} /> {nameOf(s, f.id, false)}</b>
              <span className="meta">{e ? `${KARTS[e.kart].emoji} ${PILOTS[e.pilot].name}` : ""} · {f.time !== undefined ? `🏁 ${chrono(f.time)}` : `${Math.round(f.prog * 100)} % de la course`}</span>
            </span>
            <b className="mono">{e?.bot ? "" : pts !== undefined ? signed(pts) : ""}</b>
          </li>
        );
      })}
    </ol>
  );
}

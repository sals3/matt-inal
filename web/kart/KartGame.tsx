// 🏎️ Le Grand Prix Kart-offel sur l'écran du joueur : le garage, puis la course en plein cadre (feux, pilotage,
// objets, HUD, boutons tactiles) et la vue spectateur. La course elle-même tourne dans client.ts (sans React) ;
// ici, on choisit la phase, on lui passe l'état et les messages, et on affiche ce qu'elle publie.
import { useEffect, useRef, useState, type JSX, type PointerEvent as ReactPointerEvent } from "react";
import type { ClientMsg, Player, PublicState, Question } from "../../src/shared";
import { COUNTDOWN_MS } from "../../src/kart/rules";
import { ord, useNow, type useGame } from "../lib";
import { prepareTrack, RaceClient, raceClientFor, trackOf, type Hud, type TouchAction } from "./client";
import { entryPick, Garage, type Pick } from "./Garage";
import { placeLabel } from "./sim";

type Props = {
  q: Question; s: PublicState; me: Player; offset: { current: number }; done: boolean;
  send: (m: ClientMsg) => void; trySend: (m: ClientMsg) => boolean; onKart: ReturnType<typeof useGame>["onKart"];
};

export function KartGame({ q, s, me, offset, done, send, trySend, onKart }: Props): JSX.Element {
  // En course, les envois sont silencieux (≈ 15 positions/s) : hors ligne, le bandeau de Player.tsx suffit.
  // Remonté en pleine course (profil ouvert, puis fermé) : le même client, avec son objet en main.
  const [client] = useState(() => raceClientFor(`${q.id}:${s.startedAt}`, () => new RaceClient({ q, me, offset, send: trySend })));
  const [pick, setPick] = useState<Pick | null>(null);
  const now = useNow(200) + offset.current;
  const kp = s.kart;
  useEffect(() => onKart((m) => client.message(m)), [onKart, client]);
  useEffect(() => { client.update(s, done); }, [client, s, done]);
  // La texture du sol et le panorama se construisent pendant le garage (une fois l'écran du garage affiché). Dépend de la
  // piste (une chaîne), pas de `q` : chaque état diffusé refait l'objet, et repousserait la préparation jusqu'aux feux.
  const track = trackOf(q);
  useEffect(() => { const t = setTimeout(() => void prepareTrack(track), 400); return () => clearTimeout(t); }, [track]);

  if (!kp) return <p className="muted">Le Grand Prix se prépare…</p>;
  if (now < kp.go - COUNTDOWN_MS) {
    const mine = pick ?? entryPick(kp.entries[me.id]);
    const choose = (p: Pick) => { setPick(p); send({ t: "kpick", qid: q.id, pilot: p.pilot, kart: p.kart, ready: p.ready }); };
    return <Garage s={s} me={me} now={now} pick={mine} onPick={choose} />;
  }
  return <RaceView client={client} />;
}

const coarse = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

function RaceView({ client }: { client: RaceClient }): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null), mini = useRef<HTMLCanvasElement>(null), stage = useRef<HTMLDivElement>(null);
  const [hud, setHud] = useState<Hud | null>(null);
  const [touch, setTouch] = useState(coarse);
  const [full, setFull] = useState(false);
  useEffect(() => {
    client.attach(canvas.current!, mini.current, setHud);
    return () => client.detach();
  }, [client]);
  useEffect(() => { client.setTouch(touch); }, [client, touch]);   // accélération automatique dès le feu vert
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === stage.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.current?.requestFullscreen?.().catch(() => {});
  };
  return (
    <div className="kart-wrap">
      <div ref={stage} className={`kart-stage${touch ? " touch" : ""}${full ? " full" : ""}`} onPointerDown={(e) => { if (e.pointerType === "touch") setTouch(true); }}>
        <canvas ref={canvas} className="kart-canvas" aria-label="La course : flèches pour piloter, Espace pour déraper, X pour lancer ton objet" />
        <canvas ref={mini} className="kh-mini" aria-hidden="true" />
        {hud && <RaceHud h={hud} touch={touch} />}
        {touch && <TouchPad client={client} />}
        <button className="kh-full" onClick={toggleFull} aria-label={full ? "Quitter le plein écran" : "Plein écran"} title={full ? "Quitter le plein écran" : "Plein écran"}>{full ? "✕" : "⛶"}</button>
      </div>
    </div>
  );
}

function RaceHud({ h, touch }: { h: Hud; touch: boolean }): JSX.Element {
  const pl = placeLabel(h.place, h.total);
  return (
    <>
      <div className="kh-place" aria-live="polite">
        {h.place > 0 && <><b className="display">{pl.big}</b><span>{pl.of}</span></>}
        <small>Tour {h.lap}/{h.laps}</small>
      </div>
      <div className="kh-time mono">{h.time}</div>
      {h.endIn !== null && <div className={`kh-end${h.endIn <= 10 ? " low" : ""}`} role="status">⏱️ Fin de la course dans <b className="mono">{h.endIn} s</b></div>}
      {h.mode !== "watch" && (
        <div className={`kh-item${h.rolling ? " rolling" : ""}${h.item ? " full" : ""}`} aria-label={h.item ? "Objet en main" : "Pas d'objet"}>
          <span>{h.face}</span>
          {h.n > 1 && !h.rolling && <i>×{h.n}</i>}
          {!touch && <small>X</small>}
        </div>
      )}
      {h.msg && <div className="kh-msg" key={h.msg}>{h.msg}</div>}
      {h.bubble && <div className="kh-bubble">{h.bubble}</div>}
      {h.wrongWay && <div className="kh-alert">↩️ Mauvais sens!</div>}
      {h.pieWarn && <div className="kh-alert pie">🥧 Tourtière en approche!</div>}
      {h.mustard && <div className="kh-mustard" aria-label="Moutarde!"><i /><i /><i /><i /><i /></div>}
      {h.lights !== null && <Lights n={h.lights} />}
      {h.mode === "wait" && h.lights === null && <div className="kh-center">On te remet en piste…</div>}
      {h.finishBig && h.finish !== null && <div className="kh-finish display">🏁 {ord(h.finish)}!</div>}
      {h.mode === "watch" && <div className="kh-watch">{h.finish !== null ? `🏁 ${ord(h.finish)} · ` : ""}👀 Tu regardes {h.watching ?? "la course"}</div>}
      {h.over && <div className="kh-center">⏱️ Temps écoulé!</div>}
    </>
  );
}

/** Les feux : éteints (« Prêts? »), puis un, deux, trois rouges, et tout vert au départ. */
function Lights({ n }: { n: 0 | 1 | 2 | 3 | "go" }): JSX.Element {
  const lit = n === "go" ? 3 : n === 0 ? 0 : 4 - n;
  return (
    <div className={`kh-lights${n === "go" ? " go" : ""}`} aria-live="assertive">
      <div className="gantry">{[0, 1, 2].map((i) => <span key={i} className={i < lit ? "on" : ""} />)}</div>
      <b className="display" key={String(n)}>{n === "go" ? "PARTEZ!" : n === 0 ? "Prêts?" : n}</b>
    </div>
  );
}

/** Cellulaire : ◀ ▶ en bas à gauche, dérapage et objet en bas à droite (l'accélération est automatique). */
function TouchPad({ client }: { client: RaceClient }): JSX.Element {
  const bind = (a: TouchAction) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); client.press(a, true); },
    onPointerUp: () => client.press(a, false),
    onPointerCancel: () => client.press(a, false),
    onLostPointerCapture: () => client.press(a, false),
    onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
  });
  return (
    <>
      <div className="kt kt-left"><button {...bind("left")} aria-label="Tourner à gauche">◀</button><button {...bind("right")} aria-label="Tourner à droite">▶</button></div>
      <div className="kt kt-right"><button {...bind("drift")} aria-label="Déraper">💨</button><button {...bind("use")} aria-label="Lancer l'objet">🎁</button></div>
    </>
  );
}

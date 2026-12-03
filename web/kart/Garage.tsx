// Le garage du Grand Prix : choix du pilote-aliment et du kart, aperçu du pilote dans son kart qui tourne,
// bouton « Prêt! », chrono du garage et pilotes déjà choisis par l'équipe. Chaque changement envoie `kpick`.
import { useEffect, useRef, useState, type JSX } from "react";
import type { KartEntry, KartId, PilotId, Player, PublicState } from "../../src/shared";
import { KARTS } from "../../src/kart/physics";
import { COUNTDOWN_MS } from "../../src/kart/rules";
import { TRACKS } from "../../src/kart/track";
import { Avatar } from "../ui";
import { KartLogo, PortraitImg } from "./Portrait";
import { drawRacer, PILOTS } from "./sprites";

const PILOT_IDS = Object.keys(PILOTS) as PilotId[];
const KART_IDS = Object.keys(KARTS) as KartId[];
const STATS = ["Vitesse", "Accélération", "Maniabilité"] as const;

export type Pick = { pilot: PilotId; kart: KartId; ready: boolean };

/** Le pilote dans son kart, qui tourne sur lui-même (un angle de plus toutes les 220 ms). */
function Turntable({ pilot, kart, color, size }: { pilot: PilotId; kart: KartId; color: string; size: number }): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = devicePixelRatio || 1, c = cv.getContext("2d")!;
    cv.width = Math.round(size * dpr); cv.height = Math.round(size * dpr);
    let raf = 0;
    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, cv.width, cv.height);
      c.setTransform(dpr, 0, 0, dpr, size / 2 * dpr, size * 0.94 * dpr);
      c.fillStyle = "rgba(29,21,48,.16)";
      c.beginPath(); c.ellipse(0, -size * 0.04, size * 0.42, size * 0.08, 0, 0, Math.PI * 2); c.fill();
      drawRacer(c, pilot, kart, color, Math.floor(t / 220) % 8, size * 0.9, { fx: 0, now: t, steer: 0 });
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [pilot, kart, color, size]);
  return <canvas ref={ref} className="turntable" style={{ width: size, height: size }} aria-hidden="true" />;
}

const Stars = ({ n }: { n: number }) => <span className="kstars" aria-label={`${n} sur 3`}>{"★".repeat(n)}<span className="off">{"★".repeat(3 - n)}</span></span>;

export function Garage({ s, me, now, pick, onPick }: { s: PublicState; me: Player; now: number; pick: Pick | null; onPick: (p: Pick) => void }): JSX.Element {
  const kp = s.kart!, track = TRACKS[kp.track];
  const left = Math.max(0, Math.ceil((kp.go - COUNTDOWN_MS - now) / 1000));
  const team = Object.entries(kp.entries).filter(([, e]) => !e.bot);
  const others = (pilot: PilotId) => team.filter(([id, e]) => id !== me.id && e.pilot === pilot).map(([id]) => s.players[id]).filter((p): p is Player => !!p);
  return (
    <div className="garage">
      <div className="garage-head">
        <div>
          <KartLogo />
          <p className="eyebrow">🏁 Le garage · {track.name} · {kp.laps} tour{kp.laps > 1 ? "s" : ""}</p>
          <p className="muted small">{track.blurb}</p>
        </div>
        <div className={`garage-clock mono${left <= 5 ? " low" : ""}`} aria-live="polite">Départ dans {left} s</div>
      </div>
      {!pick ? (
        <div className="garage-watch card-ish"><b>👀 Tu regardes cette course-là.</b><span className="muted small">La grille est pleine (ou tu es arrivé après le départ) : la caméra suivra le meneur.</span></div>
      ) : (
        <div className="garage-body">
          <div className="garage-preview">
            <Turntable pilot={pick.pilot} kart={pick.kart} color={me.color} size={210} />
            <b className="display">{PILOTS[pick.pilot].name}</b>
            <span className="muted small">{KARTS[pick.kart].emoji} {KARTS[pick.kart].name}</span>
            <q className="small">{PILOTS[pick.pilot].quips.pass}</q>
            <button className={`btn ${pick.ready ? "ghost" : "primary"} ready-btn`} onClick={() => onPick({ ...pick, ready: !pick.ready })}>
              {pick.ready ? "✔ Prêt! (changer d'idée)" : "Prêt!"}
            </button>
            {pick.ready && <span className="muted small">On part dès que tout le monde est prêt.</span>}
          </div>
          <div className="garage-picks">
            <span className="flabel">Ton pilote</span>
            <div className="pilot-grid" role="radiogroup" aria-label="Pilote">
              {PILOT_IDS.map((id) => (
                <button key={id} role="radio" aria-checked={pick.pilot === id} className="pilot-card" onClick={() => onPick({ ...pick, pilot: id })}>
                  <PortraitImg pilot={id} size={64} />
                  <b>{PILOTS[id].name}</b>
                  <span className="muted">{PILOTS[id].food}</span>
                  {others(id).length > 0 && <span className="pilot-taken">{others(id).slice(0, 3).map((p) => <Avatar key={p.id} p={p} size="sm" />)}</span>}
                </button>
              ))}
            </div>
            <span className="flabel">Ton kart</span>
            <div className="kart-grid" role="radiogroup" aria-label="Kart">
              {KART_IDS.map((id) => (
                <button key={id} role="radio" aria-checked={pick.kart === id} className="kart-card" onClick={() => onPick({ ...pick, kart: id })}>
                  <span className="kart-emoji" aria-hidden="true">{KARTS[id].emoji}</span>
                  <b>{KARTS[id].name}</b>
                  <span className="kart-stats">
                    {STATS.map((label, k) => <span key={label}><span>{label}</span><Stars n={KARTS[id].stars[k]} /></span>)}
                  </span>
                </button>
              ))}
            </div>
            <p className="kart-keys small"><kbd>↑</kbd> accélère · <kbd>↓</kbd> freine · <kbd>←</kbd> <kbd>→</kbd> tourne · <kbd>Espace</kbd> dérape (relâche pour un mini-turbo) · <kbd>X</kbd> lance ton objet (<kbd>↓</kbd> + <kbd>X</kbd> : derrière). Accélère pile au « 1 » des feux pour un départ canon!</p>
          </div>
        </div>
      )}
      <div className="garage-team">
        <span className="flabel">La grille de l'équipe</span>
        <div className="team-picks">
          {team.map(([id, e]) => (
            <span key={id} className={`team-pick${e.ready ? " ready" : ""}`}>
              <Avatar p={s.players[id]} size="sm" />
              <span className="team-name">{s.players[id]?.name ?? "?"}</span>
              <PortraitImg pilot={e.pilot} size={26} />
              <span aria-label={KARTS[e.kart].name}>{KARTS[e.kart].emoji}</span>
              <span className="team-ready">{e.ready ? "✔" : "…"}</span>
            </span>
          ))}
        </div>
        <span className="muted small">Les places libres seront prises par les pilotes de l'ordinateur.</span>
      </div>
    </div>
  );
}

/** Le choix initial vient du serveur (pilote tiré au hasard, kart équilibré) ; ensuite, le choix local fait foi. */
export function entryPick(e: KartEntry | undefined): Pick | null {
  return e ? { pilot: e.pilot, kart: e.kart, ready: e.ready } : null;
}

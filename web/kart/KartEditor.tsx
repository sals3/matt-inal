// 🏎️ L'éditeur du Grand Prix (piste, tours, bots) et son aperçu téléphone.
import { useMemo, type JSX } from "react";
import type { Question, TrackId } from "../../src/shared";
import { GARAGE_MS, COUNTDOWN_MS, kartLaps } from "../../src/kart/rules";
import { trackGeom, TRACKS } from "../../src/kart/track";

/** Chronos proposés à Matt (la course s'y ajoute au garage de 20 s et aux feux de 4 s). */
export const KART_TIMES = [120, 150, 180, 210, 240];
const LAPS = [2, 3, 4];
const TRACK_IDS = Object.keys(TRACKS) as TrackId[];
/** Durée d'un tour des bots (les plus lents), arrondie : sert à vérifier que le chrono laisse le temps de finir. */
const LAP_SECONDS: Record<TrackId, number> = { cafeteria: 50, cabane: 40 };
const LEAD_SECONDS = (GARAGE_MS + COUNTDOWN_MS) / 1000;

const trackOf = (q: Question): TrackId => (q.data.track && Object.hasOwn(TRACKS, q.data.track) ? q.data.track : "cafeteria");

/** Mini-carte de la piste : la ligne centrale, à la largeur de la route, et le départ. */
function MiniMap({ id }: { id: TrackId }): JSX.Element {
  const { d, box, w, start } = useMemo(() => {
    const g = trackGeom(id), b = g.bounds, pad = g.def.width * 1.5;
    let d = "";
    for (let i = 0; i < g.n; i += 2) d += `${i ? "L" : "M"}${g.x[i]!.toFixed(1)} ${g.y[i]!.toFixed(1)}`;
    return { d: `${d}Z`, box: `${b.minX - pad} ${b.minY - pad} ${b.maxX - b.minX + 2 * pad} ${b.maxY - b.minY + 2 * pad}`, w: g.def.width, start: { x: g.x[0]!, y: g.y[0]! } };
  }, [id]);
  const th = TRACKS[id].theme;
  return (
    <svg className="minimap" viewBox={box} role="img" aria-label={`Tracé de ${TRACKS[id].name}`} style={{ background: th.offBase }}>
      <path d={d} fill="none" stroke={th.curbA} strokeWidth={w + 5} strokeLinejoin="round" />
      <path d={d} fill="none" stroke={th.road} strokeWidth={w} strokeLinejoin="round" />
      <circle cx={start.x} cy={start.y} r={w * 0.55} fill="#fff" stroke="#1d1530" strokeWidth={3} />
    </svg>
  );
}

/** Le temps de course dont les bots ont besoin, et le prochain chrono qui le permet (si le chrono choisi est trop court). */
export function kartTimeHint(q: Pick<Question, "timeLimit" | "data">): { need: number; ok: boolean; next: number | null } {
  const need = kartLaps(q) * LAP_SECONDS[q.data.track && Object.hasOwn(LAP_SECONDS, q.data.track) ? q.data.track : "cafeteria"] + LEAD_SECONDS;
  return { need, ok: need <= q.timeLimit, next: KART_TIMES.find((t) => t >= need) ?? null };
}

export function KartEditor({ q, patchData }: { q: Question; patchData: (d: Partial<Question["data"]>) => void }): JSX.Element {
  const track = trackOf(q), laps = kartLaps(q), hint = kartTimeHint(q);
  return (
    <div className="field"><span className="flabel">La piste</span>
      <div className="scene-pick">
        {TRACK_IDS.map((id) => (
          <button key={id} className="scene-card track-card" aria-pressed={track === id} onClick={() => patchData({ track: id })}>
            <MiniMap id={id} /><b>{TRACKS[id].name}</b><span className="muted small">{TRACKS[id].blurb}</span>
          </button>
        ))}
      </div>
      <span className="flabel">Nombre de tours</span>
      <div className="types">{LAPS.map((n) => <button key={n} className="type" aria-pressed={laps === n} onClick={() => patchData({ laps: n })}>{n} tours</button>)}</div>
      <label className="toggle"><input type="checkbox" checked={q.data.bots !== false} onChange={(e) => patchData({ bots: e.target.checked })} /> 🤖 Compléter la grille avec des bots</label>
      <span className="muted small">
        Compte ≈ 50 s par tour à la Cafétéria (≈ 40 s à la Cabane) + 24 s de garage. Pour {laps} tour{laps > 1 ? "s" : ""} à {TRACKS[track].name} : ≈ {Math.round(hint.need)} s.
      </span>
      {!hint.ok && (
        <span className="kwarn" role="alert">⚠️ {q.timeLimit} s, c'est court : les bots risquent de ne pas finir.{hint.next ? ` Essaie ${hint.next} s.` : " Enlève un tour."}</span>
      )}
      <span className="muted small">Chacun choisit son pilote-aliment et son kart au garage (20 s). Arrivée : 1 000 + bonus vitesse + podium (200, 100, 50) ; sinon une part de 700 selon la progression. Le podium se joue entre humains : les bots ne gagnent aucun point.</span>
    </div>
  );
}

export function KartPreview({ q }: { q: Question }): JSX.Element {
  const track = trackOf(q), laps = kartLaps(q);
  return (
    <>
      <MiniMap id={track} />
      <p className="small muted">🏎️ {TRACKS[track].name} · {laps} tour{laps > 1 ? "s" : ""}{q.data.bots === false ? "" : " · grille complétée par des bots"}. Flèches ou boutons pour piloter, 💨 pour déraper, 🎁 pour lancer ton objet.</p>
    </>
  );
}

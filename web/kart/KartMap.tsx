// La carte vue de dessus de l'écran de Matt : la texture du sol (buildFloor) réduite, et chaque kart en pastille portrait.
// Dessin direct sur un canvas à chaque image : les instantanés arrivent ≈ 15 fois par seconde, React n'y touche pas.
import { useEffect, useMemo, useRef, type JSX, type MutableRefObject } from "react";
import type { KartSnap, PilotId, PublicState, TrackId } from "../../src/shared";
import { trackGeom } from "../../src/kart/track";
import { floorFor, prepareTrack } from "./client";
import { canvas as makeCanvas } from "./paint";
import { drawPortrait } from "./sprites";

const MAP = 960;   // px : largeur du canvas (il s'adapte ensuite à la largeur disponible en CSS)
const MARGIN = 28; // m : le tour de piste gardé autour du tracé (la texture est carrée, la piste ne la remplit pas)
const DOT = 17;    // px : rayon d'une pastille

/** Un portrait de pilote réduit, dessiné une fois (12 pastilles × 15 images/s sans refaire les dégradés). */
const portraits = new Map<PilotId, HTMLCanvasElement>();
function portraitOf(pilot: PilotId): HTMLCanvasElement {
  let c = portraits.get(pilot);
  if (!c) {
    c = makeCanvas(DOT * 4, DOT * 4);
    drawPortrait(c.getContext("2d")!, pilot, DOT * 4);
    portraits.set(pilot, c);
  }
  return c;
}

/** La carte : `snaps` est tenu à jour par le parent (dernier instantané reçu), `s` donne pilotes et couleurs. */
export function KartMap({ track, s, snaps }: { track: TrackId; s: PublicState; snaps: MutableRefObject<KartSnap[]> }): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  const sRef = useRef(s);
  sRef.current = s;
  // Le cadre : le tracé et sa marge, pas toute la texture carrée.
  const view = useMemo(() => {
    const b = trackGeom(track).bounds, span = Math.max(b.maxX - b.minX, b.maxY - b.minY);
    // La texture couvre un carré de côté `span` centré sur le tracé : on ne déborde pas, même dans la marge.
    const tx = (b.minX + b.maxX - span) / 2, ty = (b.minY + b.maxY - span) / 2;
    const x0 = Math.max(b.minX - MARGIN, tx), y0 = Math.max(b.minY - MARGIN, ty);
    const w = Math.min(b.maxX + MARGIN, tx + span) - x0, h = Math.min(b.maxY + MARGIN, ty + span) - y0;
    return { x0, y0, w, h, px: Math.round((MAP * h) / w) };
  }, [track]);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    let stop = false, raf = 0, base: HTMLCanvasElement | null = null, floor: ReturnType<typeof floorFor> | null = null;
    const c = cv.getContext("2d")!;
    void prepareTrack(track).then(() => {
      if (stop) return;
      floor = floorFor(track);
      base = makeCanvas(MAP, view.px);
      const b = base.getContext("2d")!;
      b.imageSmoothingQuality = "high";
      const t = floor.scale;
      b.drawImage(floor.canvas, (view.x0 - floor.minX) * t, (view.y0 - floor.minY) * t, view.w * t, view.h * t, 0, 0, MAP, view.px);
    });
    const frame = () => {
      raf = requestAnimationFrame(frame);
      c.clearRect(0, 0, MAP, view.px);
      if (!base || !floor) return;
      c.drawImage(base, 0, 0);
      const k = sRef.current.kart, k2 = k?.entries ?? {};
      const k0 = MAP / view.w;
      // Le meneur dessiné en dernier, par-dessus.
      for (const sn of [...snaps.current].sort((a, b) => b.place - a.place)) {
        const e = k2[sn.id];
        if (!e) continue;
        const x = (sn.x - view.x0) * k0, y = (sn.y - view.y0) * k0;
        const color = sRef.current.players[sn.id]?.color ?? "#ffffff";
        c.save();
        c.translate(x, y);
        c.fillStyle = "rgba(0,0,0,.35)"; c.beginPath(); c.arc(2, 3, DOT, 0, Math.PI * 2); c.fill();
        c.save(); c.beginPath(); c.arc(0, 0, DOT, 0, Math.PI * 2); c.clip();
        c.drawImage(portraitOf(e.pilot), -DOT, -DOT, DOT * 2, DOT * 2);
        c.restore();
        c.lineWidth = 4; c.strokeStyle = e.bot ? "#ffffff" : color;
        if (e.bot) c.setLineDash([5, 4]);
        c.beginPath(); c.arc(0, 0, DOT, 0, Math.PI * 2); c.stroke();
        c.setLineDash([]);
        c.font = "700 15px system-ui, sans-serif"; c.textAlign = "center";
        c.lineWidth = 4; c.strokeStyle = "rgba(20,12,40,.85)"; c.fillStyle = "#fff";
        c.strokeText(String(sn.place), 0, -DOT - 5); c.fillText(String(sn.place), 0, -DOT - 5);
        c.restore();
      }
    };
    raf = requestAnimationFrame(frame);
    return () => { stop = true; cancelAnimationFrame(raf); };
  }, [track, snaps, view]);

  return <canvas ref={ref} className="kmap" width={MAP} height={view.px} role="img" aria-label="La piste vue de dessus, avec les karts" />;
}

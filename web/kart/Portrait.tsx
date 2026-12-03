// Portrait d'un pilote du Grand Prix : l'illustration /kart-art/<pilote>.png si elle existe (facultative),
// sinon le portrait dessiné par code (sprites.ts) dans un canvas. Et le logo /kart-art/logo.png, s'il est là.
import { useEffect, useRef, useState, type JSX } from "react";
import type { PilotId } from "../../src/shared";
import { drawPortrait, PILOTS } from "./sprites";

/** Illustrations absentes : on ne les redemande pas à chaque portrait. */
const missing = new Set<PilotId>();

export function PortraitImg({ pilot, size }: { pilot: PilotId; size: number }): JSX.Element {
  const [, setMissed] = useState(0);
  const ref = useRef<HTMLCanvasElement>(null);
  const drawn = missing.has(pilot);
  useEffect(() => {
    const cv = ref.current;
    if (!drawn || !cv) return;
    const dpr = devicePixelRatio || 1, n = Math.round(size * dpr);
    cv.width = n; cv.height = n;
    const c = cv.getContext("2d")!;
    c.setTransform(n / size, 0, 0, n / size, 0, 0);
    drawPortrait(c, pilot, size);
  }, [drawn, pilot, size]);
  const label = `${PILOTS[pilot].name} (${PILOTS[pilot].food})`;
  if (drawn) return <canvas ref={ref} style={{ width: size, height: size }} role="img" aria-label={label} />;
  return (
    <img src={`/kart-art/${pilot}.png`} width={size} height={size} alt={label} draggable={false}
      onError={() => { missing.add(pilot); setMissed((n) => n + 1); }} />
  );
}

/** Le logo : inconnu (on essaie), là (affiché tout de suite) ou absent (on ne le redemande plus). */
let logo: "unknown" | "ok" | "missing" = "unknown";

/**
 * Le logo du Grand Prix (/kart-art/logo.png), au-dessus du titre du garage. Caché tant qu'il n'est pas chargé (pas
 * d'icône d'image brisée, pas de saut de mise en page) ; absent : rien, le titre texte reste seul.
 */
export function KartLogo(): JSX.Element | null {
  const [, setState] = useState(logo);
  if (logo === "missing") return null;
  const settle = (to: "ok" | "missing") => { logo = to; setState(to); };
  return (
    <img className="klogo" src="/kart-art/logo.png" alt="Le Grand Prix Merguez-di" draggable={false}
      style={logo === "ok" ? undefined : { display: "none" }}
      onLoad={() => settle("ok")} onError={() => settle("missing")} />
  );
}

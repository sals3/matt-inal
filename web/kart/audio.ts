// Le son du Grand Prix : un bruit de moteur synthétisé (dents de scie filtrées, plus une sous-octave carrée)
// dont la hauteur suit la vitesse du kart. Les petits sons d'objets passent par `sfx` (web/lib.ts).
// Arrêté (oscillateurs stoppés) quand la course est finie, le son désactivé (isSoundOn) ou l'onglet caché ; rien ne
// casse si le navigateur n'a pas d'audio.
import { audioContext, isSoundOn } from "../lib";

const IDLE_HZ = 46;          // au ralenti
const HZ_PER_MS = 4.4;       // Hz par m/s : ≈ 170 Hz à 28 m/s
const BOOST_UP = 1.18;       // un turbo fait monter le régime
const VOLUME = 0.032;

export interface Engine {
  /** À chaque image : vitesse (m/s), turbo en cours, moteur en marche (faux : on l'arrête en douceur). */
  set(v: number, boosted: boolean, running: boolean): void;
  stop(): void;
}

/** Ce dont le moteur a besoin du navigateur (remplaçable dans les tests). */
export interface EngineDeps { ctx: () => AudioContext | null; soundOn: () => boolean; hidden: () => boolean }
const BROWSER: EngineDeps = { ctx: audioContext, soundOn: isSoundOn, hidden: () => typeof document !== "undefined" && document.hidden };

export function createEngine(deps: EngineDeps = BROWSER): Engine {
  let nodes: { saw: OscillatorNode; sub: OscillatorNode; filter: BiquadFilterNode; gain: GainNode; ac: AudioContext } | null = null;
  let lastHz = 0, lastVol = -1, lastCut = 0;

  const start = () => {
    const ac = deps.ctx();
    if (!ac) return null;
    const saw = ac.createOscillator(), sub = ac.createOscillator(), subGain = ac.createGain(), filter = ac.createBiquadFilter(), gain = ac.createGain();
    saw.type = "sawtooth"; sub.type = "square";
    saw.frequency.value = IDLE_HZ; sub.frequency.value = IDLE_HZ / 2;
    subGain.gain.value = 0.35;
    filter.type = "lowpass"; filter.frequency.value = 500; filter.Q.value = 4;
    gain.gain.value = 0;
    saw.connect(filter); sub.connect(subGain).connect(filter); filter.connect(gain).connect(ac.destination);
    saw.start(); sub.start();
    return { saw, sub, filter, gain, ac };
  };

  const stop = () => {
    if (!nodes) return;
    const { saw, sub, gain, ac } = nodes, t = ac.currentTime;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setTargetAtTime(0, t, 0.08);
    saw.stop(t + 0.5); sub.stop(t + 0.5);
    nodes = null; lastHz = 0; lastVol = -1; lastCut = 0;
  };

  return {
    set(v, boosted, running) {
      // Course finie, son coupé ou onglet caché : on arrête les oscillateurs (pas de nœuds muets qui tournent).
      if (!running || !deps.soundOn() || deps.hidden()) { stop(); return; }
      if (!nodes) { nodes = start(); if (!nodes) return; }
      const { saw, sub, filter, gain, ac } = nodes, t = ac.currentTime;
      const hz = (IDLE_HZ + Math.abs(v) * HZ_PER_MS) * (boosted ? BOOST_UP : 1);
      // Le réglage ne bouge que si ça s'entend : on ne remplit pas la file d'automatisation à chaque image.
      if (Math.abs(hz - lastHz) > 0.5) {
        lastHz = hz;
        saw.frequency.setTargetAtTime(hz, t, 0.06);
        sub.frequency.setTargetAtTime(hz / 2, t, 0.06);
      }
      const cut = 380 + Math.abs(v) * 38 + (boosted ? 500 : 0);
      if (Math.abs(cut - lastCut) > 10) { lastCut = cut; filter.frequency.setTargetAtTime(cut, t, 0.08); }
      const vol = VOLUME * (0.55 + Math.min(1, Math.abs(v) / 30) * 0.45);
      if (Math.abs(vol - lastVol) > 0.0005) { lastVol = vol; gain.gain.setTargetAtTime(vol, t, 0.08); }
    },
    stop,
  };
}

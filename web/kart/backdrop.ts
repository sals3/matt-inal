// Le décor lointain du Grand Prix (navigateur seulement) : ciel, nuages et panorama 360° dessiné par code,
// une fois par piste — mur de cafétéria (fenêtres, menu du jour, cantine) ou montagnes, forêt et cabane à sucre.
// Il défile avec l'angle de la caméra ; render.ts (drawWorld) l'appelle avant de dessiner le sol.
import type { TrackGeom, TrackTheme } from "../../src/kart/track";
import type { Cam } from "./camera";
import { canvas, ctx2d, hash2, hex, rgba, rng, TAU } from "./paint";

const DISPLAY = `"Shrikhand"`, BODY = `"Instrument Sans", system-ui, sans-serif`;

/* ---------- Le décor lointain ---------- */

// Le panorama couvre 360° : PANO_K px par radian ; il monte de l'horizon jusqu'au haut d'un écran 16:9.
// Il est découpé en tuiles de 2048 px (les très grands canvas ne passent pas dans la carte graphique).
const PANO_K = 1200;
const PANO_W = Math.round(TAU * PANO_K);
const PANO_H = 320;
const STRIP_TILE = 2048;
const CLOUD_DRIFT = 0.004;                 // px de panorama par ms

interface Strip { tiles: HTMLCanvasElement[]; r: number /* px d'image par px de panorama */; h: number }
interface Pano { far: Strip; clouds: Strip; ceiling: string | null; sun: number | null; smoke: { x: number; y: number; rgb: string; size: number }[] }

type Put = (x: number, w: number, fn: () => void) => void;

// Peint une bande périodique : `paint` dessine en px de panorama ; `put` place un élément en gérant le bouclage.
function strip(h: number, r: number, paint: (c: CanvasRenderingContext2D, put: Put, x0: number, x1: number) => void): Strip {
  const full = Math.round(PANO_W * r), tiles: HTMLCanvasElement[] = [];
  for (let i = 0; i * STRIP_TILE < full; i++) {
    const t0 = i * STRIP_TILE, t1 = Math.min(full, t0 + STRIP_TILE);
    const cv = canvas(t1 - t0 + 1, Math.ceil(h * r)), c = ctx2d(cv);   // + 1 colonne de recouvrement
    const x0 = t0 / r, x1 = (t1 + 1) / r;
    const put: Put = (x, w, fn) => {
      for (const ox of [x - PANO_W, x, x + PANO_W]) {
        if (ox + w < x0 || ox > x1) continue;
        c.save(); c.translate(ox, 0); fn(); c.restore();
      }
    };
    c.setTransform(r, 0, 0, r, -t0, 0);
    paint(c, put, x0, x1);
    tiles.push(cv);
  }
  return { tiles, r, h };
}

// Copie à l'écran la part visible d'une bande, à partir du px de panorama `left` (bord gauche de l'écran).
function blit(ctx: CanvasRenderingContext2D, st: Strip, left: number, top: number, s: number, w: number) {
  const full = PANO_W * st.r;
  let x = (((left * st.r) % full) + full) % full, dx = 0;
  for (let guard = 0; dx < w && guard < 16; guard++) {
    const i = Math.min(st.tiles.length - 1, Math.floor(x / STRIP_TILE)), tile = st.tiles[i]!, t0 = i * STRIP_TILE;
    const end = Math.min(full, t0 + STRIP_TILE), take = Math.min(end - x, ((w - dx) / s) * st.r);
    if (take > 1e-6) {
      const sw = Math.min(take + 1, tile.width - (x - t0));
      ctx.drawImage(tile, x - t0, 0, sw, tile.height, dx, top, (sw / st.r) * s, (tile.height / st.r) * s);
      dx += (take / st.r) * s;
    }
    x = take >= end - x - 1e-6 ? end % full : x + take;
  }
}

const panos = new Map<string, Pano>();
const fontWait = new Set<string>();

function panoFor(g: TrackGeom): Pano {
  const id = g.def.id, hit = panos.get(id);
  if (hit) return hit;
  const th = g.def.theme, p = th.background === "cafeteria" ? cafeteriaPano(th) : mountainPano(th);
  panos.set(id, p);
  // La police d'affichage arrive peut-être après le premier dessin : on repeint une fois qu'elle est là.
  if (!fontWait.has(id) && !document.fonts.check(`30px ${DISPLAY}`)) {
    fontWait.add(id);
    document.fonts.load(`30px ${DISPLAY}`).then(() => panos.delete(id), () => {});
  }
  return p;
}

/** Construit d'avance le panorama de la piste (au garage, une fois la police d'affichage chargée) : rien de lourd en course. */
export function prebuildBackdrop(g: TrackGeom): void {
  panoFor(g);
}

// Abscisse à l'écran d'un point du panorama (en tenant compte du bouclage), `margin` px de panorama à gauche.
function panoX(x: number, left: number, s: number, margin: number): number {
  let d = (((x - left) % PANO_W) + PANO_W) % PANO_W;
  if (d > PANO_W - margin) d -= PANO_W;
  return d * s;
}

/** Ciel, soleil, nuages, panorama qui défile avec l'angle de la caméra, vapeur de la cabane, brume à l'horizon. */
export function drawBackdrop(ctx: CanvasRenderingContext2D, cam: Cam, g: TrackGeom, now: number) {
  const th = g.def.theme, p = panoFor(g), hz = cam.horizon, w = cam.w;
  const s = cam.focal / PANO_K, top = hz - PANO_H * s, left = cam.a * PANO_K - w / 2 / s;
  ctx.save();
  const sky = ctx.createLinearGradient(0, 0, 0, hz);
  sky.addColorStop(0, th.skyTop); sky.addColorStop(1, th.skyBottom);
  ctx.fillStyle = sky; ctx.fillRect(0, 0, w, hz);
  if (p.sun !== null) {
    const x = panoX(p.sun, left, s, 300), y = top + 96 * s;
    if (x > -200 * s && x < w + 200 * s) {
      const glow = ctx.createRadialGradient(x, y, 0, x, y, 170 * s);
      glow.addColorStop(0, "rgba(255,251,232,0.95)"); glow.addColorStop(0.18, "rgba(255,246,214,0.55)"); glow.addColorStop(1, "rgba(255,246,214,0)");
      ctx.fillStyle = glow; ctx.fillRect(x - 170 * s, y - 170 * s, 340 * s, 340 * s);
      ctx.fillStyle = "#fffdf4"; ctx.beginPath(); ctx.arc(x, y, 18 * s, 0, TAU); ctx.fill();
    }
  }
  blit(ctx, p.clouds, left + now * CLOUD_DRIFT, top, s, w);
  blit(ctx, p.far, left, top, s, w);
  if (p.ceiling && top > 0) { ctx.fillStyle = p.ceiling; ctx.fillRect(0, 0, w, Math.ceil(top)); }
  // Vapeur de la cabane (l'évaporateur bouille) et fumée de la cheminée.
  for (const sm of p.smoke) {
    const x = panoX(sm.x, left, s, 200);
    if (x < -120 * s || x > w + 120 * s) continue;
    for (let i = 0; i < 8; i++) {
      const t = (now / 2800 + i / 8) % 1, a = 0.5 * (1 - t) * Math.min(1, t * 6);
      ctx.fillStyle = `rgba(${sm.rgb},${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x + (t * 30 + Math.sin(t * 7 + i) * 4) * s, top + (sm.y - t * 80) * s, (sm.size + t * 16) * s, 0, TAU);
      ctx.fill();
    }
  }
  // Brume au ras de l'horizon : le décor se fond dans le sol qui s'efface au loin.
  const F = hex(th.skyBottom), hh = Math.max(6, (hz - top) * 0.16);
  const haze = ctx.createLinearGradient(0, hz - hh, 0, hz);
  haze.addColorStop(0, rgba(F, 0)); haze.addColorStop(1, rgba(F, 0.8));
  ctx.fillStyle = haze; ctx.fillRect(0, hz - hh, w, hh);
  ctx.restore();
}

// Nuages ronds à fond plat, en demi-résolution (ils sont flous de toute façon).
function cloudStrip(seed: number, count: number, yMax: number): Strip {
  const r = rng(seed);
  const list = Array.from({ length: count }, (_, i) => {
    const w = 110 + r() * 190, y = 34 + r() * (yMax - 34);
    const n = 5 + Math.floor(r() * 4);
    const puffs = Array.from({ length: n }, (_, k) => {
      const t = k / (n - 1), rad = (0.16 + Math.sin(Math.PI * t) * 0.3 + r() * 0.1) * w * 0.5;   // plus gros au milieu
      return { x: t * w * 0.8 + w * 0.1, y: -rad * (0.35 + r() * 0.3), r: rad };
    });
    return { x: (i + r() * 0.7) * (PANO_W / count), y, w, puffs };
  });
  return strip(PANO_H, 0.5, (c, put) => {
    for (const cl of list) put(cl.x, cl.w, () => {
      const g = c.createLinearGradient(0, cl.y - cl.w * 0.35, 0, cl.y);
      g.addColorStop(0, "rgba(255,255,255,0.95)"); g.addColorStop(1, "rgba(222,232,243,0.9)");
      c.save(); c.beginPath(); c.rect(-20, 0, cl.w + 40, cl.y); c.clip();
      c.fillStyle = g; c.beginPath();
      for (const p of cl.puffs) { c.moveTo(p.x + p.r, cl.y + p.y); c.arc(p.x, cl.y + p.y, p.r, 0, TAU); }
      c.fill(); c.restore();
    });
  });
}

/* ----- La cafétéria : mur en blocs peints, fenêtres, menu du jour, cantine ----- */

function cafeteriaPano(th: TrackTheme): Pano {
  const CEIL = 36, RAIL = 228, BASE = 306;      // bas du plafond, cimaise, plinthe (l'horizon est à 320)
  const fixed: Record<string, number> = { menu: 640, clock: 220, poster: 240, door: 320, banner: 660, board: 400, counter: 760 };
  const order = ["menu", "win", "win", "clock", "win", "poster", "win", "door", "win", "win", "banner", "win", "board", "win", "counter", "win", "win"];
  const wins = order.filter((k) => k === "win").length;
  const winW = (PANO_W - Object.values(fixed).reduce((a, b) => a + b, 0)) / wins;
  let at = 0;
  const bays = order.map((kind, i) => { const w = fixed[kind] ?? winW, b = { kind, x: at, w, seed: i * 31 + 7 }; at += w; return b; });
  const flags = [th.curbA, "#f5f5f5", th.offAlt, "#f2c230"];

  const far = strip(PANO_H, 1, (c, put, x0, x1) => {
    const w = x1 - x0;
    // Plafond en tuiles acoustiques.
    c.fillStyle = "#e6e1d5"; c.fillRect(x0, 0, w, CEIL);
    c.fillStyle = "#d4cebf";
    for (let x = Math.floor(x0 / 60) * 60; x < x1; x += 60) c.fillRect(x, 0, 2, CEIL);
    c.fillRect(x0, 17, w, 2);
    c.fillStyle = "#c9c1ae"; c.fillRect(x0, CEIL - 4, w, 4);
    // Mur : blocs de béton peints crème en haut, sarcelle en bas, cimaise, plinthe.
    const wall = c.createLinearGradient(0, CEIL, 0, RAIL);
    wall.addColorStop(0, "#e2d1ac"); wall.addColorStop(0.12, "#efdfbb"); wall.addColorStop(1, "#f3e5c6");
    c.fillStyle = wall; c.fillRect(x0, CEIL, w, RAIL - CEIL);
    c.fillStyle = "#2f7d79"; c.fillRect(x0, RAIL, w, BASE - RAIL);
    c.fillStyle = "rgba(60,40,10,0.07)";
    for (let y = CEIL + 18, row = 0; y < RAIL; y += 19, row++) {
      c.fillRect(x0, y, w, 1.5);
      for (let x = Math.floor(x0 / 44) * 44 + (row % 2) * 22; x < x1; x += 44) c.fillRect(x, y - 19, 1.5, 19);
    }
    c.fillStyle = "rgba(0,30,30,0.12)";
    for (let x = Math.floor(x0 / 44) * 44; x < x1; x += 44) c.fillRect(x, RAIL + 4, 1.5, BASE - RAIL - 4);
    c.fillStyle = "#f7ecd3"; c.fillRect(x0, RAIL - 7, w, 7);
    c.fillStyle = "#1f5552"; c.fillRect(x0, RAIL, w, 3);
    c.fillStyle = "#1c3a39"; c.fillRect(x0, BASE, w, PANO_H - BASE);
    c.fillStyle = "#3d6664"; c.fillRect(x0, BASE, w, 2);
    // Néons du plafond.
    const lights = 26, lw = PANO_W / lights;
    for (let i = 0; i < lights; i++) put(i * lw + lw / 2 - 75, 150, () => {
      c.shadowColor = "rgba(255,248,215,0.95)"; c.shadowBlur = 16;
      c.fillStyle = "#fffef6"; c.fillRect(0, 9, 150, 12);
      c.shadowBlur = 0; c.fillStyle = "rgba(200,190,170,0.6)"; c.fillRect(0, 20, 150, 2);
    });
    for (const b of bays) put(b.x, b.w, () => cafeteriaBay(c, b.kind, b.w, b.seed, CEIL, RAIL, BASE));
    // Guirlande de fanions sous le plafond.
    const hooks = 22, hw = PANO_W / hooks;
    for (let i = 0; i < hooks; i++) put(i * hw, hw, () => {
      const y0 = CEIL + 8, sag = 16;
      c.strokeStyle = "#5b5148"; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(0, y0); c.quadraticCurveTo(hw / 2, y0 + 2 * sag, hw, y0); c.stroke();
      const n = Math.floor(hw / 26);
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n, x = hw * t, y = y0 + 4 * sag * t * (1 - t);
        c.fillStyle = flags[(i * n + k) % flags.length]!;
        c.beginPath(); c.moveTo(x - 8, y); c.lineTo(x + 8, y); c.lineTo(x, y + 17); c.closePath(); c.fill();
      }
    });
  });
  return { far, clouds: cloudStrip(311, 16, 150), ceiling: "#e6e1d5", sun: null, smoke: [] };
}

function cafeteriaBay(c: CanvasRenderingContext2D, kind: string, w: number, seed: number, CEIL: number, RAIL: number, BASE: number) {
  const r = rng(seed);
  if (kind === "win") {
    const ww = Math.min(300, w - 90), x = (w - ww) / 2, y = 66, h = 134;
    // On perce le mur : le ciel (dessiné derrière) paraît dans la vitre.
    c.globalCompositeOperation = "destination-out"; c.fillRect(x, y, ww, h); c.globalCompositeOperation = "source-over";
    c.save(); c.beginPath(); c.rect(x, y, ww, h); c.clip();
    c.fillStyle = "#c9dfd0";                                  // collines et arbres de la cour d'école, au loin
    c.beginPath(); c.moveTo(x, y + h);
    for (let k = 0; k <= 12; k++) c.lineTo(x + (ww * k) / 12, y + h * 0.72 - Math.sin(k * 0.9 + seed) * 8 - r() * 6);
    c.lineTo(x + ww, y + h); c.fill();
    c.fillStyle = "#a9cbb4";
    for (let k = 0; k < 7; k++) { c.beginPath(); c.arc(x + r() * ww, y + h * 0.8 + r() * 8, 9 + r() * 12, 0, TAU); c.fill(); }
    c.fillStyle = "#9dbfa8"; c.fillRect(x, y + h * 0.9, ww, h * 0.1);
    c.fillStyle = "rgba(255,255,255,0.16)";                   // reflets sur la vitre
    c.beginPath(); c.moveTo(x + ww * 0.12, y + h); c.lineTo(x + ww * 0.42, y); c.lineTo(x + ww * 0.52, y); c.lineTo(x + ww * 0.22, y + h); c.fill();
    c.beginPath(); c.moveTo(x + ww * 0.58, y + h); c.lineTo(x + ww * 0.86, y); c.lineTo(x + ww * 0.9, y); c.lineTo(x + ww * 0.62, y + h); c.fill();
    c.restore();
    c.strokeStyle = "#e9eef1"; c.lineWidth = 8; c.strokeRect(x, y, ww, h);
    c.lineWidth = 5; c.beginPath(); c.moveTo(x + ww / 2, y); c.lineTo(x + ww / 2, y + h); c.moveTo(x, y + h * 0.33); c.lineTo(x + ww, y + h * 0.33); c.stroke();
    c.strokeStyle = "rgba(60,70,80,0.35)"; c.lineWidth = 1.5; c.strokeRect(x + 4, y + 4, ww - 8, h - 8);
    c.fillStyle = "#faf3e1"; c.fillRect(x - 10, y + h + 3, ww + 20, 8);
    c.fillStyle = "rgba(60,40,10,0.18)"; c.fillRect(x - 10, y + h + 11, ww + 20, 3);
  } else if (kind === "menu") {
    const bw = 540, x = (w - bw) / 2, y = 60, h = 152;
    c.fillStyle = "rgba(40,25,10,0.25)"; c.fillRect(x + 6, y + 8, bw, h);
    c.fillStyle = "#8a5a33"; c.fillRect(x - 10, y - 10, bw + 20, h + 20);
    c.fillStyle = "#a8743f"; c.fillRect(x - 10, y - 10, bw + 20, 4);
    c.fillStyle = "#24362e"; c.fillRect(x, y, bw, h);
    c.fillStyle = "rgba(255,255,255,0.05)";
    for (let k = 0; k < 6; k++) { c.beginPath(); c.ellipse(x + r() * bw, y + r() * h, 40 + r() * 50, 12 + r() * 10, r() - 0.5, 0, TAU); c.fill(); }
    c.textBaseline = "alphabetic"; c.textAlign = "center"; c.fillStyle = "#ffd86b";
    c.font = `30px ${DISPLAY}, ${BODY}`; c.fillText("MENU DU JOUR", x + bw / 2, y + 40);
    c.fillStyle = "rgba(255,216,107,0.7)"; c.fillRect(x + bw / 2 - 120, y + 50, 240, 2);
    const items: [string, string][] = [["Pâté chinois", "4,50 $"], ["Patates Kart-offel", "5,25 $"], ["Soupe aux pois", "2,00 $"], ["Pouding chômeur", "2,75 $"]];
    c.font = `600 17px ${BODY}`;
    items.forEach(([dish, price], i) => {
      const yy = y + 78 + i * 21;
      c.fillStyle = "rgba(246,243,233,0.92)";
      c.textAlign = "left"; c.fillText(dish, x + 46, yy);
      c.textAlign = "right"; c.fillText(price, x + bw - 46, yy);
      c.fillStyle = "rgba(246,243,233,0.35)";
      for (let d = x + 66 + c.measureText(dish).width; d < x + bw - 112; d += 8) c.fillRect(d, yy - 4, 2, 2);
    });
    c.fillStyle = "#6e4727"; c.fillRect(x + 20, y + h + 10, bw - 40, 6);
    c.fillStyle = "#f4f1e8"; c.fillRect(x + 70, y + h + 7, 22, 4); c.fillStyle = "#ffb3c1"; c.fillRect(x + 104, y + h + 7, 16, 4);
  } else if (kind === "clock") {
    const x = w / 2, y = 112;
    c.fillStyle = "rgba(40,25,10,0.2)"; c.beginPath(); c.arc(x + 3, y + 4, 33, 0, TAU); c.fill();
    c.fillStyle = "#2b2f36"; c.beginPath(); c.arc(x, y, 33, 0, TAU); c.fill();
    c.fillStyle = "#fbfaf5"; c.beginPath(); c.arc(x, y, 28, 0, TAU); c.fill();
    c.fillStyle = "#2b2f36";
    for (let k = 0; k < 12; k++) { const a = (k / 12) * TAU; c.fillRect(x + Math.cos(a) * 23 - 1.5, y + Math.sin(a) * 23 - 1.5, 3, 3); }
    c.strokeStyle = "#2b2f36"; c.lineCap = "round";                // 11 h 55 : bientôt le dîner
    c.lineWidth = 4; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(-Math.PI / 2 - TAU / 48) * 14, y + Math.sin(-Math.PI / 2 - TAU / 48) * 14); c.stroke();
    c.lineWidth = 2.5; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(-Math.PI / 2 - TAU / 12) * 22, y + Math.sin(-Math.PI / 2 - TAU / 12) * 22); c.stroke();
    c.fillStyle = th_red; c.beginPath(); c.arc(x, y, 3, 0, TAU); c.fill();
  } else if (kind === "poster") {
    const pw = 150, x = (w - pw) / 2, y = 62, h = 150;
    c.fillStyle = "rgba(40,25,10,0.2)"; c.fillRect(x + 5, y + 6, pw, h);
    c.fillStyle = "#fffaf0"; c.fillRect(x, y, pw, h);
    c.fillStyle = "#ff9f43"; c.fillRect(x + 7, y + 7, pw - 14, h - 14);
    c.save(); c.translate(x + pw / 2, y + 64); c.rotate(0.5);         // une carotte
    c.fillStyle = "#e8590c"; c.beginPath(); c.moveTo(-12, -26); c.quadraticCurveTo(0, -34, 12, -26); c.lineTo(0, 34); c.closePath(); c.fill();
    c.strokeStyle = "rgba(120,40,0,0.5)"; c.lineWidth = 2;
    for (let k = 0; k < 4; k++) { c.beginPath(); c.moveTo(-8 + k, -14 + k * 12); c.lineTo(2, -12 + k * 12); c.stroke(); }
    c.fillStyle = "#2f9e44";
    for (const a of [-0.5, 0, 0.5]) { c.save(); c.translate(0, -28); c.rotate(a); c.beginPath(); c.ellipse(0, -12, 5, 14, 0, 0, TAU); c.fill(); c.restore(); }
    c.restore();
    c.fillStyle = "#3b2316"; c.textAlign = "center"; c.font = `19px ${DISPLAY}, ${BODY}`;
    c.fillText("Mange tes", x + pw / 2, y + 116); c.fillText("légumes!", x + pw / 2, y + 136);
  } else if (kind === "door") {
    const dw = 66, x = w / 2 - dw, y = 116;
    c.fillStyle = "#cfd2ca"; c.fillRect(x - 10, y - 10, 2 * dw + 20, BASE - y + 10);
    c.fillStyle = "#2c6c80"; c.fillRect(x, y, dw - 2, BASE - y); c.fillRect(x + dw + 2, y, dw - 2, BASE - y);
    c.fillStyle = "#bfe0ea";
    c.fillRect(x + 14, y + 18, dw - 30, 56); c.fillRect(x + dw + 16, y + 18, dw - 30, 56);
    c.strokeStyle = "rgba(40,70,80,0.35)"; c.lineWidth = 1;
    for (let k = 1; k < 5; k++) { c.beginPath(); c.moveTo(x + 14, y + 18 + k * 11); c.lineTo(x + dw - 16, y + 18 + k * 11); c.moveTo(x + dw + 16, y + 18 + k * 11); c.lineTo(x + 2 * dw - 14, y + 18 + k * 11); c.stroke(); }
    c.fillStyle = "#c4ccd2"; c.fillRect(x + 6, y + 98, dw - 14, 7); c.fillRect(x + dw + 8, y + 98, dw - 14, 7);
    c.fillStyle = "#1f9d55"; c.fillRect(w / 2 - 36, y - 40, 72, 22);
    c.fillStyle = "#ffffff"; c.textAlign = "center"; c.font = `700 14px ${BODY}`; c.fillText("SORTIE", w / 2, y - 24);
  } else if (kind === "banner") {
    const bw = 560, x = (w - bw) / 2, y = 82, h = 64;
    c.strokeStyle = "#5b5148"; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(x + 30, CEIL); c.lineTo(x + 40, y); c.moveTo(x + bw - 30, CEIL); c.lineTo(x + bw - 40, y); c.stroke();
    c.fillStyle = "rgba(40,25,10,0.18)"; c.fillRect(x + 6, y + 7, bw, h);
    c.fillStyle = "#d83a3a"; c.fillRect(x, y, bw, h);
    for (const side of [0, 1]) for (let i = 0; i < 4; i++) for (let j = 0; j < 8; j++) {
      c.fillStyle = (i + j) & 1 ? "#16171c" : "#fafafa";
      c.fillRect(x + (side ? bw - 32 : 0) + i * 8, y + j * 8, 8, 8);
    }
    c.fillStyle = "#fff6e0"; c.textAlign = "center"; c.font = `30px ${DISPLAY}, ${BODY}`;
    c.fillText("Grand Prix Kart-offel", x + bw / 2, y + 43);
  } else if (kind === "board") {
    const bw = 300, x = (w - bw) / 2, y = 76, h = 124;
    c.fillStyle = "#8b5a33"; c.fillRect(x - 8, y - 8, bw + 16, h + 16);
    c.fillStyle = "#c89d6b"; c.fillRect(x, y, bw, h);
    c.fillStyle = "rgba(90,55,20,0.18)";
    for (let k = 0; k < 160; k++) c.fillRect(x + r() * bw, y + r() * h, 2, 2);
    const papers = ["#fffdf5", "#fff3a8", "#ffd6e0", "#d6ecff", "#fffdf5", "#e3f7d4", "#fff3a8"];
    papers.forEach((col, i) => {
      const pw = 46 + r() * 24, ph = 52 + r() * 22, px = x + 12 + (i % 4) * 72 + r() * 8, py = y + 8 + Math.floor(i / 4) * 58 + r() * 6;
      c.save(); c.translate(px + pw / 2, py + ph / 2); c.rotate((r() - 0.5) * 0.18);
      c.fillStyle = "rgba(40,25,10,0.2)"; c.fillRect(-pw / 2 + 2, -ph / 2 + 3, pw, ph);
      c.fillStyle = col; c.fillRect(-pw / 2, -ph / 2, pw, ph);
      c.fillStyle = "rgba(60,60,70,0.35)";
      for (let l = 0; l < 5; l++) c.fillRect(-pw / 2 + 6, -ph / 2 + 12 + l * 8, (pw - 12) * (0.5 + r() * 0.5), 2);
      c.fillStyle = r() < 0.5 ? th_red : "#2f6fd6"; c.beginPath(); c.arc(0, -ph / 2 + 5, 3.5, 0, TAU); c.fill();
      c.restore();
    });
  } else if (kind === "counter") {
    const cw = 640, x = (w - cw) / 2, top = 196;
    c.fillStyle = "#fbf7ee"; c.beginPath(); c.roundRect(w / 2 - 110, 66, 220, 46, 10); c.fill();
    c.strokeStyle = th_red; c.lineWidth = 3; c.stroke();
    c.fillStyle = th_red; c.textAlign = "center"; c.font = `28px ${DISPLAY}, ${BODY}`; c.fillText("CANTINE", w / 2, 100);
    const kitchen = c.createLinearGradient(0, 124, 0, top);           // la cuisine, derrière le passe-plat
    kitchen.addColorStop(0, "#4a5058"); kitchen.addColorStop(1, "#30353b");
    c.fillStyle = "#d9cfb8"; c.fillRect(x - 8, 120, cw + 16, top - 120);
    c.fillStyle = kitchen; c.fillRect(x, 126, cw, top - 126);
    c.fillStyle = "#5d646d"; c.fillRect(x, 150, cw, 4);
    for (let k = 0; k < 14; k++) { c.fillStyle = k % 3 ? "#8a939c" : "#c9a86a"; c.fillRect(x + 20 + k * 44, 136, 18, 14); }
    c.fillStyle = "#e3e8ec"; c.fillRect(x - 14, top, cw + 28, 9);
    const front = c.createLinearGradient(0, top + 9, 0, BASE);
    front.addColorStop(0, "#c3cbd2"); front.addColorStop(1, "#97a1aa");
    c.fillStyle = front; c.fillRect(x - 10, top + 9, cw + 20, BASE - top - 9);
    c.fillStyle = "rgba(255,255,255,0.35)";
    for (let k = 0; k <= 8; k++) c.fillRect(x - 10 + (k * (cw + 20)) / 8, top + 9, 2, BASE - top - 9);
    const foods = ["#f59f00", "#a0522d", "#74b816", "#e03131", "#f8e7b0"];
    foods.forEach((col, i) => {
      const fx = x + 40 + i * 120;
      c.fillStyle = "#2b2f36"; c.fillRect(fx, top - 8, 92, 8);
      c.fillStyle = col; c.beginPath(); c.ellipse(fx + 46, top - 8, 40, 7, 0, Math.PI, TAU); c.fill();
      c.strokeStyle = "rgba(255,255,255,0.45)"; c.lineWidth = 2;
      c.beginPath(); c.moveTo(fx + 36, top - 20); c.bezierCurveTo(fx + 26, top - 32, fx + 46, top - 38, fx + 36, top - 52); c.stroke();
    });
    c.fillStyle = "rgba(215,238,255,0.28)"; c.fillRect(x + 10, 154, cw - 20, top - 154);   // vitre anti-postillons
    c.fillStyle = "rgba(255,255,255,0.7)"; c.fillRect(x + 10, 154, cw - 20, 2);
  }
}
const th_red = "#d83a3a";

/* ----- La cabane à sucre : montagnes, forêt, clocher et la cabane qui fume ----- */

// Crête périodique (sommes de sinus à fréquences entières) : 0 en bas, 1 au sommet.
function ridge(x: number, seed: number, waves: [number, number][]): number {
  let v = 0, tot = 0;
  for (const [f, a] of waves) { v += a * Math.sin((TAU * f * x) / PANO_W + seed * f * 2.39); tot += a; }
  return (v / tot + 1) / 2;
}

function mountainPano(th: TrackTheme): Pano {
  const SHACK = Math.round(PANO_W * 0.17), CHURCH = Math.round(PANO_W * 0.585);
  const farY = (x: number) => 300 - 175 * ridge(x, 1, [[4, 1], [9, 0.55], [17, 0.3], [33, 0.17], [71, 0.08], [151, 0.04]]) ** 1.5;
  const midY = (x: number) => 306 - 78 * ridge(x, 2, [[3, 1], [7, 0.5], [15, 0.25], [31, 0.1]]);
  const nearY = (x: number) => 308 - 24 * ridge(x, 3, [[5, 1], [11, 0.5], [23, 0.25]]);
  const r = rng(9);
  const trees: { x: number; h: number; kind: "fir" | "maple"; seed: number }[] = [];
  for (let x = 0; x < PANO_W; x += 9 + r() * 26) {
    if (Math.abs(x - SHACK) < 150) continue;
    trees.push({ x, h: 22 + r() * 34, kind: r() < 0.72 ? "fir" : "maple", seed: Math.floor(r() * 1e6) });
  }
  const shackBase = nearY(SHACK) + 4;

  const far = strip(PANO_H, 1, (c, put, x0, x1) => {
    const a = x0 - 60, b = x1 + 60;
    const layer = (fy: (x: number) => number, fill: string | CanvasGradient) => {
      c.beginPath(); c.moveTo(a, PANO_H);
      for (let x = a; x <= b; x += 3) c.lineTo(x, fy(x));
      c.lineTo(b, PANO_H); c.closePath(); c.fillStyle = fill; c.fill();
    };
    // Chaîne lointaine : bleutée, neige au sommet, ombre sur les pentes tournées vers la droite.
    const farFill = c.createLinearGradient(0, 120, 0, 300);
    farFill.addColorStop(0, "#9fb7d2"); farFill.addColorStop(1, "#c3d6e8");
    layer(farY, farFill);
    c.save(); c.clip();
    c.fillStyle = "#f2f7fc"; c.beginPath(); c.moveTo(a, 0);
    for (let x = a; x <= b; x += 3) c.lineTo(x, 196 + 9 * Math.sin((TAU * 97 * x) / PANO_W) + 6 * Math.sin((TAU * 211 * x) / PANO_W + 1));
    c.lineTo(b, 0); c.closePath(); c.fill();
    const shade = c.createLinearGradient(0, 120, 0, 300);
    shade.addColorStop(0, "rgba(40,60,100,0.22)"); shade.addColorStop(1, "rgba(40,60,100,0.02)");
    c.fillStyle = shade; c.beginPath();
    for (let x = a; x < b; x += 3) {
      const y0 = farY(x), y1 = farY(x + 3);
      if (y1 <= y0) continue;                       // la pente monte : côté soleil
      c.moveTo(x, y0); c.lineTo(x + 3, y1); c.lineTo(x + 3 + (300 - y1) * 0.35, 300); c.lineTo(x + (300 - y0) * 0.35, 300); c.closePath();
    }
    c.fill(); c.restore();
    // Collines boisées : petits sapins lointains sur la crête.
    layer(midY, "#86a3c0");
    c.fillStyle = "#6f8db0";
    for (let x = Math.floor(a / 5) * 5; x <= b; x += 5) {
      const y = midY(x), h = 4 + hash2(x, 5) * 7;
      c.beginPath(); c.moveTo(x - 2.5, y + 2); c.lineTo(x, y - h); c.lineTo(x + 2.5, y + 2); c.fill();
    }
    put(CHURCH, 40, () => church(c, midY(CHURCH) + 2));
    // Talus enneigé, forêt, la cabane.
    const snow = c.createLinearGradient(0, 284, 0, PANO_H);
    snow.addColorStop(0, "#f4f8fc"); snow.addColorStop(1, th.skyBottom);
    layer(nearY, snow);
    for (const t of trees) put(t.x - t.h, 2 * t.h, () => {
      c.translate(t.h, nearY(t.x) + 3);
      if (t.kind === "fir") fir(c, t.h); else maple(c, t.h * 1.1, t.seed);
    });
    put(SHACK - 120, 240, () => { c.translate(120, shackBase); shack(c); });
  });
  return {
    far, clouds: cloudStrip(1717, 18, 170), ceiling: null, sun: Math.round(PANO_W * 0.64),
    smoke: [{ x: SHACK, y: shackBase - 132, rgb: "255,255,255", size: 7 }, { x: SHACK + 46, y: shackBase - 122, rgb: "198,204,214", size: 4 }],
  };
}

function fir(c: CanvasRenderingContext2D, h: number) {
  c.fillStyle = "#4a3a30"; c.fillRect(-h * 0.04, -h * 0.14, h * 0.08, h * 0.16);
  for (let i = 0; i < 4; i++) {
    const y0 = -h * 0.1 - i * h * 0.21, wd = h * (0.34 - i * 0.065), tall = h * 0.34;
    c.fillStyle = i % 2 ? "#2b5446" : "#22483c";
    c.beginPath(); c.moveTo(-wd, y0); c.lineTo(0, y0 - tall); c.lineTo(wd, y0); c.closePath(); c.fill();
    c.fillStyle = "#f4f9fd";
    c.beginPath(); c.moveTo(-wd * 0.42, y0 - tall * 0.58); c.lineTo(0, y0 - tall); c.lineTo(wd * 0.42, y0 - tall * 0.58); c.lineTo(0, y0 - tall * 0.66); c.closePath(); c.fill();
    c.fillRect(-wd, y0 - 1.5, wd * 0.5, 1.5);
  }
}

// Érable sans feuilles (c'est le temps des sucres) : branches récursives.
function maple(c: CanvasRenderingContext2D, h: number, seed: number) {
  const r = rng(seed);
  c.strokeStyle = "#6e5c53"; c.lineCap = "round";
  const branch = (x: number, y: number, a: number, len: number, wd: number, depth: number) => {
    const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
    c.lineWidth = wd; c.beginPath(); c.moveTo(x, y); c.lineTo(x2, y2); c.stroke();
    if (depth) for (const k of [-1, 1]) branch(x2, y2, a + k * (0.3 + r() * 0.4), len * (0.64 + r() * 0.1), wd * 0.62, depth - 1);
  };
  branch(0, 0, -Math.PI / 2 + (r() - 0.5) * 0.15, h * 0.4, Math.max(1.2, h * 0.07), 4);
}

function church(c: CanvasRenderingContext2D, y: number) {
  c.fillStyle = "#eef2f6"; c.fillRect(-14, y - 14, 30, 14);
  c.fillStyle = "#9aa7b4"; c.beginPath(); c.moveTo(-16, y - 14); c.lineTo(1, y - 24); c.lineTo(18, y - 14); c.fill();
  c.fillStyle = "#eef2f6"; c.fillRect(-20, y - 30, 9, 30);
  c.fillStyle = "#c3ced8"; c.beginPath(); c.moveTo(-21, y - 30); c.lineTo(-15.5, y - 60); c.lineTo(-10, y - 30); c.fill();
  c.fillStyle = "#7b8794"; c.fillRect(-17, y - 25, 3, 5);
}

// La cabane à sucre : planches rouges, toit enneigé, lanterneau qui laisse sortir la vapeur, tas de bûches.
function shack(c: CanvasRenderingContext2D) {
  c.fillStyle = "rgba(60,80,110,0.18)"; c.beginPath(); c.ellipse(4, 2, 104, 8, 0, 0, TAU); c.fill();
  c.fillStyle = "#8e3b2a"; c.fillRect(-72, -58, 144, 58);
  c.fillStyle = "#74301f";
  for (let x = -66; x < 72; x += 9) c.fillRect(x, -58, 1.6, 58);
  c.fillStyle = "#fff4d6"; c.fillRect(-72, -60, 144, 3);
  // Fenêtres éclairées et porte.
  for (const x of [-48, 30]) {
    c.fillStyle = "rgba(255,200,100,0.25)"; c.fillRect(x - 5, -46, 28, 26);
    c.fillStyle = "#ffd27a"; c.fillRect(x, -41, 18, 16);
    c.fillStyle = "#5a2a1c"; c.fillRect(x + 8, -41, 2, 16); c.fillRect(x, -34, 18, 2);
  }
  c.fillStyle = "#4a261a"; c.fillRect(-11, -38, 22, 38);
  c.fillStyle = "#ffd27a"; c.fillRect(-6, -33, 12, 7);
  // Toit sombre, couvert de neige jusqu'aux avant-toits.
  c.fillStyle = "#3a3d45"; c.beginPath(); c.moveTo(-86, -54); c.lineTo(0, -106); c.lineTo(86, -54); c.closePath(); c.fill();
  c.fillStyle = "#f7fbff"; c.beginPath(); c.moveTo(-82, -58); c.lineTo(0, -110); c.lineTo(82, -58); c.lineTo(70, -60); c.lineTo(0, -98); c.lineTo(-70, -60); c.closePath(); c.fill();
  c.beginPath(); c.moveTo(-60, -66); c.lineTo(0, -102); c.lineTo(60, -66); c.closePath(); c.fill();
  c.fillStyle = "#dbe7f2"; for (let k = -76; k < 80; k += 11) c.fillRect(k, -57, 2, 5 + ((k * 7) & 3));
  // Lanterneau de l'évaporateur.
  c.fillStyle = "#7a3023"; c.fillRect(-16, -128, 32, 24);
  c.fillStyle = "#3e1a12"; for (let y = -124; y < -106; y += 5) c.fillRect(-13, y, 26, 2);
  c.fillStyle = "#3a3d45"; c.beginPath(); c.moveTo(-22, -126); c.lineTo(0, -140); c.lineTo(22, -126); c.closePath(); c.fill();
  c.fillStyle = "#f7fbff"; c.beginPath(); c.moveTo(-20, -128); c.lineTo(0, -141); c.lineTo(20, -128); c.lineTo(0, -135); c.closePath(); c.fill();
  // Cheminée en tuyau et cordée de bûches.
  c.fillStyle = "#2c2f35"; c.fillRect(42, -122, 7, 50);
  c.fillStyle = "#f7fbff"; c.fillRect(40, -124, 11, 3);
  for (let row = 0; row < 3; row++) for (let k = 0; k < 4 - row; k++) {
    const x = 84 + k * 9 + row * 4.5, y = -5 - row * 8.5;
    c.fillStyle = "#b98a5a"; c.beginPath(); c.arc(x, y, 4.6, 0, TAU); c.fill();
    c.strokeStyle = "#7d5634"; c.lineWidth = 1; c.beginPath(); c.arc(x, y, 2.2, 0, TAU); c.stroke();
  }
  c.fillStyle = "#f7fbff"; c.fillRect(82, -32, 34, 3);
}

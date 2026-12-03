// Le rendu en perspective du Grand Prix (navigateur seulement : canvas et document).
// – buildFloor : la piste vue de dessus, peinte une fois dans une texture ≈ 2048² (et ses mipmaps) ;
// – drawWorld : ciel et décor lointain (backdrop.ts, un panorama qui défile avec l'angle de la caméra), puis sol « mode 7 »
//   rendu ligne par ligne dans un tampon basse résolution, agrandi sans lissage ;
// – drawSprites : karts, objets et décor, du plus loin au plus proche, en pleine résolution.
// Tout est en pixels CSS : l'appelant pose déjà la transformation devicePixelRatio sur le contexte.
import { GRID_MAX } from "../../src/kart/rules";
import { CURB, gridSlot, pointAt, project, wallDist, type TrackGeom, type TrackTheme } from "../../src/kart/track";
import { drawBackdrop } from "./backdrop";
import { FAR, rowToWorld, toScreen, viewOf, type Cam } from "./camera";
import { canvas, ctx2d, hash2, hex, rgba, rng, TAU } from "./paint";

export type SpriteDraw = { x: number; y: number; z?: number; size: number; draw: (ctx: CanvasRenderingContext2D, px: number, view: number) => void; heading?: number };

/**
 * Texture du sol : `scale` texels par mètre, le texel (0, 0) commence au point du monde (minX, minY).
 * `mips` et `near` sont internes au rendu (mipmaps du lointain, de quoi calculer le sol de près).
 */
export interface Floor { data: Uint32Array; size: number; scale: number; minX: number; minY: number; canvas: HTMLCanvasElement; mips: Int32Array[] /* vues entières : [0] = data, puis 1024², 512²… */; near: Near }

/* ---------- Petits outils ---------- */

// Un Uint32Array posé sur ImageData lit les octets R, G, B, A à l'envers (petit-boutiste) : 0xAABBGGRR.
const pack = (r: number, g: number, b: number) => (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
const byte = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

// Bruit de valeur lissé ; `p` > 0 le rend périodique (motifs qui se répètent sans couture).
function noise(x: number, y: number, p = 0): number {
  let ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  let jx = ix + 1, jy = iy + 1;
  if (p) { ix = ((ix % p) + p) % p; iy = ((iy % p) + p) % p; jx = (ix + 1) % p; jy = (iy + 1) % p; }
  const a = hash2(ix, iy), b = hash2(jx, iy), c = hash2(ix, jy), d = hash2(jx, jy);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/* ---------- La texture du sol ---------- */

// Table de grain 64 × 64 (0..255) partagée par la texture et le calcul de près : nuance des tuiles, éclats.
const GRAIN = (() => { const r = rng(4242), t = new Uint8Array(4096); for (let i = 0; i < t.length; i++) t[i] = (r() * 256) | 0; return t; })();
const grainAt = (x: number, y: number) => GRAIN[((y & 63) << 6) | (x & 63)]!;

const FLOOR_SIZE = 2048;
const BAND = 3;          // m : largeur de la bande du mur, au-delà de wallDist
const TILE = 2;          // m : tuiles du plancher de la cafétéria
const EDGE_FADE = 20;    // m : au bord de la texture, le hors-piste se fond dans la couleur unie

// Ce qui n'est pas dans le thème de la piste : le mur, les turbos, la poudrerie.
const LOOK = {
  cafeteria: { wall: ["#2f3540", "#434c5a"], edge: "#171a20", line: "#f2c230", pad: ["#ff5f1f", "#ffd23f"], dust: false },
  mountains: { wall: ["#c99a48", "#a97c33"], edge: "#6a4a1f", line: null, pad: ["#ff7a1a", "#ffe36b"], dust: true },
} as const;

/**
 * La piste vue de dessus, dessinée une fois : hors-piste à motif (damier ou neige), mur en blocs au-delà de
 * wallDist, bordures rouges et blanches, route, ligne de départ en damier, cases de grille et turbos.
 * Les boîtes et le décor n'y sont pas : ce sont des sprites. Le canvas sert aussi de carte (écran de Matt).
 */
export function buildFloor(g: TrackGeom): Floor {
  const th = g.def.theme, look = LOOK[th.background], b = g.bounds, size = FLOOR_SIZE;
  const span = Math.max(b.maxX - b.minX, b.maxY - b.minY), scale = size / span;
  const minX = (b.minX + b.maxX - span) / 2, minY = (b.minY + b.maxY - span) / 2;
  const base = offGround(th, size, scale, minX, minY);
  const cv = canvas(size, size), c = ctx2d(cv);
  c.drawImage(base, 0, 0);

  // Ligne centrale décalée de `off` m (à gauche si positif), en texels, et sa longueur en mètres.
  const path = (off: number): [Path2D, number] => {
    const p = new Path2D();
    let len = 0, px = 0, py = 0;
    for (let i = 0; i <= g.n; i++) {
      const k = i % g.n, x = g.x[k]! + g.nx[k]! * off, y = g.y[k]! + g.ny[k]! * off;
      if (i) { len += Math.hypot(x - px, y - py); p.lineTo((x - minX) * scale, (y - minY) * scale); }
      else p.moveTo((x - minX) * scale, (y - minY) * scale);
      px = x; py = y;
    }
    p.closePath();
    return [p, len];
  };
  const [mid, lenPath] = path(0), W = g.def.width, wd = wallDist(g);
  // Bordures et blocs du mur se comptent en s (le long de la ligne centrale), en nombre pair sur le tour :
  // la texture et le calcul de près (nearPx) tombent pile au même endroit, sans raccord à l'arrivée.
  const stripes = 2 * Math.round(lenPath / 4), blocksN = 2 * Math.round(lenPath / 6);
  const offPat = c.createPattern(base, "no-repeat")!, roadPat = c.createPattern(roadTile(th.road), "repeat")!;
  c.lineJoin = "round";
  const line = (p: Path2D, widthM: number, style: string | CanvasPattern, dash = 0) => {
    c.lineWidth = widthM * scale; c.strokeStyle = style; c.setLineDash(dash ? [dash, dash] : []); c.stroke(p);
  };

  // Le mur : une bande en blocs au-delà de wallDist, arêtes sombres (et ligne jaune à la cafétéria).
  line(mid, 2 * (wd + BAND + 0.4), look.edge);
  line(mid, 2 * (wd + BAND), look.wall[0]);
  line(mid, 2 * (wd + BAND), look.wall[1], (lenPath / blocksN) * scale);
  line(mid, 2 * (wd + 0.5), look.edge);
  if (look.line) line(mid, 2 * (wd + 0.3), look.line);
  // Le hors-piste reprend sa place jusqu'au mur, avec l'ombre du mur à son pied (deux anneaux).
  line(mid, 2 * wd, offPat);
  line(mid, 2 * wd, "rgba(16,24,40,0.16)"); line(mid, 2 * (wd - 0.5), offPat);
  line(mid, 2 * (wd - 0.5), "rgba(16,24,40,0.07)"); line(mid, 2 * (wd - 1.5), offPat);
  // Bordures : halo sombre, puis bandes rouges et blanches.
  line(mid, W + 2 * CURB + 1.2, "rgba(0,0,0,0.08)");
  line(mid, W + 2 * CURB + 0.5, "rgba(0,0,0,0.14)");
  line(mid, W + 2 * CURB, th.curbB);
  line(mid, W + 2 * CURB, th.curbA, (lenPath / stripes) * scale);
  // La route : grain léger, lignes de rive, traces de pneus (et poudrerie sur les bords, à la cabane).
  line(mid, W, roadPat);
  line(mid, W - 0.7, "rgba(255,255,255,0.82)"); line(mid, W - 1.4, roadPat);
  for (const side of [-1, 1]) line(path(side * W * 0.22)[0], 1.6, "rgba(0,0,0,0.07)");
  if (look.dust) {
    const dust = c.createPattern(dustTile(), "repeat")!;
    for (const side of [-1, 1]) line(path(side * (W / 2 - 1))[0], 2.4, dust);
  }
  c.setLineDash([]);

  // Départ, cases de grille et turbos, en mètres dans le repère du point (x vers l'avant, y vers la droite).
  const at = (x: number, y: number, a: number) => { c.setTransform(scale, 0, 0, scale, (x - minX) * scale, (y - minY) * scale); c.rotate(a); };
  const s0 = pointAt(g, 0);
  at(s0.x, s0.y, s0.a); startLine(c, W);
  for (let k = 0; k < GRID_MAX; k++) { const p = gridSlot(g, k); at(p.x, p.y, p.a); gridMark(c); }
  for (const p of g.pads) { at(p.x, p.y, p.a); turboPad(c, look.pad); }
  c.setTransform(1, 0, 0, 1, 0, 0);

  const data = new Uint32Array(c.getImageData(0, 0, size, size).data.buffer);

  // De quoi calculer le sol de près : carte (s, off) à 50 cm, hors-piste réduit (neige), mesures et couleurs.
  const uvSc = (scale * UV_SIZE) / size, { S, O } = uvMap(g, UV_SIZE, uvSc, minX, minY, wd + BAND + 2);
  const bn = size / 4, small = canvas(bn, bn), sc2 = ctx2d(small);
  sc2.drawImage(base, 0, 0, bn, bn);
  const P = (h: string) => { const [r, gg, bb] = hex(h); return pack(r, gg, bb) | 0; };
  const sp = (x: number, y: number) => { const q = project(g, x, y); return [q.s, q.off]; };
  const near: Near = {
    n: UV_SIZE, sc: uvSc, x0: minX, y0: minY, S, O,
    len: g.len, half: W / 2, curbOut: W / 2 + CURB, wd, bandOut: wd + BAND, tyre: W * 0.22,
    stripe: g.len / stripes, block: g.len / blocksN, sq: W / 12,
    slots: Array.from({ length: GRID_MAX }, (_, k) => { const p = gridSlot(g, k), [s, off] = sp(p.x, p.y); return [s! - g.len, off!]; }).flat(),
    pads: g.pads.flatMap((p) => sp(p.x, p.y)),
    snow: th.offPattern === "snow", base: new Int32Array(sc2.getImageData(0, 0, bn, bn).data.buffer), bn, bsc: (scale * bn) / size,
    road: P(th.road), line: mixPx(P(th.road), WHITE, 105), curbA: P(th.curbA), curbB: P(th.curbB), offA: P(th.offBase), offB: P(th.offAlt),
    wall0: P(look.wall[0]), wall1: P(look.wall[1]), edge: P(look.edge), wline: look.line ? P(look.line) : 0,
    padA: P(look.pad[0]), padB: P(look.pad[1]), padBody: P("#1b1d26"), light: P("#fafafa"), dark: P("#16171c"),
    roadShade: new Int32Array(9 * 16), tileShade: new Int32Array(32),
  };
  for (let f = 0; f <= 8; f++) for (let i = 0; i < 16; i++)                       // grain ±5 % qui s'efface au loin
    near.roadShade[(f << 4) | i] = mixPx(near.road, i > 7 ? WHITE : BLACK, Math.round((Math.abs(i - 7.5) / 7.5) * (f / 8) * 7));
  for (let i = 0; i < 16; i++) {                                                  // nuance par tuile ±3,5 % (comme offGround)
    const t = Math.round((Math.abs(i - 7.5) / 7.5) * 4.5);
    near.tileShade[i] = mixPx(near.offA, i > 7 ? WHITE : BLACK, t);
    near.tileShade[16 | i] = mixPx(near.offB, i > 7 ? WHITE : BLACK, t);
  }
  return { data, size, scale, minX, minY, canvas: cv, mips: mipChain(data, size), near };
}

// Le hors-piste, texel par texel : damier de tuiles (joints, éclats de terrazzo) ou neige (congères, reflets).
function offGround(th: TrackTheme, size: number, scale: number, minX: number, minY: number): HTMLCanvasElement {
  const cv = canvas(size, size), c = ctx2d(cv), img = c.createImageData(size, size), px = new Uint32Array(img.data.buffer);
  const A = hex(th.offBase), B = hex(th.offAlt), inv = 1 / scale, span = size * inv, snow = th.offPattern === "snow";
  const joint = inv / TILE;                    // un texel, en fraction de tuile
  let o = 0;
  for (let ty = 0; ty < size; ty++) {
    const wy = minY + (ty + 0.5) * inv, ey = Math.min(wy - minY, minY + span - wy);
    for (let tx = 0; tx < size; tx++, o++) {
      const wx = minX + (tx + 0.5) * inv;
      let r: number, gg: number, bb: number;
      if (snow) {
        const rx = wx * 0.866 - wy * 0.5, ry = wx * 0.5 + wy * 0.866;   // tourné : on ne devine pas la grille du bruit
        const n = noise(rx / 26, ry / 26) * 0.65 + noise(ry / 8 + 40, -rx / 8 + 40) * 0.35;
        let t = Math.max(0, Math.min(1, (n - 0.32) * 1.8)) * 0.7;
        const h = hash2(tx, ty);
        if (h > 0.993) t = 0; else if (h < 0.01) t = Math.min(1, t + 0.3);
        r = A[0] + (B[0] - A[0]) * t; gg = A[1] + (B[1] - A[1]) * t; bb = A[2] + (B[2] - A[2]) * t;
      } else {
        const u = wx / TILE, v = wy / TILE, ix = Math.floor(u), iy = Math.floor(v), C = (ix + iy) & 1 ? B : A;
        let k = 1 + ((grainAt(ix, iy) & 15) - 7.5) * 0.0047;           // chaque tuile un brin différente
        if (u - ix < joint || v - iy < joint) k *= 0.87;                 // joints
        else if (hash2(tx, ty) > 0.975) k *= C === A ? 0.92 : 1.12;      // éclats
        r = C[0] * k; gg = C[1] * k; bb = C[2] * k;
      }
      const e = Math.min(ey, wx - minX, minX + span - wx);
      if (e < EDGE_FADE) { const f = e / EDGE_FADE; r = A[0] + (r - A[0]) * f; gg = A[1] + (gg - A[1]) * f; bb = A[2] + (bb - A[2]) * f; }
      px[o] = pack(byte(r), byte(gg), byte(bb));
    }
  }
  c.putImageData(img, 0, 0);
  if (snow) {
    // Mouchetures douces : petits creux bleutés et éclats blancs.
    const r = rng(77);
    for (let k = 0; k < 9000; k++) {
      const big = k < 7000;
      c.fillStyle = big ? rgba(B, 0.28) : "rgba(255,255,255,0.9)";
      c.beginPath(); c.arc(r() * size, r() * size, (big ? 0.15 + r() * 0.35 : 0.08 + r() * 0.1) * scale, 0, TAU); c.fill();
    }
  }
  return cv;
}

// Grain de la route : marbrure périodique très douce et quelques gravillons plus clairs.
function roadTile(color: string): HTMLCanvasElement {
  const n = 128, cv = canvas(n, n), c = ctx2d(cv), img = c.createImageData(n, n), px = new Uint32Array(img.data.buffer), C = hex(color);
  for (let i = 0; i < n * n; i++) {
    const x = i % n, y = (i / n) | 0, h = hash2(x + 911, y + 37);
    const k = 1 + (noise(x / 8, y / 8, 16) - 0.5) * 0.08 + (h - 0.5) * 0.05 + (h > 0.985 ? 0.12 : 0);
    px[i] = pack(byte(C[0] * k), byte(C[1] * k), byte(C[2] * k));
  }
  c.putImageData(img, 0, 0);
  return cv;
}

// Neige soufflée sur les bords de la route (motif transparent).
function dustTile(): HTMLCanvasElement {
  const n = 64, cv = canvas(n, n), c = ctx2d(cv), r = rng(5);
  for (let k = 0; k < 70; k++) {
    c.fillStyle = `rgba(245,250,255,${0.35 + r() * 0.5})`;
    c.beginPath(); c.arc(r() * n, r() * n, 0.6 + r() * 1.1, 0, TAU); c.fill();
  }
  return cv;
}

function startLine(c: CanvasRenderingContext2D, W: number) {
  const n = 12, sq = W / n;
  c.fillStyle = "#fafafa"; c.fillRect(-sq - 0.35, -W / 2, 2 * sq + 0.7, W);
  c.fillStyle = "#16171c";
  for (let r = 0; r < 2; r++) for (let k = 0; k < n; k++) if ((r + k) & 1) c.fillRect((r - 1) * sq, -W / 2 + k * sq, sq, sq);
}

// Équerre blanche devant chaque case de grille.
function gridMark(c: CanvasRenderingContext2D) {
  c.strokeStyle = "rgba(255,255,255,0.75)"; c.lineWidth = 0.25; c.lineJoin = "miter";
  c.beginPath(); c.moveTo(0.3, -1.4); c.lineTo(1.4, -1.4); c.lineTo(1.4, 1.4); c.lineTo(0.3, 1.4); c.stroke();
}

// Plaque turbo de 6 m × 4 m (on la prend à moins de 3 m de son centre), trois chevrons vers l'avant.
function turboPad(c: CanvasRenderingContext2D, col: readonly [string, string]) {
  c.globalAlpha = 0.3; c.fillStyle = col[0];
  c.beginPath(); c.roundRect(-3.7, -2.7, 7.4, 5.4, 1.6); c.fill();
  c.globalAlpha = 1; c.fillStyle = "#1b1d26";
  c.beginPath(); c.roundRect(-3, -2, 6, 4, 0.8); c.fill();
  c.strokeStyle = col[1]; c.lineWidth = 0.28; c.stroke();
  const grad = c.createLinearGradient(-2.8, 0, 2.2, 0);
  grad.addColorStop(0, col[0]); grad.addColorStop(1, col[1]);
  c.fillStyle = grad;
  c.beginPath();
  for (let k = 0; k < 3; k++) {
    const x = -1.5 + k * 1.5;
    c.moveTo(x - 0.55, -1.45); c.lineTo(x + 0.6, 0); c.lineTo(x - 0.55, 1.45);
    c.lineTo(x - 1.25, 1.45); c.lineTo(x - 0.1, 0); c.lineTo(x - 1.25, -1.45); c.closePath();
  }
  c.fill();
}

// Moyennes 2 × 2 successives jusqu'à 64² : le lointain ne scintille pas. En Int32Array : la boucle du sol
// reste en entiers 32 bits (un Uint32Array rend des nombres à virgule au-delà de 2³¹, bien plus lents).
function mipChain(data: Uint32Array, size: number): Int32Array[] {
  const out = [new Int32Array(data.buffer, data.byteOffset, data.length)];
  for (let s = size; s > 64; s >>= 1) {
    const src = out[out.length - 1]!, h = s >> 1, dst = new Int32Array(h * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) {
      const i = 2 * y * s + 2 * x, a = src[i]!, b = src[i + 1]!, c = src[i + s]!, d = src[i + s + 1]!;
      const rb = (((a & 0xff00ff) + (b & 0xff00ff) + (c & 0xff00ff) + (d & 0xff00ff)) >>> 2) & 0xff00ff;
      const g = (((a & 0xff00) + (b & 0xff00) + (c & 0xff00) + (d & 0xff00)) >>> 2) & 0xff00;
      dst[y * h + x] = 0xff000000 | rb | g;
    }
    out.push(dst);
  }
  return out;
}

/* ---------- Le monde : ciel, décor lointain, sol ---------- */

/** Ciel, décor lointain qui défile avec l'angle de la caméra, puis le sol en perspective jusqu'en bas. */
export function drawWorld(ctx: CanvasRenderingContext2D, cam: Cam, floor: Floor, g: TrackGeom, now: number): void {
  drawBackdrop(ctx, cam, g, now);
  drawFloor(ctx, cam, floor, g.def.theme);
}

const LOW_W = 400;                         // largeur visée du tampon du sol
const FOG_NEAR = 14, FOG_DEPTH = 130;      // m : la brume commence à 14 m, 63 % à 144 m, tout à l'horizon

let low: { bw: number; rows: number; canvas: HTMLCanvasElement; c: CanvasRenderingContext2D; img: ImageData; px: Int32Array } | null = null;

// Tampon alloué une fois, refait seulement quand la taille change.
function lowBuffer(bw: number, rows: number) {
  if (!low || low.bw !== bw || low.rows !== rows) {
    const cv = canvas(bw, rows), c = ctx2d(cv), img = c.createImageData(bw, rows);
    low = { bw, rows, canvas: cv, c, img, px: new Int32Array(img.data.buffer) };
  }
  return low;
}

// Mélange de deux couleurs 0xAABBGGRR, t de 0 à 128 : les produits restent sous 2³¹ (entiers 32 bits).
function mixPx(a: number, b: number, t: number): number {
  const s = 128 - t;
  return 0xff000000 | ((((a & 0xff00ff) * s + (b & 0xff00ff) * t) >>> 7) & 0xff00ff) | ((((a & 0xff00) * s + (b & 0xff00) * t) >>> 7) & 0xff00);
}

// Texture lue en bilinéaire (u, v en texels), `out` hors de la texture.
function bilinear(tex: Int32Array, ts: number, u: number, v: number, out: number): number {
  const fu = u - 0.5, fv = v - 0.5;
  if (!(fu >= 0 && fv >= 0 && fu < ts - 1 && fv < ts - 1)) return out;
  const x = fu | 0, y = fv | 0, i = y * ts + x, wx = ((fu - x) * 128) | 0, wy = ((fv - y) * 128) | 0;
  return mixPx(mixPx(tex[i]!, tex[i + 1]!, wx), mixPx(tex[i + ts]!, tex[i + ts + 1]!, wx), wy);
}

// Une ligne de tampon couvre `deep` m de sol en profondeur (bien plus qu'en largeur). Sous VSHARP, le sol est
// calculé (net) ; au-delà, la texture, dont le niveau de mipmap tient compte de cette profondeur (pas de moiré).
const VSHARP = 0.5;
const SPAN = 8;          // px de tampon entre deux lectures de la carte (s, off), interpolées entre les deux

// Une ligne de tampon = une profondeur : un seul rowToWorld, puis on avance en ligne droite sur le sol.
// Près : chaque pixel est calculé à partir de (s, off) — bordures, lignes, damier nets à toute distance ;
// plus loin : texture (bilinéaire si agrandie), au bon niveau de mipmap ; partout : la brume.
// Chaque sorte de ligne a sa petite fonction : le compilateur JS les optimise bien mieux qu'une grosse boucle.
function drawFloor(ctx: CanvasRenderingContext2D, cam: Cam, floor: Floor, th: TrackTheme) {
  const k = Math.max(1, Math.round(cam.w / LOW_W));              // pixels d'écran par pixel de tampon (entier)
  const bw = Math.ceil(cam.w / k), rows = Math.ceil((cam.h2 - cam.horizon) / k);
  if (rows <= 0 || bw <= 0) return;
  const buf = lowBuffer(bw, rows), px = buf.px, mips = floor.mips, last = mips.length - 1;
  const F = hex(th.skyBottom), fogC = pack(F[0], F[1], F[2]) | 0;
  const O = hex(th.offBase), outside = pack(O[0], O[1], O[2]) | 0;
  for (let r = 0, o = 0; r < rows; r++, o += bw) {
    const below = (r + 0.5) * k, e = rowToWorld(cam, cam.horizon + below)!;
    const depth = (cam.h * cam.focal) / below;
    const sx = ((e.x1 - e.x0) * k) / cam.w, sy = ((e.y1 - e.y0) * k) / cam.w;   // m par pixel de tampon
    const step = Math.hypot(sx, sy) * floor.scale, deep = (depth * k) / below;   // texels par pixel ; m de profondeur
    const fog = depth <= FOG_NEAR ? 0 : Math.round(128 * (1 - Math.exp((FOG_NEAR - depth) / FOG_DEPTH)));
    if (deep < VSHARP) nearRow(px, o, bw, floor, e.x0 + sx * 0.5, e.y0 + sy * 0.5, sx, sy, Math.round(8 * (1 - deep / VSHARP)), outside);
    else {
      const want = Math.max(step, deep * floor.scale * 0.35);
      let lv = 0;
      while (lv < last && want > 1.41 * (1 << lv)) lv++;
      const sc = floor.scale / (1 << lv);
      texRow(px, o, bw, mips[lv]!, floor.size >> lv, (e.x0 + sx * 0.5 - floor.minX) * sc, (e.y0 + sy * 0.5 - floor.minY) * sc, sx * sc, sy * sc, step < 1 << lv, outside);
    }
    if (fog) for (let i = o, end = o + bw; i < end; i++) px[i] = mixPx(px[i]!, fogC, fog);
  }
  buf.c.putImageData(buf.img, 0, 0);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(buf.canvas, 0, cam.horizon, bw * k, rows * k);
  ctx.restore();
}

// Une ligne lue dans la texture (u, v en texels du niveau choisi).
function texRow(px: Int32Array, o: number, n: number, tex: Int32Array, ts: number, u: number, v: number, du: number, dv: number, smooth: boolean, out: number) {
  for (let end = o + n; o < end; o++, u += du, v += dv) {
    if (smooth) px[o] = bilinear(tex, ts, u, v, out);
    else px[o] = u >= 0 && v >= 0 && u < ts && v < ts ? tex[(v | 0) * ts + (u | 0)]! : out;
  }
}

// Une ligne calculée : (s, off) lus tous les SPAN pixels dans la carte, interpolés entre les deux.
function nearRow(px: Int32Array, o: number, n: number, floor: Floor, x: number, y: number, sx: number, sy: number, fine: number, out: number) {
  const N = floor.near, L = N.len, q = UVQ;
  let okA = uvAt(N, x, y), sA = q[0]!, oA = q[1]!;
  for (let c = 0; c < n;) {
    const c1 = Math.min(n, c + SPAN), wx = x + sx * c, wy = y + sy * c;
    const okB = uvAt(N, x + sx * c1, y + sy * c1), sB = q[0]!, oB = q[1]!;
    let ds = sB - sA;
    if (ds > L / 2) ds -= L; else if (ds < -L / 2) ds += L;
    if (okA && okB && ds < 30 && ds > -30) nearSpan(px, o + c, c1 - c, N, sA, oA, ds, oB - oA, wx, wy, sx, sy, fine);
    else texRow(px, o + c, c1 - c, floor.mips[0]!, floor.size, (wx - floor.minX) * floor.scale, (wy - floor.minY) * floor.scale, sx * floor.scale, sy * floor.scale, true, out);
    okA = okB; sA = sB; oA = oB; c = c1;
  }
}

// Une tranche calculée. Ce qui ne concerne que quelques bouts de piste (départ, turbos) se teste ici, une fois.
function nearSpan(px: Int32Array, o: number, n: number, N: Near, s: number, of: number, ds: number, dO: number, wx: number, wy: number, sx: number, sy: number, fine: number) {
  const L = N.len, reach = Math.abs(ds) + 4, d0 = s > L / 2 ? s - L : s;
  let flags = d0 > -48 - reach && d0 < 3 + reach ? 1 : 0;
  for (let i = 0; i < N.pads.length; i += 2) {
    let d = s - N.pads[i]!;
    if (d > L / 2) d -= L; else if (d < -L / 2) d += L;
    if (d > -3.7 - reach && d < 3.7 + reach) flags |= 2;
  }
  const snow = N.snow, bg = snow ? bilinear(N.base, N.bn, (wx - N.x0) * N.bsc, (wy - N.y0) * N.bsc, N.offA) : 0;
  // Voies rapides (le gros des pixels) : route nue, bordure, milieu du hors-piste. Le reste : nearPx.
  const half = N.half, curbOut = N.curbOut, bare = flags ? -1 : snow ? half - 2.2 : half - 0.7, t0 = N.tyre - 0.8, t1 = N.tyre + 0.8;
  const in0 = curbOut + 0.6, in1 = N.wd - 1.5, shade = N.roadShade, tiles = N.tileShade, f16 = fine << 4, stripe = N.stripe;
  ds /= n; dO /= n;
  for (let end = o + n; o < end; o++, s += ds, of += dO, wx += sx, wy += sy) {
    const ss = s < 0 ? s + L : s >= L ? s - L : s, a = of < 0 ? -of : of;
    if (a < bare && (a < t0 || a > t1)) px[o] = shade[f16 | (grainAt((wx * 9) | 0, (wy * 9) | 0) & 15)]!;
    else if (a > half && a <= curbOut) px[o] = Math.floor(ss / stripe) & 1 ? N.curbB : N.curbA;
    else if (a > in0 && a < in1) {
      if (snow) {
        const h = fine > 2 ? grainAt((wx * 8) | 0, (wy * 8) | 0) : 128;
        px[o] = h > 252 ? WHITE : h < 3 ? mixPx(bg, N.offB, 70) : bg;
      } else {
        const u = wx / TILE, v = wy / TILE, ix = Math.floor(u), iy = Math.floor(v), alt = (ix + iy) & 1;
        let col = tiles[(alt << 4) | (grainAt(ix, iy) & 15)]!;
        if (u - ix < 0.07 || v - iy < 0.07) col = mixPx(col, BLACK, 17);
        else if (fine > 2 && grainAt((wx * 10) | 0, (wy * 10) | 0) > 249) col = mixPx(col, alt ? WHITE : BLACK, 13);
        px[o] = col;
      }
    } else px[o] = nearPx(N, ss, of, wx, wy, fine, flags, bg);
  }
}

/* ----- Le sol de près : calculé pixel par pixel à partir de (s, off) ----- */

/** Ce qu'il faut pour calculer le sol de près : la carte (s, off) et les mesures de la piste, couleurs comprises. */
interface Near {
  n: number; sc: number; x0: number; y0: number; S: Float32Array; O: Float32Array;   // carte n², sc cases/m ; O = NaN hors de portée
  len: number; half: number; curbOut: number; wd: number; bandOut: number; tyre: number;
  stripe: number; block: number; sq: number;                                          // longueurs en s (bordures, blocs, damier)
  slots: number[]; pads: number[];                                                     // paires (s, off)
  snow: boolean; base: Int32Array; bn: number; bsc: number;                            // neige : hors-piste en 512²
  roadShade: Int32Array; tileShade: Int32Array;                                        // route [finesse × 16], tuiles [alt × 16]
  road: number; line: number; curbA: number; curbB: number; offA: number; offB: number;
  wall0: number; wall1: number; edge: number; wline: number; padA: number; padB: number; padBody: number; light: number; dark: number;
}

const BLACK = 0xff000000 | 0, WHITE = 0xffffffff | 0, SHADOW = pack(16, 24, 40) | 0, DUST = pack(245, 250, 255) | 0;
const UV_SIZE = 1024;

// Carte (s, off) : pour chaque case, le point le plus proche de la ligne centrale (comme `project`),
// jusqu'à `reach` m. On balaie chaque segment sur sa boîte englobante : pas de recherche par case.
function uvMap(g: TrackGeom, n: number, sc: number, x0: number, y0: number, reach: number) {
  const S = new Float32Array(n * n), O = new Float32Array(n * n).fill(NaN), D = new Float32Array(n * n).fill(reach * reach);
  const step = g.len / g.n;
  for (let i = 0; i < g.n; i++) {
    const j = (i + 1) % g.n, ax = g.x[i]!, ay = g.y[i]!, ex = g.x[j]! - ax, ey = g.y[j]! - ay, ee = ex * ex + ey * ey;
    const u0 = Math.max(0, Math.floor((Math.min(ax, ax + ex) - reach - x0) * sc)), u1 = Math.min(n - 1, Math.ceil((Math.max(ax, ax + ex) + reach - x0) * sc));
    const v0 = Math.max(0, Math.floor((Math.min(ay, ay + ey) - reach - y0) * sc)), v1 = Math.min(n - 1, Math.ceil((Math.max(ay, ay + ey) + reach - y0) * sc));
    for (let v = v0; v <= v1; v++) {
      const wy = y0 + (v + 0.5) / sc;
      for (let u = u0, q = v * n + u0; u <= u1; u++, q++) {
        const wx = x0 + (u + 0.5) / sc;
        const t = Math.max(0, Math.min(1, ((wx - ax) * ex + (wy - ay) * ey) / ee));
        const dx = wx - ax - ex * t, dy = wy - ay - ey * t, d2 = dx * dx + dy * dy;
        if (d2 >= D[q]!) continue;
        D[q] = d2; S[q] = g.s[i]! + t * step;
        O[q] = dx * (g.nx[i]! + (g.nx[j]! - g.nx[i]!) * t) + dy * (g.ny[i]! + (g.ny[j]! - g.ny[i]!) * t);
      }
    }
  }
  return { S, O };
}

const UVQ = new Float64Array(2);   // résultat de uvAt : (s, off), sans objet alloué ni nombre mis en boîte

// (s, off) en bilinéaire au point (x, y) ; faux hors de portée ou à la frontière de deux bouts de piste.
function uvAt(N: Near, x: number, y: number): boolean {
  const fu = (x - N.x0) * N.sc - 0.5, fv = (y - N.y0) * N.sc - 0.5, n = N.n;
  if (!(fu >= 0 && fv >= 0 && fu < n - 1 && fv < n - 1)) return false;
  const ix = fu | 0, iy = fv | 0, i = iy * n + ix, tx = fu - ix, ty = fv - iy, Ov = N.O, Sv = N.S, L = N.len, h = L / 2;
  const o00 = Ov[i]!, o10 = Ov[i + 1]!, o01 = Ov[i + n]!, o11 = Ov[i + n + 1]!;
  if (o00 !== o00 || o10 !== o10 || o01 !== o01 || o11 !== o11) return false;      // NaN : trop loin de la piste
  const s00 = Sv[i]!;
  let s10 = Sv[i + 1]!, s01 = Sv[i + n]!, s11 = Sv[i + n + 1]!;
  if (s10 - s00 > h) s10 -= L; else if (s00 - s10 > h) s10 += L;                    // la ligne d'arrivée (s = 0 = len)
  if (s01 - s00 > h) s01 -= L; else if (s00 - s01 > h) s01 += L;
  if (s11 - s00 > h) s11 -= L; else if (s00 - s11 > h) s11 += L;
  if (Math.abs(s10 - s00) > 6 || Math.abs(s01 - s00) > 6 || Math.abs(s11 - s00) > 6) return false;
  const a = s00 + (s10 - s00) * tx, b = s01 + (s11 - s01) * tx;
  UVQ[0] = a + (b - a) * ty;
  const c = o00 + (o10 - o00) * tx, d = o01 + (o11 - o01) * tx;
  UVQ[1] = c + (d - c) * ty;
  return true;
}

// Inclus dans un rectangle arrondi centré (demi-côtés hw, hh, rayon r) ?
function inRR(x: number, y: number, hw: number, hh: number, r: number): boolean {
  const qx = Math.abs(x) - hw + r, qy = Math.abs(y) - hh + r;
  return qx > 0 && qy > 0 ? qx * qx + qy * qy <= r * r : qx <= r && qy <= r;
}

// Couleur du sol au point (s, off) — mêmes dessins et couleurs que buildFloor (x vers l'avant, y vers la droite).
// `fine` (0..8) : finesse du grain selon la distance ; `flags` : 1 = près du départ, 2 = près d'un turbo ;
// `bg` : neige de fond de la tranche (elle varie lentement).
function nearPx(N: Near, s: number, off: number, wx: number, wy: number, fine: number, flags: number, bg: number): number {
  const a = off < 0 ? -off : off;
  if (a <= N.half) {
    let col = N.roadShade[(fine << 4) | (grainAt((wx * 9) | 0, (wy * 9) | 0) & 15)]!;
    if (a > N.half - 0.7 && a < N.half - 0.35) col = N.line;
    else if (a > N.tyre - 0.8 && a < N.tyre + 0.8) col = mixPx(col, BLACK, 9);
    else if (N.snow && a > N.half - 2.2 && fine > 2 && grainAt((wx * 7) | 0, (wy * 7) | 0) < 30) col = mixPx(col, DUST, 80);
    if (flags & 1) {
      const ds = s > N.len / 2 ? s - N.len : s;
      if (ds > -N.sq - 0.35 && ds < N.sq + 0.35) {                    // ligne de départ en damier
        col = N.light;
        if (ds > -N.sq && ds < N.sq && (((ds < 0 ? 0 : 1) + Math.floor((N.half - off) / N.sq)) & 1)) col = N.dark;
      } else if (ds > -48 && ds < -3) {                                // équerres de la grille
        for (let i = 0; i < N.slots.length; i += 2) {
          const x = ds - N.slots[i]!, y = N.slots[i + 1]! - off, ay = y < 0 ? -y : y;
          if (x < 0.3 || x > 1.525 || ay > 1.525) continue;
          if (x > 1.275 || ay > 1.275) col = mixPx(col, WHITE, 96);
        }
      }
    }
    if (flags & 2) for (let i = 0; i < N.pads.length; i += 2) {       // plaques turbo
      let x = s - N.pads[i]!;
      if (x > N.len / 2) x -= N.len; else if (x < -N.len / 2) x += N.len;
      const y = N.pads[i + 1]! - off;
      if (x < -3.7 || x > 3.7 || y < -2.7 || y > 2.7 || !inRR(x, y, 3.7, 2.7, 1.6)) continue;
      if (!inRR(x, y, 3.14, 2.14, 0.94)) { col = mixPx(col, N.padA, 38); continue; }
      if (!inRR(x, y, 2.86, 1.86, 0.66)) { col = N.padB; continue; }
      col = N.padBody;
      const ay = y < 0 ? -y : y;
      if (ay <= 1.45) for (let c = 0; c < 3; c++) {
        const xr = 0.6 - 0.793 * ay, xx = x + 1.5 - 1.5 * c;
        if (xx <= xr && xx >= xr - 0.7) { col = mixPx(N.padA, N.padB, Math.max(0, Math.min(128, ((x + 2.8) * 25.6) | 0))); break; }
      }
    }
    return col;
  }
  if (a <= N.curbOut) return Math.floor(s / N.stripe) & 1 ? N.curbB : N.curbA;
  if (a <= N.wd) {
    let col = offPx(N, wx, wy, fine, bg);
    if (a < N.curbOut + 0.25) col = mixPx(col, BLACK, 27); else if (a < N.curbOut + 0.6) col = mixPx(col, BLACK, 10);
    if (a > N.wd - 0.5) col = mixPx(col, SHADOW, 20); else if (a > N.wd - 1.5) col = mixPx(col, SHADOW, 9);
    return col;
  }
  if (a <= N.wd + 0.5) return N.wline && a <= N.wd + 0.3 ? N.wline : N.edge;
  if (a <= N.bandOut) return Math.floor(s / N.block) & 1 ? N.wall0 : N.wall1;
  if (a <= N.bandOut + 0.4) return N.edge;
  return offPx(N, wx, wy, fine, bg);
}

// Hors-piste de près : damier calculé (joints fins, éclats) ou neige de la tranche, avec des reflets.
function offPx(N: Near, wx: number, wy: number, fine: number, bg: number): number {
  if (N.snow) {
    if (fine > 2) { const h = grainAt((wx * 8) | 0, (wy * 8) | 0); if (h > 252) return WHITE; if (h < 3) return mixPx(bg, N.offB, 70); }
    return bg;
  }
  const u = wx / TILE, v = wy / TILE, ix = Math.floor(u), iy = Math.floor(v), alt = (ix + iy) & 1;
  let col = N.tileShade[(alt << 4) | (grainAt(ix, iy) & 15)]!;      // même nuance par tuile que la texture
  if (u - ix < 0.07 || v - iy < 0.07) col = mixPx(col, BLACK, 17);
  else if (fine > 2 && grainAt((wx * 10) | 0, (wy * 10) | 0) > 249) col = mixPx(col, alt ? WHITE : BLACK, 13);
  return col;
}

/* ---------- Les sprites ---------- */

const FADE_FROM = FAR * 0.7;   // au-delà, le sprite pâlit jusqu'au plan lointain (il entre dans la brume)

/**
 * Dessine les sprites visibles, du plus loin au plus proche. Contrat des fonctions `draw` :
 * – le contexte est déjà translaté au point d'ancrage du sprite = le milieu du bas du sprite, c'est-à-dire
 *   le point du sol projeté, levé de `z` mètres si `z` est donné ;
 * – `px` = taille du sprite à l'écran en pixels (`size` mètres × pixels par mètre à cette profondeur) ;
 *   on dessine dans x ∈ [−px/2, px/2], y ∈ [−px, 0] ;
 * – `view` = viewOf(cam.a, heading) de 0 à 7 (0 si `heading` est absent) : 0 de dos, 2 vers la droite de
 *   l'écran, 4 de face, 6 vers la gauche ;
 * – au loin, globalAlpha arrive sous 1 (brume) : le multiplier plutôt que l'écraser ;
 * – le contexte est restauré après chaque appel.
 * Sont sautés : les sprites derrière la caméra ou trop près (NEAR), au-delà du plan lointain (FAR),
 * de moins d'un pixel, ou entièrement hors de l'écran (avec une marge d'une taille de sprite).
 */
export function drawSprites(ctx: CanvasRenderingContext2D, cam: Cam, list: SpriteDraw[]): void {
  const shown: { sp: SpriteDraw; x: number; y: number; px: number; depth: number }[] = [];
  for (const sp of list) {
    const p = toScreen(cam, sp.x, sp.y);
    if (!p || p.depth > FAR) continue;
    const px = sp.size * p.scale;
    if (px < 1) continue;
    const y = p.sy - (sp.z ?? 0) * p.scale;
    if (p.sx + px < 0 || p.sx - px > cam.w || y - 2 * px > cam.h2 || y + px < 0) continue;
    shown.push({ sp, x: p.sx, y, px, depth: p.depth });
  }
  shown.sort((a, b) => b.depth - a.depth);
  for (const it of shown) {
    ctx.save();
    ctx.translate(it.x, it.y);
    if (it.depth > FADE_FROM) ctx.globalAlpha *= (FAR - it.depth) / (FAR - FADE_FROM);
    it.sp.draw(ctx, it.px, it.sp.heading === undefined ? 0 : viewOf(cam.a, it.sp.heading));
    ctx.restore();
  }
}

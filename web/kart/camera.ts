// La caméra du Grand Prix : projection « mode 7 » d'un sol plat vu de derrière le kart.
// Fonctions pures, sans DOM (testées sous `bun test`) : render.ts et l'écran du joueur s'en servent.
//
// Conventions du monde (src/kart) : mètres, angle `a` en radians (0 = vers +x), l'axe y pointe vers le bas.
// Devant = (cos a, sin a) ; la droite du pilote = (−sin a, cos a). Tourner à droite fait grandir `a`.
// Caméra à plat (sans tangage) : l'horizon est une ligne d'écran fixe et le sol est un plan à z = 0.

export interface Cam { x: number; y: number; a: number; h: number /* hauteur, m */; dist: number /* recul derrière le kart */; focal: number; horizon: number /* ligne d'horizon, px */; w: number; h2: number /* hauteur de l'écran, px */ }

// Réglages de la caméra de poursuite, pensés pour un écran 16:9 :
// – kart suivi à 7,2 m devant la caméra, caméra à 2,6 m du sol (on plonge d'environ 20° sur le kart) ;
// – focale = 0,8 × largeur (champ horizontal ≈ 64°) : le sol défile vite en bas de l'écran ;
// – horizon à 37,5 % de la hauteur.
// Résultat à 1280 × 720 : le pied du kart tombe à y ≈ 640 (dernier tiers), un sprite de 1,8 m y fait
// ≈ 256 px (un cinquième de la largeur) et le bas de l'écran montre le sol à ≈ 6 m devant la caméra.
export const CAM_H = 2.6;
export const CAM_DIST = 7.2;
const FOCAL_K = 0.8;
const HORIZON_K = 0.375;
/** Plus près que ça (m, en profondeur), on ne projette pas : derrière la caméra ou collé dessus. */
export const NEAR = 1;
/** Plan lointain des sprites (m) : au-delà, on ne dessine plus rien (le sol, lui, se noie dans la brume). */
export const FAR = 240;

/**
 * Caméra derrière `kart`, pour un écran de `w` × `hpx` pixels (CSS). On peut lui passer une pose lissée
 * (angle amorti en dérapage, par exemple) plutôt que la pose brute du kart.
 * Sur un écran plus large que 16:9, la focale suit la hauteur (on voit plus large, le kart garde sa taille) ;
 * plus étroit, elle suit la largeur (le kart rapetisse avec l'écran).
 */
export function chaseCam(kart: { x: number; y: number; a: number }, w: number, hpx: number): Cam {
  const focal = FOCAL_K * Math.min(w, (hpx * 16) / 9);
  return {
    x: kart.x - Math.cos(kart.a) * CAM_DIST,
    y: kart.y - Math.sin(kart.a) * CAM_DIST,
    a: kart.a, h: CAM_H, dist: CAM_DIST, focal,
    horizon: Math.round(hpx * HORIZON_K),
    w, h2: hpx,
  };
}

/**
 * Point du sol (z = 0) → écran. `scale` = pixels par mètre à cette profondeur ; un objet levé de z mètres
 * s'affiche à `sy − z × scale`. Null si le point est derrière la caméra ou à moins de NEAR mètres devant.
 */
export function toScreen(c: Cam, wx: number, wy: number): { sx: number; sy: number; scale: number; depth: number } | null {
  const dx = wx - c.x, dy = wy - c.y, ca = Math.cos(c.a), sa = Math.sin(c.a);
  const depth = dx * ca + dy * sa;
  if (!(depth >= NEAR)) return null;
  const lateral = dy * ca - dx * sa;               // positif à droite
  const scale = c.focal / depth;
  return { sx: c.w / 2 + lateral * scale, sy: c.horizon + c.h * scale, scale, depth };
}

/**
 * Ligne d'écran `row` (px, sous l'horizon) → bouts gauche (x = 0) et droit (x = w) de la bande de sol qu'elle
 * montre. Tout le long d'une ligne la profondeur est constante : on passe d'un bout à l'autre en ligne droite.
 * Null à l'horizon et au-dessus.
 */
export function rowToWorld(c: Cam, row: number): { x0: number; y0: number; x1: number; y1: number } | null {
  const below = row - c.horizon;
  if (!(below > 0)) return null;
  const depth = (c.h * c.focal) / below, half = (c.w / 2) * (depth / c.focal);
  const ca = Math.cos(c.a), sa = Math.sin(c.a);
  const cx = c.x + ca * depth, cy = c.y + sa * depth;
  return { x0: cx + sa * half, y0: cy - ca * half, x1: cx - sa * half, y1: cy + ca * half };
}

/**
 * Angle sous lequel la caméra voit un sprite qui va vers `heading`, en 8 secteurs de 45° :
 * 0 = de dos (même sens que la caméra), 2 = il file vers la droite de l'écran (on voit son flanc gauche),
 * 4 = de face, 6 = il file vers la gauche. Les sprites dessinent 0 à 4 ; 5, 6, 7 sont 3, 2, 1 en miroir.
 * Le modulo 8 fait le bouclage à ±π (un tour complet = 8 secteurs) : pas besoin de ramener l'angle.
 */
export function viewOf(camA: number, heading: number): number {
  const v = Math.round((heading - camA) / (Math.PI / 4)) % 8;
  return (v + 8) % 8;
}

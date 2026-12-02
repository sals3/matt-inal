# Le Grand Prix Merguez-di : plan de construction

> **Pour les agents :** SOUS-SKILL REQUIS : superpowers:subagent-driven-development (recommandé) ou superpowers:executing-plans pour exécuter ce plan tâche par tâche. Les étapes utilisent des cases à cocher (`- [ ]`).

**But :** un vrai jeu de karts multijoueur, vue derrière le kart (pseudo-3D « mode 7 »), pilotes-aliments en 2D, objets à lancer, intégré au Matt'inal comme type de question `kart`.

**Architecture :** la logique de jeu partagée (pistes, physique, tours, objets) vit dans `src/kart/` et tourne autant dans le navigateur (le kart du joueur) que sur le serveur (validation, bots, objets). Une classe `KartRace` sur le serveur gère une course : garage, départ, positions, tours, objets, bots, et diffuse un instantané compact des karts 15 fois par seconde sur un message WebSocket à part. Le navigateur dessine la piste en perspective sur canvas (sol échantillonné ligne par ligne dans une texture hors écran) et les sprites 2D dessinés par code par-dessus.

**Pile :** Bun (serveur, WebSocket, bundling, `bun test`), React 19, canvas 2D, TypeScript. Aucune nouvelle dépendance.

**Spec :** `docs/superpowers/specs/2026-12-02-grand-prix-merguez-di-design.md`

## Contraintes globales

- Aucune nouvelle dépendance npm. Canvas 2D seulement.
- Tout le texte d'interface en français du Québec, au tutoiement, ton du reste de l'app. Commentaires de code en français, comme le reste du dépôt.
- Pilotes, objets, pistes et noms **originaux** : aucun nom, personnage ou visuel d'un jeu existant.
- Type de question : `"kart"`. Libellé : « Grand Prix Merguez-di ».
- Identifiants fixes : pilotes `poutine | hotdog | pizza | taco | sushi | croissant | beigne | brocoli` ; karts `chariot | lunch | toaster` ; pistes `cafeteria | cabane` ; objets `chili | chili3 | meatball | sprout | syrup | mustard | lettuce | sugar | pie`.
- Garage 20 000 ms (`GARAGE_MS`), feux 4 000 ms (`COUNTDOWN_MS`). Tours : 3 par défaut, 2 à 4 dans l'éditeur, 1 à 4 acceptés par le serveur (pour les tests). Grille de 8 complétée par des bots ; au-delà de 8 humains, la grille grandit jusqu'à 12 (`GRID_MAX`).
- Chrono par défaut 180 s ; `cleanQuestion` accepte jusqu'à 240 s pour `kart` (120 s pour les autres types). Choix d'éditeur : 120, 150, 180, 210, 240 s.
- Fin de course : tous les humains arrivés, **ou** 30 000 ms après l'arrivée du premier humain (`FINISH_GRACE_MS`), **ou** chrono de la question.
- Pointage : à l'arrivée `(1000 + bonus vitesse + podium[200, 100, 50]) × mult`, podium entre humains, bonus vitesse mesuré depuis le feu vert sur la fenêtre `timeLimit×1000 − GARAGE_MS − COUNTDOWN_MS` ; sinon `round(700 × progression) × mult`. Points doubles et power-ups de la semaine : oui. Mort subite et Question à enjeu : non.
- Instantanés de karts ≈ 15/s ; `PublicState` garde son rythme (`broadcastSoon`, 4/s au plus pendant la course).
- Course durée cible : ≈ 2 min pour 3 tours (tour ≈ 35–45 s avec le kart équilibré).
- Travail sur la branche `grand-prix-merguez-di`, jamais directement sur `main`.

## Points de vigilance (non couverts par les tests de base)

1. **Reconnexion en pleine course** (WebSocket qui saute, onglet rechargé) : le joueur reprend son kart là où le serveur l'a vu en dernier, pas sur la grille. → test `selfState` à la tâche 7, et le client l'utilise à la tâche 12.
2. **Matt clique « Révéler maintenant » en pleine course** : la course s'arrête, ceux qui roulent sont notés selon leur progression, les timers de `KartRace` sont tous arrêtés. → test à la tâche 7.
3. **Joueur arrivé après le feu vert** : il regarde (caméra sur le meneur), ses positions sont ignorées, il n'a pas de points. → test à la tâche 7.
4. **Grande équipe** : 11 humains → 11 karts sans bot, 12 cases de grille distinctes et sur la route ; 13e humain spectateur. → test à la tâche 2 (cases) et 7 (grille).
5. **Onglet en arrière-plan ou cellulaire en portrait** : `dt` plafonné (pas de saut à travers les murs), flèches et espace ne font pas défiler la page, canvas qui tient dans la largeur, boutons tactiles. → test de `dt` à la tâche 3, vérification manuelle à la tâche 15.

---

## Structure des fichiers

| Fichier | Rôle |
|---|---|
| `src/kart/track.ts` | Définitions des 2 pistes et géométrie : ligne centrale lissée, projection, surface, cases de grille, boîtes, plaques turbo, décor |
| `src/kart/physics.ts` | Karts (stats), entrée clavier, pas de simulation d'un kart, dérapage et mini-turbo, départ canon, drapeaux d'effets |
| `src/kart/rules.ts` | Constantes de course, tours et points de passage, progression, classement, chronologie |
| `src/kart/items.ts` | Objets (méta), tirage selon le rang, simulation des objets lancés |
| `src/kart/bots.ts` | Pilotage et usage d'objets des bots |
| `src/kart/race.ts` | `KartRace` : la course côté serveur |
| `src/kart.test.ts` | Tests unitaires de tout `src/kart/` |
| `web/kart/camera.ts` | Maths de caméra pures (projection d'un point du monde à l'écran) |
| `web/kart/render.ts` | Texture du sol, rendu mode 7, ciel et décor lointain, sprites projetés |
| `web/kart/sprites.ts` | Pilotes, karts, objets et décor dessinés par code, avec cache ; portraits ; images PNG facultatives |
| `web/kart/KartGame.tsx` | Écran du joueur : garage, boucle de jeu, réseau, interpolation, HUD, contrôles tactiles |
| `web/kart/KartLive.tsx` | Écran de Matt (carte vue de dessus, classement, fil), révélation, éditeur, aperçu |
| `web/kart/audio.ts` | Bruit de moteur synthétisé et sons d'objets |
| Modifiés | `src/shared.ts`, `src/scoring.ts`, `src/game.ts`, `src/server.ts`, `web/lib.ts`, `web/Player.tsx`, `web/Host.tsx`, `web/ui.tsx`, `web/Editor.tsx`, `web/fun.tsx`, `web/app.css`, `scripts/smoke.ts`, `README.md` |

Unités : mètres, secondes pour la physique, millisecondes (horloge serveur) pour les effets et la chronologie. Angle `a` en radians, 0 = vers +x, sens trigonométrique ; l'axe y du monde pointe vers le bas de la texture (comme le canvas).

---

### Tâche 1 : le type `kart` dans les données partagées

**Fichiers :** Modifier `src/shared.ts`, `src/server.ts` (`cleanQuestion`), `web/Editor.tsx` (`blankQuestion`, `TIMES`), `web/fun.tsx:151`, `web/Player.tsx`, `web/Host.tsx`, `web/ui.tsx` (listes `["music", "hunt", "race"]` et `["hunt", "race"]`). Test : `src/rules.test.ts` (existant).

**Interfaces :**
- Produit : `QType` inclut `"kart"` ; `QData` gagne `track?: "cafeteria" | "cabane"`, `laps?: number`, `bots?: boolean` ; `TYPES` gagne `{ id: "kart", label: "Grand Prix Merguez-di", hint: "La course de karts du mercredi : choisis ton pilote-aliment et ton kart, puis pilote au clavier." }`.
- Produit : `PublicState.kart: KartPublic | null` et les messages (types définis ici, remplis plus tard) :

```ts
export type PilotId = "poutine" | "hotdog" | "pizza" | "taco" | "sushi" | "croissant" | "beigne" | "brocoli";
export type KartId = "chariot" | "lunch" | "toaster";
export type TrackId = "cafeteria" | "cabane";
export type ItemKind = "chili" | "chili3" | "meatball" | "sprout" | "syrup" | "mustard" | "lettuce" | "sugar" | "pie";
export interface KartEntry { pilot: PilotId; kart: KartId; ready: boolean; bot?: string /* nom du bot */ }
export interface KartPublic {
  track: TrackId; laps: number;
  go: number;            // heure serveur du feu vert (recule si tout le monde est prêt)
  entries: Record<string, KartEntry>;
  order: string[];       // ordre de la grille, fixé au moment du décompte
  finished: { id: string; place: number; time: number }[];
  endAt: number | null;  // fin forcée : arrivée du premier humain + 30 s
  final: { id: string; place: number; time?: number; prog: number }[] | null; // à la révélation, bots compris
}
export interface KartSnap { id: string; x: number; y: number; a: number; v: number; lap: number; place: number; fx: number }
export interface Shot { id: string; kind: "meatball" | "sprout" | "syrup"; owner: string; x: number; y: number; a: number; at: number; target?: string }
export type KartEvent =
  | { k: "shot"; shot: Shot }
  | { k: "gone"; id: string; hit?: string }
  | { k: "mustard"; from: string; to: string[] }
  | { k: "pie"; from: string; to: string; land: number }
  | { k: "hit"; by: string; to: string; item: ItemKind }
  | { k: "finish"; id: string; place: number };
// ClientMsg :
// | { t: "kpick"; qid: string; pilot: PilotId; kart: KartId; ready?: boolean }
// | { t: "kpos"; qid: string; x: number; y: number; a: number; v: number; fx: number }
// | { t: "kbox"; qid: string; box: number }
// | { t: "kuse"; qid: string; back?: boolean }
// | { t: "khit"; qid: string; item: ItemKind; shot?: string; by?: string }
// ServerMsg :
// | { t: "karts"; at: number; k: KartSnap[] }
// | { t: "kev"; ev: KartEvent }
// | { t: "kitem"; item: ItemKind | null; n?: number }   // n : piments restants du trio
```

- [ ] **Étape 1 : test qui échoue** dans `src/rules.test.ts` : `cleanQuestion` n'est pas exporté ; exporter `cleanQuestion` de `src/server.ts` serait lancer le serveur. Déplacer `cleanQuestion` (et ses petits utilitaires `clean`, `linkedPlayer` reçu en paramètre) dans un nouveau `src/questions.ts` exportant `cleanQuestion(raw: any, opts: { isPlayer: (id: string) => boolean; hasScene: (id: string) => boolean }): Question | null`, puis écrire :

```ts
test("kart : piste, tours et chrono nettoyés", () => {
  const q = cleanQuestion({ id: "k1", type: "kart", prompt: "GP", timeLimit: 999, data: { track: "lune", laps: 9, bots: false, sudden: true, stake: true } }, opts)!;
  expect(q.timeLimit).toBe(240);
  expect(q.data).toEqual({ track: "cafeteria", laps: 4, bots: false });
  expect(cleanQuestion({ id: "k2", type: "kart", timeLimit: 30, data: { track: "cabane", laps: 0 } }, opts)!.data).toEqual({ track: "cabane", laps: 1, bots: true });
  expect(cleanQuestion({ id: "m", type: "mc", timeLimit: 999, data: {} }, opts)!.timeLimit).toBe(120);
});
```

- [ ] **Étape 2 :** `bun test src/rules.test.ts` → ÉCHEC (module ou type `kart` absent).
- [ ] **Étape 3 :** implémenter `src/questions.ts` (comportement existant inchangé pour les autres types), y brancher `src/server.ts`, ajouter les types ci-dessus à `src/shared.ts`, `kart: null` dans `Game.state()`, `blankQuestion("kart")` = `{ emoji: "🌭", prompt: "Le Grand Prix Merguez-di : pédale au fond!", timeLimit: 180, data: { track: "cafeteria", laps: 3, bots: true } }`, et `"kart"` dans les listes d'exclusion d'image, de mort subite et d'enjeu (Editor, Player, Host, ui, fun). L'éditeur montre `[120, 150, 180, 210, 240]` comme choix de chrono pour `kart`. `Game.help` refuse : « Pas de coup de main au Grand Prix : chacun son volant! ». `Game.answer` refuse : « Pilote jusqu'à l'arrivée! ».
- [ ] **Étape 4 :** `bun test && bun run typecheck` → tout passe.
- [ ] **Étape 5 :** créer la branche `grand-prix-merguez-di`, commit « Grand Prix : le type de question kart ».

### Tâche 2 : les pistes

**Fichiers :** Créer `src/kart/track.ts`. Test : `src/kart.test.ts`.

**Interfaces :**
- Consomme : `TrackId` (tâche 1).
- Produit :

```ts
export type Surface = "road" | "curb" | "off" | "wall";
export interface TrackDef {
  id: TrackId; name: string; blurb: string;
  points: [number, number][];   // points de contrôle de la ligne centrale, boucle fermée, en mètres, sens de course
  width: number;                // largeur de la route
  boxes: number[];              // rangées de boîtes, en fraction du tour (0..1)
  pads: { at: number; off: number }[]; // plaques turbo : fraction du tour, décalage latéral (m)
  theme: TrackTheme;            // couleurs du sol, du ciel, du décor ; laissé au constructeur
}
export interface TrackGeom {
  def: TrackDef; n: number; len: number;
  x: Float64Array; y: Float64Array; s: Float64Array; nx: Float64Array; ny: Float64Array; // échantillons tous les 2 m
  cps: number[];                // 8 points de passage (s en m), cps[0] = 0 = ligne de départ
  boxes: { i: number; x: number; y: number; s: number }[]; // 4 boîtes par rangée, réparties sur la largeur
  pads: { x: number; y: number; a: number }[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number }; // avec marge de 40 m
}
export const TRACKS: Record<TrackId, TrackDef>;
export function trackGeom(id: TrackId): TrackGeom;                       // mémorisé
export function project(g: TrackGeom, x: number, y: number, hint?: number): { i: number; s: number; off: number };
export function pointAt(g: TrackGeom, s: number, off?: number): { x: number; y: number; a: number };
export function surface(g: TrackGeom, off: number): Surface;              // |off| ≤ w/2 route, ≤ w/2+1.5 bordure, ≤ w/2+14 hors-piste, au-delà mur
export function gridSlot(g: TrackGeom, slot: number): { x: number; y: number; a: number }; // 2 colonnes décalées, derrière la ligne
```

Le lissage est en Catmull-Rom fermé ; `project` cherche autour de `hint` (±40 échantillons) et refait une recherche complète si `hint` est absent ou si le résultat est à plus de 30 m de la ligne. `off` est signé (positif à gauche dans le sens de course).

- [ ] **Étape 1 : tests qui échouent :**

```ts
describe.each(["cafeteria", "cabane"] as const)("piste %s", (id) => {
  const g = trackGeom(id);
  test("tour de 700 à 1 100 m, boucle fermée", () => {
    expect(g.len).toBeGreaterThan(700); expect(g.len).toBeLessThan(1100);
    expect(Math.hypot(g.x[0]! - g.x[g.n - 1]!, g.y[0]! - g.y[g.n - 1]!)).toBeLessThan(3);
  });
  test("projection d'un point de la ligne et d'un point décalé", () => {
    for (const s of [0, g.len * 0.37, g.len * 0.81]) {
      const p = pointAt(g, s, 0), q = project(g, p.x, p.y);
      expect(Math.abs(q.s - s)).toBeLessThan(1); expect(Math.abs(q.off)).toBeLessThan(0.5);
      const side = pointAt(g, s, 5);
      expect(project(g, side.x, side.y).off).toBeCloseTo(5, 0);
    }
  });
  test("surfaces", () => {
    expect(surface(g, 0)).toBe("road"); expect(surface(g, g.def.width / 2 + 1)).toBe("curb");
    expect(surface(g, -(g.def.width / 2 + 8))).toBe("off"); expect(surface(g, g.def.width / 2 + 20)).toBe("wall");
  });
  test("12 cases de grille distinctes, sur la route, derrière la ligne", () => {
    const slots = Array.from({ length: 12 }, (_, k) => gridSlot(g, k));
    for (const [k, p] of slots.entries()) {
      const q = project(g, p.x, p.y);
      expect(surface(g, q.off)).toBe("road");
      expect(q.s).toBeGreaterThan(g.len - 80);
      for (const o of slots.slice(k + 1)) expect(Math.hypot(o.x - p.x, o.y - p.y)).toBeGreaterThan(3);
    }
  });
  test("la piste ne se recoupe pas (deux bouts éloignés sur la ligne sont à plus d'une largeur + hors-piste)", () => {
    for (let i = 0; i < g.n; i += 5) for (let j = i + 40; j < g.n - 40 + Math.min(i, 40); j += 5)
      expect(Math.hypot(g.x[i]! - g.x[j]!, g.y[i]! - g.y[j]!)).toBeGreaterThan(g.def.width + 30);
  });
});
```

- [ ] **Étape 2 :** `bun test src/kart.test.ts` → ÉCHEC.
- [ ] **Étape 3 :** implémenter `track.ts`. Les deux tracés sont à dessiner à la main : la Cafétéria aux grands virages larges (largeur 16 m), la Cabane à sucre avec deux épingles et une chicane (largeur 14 m). 2 à 3 rangées de boîtes et 2 à 4 plaques turbo par piste. Le thème décrit les couleurs du sol (route, bordures rouge et blanc, hors-piste : damier crème et sarcelle à la Cafétéria, neige à la Cabane), le ciel et une liste de décors posés hors piste (`{ kind, s, off }` tirés d'une graine fixe : tables, distributrices, bouteilles de ketchup géantes ; érables rouges, sapins, chaudières, la cabane).
- [ ] **Étape 4 :** `bun test src/kart.test.ts` → PASSE.
- [ ] **Étape 5 :** commit « Grand Prix : les pistes ».

### Tâche 3 : la physique d'un kart

**Fichiers :** Créer `src/kart/physics.ts`. Test : `src/kart.test.ts`.

**Interfaces :**
- Consomme : `TrackGeom`, `project`, `surface`, `pointAt` (tâche 2) ; `KartId` (tâche 1).
- Produit :

```ts
export const KARTS: Record<KartId, { name: string; emoji: string; vmax: number; accel: number; turn: number; stars: [number, number, number] }>;
// chariot  « Le Chariot d'épicerie » 🛒 vmax 30, accel 11, turn 1.9, ★ [3,1,2]
// lunch    « La Boîte à lunch »      🥪 vmax 28, accel 14, turn 2.2, ★ [2,2,2]
// toaster  « Le Grille-pain »        🍞 vmax 26, accel 18, turn 2.6, ★ [1,3,3]
export const VMAX_ABS = 46;            // plus vite que tout turbo possible : plafond du serveur
export const FX = { SPIN: 1, BOOST: 2, SHIELD: 4, SUGAR: 8, DRIFT: 16, SPARK1: 32, SPARK2: 64, STICKY: 128, DONE: 256 } as const;
export interface Input { up: boolean; down: boolean; left: boolean; right: boolean; drift: boolean }
export interface KartPhys {
  x: number; y: number; a: number; v: number; hint: number;
  driftDir: -1 | 0 | 1; driftMs: number;
  boostUntil: number; boostMul: number; spinUntil: number; stickyUntil: number; starUntil: number; shield: boolean;
  surf: Surface; s: number; off: number;
}
export function newKart(pose: { x: number; y: number; a: number }): KartPhys;
export function stepKart(k: KartPhys, inp: Input, dt: number, now: number, g: TrackGeom, kart: KartId): void; // dt plafonné à 0.05
export function boost(k: KartPhys, now: number, ms: number, mul: number): void;   // garde le plus fort / le plus long
export function startBoost(firstPressMs: number | null, goMs: number): "rocket" | "spin" | "none";
export function kartFx(k: KartPhys, now: number): number;                        // drapeaux FX pour l'instantané
```

Valeurs fixées : hors-piste plafonne à 45 % de `vmax` (sauf sous turbo ou sucre) ; bordure 85 % ; mur : le kart est replacé à la limite, `v *= -0.3`. Freiner à `v > 0` décélère à 25 m/s², puis marche arrière jusqu'à −6 m/s. Rotation proportionnelle à `turn × min(1, |v| / 8)`. Dérapage (touche tenue en tournant, `v > 10`) : virage plus serré, `driftMs` charge quand on tourne dans le sens du dérapage ; étincelles bleues à 800 ms, orange à 1 800 ms ; relâcher → mini-turbo 600 ms ou 1 200 ms à ×1,3. Toupie (`spinUntil`) : `v` tombe à 20 % et aucune commande. Collant (sirop) : vitesse max 40 % et direction qui tremble. Sucre : ×1,25, ignore hors-piste. Piment et plaque turbo : `boost(k, now, 1500 | 1000, 1.4)`. Départ canon : accélérer pour la première fois entre `go − 600` et `go` → « rocket » (turbo 1 200 ms ×1,4) ; tenu depuis avant `go − 1 500` → « spin » (patine 800 ms) ; sinon « none ».

- [ ] **Étape 1 : tests qui échouent :**

```ts
const g = trackGeom("cafeteria");
const at = (s: number) => newKart(pointAt(g, s));
const run = (k: KartPhys, inp: Partial<Input>, secs: number, kart: KartId = "lunch", t0 = 0) => {
  for (let i = 0; i < secs * 60; i++) stepKart(k, { up: false, down: false, left: false, right: false, drift: false, ...inp }, 1 / 60, t0 + (i * 1000) / 60, g, kart);
};
test("accélère vers vmax sans la dépasser", () => {
  const k = at(10); run(k, { up: true }, 1);
  expect(k.v).toBeGreaterThan(8); run(k, { up: true }, 8);
  expect(k.v).toBeLessThanOrEqual(KARTS.lunch.vmax + 0.01);
});
test("le grille-pain accélère plus vite, le chariot va plus vite", () => {
  const t = at(10), c = at(10); run(t, { up: true }, 1, "toaster"); run(c, { up: true }, 1, "chariot");
  expect(t.v).toBeGreaterThan(c.v);
});
test("hors-piste : plafonné à 45 %", () => {
  const p = pointAt(g, 100, g.def.width / 2 + 8); const k = newKart(p); k.v = 28;
  run(k, { up: true }, 2); expect(k.v).toBeLessThanOrEqual(KARTS.lunch.vmax * 0.45 + 0.5);
});
test("tourner change la direction", () => { const k = at(10); k.v = 20; const a0 = k.a; run(k, { up: true, left: true }, 0.5); expect(k.a).not.toBeCloseTo(a0, 1); });
test("dérapage tenu 2 s puis relâché : mini-turbo orange", () => {
  const k = at(10); k.v = 25; run(k, { up: true, left: true, drift: true }, 2);
  expect(kartFx(k, 2000) & FX.SPARK2).toBeTruthy();
  run(k, { up: true }, 1 / 60, "lunch", 2000);
  expect(k.boostUntil).toBeGreaterThan(2000 + 1100);
});
test("toupie : pas de contrôle, vitesse réduite", () => { const k = at(10); k.v = 25; k.spinUntil = 1000; run(k, { up: true }, 0.3); expect(k.v).toBeLessThan(8); });
test("un dt énorme (onglet en arrière-plan) est plafonné", () => { const k = at(10); k.v = 28; const x0 = k.x, y0 = k.y; stepKart(k, { up: true, down: false, left: false, right: false, drift: false }, 5, 0, g, "lunch"); expect(Math.hypot(k.x - x0, k.y - y0)).toBeLessThan(2); });
test("départ canon", () => {
  expect(startBoost(9600, 10000)).toBe("rocket"); expect(startBoost(8000, 10000)).toBe("spin");
  expect(startBoost(null, 10000)).toBe("none"); expect(startBoost(10200, 10000)).toBe("none");
});
```

- [ ] **Étape 2 :** `bun test src/kart.test.ts` → ÉCHEC.
- [ ] **Étape 3 :** implémenter `physics.ts`.
- [ ] **Étape 4 :** `bun test src/kart.test.ts` → PASSE.
- [ ] **Étape 5 :** commit « Grand Prix : la physique des karts ».

### Tâche 4 : tours, progression et classement

**Fichiers :** Créer `src/kart/rules.ts`. Test : `src/kart.test.ts`.

**Interfaces :**
- Consomme : `TrackGeom` (tâche 2).
- Produit :

```ts
export const GARAGE_MS = 20_000, COUNTDOWN_MS = 4_000, FINISH_GRACE_MS = 30_000, GRID = 8, GRID_MAX = 12;
export const kartLaps = (q: Pick<Question, "data">) => number;          // 1..4, défaut 3
export interface LapState { lap: number; next: number; s: number }     // lap commence à 1 ; next = prochain point de passage
export function startLap(): LapState;                                   // { lap: 1, next: 1, s: <sur la grille> }
export function advanceLap(st: LapState, s: number, g: TrackGeom): LapState; // ne compte un point que franchi vers l'avant, dans l'ordre
export function progress(st: LapState, g: TrackGeom): number;           // (lap−1)·len + s ; sur la grille avant la ligne : s − len
export function raceFraction(st: LapState, g: TrackGeom, laps: number): number; // 0..1
export function isFinished(st: LapState, laps: number): boolean;        // lap > laps
export function rankIds(entries: { id: string; prog: number; finishedAt?: number }[]): string[]; // arrivés d'abord (par heure), puis par progression
export function kartWindowMs(q: Pick<Question, "timeLimit">): number;   // timeLimit·1000 − GARAGE_MS − COUNTDOWN_MS
```

Franchir un point de passage : `s` passe de `[cp − 30, cp)` à `[cp, cp + 60)` (le point 0, la ligne, se franchit en passant de `s > len − 30` à `s < 60`). On ne peut franchir que `next` ; quand `next` revient à 0 et que la ligne est franchie, `lap++` et `next = 1`.

- [ ] **Étape 1 : tests qui échouent :**

```ts
const g = trackGeom("cabane");
const drive = (st: LapState, from: number, to: number, step = 5) => { for (let s = from; s <= to; s += step) st = advanceLap(st, ((s % g.len) + g.len) % g.len, g); return st; };
test("un tour complet vers l'avant fait passer au tour 2", () => { expect(drive(startLap(), g.len - 20, g.len * 2 + 10).lap).toBe(2); });
test("reculer à travers la ligne ne compte pas", () => { let st = drive(startLap(), g.len - 20, g.len + 20); st = advanceLap(st, g.len - 10, g); expect(st.lap).toBe(1); });
test("couper la piste (sauter des points de passage) ne compte pas", () => {
  let st = drive(startLap(), g.len - 20, g.len + g.cps[2]! + 5);
  st = advanceLap(st, g.cps[6]! + 2, g); st = drive(st, g.cps[6]! + 2, g.len + 10);
  expect(st.lap).toBe(1);
});
test("progression négative sur la grille, puis croissante", () => { const st = advanceLap(startLap(), g.len - 15, g); expect(progress(st, g)).toBeCloseTo(-15, 0); });
test("classement : arrivés d'abord, puis progression", () => {
  expect(rankIds([{ id: "a", prog: 900 }, { id: "b", prog: 2000, finishedAt: 50 }, { id: "c", prog: 2000, finishedAt: 40 }, { id: "d", prog: 1200 }])).toEqual(["c", "b", "d", "a"]);
});
test("fenêtre du bonus vitesse : depuis le feu vert", () => { expect(kartWindowMs({ timeLimit: 180 })).toBe(156_000); });
```

- [ ] **Étape 2 :** ÉCHEC. **Étape 3 :** implémenter. **Étape 4 :** PASSE. **Étape 5 :** commit « Grand Prix : tours et classement ».

### Tâche 5 : les objets

**Fichiers :** Créer `src/kart/items.ts`. Test : `src/kart.test.ts`.

**Interfaces :**
- Consomme : `TrackGeom`, `project`, `surface`, `pointAt` (tâche 2) ; `ItemKind`, `Shot` (tâche 1).
- Produit :

```ts
export const ITEMS: Record<ItemKind, { emoji: string; name: string; desc: string }>;
// chili « Piment fort » 🌶️ ; chili3 « Trio de piments » 🌶️ ; meatball « Boulette de viande » 🧆 ; sprout « Chou de Bruxelles chercheur » 🥬 ;
// syrup « Flaque de sirop d'érable » 🍁 ; mustard « Giclée de moutarde » 🌭 ; lettuce « Bouclier de laitue » 🥗 ; sugar « Rush de sucre » 🍬 ; pie « Tourtière volante » 🥧
export function itemTier(rank: number, total: number): "head" | "middle" | "back"; // f = (rank−1)/(total−1) : < 0.25 tête, ≤ 0.75 milieu, sinon fin ; total = 1 → tête
export function rollItem(rank: number, total: number, rand: () => number, pieFlying?: boolean): ItemKind;
export interface ShotSim { x: number; y: number; a: number; hint: number; alive: boolean; bounces: number }
export function initShot(shot: Shot, g: TrackGeom): ShotSim;
export function stepShot(sim: ShotSim, shot: Shot, dt: number, g: TrackGeom, targetPos?: { x: number; y: number }): void;
export const SHOT = { meatballSpeed: 55, sproutSpeed: 48, meatballMs: 8000, syrupMs: 40_000, hitRadius: 2.2, pieMs: 2500, mustardMs: 3000, sugarMs: 6000, spinMs: 1200, stickyMs: 1500 };
```

Tables (poids) : tête `{ chili: 25, meatball: 30, syrup: 25, lettuce: 20 }` ; milieu `{ chili: 15, chili3: 15, meatball: 20, sprout: 15, syrup: 10, mustard: 15, lettuce: 10 }` ; fin `{ chili3: 25, sprout: 20, mustard: 15, sugar: 25, chili: 5, pie: 10 }`. La tourtière n'est tirée que pour les 2 derniers rangs et si `pieFlying` est faux (sinon son poids passe à `chili3`). Boulette : ligne droite, rebondit sur les murs (réflexion par rapport à la normale de la piste), disparaît après 3 rebonds ou 8 s. Chou : suit la ligne centrale vers l'avant, puis fonce droit sur `targetPos` à moins de 30 m. Sirop : immobile.

- [ ] **Étape 1 : tests qui échouent :**

```ts
const seq = (...v: number[]) => { let i = 0; return () => v[i++ % v.length]!; };
test("le premier n'a jamais d'objet de remontée", () => {
  for (let r = 0; r < 1; r += 0.01) expect(["chili", "meatball", "syrup", "lettuce"]).toContain(rollItem(1, 8, () => r));
});
test("le dernier peut avoir la tourtière, pas si une vole déjà", () => {
  const all = new Set(Array.from({ length: 100 }, (_, i) => rollItem(8, 8, () => i / 100)));
  expect(all.has("pie")).toBe(true); expect(all.has("sugar")).toBe(true);
  expect(new Set(Array.from({ length: 100 }, (_, i) => rollItem(8, 8, () => i / 100, true))).has("pie")).toBe(false);
});
test("le 6e sur 8 n'a pas la tourtière", () => { expect(new Set(Array.from({ length: 100 }, (_, i) => rollItem(6, 8, () => i / 100))).has("pie")).toBe(false); });
test("seul en course : table de tête", () => { expect(itemTier(1, 1)).toBe("head"); });
test("la boulette roule tout droit puis rebondit sur le mur sans sortir", () => {
  const g = trackGeom("cafeteria"); const p = pointAt(g, 50);
  const shot: Shot = { id: "s", kind: "meatball", owner: "a", x: p.x, y: p.y, a: p.a + 1.2, at: 0 };
  const sim = initShot(shot, g);
  for (let i = 0; i < 120; i++) { stepShot(sim, shot, 1 / 60, g); expect(surface(g, project(g, sim.x, sim.y, sim.hint).off)).not.toBe("wall"); }
  expect(sim.bounces).toBeGreaterThan(0);
});
test("le chou rattrape sa cible", () => {
  const g = trackGeom("cafeteria"); const p = pointAt(g, 50), t = pointAt(g, 140, 3);
  const shot: Shot = { id: "c", kind: "sprout", owner: "a", x: p.x, y: p.y, a: p.a, at: 0, target: "b" };
  const sim = initShot(shot, g);
  for (let i = 0; i < 240 && Math.hypot(sim.x - t.x, sim.y - t.y) > SHOT.hitRadius; i++) stepShot(sim, shot, 1 / 60, g, t);
  expect(Math.hypot(sim.x - t.x, sim.y - t.y)).toBeLessThanOrEqual(SHOT.hitRadius);
});
```

- [ ] **Étape 2 :** ÉCHEC. **Étape 3 :** implémenter. **Étape 4 :** PASSE. **Étape 5 :** commit « Grand Prix : les objets ».

### Tâche 6 : le pointage

**Fichiers :** Modifier `src/scoring.ts`. Test : `src/scoring.test.ts`.

**Interfaces :**
- Consomme : `kartWindowMs` (tâche 4), `RACE_PODIUM`, `HUNT_PARTIAL`, `BASE`, `speedBonus`.
- Produit : dans `scoreQuestion`, branche `q.type === "kart"`. Valeur d'une réponse kart : `KartRun = { finish: boolean; time?: number /* ms depuis le feu vert */; prog: number /* 0..1 */ }` exporté de `src/kart/rules.ts`. `validAnswer` retourne `undefined` pour `kart`. `detail` : arrivé → `🏁 1er en 1:52` / `🏁 3e en 2:05` ; sinon → `🏎️ 64 % de la course`. Le bonus vitesse garde les règles existantes (`away`, `shelled`, `crowned`, `freeze`) mais s'applique sur `time` et `kartWindowMs(q)`.

- [ ] **Étape 1 : tests qui échouent :**

```ts
const kq = (o: Partial<Question> = {}): Question => ({ id: "k", type: "kart", prompt: "", emoji: "", imageId: null, timeLimit: 180, speedBonus: false, doublePoints: false, data: { track: "cafeteria", laps: 3 }, ...o });
test("kart : podium entre humains, part de 700 pour les autres", () => {
  const r = scoreQuestion(kq(), [
    { playerId: "b", value: { finish: true, time: 130_000, prog: 1 }, at: 160_000 },
    { playerId: "a", value: { finish: true, time: 120_000, prog: 1 }, at: 150_000 },
    { playerId: "c", value: { finish: false, prog: 0.5 }, at: 170_000 },
  ]);
  expect(r.points).toEqual({ a: 1200, b: 1100, c: 350 });
  expect(r.detail.a).toBe("🏁 1er en 2:00"); expect(r.detail.c).toBe("🏎️ 50 % de la course");
});
test("kart : bonus vitesse depuis le feu vert, points doubles", () => {
  const r = scoreQuestion(kq({ speedBonus: true, doublePoints: true }), [{ playerId: "a", value: { finish: true, time: 78_000, prog: 1 }, at: 102_000 }]);
  expect(r.points.a).toBe((1000 + 100 + 200) * 2); // 78 s sur une fenêtre de 156 s → 100
});
```

- [ ] **Étape 2 :** ÉCHEC. **Étape 3 :** implémenter. **Étape 4 :** `bun test` → PASSE. **Étape 5 :** commit « Grand Prix : le pointage ».

### Tâche 7 : la course côté serveur (garage, départ, positions, tours, arrivée)

**Fichiers :** Créer `src/kart/race.ts`. Modifier `src/game.ts`, `src/server.ts` (routage des messages `k*`). Test : `src/kart.test.ts`.

**Interfaces :**
- Consomme : tâches 1 à 6.
- Produit :

```ts
export interface KartRaceOpts {
  q: Question; startedAt: number; racers: Player[];             // présents au début de la question
  now: () => number; rand: () => number;
  publish: (m: ServerMsg) => void; publishTo: (id: string, m: ServerMsg) => void;
  onFinish: (id: string, run: KartRun, at: number) => void;      // at : ms depuis startedAt (pour saveAnswers)
  onEnd: () => void;                                             // course finie (tous arrivés ou fin forcée) → Game.doReveal()
  onChange: () => void;                                          // l'état public a changé → Game.broadcastSoon()
  autoTick?: boolean;                                            // false dans les tests : on appelle tick() à la main
}
export class KartRace {
  constructor(o: KartRaceOpts);
  join(p: Player): void;                                         // pendant le garage seulement ; après : spectateur
  pick(id: string, pilot: PilotId, kart: KartId, ready?: boolean): string | null;
  pos(id: string, m: { x: number; y: number; a: number; v: number; fx: number }): void;
  box(id: string, box: number): string | null;                   // tâche 8
  use(id: string, back: boolean): string | null;                 // tâche 8
  hit(id: string, m: { item: ItemKind; shot?: string; by?: string }): void; // tâche 8
  tick(): void;                                                  // bots, objets, instantané (15/s), fin de course
  publicState(): KartPublic;
  selfState(id: string): KartSnap | null;                        // dernière position acceptée (reconnexion)
  results(): { id: string; run: KartRun; at: number }[];         // humains pas encore arrivés, pour la révélation
  stop(): void;                                                  // arrête tous les timers
}
```

Règles : pilote par défaut tiré parmi ceux pas encore pris, kart par défaut `lunch` ; plusieurs humains peuvent avoir le même pilote. Quand tous les humains présents sont prêts, `go = max(now + COUNTDOWN_MS, startedAt + 3000)`. La grille (`order`) se fixe à `go − COUNTDOWN_MS` : humains mélangés derrière, bots devant, au plus `GRID_MAX` karts ; bots seulement si `q.data.bots !== false`, jusqu'à `GRID`. Avant `go`, les positions sont ignorées (le kart reste sur sa case). Une position est rejetée (on garde l'ancienne) si elle est à plus de `VMAX_ABS × dt + 3` m de la dernière acceptée, avec `dt` = temps serveur écoulé ; au plus une position par 40 ms. Le serveur calcule lui-même `project` → `advanceLap` ; à l'arrivée : place, `onFinish(id, { finish: true, time: now − go, prog: 1 }, now − startedAt)`, événement `finish`, toast « 🏁 Julie gagne le Grand Prix! » ou « 🏁 Kevin arrive 3e. ». Premier humain arrivé → `endAt = now + FINISH_GRACE_MS`. Tous les humains arrivés, ou `now ≥ endAt` → `onEnd()`. Instantané `karts` publié à chaque tick pair (le tick tourne à 30/s quand `autoTick`).

Dans `Game` : `kart: KartRace | null` créé dans `startQuestion` pour `kart` (avec `racers` = présents), `stop()` dans `doReveal`, `close` et le prochain `startQuestion` ; `state().kart = this.kart?.publicState() ?? null`, et `final` rempli à la révélation (bots compris) ; `doReveal` ajoute `kart.results()` aux réponses ; `join` appelle `kart.join`. `server.ts` route `kpick | kpos | kbox | kuse | khit` (vérifie `qid`) ; à l'ouverture d'un socket pendant une course, envoie `kitem` et l'instantané courant au joueur.

- [ ] **Étape 1 : tests qui échouent** (horloge simulée `let t = 0; now: () => t`, `autoTick: false`, `publish` qui accumule les messages) :

```ts
test("garage : choix, prêt → départ avancé", () => { /* 2 joueurs ; pick(a, "taco", "toaster", true) puis pick(b, …, true) à t=2000 → publicState().go === 6000, entries.a.pilot === "taco" */ });
test("même pilote permis pour deux joueurs", () => { /* pick(a,"poutine",…) et pick(b,"poutine",…) → null pour les deux */ });
test("grille : 3 humains + 5 bots ; 11 humains → 0 bot ; bots: false → 0 bot ; 13 humains → 12 karts", () => { /* order.length et entries[*].bot */ });
test("positions ignorées avant le feu vert", () => { /* pos(a, loin) à t < go → selfState(a) toujours sur sa case */ });
test("pas de téléportation", () => { /* t = go + 1000 ; pos(a, à 200 m) → rejetée ; pos(a, à 20 m) → acceptée */ });
test("arrivée : onFinish avec le temps depuis le feu vert, puis fin 30 s après le premier", () => {
  /* q.data.laps = 1 ; faire avancer a le long de pointAt() à 40 m/s par pas de 50 ms (tick entre chaque) jusqu'à la fin du tour ;
     onFinish appelé une fois : run.finish === true, run.time ≈ t − go, place 1 ; endAt === t_arrivée + 30000 ;
     t = endAt → tick() → onEnd appelé */
});
test("tous les humains arrivés → onEnd tout de suite", () => {});
test("joueur arrivé après le feu vert : spectateur", () => { /* join(z) à t > go − COUNTDOWN_MS → absent de order, pos(z) ignorée */ });
test("révéler en pleine course : results() donne la progression, stop() arrête les timers", () => { /* results()[0].run.finish === false, 0 < prog < 1 */ });
test("reconnexion : selfState donne la dernière position acceptée", () => {});
```

Écrire chaque test avec ses assertions concrètes comme décrit dans les commentaires.
- [ ] **Étape 2 :** ÉCHEC. **Étape 3 :** implémenter `KartRace` (sans objets ni bots pour l'instant : `box/use/hit` retournent `null` et ne font rien, les bots restent sur leur case) et l'intégration `Game`/`server.ts`. **Étape 4 :** `bun test && bun run typecheck` → PASSE. **Étape 5 :** commit « Grand Prix : la course côté serveur ».

### Tâche 8 : les objets côté serveur

**Fichiers :** Modifier `src/kart/race.ts`. Test : `src/kart.test.ts`.

**Interfaces :** Consomme `rollItem`, `initShot`, `stepShot`, `SHOT`, `ITEMS` (tâche 5). Remplit `box`, `use`, `hit` de la tâche 7.

Règles : `box(id, i)` refusé si la boîte `i` est à plus de 8 m de la dernière position acceptée, si le joueur porte déjà un objet, ou si ce joueur a pris cette boîte il y a moins de 3 s ; sinon tirage selon le rang courant → `publishTo(id, { t: "kitem", item, n })` (n = 3 pour `chili3`). `use(id, back)` consomme l'objet porté : `chili`/`chili3` → rien à diffuser (effet local, `n` décrémenté) ; `meatball` → tir devant (ou derrière si `back`) depuis la position du kart ; `sprout` → cible = kart juste devant (ou le meneur si on est premier : rien, le chou part tout droit) ; `syrup` → déposé 3 m derrière ; `mustard` → `{ k: "mustard", from, to: karts devant }` ; `lettuce`, `sugar` → effets locaux ; `pie` → `{ k: "pie", from, to: meneur, land: now + SHOT.pieMs }`. Les tirs sont simulés au tick sur le serveur (pour les bots et la durée de vie) ; `gone` est diffusé à la fin de vie. `hit(id, { item, shot?, by? })` : retire le tir s'il existe et diffuse `gone` + `hit` (le serveur ne remet pas en doute le joueur touché, il valide seulement que le tir ou l'auteur existent et que l'objet correspond) ; toast pour le fil (« 🥬 Kevin a eu Julie! »). Un même tir ne compte qu'une fois.

- [ ] **Étape 1 : tests qui échouent :** boîte trop loin refusée ; boîte proche → `kitem` privé ; deuxième boîte en portant un objet refusée ; `use` d'une boulette → événement `shot` avec `owner` ; `hit` sur ce tir → `gone` (avec `hit`) puis `hit` diffusés, un deuxième `hit` sur le même tir ignoré ; moutarde → `to` contient exactement les karts devant ; tourtière → `to` = le meneur ; `use` sans objet → message d'erreur « T'as rien dans les mains! ».
- [ ] **Étape 2 :** ÉCHEC. **Étape 3 :** implémenter. **Étape 4 :** PASSE. **Étape 5 :** commit « Grand Prix : les objets côté serveur ».

### Tâche 9 : les bots

**Fichiers :** Créer `src/kart/bots.ts`. Modifier `src/kart/race.ts`. Test : `src/kart.test.ts`.

**Interfaces :**
- Consomme : `stepKart`, `newKart`, `project`, `pointAt` ; tirs (tâche 8).
- Produit :

```ts
export const BOT_NAMES: Record<PilotId, string>;   // un nom de bot par pilote (ex. « Robo-Brocoli »)
export interface Bot { id: string; pilot: PilotId; kart: KartId; k: KartPhys; skill: number /* 0.9..0.98 */; line: number /* décalage latéral préféré */; item: ItemKind | null; itemAt: number }
export function botInput(b: Bot, g: TrackGeom, leadProg: number, myProg: number, now: number, rand: () => number): Input;
export function botWantsToUse(b: Bot, ahead: KartSnap | null, behind: KartSnap | null, now: number, rand: () => number): { use: boolean; back: boolean };
```

Le bot vise un point de la ligne centrale à 12 + v·0,6 m devant (décalé de `line`), tourne vers lui, freine si l'angle dépasse 0,6 rad à grande vitesse ; il dérape dans les longs virages. Élastique doux : derrière le meneur humain de plus de 150 m → vmax ×1,06 ; devant de plus de 100 m → ×0,92. Il utilise son objet 2 à 6 s après l'avoir reçu ; boulette vers l'avant si un kart est à moins de 40 m devant, sinon vers l'arrière ; sirop toujours derrière. Les tirs touchent les bots côté serveur (même rayon). Les bots passent les boîtes et tirent un objet comme les humains.

- [ ] **Étape 1 : tests qui échouent :**

```ts
test.each(["cafeteria", "cabane"] as const)("un bot fait un tour de %s en moins de 55 s sans rester coincé", (id) => {
  /* simulation à 60 Hz depuis gridSlot(g, 0) ; advanceLap à chaque pas ; lap === 2 avant 55 s ; jamais 3 s de suite à v < 3 après le départ */
});
test("course de 1 tour avec 7 bots et 1 humain immobile : les bots arrivent, onEnd à endAt", () => {});
```

- [ ] **Étape 2 :** ÉCHEC. **Étape 3 :** implémenter (ajuster les tracés de la tâche 2 si un bot reste coincé). **Étape 4 :** PASSE. **Étape 5 :** commit « Grand Prix : les pilotes de l'ordinateur ».

### Tâche 10 : le rendu en perspective

**Fichiers :** Créer `web/kart/camera.ts`, `web/kart/render.ts`. Test : `src/kart.test.ts` (pour `camera.ts`, fonctions pures).

**Interfaces :**

```ts
// camera.ts
export interface Cam { x: number; y: number; a: number; h: number /* hauteur, m */; dist: number /* recul derrière le kart */; focal: number; horizon: number /* ligne d'horizon, px */; w: number; h2: number /* hauteur de l'écran, px */ }
export function chaseCam(kart: { x: number; y: number; a: number }, w: number, hpx: number): Cam;
export function toScreen(c: Cam, wx: number, wy: number): { sx: number; sy: number; scale: number; depth: number } | null; // null si derrière ou trop près
export function rowToWorld(c: Cam, row: number): { x0: number; y0: number; x1: number; y1: number } | null; // bouts gauche et droit de la ligne de sol
// render.ts
export function buildFloor(g: TrackGeom): { data: Uint32Array; size: number; scale: number; minX: number; minY: number; canvas: HTMLCanvasElement }; // ≈ 2048², dessiné une fois
export function drawWorld(ctx: CanvasRenderingContext2D, cam: Cam, floor: ReturnType<typeof buildFloor>, g: TrackGeom, now: number): void; // ciel + décor lointain + sol
export function drawSprites(ctx: CanvasRenderingContext2D, cam: Cam, list: SpriteDraw[]): void; // triés du plus loin au plus proche
export type SpriteDraw = { x: number; y: number; z?: number; size: number; draw: (ctx: CanvasRenderingContext2D, px: number, view: number) => void; heading?: number };
```

Le sol est rendu dans un tampon basse résolution (≈ 400 px de large, `ImageData` + `Uint32Array`) puis agrandi sans lissage ; les sprites sont dessinés en pleine résolution par-dessus. Au-delà de la texture, couleur unie du hors-piste. Le décor lointain (montagnes et cabane, ou mur de cafétéria avec fenêtres et menu) défile avec l'angle de la caméra. `view` (0..7) = angle du kart vu par la caméra, pour choisir le dessin.

- [ ] **Étape 1 : tests qui échouent :** `toScreen` d'un point 20 m devant la caméra, centré → `sx ≈ w/2`, `sy > horizon` ; un point plus loin → `scale` plus petit et `sy` plus proche de l'horizon ; un point derrière → `null` ; `rowToWorld(c, horizon + 1)` est plus loin que `rowToWorld(c, h2 − 1)`.
- [ ] **Étape 2 :** ÉCHEC. **Étape 3 :** implémenter `camera.ts` puis `render.ts`. **Étape 4 :** `bun test` → PASSE ; `render.ts` est vérifié à l'écran à la tâche 12. **Étape 5 :** commit « Grand Prix : le rendu en perspective ».

### Tâche 11 : les sprites dessinés par code

**Fichiers :** Créer `web/kart/sprites.ts`. Modifier `src/server.ts` (route `/kart-art/:file`).

**Interfaces :**

```ts
export const PILOTS: Record<PilotId, { name: string; food: string; colors: { main: string; dark: string; accent: string }; quips: { pass: string; hit: string } }>;
// noms proposés : Ti-Poutine, Le Steamé, Pepperoni Pépé, Taco Tac, Maki Mak, Croustillant, Beignette, Brocoli Bio
export function drawRacer(ctx: CanvasRenderingContext2D, pilot: PilotId, kart: KartId, color: string, view: number, px: number, opts: { fx: number; now: number; steer: number }): void; // mis en cache par (pilot, kart, color, view) hors effets
export function drawPortrait(ctx: CanvasRenderingContext2D, pilot: PilotId, px: number): void;
export function drawShot(ctx: CanvasRenderingContext2D, kind: Shot["kind"] | "pie", px: number, now: number): void;
export function drawBox(ctx: CanvasRenderingContext2D, px: number, now: number): void;
export function drawDecor(ctx: CanvasRenderingContext2D, kind: string, px: number): void;
export function PortraitImg(props: { pilot: PilotId; size: number }): JSX.Element; // essaie /kart-art/<pilot>.png, sinon drawPortrait dans un canvas
```

Chaque pilote est un aliment avec un visage expressif (yeux, sourcils, bouche) posé sur un kart dont la carrosserie suit l'angle `view` : de dos (0), trois quarts arrière (1), côté (2), trois quarts avant (3), face (4), et 5 à 7 en miroir de 3 à 1. Le grille-pain fait sauter une tranche de pain quand `fx & BOOST`. Toupie : rotation du sprite ; bouclier : bulle de laitue ; sucre : contour arc-en-ciel qui clignote. La route `/kart-art/:file` sert `web/kart/art/<pilot>.png` si le fichier existe (nom validé par `/^(poutine|hotdog|pizza|taco|sushi|croissant|beigne|brocoli|logo)\.png$/`), sinon 404.

- [ ] **Étape 1 :** implémenter `sprites.ts` et la route.
- [ ] **Étape 2 :** vérification visuelle : page de développement temporaire (ou le garage de la tâche 12) qui dessine les 8 pilotes × 3 karts sous les 8 angles ; capture d'écran avec les outils Chrome. Attendu : chaque aliment reconnaissable, visages lisibles à 48 px, angles cohérents.
- [ ] **Étape 3 :** `bun run typecheck` → PASSE ; commit « Grand Prix : les pilotes-aliments ».

### Tâche 12 : l'écran du joueur

**Fichiers :** Créer `web/kart/KartGame.tsx`, `web/kart/audio.ts`. Modifier `web/lib.ts` (`useGame` : abonnements `onKart(fn: (m: Extract<ServerMsg, { t: "karts" | "kev" | "kitem" }>) => () => void)`), `web/Player.tsx` (branche `q.type === "kart"`, astuce, titres de révélation : « Sur le podium! », « Au fil d'arrivée! », « Belle course! », « Resté au garage! »), `web/app.css`.

**Interfaces :**
- Consomme : tout `src/kart/`, `web/kart/camera.ts`, `render.ts`, `sprites.ts`.
- Produit : `export function KartGame(props: { q: Question; s: PublicState; me: Player; offset: { current: number }; done: boolean; send: (m: ClientMsg) => void; onKart: ReturnType<typeof useGame>["onKart"] }): JSX.Element`.

Comportement :
- **Garage** (`now < go − COUNTDOWN_MS`) : 8 cartes de pilotes (portrait, nom), 3 cartes de karts (étoiles vitesse, accélération, maniabilité), aperçu du pilote dans son kart qui tourne, bouton « Prêt! », chrono du garage, liste des pilotes déjà choisis par l'équipe. Chaque changement envoie `kpick`.
- **Course** : canvas 16:9 sur toute la largeur ; boucle `requestAnimationFrame` : lit les touches, `stepKart`, `advanceLap` local (pour l'affichage), collisions avec boîtes (→ `kbox`), plaques turbo, tirs et sirop (→ `khit` + effet local), karts au sucre à moins de 2 m (→ `khit` `item: "sugar"`), envoie `kpos` toutes les 66 ms. Karts des autres interpolés à `serverNow − 100 ms` entre deux instantanés. Caméra derrière le kart. Au démarrage (ou reconnexion) en pleine course, le kart part de `selfState` (dernier instantané le concernant) au lieu de la grille.
- **Touches** : ↑/W, ↓/S, ←/A, →/D, Espace ou Maj (dérapage), X, E ou Ctrl (objet ; ↓ tenue = vers l'arrière). `preventDefault` sur ces touches tant que la course est affichée et que le focus n'est pas dans un champ.
- **HUD** : place en gros (« 3e », « /8 »), « Tour 2/3 », case d'objet avec roulette de 1,5 s, mini-carte, chrono, messages (« 🥬 Kevin t'a eu! », « 🚀 Départ canon! », « 🏁 Dernier tour! »), tache de moutarde 3 s, ombre de la tourtière qui grossit sur la cible.
- **Feux** : 3, 2, 1, PARTEZ, avec le départ canon.
- **Arrivée** : « 🏁 2e! » puis vue spectateur (caméra derrière le meneur encore en course). Spectateur arrivé en retard : idem dès le départ.
- **Cellulaire** (pointeur tactile) : accélération automatique, boutons ◀ ▶ en bas à gauche, dérapage et objet en bas à droite.
- **Son** (`audio.ts`) : moteur (oscillateur en dents de scie filtré, fréquence selon la vitesse, coupé si `isSoundOn()` est faux), et sons d'objets via `sfx` (ajouter `boost`, `hit`, `item` à `SFX`).

- [ ] **Étape 1 :** implémenter.
- [ ] **Étape 2 :** vérification dans le navigateur (serveur `bun run dev`, un quiz `kart` créé par l'API, 1 joueur + bots) : garage → choix → feux → piloter un tour complet au clavier ; attendu : ≥ 50 images/s sur un portable, kart qui suit la piste, bots visibles et qui doublent, place et tour justes.
- [ ] **Étape 3 :** `bun run typecheck && bun test` → PASSE ; commit « Grand Prix : l'écran du joueur ».

### Tâche 13 : l'écran de Matt, la révélation et l'éditeur

**Fichiers :** Créer `web/kart/KartLive.tsx`. Modifier `web/Host.tsx`, `web/ui.tsx` (`RevealPanel`, fond `BG.kart`), `web/Editor.tsx`, `web/app.css`.

**Interfaces :**
- Produit : `KartLive({ s, onKart })` (garage : grille des pilotes choisis avec portraits ; course : grande carte vue de dessus de la piste — texture `buildFloor` réduite — avec chaque kart en pastille portrait, classement en direct avec tours, fil des 6 derniers événements, compte à rebours de fin forcée) ; `KartReveal({ s, meId })` (classement final `kart.final`, bots compris et marqués 🤖, portrait, kart, temps ou %, points) ; `KartEditor({ q, patchData })` (2 cartes de pistes avec mini-carte et description, tours 2/3/4, case « Compléter la grille avec des bots ») ; `KartPreview({ q })`.

- [ ] **Étape 1 :** implémenter et brancher (`Host.QuestionScreen`, `RevealPanel`, éditeur et aperçu téléphone).
- [ ] **Étape 2 :** vérification dans le navigateur : l'écran d'animation montre la grille puis la carte en direct ; l'éditeur crée, enregistre et recharge une question `kart` (piste, tours, bots) ; la révélation montre le classement et les points.
- [ ] **Étape 3 :** `bun run typecheck && bun test` → PASSE ; commit « Grand Prix : écran d'animation, révélation et éditeur ».

### Tâche 14 : test de bout en bout et README

**Fichiers :** Modifier `scripts/smoke.ts`, `README.md`.

- [ ] **Étape 1 :** dans `smoke.ts`, après la course de poissons : quiz avec une question `{ type: "kart", timeLimit: 120, data: { track: "cafeteria", laps: 1, bots: true } }` ; les 3 joueurs envoient `kpick` prêt → `go` avancé ; avant `go`, une `kpos` lointaine est ignorée ; après `go`, Julie roule le long de `pointAt(trackGeom("cafeteria"), s)` à 40 m/s (une `kpos` par 50 ms) jusqu'à l'arrivée ; une `kpos` téléportée est rejetée ; on reçoit des messages `karts` avec des bots ; Julie a `finished[0].place === 1` ; à la révélation, `points[julie] ≥ 1200` et `kart.final` contient des bots.
- [ ] **Étape 2 :** `bun run dev` dans un terminal, puis `ADMIN_PIN=… bun scripts/smoke.ts` → tous les ✓.
- [ ] **Étape 3 :** README : nouvelle puce « 🌭 Le Grand Prix Merguez-di » (karts, pilotes, objets, pistes, pointage, `web/kart/art/` pour les illustrations facultatives). Commit « Grand Prix : test de bout en bout et README ».

### Tâche 15 : essai complet et finition

- [ ] **Étape 1 :** essai à plusieurs dans le navigateur (2 onglets joueurs + écran d'animation + bots) : objets lancés entre les deux joueurs (boulette, chou, sirop, moutarde, tourtière), message « qui t'a eu », fil sur l'écran de Matt ; reconnexion en pleine course (recharger l'onglet) ; « Révéler maintenant » en pleine course ; affichage cellulaire en portrait (outil de redimensionnement) avec boutons tactiles ; l'espace et les flèches ne font pas défiler la page.
- [ ] **Étape 2 :** corriger ce qui cloche (une tâche de correction par problème, avec un test quand c'est de la logique).
- [ ] **Étape 3 :** `bun test && bun run typecheck` → PASSE ; commit final ; rédiger les invites OpenAI des 8 portraits et du logo pour l'utilisateur.

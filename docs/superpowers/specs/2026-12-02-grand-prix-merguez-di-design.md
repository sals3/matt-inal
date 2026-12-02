# 🌭 Le Grand Prix Merguez-di : design

*2026-12-02 · la course du mercredi du Matt'inal*

## L'intention

L'équipe veut un **vrai jeu de karts** pour le mercredi, pas un mini-jeu de couloirs comme « La grande course » (les poissons). Chacun pilote pour vrai au clavier (accélérer, freiner, tourner), choisit son **pilote-aliment** et son **kart** avant le départ, et on se lance des objets entre collègues. Le but : un moment fort et drôle du standup du mercredi, qu'on a envie de revoir chaque semaine.

**Réussi si :** l'équipe rit, se charrie (« Kevin m'a lancé un chou de Bruxelles dans le dernier virage »), et redemande la course la semaine suivante.

## Objectifs

- Vue **derrière le kart**, piste en perspective jusqu'à l'horizon (le look « karts des années 90 »). Pilotes et objets en **sprites 2D**. *(Choisi par l'utilisateur.)*
- Contrôle réel : accélération, frein ou marche arrière, direction, dérapage. *(Demandé.)*
- Écran **garage** avant le départ : choix du pilote-aliment et du kart. *(Demandé.)*
- **Vraies compétences de karts** : objets ramassés dans des boîtes et lancés sur les autres, dérapage avec mini-turbo, départ canon. *(Demandé ; détail proposé ci-dessous.)*
- **Multijoueur en temps réel** : on voit les karts des collègues sur la piste et les objets les touchent pour vrai.
- Des **pilotes de l'ordinateur** remplissent la grille jusqu'à 8 karts.
- Nom avec jeu de mots : **Le Grand Prix Merguez-di**. *(Proposé, l'utilisateur peut le changer.)*

## Non-objectifs

- Pas de vraie 3D (three.js, modèles 3D) : lourd, et les pilotes perdraient leur charme 2D.
- Pas d'éditeur de pistes pour Matt : les pistes sont faites à la main dans le code.
- Pas de collisions physiques fines entre karts (un simple « bump » qui pousse suffit).
- Pas de mode solo ni de contre-la-montre hors du quiz.
- Pas de manette de jeu (seulement clavier et toucher) dans cette version.

## Anti-objectifs (raté même si ça marche)

- Ça saccade ou ça lag au point que les objets touchent « dans le vide ». La fluidité du kart local passe avant tout.
- Le premier se sauve et la course est jouée d'avance : les objets doivent remettre les retardataires dans le coup.
- On ne comprend pas ce qui nous arrive (touché par quoi, par qui).
- Ça ressemble à une copie d'un jeu existant : pilotes, objets, pistes et noms sont **originaux**, à saveur de bouffe.

## Contraintes

- Pile actuelle : Bun (`Bun.serve`, WebSocket, bundling), React 19, canvas 2D, aucune librairie de jeu. On reste sans dépendance.
- Intégré au Matt'inal comme **nouveau type de question** (`kart`), comme `race` et `hunt` : même lobby, même écran d'animation, même pointage au classement.
- Équipe de 11 personnes, souvent sur ordinateur dans Teams ; certains sur cellulaire.
- Le serveur tourne sur une seule réplique Azure Container Apps : tout l'état de course est en mémoire dans `Game`.
- Tout le texte de l'interface est en français (Québec), au tutoiement, comme le reste de l'app.

## Approches considérées

| Approche | Pour | Contre |
|---|---|---|
| **A. Derrière le kart, pseudo-3D (« mode 7 ») sur canvas** ✅ | Le plus « vrai jeu de karts », le plus stylé ; zéro dépendance ; sprites 2D naturels | Plus de travail (rendu du sol en perspective, sprites sous plusieurs angles, lisibilité des objets) |
| B. Vue de dessus, caméra qui suit | Plus simple, on voit toute la piste et les objets venir | Moins immersif, fait « petites autos » |
| C. Vraie 3D (three.js) avec sprites 2D | Look moderne | Dépendance lourde, pistes 3D à modéliser, perd le charme 2D |

**Choix de l'utilisateur : A.**

## Le déroulement d'une course

Tout est calculé à partir de `startedAt` de la question (horloge du serveur, `offset` déjà géré par `useGame`) :

1. **Garage, 20 s** : chaque joueur choisit pilote et kart (des choix par défaut si on ne touche à rien). Bouton « Prêt! » ; si tous les joueurs présents sont prêts, on passe au décompte plus tôt (le serveur annonce l'heure de départ). L'écran de Matt montre la grille qui se remplit.
2. **Feux de départ, 4 s** : 3, 2, 1, PARTEZ. *Départ canon* : accélérer pile au « 1 » donne un petit turbo ; accélérer trop tôt fait patiner.
3. **Course : 3 tours** (réglable de 2 à 4 dans l'éditeur).
4. **Fin** : quand tous les humains ont fini, ou 30 s après l'arrivée du premier humain, ou à la fin du chrono de la question. Puis révélation automatique.
5. **Révélation** : classement final (bots inclus pour le plaisir), points de chacun.

Un joueur qui arrive après le début du décompte regarde la course (caméra sur le meneur) sans courir.

## Le pilotage

- **↑ / W** accélérer · **↓ / S** freiner, puis reculer · **← → / A D** tourner.
- **Espace (ou Maj)** : saut et **dérapage**. Tenir en tournant fait des étincelles (bleues, puis orange) ; relâcher donne un **mini-turbo** (court, puis plus long).
- **X, E ou Ctrl** : utiliser l'objet. Avec **↓** enfoncé : le lancer vers l'arrière.
- Hors-piste (gazon, neige) : on ralentit. Bordures : on rebondit. Plaques turbo au sol.
- **Cellulaire** : accélération automatique, gros boutons gauche, droite, dérapage et objet.

### Les karts (les stats)

| Kart | Vitesse | Accélération | Maniabilité |
|---|---|---|---|
| 🛒 Le Chariot d'épicerie | ★★★ | ★ | ★★ |
| 🥪 La Boîte à lunch | ★★ | ★★ | ★★ |
| 🍞 Le Grille-pain (du pain grillé saute à chaque turbo) | ★ | ★★★ | ★★★ |

Le kart prend la couleur du joueur. Les pilotes sont **cosmétiques** : seules les stats du kart comptent (pas d'équilibrage par pilote).

### Les pilotes-aliments (8)

Poutine, hot-dog steamé, pointe de pizza, taco, sushi, croissant, beigne, brocoli (le seul « santé », très fier de l'être). Chacun a un nom à jeu de mots (à finaliser avec l'utilisateur, il peut les renommer) et une petite réplique quand il dépasse ou se fait toucher. Les bots prennent les pilotes restants.

## Les objets (les compétences)

Une rangée de **boîtes à surprises** par tour, à quelques endroits de la piste. On ne porte qu'un objet à la fois. La roulette tourne 1,5 s. **Plus on est loin, meilleurs sont les objets** (le serveur tire l'objet selon le rang).

| Objet | Effet | Pour qui |
|---|---|---|
| 🌶️ Piment fort | Turbo 1,5 s | tout le monde |
| 🌶️🌶️🌶️ Trio de piments | 3 turbos à utiliser un à un | milieu et fin |
| 🧆 Boulette de viande | Roule tout droit (devant ou derrière), rebondit sur les bordures, fait tourner en toupie le kart touché | tout le monde |
| 🥬 Chou de Bruxelles chercheur | Fonce sur le kart juste devant toi | milieu et fin |
| 🍁 Flaque de sirop d'érable | Déposée derrière toi : colle et fait déraper qui roule dedans | tête et milieu |
| 🌭 Giclée de moutarde | Tache l'écran de tous ceux devant toi pendant 3 s | milieu et fin |
| 🥗 Bouclier de laitue | Bloque le prochain coup | tête et milieu |
| 🍬 Rush de sucre | 6 s invincible et plus vite ; bousculer quelqu'un le fait tourner | fin seulement |
| 🥧 Tourtière volante | Survole tout le monde et s'écrase sur le premier | derniers seulement |

Chaque coup reçu affiche **qui** l'a lancé (« 🥬 Kevin t'a eu! ») et le fil d'événements de l'écran de Matt le raconte.

## Les pistes

Deux pistes au départ, au choix de Matt dans l'éditeur :

- **Le Circuit de la Cafétéria** (facile) : larges virages, plancher en damier, plateaux et distributrices en décor.
- **La Cabane à sucre** (moyenne) : piste enneigée, épingles, érables, plaques turbo ; le décor au loin a des montagnes et une cabane.

Une piste, c'est : une ligne centrale fermée (liste de points lissée), une largeur, des zones (route, bordure, hors-piste), les boîtes à surprises, les plaques turbo, la ligne de départ et les points de passage pour compter les tours. La texture du sol est dessinée une fois dans un canvas hors écran ; le rendu en perspective l'échantillonne à chaque image.

## Le multijoueur

- **Chaque joueur fait rouler son propre kart** dans son navigateur (fluidité maximale) et envoie sa position environ 15 fois par seconde : position, direction, vitesse, tour, progression le long de la piste, état (toupie, turbo, bouclier…).
- **Le serveur** vérifie (vitesse plafonnée, progression plausible, tours comptés seulement si tous les points de passage sont franchis dans l'ordre), garde l'état, et renvoie à tous un **instantané compact des karts** environ 15 fois par seconde, sur un message à part (pas dans `PublicState`, qui reste à 4 par seconde).
- Les karts des autres sont **interpolés** avec environ 100 ms de retard pour rester fluides.
- **Les bots tournent sur le serveur** (petite boucle de simulation qui suit la ligne de course avec un peu de hasard, utilise ses objets) et sont envoyés dans le même instantané.
- **Objets** : ramasser une boîte → le serveur tire l'objet (selon le rang) et répond en privé. Utiliser → le serveur crée l'objet lancé (identifiant, type, point et heure de départ, cible pour le chou et la tourtière) et l'annonce à tous. Chaque navigateur simule les objets lancés de la même façon. **C'est le navigateur du kart touché qui détecte le coup** sur lui-même et le dit au serveur, qui retire l'objet et l'annonce ; le serveur détecte les coups sur les bots.

## Le pointage

Comme « La grande course » : à l'arrivée, **1 000 + bonus vitesse + podium (200, 100, 50)** ; sinon une part de 700 selon la progression. Le bonus vitesse se mesure à partir du feu vert, pas du début du garage. Les bots ne prennent ni points ni place de podium : le podium se calcule entre humains.

Modificateurs, exactement comme `race` : points doubles et power-ups de la semaine, oui. **Mort subite et Question à enjeu, non** (le serveur les retire déjà pour `race`, `hunt` et `music`, et l'éditeur cache leurs cases).

## Les écrans

- **Joueur** : garage (cartes des pilotes et des karts, stats en étoiles), puis le jeu en plein cadre. Affichage : place (« 3e / 8 »), tour (« 2/3 »), case d'objet avec roulette, mini-carte, chrono.
- **Écran de Matt** (partagé dans Teams) : grille au garage, puis pendant la course une **grande carte vue de dessus** avec tous les karts, le classement en direct, les tours, et le fil des attaques. *(Souhaitable plus tard : une « caméra télé » en perspective qui suit le meneur.)*
- **Éditeur** : choix de la piste, nombre de tours (2 à 4), bots oui ou non. Aperçu de la carte.
- **Révélation** : classement final avec pilotes, karts et points.

## Les illustrations

- **En course**, les sprites sont **dessinés par code** (canvas, style SVG fait à la main comme les poissons). Il faut voir chaque kart sous plusieurs angles (de dos, de trois quarts, de côté, de face, plus les miroirs), tourner, clignoter, faire la toupie et changer de couleur : du dessin par code le permet, des images fixes non.
- **Au garage, au podium et pour le logo**, l'utilisateur peut générer des illustrations avec OpenAI. Claude fournit les invites une fois les pilotes finalisés. Les images vont dans `web/kart/` (PNG à fond transparent) et remplacent les portraits dessinés par code ; **le jeu marche sans elles**.

## Ce qui est décidé par l'utilisateur

- Vrai jeu de pilotage au clavier, pas de couloirs.
- Choix du pilote et du kart au début de la course.
- Pilotes-aliments en 2D, objets et compétences de karts.
- La course du mercredi, avec un jeu de mots.
- Vue derrière le kart.
- Les illustrations des menus peuvent venir d'OpenAI (invites fournies par Claude).

## Les décisions de Claude (à corriger au besoin)

- Nouveau type de question `kart` dans le quiz, avec points au classement.
- Grille de 8 karts complétée par des bots ; au-delà de 8 humains, la grille grandit (jusqu'à 12).
- 3 tours par défaut, garage de 20 s, chrono de question par défaut de 180 s. Le plafond de 120 s de `cleanQuestion` (serveur) et le maximum de 90 s de l'éditeur montent pour le type `kart` (jusqu'à 240 s).
- Plusieurs joueurs peuvent prendre le même pilote (11 personnes pour 8 pilotes) ; la couleur du kart les distingue.
- **Livraison d'un bloc** : le jeu est construit en entier dans cette session, dans l'ordre ci-dessous, et le type `kart` n'arrive dans l'éditeur que quand tout marche. Pas de versions intermédiaires montrées à l'équipe, donc pas besoin de garder les données de question ou les messages compatibles d'une étape à l'autre.
- La liste des karts, des pilotes, des objets et des pistes ci-dessus.
- Le pointage calqué sur `race`, podium entre humains.
- Chaque navigateur fait rouler son kart ; le serveur vérifie, fait rouler les bots et tire les objets.

## Laissé au constructeur

- La résolution du rendu (par exemple, sol en basse résolution agrandi, sprites nets par-dessus), le nombre exact d'angles de sprites, la forme des pistes.
- Les valeurs fines de physique et d'équilibrage (vitesses, durées, tables d'objets par rang), tant que la course dure environ 2 minutes pour 3 tours.
- Le format des messages WebSocket et la méthode d'interpolation.
- Les sons (le petit synthé `sfx` existant, et un bruit de moteur synthétisé si ça reste léger).
- L'organisation des fichiers (par exemple `src/kart.ts` pour la logique partagée et les pistes, `web/kart/*.tsx` pour le rendu).
- L'ordre de construction, à condition d'avoir tôt une version jouable : piloter seul sur une piste → multijoueur et tours → garage et pointage → objets → bots → deuxième piste et finition.
- Les tests : logique partagée (tours, validation, tirage d'objets, pointage) en tests unitaires, et une étape dans `scripts/smoke.ts`.

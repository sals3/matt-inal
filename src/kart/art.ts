// Les illustrations facultatives du Grand Prix (portraits des pilotes, logo), servies par /kart-art/:file.
// Pur, sans E/S : le serveur vérifie le nom ici avant de toucher au disque.

/** Seuls ces noms exacts passent : pas de dossier, pas de « .. », pas d'autre extension. */
const KART_ART = /^(poutine|hotdog|pizza|taco|sushi|croissant|beigne|brocoli|logo)\.png$/;

export const isKartArt = (file: string): boolean => KART_ART.test(file);

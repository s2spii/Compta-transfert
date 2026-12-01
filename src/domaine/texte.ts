/**
 * Utilitaires de texte purs (recherche, nettoyage de saisie).
 */

/** Minuscules sans accents, espaces normalisés : base de la recherche insensible. */
export function normaliserTexteRecherche(texte: string): string {
  return texte
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Supprime les espaces superflus ; renvoie `undefined` pour une chaîne vide. */
export function nettoyerTexte(texte: string | null | undefined): string | undefined {
  if (texte === null || texte === undefined) return undefined;
  const t = texte.trim();
  return t === '' ? undefined : t;
}

/** Accord simple : `pluriel(2, 'opération')` → « 2 opérations ». */
export function pluriel(nombre: number, singulier: string, plurielForme = `${singulier}s`): string {
  return `${nombre} ${Math.abs(nombre) > 1 ? plurielForme : singulier}`;
}

/**
 * Typographie française des textes affichés : espace insécable avant « : » et entre un nombre et
 * « € », espace fine insécable avant « ; ? ! », espaces insécables à l'intérieur des guillemets
 * « … ». Seules les espaces déjà présentes sont remplacées (« 14:05 » ou une URL sont intacts) :
 * la ponctuation ne se retrouve jamais seule en début de ligne.
 */
export function typographie(texte: string): string {
  return texte
    .replace(/[ \t]+:/g, ' :')
    .replace(/[ \t]+([;?!])/g, ' $1')
    .replace(/«[ \t]+/g, '« ')
    .replace(/[ \t]+»/g, ' »')
    .replace(/(\d)[ \t]+€/g, '$1 €');
}

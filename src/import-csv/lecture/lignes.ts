/**
 * Utilitaires de découpage du texte (lignes physiques et enregistrements CSV).
 */

/** Retire les `n` premières lignes physiques (`\n`, `\r\n` ou `\r`). */
export function retirerPremieresLignes(texte: string, n: number): string {
  let position = 0;
  for (let i = 0; i < n && position < texte.length; i++) {
    const fin = texte.slice(position).search(/\r\n|\n|\r/);
    if (fin < 0) return '';
    position += fin + (texte.startsWith('\r\n', position + fin) ? 2 : 1);
  }
  return texte.slice(position);
}

/**
 * Découpe le texte en enregistrements CSV en respectant les guillemets (un champ entre guillemets
 * peut contenir un saut de ligne). S'arrête après `limite` enregistrements non vides.
 */
export function enregistrementsNonVides(texte: string, limite: number): string[] {
  const resultat: string[] = [];
  let debut = 0;
  let entreGuillemets = false;
  for (let i = 0; i <= texte.length && resultat.length < limite; i++) {
    const c = texte[i];
    if (c === '"') {
      entreGuillemets = !entreGuillemets;
    } else if (i === texte.length || (!entreGuillemets && (c === '\n' || c === '\r'))) {
      const enregistrement = texte.slice(debut, i);
      if (enregistrement.trim() !== '') resultat.push(enregistrement);
      if (c === '\r' && texte[i + 1] === '\n') i++;
      debut = i + 1;
    }
  }
  return resultat;
}

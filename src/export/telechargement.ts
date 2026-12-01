/**
 * Déclenchement du téléchargement d'un fichier généré localement.
 */

export type ExtensionExport = 'csv' | 'pdf' | 'json' | 'zip';

/** « Opérations du jour » → `operations-du-jour_2026-12-01_1405.csv`. */
export function nomFichierExport(base: string, extension: ExtensionExport, date: Date = new Date()): string {
  const slug = base
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const p = (n: number) => String(n).padStart(2, '0');
  const horodatage = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}_${p(date.getHours())}${p(date.getMinutes())}`;
  return `${slug || 'export'}_${horodatage}.${extension}`;
}

/** Télécharge un Blob sous le nom donné (lien temporaire, URL libérée ensuite). */
export function telechargerBlob(blob: Blob, nomFichier: string): void {
  const url = URL.createObjectURL(blob);
  const lien = document.createElement('a');
  lien.href = url;
  lien.download = nomFichier;
  lien.rel = 'noopener';
  lien.style.display = 'none';
  document.body.append(lien);
  lien.click();
  lien.remove();
  // Laisse au navigateur le temps de démarrer le téléchargement avant de libérer l'URL.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

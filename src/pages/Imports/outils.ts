/**
 * Petits utilitaires d'affichage des écrans d'import.
 */
import { pluriel } from '@/domaine/texte';

const formateurTaille = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

/** « 845 octets », « 12,4 Ko », « 2,1 Mo ». */
export function formaterTaille(octets: number): string {
  if (octets < 1024) return pluriel(octets, 'octet');
  if (octets < 1024 * 1024) return `${formateurTaille.format(octets / 1024)} Ko`;
  return `${formateurTaille.format(octets / (1024 * 1024))} Mo`;
}

/** Texte tronqué pour un exemple de valeur (« 150,00 », « Client Exemple… »). */
export function abreger(texte: string, longueur = 24): string {
  const t = texte.replace(/\s+/g, ' ').trim();
  return t.length > longueur ? `${t.slice(0, longueur - 1)}…` : t;
}

/** Nombre formaté à la française (« 10 000 »). */
export function formaterNombre(n: number): string {
  return new Intl.NumberFormat('fr-FR').format(n);
}

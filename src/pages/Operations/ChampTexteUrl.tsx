/**
 * Champ texte dont la valeur est portée par l'URL : la frappe est locale, puis reportée dans
 * l'URL après un court délai (pas une entrée d'historique par lettre).
 */
import { useEffect, useState } from 'react';
import { ChampTexte, type ProprietesChampTexte } from '@/ui/Champ';

interface Proprietes extends Omit<ProprietesChampTexte, 'value' | 'onChange'> {
  /** Valeur actuelle dans l'URL. */
  valeurUrl: string;
  onValider: (valeur: string) => void;
  delaiMs?: number;
}

export function ChampTexteUrl({ valeurUrl, onValider, delaiMs = 350, ...props }: Proprietes) {
  const [local, setLocal] = useState(valeurUrl);
  const [urlConnue, setUrlConnue] = useState(valeurUrl);

  // L'URL a changé de l'extérieur (réinitialisation, lien) : le champ suit.
  if (valeurUrl !== urlConnue) {
    setUrlConnue(valeurUrl);
    setLocal(valeurUrl);
  }

  useEffect(() => {
    if (local === valeurUrl) return;
    const minuterie = setTimeout(() => onValider(local), delaiMs);
    return () => clearTimeout(minuterie);
  }, [local, valeurUrl, onValider, delaiMs]);

  return <ChampTexte {...props} value={local} onChange={(e) => setLocal(e.target.value)} />;
}

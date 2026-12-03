/**
 * Indicateur discret de synchronisation dans l'en-tête : masqué quand la synchronisation est
 * désactivée ; sinon un lien vers Paramètres › Synchronisation, annoncé poliment aux lecteurs
 * d'écran (texte toujours présent, visible dès la taille « sm »).
 */
import { clsx } from 'clsx';
import { Link } from 'react-router';
import { chemins } from '@/chemins';
import { useSynchro, type StatutSynchro } from '@/donnees/synchro/hooks';
import { IconeSynchro } from '@/ui/icones';

type Ton = 'succes' | 'attention' | 'critique' | 'bic';

const TONS: Record<Ton, string> = {
  succes: 'bg-succes-fond text-succes',
  attention: 'bg-attention-fond text-attention',
  critique: 'bg-critique-fond text-critique',
  bic: 'bg-bic-clair text-bic',
};

const PAR_STATUT: Record<Exclude<StatutSynchro, 'desactivee'>, { texte: string; ton: Ton }> = {
  a_jour: { texte: 'Synchronisé', ton: 'succes' },
  en_attente: { texte: 'Modifications en attente', ton: 'attention' },
  hors_ligne: { texte: 'Modifications en attente', ton: 'attention' },
  en_cours: { texte: 'Synchronisation en cours', ton: 'bic' },
  reconnexion: { texte: 'Action requise : synchronisation', ton: 'attention' },
  raccordement: { texte: 'Action requise : synchronisation', ton: 'attention' },
  erreur: { texte: 'Erreur de synchronisation', ton: 'critique' },
};

export function IndicateurSynchro() {
  const { statut } = useSynchro();
  if (statut === 'desactivee') return null;
  const { texte, ton } = PAR_STATUT[statut];
  return (
    <span role="status" aria-live="polite" className="inline-flex">
      <Link
        to={{ pathname: chemins.parametres, hash: '#synchronisation' }}
        className={clsx('inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-2.5 text-sm font-semibold', TONS[ton])}
      >
        <IconeSynchro taille={16} className={statut === 'en_cours' ? 'motion-safe:animate-spin' : undefined} />
        <span className="sr-only sm:not-sr-only">{texte}</span>
      </Link>
    </span>
  );
}

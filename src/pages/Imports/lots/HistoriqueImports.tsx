/**
 * Historique des lots d'import : fichier, date, profil, statut, compteurs ; rapport détaillé dans
 * un dialogue (lien profond `?onglet=historique&lot=<id>`).
 */
import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { formaterDateHeure } from '@/domaine/dates';
import { pluriel } from '@/domaine/texte';
import type { ImportLot } from '@/domaine/types';
import { useLotsImport } from '@/donnees/hooks';
import { BadgeStatut } from '@/ui/Badge';
import { Bouton } from '@/ui/Bouton';
import { Dialogue } from '@/ui/Dialogue';
import { EtatVide, Squelette } from '@/ui/Etats';
import { IconeImport } from '@/ui/icones';
import { Tableau } from '@/ui/Tableau';
import { useProfilsDisponibles } from '../hooks';
import { ActionsLot, BrouillonsRestants, RapportLot, ResumeLot } from './Lot';

export function HistoriqueImports({ onNouvelImport }: { onNouvelImport: () => void }) {
  const lots = useLotsImport();
  const profils = useProfilsDisponibles();
  const [params, setParams] = useSearchParams();
  const nomsProfils = useMemo(() => new Map((profils ?? []).map((p) => [p.id, p.nom])), [profils]);
  if (!lots) return <Squelette lignes={4} libelle="Chargement de l’historique…" />;

  const idOuvert = params.get('lot');
  const lotOuvert = idOuvert ? lots.find((l) => l.id === idOuvert) : undefined;
  const ouvrir = (id: string | null) => {
    const suivant = new URLSearchParams(params);
    if (id) suivant.set('lot', id);
    else suivant.delete('lot');
    setParams(suivant);
  };
  const nomProfil = (lot: ImportLot) => (lot.profilId ? (nomsProfils.get(lot.profilId) ?? 'Profil supprimé') : undefined);

  if (lots.length === 0) {
    return (
      <EtatVide
        icone={<IconeImport taille={32} />}
        titre="Aucun import pour l’instant"
        message="Importez un relevé CSV d’un opérateur : ses opérations seront contrôlées puis enregistrées en brouillon avant validation."
        action={
          <Bouton variante="principal" onClick={onNouvelImport}>
            Importer un fichier
          </Bouton>
        }
      />
    );
  }

  return (
    <>
      <Tableau<ImportLot>
        legende="Historique des imports"
        lignes={lots}
        cleLigne={(l) => l.id}
        titreCarte={(l) => <span className="break-all">{l.nomFichier}</span>}
        colonnes={[
          { cle: 'fichier', entete: 'Fichier', rendu: (l) => <span className="font-semibold break-all">{l.nomFichier}</span>, masquerSurMobile: true },
          { cle: 'date', entete: 'Importé le', rendu: (l) => <span className="chiffres whitespace-nowrap">{formaterDateHeure(l.importeLe)}</span> },
          { cle: 'profil', entete: 'Profil', rendu: (l) => nomProfil(l) ?? <span className="text-encre-douce">Réglage ponctuel</span> },
          { cle: 'statut', entete: 'Statut', rendu: (l) => <BadgeStatut entite="import" statut={l.statut} /> },
          {
            cle: 'lignes',
            entete: 'Lignes importées',
            rendu: (l) => (
              <span className="text-sm">
                <span className="chiffres">{l.rapport.importees}</span> sur <span className="chiffres">{l.rapport.total}</span>
                {l.rapport.erreurs > 0 ? <span className="text-critique">, {pluriel(l.rapport.erreurs, 'erreur')}</span> : null}
                {l.rapport.doublons > 0 ? <span>, {pluriel(l.rapport.doublons, 'doublon')}</span> : null}
              </span>
            ),
          },
          {
            cle: 'actions',
            entete: <span className="sr-only">Actions</span>,
            alignement: 'droite',
            rendu: (l) => (
              <Bouton variante={l.statut === 'brouillon' ? 'principal' : 'secondaire'} onClick={() => ouvrir(l.id)} aria-label={`Ouvrir le rapport de « ${l.nomFichier} »`}>
                {l.statut === 'brouillon' ? 'Vérifier et valider' : 'Voir le rapport'}
              </Bouton>
            ),
          },
        ]}
      />
      <Dialogue
        ouvert={lotOuvert !== undefined}
        onFermer={() => ouvrir(null)}
        titre={lotOuvert ? `Import « ${lotOuvert.nomFichier} »` : 'Import'}
        taille="large"
        variante="feuille"
      >
        {lotOuvert ? (
          <div className="flex flex-col gap-5">
            <ResumeLot lot={lotOuvert} nomProfil={nomProfil(lotOuvert)} />
            <BrouillonsRestants lot={lotOuvert} />
            <ActionsLot lot={lotOuvert} compact />
            <RapportLot lot={lotOuvert} />
          </div>
        ) : null}
      </Dialogue>
    </>
  );
}

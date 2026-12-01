/**
 * Corbeille : opérations et dépôts supprimés logiquement. Restauration, suppression définitive
 * (double confirmation ; le journal d'audit est conservé) et corbeille vidée en une fois.
 */
import { useState } from 'react';
import { chemins } from '@/chemins';
import { formaterDateHeure } from '@/domaine/dates';
import { LIBELLES_TYPE } from '@/domaine/operateurs';
import { pluriel } from '@/domaine/texte';
import type { Depot, Operation } from '@/domaine/types';
import { ErreurJourneeCloturee, messageErreur } from '@/donnees/erreurs';
import { purgerDepot, purgerDepots, restaurerDepot } from '@/donnees/depots';
import { useConfirmationEcritureAnterieure } from '../Journee/ConfirmationAnterieure';
import { useCorbeille, useParametres } from '@/donnees/hooks';
import { purgerOperation, purgerOperations, restaurerOperation } from '@/donnees/operations';
import { useActionUnique } from '@/ui/actionUnique';
import { BadgeOperateur } from '@/ui/Badge';
import { Bouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { EtatVide, Squelette } from '@/ui/Etats';
import { IconeCorbeille } from '@/ui/icones';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { EnTetePage } from '@/ui/Navigation';
import { Tableau, type ColonneTableau } from '@/ui/Tableau';
import { useToast } from '@/ui/Toasts';
import { ConfirmationDouble } from './ConfirmationDouble';

type Cible = { genre: 'operation'; element: Operation } | { genre: 'depot'; element: Depot } | { genre: 'tout' } | null;

const AUDIT_CONSERVE = 'Seul l’élément disparaît : son historique reste consultable dans le journal d’audit.';

function QuandQui({ el }: { el: { supprimeLe: string | null; supprimePar: string | null } }) {
  return (
    <span>
      <span className="chiffres">{el.supprimeLe ? formaterDateHeure(el.supprimeLe) : '—'}</span>
      {el.supprimePar ? <span className="block text-sm text-encre-douce">par {el.supprimePar}</span> : null}
    </span>
  );
}

export default function PageCorbeille() {
  const corbeille = useCorbeille();
  const toast = useToast();
  const [cible, setCible] = useState<Cible>(null);
  // D-19 : restaurer un élément qui compte, daté d'avant une clôture, change l'ouverture des journées clôturées suivantes.
  const confirmationAnterieure = useConfirmationEcritureAnterieure();
  const parametres = useParametres();
  // Revue K (défaut n° 2) : une restauration à la fois (verrou synchrone posé avant la confirmation).
  const restauration = useActionUnique();

  function restaurer(genre: 'operation' | 'depot', id: string, jour: string, compte: boolean) {
    void restauration.executer(async () => {
      try {
        if (compte && !(await confirmationAnterieure.confirmer([jour]))) return;
        if (genre === 'operation') await restaurerOperation(id);
        else await restaurerDepot(id);
        toast.succes(genre === 'operation' ? 'Opération restaurée' : 'Dépôt restauré');
      } catch (e) {
        // Journée clôturée : le message explique déjà qu'il faut la rouvrir.
        toast.erreur(messageErreur(e), e instanceof ErreurJourneeCloturee ? { duree: 12_000 } : {});
      }
    }, id);
  }

  const colonnesOperations: ColonneTableau<Operation>[] = [
    { cle: 'date', entete: 'Opération', rendu: (o) => <span className="chiffres">{formaterDateHeure(o.dateHeure)}</span> },
    { cle: 'operateur', entete: 'Opérateur', rendu: (o) => <BadgeOperateur operateur={o.operateur} format="long" /> },
    { cle: 'type', entete: 'Type', rendu: (o) => LIBELLES_TYPE[o.type] },
    { cle: 'montant', entete: 'Montant', alignement: 'droite', rendu: (o) => <MontantAffiche centimes={o.montantCentimes} devise={o.devise} ton="neutre" /> },
    { cle: 'suppression', entete: 'Supprimée', rendu: (o) => <QuandQui el={o} /> },
    {
      cle: 'actions',
      entete: <span className="sr-only">Actions</span>,
      alignement: 'droite',
      rendu: (o) => (
        <span className="flex flex-wrap justify-end gap-1">
          <Bouton
            variante="discret"
            onClick={() => restaurer('operation', o.id, o.jour, o.statut === 'validee')}
            chargement={restauration.cle === o.id}
            disabled={restauration.enCours}
            aria-label={`Restaurer l’opération du ${formaterDateHeure(o.dateHeure)}`}
          >
            Restaurer
          </Bouton>
          <Bouton variante="discret" onClick={() => setCible({ genre: 'operation', element: o })} aria-label={`Supprimer définitivement l’opération du ${formaterDateHeure(o.dateHeure)}`}>
            Supprimer définitivement
          </Bouton>
        </span>
      ),
    },
  ];

  const colonnesDepots: ColonneTableau<Depot>[] = [
    { cle: 'date', entete: 'Dépôt', rendu: (d) => <span className="chiffres">{formaterDateHeure(d.dateHeure)}</span> },
    {
      cle: 'repartition',
      entete: 'Répartition',
      rendu: (d) => (
        <span className="flex flex-wrap gap-1">
          {d.repartition.map((l) => (
            <BadgeOperateur key={l.operateur} operateur={l.operateur} />
          ))}
        </span>
      ),
    },
    { cle: 'montant', entete: 'Montant', alignement: 'droite', rendu: (d) => <MontantAffiche centimes={d.montantCentimes} devise={d.devise} ton="neutre" /> },
    { cle: 'suppression', entete: 'Supprimé', rendu: (d) => <QuandQui el={d} /> },
    {
      cle: 'actions',
      entete: <span className="sr-only">Actions</span>,
      alignement: 'droite',
      rendu: (d) => (
        <span className="flex flex-wrap justify-end gap-1">
          <Bouton
            variante="discret"
            onClick={() => restaurer('depot', d.id, d.jour, d.statut === 'valide' && (parametres?.depotsReduisentBalance ?? true))}
            chargement={restauration.cle === d.id}
            disabled={restauration.enCours}
            aria-label={`Restaurer le dépôt du ${formaterDateHeure(d.dateHeure)}`}
          >
            Restaurer
          </Bouton>
          <Bouton variante="discret" onClick={() => setCible({ genre: 'depot', element: d })} aria-label={`Supprimer définitivement le dépôt du ${formaterDateHeure(d.dateHeure)}`}>
            Supprimer définitivement
          </Bouton>
        </span>
      ),
    },
  ];

  const total = corbeille ? corbeille.operations.length + corbeille.depots.length : 0;

  async function purger() {
    if (!cible || !corbeille) return;
    if (cible.genre === 'operation') {
      await purgerOperation(cible.element.id);
      toast.succes('Opération supprimée définitivement');
    } else if (cible.genre === 'depot') {
      await purgerDepot(cible.element.id);
      toast.succes('Dépôt supprimé définitivement');
    } else {
      const [o, d] = await Promise.all([purgerOperations(corbeille.operations.map((x) => x.id)), purgerDepots(corbeille.depots.map((x) => x.id))]);
      toast.succes(`Corbeille vidée : ${pluriel(o + d, 'élément')} supprimé${o + d > 1 ? 's' : ''} définitivement`);
    }
  }

  const libelleCible =
    cible?.genre === 'operation'
      ? `l’opération du ${formaterDateHeure(cible.element.dateHeure)}`
      : cible?.genre === 'depot'
        ? `le dépôt du ${formaterDateHeure(cible.element.dateHeure)}`
        : `les ${pluriel(total, 'élément')} de la corbeille`;

  return (
    <>
      <EnTetePage
        titre="Corbeille"
        description="Les éléments supprimés restent ici jusqu’à leur suppression définitive. Ils ne comptent plus dans les balances."
        actions={
          total > 0 ? (
            <Bouton variante="danger" icone={<IconeCorbeille />} onClick={() => setCible({ genre: 'tout' })}>
              Vider la corbeille
            </Bouton>
          ) : null
        }
      />

      {!corbeille ? (
        <Squelette lignes={4} />
      ) : total === 0 ? (
        <EtatVide titre="La corbeille est vide" message="Les opérations et dépôts que vous supprimez apparaissent ici, où vous pouvez les restaurer." icone={<IconeCorbeille taille={32} />} />
      ) : (
        <div className="flex flex-col gap-4">
          <Carte titre={`Opérations (${corbeille.operations.length})`}>
            <Tableau
              colonnes={colonnesOperations}
              lignes={corbeille.operations}
              cleLigne={(o) => o.id}
              legende="Opérations supprimées"
              lienLigne={(o) => chemins.operation(o.id)}
              vide={<p className="text-encre-douce">Aucune opération supprimée.</p>}
            />
          </Carte>
          <Carte titre={`Dépôts (${corbeille.depots.length})`}>
            <Tableau
              colonnes={colonnesDepots}
              lignes={corbeille.depots}
              cleLigne={(d) => d.id}
              legende="Dépôts supprimés"
              lienLigne={(d) => chemins.depot(d.id)}
              vide={<p className="text-encre-douce">Aucun dépôt supprimé.</p>}
            />
          </Carte>
        </div>
      )}

      <ConfirmationDouble
        ouvert={cible !== null}
        onFermer={() => setCible(null)}
        titre="Supprimer définitivement ?"
        message={
          <>
            <p>Vous allez supprimer définitivement {libelleCible}. Cette action est irréversible.</p>
            <p className="mt-2 text-encre-douce">{AUDIT_CONSERVE}</p>
          </>
        }
        derniereChance={
          <p>
            Dernière chance : {libelleCible} {cible?.genre === 'tout' ? 'seront effacés' : 'sera effacé'} sans retour possible.
          </p>
        }
        libelleConfirmer="Supprimer définitivement"
        onConfirmer={purger}
      />
      {confirmationAnterieure.dialogue}
    </>
  );
}

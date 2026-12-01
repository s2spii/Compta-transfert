/**
 * Journée : récapitulatif par opérateur, rapprochement bancaire, opérations et dépôts du jour,
 * clôture / réouverture, comparaisons et exports.
 * Routes : `/journee` (aujourd'hui) et `/journee/:jour` (`YYYY-MM-DD`).
 */
import { useNavigate, useParams } from 'react-router';
import { chemins } from '@/chemins';
import { aujourdhui, decalerJour, estJourValide, formaterJour } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { pluriel } from '@/domaine/texte';
import { messageErreur } from '@/donnees/erreurs';
import { useComparaisonDepots, useComparaisonsJournee, useDepots, useJournee, useOperationsDuJour, useParametres, useRecapJournee } from '@/donnees/hooks';
import { BadgeStatut } from '@/ui/Badge';
import { Bouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { IconeChevronDroite, IconeChevronGauche, IconeTelecharger } from '@/ui/icones';
import { EnTetePage } from '@/ui/Navigation';
import { SelecteurDate } from '@/ui/SelecteurDate';
import { Squelette } from '@/ui/Etats';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { ClotureJournee } from './ClotureJournee';
import { EcartDepuisCloture } from './EcartDepuisCloture';
import { Comparaison } from './Comparaison';
import { exporterJournee } from './exportJournee';
import { IndicateurEcart } from './IndicateurEcart';
import { evaluerEcart } from './ecart';
import { ListesJour } from './ListesJour';
import { RecapOperateurs } from './RecapOperateurs';

export default function PageJournee() {
  const { jour: parametre } = useParams();
  const jour = parametre && estJourValide(parametre) ? parametre : aujourdhui();
  return <ContenuJournee key={jour} jour={jour} />;
}

function ContenuJournee({ jour }: { jour: string }) {
  const naviguer = useNavigate();
  const toast = useToast();
  // Revue K (défaut n° 2) : un export à la fois (verrou synchrone, double clic) ; il écrit dans l'audit.
  const actionExport = useActionUnique();
  const exportEnCours = actionExport.cle;
  const parametres = useParametres();
  const recap = useRecapJournee(jour);
  const journee = useJournee(jour);
  const operations = useOperationsDuJour(jour);
  const page = useDepots({ debut: jour, fin: jour }, { limite: 500, croissant: true });
  const comparaisons = useComparaisonsJournee(jour);
  const rapprochement = useComparaisonDepots({ debut: jour, fin: jour });

  const auJourdhui = aujourdhui();
  const allerA = (j: string) => void naviguer(chemins.journee(j === auJourdhui ? undefined : j));

  function exporter(format: 'csv' | 'pdf') {
    return actionExport.executer(async () => {
      if (!recap || !operations || !page) return;
      try {
        await exporterJournee(format, recap, operations, page.elements);
        toast.succes(format === 'csv' ? 'Export CSV de la journée téléchargé' : 'Export PDF de la journée téléchargé');
      } catch (e) {
        toast.erreur(messageErreur(e));
      }
    }, format);
  }

  const pret = recap && journee && operations && page && comparaisons && parametres && rapprochement;
  const modifiable = journee?.statut !== 'cloturee';

  return (
    <div className="flex flex-col gap-5">
      <EnTetePage
        titre="Journée"
        description={`Récapitulatif, rapprochement et clôture du ${formaterJour(jour, 'complet')}.`}
        actions={
          <>
            <Bouton icone={<IconeTelecharger />} disabled={!pret} chargement={exportEnCours === 'csv'} onClick={() => void exporter('csv')}>
              Exporter en CSV
            </Bouton>
            <Bouton icone={<IconeTelecharger />} disabled={!pret} chargement={exportEnCours === 'pdf'} onClick={() => void exporter('pdf')}>
              Exporter en PDF
            </Bouton>
          </>
        }
      />

      <nav aria-label="Navigation de date" className="flex flex-wrap items-end gap-2 rounded-carte border border-trait bg-surface p-3">
        <Bouton icone={<IconeChevronGauche />} onClick={() => allerA(decalerJour(jour, -1))}>
          Jour précédent
        </Bouton>
        <Bouton onClick={() => allerA(auJourdhui)} disabled={jour === auJourdhui}>
          Aujourd’hui
        </Bouton>
        <Bouton onClick={() => allerA(decalerJour(jour, 1))}>
          Jour suivant <IconeChevronDroite aria-hidden="true" />
        </Bouton>
        <SelecteurDate libelle="Aller à la date" valeur={jour} onChange={(j) => j && allerA(j)} className="min-w-44" />
        <div className="ml-auto flex items-center gap-2 self-center">
          <span className="text-encre-douce">Statut</span>
          {journee ? <BadgeStatut entite="journee" statut={journee.statut} /> : null}
        </div>
      </nav>

      {!pret ? (
        <Squelette lignes={6} />
      ) : (
        <>
          {recap.nombreDevisesNonGerees > 0 ? (
            <p role="note" className="rounded-champ bg-attention-fond p-3 font-semibold text-attention">
              {pluriel(recap.nombreDevisesNonGerees, 'opération')} dans une autre devise {recap.nombreDevisesNonGerees > 1 ? 'sont exclues' : 'est exclue'} des totaux.
            </p>
          ) : null}

          <EcartDepuisCloture recap={recap} journee={journee} />

          <RecapOperateurs recap={recap} toleranceCentimes={parametres.toleranceEcartCentimes} modifiable={modifiable} />

          <Carte titre="Rapprochement bancaire" registre>
            <dl className="grid gap-4 sm:grid-cols-3">
              <div>
                <dt className="text-encre-douce">Total déposé en banque</dt>
                <dd>
                  <MontantAffiche centimes={rapprochement.global.deposeCentimes} taille="lg" />
                  <span className="ml-2 text-sm text-encre-douce">{pluriel(rapprochement.nombreDepots, 'dépôt')}</span>
                </dd>
              </div>
              <div>
                <dt className="text-encre-douce">Net attendu (envois − réceptions)</dt>
                <dd>
                  <MontantAffiche centimes={rapprochement.global.attenduCentimes} taille="lg" />
                  <span className="block text-sm text-encre-douce">Écart de dépôt : {formaterMontant(rapprochement.global.ecartCentimes, 'EUR', { signe: 'toujours' })}</span>
                </dd>
              </div>
              <div>
                <dt className="text-encre-douce">Écart de rapprochement (constaté − calculé)</dt>
                <dd aria-live="polite">
                  <IndicateurEcart {...evaluerEcart(recap.global.ecartCentimes === null ? null : recap.global.clotureCalculeeCentimes + recap.global.ecartCentimes, recap.global.clotureCalculeeCentimes, parametres.toleranceEcartCentimes)} />
                </dd>
              </div>
            </dl>
          </Carte>

          <ListesJour jour={jour} operations={operations} depots={page.elements} modifiable={modifiable} />

          <ClotureJournee journee={journee} recap={recap} />

          <Comparaison comparaisons={comparaisons} />
        </>
      )}
    </div>
  );
}

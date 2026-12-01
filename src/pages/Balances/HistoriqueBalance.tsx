/**
 * Historique chronologique des balances (traçabilité) : chaque mouvement avec sa source, sa
 * variation et la balance après. Filtres combinables, pagination, export CSV / PDF.
 */
import { useDeferredValue, useMemo, useState } from 'react';
import { chemins } from '@/chemins';
import type { BalancesCentimes } from '@/domaine/calculs/balances';
import { formaterDateHeure } from '@/domaine/dates';
import { LIBELLES_OPERATEUR, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import { pluriel } from '@/domaine/texte';
import type { NatureMouvement } from '@/domaine/calculs/balances';
import type { Operateur } from '@/domaine/types';
import { messageErreur } from '@/donnees/erreurs';
import { Badge, BadgeOperateur } from '@/ui/Badge';
import { Bouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { ChampTexte, Selecteur } from '@/ui/Champ';
import { ChampMontant } from '@/ui/ChampMontant';
import { EtatVide } from '@/ui/Etats';
import { IconeTelecharger } from '@/ui/icones';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { BarreFiltres, Pagination } from '@/ui/Navigation';
import { SelecteurDate } from '@/ui/SelecteurDate';
import { Tableau, type ColonneTableau } from '@/ui/Tableau';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { exporterHistorique } from './exportBalances';
import {
  compterFiltresActifs,
  filtrerHistorique,
  FILTRES_HISTORIQUE_VIDES,
  LIBELLES_NATURE_HISTORIQUE,
  type FiltresHistorique,
  type FiltreStatut,
  type LigneHistorique,
} from './historique';

const TAILLE_PAGE = 25;

function lien(l: LigneHistorique): string {
  return l.source === 'operation' ? chemins.operation(l.sourceId) : chemins.depot(l.sourceId);
}

const COLONNES: ColonneTableau<LigneHistorique>[] = [
  { cle: 'date', entete: 'Date et heure', rendu: (l) => formaterDateHeure(l.horodatage) },
  {
    cle: 'source',
    entete: 'Source',
    rendu: (l) => (
      <span className="flex flex-col">
        <span>
          {l.source === 'operation' ? 'Opération' : 'Dépôt'} · {LIBELLES_NATURE_HISTORIQUE[l.nature]}
        </span>
        {l.reference ? <span className="text-sm text-encre-douce">Réf. {l.reference}</span> : null}
        {!l.comptee ? (
          <span className="mt-1">
            <Badge ton="attention">Non comptée</Badge> <span className="text-sm text-encre-douce">{l.motifNonComptee}</span>
          </span>
        ) : null}
      </span>
    ),
  },
  { cle: 'operateur', entete: 'Opérateur', rendu: (l) => <BadgeOperateur operateur={l.operateur} /> },
  {
    cle: 'variation',
    entete: 'Variation',
    alignement: 'droite',
    rendu: (l) => (l.variationCentimes === null ? <span className="text-encre-douce">—</span> : <MontantAffiche centimes={l.variationCentimes} signe="toujours" />),
  },
  {
    cle: 'balance',
    entete: 'Balance après',
    alignement: 'droite',
    rendu: (l) => (l.balanceApresCentimes === null ? <span className="text-encre-douce">—</span> : <MontantAffiche centimes={l.balanceApresCentimes} />),
  },
  {
    cle: 'globale',
    entete: 'Balance globale après',
    alignement: 'droite',
    masquerSurMobile: true,
    rendu: (l) => (l.balanceGlobaleApresCentimes === null ? <span className="text-encre-douce">—</span> : <MontantAffiche centimes={l.balanceGlobaleApresCentimes} />),
  },
];

export interface PropsHistoriqueBalance {
  lignes: readonly LigneHistorique[];
  balances: BalancesCentimes;
}

export function HistoriqueBalance({ lignes, balances }: PropsHistoriqueBalance) {
  const toast = useToast();
  const [filtres, setFiltres] = useState<FiltresHistorique>(FILTRES_HISTORIQUE_VIDES);
  const [page, setPage] = useState({ cle: '', offset: 0 });
  // Revue K (défaut n° 2) : un export à la fois (verrou synchrone, double clic) ; il écrit dans l'audit.
  const actionExport = useActionUnique();
  const exportEnCours = actionExport.cle;
  // Le filtre texte est différé : la frappe reste fluide même avec un long historique.
  const referenceDifferee = useDeferredValue(filtres.reference);
  const filtresEffectifs = useMemo(() => ({ ...filtres, reference: referenceDifferee }), [filtres, referenceDifferee]);
  const filtrees = useMemo(() => filtrerHistorique(lignes, filtresEffectifs), [lignes, filtresEffectifs]);
  // Plus récent d'abord ; retour page 1 dès que les filtres changent (dérivé, sans effet).
  const affichables = useMemo(() => filtrees.toReversed(), [filtrees]);
  const cleFiltres = JSON.stringify(filtresEffectifs);
  const offset = page.cle === cleFiltres ? page.offset : 0;
  const visibles = affichables.slice(offset, offset + TAILLE_PAGE);

  const maj = <K extends keyof FiltresHistorique>(cle: K, valeur: FiltresHistorique[K]) => setFiltres((f) => ({ ...f, [cle]: valeur }));

  function exporter(format: 'csv' | 'pdf') {
    return actionExport.executer(async () => {
      try {
        await exporterHistorique(format, filtrees, balances, filtresEffectifs);
        toast.succes(format === 'csv' ? 'Export CSV des mouvements téléchargé' : 'Export PDF des mouvements téléchargé');
      } catch (e) {
        toast.erreur(messageErreur(e));
      }
    }, format);
  }

  const nonComptes = filtresEffectifs.statut !== '' ? filtrees.filter((l) => !l.comptee).length : 0;

  return (
    <Carte
      titre="Historique des mouvements"
      actions={
        <>
          <Bouton icone={<IconeTelecharger />} disabled={filtrees.length === 0} chargement={exportEnCours === 'csv'} onClick={() => void exporter('csv')}>
            Exporter en CSV
          </Bouton>
          <Bouton icone={<IconeTelecharger />} disabled={filtrees.length === 0} chargement={exportEnCours === 'pdf'} onClick={() => void exporter('pdf')}>
            Exporter en PDF
          </Bouton>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-encre-douce">
          Chaque ligne explique une variation de balance : un envoi l’augmente, une réception ou un dépôt en banque la diminue. Du plus récent au plus ancien.
        </p>
        <BarreFiltres nombreActifs={compterFiltresActifs(filtres)} onReinitialiser={() => setFiltres(FILTRES_HISTORIQUE_VIDES)} libelle="Filtres de l’historique">
          <SelecteurDate libelle="Du" valeur={filtres.debut} onChange={(j) => maj('debut', j)} {...(filtres.fin ? { max: filtres.fin } : {})} />
          <SelecteurDate libelle="Au" valeur={filtres.fin} onChange={(j) => maj('fin', j)} {...(filtres.debut ? { min: filtres.debut } : {})} />
          <Selecteur<Operateur>
            libelle="Opérateur"
            optionVide="Tous les opérateurs"
            valeur={filtres.operateur}
            onChange={(v) => maj('operateur', v)}
            options={OPERATEURS_ORDONNES.map((op) => ({ valeur: op, libelle: LIBELLES_OPERATEUR[op] }))}
          />
          <Selecteur<NatureMouvement>
            libelle="Type"
            optionVide="Tous les types"
            valeur={filtres.nature}
            onChange={(v) => maj('nature', v)}
            options={[
              { valeur: 'ENVOI', libelle: 'Envois' },
              { valeur: 'RECEPTION', libelle: 'Réceptions' },
              { valeur: 'DEPOT', libelle: 'Dépôts en banque' },
            ]}
          />
          <ChampMontant libelle="Montant minimum" valeurCentimes={filtres.montantMinCentimes} onChange={(c) => maj('montantMinCentimes', c)} />
          <ChampMontant libelle="Montant maximum" valeurCentimes={filtres.montantMaxCentimes} onChange={(c) => maj('montantMaxCentimes', c)} />
          <ChampTexte libelle="Référence ou MTCN" value={filtres.reference} onChange={(e) => maj('reference', e.target.value)} autoComplete="off" />
          <Selecteur<Exclude<FiltreStatut, ''>>
            libelle="Statut"
            optionVide="Comptés (par défaut)"
            valeur={filtres.statut}
            onChange={(v) => maj('statut', v)}
            options={[
              { valeur: 'brouillon', libelle: 'Brouillons' },
              { valeur: 'annulee', libelle: 'Annulés' },
              { valeur: 'tous', libelle: 'Tous les statuts' },
            ]}
          />
        </BarreFiltres>

        {filtresEffectifs.statut !== '' ? (
          <p role="note" className="rounded-champ bg-attention-fond p-3 text-attention">
            Seules les opérations validées font varier la balance. Les lignes « Non comptée » sont affichées à titre d’information et ne modifient aucune balance.
          </p>
        ) : null}

        <p aria-live="polite" className="text-encre-douce">
          {pluriel(filtrees.length, 'mouvement')}
          {nonComptes > 0 ? ` dont ${nonComptes} non comptée${nonComptes > 1 ? 's' : ''}` : ''}.
        </p>

        <Tableau
          colonnes={COLONNES}
          lignes={visibles}
          cleLigne={(l) => l.cle}
          legende="Historique chronologique des balances"
          lienLigne={lien}
          classeLigne={(l) => (l.comptee ? undefined : 'opacity-75')}
          vide={<EtatVide titre="Aucun mouvement" message="Aucun mouvement ne correspond à ces filtres." />}
        />
        {affichables.length > TAILLE_PAGE ? (
          <Pagination total={affichables.length} offset={offset} limite={TAILLE_PAGE} onChange={(o) => setPage({ cle: cleFiltres, offset: o })} libelleElements="mouvements" />
        ) : null}
      </div>
    </Carte>
  );
}

/**
 * Saisie d'une balance constatée pour un jour donné (défaut : aujourd'hui), avec calcul
 * immédiat de l'écart par rapport à la balance calculée de fin de journée.
 */
import { useMemo, useState } from 'react';
import { recapJournee } from '@/domaine/calculs/journee';
import { aujourdhui, formaterJour, type Jour } from '@/domaine/dates';
import { LIBELLES_OPERATEUR, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import { OPERATEURS, type Operateur } from '@/domaine/types';
import { messageErreur } from '@/donnees/erreurs';
import { useJournee } from '@/donnees/hooks';
import { saisirConstatee } from '@/donnees/journees';
import { BadgeOperateur, BadgeStatut } from '@/ui/Badge';
import { Bouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { ChampMontant } from '@/ui/ChampMontant';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { SelecteurDate } from '@/ui/SelecteurDate';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { evaluerEcart } from '../Journee/ecart';
import { IndicateurEcart } from '../Journee/IndicateurEcart';
import type { DonneesBalances } from './donnees';

export function SaisieConstatee({ donnees }: { donnees: DonneesBalances }) {
  const [jour, setJour] = useState<Jour>(() => aujourdhui());
  return (
    <Carte titre="Balance constatée" registre>
      <div className="flex flex-col gap-4">
        <p className="text-encre-douce">Saisissez la balance relevée chez chaque opérateur : l’écart avec la balance calculée apparaît aussitôt.</p>
        <SelecteurDate libelle="Jour concerné" valeur={jour} onChange={(j) => j && setJour(j)} max={aujourdhui()} className="max-w-60" />
        <FormulaireJour key={jour} jour={jour} donnees={donnees} />
      </div>
    </Carte>
  );
}

function FormulaireJour({ jour, donnees }: { jour: Jour; donnees: DonneesBalances }) {
  const toast = useToast();
  const journee = useJournee(jour);
  const [saisies, setSaisies] = useState<Partial<Record<Operateur, number | null>>>({});
  // Revue #13 : une saisie illisible n'est pas un effacement ; elle bloque l'enregistrement.
  const [invalides, setInvalides] = useState<ReadonlySet<Operateur>>(new Set());
  // Revue K (défaut n° 2) : un seul enregistrement à la fois (verrou synchrone).
  const action = useActionUnique();
  const enCours = action.enCours;
  const operateursInvalides = OPERATEURS_ORDONNES.filter((op) => invalides.has(op));
  const { operations, depots, parametres } = donnees;
  const recap = useMemo(() => recapJournee(jour, operations, depots, journee, parametres), [jour, operations, depots, journee, parametres]);
  const cloturee = journee?.statut === 'cloturee';
  const modifie = OPERATEURS.some((op) => saisies[op] !== undefined);

  function enregistrer() {
    return action.executer(async () => {
      if (operateursInvalides.length > 0) return;
      try {
        await saisirConstatee(jour, saisies);
        setSaisies({});
        toast.succes('Balances constatées enregistrées');
      } catch (e) {
        toast.erreur(messageErreur(e));
      }
    });
  }

  if (!journee) return <p className="text-encre-douce">Chargement…</p>;
  return (
    <div className="flex flex-col gap-4">
      <p className="flex items-center gap-2">
        Journée du {formaterJour(jour, 'long')} <BadgeStatut entite="journee" statut={journee.statut} />
      </p>
      {cloturee ? <p role="note" className="rounded-champ bg-surface-2 p-3">Cette journée est clôturée : rouvrez-la depuis l’écran Journée pour modifier les balances constatées.</p> : null}
      <div className="grid gap-4 md:grid-cols-3">
        {OPERATEURS_ORDONNES.map((op) => {
          const r = recap.parOperateur[op];
          const constatee = saisies[op] !== undefined ? saisies[op] : r.constateeCentimes;
          const evaluation = evaluerEcart(constatee, r.clotureCalculeeCentimes, parametres.toleranceEcartCentimes);
          return (
            <div key={op} className="flex flex-col gap-2 rounded-champ border border-trait p-3">
              <BadgeOperateur operateur={op} format="long" />
              <p className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-encre-douce">Calculée</span>
                <MontantAffiche centimes={r.clotureCalculeeCentimes} />
              </p>
              <ChampMontant
                libelle={`Constatée ${LIBELLES_OPERATEUR[op]}`}
                autoriserNegatif
                disabled={cloturee}
                valeurCentimes={constatee}
                onChange={(c, { invalide }) => {
                  setSaisies((s) => ({ ...s, [op]: c }));
                  setInvalides((avant) => {
                    const suivant = new Set(avant);
                    if (invalide) suivant.add(op);
                    else suivant.delete(op);
                    return suivant;
                  });
                }}
              />
              <p aria-live="polite" className="min-h-6">
                <IndicateurEcart {...evaluation} />
              </p>
            </div>
          );
        })}
      </div>
      {!cloturee ? (
        <div className="flex flex-col items-start gap-2">
          {operateursInvalides.length > 0 ? (
            <p role="alert" className="font-semibold text-critique">
              Montant illisible pour {operateursInvalides.map((op) => LIBELLES_OPERATEUR[op]).join(', ')} : corrigez-le (par exemple « 1 234,56 »), ou videz le
              champ pour retirer la balance constatée.
            </p>
          ) : null}
          <Bouton variante="principal" disabled={!modifie || operateursInvalides.length > 0} chargement={enCours} onClick={() => void enregistrer()}>
            Enregistrer la balance constatée
          </Bouton>
        </div>
      ) : null}
    </div>
  );
}

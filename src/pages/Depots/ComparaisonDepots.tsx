/**
 * Comparaison des dépôts en banque avec les mouvements attendus (envois − réceptions) sur une période.
 */
import { clsx } from 'clsx';
import { useState } from 'react';
import { formaterJour, type Periode } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import { pluriel } from '@/domaine/texte';
import type { Operateur } from '@/domaine/types';
import { useComparaisonDepots } from '@/donnees/hooks';
import { BadgeOperateur } from '@/ui/Badge';
import { Bouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { Squelette } from '@/ui/Etats';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { SelecteurDate } from '@/ui/SelecteurDate';
import { Tableau } from '@/ui/Tableau';
import { expliquerEcart, LIBELLES_RACCOURCI, periodeRaccourci, type RaccourciPeriode } from './outils';

interface LigneComparaison {
  cle: string;
  operateur: Operateur | null;
  attenduCentimes: number;
  deposeCentimes: number;
  ecartCentimes: number;
}

function CelluleEcart({ centimes }: { centimes: number }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-champ px-2 py-0.5 font-bold',
        centimes === 0 ? 'bg-succes-fond text-succes' : centimes < 0 ? 'bg-critique-fond text-critique' : 'bg-attention-fond text-attention',
      )}
    >
      <MontantAffiche centimes={centimes} signe="toujours" ton="neutre" />
      <span className="text-sm font-semibold">{centimes === 0 ? 'OK' : centimes < 0 ? 'Il manque' : 'En trop'}</span>
    </span>
  );
}

export function ComparaisonDepots() {
  const [periode, setPeriode] = useState<Periode>(() => periodeRaccourci('semaine'));
  const [raccourci, setRaccourci] = useState<RaccourciPeriode | null>('semaine');
  const comparaison = useComparaisonDepots(periode);

  function choisir(r: RaccourciPeriode) {
    setRaccourci(r);
    setPeriode(periodeRaccourci(r));
  }

  const lignes: LigneComparaison[] | undefined = comparaison && [
    ...OPERATEURS_ORDONNES.map((operateur) => ({ cle: operateur, operateur, ...comparaison.parOperateur[operateur] })),
    { cle: 'total', operateur: null, ...comparaison.global },
  ];

  return (
    <div className="flex flex-col gap-5">
      <Carte titre="Période à comparer">
        <div className="flex flex-col gap-4">
          <div role="group" aria-label="Périodes rapides" className="flex flex-wrap gap-2">
            {(Object.keys(LIBELLES_RACCOURCI) as RaccourciPeriode[]).map((r) => (
              <Bouton key={r} variante={raccourci === r ? 'principal' : 'secondaire'} aria-pressed={raccourci === r} onClick={() => choisir(r)}>
                {LIBELLES_RACCOURCI[r]}
              </Bouton>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <SelecteurDate
              libelle="Du"
              valeur={periode.debut}
              max={periode.fin}
              onChange={(debut) => {
                if (!debut) return;
                setRaccourci(null);
                setPeriode((p) => ({ debut, fin: p.fin < debut ? debut : p.fin }));
              }}
            />
            <SelecteurDate
              libelle="Au"
              valeur={periode.fin}
              min={periode.debut}
              onChange={(fin) => {
                if (!fin) return;
                setRaccourci(null);
                setPeriode((p) => ({ debut: p.debut > fin ? fin : p.debut, fin }));
              }}
            />
          </div>
        </div>
      </Carte>

      {!comparaison || !lignes ? (
        <Squelette lignes={4} libelle="Calcul de la comparaison…" />
      ) : (
        <Carte
          titre={
            periode.debut === periode.fin ? `Le ${formaterJour(periode.debut, 'long')}` : `Du ${formaterJour(periode.debut, 'court')} au ${formaterJour(periode.fin, 'court')}`
          }
          registre
        >
          <div className="flex flex-col gap-5">
            <p className="text-encre-douce">
              Le <strong className="text-encre">mouvement attendu</strong> est ce que vous deviez avoir à déposer : les envois (avec les frais comptés dans la balance) moins les
              réceptions. L’<strong className="text-encre">écart</strong> est le total déposé moins ce montant attendu.
            </p>
            <Tableau
              legende="Dépôts comparés aux mouvements attendus, par opérateur"
              cleLigne={(l) => l.cle}
              lignes={lignes}
              titreCarte={(l) => (l.operateur ? <BadgeOperateur operateur={l.operateur} format="long" /> : <strong>Total</strong>)}
              classeLigne={(l) => (l.operateur === null ? 'font-bold' : undefined)}
              colonnes={[
                { cle: 'operateur', entete: 'Opérateur', rendu: (l) => (l.operateur ? <BadgeOperateur operateur={l.operateur} format="long" /> : <strong>Total</strong>) },
                { cle: 'attendu', entete: 'Attendu (envois − réceptions)', alignement: 'droite', rendu: (l) => <MontantAffiche centimes={l.attenduCentimes} /> },
                { cle: 'depose', entete: 'Déposé', alignement: 'droite', rendu: (l) => <MontantAffiche centimes={l.deposeCentimes} /> },
                { cle: 'ecart', entete: 'Écart', alignement: 'droite', rendu: (l) => <CelluleEcart centimes={l.ecartCentimes} /> },
              ]}
            />
            <div aria-live="polite">
              <h3 className="mb-2 font-bold">En clair</h3>
              <ul className="flex flex-col gap-1.5">
                {OPERATEURS_ORDONNES.filter((o) => comparaison.parOperateur[o].ecartCentimes !== 0).map((o) => (
                  <li key={o} className={clsx('font-semibold', comparaison.parOperateur[o].ecartCentimes < 0 ? 'text-critique' : 'text-attention')}>
                    {expliquerEcart(o, comparaison.parOperateur[o].ecartCentimes)}
                  </li>
                ))}
                {OPERATEURS_ORDONNES.every((o) => comparaison.parOperateur[o].ecartCentimes === 0) ? (
                  <li className="font-semibold text-succes">
                    {comparaison.global.attenduCentimes === 0 && comparaison.nombreDepots === 0
                      ? 'Aucun mouvement ni dépôt sur cette période.'
                      : expliquerEcart(null, 0)}
                  </li>
                ) : null}
              </ul>
              <p className="mt-3 text-sm text-encre-douce">
                {pluriel(comparaison.nombreDepots, 'dépôt')} pris en compte, soit {formaterMontant(comparaison.global.deposeCentimes)} déposés pour{' '}
                {formaterMontant(comparaison.global.attenduCentimes)} attendus. Les dépôts annulés et supprimés sont ignorés.
              </p>
            </div>
          </div>
        </Carte>
      )}
    </div>
  );
}


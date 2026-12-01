/**
 * Paramètres › Règles de calcul (D-05) : effet des dépôts et part des frais dans la balance,
 * avec un exemple chiffré recalculé en direct par les fonctions du domaine.
 */
import { type FormEvent } from 'react';
import { variationOperation, variationsDepot, type OperationCalcul } from '@/domaine/calculs/balances';
import { LIBELLES_OPERATEUR, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import type { ModeFrais, Operateur, Parametres } from '@/domaine/types';
import { messageErreur } from '@/donnees/erreurs';
import { mettreAJourParametres } from '@/donnees/parametres';
import { BadgeOperateur } from '@/ui/Badge';
import { Selecteur } from '@/ui/Champ';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { ChoixRadio, PiedFormulaire, Section, useFormulaireSection, type SignalerModification } from './commun';

const OPTIONS_FRAIS: readonly { valeur: ModeFrais; libelle: string }[] = [
  { valeur: 'aucun', libelle: 'Non : principal seul' },
  { valeur: 'frais', libelle: 'Oui : principal + frais' },
  { valeur: 'frais_moins_commission', libelle: 'Principal + frais − commission' },
];

/** Exemple : envoi de 200,00 € avec 8,00 € de frais dont 3,00 € de commission ; dépôt de 500,00 €. */
const EXEMPLE = { montantCentimes: 20_000, fraisCentimes: 800, commissionCentimes: 300, depotCentimes: 50_000 } as const;

const extraire = (p: Parametres) => ({ depotsReduisentBalance: p.depotsReduisentBalance, fraisDansBalance: { ...p.fraisDansBalance } });

function exempleEnvoi(operateur: Operateur, devise: string): OperationCalcul {
  return {
    id: 'exemple',
    dateHeure: '2026-01-01T10:00:00.000Z',
    jour: '2026-01-01',
    operateur,
    type: 'ENVOI',
    montantCentimes: EXEMPLE.montantCentimes,
    devise,
    fraisCentimes: EXEMPLE.fraisCentimes,
    commissionCentimes: EXEMPLE.commissionCentimes,
    statut: 'validee',
    supprimeLe: null,
  };
}

export function SectionCalcul({ parametres, signaler }: { parametres: Parametres; signaler: SignalerModification }) {
  const toast = useToast();
  const formulaire = useFormulaireSection('calcul', parametres, extraire, signaler);
  const { valeur, setValeur } = formulaire;
  // Revue K (défaut n° 2) : une seule exécution à la fois (verrou synchrone, double clic).
  const action = useActionUnique();
  const chargement = action.enCours;
  const devise = parametres.deviseParDefaut;
  const regles = { ...valeur, deviseParDefaut: devise };
  const effetDepot =
    variationsDepot(
      {
        id: 'exemple',
        dateHeure: '2026-01-01T17:00:00.000Z',
        jour: '2026-01-01',
        montantCentimes: EXEMPLE.depotCentimes,
        devise,
        repartition: [{ operateur: 'WU', montantCentimes: EXEMPLE.depotCentimes }],
        statut: 'valide',
        supprimeLe: null,
      },
      regles,
    )[0]?.variationCentimes ?? 0;

  const enregistrer = (e: FormEvent) => {
    e.preventDefault();
    void action.executer(async () => {
      try {
        await mettreAJourParametres(valeur, { resume: 'Modification des règles de calcul des balances' });
        toast.succes('Règles de calcul enregistrées : les balances sont recalculées');
      } catch (erreur) {
        toast.erreur(messageErreur(erreur));
      }
    });
  };

  return (
    <Section
      id="calcul"
      titre="Règles de calcul"
      intro={
        <>
          <p>La balance d’un opérateur est ce que vous lui devez : elle augmente à chaque envoi et diminue à chaque retrait payé au client.</p>
          <p>Ces règles s’appliquent à tout l’historique : modifier un réglage recalcule toutes les balances, y compris celles des journées clôturées.</p>
        </>
      }
    >
      <form onSubmit={(e) => void enregistrer(e)} noValidate className="flex flex-col gap-6">
        <ChoixRadio
          legende="Dépôts en banque"
          options={[
            {
              valeur: 'oui',
              libelle: 'Un dépôt réduit la balance due (recommandé)',
              aide: 'Le dépôt règle votre dette envers l’opérateur : la balance baisse du montant déposé.',
            },
            {
              valeur: 'non',
              libelle: 'Les dépôts sont suivis à part',
              aide: 'La balance ne bouge pas ; les dépôts sont seulement comparés aux montants attendus.',
            },
          ]}
          valeur={valeur.depotsReduisentBalance ? 'oui' : 'non'}
          onChange={(v) => setValeur((p) => ({ ...p, depotsReduisentBalance: v === 'oui' }))}
        />

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 font-semibold">Frais du client dans la balance (envois)</legend>
          <p className="-mt-1 text-sm text-encre-douce">
            Par défaut, les frais payés par le client sont suivis à part. Incluez-les si l’opérateur vous les prélève avec le montant envoyé.
          </p>
          <div className="grid gap-3 md:grid-cols-3">
            {OPERATEURS_ORDONNES.map((op) => (
              <Selecteur
                key={op}
                libelle={LIBELLES_OPERATEUR[op]}
                options={OPTIONS_FRAIS}
                valeur={valeur.fraisDansBalance[op]}
                onChange={(mode) => {
                  if (mode) setValeur((p) => ({ ...p, fraisDansBalance: { ...p.fraisDansBalance, [op]: mode } }));
                }}
                name={`frais-${op}`}
              />
            ))}
          </div>
        </fieldset>

        <div className="rounded-champ border border-dashed border-trait-fort bg-surface-2 p-4" aria-live="polite">
          <p className="font-semibold">Exemple avec ces réglages</p>
          <p className="mt-1 text-sm text-encre-douce">
            Envoi de <MontantAffiche centimes={EXEMPLE.montantCentimes} devise={devise} /> avec{' '}
            <MontantAffiche centimes={EXEMPLE.fraisCentimes} devise={devise} /> de frais, dont{' '}
            <MontantAffiche centimes={EXEMPLE.commissionCentimes} devise={devise} /> de commission pour l’épicerie :
          </p>
          <ul className="mt-3 flex flex-col divide-y divide-trait">
            {OPERATEURS_ORDONNES.map((op) => (
              <li key={op} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex items-center gap-2">
                  <BadgeOperateur operateur={op} />
                  <span className="text-sm text-encre-douce">la balance augmente de</span>
                </span>
                <MontantAffiche centimes={variationOperation(exempleEnvoi(op, devise), regles)} devise={devise} signe="toujours" />
              </li>
            ))}
            <li className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="text-sm text-encre-douce">
                Dépôt de <MontantAffiche centimes={EXEMPLE.depotCentimes} devise={devise} /> pour Western Union : la balance WU
                {effetDepot === 0 ? ' ne change pas' : ' change de'}
              </span>
              {effetDepot === 0 ? null : <MontantAffiche centimes={effetDepot} devise={devise} signe="toujours" />}
            </li>
          </ul>
        </div>

        <PiedFormulaire modifie={formulaire.modifie} chargement={chargement} onAnnuler={formulaire.annuler} />
      </form>
    </Section>
  );
}

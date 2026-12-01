/**
 * Comparaison d'une journée avec la veille, le même jour de la semaine précédente et le même
 * jour du mois précédent : envois, réceptions, dépôts et net (envois − réceptions).
 */
import { useState } from 'react';
import type { ComparaisonIndicateurs, ComparaisonJournees, ComparaisonsJournee, Delta } from '@/domaine/calculs/journee';
import { formaterJour } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_OPERATEUR, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import type { Operateur } from '@/domaine/types';
import { Carte } from '@/ui/Carte';
import { Selecteur } from '@/ui/Champ';

type Portee = Operateur | 'global';

function delta(courant: number, reference: number): Delta {
  return {
    courant,
    reference,
    difference: courant - reference,
    variationPourcent: reference === 0 ? null : ((courant - reference) / Math.abs(reference)) * 100,
  };
}

/** Net = envois − réceptions (le détail des indicateurs vient du domaine). */
export function deltaNet(i: ComparaisonIndicateurs): Delta {
  return delta(i.envoisTotal.courant - i.receptionsTotal.courant, i.envoisTotal.reference - i.receptionsTotal.reference);
}

const FORMAT_POURCENT = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });

export function texteVariation(d: Delta): string {
  const valeur = formaterMontant(d.difference, 'EUR', { signe: 'toujours' });
  const pourcent = d.variationPourcent === null ? 'référence à 0' : `${FORMAT_POURCENT.format(d.variationPourcent)} %`;
  return d.difference === 0 ? 'inchangé' : `${valeur} (${pourcent})`;
}

function Indicateur({ libelle, d }: { libelle: string; d: Delta }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-trait py-2 last:border-b-0">
      <dt className="text-encre-douce">{libelle}</dt>
      <dd className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="chiffres text-montant">
          {formaterMontant(d.courant)} <span className="text-sm text-encre-douce">contre {formaterMontant(d.reference)}</span>
        </span>
        <span className="chiffres text-sm font-semibold">Variation : {texteVariation(d)}</span>
      </dd>
    </div>
  );
}

function CarteComparaison({ titre, c, portee }: { titre: string; c: ComparaisonJournees; portee: Portee }) {
  const i = portee === 'global' ? c.global : c.parOperateur[portee];
  return (
    <Carte as="article" niveauTitre={3} titre={titre}>
      <p className="mb-2 text-encre-douce">Par rapport au {formaterJour(c.jourReference, 'complet')}</p>
      <dl>
        <Indicateur libelle="Envois" d={i.envoisTotal} />
        <Indicateur libelle="Réceptions / retraits" d={i.receptionsTotal} />
        <Indicateur libelle="Dépôts en banque" d={i.depotsTotal} />
        <Indicateur libelle="Net (envois − réceptions)" d={deltaNet(i)} />
      </dl>
    </Carte>
  );
}

export function Comparaison({ comparaisons }: { comparaisons: ComparaisonsJournee }) {
  const [portee, setPortee] = useState<Portee>('global');
  return (
    <section aria-labelledby="titre-comparaison" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="titre-comparaison" className="text-lg font-bold">
          Comparaison avec d’autres jours
        </h2>
        <Selecteur<Portee>
          libelle="Comparer"
          valeur={portee}
          onChange={(v) => setPortee(v === '' ? 'global' : v)}
          options={[
            { valeur: 'global', libelle: 'Tous les opérateurs' },
            ...OPERATEURS_ORDONNES.map((op) => ({ valeur: op, libelle: LIBELLES_OPERATEUR[op] })),
          ]}
        />
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <CarteComparaison titre="Veille" c={comparaisons.veille} portee={portee} />
        <CarteComparaison titre="Même jour, semaine précédente" c={comparaisons.semainePrecedente} portee={portee} />
        <CarteComparaison titre="Même jour, mois précédent" c={comparaisons.moisPrecedent} portee={portee} />
      </div>
    </section>
  );
}

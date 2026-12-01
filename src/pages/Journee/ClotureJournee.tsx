/**
 * Clôture et réouverture d'une journée, avec confirmation détaillée et historique tracé.
 */
import { useState } from 'react';
import type { RecapJournee } from '@/domaine/calculs/journee';
import { formaterDateHeure, formaterJour } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_OPERATEUR, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import { pluriel } from '@/domaine/texte';
import type { EvenementJournee, Journee } from '@/domaine/types';
import { cloturerJournee, LONGUEUR_MIN_JUSTIFICATION, rouvrirJournee } from '@/donnees/journees';
import { Bouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { ConfirmerDialogue } from '@/ui/Dialogue';
import { IconeAlerte } from '@/ui/icones';
import { useToast } from '@/ui/Toasts';

const LIBELLES_EVENEMENT: Record<EvenementJournee['action'], string> = {
  cloture: 'Clôture',
  reouverture: 'Réouverture',
  saisie_constatee: 'Saisie des balances constatées',
  refigeage: 'Montants figés recalculés',
};

export function MessageCloture({ recap }: { recap: RecapJournee }) {
  const ecarts = OPERATEURS_ORDONNES.filter((op) => recap.parOperateur[op].ecartHorsTolerance);
  const manquantes = OPERATEURS_ORDONNES.filter((op) => recap.parOperateur[op].constateeCentimes === null);
  return (
    <div className="flex flex-col gap-3">
      <p>
        Après la clôture du {formaterJour(recap.jour, 'long')}, les opérations et dépôts de cette journée ne pourront plus être modifiés
        (lecture seule) tant qu’elle n’est pas rouverte avec une justification.
      </p>
      {recap.nombreBrouillons > 0 ? (
        <p className="flex items-start gap-2 rounded-champ bg-attention-fond p-3 font-semibold text-attention" role="note">
          <IconeAlerte className="mt-0.5 shrink-0" />
          <span>
            {pluriel(recap.nombreBrouillons, 'brouillon')} non validé{recap.nombreBrouillons > 1 ? 's' : ''} : {recap.nombreBrouillons > 1 ? 'ils ne comptent' : 'il ne compte'} pas
            dans les balances.
          </span>
        </p>
      ) : null}
      {ecarts.length > 0 || recap.global.ecartHorsTolerance ? (
        <div className="rounded-champ bg-critique-fond p-3 text-critique" role="note">
          <p className="flex items-center gap-2 font-semibold">
            <IconeAlerte className="shrink-0" /> Écarts de rapprochement au-delà de la tolérance
          </p>
          <ul className="mt-1 list-disc pl-6">
            {ecarts.map((op) => (
              <li key={op}>
                {LIBELLES_OPERATEUR[op]} : <span className="chiffres">{formaterMontant(recap.parOperateur[op].ecartCentimes ?? 0, 'EUR', { signe: 'toujours' })}</span>
              </li>
            ))}
            {ecarts.length === 0 ? (
              <li>
                Total : <span className="chiffres">{formaterMontant(recap.global.ecartCentimes ?? 0, 'EUR', { signe: 'toujours' })}</span>
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}
      {manquantes.length > 0 ? (
        <p className="text-encre-douce">
          Balance constatée non saisie pour : {manquantes.map((op) => LIBELLES_OPERATEUR[op]).join(', ')}.
        </p>
      ) : null}
    </div>
  );
}

export interface PropsClotureJournee {
  journee: Journee;
  recap: RecapJournee;
}

export function ClotureJournee({ journee, recap }: PropsClotureJournee) {
  const toast = useToast();
  const [cloture, setCloture] = useState(false);
  const [reouverture, setReouverture] = useState(false);
  const cloturee = journee.statut === 'cloturee';
  const evenements = journee.historique.filter((e) => e.action !== 'saisie_constatee').toReversed();

  return (
    <Carte titre="Clôture de la journée">
      <div className="flex flex-col gap-4">
        {cloturee ? (
          <>
            <p>
              Journée clôturée
              {journee.clotureeLe ? ` le ${formaterDateHeure(journee.clotureeLe)}` : ''}
              {journee.clotureePar ? ` par ${journee.clotureePar}` : ''}. Elle est en lecture seule.
            </p>
            <div>
              <Bouton onClick={() => setReouverture(true)}>Rouvrir la journée</Bouton>
            </div>
          </>
        ) : (
          <>
            <p className="text-encre-douce">Clôturez la journée une fois les balances constatées saisies et les écarts expliqués.</p>
            <div>
              <Bouton variante="principal" onClick={() => setCloture(true)}>
                Clôturer la journée
              </Bouton>
            </div>
          </>
        )}

        <div>
          <h3 className="mb-1 font-bold">Historique des clôtures et réouvertures</h3>
          {evenements.length === 0 ? (
            <p className="text-encre-douce">Aucune clôture ni réouverture pour cette journée.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {evenements.map((e, i) => (
                <li key={`${e.le}-${i}`} className="border-l-2 border-trait-fort pl-3">
                  <span className="font-semibold">{LIBELLES_EVENEMENT[e.action]}</span>{' '}
                  <span className="text-encre-douce">
                    le {formaterDateHeure(e.le)} par {e.par}
                  </span>
                  {e.justification ? <span className="block">Justification : {e.justification}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <ConfirmerDialogue
        ouvert={cloture}
        onFermer={() => setCloture(false)}
        titre="Clôturer cette journée ?"
        message={<MessageCloture recap={recap} />}
        libelleConfirmer="Clôturer la journée"
        variante="principal"
        onConfirmer={async () => {
          await cloturerJournee(journee.jour);
          toast.succes('Journée clôturée');
        }}
      />
      <ConfirmerDialogue
        ouvert={reouverture}
        onFermer={() => setReouverture(false)}
        titre="Rouvrir cette journée ?"
        message="Les opérations et dépôts de la journée redeviennent modifiables. La réouverture et sa justification sont enregistrées dans l’historique et le journal d’audit."
        libelleConfirmer="Rouvrir la journée"
        justification={{ libelle: 'Justification de la réouverture', minimum: LONGUEUR_MIN_JUSTIFICATION }}
        onConfirmer={async (justification) => {
          await rouvrirJournee(journee.jour, justification);
          toast.succes('Journée rouverte');
        }}
      />
    </Carte>
  );
}

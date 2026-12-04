/**
 * Paramètres › Stockage, Données de démonstration et À propos.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useState } from 'react';
import { formaterJour } from '@/domaine/dates';
import { messageErreur } from '@/donnees/erreurs';
import { apercuRetraitDemo, chargerDonneesDemo, retirerDonneesDemo } from '@/donnees/demo';
import { useEtatDemo } from '@/donnees/hooks';
import { lireEtatSynchro } from '@/donnees/synchro/etat';
import { pluriel } from '@/domaine/texte';
import { demanderStockagePersistant, formaterOctets, lireEtatStockage, type EtatStockage } from '@/pwa/stockage';
import { VERSION_APP } from '@/sauvegarde/version';
import { Badge } from '@/ui/Badge';
import { Bouton } from '@/ui/Bouton';
import { ConfirmerDialogue } from '@/ui/Dialogue';
import { Squelette } from '@/ui/Etats';
import { useEnLigne } from '@/ui/hooks';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { Section } from './commun';

function useEtatStockage(): { etat: EtatStockage | undefined; actualiser: () => void } {
  const [etat, setEtat] = useState<EtatStockage>();
  const actualiser = useCallback(() => {
    void lireEtatStockage().then(setEtat);
  }, []);
  useEffect(() => {
    let actif = true;
    void lireEtatStockage().then((e) => {
      if (actif) setEtat(e);
    });
    return () => {
      actif = false;
    };
  }, []);
  return { etat, actualiser };
}

export function SectionStockage() {
  const toast = useToast();
  const { etat, actualiser } = useEtatStockage();
  const [demande, setDemande] = useState(false);

  const demander = async () => {
    setDemande(true);
    const accorde = await demanderStockagePersistant();
    setDemande(false);
    actualiser();
    if (accorde) toast.succes('Stockage persistant accordé');
    else
      toast.info(
        'Le navigateur n’a pas accordé le stockage persistant. Installez l’application (écran d’accueil) puis réessayez, et exportez des sauvegardes régulièrement.',
        { duree: 10_000 },
      );
  };

  const proportion =
    etat && etat.utiliseOctets !== null && etat.quotaOctets ? Math.min(1, etat.utiliseOctets / etat.quotaOctets) : null;

  return (
    <Section
      id="stockage"
      titre="Stockage"
      intro={
        <p>
          Avec le stockage persistant, le navigateur ne supprime pas les données de l’application quand l’appareil manque de place.
        </p>
      }
    >
      {etat === undefined ? (
        <Squelette lignes={2} libelle="Lecture de l’état du stockage…" />
      ) : !etat.prisEnCharge ? (
        <p className="text-encre-douce">Ce navigateur n’indique pas l’état de son stockage. Exportez des sauvegardes régulièrement.</p>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold">Stockage persistant</span>
            {etat.persistant ? <Badge ton="succes">Accordé</Badge> : <Badge ton="attention">Non accordé</Badge>}
            {etat.persistant ? null : (
              <Bouton onClick={() => void demander()} chargement={demande}>
                Demander le stockage persistant
              </Bouton>
            )}
          </div>
          {etat.utiliseOctets !== null ? (
            <div className="flex max-w-md flex-col gap-2">
              <p>
                Espace utilisé : <span className="chiffres font-semibold">{formaterOctets(etat.utiliseOctets)}</span>
                {etat.quotaOctets ? (
                  <>
                    {' '}
                    sur <span className="chiffres">{formaterOctets(etat.quotaOctets)}</span> disponibles
                  </>
                ) : null}
              </p>
              {proportion !== null ? (
                <div className="h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
                  <div className="h-full rounded-full bg-bic" style={{ width: `${Math.max(1, Math.round(proportion * 100))}%` }} />
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </Section>
  );
}

export function SectionDemo() {
  const toast = useToast();
  const etat = useEtatDemo();
  // Revue K (défaut n° 2) : un seul chargement (verrou synchrone, double clic).
  const action = useActionUnique();
  const chargement = action.enCours;
  const [confirmation, setConfirmation] = useState(false);

  const charger = () =>
    action.executer(async () => {
      try {
        const resultat = await chargerDonneesDemo();
        toast.succes(`Données de démonstration chargées : ${resultat.operations} opérations, ${resultat.depots} dépôts`);
      } catch (erreur) {
        toast.erreur(messageErreur(erreur));
      }
    });

  const demo = etat?.demo;
  const presentes = demo !== undefined && demo.operations + demo.depots + demo.journees > 0;
  // Revue K (défaut n° 4) : journées clôturées dont les montants figés incluent la démonstration.
  const apercu = useLiveQuery(() => (confirmation ? apercuRetraitDemo() : Promise.resolve(null)), [confirmation]);
  const aRefiger = apercu?.journeesARefiger ?? [];

  return (
    <Section
      id="demo"
      titre="Données de démonstration"
      intro={<p>Un mois d’activité fictive sur les trois opérateurs, pour découvrir l’application avant de saisir vos vraies opérations.</p>}
    >
      {etat === undefined ? (
        <Squelette lignes={1} />
      ) : etat.baseVide ? (
        <Bouton onClick={() => void charger()} chargement={chargement}>
          Charger les données de démonstration
        </Bouton>
      ) : presentes ? (
        <div className="flex flex-col items-start gap-3">
          <p>
            Des données de démonstration sont présentes : {pluriel(demo.operations, 'opération')}, {pluriel(demo.depots, 'dépôt')},{' '}
            {pluriel(demo.journees, 'journée')}. Retirez-les avant de travailler sur vos vraies opérations.
          </p>
          <Bouton variante="danger" onClick={() => setConfirmation(true)}>
            Retirer les données de démonstration
          </Bouton>
        </div>
      ) : (
        <p className="text-encre-douce">
          Indisponible : la base contient déjà des données (opérations, dépôts, journées ou imports). Les données de démonstration ne peuvent
          être chargées que sur une base totalement vide.
        </p>
      )}
      <ConfirmerDialogue
        ouvert={confirmation}
        onFermer={() => setConfirmation(false)}
        titre="Retirer les données de démonstration ?"
        message={
          demo ? (
            <div className="flex flex-col gap-2">
              <p>
                {`${pluriel(demo.operations, 'opération')}, ${pluriel(demo.depots, 'dépôt')} et ${pluriel(demo.journees, 'journée')} de démonstration (journées clôturées comprises) seront supprimés définitivement. Vos opérations et dépôts réels sont conservés, ainsi que le journal d’audit.`}
              </p>
              {aRefiger.length > 0 ? (
                <p role="note" className="rounded-champ bg-attention-fond p-3 text-attention">
                  {`${aRefiger.length > 1 ? 'Ces journées réelles clôturées ont figé' : 'Cette journée réelle clôturée a figé'} des montants qui incluent la démonstration : ${aRefiger.map((j) => formaterJour(j)).join(', ')}. ${aRefiger.length > 1 ? 'Elles seront figées' : 'Elle sera figée'} à nouveau, sans les données de démonstration ; l’ancien figeage reste dans ${aRefiger.length > 1 ? 'leur' : 'son'} historique.`}
                </p>
              ) : null}
            </div>
          ) : (
            ''
          )
        }
        libelleConfirmer="Retirer définitivement"
        onConfirmer={async () => {
          const resultat = await retirerDonneesDemo();
          toast.succes(
            `Données de démonstration retirées : ${pluriel(resultat.operations, 'opération')}, ${pluriel(resultat.depots, 'dépôt')}` +
              (resultat.journeesConservees.length > 0 ? ` (${pluriel(resultat.journeesConservees.length, 'journée conservée', 'journées conservées')} : elles contiennent des données réelles)` : '') +
              (resultat.journeesRefigees.length > 0 ? ` ; ${pluriel(resultat.journeesRefigees.length, 'journée clôturée refigée', 'journées clôturées refigées')} sans la démonstration` : ''),
          );
        }}
      />
    </Section>
  );
}

export function SectionAPropos() {
  const enLigne = useEnLigne();
  const synchro = useLiveQuery(() => lireEtatSynchro(), []);
  const horsLignePret = typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker.controller !== null;
  return (
    <Section id="a-propos" titre="À propos">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2">
        <dt className="text-encre-douce">Version</dt>
        <dd className="chiffres font-semibold">Compta-Transfert {VERSION_APP}</dd>
        <dt className="text-encre-douce">Hors ligne</dt>
        <dd>{horsLignePret ? 'Prête à fonctionner sans Internet' : 'Pas encore disponible (rechargez la page une fois en ligne)'}</dd>
        <dt className="text-encre-douce">Connexion</dt>
        <dd>{enLigne ? 'En ligne' : 'Hors ligne'}</dd>
      </dl>
      {synchro === undefined ? null : (
        <p className="mt-4 max-w-prose rounded-champ bg-bic-clair px-4 py-3 font-semibold text-bic">
          {synchro.actif
            ? 'Vos données sont synchronisées entre vos appareils, uniquement chiffrées : ni l’hébergeur ni la base de données ne peuvent les lire.'
            : 'Aucune donnée ne quitte cet appareil : pas de compte, pas de serveur, pas de statistiques d’usage. Tout est enregistré dans ce navigateur.'}
        </p>
      )}
    </Section>
  );
}

/**
 * Paramètres › Stockage, Données de démonstration et À propos.
 */
import { useCallback, useEffect, useState } from 'react';
import { messageErreur } from '@/donnees/erreurs';
import { chargerDonneesDemo } from '@/donnees/demo';
import { useNombreOperations } from '@/donnees/hooks';
import { demanderStockagePersistant, formaterOctets, lireEtatStockage, type EtatStockage } from '@/pwa/stockage';
import { VERSION_APP } from '@/sauvegarde/version';
import { Badge } from '@/ui/Badge';
import { Bouton } from '@/ui/Bouton';
import { Squelette } from '@/ui/Etats';
import { useEnLigne } from '@/ui/hooks';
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
  const nombre = useNombreOperations();
  const [chargement, setChargement] = useState(false);

  const charger = async () => {
    setChargement(true);
    try {
      const resultat = await chargerDonneesDemo();
      toast.succes(`Données de démonstration chargées : ${resultat.operations} opérations, ${resultat.depots} dépôts`);
    } catch (erreur) {
      toast.erreur(messageErreur(erreur));
    } finally {
      setChargement(false);
    }
  };

  return (
    <Section
      id="demo"
      titre="Données de démonstration"
      intro={<p>Un mois d’activité fictive sur les trois opérateurs, pour découvrir l’application avant de saisir vos vraies opérations.</p>}
    >
      {nombre === undefined ? (
        <Squelette lignes={1} />
      ) : nombre === 0 ? (
        <Bouton onClick={() => void charger()} chargement={chargement}>
          Charger les données de démonstration
        </Bouton>
      ) : (
        <p className="text-encre-douce">
          Indisponible : la base contient déjà des opérations. Les données de démonstration ne peuvent être chargées que sur une base vide.
        </p>
      )}
    </Section>
  );
}

export function SectionAPropos() {
  const enLigne = useEnLigne();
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
      <p className="mt-4 max-w-prose rounded-champ bg-bic-clair px-4 py-3 font-semibold text-bic">
        Aucune donnée ne quitte cet appareil : pas de compte, pas de serveur, pas de statistiques d’usage. Tout est enregistré dans ce
        navigateur.
      </p>
    </Section>
  );
}

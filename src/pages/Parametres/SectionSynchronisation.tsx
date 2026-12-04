/**
 * Paramètres › Synchronisation : état, synchroniser maintenant, compte (création, connexion,
 * mot de passe), appareils connectés, espace utilisé. La synchronisation est facultative : sans
 * compte, la section propose seulement de la mettre en place.
 */
import { useCallback, useEffect, useState } from 'react';
import { formaterDateHeure } from '@/domaine/dates';
import { QUOTA_OCTETS } from '@/domaine/synchro';
import { clientApi, type Appareil } from '@/donnees/synchro/client';
import { ERREUR_DONNEE_DISTANTE_INVALIDE } from '@/donnees/synchro/moteur';
import { demanderSynchro } from '@/donnees/synchro/planificateur';
import { PLAFOND_EN_ATTENTE, useSynchro, type VueSynchro } from '@/donnees/synchro/hooks';
import { deconnecterAppareil } from '@/donnees/synchro/compte';
import { Badge } from '@/ui/Badge';
import { Bouton } from '@/ui/Bouton';
import { ConfirmerDialogue } from '@/ui/Dialogue';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { Section } from './commun';
import {
  DialogueChangerMotDePasse,
  DialogueConnecter,
  DialogueCreerCompte,
  DialogueMotDePasseOublie,
  DialogueRaccordement,
  DialogueRemiseAZero,
  messageErreurSynchro,
} from './DialoguesSynchro';

const MESSAGE_DONNEE_INVALIDE =
  'Erreur de synchronisation : une donnée envoyée par un autre appareil n’est pas lisible sur celui-ci. Mettez à jour l’application sur cet appareil (rechargez la page), puis synchronisez.';

const MESSAGE_RESTAURATION_CONCURRENTE =
  'Une autre restauration a été faite depuis un autre appareil pendant que celle-ci attendait d’être envoyée. Vos données restaurées sont conservées dans une copie de sécurité locale (Paramètres › Sauvegarde), créée au moment où vous choisirez Fusionner ou Remplacer.';
const MESSAGE_RESTAURATION_EN_ATTENTE = 'Restauration pas encore transmise à vos autres appareils : elle le sera dès le retour de la connexion.';

/** Texte d'état exact de la section. */
export function texteStatut(vue: VueSynchro): string {
  switch (vue.statut) {
    case 'desactivee':
      return 'Synchronisation désactivée : les données restent sur cet appareil.';
    case 'a_jour':
      return vue.derniereSynchroLe ? `À jour — dernière synchronisation ${formaterDateHeure(vue.derniereSynchroLe)}.` : 'À jour.';
    case 'en_attente':
      if (vue.enAttente > PLAFOND_EN_ATTENTE) return `Plus de ${new Intl.NumberFormat('fr-FR').format(PLAFOND_EN_ATTENTE)} modifications en attente d’envoi.`;
      return `${vue.enAttente} modification${vue.enAttente > 1 ? 's' : ''} en attente d’envoi.`;
    case 'hors_ligne':
      return 'Hors ligne : les modifications seront envoyées au retour de la connexion.';
    case 'reconnexion':
      return 'Reconnectez cet appareil : la session a expiré ou a été révoquée.';
    case 'raccordement':
      return vue.erreur === 'restauration_concurrente' ? MESSAGE_RESTAURATION_CONCURRENTE : 'Choisissez comment raccorder cet appareil.';
    case 'en_cours':
      return 'Synchronisation en cours…';
    case 'erreur':
      if (vue.erreur === ERREUR_DONNEE_DISTANTE_INVALIDE) return MESSAGE_DONNEE_INVALIDE;
      if (vue.erreur === 'restauration_en_attente') return MESSAGE_RESTAURATION_EN_ATTENTE;
      return `Erreur de synchronisation : ${(vue.erreur ?? 'erreur inconnue').replace(/[.\s]+$/, '')}.`;
  }
}

const TONS: Record<VueSynchro['statut'], 'neutre' | 'succes' | 'attention' | 'critique' | 'bic'> = {
  desactivee: 'neutre',
  a_jour: 'succes',
  en_attente: 'attention',
  hors_ligne: 'attention',
  reconnexion: 'attention',
  raccordement: 'attention',
  en_cours: 'bic',
  erreur: 'critique',
};

const LIBELLES_BADGE: Record<VueSynchro['statut'], string> = {
  desactivee: 'Désactivée',
  a_jour: 'À jour',
  en_attente: 'En attente',
  hors_ligne: 'Hors ligne',
  reconnexion: 'Action requise',
  raccordement: 'Action requise',
  en_cours: 'En cours',
  erreur: 'Erreur',
};

function EtatSynchro({ vue }: { vue: VueSynchro }) {
  return (
    <div className="flex flex-col gap-2">
      <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-3">
        <Badge ton={TONS[vue.statut]}>{LIBELLES_BADGE[vue.statut]}</Badge>
        <span>{texteStatut(vue)}</span>
      </div>
      {vue.statut === 'en_cours' && vue.recus > 0 ? (
        <div className="flex flex-col gap-1.5">
          <progress className="h-2 w-full max-w-md accent-[var(--bic)]" aria-label="Réception des données" />
          <p className="text-sm text-encre-douce">Réception des données… {vue.recus} élément{vue.recus > 1 ? 's' : ''} reçu{vue.recus > 1 ? 's' : ''}.</p>
        </div>
      ) : null}
    </div>
  );
}

const MO = 1024 * 1024;
const formatMo = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

function Espace({ rafraichir }: { rafraichir: string | null }) {
  const [espace, setEspace] = useState<{ octets: number; quotaOctets: number } | null>(null);
  useEffect(() => {
    let actif = true;
    clientApi()
      .espace()
      .then((e) => {
        if (actif) setEspace(e);
      })
      .catch(() => undefined);
    return () => {
      actif = false;
    };
  }, [rafraichir]);
  if (!espace) return null;
  const quota = espace.quotaOctets > 0 ? espace.quotaOctets : QUOTA_OCTETS;
  const presqueSature = espace.octets / quota > 0.8;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p>
        Espace utilisé : <span className="chiffres font-semibold">{formatMo.format(espace.octets / MO)} Mo</span> sur{' '}
        <span className="chiffres">{formatMo.format(quota / MO)} Mo</span>.
      </p>
      {presqueSature ? <Badge ton="attention">Espace bientôt saturé</Badge> : null}
    </div>
  );
}

function ListeAppareils({ rafraichir }: { rafraichir: string | null }) {
  const toast = useToast();
  const [appareils, setAppareils] = useState<Appareil[] | null>(null);
  const [indisponible, setIndisponible] = useState(false);
  const [aRevoquer, setARevoquer] = useState<Appareil | null>(null);

  const charger = useCallback(
    () =>
      clientApi()
        .appareils()
        .then((liste) => {
          setAppareils(liste);
          setIndisponible(false);
        })
        .catch(() => setIndisponible(true)),
    [],
  );
  useEffect(() => {
    void charger();
  }, [charger, rafraichir]);

  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-lg font-bold">Appareils connectés</h3>
      {indisponible && !appareils ? (
        <p className="text-encre-douce">La liste des appareils n’est pas disponible pour l’instant (hors ligne ou session expirée).</p>
      ) : appareils === null ? null : (
        <ul className="flex flex-col divide-y divide-trait rounded-champ border border-trait">
          {appareils.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="flex flex-col">
                <span className="font-semibold">
                  {a.nom}
                  {a.courant ? <span className="font-normal text-encre-douce"> (cet appareil)</span> : null}
                </span>
                <span className="text-sm text-encre-douce">
                  Dernière activité : <span className="chiffres">{formaterDateHeure(a.vuLe)}</span>
                </span>
              </span>
              {a.courant ? null : (
                <Bouton variante="discret" onClick={() => setARevoquer(a)} aria-label={`Révoquer ${a.nom}`}>
                  Révoquer
                </Bouton>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmerDialogue
        ouvert={aRevoquer !== null}
        onFermer={() => setARevoquer(null)}
        titre="Révoquer cet appareil ?"
        message={aRevoquer ? <>« {aRevoquer.nom} » ne pourra plus se synchroniser tant qu’il n’aura pas été reconnecté avec le mot de passe.</> : null}
        libelleConfirmer="Révoquer"
        onConfirmer={async () => {
          if (!aRevoquer) return;
          try {
            await clientApi().revoquerAppareil(aRevoquer.id);
          } catch (cause) {
            throw new Error(messageErreurSynchro(cause), { cause });
          }
          toast.succes('Appareil révoqué');
          await charger();
        }}
      />
    </div>
  );
}

type DialogueOuvert = 'creer' | 'connecter' | 'raccordement' | 'mot-de-passe' | 'oubli' | 'remise-a-zero' | null;

export function SectionSynchronisation() {
  const toast = useToast();
  const vue = useSynchro();
  const [dialogue, setDialogue] = useState<DialogueOuvert>(null);
  const [deconnexionOuverte, setDeconnexionOuverte] = useState(false);
  const action = useActionUnique();
  const fermer = () => setDialogue(null);

  const synchroniser = () =>
    action.executer(async () => {
      const resultat = await demanderSynchro();
      if (resultat === null) toast.info('Aucune synchronisation n’a pu être lancée pour l’instant (hors ligne ou déjà en cours).');
    });

  const actif = vue.statut !== 'desactivee';
  const connecte = actif && vue.statut !== 'raccordement' && vue.statut !== 'reconnexion';

  return (
    <Section
      id="synchronisation"
      titre="Synchronisation"
      intro={
        <p>
          Facultative : sans compte, tout reste sur cet appareil. Avec un compte, les données sont chiffrées sur cet appareil avant d’être envoyées : le serveur ne peut pas les lire.
        </p>
      }
    >
      <div className="flex flex-col gap-6">
        <EtatSynchro vue={vue} />

        {vue.statut === 'desactivee' ? (
          <div className="flex flex-wrap gap-2">
            <Bouton variante="principal" onClick={() => setDialogue('creer')}>
              Créer le compte de synchronisation
            </Bouton>
            <Bouton onClick={() => setDialogue('connecter')}>Connecter cet appareil</Bouton>
            <Bouton variante="discret" onClick={() => setDialogue('remise-a-zero')}>
              Remettre le compte en ligne à zéro
            </Bouton>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {vue.statut === 'raccordement' ? (
              <Bouton variante="principal" onClick={() => setDialogue('raccordement')}>
                Choisir le raccordement
              </Bouton>
            ) : null}
            {vue.statut === 'reconnexion' ? (
              <Bouton variante="principal" onClick={() => setDialogue('connecter')}>
                Connecter cet appareil
              </Bouton>
            ) : null}
            {connecte ? (
              <Bouton variante="principal" onClick={() => void synchroniser()} chargement={action.enCours || vue.statut === 'en_cours'}>
                Synchroniser maintenant
              </Bouton>
            ) : null}
            {connecte ? <Bouton onClick={() => setDialogue('mot-de-passe')}>Changer le mot de passe</Bouton> : null}
            <Bouton variante="discret" onClick={() => setDialogue('oubli')}>
              Mot de passe oublié
            </Bouton>
            <Bouton variante="discret" onClick={() => setDeconnexionOuverte(true)}>
              Déconnecter cet appareil
            </Bouton>
            <Bouton variante="discret" onClick={() => setDialogue('remise-a-zero')}>
              Remettre le compte en ligne à zéro
            </Bouton>
          </div>
        )}

        {connecte ? (
          <>
            <Espace rafraichir={vue.derniereSynchroLe} />
            <ListeAppareils rafraichir={vue.derniereSynchroLe} />
          </>
        ) : null}
      </div>

      <DialogueCreerCompte ouvert={dialogue === 'creer'} onFermer={fermer} />
      <DialogueConnecter ouvert={dialogue === 'connecter'} onFermer={fermer} onRaccordement={() => setDialogue('raccordement')} />
      <DialogueRaccordement ouvert={dialogue === 'raccordement'} onFermer={fermer} />
      <DialogueChangerMotDePasse ouvert={dialogue === 'mot-de-passe'} onFermer={fermer} />
      <DialogueMotDePasseOublie ouvert={dialogue === 'oubli'} onFermer={fermer} />
      <DialogueRemiseAZero ouvert={dialogue === 'remise-a-zero'} onFermer={fermer} />
      <ConfirmerDialogue
        ouvert={deconnexionOuverte}
        onFermer={() => setDeconnexionOuverte(false)}
        titre="Déconnecter cet appareil ?"
        message="La synchronisation s’arrête sur cet appareil. Ses données restent en place et le compte en ligne n’est pas modifié."
        libelleConfirmer="Déconnecter cet appareil"
        onConfirmer={async () => {
          await deconnecterAppareil();
          toast.succes('Appareil déconnecté');
        }}
      />
    </Section>
  );
}

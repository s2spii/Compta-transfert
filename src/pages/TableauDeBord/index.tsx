/**
 * Tableau de bord : situation du jour en un coup d'œil — solde dû aux opérateurs, activité du jour,
 * contrôles à traiter, alertes et accès rapides.
 */
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { chemins } from '@/chemins';
import type { Alerte, NiveauAlerte } from '@/domaine/alertes';
import { LIBELLES_TYPE_ALERTE } from '@/domaine/alertes';
import { formaterJour } from '@/domaine/dates';
import { LIBELLES_OPERATEUR, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import { pluriel } from '@/domaine/texte';
import { messageErreur } from '@/donnees/erreurs';
import { useAlertes, useBalancesCourantes, useEtatDemo, useNombreOperations, useOperations, useRecapJournee } from '@/donnees/hooks';
import { Badge, BadgeOperateur } from '@/ui/Badge';
import { Bouton, LienBouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { EtatVide, Squelette } from '@/ui/Etats';
import { IconeAlerte, IconeDepot, IconeImport, IconeInfo, IconeJournee, IconeOperations, IconePlus, IconeValide } from '@/ui/icones';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { EnTetePage } from '@/ui/Navigation';
import { useJourCourant } from '@/ui/hooks';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';

const FILTRE_BROUILLONS = { statuts: ['brouillon'] } as const;

/** Libellé explicite du sens d'une balance (le signe et la couleur ne sont jamais seuls). */
function SensBalance({ centimes }: { centimes: number }) {
  if (centimes === 0) return <Badge>À l’équilibre</Badge>;
  return centimes > 0 ? <Badge ton="bic">Dû à l’opérateur</Badge> : <Badge ton="succes">En votre faveur</Badge>;
}

export default function PageTableauDeBord() {
  const nombreOperations = useNombreOperations();
  // Réactif : la date, l'activité « Aujourd’hui » et ses liens passent au jour suivant à minuit.
  const jour = useJourCourant();

  return (
    <>
      <EnTetePage
        titre="Tableau de bord"
        description={<span className="first-letter:uppercase">{formaterJour(jour, 'complet')}</span>}
        actions={
          <LienBouton to={chemins.nouvelleOperation} variante="principal" taille="grand" icone={<IconePlus />}>
            Nouvelle opération
          </LienBouton>
        }
      />
      {nombreOperations === undefined ? (
        <Squelette lignes={5} />
      ) : nombreOperations === 0 ? (
        <PremierLancement />
      ) : (
        <Contenu jour={jour} />
      )}
    </>
  );
}

function PremierLancement() {
  const toast = useToast();
  // Revue K (défaut n° 2) : un seul chargement (verrou synchrone, double clic).
  const action = useActionUnique();
  const chargement = action.enCours;
  // D-19 : la démonstration n'est proposée que sur une base totalement vide (ni dépôt, ni journée, ni import).
  const etatDemo = useEtatDemo();

  function charger() {
    return action.executer(async () => {
      try {
        // Chargé à la demande : le jeu de démonstration n'alourdit pas le démarrage.
        const { chargerDonneesDemo } = await import('@/donnees/demo');
        const r = await chargerDonneesDemo();
        toast.succes(`Données de démonstration chargées : ${pluriel(r.operations, 'opération')}`);
      } catch (e) {
        toast.erreur(messageErreur(e));
      }
    });
  }

  return (
    <EtatVide
      titre="Bienvenue : aucune opération enregistrée"
      message="Saisissez votre premier envoi ou retrait, importez un relevé CSV, ou explorez l’application avec des données d’exemple (supprimables ensuite)."
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <LienBouton to={chemins.nouvelleOperation} variante="principal" taille="grand" icone={<IconePlus />}>
            Nouvelle opération
          </LienBouton>
          {etatDemo?.baseVide ? (
            <Bouton taille="grand" onClick={() => void charger()} chargement={chargement}>
              Charger des données de démonstration
            </Bouton>
          ) : null}
        </div>
      }
    />
  );
}

function Contenu({ jour }: { jour: string }) {
  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <Balances />
      <ActiviteDuJour jour={jour} />
      <ControlesEtAlertes />
      <AccesRapides />
    </div>
  );
}

function Balances() {
  const balances = useBalancesCourantes();
  return (
    <Carte titre="Ce que vous devez aux opérateurs" registre>
      {!balances ? (
        <Squelette lignes={3} />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
            <div>
              <p className="text-encre-douce">Solde global</p>
              <MontantAffiche centimes={balances.globaleCentimes} taille="xl" />
            </div>
            <SensBalance centimes={balances.globaleCentimes} />
          </div>
          <ul className="grid gap-2 sm:grid-cols-3">
            {OPERATEURS_ORDONNES.map((op) => {
              const c = balances.parOperateurCentimes[op];
              return (
                <li key={op} className="rounded-bouton border border-trait bg-surface-2/40 p-3">
                  <p className="flex items-center justify-between gap-2">
                    <BadgeOperateur operateur={op} format="long" />
                  </p>
                  <p className="mt-1">
                    <MontantAffiche centimes={c} taille="lg" />
                  </p>
                  <p className="mt-1 text-sm text-encre-douce">
                    <span className="sr-only">{LIBELLES_OPERATEUR[op]} : </span>
                    {c === 0 ? 'À l’équilibre' : c > 0 ? 'Dû à l’opérateur' : 'En votre faveur'}
                  </p>
                </li>
              );
            })}
          </ul>
          <p>
            <Link to={chemins.balances} className="font-semibold text-bic hover:underline">
              Détail des balances
            </Link>
          </p>
        </div>
      )}
    </Carte>
  );
}

function ActiviteDuJour({ jour }: { jour: string }) {
  const recap = useRecapJournee(jour);
  return (
    <section aria-labelledby="titre-activite">
      <h2 id="titre-activite" className="mb-2 text-lg font-bold">
        Aujourd’hui
      </h2>
      {!recap ? (
        <Squelette lignes={2} />
      ) : (
        <ul className="grid gap-2 sm:grid-cols-3 sm:gap-3">
          <Tuile
            titre="Envois"
            nombre={recap.global.envois.nombre}
            centimes={recap.global.envois.totalCentimes}
            lien={`${chemins.operations}?jour=${jour}&type=ENVOI`}
            icone={<IconeOperations />}
          />
          <Tuile
            titre="Réceptions et retraits"
            nombre={recap.global.receptions.nombre}
            centimes={recap.global.receptions.totalCentimes}
            lien={`${chemins.operations}?jour=${jour}&type=RECEPTION`}
            icone={<IconeOperations />}
          />
          <Tuile titre="Déposé en banque" nombre={recap.global.depots.nombre} centimes={recap.global.depots.totalCentimes} lien={chemins.depots} icone={<IconeDepot />} libelleNombre="dépôt" />
        </ul>
      )}
    </section>
  );
}

function Tuile({ titre, nombre, centimes, lien, icone, libelleNombre = 'opération' }: { titre: string; nombre: number; centimes: number; lien: string; icone: ReactNode; libelleNombre?: string }) {
  return (
    <li className="rounded-carte border border-trait bg-surface p-4">
      <p className="flex items-center gap-2 text-encre-douce">
        <span aria-hidden="true">{icone}</span>
        {titre}
      </p>
      <p className="mt-1">
        <MontantAffiche centimes={centimes} taille="lg" ton="neutre" />
      </p>
      <p className="text-sm text-encre-douce">
        <Link to={lien} className="font-semibold text-bic hover:underline">
          {pluriel(nombre, libelleNombre)}
        </Link>
      </p>
    </li>
  );
}

const NIVEAUX: Record<NiveauAlerte, { libelle: string; ton: 'critique' | 'attention' | 'bic'; classe: string }> = {
  critique: { libelle: 'Critique', ton: 'critique', classe: 'text-critique' },
  attention: { libelle: 'Attention', ton: 'attention', classe: 'text-attention' },
  info: { libelle: 'Information', ton: 'bic', classe: 'text-bic' },
};

const ALERTES_VISIBLES = 6;

function ControlesEtAlertes() {
  const alertes = useAlertes();
  const brouillons = useOperations(FILTRE_BROUILLONS, { limite: 1 });
  const [toutes, setToutes] = useState(false);

  const ecarts = alertes?.filter((a) => a.type === 'ecart_rapprochement') ?? [];
  const visibles = alertes ? (toutes ? alertes : alertes.slice(0, ALERTES_VISIBLES)) : [];

  return (
    <div className="grid gap-4 sm:gap-5 pc:grid-cols-[1fr_2fr]">
      <Carte titre="À contrôler">
        {!alertes || !brouillons ? (
          <Squelette lignes={2} />
        ) : (
          <ul className="flex flex-col gap-3">
            <li className="flex items-center justify-between gap-3">
              <span>Écarts de rapprochement</span>
              {ecarts.length > 0 ? (
                <Link to={ecarts[0]?.lien ?? chemins.balances} className="font-semibold text-critique hover:underline">
                  {pluriel(ecarts.length, 'écart')}
                </Link>
              ) : (
                <span className="flex items-center gap-1 text-succes">
                  <IconeValide taille={18} /> Aucun
                </span>
              )}
            </li>
            <li className="flex items-center justify-between gap-3">
              <span>Brouillons en attente</span>
              {brouillons.total > 0 ? (
                <Link to={`${chemins.operations}?statut=brouillon`} className="font-semibold text-attention hover:underline">
                  {pluriel(brouillons.total, 'brouillon')}
                </Link>
              ) : (
                <span className="flex items-center gap-1 text-succes">
                  <IconeValide taille={18} /> Aucun
                </span>
              )}
            </li>
          </ul>
        )}
      </Carte>

      <Carte titre={`Alertes${alertes && alertes.length > 0 ? ` (${alertes.length})` : ''}`}>
        {!alertes ? (
          <Squelette lignes={3} />
        ) : alertes.length === 0 ? (
          <p className="flex items-center gap-2 text-succes">
            <IconeValide /> Tout est en ordre : aucune alerte.
          </p>
        ) : (
          <>
            <ul className="flex flex-col gap-2">
              {visibles.map((a) => (
                <LigneAlerte key={a.id} alerte={a} />
              ))}
            </ul>
            {alertes.length > ALERTES_VISIBLES ? (
              <Bouton variante="discret" className="mt-2" aria-expanded={toutes} onClick={() => setToutes((t) => !t)}>
                {toutes ? 'Voir moins' : `Voir les ${alertes.length - ALERTES_VISIBLES} autres alertes`}
              </Bouton>
            ) : null}
          </>
        )}
      </Carte>
    </div>
  );
}

function LigneAlerte({ alerte }: { alerte: Alerte }) {
  const n = NIVEAUX[alerte.niveau];
  const contenu = (
    <>
      <span className={n.classe} aria-hidden="true">
        {alerte.niveau === 'info' ? <IconeInfo /> : <IconeAlerte />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <Badge ton={n.ton}>{n.libelle}</Badge>
          <span className="text-sm text-encre-douce">{LIBELLES_TYPE_ALERTE[alerte.type]}</span>
        </span>
        <span className="mt-0.5 block">{alerte.message}</span>
      </span>
    </>
  );
  const classes = 'flex min-h-11 items-start gap-3 rounded-bouton border border-trait px-3 py-2.5';
  return (
    <li>
      {alerte.lien ? (
        <Link to={alerte.lien} className={`${classes} hover:bg-surface-2`}>
          {contenu}
        </Link>
      ) : (
        <div className={classes}>{contenu}</div>
      )}
    </li>
  );
}

function AccesRapides() {
  return (
    <Carte titre="Accès rapides">
      <div className="grid gap-2 sm:grid-cols-2 pc:grid-cols-4">
        <LienBouton to={chemins.journee()} icone={<IconeJournee />}>
          Journée en cours
        </LienBouton>
        <LienBouton to={chemins.operations} icone={<IconeOperations />}>
          Historique des opérations
        </LienBouton>
        <LienBouton to={chemins.imports} icone={<IconeImport />}>
          Import CSV
        </LienBouton>
        <LienBouton to={chemins.nouveauDepot} icone={<IconeDepot />}>
          Nouveau dépôt
        </LienBouton>
      </div>
    </Carte>
  );
}

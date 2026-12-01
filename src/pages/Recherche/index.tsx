/**
 * Recherche globale (`/recherche`) : texte, montant, période, opérateur, type, statut, éléments.
 * L'état complet vit dans l'URL (partageable, retour arrière fonctionnel).
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { chemins } from '@/chemins';
import { formaterDateHeure } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_OPERATEUR, LIBELLES_STATUT_OPERATION, LIBELLES_TYPE, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import { pluriel } from '@/domaine/texte';
import type { Depot, Operation } from '@/domaine/types';
import { operationsPourCalcul } from '@/donnees/cacheCalcul';
import { BadgeOperateur, BadgeStatut } from '@/ui/Badge';
import { Bouton } from '@/ui/Bouton';
import { ChampTexte, Selecteur } from '@/ui/Champ';
import { ChampMontant } from '@/ui/ChampMontant';
import { EtatVide, Squelette } from '@/ui/Etats';
import { IconeRecherche } from '@/ui/icones';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { BarreFiltres, EnTetePage } from '@/ui/Navigation';
import { SelecteurDate } from '@/ui/SelecteurDate';
import { Tableau, type ColonneTableau } from '@/ui/Tableau';
import {
  compterFiltresActifs,
  FILTRES_RECHERCHE_VIDES,
  filtresRechercheDepuisUrl,
  filtresRechercheVersUrl,
  montantDepuisUrl,
  montantVersUrl,
  reconnaitreMontant,
  rechercherDepots,
  rechercherOperations,
  type ElementRecherche,
  type FiltresRecherche,
} from './recherche';
import { Surlignage } from './Surlignage';
import { useTexteDiffere } from './useTexteDiffere';

const PAS = 50;
const DELAI_REQUETE_MS = 250;

/** Valeur qui ne suit la source qu'après une courte pause (évite une requête par frappe). */
function useValeurDifferee<T>(valeur: T, delaiMs: number): T {
  const [differee, setDifferee] = useState(valeur);
  const cle = JSON.stringify(valeur);
  useEffect(() => {
    const minuterie = setTimeout(() => setDifferee(valeur), delaiMs);
    return () => clearTimeout(minuterie);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- comparaison par valeur (clé sérialisée)
  }, [cle, delaiMs]);
  return differee;
}

function Detail({ libelle, children }: { libelle: string; children: ReactNode }) {
  return (
    <span className="mr-3 inline-block">
      <span className="text-encre-douce">{libelle} </span>
      {children}
    </span>
  );
}

function colonnesOperations(terme: string): ColonneTableau<Operation>[] {
  return [
    { cle: 'date', entete: 'Date', rendu: (o) => <span className="chiffres">{formaterDateHeure(o.dateHeure)}</span> },
    {
      cle: 'operateur',
      entete: 'Opération',
      rendu: (o) => (
        <span className="flex flex-wrap items-center gap-x-2">
          <BadgeOperateur operateur={o.operateur} />
          <span>{LIBELLES_TYPE[o.type]}</span>
        </span>
      ),
    },
    { cle: 'montant', entete: 'Montant', alignement: 'droite', rendu: (o) => <MontantAffiche centimes={o.montantCentimes} devise={o.devise} /> },
    {
      cle: 'details',
      entete: 'Détails',
      rendu: (o) => (
        <span className="break-words">
          {o.reference ? (
            <Detail libelle="Réf.">
              <Surlignage texte={o.reference} terme={terme} />
            </Detail>
          ) : null}
          {o.mtcn ? (
            <Detail libelle="MTCN">
              <Surlignage texte={o.mtcn} terme={terme} />
            </Detail>
          ) : null}
          {o.client ? (
            <Detail libelle="Client">
              <Surlignage texte={o.client} terme={terme} />
            </Detail>
          ) : null}
          {o.commentaire ? <Surlignage texte={o.commentaire.length > 120 ? `${o.commentaire.slice(0, 120)}…` : o.commentaire} terme={terme} /> : null}
        </span>
      ),
    },
    { cle: 'statut', entete: 'Statut', rendu: (o) => <BadgeStatut entite="operation" statut={o.statut} /> },
  ];
}

function colonnesDepots(terme: string): ColonneTableau<Depot>[] {
  return [
    { cle: 'date', entete: 'Date', rendu: (d) => <span className="chiffres">{formaterDateHeure(d.dateHeure)}</span> },
    {
      cle: 'operateurs',
      entete: 'Opérateurs',
      rendu: (d) => (
        <span className="flex flex-wrap gap-x-3">
          {d.repartition.map((l) => (
            <BadgeOperateur key={l.operateur} operateur={l.operateur} />
          ))}
        </span>
      ),
    },
    { cle: 'montant', entete: 'Montant', alignement: 'droite', rendu: (d) => <MontantAffiche centimes={d.montantCentimes} devise={d.devise} /> },
    {
      cle: 'details',
      entete: 'Détails',
      rendu: (d) => (
        <span className="break-words">
          {d.reference ? (
            <Detail libelle="Réf.">
              <Surlignage texte={d.reference} terme={terme} />
            </Detail>
          ) : null}
          {d.banque ? (
            <Detail libelle="Banque">
              <Surlignage texte={d.banque} terme={terme} />
            </Detail>
          ) : null}
          {d.commentaire ? <Surlignage texte={d.commentaire.length > 120 ? `${d.commentaire.slice(0, 120)}…` : d.commentaire} terme={terme} /> : null}
        </span>
      ),
    },
    { cle: 'statut', entete: 'Statut', rendu: (d) => <BadgeStatut entite="depot" statut={d.statut} /> },
  ];
}

interface ProprietesResultats {
  filtres: FiltresRecherche;
  surReinitialiser: () => void;
}

function Resultats({ filtres, surReinitialiser }: ProprietesResultats) {
  const [limiteOps, setLimiteOps] = useState(PAS);
  const [limiteDepots, setLimiteDepots] = useState(PAS);
  const cle = JSON.stringify(filtres);
  const [cleVue, setCleVue] = useState(cle);
  if (cle !== cleVue) {
    // Nouvelle recherche : on repart de la première page de résultats.
    setCleVue(cle);
    setLimiteOps(PAS);
    setLimiteDepots(PAS);
  }
  const voirOperations = filtres.element !== 'depots';
  const voirDepots = filtres.element !== 'operations';

  const operations = useLiveQuery(
    async () => (voirOperations ? rechercherOperations(filtres, limiteOps) : { elements: [] as Operation[], total: 0 }),
    [cle, limiteOps],
  );
  const depots = useLiveQuery(
    async () => (voirDepots ? rechercherDepots(filtres, limiteDepots) : { elements: [] as Depot[], total: 0 }),
    [cle, limiteDepots],
  );

  if (operations === undefined || depots === undefined) return <Squelette lignes={5} libelle="Recherche en cours…" />;

  const total = operations.total + depots.total;
  const terme = filtres.q.trim();
  if (total === 0) {
    return (
      <EtatVide
        icone={<IconeRecherche />}
        titre={terme ? `Aucun résultat pour « ${terme} »` : 'Aucun résultat avec ces filtres'}
        message={
          <>
            Vérifiez l’orthographe, élargissez la période ou retirez un filtre. Pour chercher un montant, tapez simplement « 150 » ou « 150,00 ».
          </>
        }
        action={
          compterFiltresActifs(filtres) > 0 ? (
            <Bouton onClick={surReinitialiser}>Effacer la recherche et les filtres</Bouton>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <p className="text-encre-douce" aria-live="polite" role="status">
        <span className="font-semibold text-encre">{pluriel(total, 'résultat')}</span>
        {voirOperations && voirDepots ? ` (${pluriel(operations.total, 'opération')}, ${pluriel(depots.total, 'dépôt')})` : ''}
      </p>

      {voirOperations && operations.total > 0 ? (
        <section aria-labelledby="titre-resultats-operations" className="flex flex-col gap-3">
          <h2 id="titre-resultats-operations" className="text-lg font-bold">
            Opérations <span className="chiffres font-normal text-encre-douce">({operations.total})</span>
          </h2>
          <Tableau
            legende="Opérations trouvées"
            colonnes={colonnesOperations(terme)}
            lignes={operations.elements}
            cleLigne={(o) => o.id}
            lienLigne={(o) => chemins.operation(o.id)}
            classeLigne={(o) => (o.statut === 'annulee' ? 'opacity-70' : undefined)}
          />
          {operations.elements.length < operations.total ? (
            <div className="flex flex-wrap items-center gap-3">
              <Bouton onClick={() => setLimiteOps((l) => l + PAS)}>Charger plus d’opérations</Bouton>
              <span className="text-encre-douce">
                {operations.elements.length} affichées sur {operations.total}
              </span>
            </div>
          ) : null}
        </section>
      ) : null}

      {voirDepots && depots.total > 0 ? (
        <section aria-labelledby="titre-resultats-depots" className="flex flex-col gap-3">
          <h2 id="titre-resultats-depots" className="text-lg font-bold">
            Dépôts en banque <span className="chiffres font-normal text-encre-douce">({depots.total})</span>
          </h2>
          <Tableau
            legende="Dépôts trouvés"
            colonnes={colonnesDepots(terme)}
            lignes={depots.elements}
            cleLigne={(d) => d.id}
            lienLigne={(d) => chemins.depot(d.id)}
            classeLigne={(d) => (d.statut === 'annule' ? 'opacity-70' : undefined)}
          />
          {depots.elements.length < depots.total ? (
            <div className="flex flex-wrap items-center gap-3">
              <Bouton onClick={() => setLimiteDepots((l) => l + PAS)}>Charger plus de dépôts</Bouton>
              <span className="text-encre-douce">
                {depots.elements.length} affichés sur {depots.total}
              </span>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

export default function PageRecherche() {
  const [params, setParams] = useSearchParams();
  const filtres = filtresRechercheDepuisUrl(params);

  function changer(modifs: Partial<FiltresRecherche>, remplacer = false) {
    setParams(filtresRechercheVersUrl({ ...filtres, ...modifs }), { replace: remplacer });
  }
  const [texte, setTexte] = useTexteDiffere(filtres.q, (q) => changer({ q }, true));
  const filtresRequete = useValeurDifferee(filtres, DELAI_REQUETE_MS);
  const montantReconnu = reconnaitreMontant(texte);
  const nombreActifs = compterFiltresActifs({ ...filtres, q: '' });
  const reinitialiser = () => setParams(new URLSearchParams());

  return (
    <>
      <EnTetePage titre="Recherche" description="Retrouvez une opération ou un dépôt par sa référence, son MTCN, un client, un commentaire ou un montant." />

      <form role="search" onSubmit={(e) => e.preventDefault()} className="mb-4">
        <ChampTexte
          libelle="Rechercher"
          type="search"
          value={texte}
          onChange={(e) => setTexte(e.target.value)}
          // Les recherches filtrent l'historique en mémoire : il est lu dès que l'utilisateur
          // s'apprête à taper (une seule lecture, partagée avec les autres écrans), sans retarder
          // l'affichage initial de la page.
          onFocus={() => void operationsPourCalcul().catch(() => undefined)}
          placeholder="Référence, MTCN, client, commentaire ou montant (150 ou 150,00)…"
          autoComplete="off"
          enterKeyHint="search"
          classeSaisie="min-h-14 text-lg"
          aide={
            montantReconnu !== null
              ? `« ${texte.trim()} » est aussi cherché comme montant : ${formaterMontant(montantReconnu)}.`
              : 'Les accents et les majuscules sont ignorés.'
          }
        />
      </form>

      <BarreFiltres nombreActifs={nombreActifs} onReinitialiser={() => setParams(filtresRechercheVersUrl({ ...FILTRES_RECHERCHE_VIDES, q: filtres.q }))}>
        <SelecteurDate libelle="Du" valeur={filtres.debut} onChange={(debut) => changer({ debut })} />
        <SelecteurDate libelle="Au" valeur={filtres.fin} onChange={(fin) => changer({ fin })} />
        <Selecteur
          libelle="Opérateur"
          optionVide="Tous les opérateurs"
          valeur={filtres.operateur}
          onChange={(operateur) => changer({ operateur })}
          options={OPERATEURS_ORDONNES.map((o) => ({ valeur: o, libelle: LIBELLES_OPERATEUR[o] }))}
        />
        <Selecteur
          libelle="Type"
          optionVide="Envois et réceptions"
          valeur={filtres.type}
          onChange={(type) => changer({ type })}
          options={[
            { valeur: 'ENVOI', libelle: LIBELLES_TYPE.ENVOI },
            { valeur: 'RECEPTION', libelle: LIBELLES_TYPE.RECEPTION },
          ]}
        />
        <Selecteur
          libelle="Statut"
          optionVide="Tous les statuts"
          valeur={filtres.statut}
          onChange={(statut) => changer({ statut })}
          options={(['brouillon', 'validee', 'annulee'] as const).map((s) => ({ valeur: s, libelle: LIBELLES_STATUT_OPERATION[s] }))}
        />
        <ChampMontant libelle="Montant minimum" valeurCentimes={montantDepuisUrl(filtres.min)} onChange={(c) => changer({ min: montantVersUrl(c) }, true)} />
        <ChampMontant libelle="Montant maximum" valeurCentimes={montantDepuisUrl(filtres.max)} onChange={(c) => changer({ max: montantVersUrl(c) }, true)} />
        <Selecteur<Exclude<ElementRecherche, 'tous'>>
          libelle="Rechercher dans"
          optionVide="Opérations et dépôts"
          valeur={filtres.element === 'tous' ? '' : filtres.element}
          onChange={(element) => changer({ element: element === '' ? 'tous' : element })}
          options={[
            { valeur: 'operations', libelle: 'Opérations seulement' },
            { valeur: 'depots', libelle: 'Dépôts seulement' },
          ]}
        />
      </BarreFiltres>

      <div className="mt-5">
        <Resultats filtres={filtresRequete} surReinitialiser={reinitialiser} />
      </div>
    </>
  );
}

/**
 * Liste des dépôts : filtres (URL), totaux, tableau / cartes, exports CSV et PDF.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useSearchParams } from 'react-router';
import { chemins } from '@/chemins';
import { estJourValide, formaterDateHeure } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_OPERATEUR, LIBELLES_STATUT_DEPOT, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import { pluriel } from '@/domaine/texte';
import { STATUTS_DEPOT, type Depot, type Operateur, type StatutDepot } from '@/domaine/types';
import { listerDepots, type FiltresDepots } from '@/donnees/depots';
import { messageErreur } from '@/donnees/erreurs';
import { colonnesDepots } from '@/export/colonnes';
import { exporterCsv, exporterPdf } from '@/export/exporter';
import { BadgeOperateur, BadgeStatut } from '@/ui/Badge';
import { Bouton, LienBouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { ChampTexte, Selecteur } from '@/ui/Champ';
import { EtatVide, Squelette } from '@/ui/Etats';
import { IconeDepot, IconePlus, IconeTelecharger } from '@/ui/icones';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { BarreFiltres, Pagination } from '@/ui/Navigation';
import { SelecteurDate } from '@/ui/SelecteurDate';
import { Tableau } from '@/ui/Tableau';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { useTexteDiffere } from '../Recherche/useTexteDiffere';

const TAILLE_PAGE = 25;
const TOUT = Number.MAX_SAFE_INTEGER;

interface FiltresListe {
  debut: string;
  fin: string;
  operateur: string;
  statut: string;
  q: string;
}

function depuisUrl(p: URLSearchParams): FiltresListe {
  const jour = (c: string) => (estJourValide(p.get(c) ?? '') ? (p.get(c) ?? '') : '');
  const operateur = p.get('operateur') ?? '';
  const statut = p.get('statut') ?? '';
  return {
    debut: jour('debut'),
    fin: jour('fin'),
    operateur: (OPERATEURS_ORDONNES as readonly string[]).includes(operateur) ? operateur : '',
    statut: (STATUTS_DEPOT as readonly string[]).includes(statut) ? statut : '',
    q: p.get('q') ?? '',
  };
}

const versRequete = (f: FiltresListe): FiltresDepots => ({
  debut: f.debut || undefined,
  fin: f.fin || undefined,
  operateurs: f.operateur ? [f.operateur as Operateur] : undefined,
  statuts: f.statut ? [f.statut as StatutDepot] : undefined,
  texte: f.q || undefined,
});

/** Totaux des dépôts valides de la sélection : global et par opérateur. */
function totaliser(depots: readonly Depot[]) {
  const parOperateur: Record<Operateur, number> = { WU: 0, RIA: 0, MG: 0 };
  let total = 0;
  for (const d of depots) {
    if (d.statut !== 'valide') continue;
    total += d.montantCentimes;
    for (const l of d.repartition) parOperateur[l.operateur] += l.montantCentimes;
  }
  return { total, parOperateur };
}

export function ListeDepots() {
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const filtres = depuisUrl(params);
  const onglet = params.get('onglet');
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  const offset = (page - 1) * TAILLE_PAGE;
  // Revue K (défaut n° 2) : un export à la fois (verrou synchrone, double clic) ; il écrit dans l'audit.
  const actionExport = useActionUnique();
  const enExport = actionExport.cle;

  const cle = JSON.stringify(filtres);
  const tous = useLiveQuery(
    async () => {
      const requete = versRequete(filtres);
      const resultat = await listerDepots(requete, { limite: TOUT });
      // Le filtre « opérateur » cible la répartition : on garde aussi la comparaison sans accents du texte.
      return resultat.elements;
    },
    [cle],
  );

  function changer(modifs: Partial<FiltresListe>, remplacer = false) {
    const suivant = { ...filtres, ...modifs };
    const p = new URLSearchParams();
    if (onglet) p.set('onglet', onglet);
    for (const [k, v] of Object.entries(suivant)) if (v !== '') p.set(k, v);
    setParams(p, { replace: remplacer });
  }
  const [texte, setTexte] = useTexteDiffere(filtres.q, (q) => changer({ q }, true));
  const nombreActifs = Object.values(filtres).filter((v) => v !== '').length;

  function exporter(format: 'csv' | 'pdf') {
    return actionExport.executer(async () => {
      if (!tous) return;
      try {
        const options = { colonnes: colonnesDepots, lignes: tous, nomFichier: 'Dépôts en banque', objet: 'dépôts en banque', filtres };
        if (format === 'csv') await exporterCsv(options);
        else {
          const t = totaliser(tous);
          const totaux = colonnesDepots.map((c) => {
            if (c.entete === 'Date et heure') return 'Total (valides)';
            if (c.entete === 'Montant') return formaterMontant(t.total);
            const op = OPERATEURS_ORDONNES.find((o) => c.entete === `Part ${o}`);
            return op ? formaterMontant(t.parOperateur[op]) : null;
          });
          await exporterPdf({ ...options, titre: 'Dépôts en banque', sousTitre: `${pluriel(tous.length, 'dépôt')}`, totaux, orientation: 'paysage' });
        }
        toast.succes(`Export ${format.toUpperCase()} terminé`);
      } catch (e) {
        toast.erreur(messageErreur(e));
      }
    }, format);
  }

  const totaux = tous ? totaliser(tous) : null;
  const visibles = tous?.slice(offset, offset + TAILLE_PAGE) ?? [];

  return (
    <div className="flex flex-col gap-5">
      <BarreFiltres nombreActifs={nombreActifs} onReinitialiser={() => setParams(onglet ? new URLSearchParams({ onglet }) : new URLSearchParams())}>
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
          libelle="Statut"
          optionVide="Tous les statuts"
          valeur={filtres.statut}
          onChange={(statut) => changer({ statut })}
          options={STATUTS_DEPOT.map((s) => ({ valeur: s, libelle: LIBELLES_STATUT_DEPOT[s] }))}
        />
        <ChampTexte
          className="sm:col-span-2 lg:col-span-4"
          libelle="Référence, banque ou commentaire"
          type="search"
          value={texte}
          onChange={(e) => setTexte(e.target.value)}
          autoComplete="off"
        />
      </BarreFiltres>

      {tous === undefined || totaux === null ? (
        <Squelette lignes={4} libelle="Chargement des dépôts…" />
      ) : (
        <>
          <Carte registre aria-label="Totaux des dépôts">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
              <div className="col-span-2 sm:col-span-1">
                <dt className="text-encre-douce">Total déposé ({pluriel(tous.filter((d) => d.statut === 'valide').length, 'dépôt valide', 'dépôts valides')})</dt>
                <dd>
                  <MontantAffiche centimes={totaux.total} taille="lg" />
                </dd>
              </div>
              {OPERATEURS_ORDONNES.map((o) => (
                <div key={o}>
                  <dt>
                    <BadgeOperateur operateur={o} />
                  </dt>
                  <dd>
                    <MontantAffiche centimes={totaux.parOperateur[o]} />
                  </dd>
                </div>
              ))}
            </dl>
          </Carte>

          <div className="flex flex-wrap justify-end gap-2">
            <Bouton icone={<IconeTelecharger />} disabled={tous.length === 0} chargement={enExport === 'csv'} onClick={() => void exporter('csv')}>
              Exporter en CSV
            </Bouton>
            <Bouton icone={<IconeTelecharger />} disabled={tous.length === 0} chargement={enExport === 'pdf'} onClick={() => void exporter('pdf')}>
              Exporter en PDF
            </Bouton>
          </div>

          <Tableau
            legende="Dépôts en banque"
            lignes={visibles}
            cleLigne={(d) => d.id}
            lienLigne={(d) => chemins.depot(d.id)}
            classeLigne={(d) => (d.statut === 'annule' ? 'opacity-70' : undefined)}
            vide={
              <EtatVide
                icone={<IconeDepot />}
                titre={nombreActifs > 0 ? 'Aucun dépôt ne correspond à ces filtres' : 'Aucun dépôt enregistré pour le moment'}
                message={nombreActifs > 0 ? 'Élargissez la période ou retirez un filtre.' : 'Notez ici l’argent que vous déposez à la banque, pour le comparer à ce que vous deviez déposer.'}
                action={
                  <LienBouton to={chemins.nouveauDepot} variante="principal" icone={<IconePlus />}>
                    Nouveau dépôt
                  </LienBouton>
                }
              />
            }
            colonnes={[
              { cle: 'date', entete: 'Date', rendu: (d) => <span className="chiffres">{formaterDateHeure(d.dateHeure)}</span> },
              {
                cle: 'operateurs',
                entete: 'Opérateurs',
                rendu: (d) => (
                  <span className="flex flex-col gap-0.5">
                    {d.repartition.map((l) => (
                      <span key={l.operateur} className="flex items-center gap-x-2 whitespace-nowrap">
                        <BadgeOperateur operateur={l.operateur} />
                        {d.repartition.length > 1 ? <span className="chiffres text-encre-douce">{formaterMontant(l.montantCentimes, d.devise)}</span> : null}
                      </span>
                    ))}
                  </span>
                ),
              },
              { cle: 'montant', entete: 'Montant', alignement: 'droite', rendu: (d) => <MontantAffiche centimes={d.montantCentimes} devise={d.devise} /> },
              {
                cle: 'banque',
                entete: 'Banque / référence',
                rendu: (d) => {
                  const morceaux = [d.banque, d.reference, d.compteMasque].filter(Boolean);
                  return morceaux.length > 0 ? <span className="break-words">{morceaux.join(' · ')}</span> : <span className="text-encre-douce">—</span>;
                },
              },
              { cle: 'pj', entete: 'Justificatif', masquerSurMobile: true, rendu: (d) => (d.pieceJointeId ? 'Oui' : <span className="text-encre-douce">Non</span>) },
              { cle: 'statut', entete: 'Statut', rendu: (d) => <BadgeStatut entite="depot" statut={d.statut} /> },
            ]}
          />
          <Pagination total={tous.length} offset={offset} limite={TAILLE_PAGE} libelleElements="dépôts" onChange={(o) => {
            const p = new URLSearchParams(params);
            if (o > 0) p.set('page', String(o / TAILLE_PAGE + 1));
            else p.delete('page');
            setParams(p);
          }} />
        </>
      )}
    </div>
  );
}


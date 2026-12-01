/**
 * Journal d'audit (`/audit`) : lecture seule, du plus récent au plus ancien, filtres synchronisés
 * avec l'URL, détail avant / après champ par champ, export CSV.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formaterDateHeure } from '@/domaine/dates';
import { normaliserTexteRecherche } from '@/domaine/texte';
import { pluriel } from '@/domaine/texte';
import { ACTIONS_AUDIT, ENTITES_AUDIT, type AuditEntree } from '@/domaine/types';
import { listerAudit } from '@/donnees/audit';
import { messageErreur } from '@/donnees/erreurs';
import { useDepot, useOperation } from '@/donnees/hooks';
import { exporterCsv } from '@/export/exporter';
import type { ColonneExport } from '@/export/csv';
import { Badge } from '@/ui/Badge';
import { Bouton } from '@/ui/Bouton';
import { ChampTexte, Selecteur } from '@/ui/Champ';
import { EtatVide, Squelette } from '@/ui/Etats';
import { IconeAudit, IconeTelecharger } from '@/ui/icones';
import { BarreFiltres, EnTetePage, Pagination } from '@/ui/Navigation';
import { SelecteurDate } from '@/ui/SelecteurDate';
import { useToast } from '@/ui/Toasts';
import { useTexteDiffere } from '../Recherche/useTexteDiffere';
import { DetailEntreeAudit } from './DiffAudit';
import { filtresDepuisUrl, filtresVersRequete, filtresVersUrl, LIBELLES_ACTION_AUDIT, LIBELLES_ENTITE_AUDIT, type FiltresAuditUrl } from './outils';

const TAILLE_PAGE = 50;
const TOUT = Number.MAX_SAFE_INTEGER;

const colonnesAudit: ColonneExport<AuditEntree>[] = [
  { entete: 'Date et heure', type: 'dateHeure', valeur: (e) => e.horodatage },
  { entete: 'Poste', valeur: (e) => e.poste },
  { entete: 'Action', valeur: (e) => LIBELLES_ACTION_AUDIT[e.action] },
  { entete: 'Entité', valeur: (e) => LIBELLES_ENTITE_AUDIT[e.entite] },
  { entete: 'Identifiant', valeur: (e) => e.entiteId },
  { entete: 'Résumé', valeur: (e) => e.resume },
];

/** Entrées filtrées. Le filtre « poste » est affiné en mémoire (la requête de base ne le connaît pas). */
function useJournal(f: FiltresAuditUrl, offset: number) {
  const cle = JSON.stringify([f, offset]);
  return useLiveQuery(async () => {
    const requete = filtresVersRequete(f);
    if (f.poste === '') return listerAudit(requete, { offset, limite: TAILLE_PAGE });
    const tout = await listerAudit(requete, { limite: TOUT });
    const poste = normaliserTexteRecherche(f.poste);
    const filtrees = tout.elements.filter((e) => normaliserTexteRecherche(e.poste).includes(poste));
    return { elements: filtrees.slice(offset, offset + TAILLE_PAGE), total: filtrees.length, offset, limite: TAILLE_PAGE };
  }, [cle]);
}

function DetailAvecEntite({ entree }: { entree: AuditEntree }) {
  const operation = useOperation(entree.entite === 'operation' ? entree.entiteId : undefined);
  const depot = useDepot(entree.entite === 'depot' ? entree.entiteId : undefined);
  const charge = operation !== undefined && depot !== undefined;
  const existe = entree.entite === 'operation' ? operation !== null : entree.entite === 'depot' ? depot !== null : true;
  if (!charge) return <Squelette lignes={2} />;
  return <DetailEntreeAudit entree={entree} entiteExiste={existe} />;
}

function LigneAudit({ entree }: { entree: AuditEntree }) {
  const [ouvert, setOuvert] = useState(false);
  const idDetail = `detail-${entree.id}`;
  const aDetail = entree.avant !== undefined || entree.apres !== undefined || entree.entiteId !== undefined;
  return (
    <li className="rounded-carte border border-trait bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <time dateTime={entree.horodatage} className="chiffres font-semibold">
          {formaterDateHeure(entree.horodatage)}
        </time>
        <Badge ton="bic">{LIBELLES_ACTION_AUDIT[entree.action]}</Badge>
        <Badge>{LIBELLES_ENTITE_AUDIT[entree.entite]}</Badge>
        <span className="text-encre-douce">Poste : {entree.poste}</span>
      </div>
      <p className="mt-1.5 break-words">{entree.resume}</p>
      {aDetail ? (
        <div className="mt-1">
          <Bouton variante="discret" aria-expanded={ouvert} aria-controls={idDetail} onClick={() => setOuvert((o) => !o)}>
            {ouvert ? 'Masquer le détail' : 'Voir le détail'}
          </Bouton>
          {ouvert ? (
            <div id={idDetail} className="mt-2 border-t border-trait pt-3">
              <DetailAvecEntite entree={entree} />
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

export default function PageAudit() {
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const filtres = filtresDepuisUrl(params);
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  const offset = (page - 1) * TAILLE_PAGE;
  const resultat = useJournal(filtres, offset);
  const [export_, setExport] = useState(false);

  function changer(modifs: Partial<FiltresAuditUrl>) {
    setParams(filtresVersUrl({ ...filtres, ...modifs }), { replace: true });
  }
  const [textePoste, setTextePoste] = useTexteDiffere(filtres.poste, (poste) => changer({ poste }));
  const [texteRecherche, setTexteRecherche] = useTexteDiffere(filtres.q, (q) => changer({ q }));

  const nombreActifs = Object.values(filtres).filter((v) => v !== '').length;

  function allerPage(nouvelOffset: number) {
    const p = filtresVersUrl(filtres);
    if (nouvelOffset > 0) p.set('page', String(nouvelOffset / TAILLE_PAGE + 1));
    setParams(p);
  }

  async function exporter() {
    setExport(true);
    try {
      const requete = filtresVersRequete(filtres);
      const tout = await listerAudit(requete, { limite: TOUT });
      const lignes = filtres.poste === '' ? tout.elements : tout.elements.filter((e) => normaliserTexteRecherche(e.poste).includes(normaliserTexteRecherche(filtres.poste)));
      await exporterCsv({ colonnes: colonnesAudit, lignes, nomFichier: 'Journal d’audit', objet: 'journal d’audit', filtres });
      toast.succes(`Journal exporté (${pluriel(lignes.length, 'entrée')})`);
    } catch (e) {
      toast.erreur(messageErreur(e));
    } finally {
      setExport(false);
    }
  }

  return (
    <>
      <EnTetePage
        titre="Journal d’audit"
        description="Tout ce qui a été créé, modifié, annulé ou exporté, avec le poste et l’heure. Lecture seule."
        actions={
          <Bouton icone={<IconeTelecharger />} onClick={() => void exporter()} chargement={export_} disabled={resultat?.total === 0}>
            Exporter en CSV
          </Bouton>
        }
      />
      <BarreFiltres nombreActifs={nombreActifs} onReinitialiser={() => setParams(new URLSearchParams(), { replace: true })}>
        <SelecteurDate libelle="Du" valeur={filtres.debut} onChange={(debut) => changer({ debut })} />
        <SelecteurDate libelle="Au" valeur={filtres.fin} onChange={(fin) => changer({ fin })} />
        <Selecteur
          libelle="Action"
          optionVide="Toutes les actions"
          valeur={filtres.action}
          onChange={(action) => changer({ action })}
          options={ACTIONS_AUDIT.map((a) => ({ valeur: a, libelle: LIBELLES_ACTION_AUDIT[a] }))}
        />
        <Selecteur
          libelle="Élément"
          optionVide="Tous les éléments"
          valeur={filtres.entite}
          onChange={(entite) => changer({ entite })}
          options={ENTITES_AUDIT.map((e) => ({ valeur: e, libelle: LIBELLES_ENTITE_AUDIT[e] }))}
        />
        <ChampTexte libelle="Poste" value={textePoste} onChange={(e) => setTextePoste(e.target.value)} autoComplete="off" />
        <ChampTexte
          className="sm:col-span-2"
          libelle="Contient le texte"
          type="search"
          value={texteRecherche}
          onChange={(e) => setTexteRecherche(e.target.value)}
          autoComplete="off"
        />
      </BarreFiltres>

      <div className="mt-5 flex flex-col gap-3">
        {resultat === undefined ? (
          <Squelette lignes={5} libelle="Chargement du journal…" />
        ) : resultat.total === 0 ? (
          <EtatVide
            icone={<IconeAudit />}
            titre={nombreActifs > 0 ? 'Aucune entrée ne correspond à ces filtres' : 'Le journal est vide pour le moment'}
            message={nombreActifs > 0 ? 'Élargissez la période ou retirez un filtre.' : 'Chaque action sur vos opérations et dépôts apparaîtra ici.'}
          />
        ) : (
          <>
            <p className="text-encre-douce" aria-live="polite">
              <span className="chiffres font-semibold text-encre">{pluriel(resultat.total, 'entrée')}</span>
            </p>
            <ul className="flex flex-col gap-2" aria-label="Entrées du journal">
              {resultat.elements.map((e) => (
                <LigneAudit key={e.id} entree={e} />
              ))}
            </ul>
            <Pagination total={resultat.total} offset={offset} limite={TAILLE_PAGE} onChange={allerPage} libelleElements="entrées" />
          </>
        )}
      </div>
    </>
  );
}

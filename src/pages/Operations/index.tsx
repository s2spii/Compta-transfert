/**
 * Opérations : liste filtrable (filtres portés par l'URL), totaux de la sélection, actions par ligne
 * et export CSV / PDF de la sélection complète.
 */
import { useCallback, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { chemins } from '@/chemins';
import { aujourdhui, formaterDateHeure, formaterJour } from '@/domaine/dates';
import { LIBELLES_OPERATEUR, LIBELLES_STATUT_OPERATION, LIBELLES_TYPE, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import { parserMontant } from '@/domaine/montants';
import { pluriel } from '@/domaine/texte';
import { STATUTS_OPERATION, TYPES_OPERATION } from '@/domaine/types';
import type { Operation } from '@/domaine/types';
import { messageErreur } from '@/donnees/erreurs';
import { useOperations } from '@/donnees/hooks';
import { listerOperations } from '@/donnees/operations';
import { colonnesOperations, colonnesOperationsPdf } from '@/export/colonnes';
import { exporterCsv, exporterPdf } from '@/export/exporter';
import { ActionsRepliees } from '@/ui/ActionsRepliees';
import { BadgeOperateur, BadgeStatut } from '@/ui/Badge';
import { Bouton, LienBouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { CaseACocher, Selecteur } from '@/ui/Champ';
import { EtatVide, Squelette } from '@/ui/Etats';
import { IconePlus, IconeTelecharger } from '@/ui/icones';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { BarreFiltres, EnTetePage, Pagination } from '@/ui/Navigation';
import { SelecteurDate } from '@/ui/SelecteurDate';
import { Tableau, type ColonneTableau } from '@/ui/Tableau';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { useActionsOperation } from './ActionsOperation';
import { BadgeDoublon } from './BadgeDoublon';
import { ChampTexteUrl } from './ChampTexteUrl';
import { avecParametres, compterFiltresActifs, filtresDepuisUrl, LIMITE_PAGE, montantPourUrl, offsetDepuisUrl } from './filtres';
import { useTotauxOperations } from './totaux';

const OPTIONS_TYPE = TYPES_OPERATION.map((t) => ({ valeur: t, libelle: LIBELLES_TYPE[t] }));
const OPTIONS_STATUT = STATUTS_OPERATION.map((s) => ({ valeur: s, libelle: LIBELLES_STATUT_OPERATION[s] }));

function texteMontantUrl(params: URLSearchParams, cle: string): string {
  return params.get(cle) ?? '';
}

export default function PageOperations() {
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const filtres = useMemo(() => filtresDepuisUrl(params), [params]);
  const offset = offsetDepuisUrl(params);
  const page = useOperations(filtres, { offset, limite: LIMITE_PAGE });
  // Totaux après la liste : ils exigent tout l'historique, la liste seulement une page (par index).
  const totaux = useTotauxOperations(filtres, page !== undefined);
  const actions = useActionsOperation();
  // Revue K (défaut n° 2) : un export à la fois (verrou synchrone, double clic) ; il écrit dans l'audit.
  const actionExport = useActionUnique();
  const export_ = actionExport.cle;

  const modifier = useCallback(
    (modifs: Parameters<typeof avecParametres>[1]) => setParams((p) => avecParametres(p, modifs), { replace: true }),
    [setParams],
  );
  const validerMontant = useCallback(
    (cle: 'min' | 'max') => (texte: string) => {
      const r = texte.trim() === '' ? null : parserMontant(texte);
      modifier({ [cle]: r?.ok && r.centimes >= 0 ? montantPourUrl(r.centimes) : null });
    },
    [modifier],
  );
  const validerTexte = useCallback((texte: string) => modifier({ q: texte.trim() || null }), [modifier]);

  const nombreActifs = compterFiltresActifs(filtres);
  const operateursChoisis = filtres.operateurs ?? [];

  function basculerOperateur(op: (typeof OPERATEURS_ORDONNES)[number], coche: boolean) {
    const suivants = coche ? [...operateursChoisis, op] : operateursChoisis.filter((o) => o !== op);
    modifier({ operateur: suivants });
  }

  function exporter(format: 'csv' | 'pdf') {
    return actionExport.executer(async () => {
      try {
        const tout = await listerOperations(filtres, { limite: Number.MAX_SAFE_INTEGER });
        const base = { lignes: tout.elements, nomFichier: 'Opérations', objet: 'opérations filtrées', filtres };
        if (format === 'csv') await exporterCsv({ ...base, colonnes: colonnesOperations });
        else
          await exporterPdf({
            ...base,
            colonnes: colonnesOperationsPdf,
            titre: 'Opérations',
            sousTitre: `${pluriel(tout.total, 'opération')} — édité le ${formaterJour(aujourdhui(), 'long')}`,
            orientation: 'portrait',
          });
        toast.succes(format === 'csv' ? 'Export CSV téléchargé' : 'Export PDF téléchargé');
      } catch (e) {
        toast.erreur(messageErreur(e));
      }
    }, format);
  }

  const colonnes: ColonneTableau<Operation>[] = [
    { cle: 'date', entete: 'Date et heure', rendu: (o) => <span className="chiffres whitespace-nowrap">{formaterDateHeure(o.dateHeure)}</span> },
    { cle: 'operateur', entete: 'Opérateur', rendu: (o) => <BadgeOperateur operateur={o.operateur} format="long" /> },
    { cle: 'type', entete: 'Type', rendu: (o) => LIBELLES_TYPE[o.type] },
    {
      cle: 'montant',
      entete: 'Montant',
      alignement: 'droite',
      rendu: (o) => <MontantAffiche centimes={o.type === 'ENVOI' ? o.montantCentimes : -o.montantCentimes} devise={o.devise} signe="toujours" ton="neutre" />,
    },
    {
      cle: 'statut',
      entete: 'Statut',
      rendu: (o) => (
        <span className="flex flex-wrap gap-1">
          <BadgeStatut entite="operation" statut={o.statut} />
          {o.supprimeLe ? <span className="rounded-full bg-critique-fond px-2 text-sm text-critique">Supprimée</span> : null}
          {o.doublonPotentielDe ? <BadgeDoublon id={o.doublonPotentielDe} /> : null}
        </span>
      ),
    },
    { cle: 'ref', entete: 'MTCN / réf.', masquerSurMobile: true, rendu: (o) => <span className="chiffres whitespace-nowrap">{o.mtcn ?? o.reference ?? '—'}</span> },
    {
      cle: 'actions',
      entete: <span className="sr-only">Actions</span>,
      alignement: 'droite',
      rendu: (o) => (
        <span className="flex flex-wrap justify-end gap-x-0 gap-y-1">
          {o.supprimeLe ? (
            <Bouton
              variante="discret"
              onClick={() => void actions.restaurer(o)}
              chargement={actions.idEnCours === o.id}
              disabled={actions.enCours}
              aria-label={`Restaurer l’opération du ${formaterDateHeure(o.dateHeure)}`}
            >
              Restaurer
            </Bouton>
          ) : (
            <>
              {o.statut === 'brouillon' ? (
                <Bouton
                  variante="discret"
                  onClick={() => void actions.valider(o)}
                  chargement={actions.idEnCours === o.id}
                  disabled={actions.enCours}
                  aria-label={`Valider l’opération du ${formaterDateHeure(o.dateHeure)}`}
                >
                  Valider
                </Bouton>
              ) : null}
              {o.statut !== 'annulee' ? (
                <Bouton variante="discret" onClick={() => actions.demanderAnnulation(o)} aria-label={`Annuler l’opération du ${formaterDateHeure(o.dateHeure)}`}>
                  Annuler
                </Bouton>
              ) : null}
              <Bouton variante="discret" onClick={() => actions.demanderSuppression(o)} aria-label={`Supprimer l’opération du ${formaterDateHeure(o.dateHeure)}`}>
                Supprimer
              </Bouton>
            </>
          )}
        </span>
      ),
    },
  ];

  /**
   * Mobile : une ligne dense par opération (date, opérateur, type, montant, statut) menant au
   * détail ; les actions sont repliées derrière « ⋯ » (une page entière reste lisible).
   */
  const actionsLigne = colonnes.find((c) => c.cle === 'actions');
  const ligneMobile = (o: Operation) => (
    <>
      <Link to={chemins.operation(o.id)} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-bouton py-1">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="chiffres font-semibold text-bic">{formaterDateHeure(o.dateHeure)}</span>
          <span className="flex flex-wrap items-center gap-x-2 text-sm">
            <BadgeOperateur operateur={o.operateur} format="long" />
            <span className="text-encre-douce">{LIBELLES_TYPE[o.type]}</span>
          </span>
        </span>
        <span className="flex flex-col items-end gap-0.5 text-right">
          <MontantAffiche centimes={o.type === 'ENVOI' ? o.montantCentimes : -o.montantCentimes} devise={o.devise} signe="toujours" ton="neutre" />
          <span className="flex flex-wrap justify-end gap-1">
            <BadgeStatut entite="operation" statut={o.statut} />
            {o.supprimeLe ? <span className="rounded-full bg-critique-fond px-2 text-sm text-critique">Supprimée</span> : null}
            {o.doublonPotentielDe ? <BadgeDoublon id={o.doublonPotentielDe} lien={false} /> : null}
          </span>
        </span>
      </Link>
      {actionsLigne ? <ActionsRepliees libelle={`Actions : opération du ${formaterDateHeure(o.dateHeure)}`}>{actionsLigne.rendu(o)}</ActionsRepliees> : null}
    </>
  );

  return (
    <>
      <EnTetePage
        titre="Opérations"
        description="Tous les envois et réceptions, filtrables et exportables."
        actions={
          <LienBouton to={chemins.nouvelleOperation} variante="principal" icone={<IconePlus />}>
            Nouvelle opération
          </LienBouton>
        }
      />

      <div className="flex flex-col gap-4">
        <BarreFiltres nombreActifs={nombreActifs} onReinitialiser={() => setParams({}, { replace: true })}>
          <SelecteurDate libelle="Du" valeur={filtres.debut ?? ''} onChange={(j) => modifier({ debut: j || null })} {...(filtres.fin ? { max: filtres.fin } : {})} />
          <SelecteurDate libelle="Au" valeur={filtres.fin ?? ''} onChange={(j) => modifier({ fin: j || null })} {...(filtres.debut ? { min: filtres.debut } : {})} />
          <Selecteur libelle="Type" options={OPTIONS_TYPE} valeur={filtres.types?.[0] ?? ''} optionVide="Tous les types" onChange={(v) => modifier({ type: v || null })} />
          <Selecteur libelle="Statut" options={OPTIONS_STATUT} valeur={filtres.statuts?.[0] ?? ''} optionVide="Tous les statuts" onChange={(v) => modifier({ statut: v || null })} />
          <fieldset className="sm:col-span-2">
            <legend className="mb-1 font-semibold">Opérateurs</legend>
            <div className="flex flex-wrap gap-x-5">
              {OPERATEURS_ORDONNES.map((op) => (
                <CaseACocher key={op} libelle={LIBELLES_OPERATEUR[op]} coche={operateursChoisis.includes(op)} onChange={(c) => basculerOperateur(op, c)} />
              ))}
            </div>
          </fieldset>
          <ChampTexteUrl libelle="Montant minimum" valeurUrl={texteMontantUrl(params, 'min')} onValider={validerMontant('min')} inputMode="decimal" autoComplete="off" placeholder="0,00…" />
          <ChampTexteUrl libelle="Montant maximum" valeurUrl={texteMontantUrl(params, 'max')} onValider={validerMontant('max')} inputMode="decimal" autoComplete="off" placeholder="1 000,00…" />
          <ChampTexteUrl
            libelle="Recherche"
            valeurUrl={params.get('q') ?? ''}
            onValider={validerTexte}
            type="search"
            autoComplete="off"
            spellCheck={false}
            placeholder="Référence, MTCN, client, commentaire…"
            className="sm:col-span-2"
          />
          <CaseACocher
            libelle="Inclure les opérations supprimées"
            coche={filtres.supprimees === 'inclure'}
            onChange={(c) => modifier({ corbeille: c ? 'inclure' : null })}
            className="sm:col-span-2"
          />
        </BarreFiltres>

        <Carte titre="Totaux de la sélection" niveauTitre={2} registre>
          {totaux ? (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 pc:grid-cols-4">
              <Total libelle="Opérations" valeur={<span className="chiffres text-montant font-bold">{totaux.nombre}</span>} />
              <Total libelle="Envois" valeur={<MontantAffiche centimes={totaux.envoisCentimes} ton="neutre" />} />
              <Total libelle="Réceptions" valeur={<MontantAffiche centimes={totaux.receptionsCentimes} ton="neutre" />} />
              <Total libelle="Impact net sur la balance" valeur={<MontantAffiche centimes={totaux.impactNetCentimes} signe="toujours" />} />
            </dl>
          ) : (
            <Squelette lignes={1} />
          )}
          <p className="mt-3 text-sm text-encre-douce">Les montants ne comptent que les opérations validées (sans les brouillons, annulées et supprimées).</p>
        </Carte>

        <div className="flex flex-wrap justify-end gap-2">
          <Bouton icone={<IconeTelecharger />} onClick={() => void exporter('csv')} chargement={export_ === 'csv'} disabled={!page || page.total === 0}>
            Exporter en CSV
          </Bouton>
          <Bouton icone={<IconeTelecharger />} onClick={() => void exporter('pdf')} chargement={export_ === 'pdf'} disabled={!page || page.total === 0}>
            Exporter en PDF
          </Bouton>
        </div>

        {!page ? (
          <Squelette lignes={6} />
        ) : (
          <>
            <Tableau
              colonnes={colonnes}
              lignes={page.elements}
              cleLigne={(o) => o.id}
              legende="Liste des opérations"
              lienLigne={(o) => chemins.operation(o.id)}
              ligneMobile={ligneMobile}
              classeLigne={(o) => (o.statut === 'annulee' || o.supprimeLe ? 'opacity-70' : undefined)}
              vide={
                <EtatVide
                  titre={nombreActifs > 0 ? 'Aucune opération ne correspond à ces filtres' : 'Aucune opération pour le moment'}
                  message={nombreActifs > 0 ? 'Élargissez la période ou retirez un filtre.' : 'Enregistrez votre première opération en quelques secondes.'}
                  action={
                    nombreActifs > 0 ? (
                      <Bouton onClick={() => setParams({}, { replace: true })}>Réinitialiser les filtres</Bouton>
                    ) : (
                      <LienBouton to={chemins.nouvelleOperation} variante="principal">
                        Nouvelle opération
                      </LienBouton>
                    )
                  }
                />
              }
            />
            <Pagination total={page.total} offset={offset} limite={LIMITE_PAGE} libelleElements="opérations" onChange={(o) => modifier({ offset: o > 0 ? String(o) : null })} />
          </>
        )}
      </div>
      {actions.dialogues}
    </>
  );
}

function Total({ libelle, valeur }: { libelle: string; valeur: React.ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-encre-douce">{libelle}</dt>
      <dd>{valeur}</dd>
    </div>
  );
}

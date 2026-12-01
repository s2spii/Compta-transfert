/**
 * Étape 4 : vérification ligne par ligne (statut, messages, corrections proposées), filtres par
 * statut, doublons certains et transactions annulées à importer quand même, règles activables,
 * puis import en brouillon. Un problème général (fichier illisible, réglage manquant) bloque l'import.
 */
import { useState } from 'react';
import { formaterDateHeure } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_STATUT_IMPORT, LIBELLES_TYPE } from '@/domaine/operateurs';
import { pluriel } from '@/domaine/texte';
import { LIBELLES_STATUT_LIGNE, type LigneAnalysee, type StatutLigneAnalyse } from '@/import-csv/analyse';
import { lotsActifs } from '@/import-csv/importeur';
import type { LigneConvertie } from '@/import-csv/types';
import { REGLES, reglesActives } from '@/import-csv/validation/regles';
import { Badge, BadgeOperateur, type TonBadge } from '@/ui/Badge';
import { Bouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { CaseACocher } from '@/ui/Champ';
import { Onglets, Pagination } from '@/ui/Navigation';
import { Tableau, type ColonneTableau } from '@/ui/Tableau';
import { formaterNombre } from '../outils';
import { Bandeau } from './Elements';
import type { ActionsAssistant, EtatAssistant } from './useAssistantImport';

type Filtre = 'toutes' | StatutLigneAnalyse;
const LIMITE = 50;

export const TONS_STATUT_LIGNE: Record<StatutLigneAnalyse, TonBadge> = {
  ok: 'succes',
  avertissement: 'attention',
  erreur: 'critique',
  doublon: 'bic',
  ignoree: 'neutre',
};

/** Libellés des corrections groupées, par code de règle. */
const CORRECTIONS_GROUPEES: Record<string, string> = {
  montant_positif: 'Lire les montants négatifs comme des réceptions',
  date_future: 'Inverser jour et mois des dates futures',
  frais_valides: 'Retenir les frais et commissions sans leur signe',
  texte_trop_long: 'Tronquer les textes trop longs',
};

interface GroupeCorrection {
  code: string;
  libelle: string;
  corrections: Record<number, Partial<LigneConvertie>>;
  nombre: number;
}

function groupesCorrections(lignes: readonly LigneAnalysee[]): GroupeCorrection[] {
  const groupes = new Map<string, GroupeCorrection>();
  for (const l of lignes) {
    for (const p of l.problemes) {
      const modifs = p.correction?.modifications;
      if (!modifs || p.niveau !== 'erreur') continue;
      const g = groupes.get(p.code) ?? { code: p.code, libelle: CORRECTIONS_GROUPEES[p.code] ?? p.correction!.libelle, corrections: {}, nombre: 0 };
      g.corrections[l.numero] = { ...g.corrections[l.numero], ...modifs };
      g.nombre = Object.keys(g.corrections).length;
      groupes.set(p.code, g);
    }
  }
  return [...groupes.values()].filter((g) => g.nombre > 1);
}

export interface ProprietesEtapeVerification {
  etat: EtatAssistant;
  actions: ActionsAssistant;
}

export function EtapeVerification({ etat, actions }: ProprietesEtapeVerification) {
  const [filtre, setFiltre] = useState<Filtre>('toutes');
  const [offset, setOffset] = useState(0);
  const { analyse } = etat;
  const occupe = etat.travail !== null;

  if (!analyse) {
    return (
      <Carte titre="4. Vérification des lignes">
        <div className="flex flex-col items-start gap-3">
          <p>Les réglages ont changé : relancez la vérification.</p>
          <Bouton variante="principal" onClick={() => void actions.verifier()} disabled={occupe}>
            Vérifier les lignes
          </Bouton>
        </div>
      </Carte>
    );
  }

  const { resume } = analyse;
  const lignes = filtre === 'toutes' ? analyse.lignes : analyse.lignes.filter((l) => l.statut === filtre);
  const page = lignes.slice(offset, offset + LIMITE);
  const deja = lotsActifs(etat.verification?.lotsExistants ?? []);
  const bloqueParReimport = deja.length > 0 && !etat.autoriserReimport;
  const groupes = groupesCorrections(analyse.lignes);
  const actives = new Set(reglesActives(etat.activation).map((r) => r.code));
  const forcees = new Set(etat.forcerLignes);

  const changerFiltre = (f: Filtre) => {
    setFiltre(f);
    setOffset(0);
  };

  const colonnes: ColonneTableau<LigneAnalysee>[] = [
    { cle: 'numero', entete: 'Ligne', rendu: (l) => <span className="chiffres">{l.numero}</span>, classe: 'w-16', masquerSurMobile: true },
    {
      cle: 'statut',
      entete: 'Statut',
      masquerSurMobile: true,
      rendu: (l) => <Badge ton={TONS_STATUT_LIGNE[l.statut]}>{LIBELLES_STATUT_LIGNE[l.statut]}</Badge>,
    },
    {
      cle: 'date',
      entete: 'Date',
      rendu: (l) => <span className="chiffres whitespace-nowrap">{l.convertie.dateHeure ? formaterDateHeure(l.convertie.dateHeure) : '—'}</span>,
    },
    { cle: 'operateur', entete: 'Opérateur', rendu: (l) => (l.convertie.operateur ? <BadgeOperateur operateur={l.convertie.operateur} /> : '—') },
    { cle: 'type', entete: 'Type', rendu: (l) => (l.convertie.type ? LIBELLES_TYPE[l.convertie.type] : '—') },
    {
      cle: 'montant',
      entete: 'Montant',
      alignement: 'droite',
      rendu: (l) => (
        <span className="chiffres whitespace-nowrap">
          {l.convertie.montantCentimes !== undefined ? formaterMontant(l.convertie.montantCentimes, l.convertie.devise && !l.erreurs.devise ? l.convertie.devise : 'EUR') : '—'}
        </span>
      ),
    },
    {
      cle: 'details',
      entete: 'Détails',
      classe: 'min-w-64',
      rendu: (l) => <DetailsLigne ligne={l} forcee={forcees.has(l.numero)} occupe={occupe} actions={actions} />,
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      {etat.avis ? (
        <Bandeau ton="info" role="status" onFermer={actions.fermerAvis}>
          {etat.avis}
        </Bandeau>
      ) : null}
      {analyse.problemesGeneraux.length > 0 ? (
        <Bandeau ton="critique" titre="Import impossible pour l’instant" role="alert">
          <ul className="list-disc pl-5">
            {analyse.problemesGeneraux.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Bandeau>
      ) : null}

      {deja.length > 0 ? (
        <Bandeau ton="attention" titre="Ce fichier a déjà été importé">
          <p>
            Dernier import le {formaterDateHeure(deja[0]!.importeLe)} ({LIBELLES_STATUT_IMPORT[deja[0]!.statut].toLowerCase()}). L’importer de nouveau risque de
            créer des doublons.
          </p>
          <CaseACocher libelle="Je veux importer ce fichier à nouveau" coche={etat.autoriserReimport} onChange={actions.autoriserReimport} />
        </Bandeau>
      ) : null}

      <Carte titre="4. Vérifiez les lignes">
        <div className="flex flex-col gap-4">
          <p aria-live="polite">
            <strong className="chiffres">{formaterNombre(resume.aImporter)}</strong> ligne{resume.aImporter > 1 ? 's' : ''} sur{' '}
            <span className="chiffres">{formaterNombre(resume.total)}</span> {resume.aImporter > 1 ? 'seront importées' : 'sera importée'} en brouillon.
            {resume.doublonsProbables + resume.forcees > 0
              ? ` Dont ${pluriel(resume.doublonsProbables + resume.forcees, 'doublon possible', 'doublons possibles')} : ${resume.doublonsProbables + resume.forcees > 1 ? 'ils resteront' : 'il restera'} en brouillon à la validation du lot, à vérifier un par un.`
              : ''}
          </p>

          {groupes.length > 0 ? (
            <div className="flex flex-col gap-2 rounded-champ border border-trait bg-surface-2/50 p-3">
              <p className="font-semibold">Corrections proposées pour plusieurs lignes</p>
              <div className="flex flex-wrap gap-2">
                {groupes.map((g) => (
                  <Bouton key={g.code} onClick={() => void actions.appliquerCorrections(g.corrections)} disabled={occupe}>
                    {g.libelle} ({g.nombre})
                  </Bouton>
                ))}
              </div>
            </div>
          ) : null}

          <Onglets<Filtre>
            libelle="Filtrer les lignes par statut"
            actif={filtre}
            onChange={changerFiltre}
            onglets={[
              { id: 'toutes', libelle: 'Toutes', compteur: resume.total },
              { id: 'ok', libelle: 'Prêtes', compteur: resume.ok },
              { id: 'avertissement', libelle: 'À vérifier', compteur: resume.avertissements },
              { id: 'erreur', libelle: 'Erreurs', compteur: resume.erreurs },
              { id: 'doublon', libelle: 'Doublons', compteur: resume.doublons },
              { id: 'ignoree', libelle: 'Ignorées', compteur: resume.ignorees },
            ]}
          >
            <div className="flex flex-col gap-3">
              <Tableau
                colonnes={colonnes}
                lignes={page}
                cleLigne={(l) => String(l.numero)}
                legende="Lignes du fichier et résultat de la vérification"
                titreCarte={(l) => (
                  <span className="flex items-center justify-between gap-2">
                    <span>
                      Ligne <span className="chiffres">{l.numero}</span>
                    </span>
                    <Badge ton={TONS_STATUT_LIGNE[l.statut]}>{LIBELLES_STATUT_LIGNE[l.statut]}</Badge>
                  </span>
                )}
                vide={<p className="py-4 text-encre-douce">Aucune ligne dans cette catégorie.</p>}
              />
              <Pagination total={lignes.length} offset={offset} limite={LIMITE} onChange={setOffset} libelleElements="lignes" />
            </div>
          </Onglets>

          <details className="rounded-champ border border-trait px-3 py-2">
            <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Règles de vérification</summary>
            <div className="flex flex-col pb-2">
              <p className="mb-1 text-sm text-encre-douce">Les contrôles indispensables (date, montant, type, opérateur, journée clôturée…) restent toujours actifs.</p>
              {REGLES.filter((r) => r.desactivable).map((r) => (
                <div key={r.code}>
                  <CaseACocher
                    libelle={`${r.libelle} (${r.niveau === 'erreur' ? 'erreur' : 'avertissement'})`}
                    coche={actives.has(r.code)}
                    disabled={occupe}
                    onChange={(active) => void actions.modifierActivation(r.code, active)}
                  />
                  {!actives.has(r.code) && r.avertissementDesactivation ? (
                    <p className="mb-2 ml-8 text-sm font-semibold text-attention" role="status">
                      {r.avertissementDesactivation}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          </details>
        </div>
      </Carte>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Bouton onClick={() => actions.allerA('colonnes')}>Retour aux colonnes</Bouton>
        <div className="flex flex-col items-end gap-1">
          <Bouton
            variante="principal"
            taille="grand"
            onClick={() => void actions.importer()}
            disabled={occupe || resume.aImporter === 0 || bloqueParReimport || analyse.problemesGeneraux.length > 0}
          >
            Importer {formaterNombre(resume.aImporter)} opération{resume.aImporter > 1 ? 's' : ''} en brouillon
          </Bouton>
          <p className="text-sm text-encre-douce">Rien ne compte dans les balances avant votre validation.</p>
        </div>
      </div>
    </div>
  );
}

function DetailsLigne({ ligne, forcee, occupe, actions }: { ligne: LigneAnalysee; forcee: boolean; occupe: boolean; actions: ActionsAssistant }) {
  // « Importer quand même » : doublon certain, ou transaction annulée (ignorée par défaut).
  const forcable = ligne.doublon?.niveau === 'fort' || ligne.problemes.some((p) => p.code === 'transaction_annulee');
  if (ligne.problemes.length === 0 && !ligne.corrigee) return <span className="text-encre-douce">—</span>;
  return (
    <div className="flex flex-col gap-1.5 text-left text-sm">
      <ul className="flex flex-col gap-1">
        {ligne.problemes.map((p, i) => (
          <li key={`${p.code}-${i}`} className={p.niveau === 'erreur' ? 'font-semibold text-critique' : ''}>
            {p.message}
            {p.correction ? (
              <span className="mt-0.5 flex flex-wrap items-center gap-x-2 font-normal text-encre-douce">
                {p.correction.libelle}
                {p.correction.modifications ? (
                  <Bouton
                    variante="discret"
                    className="min-h-11 px-2"
                    disabled={occupe}
                    onClick={() => void actions.appliquerCorrections({ [ligne.numero]: p.correction!.modifications! })}
                    aria-label={`Appliquer la correction à la ligne ${ligne.numero}`}
                  >
                    Appliquer
                  </Bouton>
                ) : null}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {ligne.corrigee ? (
        <p className="flex flex-wrap items-center gap-x-2 text-succes">
          Correction appliquée.
          <Bouton variante="discret" className="min-h-11 px-2" disabled={occupe} onClick={() => void actions.retirerCorrection(ligne.numero)}>
            Annuler la correction
          </Bouton>
        </p>
      ) : null}
      {forcable ? (
        <CaseACocher libelle="Importer quand même" coche={forcee} disabled={occupe} onChange={() => void actions.basculerForcage(ligne.numero)} />
      ) : null}
    </div>
  );
}

/**
 * Étape 3 : où trouver chaque information (mapping), comment lire les valeurs (format de date,
 * séparateur décimal, correspondance des types et des opérateurs), et enregistrement en profil.
 */
import { useMemo, useState } from 'react';
import { formaterDateHeure, formaterJour, jourLocal } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_OPERATEUR, LIBELLES_TYPE, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import { OPERATEURS, TYPES_OPERATION, type ChampImport, type Operateur, type TypeOperation } from '@/domaine/types';
import { problemesConfiguration } from '@/import-csv/analyse';
import { convertirValeurs, lireMontant, reconnaitreOperateur, reconnaitreType } from '@/import-csv/conversion';
import { FORMATS_DATE_COURANTS, formatDateLisible, parserDateImport, suggererFormatDate, type AmbiguiteDate } from '@/import-csv/dates';
import { CHAMPS_FACULTATIFS, LIBELLES_CHAMPS_IMPORT } from '@/import-csv/libelles';
import { extraireValeurs, normaliserCle, type IndicesMapping } from '@/import-csv/mapping';
import { valeursDistinctes } from '@/import-csv/preparation';
import { deduireSeparateursDecimaux, estMontantAmbigu } from '@/import-csv/separateurDecimal';
import type { ConfigurationImport } from '@/import-csv/types';
import { Bouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { CaseACocher, ChampTexte, Selecteur } from '@/ui/Champ';
import { BadgeOperateur } from '@/ui/Badge';
import { IconeChevronDroite } from '@/ui/icones';
import { abreger, formaterNombre } from '../outils';
import { Bandeau } from './Elements';
import { EnregistrerProfil } from './EnregistrerProfil';
import { formatDateAPreciser, type ActionsAssistant, type EtatAssistant } from './useAssistantImport';

const AUTRE_FORMAT = '__autre__';
const LIGNES_EXEMPLE = 30;

interface ContexteColonnes {
  entetes: readonly string[];
  exemples: readonly string[];
  indices: IndicesMapping;
  onChange: (champ: ChampImport, index: number | undefined) => void;
}

function SelecteurColonne({ champ, contexte, libelle, aide, obligatoire }: { champ: ChampImport; contexte: ContexteColonnes; libelle?: string; aide?: string; obligatoire?: boolean }) {
  const index = contexte.indices[champ];
  return (
    <Selecteur
      libelle={libelle ?? LIBELLES_CHAMPS_IMPORT[champ]}
      obligatoire={obligatoire ?? false}
      valeur={index === undefined ? '' : String(index)}
      optionVide="— Aucune colonne —"
      onChange={(v) => contexte.onChange(champ, v === '' ? undefined : Number(v))}
      options={contexte.entetes.map((e, i) => ({
        valeur: String(i),
        libelle: contexte.exemples[i] ? `${e} — ex. « ${contexte.exemples[i]} »` : e,
      }))}
      {...(aide ? { aide } : {})}
    />
  );
}

/** Ajoute `valeur` à la liste `cible` (et la retire des autres), sans tenir compte de la casse. */
function reclasser<K extends string>(listes: Partial<Record<K, string[]>>, cles: readonly K[], valeur: string, cible: K | ''): Partial<Record<K, string[]>> {
  const cle = normaliserCle(valeur);
  const resultat: Partial<Record<K, string[]>> = {};
  for (const k of cles) {
    const liste = (listes[k] ?? []).filter((v) => normaliserCle(v) !== cle);
    if (k === cible) liste.push(valeur);
    resultat[k] = liste;
  }
  return resultat;
}

export interface ProprietesEtapeColonnes {
  etat: EtatAssistant;
  actions: ActionsAssistant;
}

export function EtapeColonnes({ etat, actions }: ProprietesEtapeColonnes) {
  const { lecture, configuration, indices } = etat;
  const [modeDate, setModeDate] = useState<'une' | 'deux'>(() => (indices.date !== undefined && indices.dateHeure === undefined ? 'deux' : 'une'));
  const [modeOperateur, setModeOperateur] = useState<'fixe' | 'colonne'>(() =>
    configuration?.operateur === null && indices.operateur !== undefined ? 'colonne' : 'fixe',
  );
  const [formatLibre, setFormatLibre] = useState(false);
  const [enregistrement, setEnregistrement] = useState(false);
  const valeursType = useMemo(() => (lecture && indices.type !== undefined ? valeursDistinctes(lecture.tableau, indices.type) : []), [lecture, indices.type]);
  const valeursOperateur = useMemo(
    () => (lecture && indices.operateur !== undefined ? valeursDistinctes(lecture.tableau, indices.operateur) : []),
    [lecture, indices.operateur],
  );
  // Séparateur décimal « automatique » : déduit de TOUTE la colonne, comme à l'import (revue #4).
  const separateurAuto = configuration?.separateurDecimal === 'auto';
  const separateursDecimaux = useMemo(
    () => (lecture && separateurAuto ? deduireSeparateursDecimaux(lecture.tableau.lignes.map((l) => l.cellules), indices) : {}),
    [lecture, indices, separateurAuto],
  );
  // Dates lisibles en jour/mois ET en mois/jour, sans profil : à préciser (revue #18).
  const { formatDateConfirme } = etat;
  const ambiguiteDate = useMemo(() => formatDateAPreciser({ formatDateConfirme, lecture, indices }), [formatDateConfirme, lecture, indices]);
  if (!lecture || !configuration) return null;

  const { tableau } = lecture;
  const premieres = tableau.lignes.slice(0, LIGNES_EXEMPLE);
  const exemples = tableau.entetes.map((_, i) => abreger(premieres.find((l) => (l.cellules[i] ?? '').trim() !== '')?.cellules[i] ?? ''));
  const contexte: ContexteColonnes = { entetes: tableau.entetes, exemples, indices, onChange: actions.modifierIndice };
  const modifier = (modifs: Partial<ConfigurationImport>) => actions.modifierConfiguration(modifs);
  const problemes = [
    ...problemesConfiguration(configuration, indices),
    ...(ambiguiteDate ? ['Précisez si les dates sont écrites jour/mois ou mois/jour (« Lecture des dates »).'] : []),
  ];

  // Date : exemple lu avec le format courant.
  const colonneDate = indices.dateHeure ?? indices.date;
  const valeursDate = colonneDate === undefined ? [] : premieres.map((l) => l.cellules[colonneDate] ?? '').filter((v) => v.trim() !== '');
  // Première ligne datée, convertie comme à l'import (heure éventuellement dans une autre colonne).
  const ligneDatee = colonneDate === undefined ? undefined : premieres.find((l) => (l.cellules[colonneDate] ?? '').trim() !== '');
  const exempleDate = ligneDatee
    ? [ligneDatee.cellules[colonneDate!], indices.dateHeure === undefined && indices.heure !== undefined ? ligneDatee.cellules[indices.heure] : undefined]
        .filter((v) => v !== undefined && v.trim() !== '')
        .join(' ')
    : undefined;
  const dateLue = ligneDatee
    ? (convertirValeurs(extraireValeurs(ligneDatee.cellules, indices, configuration.valeursParDefaut), configuration, { separateursDecimaux }).convertie.dateHeure ?? null)
    : null;
  const formatSuggere = suggererFormatDate(valeursDate);
  const formatConnu = FORMATS_DATE_COURANTS.includes(configuration.formatDate);
  const valeurFormat = formatLibre || !formatConnu ? AUTRE_FORMAT : configuration.formatDate;

  // Montant : exemple lu avec le séparateur décimal courant.
  const valeursMontant = indices.montant === undefined ? [] : tableau.lignes.map((l) => (l.cellules[indices.montant!] ?? '').trim()).filter(Boolean);
  const separateurDeduit = separateursDecimaux.montant ?? null;
  // Exemple : de préférence une valeur ambiguë (« 1,500 »), pour montrer comment elle sera lue.
  const exempleMontant = valeursMontant.find(estMontantAmbigu) ?? valeursMontant[0];
  const montantLu = exempleMontant ? lireMontant(exempleMontant, 'montant', configuration, separateursDecimaux) : null;
  const libelleAuto =
    !separateurAuto || indices.montant === undefined
      ? 'Automatique'
      : separateurDeduit
        ? `Automatique (${separateurDeduit === ',' ? 'virgule' : 'point'}, d’après les montants du fichier)`
        : valeursMontant.some(estMontantAmbigu)
          ? 'Automatique (indéterminé : à préciser)'
          : 'Automatique';


  const changerModeDate = (mode: 'une' | 'deux') => {
    setModeDate(mode);
    if (mode === 'deux' && indices.dateHeure !== undefined) {
      actions.modifierIndice('date', indices.dateHeure);
      actions.modifierIndice('dateHeure', undefined);
    } else if (mode === 'une' && indices.dateHeure === undefined) {
      actions.modifierIndice('dateHeure', indices.date);
      actions.modifierIndice('date', undefined);
      actions.modifierIndice('heure', undefined);
    }
  };

  const changerModeOperateur = (mode: 'fixe' | 'colonne') => {
    setModeOperateur(mode);
    if (mode === 'colonne') modifier({ operateur: null });
    else actions.modifierIndice('operateur', undefined);
  };

  // Aperçu de la conversion des premières lignes (mêmes règles qu'à l'import).
  const apercu = premieres.slice(0, 5).map((l) => ({
    numero: l.numero,
    ...convertirValeurs(extraireValeurs(l.cellules, indices, configuration.valeursParDefaut), configuration, { separateursDecimaux }),
  }));

  return (
    <div className="flex flex-col gap-4">
      {etat.avis ? (
        <Bandeau ton="info" role="status" onFermer={actions.fermerAvis}>
          {etat.avis}
        </Bandeau>
      ) : null}
      {etat.introuvables.length > 0 ? (
        <Bandeau ton="info" titre="Colonnes du profil absentes de ce fichier">
          {etat.introuvables.map((i) => `${LIBELLES_CHAMPS_IMPORT[i.champ]} (« ${String(i.colonne)} »)`).join(', ')}. Choisissez-les ci-dessous si le fichier les
          contient sous un autre nom.
        </Bandeau>
      ) : null}

      <Carte titre="3. Où se trouve chaque information ?">
        <div className="flex flex-col gap-5">
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 font-bold">Date de l’opération</legend>
            <div className="flex flex-wrap gap-x-6">
              <CaseRadio nom="mode-date" libelle="Date et heure dans une seule colonne" coche={modeDate === 'une'} onChoisir={() => changerModeDate('une')} />
              <CaseRadio nom="mode-date" libelle="Date et heure dans deux colonnes" coche={modeDate === 'deux'} onChoisir={() => changerModeDate('deux')} />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {modeDate === 'une' ? (
                <SelecteurColonne champ="dateHeure" contexte={contexte} libelle="Colonne de la date" obligatoire />
              ) : (
                <>
                  <SelecteurColonne champ="date" contexte={contexte} obligatoire />
                  <SelecteurColonne champ="heure" contexte={contexte} aide="Sans heure, l’opération est datée de minuit." />
                </>
              )}
            </div>
          </fieldset>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <SelecteurColonne champ="montant" contexte={contexte} obligatoire aide="Montant principal, hors frais." />
            <SelecteurColonne champ="type" contexte={contexte} aide="Colonne qui dit s’il s’agit d’un envoi ou d’une réception." />
          </div>
          <CaseACocher
            libelle="Un montant négatif signifie une réception"
            aide="Le montant est alors retenu sans son signe."
            coche={configuration.typeSelonSigne}
            onChange={(coche) => modifier({ typeSelonSigne: coche })}
          />
          {indices.type === undefined && !configuration.typeSelonSigne ? (
            <Selecteur<TypeOperation>
              libelle="Type de toutes les lignes"
              valeur={(configuration.valeursParDefaut.type as TypeOperation | undefined) ?? ''}
              optionVide="— À choisir —"
              options={TYPES_OPERATION.map((t) => ({ valeur: t, libelle: LIBELLES_TYPE[t] }))}
              onChange={(v) => {
                const defauts = { ...configuration.valeursParDefaut };
                if (v) defauts.type = v;
                else delete defauts.type;
                modifier({ valeursParDefaut: defauts });
              }}
              className="sm:max-w-sm"
            />
          ) : null}
          {valeursType.length > 0 ? (
            <Correspondances
              titre="Que signifient les valeurs de la colonne « type » ?"
              valeurs={valeursType}
              options={TYPES_OPERATION.map((t) => ({ valeur: t, libelle: LIBELLES_TYPE[t] }))}
              lire={(v) => reconnaitreType(v, configuration.valeursType) ?? ''}
              onChange={(valeur, cible) => {
                const listes = reclasser(configuration.valeursType, TYPES_OPERATION, valeur, cible);
                modifier({ valeursType: { ENVOI: listes.ENVOI ?? [], RECEPTION: listes.RECEPTION ?? [] } });
              }}
            />
          ) : null}

          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 font-bold">Opérateur</legend>
            <div className="flex flex-wrap gap-x-6">
              <CaseRadio nom="mode-operateur" libelle="Le même pour tout le fichier" coche={modeOperateur === 'fixe'} onChoisir={() => changerModeOperateur('fixe')} />
              <CaseRadio nom="mode-operateur" libelle="Indiqué dans une colonne" coche={modeOperateur === 'colonne'} onChoisir={() => changerModeOperateur('colonne')} />
            </div>
            {modeOperateur === 'fixe' ? (
              <Selecteur<Operateur>
                libelle="Opérateur du fichier"
                obligatoire
                valeur={configuration.operateur ?? ''}
                optionVide="— À choisir —"
                options={OPERATEURS_ORDONNES.map((o) => ({ valeur: o, libelle: LIBELLES_OPERATEUR[o] }))}
                onChange={(v) => modifier({ operateur: v || null })}
                className="sm:max-w-sm"
              />
            ) : (
              <SelecteurColonne champ="operateur" contexte={contexte} libelle="Colonne de l’opérateur" obligatoire />
            )}
            {modeOperateur === 'colonne' && valeursOperateur.length > 0 ? (
              <Correspondances
                titre="À quel opérateur correspond chaque valeur ?"
                valeurs={valeursOperateur}
                options={OPERATEURS_ORDONNES.map((o) => ({ valeur: o, libelle: LIBELLES_OPERATEUR[o] }))}
                lire={(v) => reconnaitreOperateur(v, configuration.valeursOperateur) ?? ''}
                onChange={(valeur, cible) => modifier({ valeursOperateur: reclasser(configuration.valeursOperateur ?? {}, OPERATEURS, valeur, cible) })}
              />
            ) : null}
          </fieldset>
        </div>
      </Carte>

      <Carte titre="Lecture des dates et des montants">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {ambiguiteDate ? (
            <ChoixJourMois
              ambiguite={ambiguiteDate}
              onChoisir={(format) => {
                setFormatLibre(false);
                modifier({ formatDate: format });
              }}
            />
          ) : null}
          <div className="flex flex-col gap-2">
            <Selecteur
              libelle="Format des dates"
              valeur={valeurFormat}
              onChange={(v) => {
                if (v === AUTRE_FORMAT) setFormatLibre(true);
                else if (v) {
                  setFormatLibre(false);
                  modifier({ formatDate: v });
                }
              }}
              options={[
                ...FORMATS_DATE_COURANTS.map((f) => ({ valeur: f, libelle: formatDateLisible(f) })),
                { valeur: AUTRE_FORMAT, libelle: formatConnu ? 'Autre format…' : `Format du profil : ${formatDateLisible(configuration.formatDate)}` },
              ]}
            />
            {valeurFormat === AUTRE_FORMAT ? (
              <ChampTexte
                libelle="Format personnalisé"
                value={configuration.formatDate}
                onChange={(e) => modifier({ formatDate: e.target.value || 'dd/MM/yyyy' })}
                spellCheck={false}
                autoComplete="off"
                aide="dd jour, MM mois, yyyy année, HH heure, mm minutes ; plusieurs formats séparés par « | »."
              />
            ) : null}
            {exempleDate ? (
              <p className={dateLue ? 'text-sm text-succes' : 'text-sm font-semibold text-critique'} aria-live="polite">
                {dateLue ? `« ${abreger(exempleDate)} » est lu ${formaterDateHeure(dateLue)}.` : `« ${abreger(exempleDate)} » est illisible avec ce format.`}
              </p>
            ) : null}
            {!dateLue && formatSuggere && formatSuggere !== configuration.formatDate ? (
              <Bouton
                variante="discret"
                className="self-start"
                onClick={() => {
                  setFormatLibre(false);
                  modifier({ formatDate: formatSuggere });
                }}
              >
                Utiliser le format {formatDateLisible(formatSuggere)}
              </Bouton>
            ) : null}
          </div>
          <div className="flex flex-col gap-2">
            <Selecteur<ConfigurationImport['separateurDecimal']>
              libelle="Séparateur des décimales"
              valeur={configuration.separateurDecimal}
              onChange={(v) => modifier({ separateurDecimal: v || 'auto' })}
              options={[
                { valeur: 'auto', libelle: libelleAuto },
                { valeur: ',', libelle: 'Virgule (150,00)' },
                { valeur: '.', libelle: 'Point (150.00)' },
              ]}
            />
            {exempleMontant && montantLu ? (
              <p className={montantLu.ok ? 'text-sm text-succes' : 'text-sm font-semibold text-critique'} aria-live="polite">
                {montantLu.ok
                  ? `« ${abreger(exempleMontant)} » est lu ${formaterMontant(montantLu.centimes)}.`
                  : estMontantAmbigu(exempleMontant)
                    ? `${montantLu.erreur} Choisissez le séparateur des décimales.`
                    : `« ${abreger(exempleMontant)} » est illisible.`}
              </p>
            ) : null}
          </div>
        </div>
      </Carte>

      <Carte titre="Informations complémentaires (facultatives)">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pc:grid-cols-3">
          {CHAMPS_FACULTATIFS.map((champ) => (
            <SelecteurColonne key={champ} champ={champ} contexte={contexte} />
          ))}
          <ChampTexte
            libelle="Devise par défaut"
            value={configuration.valeursParDefaut.devise ?? ''}
            maxLength={3}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => modifier({ valeursParDefaut: { ...configuration.valeursParDefaut, devise: e.target.value.toUpperCase() } })}
            aide="Utilisée quand la devise est absente."
          />
        </div>
      </Carte>

      <Carte titre="Aperçu des premières lignes converties">
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- zone défilante atteignable au clavier */}
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Aperçu des lignes converties">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">Premières lignes telles qu’elles seront importées</caption>
            <thead>
              <tr className="border-b-2 border-trait-fort text-encre-douce">
                <th scope="col" className="px-2 py-2">Ligne</th>
                <th scope="col" className="px-2 py-2">Date</th>
                <th scope="col" className="px-2 py-2">Opérateur</th>
                <th scope="col" className="px-2 py-2">Type</th>
                <th scope="col" className="px-2 py-2 text-right">Montant</th>
                <th scope="col" className="px-2 py-2">Problème</th>
              </tr>
            </thead>
            <tbody>
              {apercu.map(({ numero, convertie, erreurs }) => {
                const messages = Object.values(erreurs);
                return (
                  <tr key={numero} className="border-b border-trait align-top">
                    <td className="chiffres px-2 py-1.5 text-encre-douce">{numero}</td>
                    <td className="chiffres px-2 py-1.5 whitespace-nowrap">{convertie.dateHeure ? formaterDateHeure(convertie.dateHeure) : '—'}</td>
                    <td className="px-2 py-1.5">{convertie.operateur ? <BadgeOperateur operateur={convertie.operateur} /> : '—'}</td>
                    <td className="px-2 py-1.5">{convertie.type ? LIBELLES_TYPE[convertie.type] : '—'}</td>
                    <td className="chiffres px-2 py-1.5 text-right whitespace-nowrap">
                      {convertie.montantCentimes !== undefined ? formaterMontant(convertie.montantCentimes, convertie.devise ?? 'EUR') : '—'}
                    </td>
                    <td className="px-2 py-1.5 text-critique">{messages.length > 0 ? messages.join(' ; ') : <span className="text-succes">Aucun</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Carte>

      {problemes.length > 0 ? (
        <Bandeau ton="critique" titre="À compléter avant de vérifier les lignes" role="status">
          <ul className="list-disc pl-5">
            {problemes.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Bandeau>
      ) : null}

      <div className="flex flex-wrap justify-between gap-2">
        <Bouton onClick={() => actions.allerA('apercu')}>Retour à l’aperçu</Bouton>
        <div className="flex flex-wrap gap-2">
          <Bouton onClick={() => setEnregistrement(true)}>Enregistrer comme profil…</Bouton>
          <Bouton variante="principal" onClick={() => void actions.verifier()} disabled={problemes.length > 0 || etat.travail !== null}>
            Vérifier les {formaterNombre(tableau.lignes.length)} lignes
            <IconeChevronDroite />
          </Bouton>
        </div>
      </div>

      <EnregistrerProfil
        ouvert={enregistrement}
        onFermer={() => setEnregistrement(false)}
        configuration={configuration}
        profilActuel={etat.profil}
        onEnregistre={actions.profilEnregistre}
      />
    </div>
  );
}

/** Revue #18 : dates lisibles dans les deux sens ; l'utilisateur choisit, on ne devine pas. */
function ChoixJourMois({ ambiguite, onChoisir }: { ambiguite: AmbiguiteDate; onChoisir: (format: string) => void }) {
  const lire = (format: string) => {
    const d = parserDateImport(ambiguite.exemple, format);
    return d ? formaterJour(jourLocal(d), 'long') : '?';
  };
  return (
    <div className="sm:col-span-2">
      <Bandeau ton="attention" titre="Jour ou mois en premier ?" role="status">
        <div className="flex flex-col gap-2">
          <p>
            Toutes les dates du fichier peuvent se lire de deux façons : « {abreger(ambiguite.exemple)} » est le <strong>{lire(ambiguite.jourMois)}</strong> (jour/mois) ou
            le <strong>{lire(ambiguite.moisJour)}</strong> (mois/jour). Choisissez avant de vérifier les lignes.
          </p>
          <div className="flex flex-wrap gap-2">
            <Bouton onClick={() => onChoisir(ambiguite.jourMois)}>Jour/mois : {lire(ambiguite.jourMois)}</Bouton>
            <Bouton onClick={() => onChoisir(ambiguite.moisJour)}>Mois/jour : {lire(ambiguite.moisJour)}</Bouton>
          </div>
        </div>
      </Bandeau>
    </div>
  );
}

function CaseRadio({ nom, libelle, coche, onChoisir }: { nom: string; libelle: string; coche: boolean; onChoisir: () => void }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3">
      <input type="radio" name={nom} className="size-5 shrink-0 accent-[var(--bic)]" checked={coche} onChange={onChoisir} />
      <span>{libelle}</span>
    </label>
  );
}

function Correspondances<V extends string>({
  titre,
  valeurs,
  options,
  lire,
  onChange,
}: {
  titre: string;
  valeurs: readonly { valeur: string; nombre: number }[];
  options: readonly { valeur: V; libelle: string }[];
  lire: (valeur: string) => V | '';
  onChange: (valeur: string, cible: V | '') => void;
}) {
  return (
    <div className="rounded-champ border border-trait bg-surface-2/50 p-3">
      <p className="mb-2 font-semibold">{titre}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pc:grid-cols-3">
        {valeurs.map(({ valeur, nombre }) => (
          <Selecteur<V>
            key={valeur}
            libelle={
              <>
                « {abreger(valeur, 30)} » <span className="chiffres font-normal text-encre-douce">({nombre} ligne{nombre > 1 ? 's' : ''})</span>
              </>
            }
            valeur={lire(valeur)}
            optionVide="Non reconnu (ligne en erreur)"
            options={options}
            onChange={(v) => onChange(valeur, v)}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * Création et modification d'un profil d'import (dialogue). Les listes de valeurs se saisissent
 * séparées par des virgules ; les colonnes par leur titre (ou leur numéro sans ligne de titres).
 */
import { useState } from 'react';
import { LIBELLES_OPERATEUR, LIBELLES_TYPE, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import { LONGUEUR_MAX } from '@/domaine/schemas';
import { CHAMPS_IMPORT, OPERATEURS, TYPES_OPERATION, type ChampImport, type EncodageImport, type Operateur, type ProfilImport, type SeparateurImport, type TypeOperation } from '@/domaine/types';
import { ErreurValidation, messageErreur } from '@/donnees/erreurs';
import { creerProfil, modifierProfil, type DonneesProfil } from '@/donnees/profilsImport';
import { formatDateLisible } from '@/import-csv/dates';
import { LIBELLES_ENCODAGE } from '@/import-csv/lecture/encodage';
import { LIBELLES_SEPARATEUR, SEPARATEURS } from '@/import-csv/lecture/separateur';
import { LIBELLES_CHAMPS_IMPORT } from '@/import-csv/libelles';
import { Bouton } from '@/ui/Bouton';
import { CaseACocher, ChampTexte, Selecteur, ZoneTexte } from '@/ui/Champ';
import { Dialogue } from '@/ui/Dialogue';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { Bandeau } from '../assistant/Elements';

interface Formulaire {
  nom: string;
  description: string;
  operateur: Operateur | '';
  encodage: EncodageImport;
  separateur: SeparateurImport;
  lignesAIgnorer: string;
  aEntete: boolean;
  colonnes: Record<ChampImport, string>;
  formatDate: string;
  separateurDecimal: ',' | '.' | 'auto';
  envoi: string;
  reception: string;
  typeSelonSigne: boolean;
  valeursOperateur: Record<Operateur, string>;
  deviseDefaut: string;
  typeDefaut: TypeOperation | '';
  heureDefaut: string;
}

const liste = (texte: string) =>
  texte
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

function versFormulaire(d: DonneesProfil): Formulaire {
  const colonnes = Object.fromEntries(
    CHAMPS_IMPORT.map((c) => {
      const v = d.mapping[c];
      return [c, v === undefined ? '' : typeof v === 'number' ? String(v + 1) : v];
    }),
  ) as Record<ChampImport, string>;
  return {
    nom: d.nom,
    description: d.description ?? '',
    operateur: d.operateur ?? '',
    encodage: d.encodage,
    separateur: d.separateur,
    lignesAIgnorer: String(d.lignesAIgnorer),
    aEntete: d.aEntete,
    colonnes,
    formatDate: d.formatDate,
    separateurDecimal: d.separateurDecimal,
    envoi: d.valeursType.ENVOI.join(', '),
    reception: d.valeursType.RECEPTION.join(', '),
    typeSelonSigne: d.typeSelonSigne,
    valeursOperateur: { WU: (d.valeursOperateur?.WU ?? []).join(', '), RIA: (d.valeursOperateur?.RIA ?? []).join(', '), MG: (d.valeursOperateur?.MG ?? []).join(', ') },
    deviseDefaut: d.valeursParDefaut.devise ?? '',
    typeDefaut: (d.valeursParDefaut.type as TypeOperation | undefined) ?? '',
    heureDefaut: d.valeursParDefaut.heure ?? '',
  };
}

function versDonnees(f: Formulaire, version: number): DonneesProfil {
  const mapping: DonneesProfil['mapping'] = {};
  for (const c of CHAMPS_IMPORT) {
    const v = f.colonnes[c].trim();
    if (v === '') continue;
    mapping[c] = !f.aEntete && /^\d+$/.test(v) ? Math.max(0, Number(v) - 1) : v;
  }
  const valeursOperateur: Partial<Record<Operateur, string[]>> = {};
  for (const op of OPERATEURS) {
    const valeurs = liste(f.valeursOperateur[op]);
    if (valeurs.length > 0) valeursOperateur[op] = valeurs;
  }
  const valeursParDefaut: DonneesProfil['valeursParDefaut'] = {};
  if (f.deviseDefaut.trim()) valeursParDefaut.devise = f.deviseDefaut.trim().toUpperCase();
  if (f.typeDefaut) valeursParDefaut.type = f.typeDefaut;
  if (f.heureDefaut.trim()) valeursParDefaut.heure = f.heureDefaut.trim();
  const lignes = Number(f.lignesAIgnorer);
  return {
    nom: f.nom.trim(),
    ...(f.description.trim() ? { description: f.description.trim() } : {}),
    operateur: f.operateur || null,
    encodage: f.encodage,
    separateur: f.separateur,
    lignesAIgnorer: Number.isInteger(lignes) && lignes >= 0 ? lignes : 0,
    aEntete: f.aEntete,
    mapping,
    formatDate: f.formatDate.trim() || 'dd/MM/yyyy HH:mm',
    separateurDecimal: f.separateurDecimal,
    valeursType: { ENVOI: liste(f.envoi), RECEPTION: liste(f.reception) },
    typeSelonSigne: f.typeSelonSigne,
    ...(Object.keys(valeursOperateur).length > 0 ? { valeursOperateur } : {}),
    valeursParDefaut,
    version,
    predefini: false,
  };
}

export interface ProprietesEditeurProfil {
  /** Profil à modifier, ou données de départ d'un nouveau profil. */
  cible: { mode: 'creation'; donnees: DonneesProfil } | { mode: 'modification'; profil: ProfilImport } | null;
  onFermer: () => void;
}

export function EditeurProfil({ cible, onFermer }: ProprietesEditeurProfil) {
  return (
    <Dialogue
      ouvert={cible !== null}
      onFermer={onFermer}
      titre={cible?.mode === 'modification' ? `Modifier « ${cible.profil.nom} »` : 'Nouveau profil d’import'}
      description="Décrivez comment lire le fichier de l’opérateur."
      taille="large"
      variante="feuille"
      fermerAuClicExterieur={false}
    >
      {cible ? <FormulaireProfil cible={cible} onFermer={onFermer} /> : null}
    </Dialogue>
  );
}

function FormulaireProfil({ cible, onFermer }: { cible: NonNullable<ProprietesEditeurProfil['cible']>; onFermer: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<Formulaire>(() => versFormulaire(cible.mode === 'modification' ? cible.profil : cible.donnees));
  const [erreurs, setErreurs] = useState<Record<string, string>>({});
  const [erreurGenerale, setErreurGenerale] = useState<string | null>(null);
  // Revue K (défaut n° 2) : un seul enregistrement à la fois (verrou synchrone, double clic).
  const action = useActionUnique();
  const chargement = action.enCours;
  const maj = (modifs: Partial<Formulaire>) => setF((x) => ({ ...x, ...modifs }));

  const enregistrer = () =>
    action.executer(async () => {
      if (f.nom.trim() === '') {
        setErreurs({ nom: 'Donnez un nom au profil.' });
        return;
      }
      setErreurs({});
      setErreurGenerale(null);
      try {
        const version = cible.mode === 'modification' ? cible.profil.version : 1;
        const donnees = versDonnees(f, version);
        const profil = cible.mode === 'modification' ? await modifierProfil(cible.profil.id, donnees) : await creerProfil(donnees);
        toast.succes(cible.mode === 'modification' ? `Profil « ${profil.nom} » modifié` : `Profil « ${profil.nom} » créé`);
        onFermer();
      } catch (e) {
        if (e instanceof ErreurValidation) {
          setErreurs(e.parChamp());
          setErreurGenerale(e.message);
        } else {
          setErreurGenerale(messageErreur(e));
        }
      }
    });

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void enregistrer();
      }}
    >
      {erreurGenerale ? (
        <Bandeau ton="critique" role="alert">
          {erreurGenerale}
        </Bandeau>
      ) : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <ChampTexte libelle="Nom" obligatoire value={f.nom} maxLength={LONGUEUR_MAX.court} autoComplete="off" onChange={(e) => maj({ nom: e.target.value })} erreur={erreurs.nom} />
        <Selecteur<Operateur>
          libelle="Opérateur"
          valeur={f.operateur}
          optionVide="Indiqué dans une colonne du fichier"
          options={OPERATEURS_ORDONNES.map((o) => ({ valeur: o, libelle: LIBELLES_OPERATEUR[o] }))}
          onChange={(v) => maj({ operateur: v })}
        />
        <ZoneTexte libelle="Description" className="sm:col-span-2" rows={2} value={f.description} maxLength={LONGUEUR_MAX.commentaire} onChange={(e) => maj({ description: e.target.value })} />
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-lg font-bold">Lecture du fichier</legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Selecteur<EncodageImport>
            libelle="Encodage"
            valeur={f.encodage}
            onChange={(v) => maj({ encodage: v || 'auto' })}
            options={[{ valeur: 'auto', libelle: 'Automatique' }, ...(['utf-8', 'windows-1252', 'iso-8859-1', 'utf-16le'] as const).map((e) => ({ valeur: e, libelle: LIBELLES_ENCODAGE[e] }))]}
          />
          <Selecteur<SeparateurImport>
            libelle="Séparateur de colonnes"
            valeur={f.separateur}
            onChange={(v) => maj({ separateur: v || 'auto' })}
            options={[{ valeur: 'auto', libelle: 'Automatique' }, ...SEPARATEURS.map((s) => ({ valeur: s, libelle: LIBELLES_SEPARATEUR[s] }))]}
          />
          <ChampTexte libelle="Lignes à ignorer en haut" type="number" inputMode="numeric" min={0} max={1000} value={f.lignesAIgnorer} onChange={(e) => maj({ lignesAIgnorer: e.target.value })} erreur={erreurs.lignesAIgnorer} />
          <CaseACocher className="sm:self-end" libelle="La première ligne contient les titres des colonnes" coche={f.aEntete} onChange={(coche) => maj({ aEntete: coche })} />
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-lg font-bold">Colonnes</legend>
        <p className="text-sm text-encre-douce">
          {f.aEntete
            ? 'Titre de la colonne tel qu’il apparaît dans le fichier (majuscules et accents indifférents). Laissez vide si l’information est absente.'
            : 'Numéro de la colonne (1 = première). Laissez vide si l’information est absente.'}
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 pc:grid-cols-3">
          {CHAMPS_IMPORT.map((c) => (
            <ChampTexte
              key={c}
              libelle={LIBELLES_CHAMPS_IMPORT[c]}
              value={f.colonnes[c]}
              autoComplete="off"
              spellCheck={false}
              {...(!f.aEntete ? { inputMode: 'numeric' as const } : {})}
              onChange={(e) => maj({ colonnes: { ...f.colonnes, [c]: e.target.value } })}
              erreur={erreurs[`mapping.${c}`]}
            />
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-lg font-bold">Valeurs</legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ChampTexte
            libelle="Format des dates"
            value={f.formatDate}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => maj({ formatDate: e.target.value })}
            aide={`Lu : ${formatDateLisible(f.formatDate || 'dd/MM/yyyy')}. dd jour, MM mois, yyyy année, HH heure, mm minutes ; plusieurs formats séparés par « | ».`}
            erreur={erreurs.formatDate}
          />
          <Selecteur<',' | '.' | 'auto'>
            libelle="Séparateur des décimales"
            valeur={f.separateurDecimal}
            onChange={(v) => maj({ separateurDecimal: v || 'auto' })}
            options={[
              { valeur: 'auto', libelle: 'Automatique' },
              { valeur: ',', libelle: 'Virgule (150,00)' },
              { valeur: '.', libelle: 'Point (150.00)' },
            ]}
          />
          <ChampTexte libelle="Valeurs signifiant « envoi »" value={f.envoi} onChange={(e) => maj({ envoi: e.target.value })} aide="Séparées par des virgules, ex. Envoi, Send, E." autoComplete="off" />
          <ChampTexte libelle="Valeurs signifiant « réception »" value={f.reception} onChange={(e) => maj({ reception: e.target.value })} aide="Ex. Réception, Paiement, Pay, R." autoComplete="off" />
          <CaseACocher className="sm:col-span-2" libelle="Un montant négatif signifie une réception" coche={f.typeSelonSigne} onChange={(coche) => maj({ typeSelonSigne: coche })} />
          {f.operateur === ''
            ? OPERATEURS_ORDONNES.map((op) => (
                <ChampTexte
                  key={op}
                  libelle={`Valeurs signifiant « ${LIBELLES_OPERATEUR[op]} »`}
                  value={f.valeursOperateur[op]}
                  autoComplete="off"
                  onChange={(e) => maj({ valeursOperateur: { ...f.valeursOperateur, [op]: e.target.value } })}
                  aide="Les noms usuels (WU, Western Union, RIA, MG, MoneyGram) sont toujours reconnus."
                />
              ))
            : null}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-lg font-bold">Valeurs par défaut</legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <ChampTexte libelle="Devise" value={f.deviseDefaut} maxLength={3} autoComplete="off" spellCheck={false} onChange={(e) => maj({ deviseDefaut: e.target.value })} aide="Ex. EUR." />
          <Selecteur<TypeOperation>
            libelle="Type"
            valeur={f.typeDefaut}
            optionVide="Aucun"
            options={TYPES_OPERATION.map((t) => ({ valeur: t, libelle: LIBELLES_TYPE[t] }))}
            onChange={(v) => maj({ typeDefaut: v })}
          />
          <ChampTexte libelle="Heure" value={f.heureDefaut} placeholder="12:00…" autoComplete="off" onChange={(e) => maj({ heureDefaut: e.target.value })} aide="Si le fichier ne donne que la date." />
        </div>
      </fieldset>

      <div className="flex flex-wrap justify-end gap-2 border-t border-trait pt-4">
        <Bouton onClick={onFermer}>Annuler</Bouton>
        <Bouton type="submit" variante="principal" chargement={chargement} data-action-principale>
          {cible.mode === 'modification' ? 'Enregistrer les modifications' : 'Créer le profil'}
        </Bouton>
      </div>
    </form>
  );
}

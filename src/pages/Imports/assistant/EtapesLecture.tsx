/**
 * Étapes 1 (fichier et profil) et 2 (aperçu brut, encodage, séparateur, lignes à ignorer, en-tête).
 */
import { Link } from 'react-router';
import { chemins } from '@/chemins';
import { formaterDateHeure } from '@/domaine/dates';
import type { ProfilImport } from '@/domaine/types';
import { LIBELLES_STATUT_IMPORT } from '@/domaine/operateurs';
import { lotsActifs } from '@/import-csv/importeur';
import { LIBELLES_ENCODAGE } from '@/import-csv/lecture/encodage';
import type { ReglagesLecture } from '@/import-csv/lecture/lecture';
import { LIBELLES_SEPARATEUR, SEPARATEURS } from '@/import-csv/lecture/separateur';
import { Bouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { CaseACocher, ChampTexte, Selecteur } from '@/ui/Champ';
import { IconeChevronDroite } from '@/ui/icones';
import { abreger, formaterNombre, formaterTaille } from '../outils';
import { Bandeau, ZoneDepot } from './Elements';
import { CHOIX_AUTOMATIQUE, type EtatAssistant } from './useAssistantImport';
import type { EncodageImport, SeparateurImport } from '@/domaine/types';

// ─── Étape 1 : fichier ──────────────────────────────────────────────────────

export interface ProprietesEtapeFichier {
  choixProfil: string;
  profils: readonly ProfilImport[];
  occupe: boolean;
  lotsEnAttente: number;
  onChoisirProfil: (choix: string) => void;
  onFichier: (fichier: File) => void;
  onVoirHistorique: () => void;
}

export function EtapeFichier({ choixProfil, profils, occupe, lotsEnAttente, onChoisirProfil, onFichier, onVoirHistorique }: ProprietesEtapeFichier) {
  const profil = profils.find((p) => p.id === choixProfil);
  return (
    <div className="flex flex-col gap-4">
      {lotsEnAttente > 0 ? (
        <Bandeau ton="attention" titre={lotsEnAttente > 1 ? `${lotsEnAttente} imports attendent votre validation` : 'Un import attend votre validation'}>
          <p>
            Leurs opérations sont en brouillon et ne comptent pas encore.{' '}
            <button type="button" onClick={onVoirHistorique} className="font-semibold text-bic underline underline-offset-4">
              Voir l’historique des imports
            </button>
          </p>
        </Bandeau>
      ) : null}
      <Carte titre="1. Choisissez le fichier à importer">
        <div className="flex flex-col gap-4">
          <Selecteur
            libelle="Format du fichier"
            valeur={choixProfil}
            onChange={(v) => onChoisirProfil(v || CHOIX_AUTOMATIQUE)}
            options={[
              { valeur: CHOIX_AUTOMATIQUE, libelle: 'Détection automatique (recommandé)' },
              ...profils.map((p) => ({ valeur: p.id, libelle: p.predefini ? `${p.nom} — modèle livré` : p.nom })),
            ]}
            aide={
              profil ? (
                <>
                  {profil.description ?? 'Profil enregistré.'}{' '}
                  {profil.predefini && profil.operateur ? <strong>Modèle hypothétique : vérifiez les colonnes à l’étape 3.</strong> : null}
                </>
              ) : (
                'L’application reconnaît les formats que vous avez déjà enregistrés et propose les colonnes des autres.'
              )
            }
          />
          <ZoneDepot onFichier={onFichier} desactivee={occupe} />
          <p className="text-sm text-encre-douce">
            Le fichier reste sur cet appareil : rien n’est envoyé sur Internet.{' '}
            <Link to={chemins.profilsImport} className="font-semibold text-bic underline-offset-4 hover:underline">
              Gérer les profils d’import
            </Link>
          </p>
        </div>
      </Carte>
    </div>
  );
}

// ─── Étape 2 : aperçu ───────────────────────────────────────────────────────

const ENCODAGES_PROPOSES: readonly Exclude<EncodageImport, 'auto'>[] = ['utf-8', 'windows-1252', 'iso-8859-1', 'utf-16le'];
const LIGNES_APERCU = 8;

export interface ProprietesEtapeApercu {
  etat: EtatAssistant;
  onModifierLecture: (reglages: Partial<ReglagesLecture>) => void;
  onRetour: () => void;
  onContinuer: () => void;
}

export function EtapeApercu({ etat, onModifierLecture, onRetour, onContinuer }: ProprietesEtapeApercu) {
  const { lecture, configuration, fichier, verification, profil } = etat;
  if (!lecture || !configuration || !fichier) return null;
  const { decodage, separateur, tableau } = lecture;
  const deja = lotsActifs(verification?.lotsExistants ?? []);
  const uneSeuleColonne = tableau.entetes.length <= 1 && tableau.lignes.length > 0;
  const lignes = tableau.lignes.slice(0, LIGNES_APERCU);

  return (
    <div className="flex flex-col gap-4">
      {deja.length > 0 ? (
        <Bandeau ton="attention" titre="Ce fichier a déjà été importé" role="status">
          Import du {formaterDateHeure(deja[0]!.importeLe)} ({LIBELLES_STATUT_IMPORT[deja[0]!.statut].toLowerCase()}). Ses lignes seront repérées comme
          doublons ; vous pourrez confirmer un nouvel import à l’étape « Vérification ».
        </Bandeau>
      ) : null}
      {etat.profilReconnu && profil ? (
        <Bandeau ton="succes" titre={`Format reconnu : « ${profil.nom} »`}>
          Les colonnes de ce profil ont été retrouvées dans le fichier.
        </Bandeau>
      ) : null}
      {profil?.predefini && profil.operateur ? (
        <Bandeau ton="attention" titre={`« ${profil.nom} » est un modèle hypothétique`}>
          Il a été préparé sans fichier réel de l’opérateur : vérifiez bien chaque colonne à l’étape suivante.
        </Bandeau>
      ) : null}
      {!profil ? (
        <Bandeau titre="Format non reconnu">Les colonnes seront proposées automatiquement à l’étape suivante ; vous pourrez les corriger.</Bandeau>
      ) : null}

      <Carte titre="2. Vérifiez la lecture du fichier">
        <div className="flex flex-col gap-4">
          <p className="text-encre-douce">
            <span className="font-semibold text-encre break-all">{fichier.nom}</span> — {formaterTaille(fichier.tailleOctets)},{' '}
            <span className="chiffres">{formaterNombre(tableau.lignes.length)}</span> ligne{tableau.lignes.length > 1 ? 's' : ''} de données
            {tableau.lignesVidesIgnorees > 0 ? `, ${tableau.lignesVidesIgnorees} ligne${tableau.lignesVidesIgnorees > 1 ? 's' : ''} vide${tableau.lignesVidesIgnorees > 1 ? 's' : ''} ignorée${tableau.lignesVidesIgnorees > 1 ? 's' : ''}` : ''}.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Selecteur<EncodageImport>
              libelle="Encodage des caractères"
              valeur={configuration.encodage}
              onChange={(v) => onModifierLecture({ encodage: v || 'auto' })}
              options={[
                { valeur: 'auto', libelle: `Automatique (${LIBELLES_ENCODAGE[decodage.encodage]})` },
                ...ENCODAGES_PROPOSES.map((e) => ({ valeur: e, libelle: LIBELLES_ENCODAGE[e] })),
              ]}
              aide="Accents illisibles ? Essayez « Windows-1252 »."
            />
            <Selecteur<SeparateurImport>
              libelle="Séparateur de colonnes"
              valeur={configuration.separateur}
              onChange={(v) => onModifierLecture({ separateur: v || 'auto' })}
              options={[
                { valeur: 'auto', libelle: `Automatique (${LIBELLES_SEPARATEUR[separateur.separateur]})` },
                ...SEPARATEURS.map((s) => ({ valeur: s, libelle: LIBELLES_SEPARATEUR[s] })),
              ]}
              aide="Une seule colonne ? Changez de séparateur."
            />
            <ChampTexte
              libelle="Lignes à ignorer en haut"
              type="number"
              inputMode="numeric"
              min={0}
              max={1000}
              value={String(configuration.lignesAIgnorer)}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isInteger(n) && n >= 0 && n <= 1000) onModifierLecture({ lignesAIgnorer: n });
              }}
              aide="Titres ou mentions avant le tableau."
            />
            <CaseACocher
              className="sm:self-center"
              libelle="La première ligne contient les titres des colonnes"
              coche={configuration.aEntete}
              onChange={(coche) => onModifierLecture({ aEntete: coche })}
            />
          </div>

          {decodage.caracteresIllisibles > 0 ? (
            <Bandeau ton="attention" titre={"Des caractères sont illisibles (« \ufffd »)"}>
              L’encodage choisi ne convient pas : essayez « Windows-1252 » ou « UTF-8 ».
            </Bandeau>
          ) : null}
          {uneSeuleColonne ? (
            <Bandeau ton="attention" titre="Une seule colonne trouvée">
              Le séparateur ne correspond sans doute pas au fichier : essayez le point-virgule, la virgule ou la tabulation.
            </Bandeau>
          ) : null}
          {tableau.erreurs.length > 0 ? (
            <Bandeau ton="critique" titre="Fichier illisible tel quel : import impossible" role="alert">
              <ul className="list-disc pl-5">
                {tableau.erreurs.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </Bandeau>
          ) : null}
          {tableau.avertissements.map((a) => (
            <Bandeau key={a} ton="attention">
              {a}
            </Bandeau>
          ))}
          {tableau.lignes.length === 0 ? (
            <Bandeau ton="critique" titre="Aucune ligne de données">
              Le fichier est vide, ou toutes ses lignes sont ignorées : vérifiez les lignes à ignorer et l’en-tête.
            </Bandeau>
          ) : null}

          <div className="flex flex-col gap-2">
            <h3 className="font-bold">
              Premières lignes{tableau.lignes.length > LIGNES_APERCU ? ` (${LIGNES_APERCU} sur ${formaterNombre(tableau.lignes.length)})` : ''}
            </h3>
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- zone défilante atteignable au clavier */}
            <div className="overflow-x-auto rounded-champ border border-trait" tabIndex={0} role="region" aria-label="Aperçu des premières lignes du fichier">
              <table className="w-full border-collapse text-left text-sm">
                <caption className="sr-only">Aperçu brut du fichier, avec les titres de colonnes lus</caption>
                <thead className="bg-surface-2">
                  <tr>
                    <th scope="col" className="px-2 py-2 font-semibold text-encre-douce">
                      Ligne
                    </th>
                    {tableau.entetes.map((e) => (
                      <th key={e} scope="col" className="max-w-56 px-2 py-2 font-semibold whitespace-nowrap">
                        {e}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {lignes.map((l) => (
                    <tr key={l.numero} className="border-t border-trait">
                      <td className="chiffres px-2 py-1.5 text-encre-douce">{l.numero}</td>
                      {tableau.entetes.map((e, i) => (
                        <td key={e} className="chiffres max-w-56 truncate px-2 py-1.5 whitespace-nowrap" title={l.cellules[i] ?? ''}>
                          {abreger(l.cellules[i] ?? '', 40)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </Carte>

      <div className="flex flex-wrap justify-between gap-2">
        <Bouton onClick={onRetour}>Changer de fichier</Bouton>
        <Bouton variante="principal" onClick={onContinuer} disabled={tableau.lignes.length === 0 || tableau.erreurs.length > 0}>
          Continuer : choisir les colonnes
          <IconeChevronDroite />
        </Bouton>
      </div>
    </div>
  );
}

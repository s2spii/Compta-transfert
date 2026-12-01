/**
 * Justificatif de dépôt : champ de choix (photo ou PDF) et affichage (aperçu, ouvrir, télécharger).
 * Les PDF ne sont jamais affichés dans une iframe (interdite par la CSP) : ouverture dans un nouvel
 * onglet via une URL `blob:`, ou téléchargement.
 *
 * Revue #17 : seuls les types de la liste blanche s'ouvrent (URL `blob:` retypée avec le type
 * vérifié) ; un justificatif d'un autre type (données antérieures) n'est proposé qu'en
 * téléchargement, comme fichier binaire — un SVG ouvert depuis `blob:` s'exécuterait dans
 * l'origine de l'application.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { estTypeMimeAutorise, TYPES_MIME_APERCU } from '@/domaine/schemas';
import { usePieceJointe } from '@/donnees/hooks';
import { TYPES_PHOTO_ACCEPTES, TYPES_PIECE_JOINTE_ACCEPTES } from '@/donnees/piecesJointes';
import { Bouton } from '@/ui/Bouton';
import { Squelette } from '@/ui/Etats';
import { IconeTelecharger } from '@/ui/icones';
import { erreurPieceJointe, formaterTaille } from './outils';

/** URL d'objet pour un Blob, libérée automatiquement (démontage ou changement de Blob). */
export function useUrlObjet(blob: Blob | null | undefined): string | null {
  const [etat, setEtat] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!blob || typeof URL.createObjectURL !== 'function') return;
    const url = URL.createObjectURL(blob);
    // L'URL d'objet est une ressource externe créée ici ; elle doit être libérée au démontage.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEtat({ blob, url });
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [blob]);
  return blob && etat?.blob === blob ? etat.url : null;
}

/** Images que le navigateur sait afficher en aperçu (pas HEIC/HEIF, ni aucun type hors liste). */
const estImage = (type: string) => (TYPES_MIME_APERCU as readonly string[]).includes(type);

// ─── Champ de saisie ────────────────────────────────────────────────────────

export interface ProprietesChampPieceJointe {
  /** Fichier choisi (pas encore enregistré). */
  fichier: File | null;
  onChange: (fichier: File | null) => void;
  /** Justificatif déjà enregistré (modification d'un dépôt). */
  existant?: { nom: string; typeMime: string; tailleOctets: number } | null | undefined;
  /** Vrai si l'utilisateur a demandé le retrait du justificatif existant. */
  retire?: boolean;
  onRetirer?: (retire: boolean) => void;
}

export function ChampPieceJointe({ fichier, onChange, existant, retire = false, onRetirer }: ProprietesChampPieceJointe) {
  const refFichier = useRef<HTMLInputElement>(null);
  const refPhoto = useRef<HTMLInputElement>(null);
  const [erreur, setErreur] = useState<string | undefined>();
  const apercu = useUrlObjet(fichier && estImage(fichier.type) ? fichier : null);

  function choisir(liste: FileList | null) {
    const f = liste?.[0];
    if (!f) return;
    const probleme = erreurPieceJointe(f);
    setErreur(probleme);
    if (!probleme) {
      onChange(f);
      onRetirer?.(false);
    }
  }

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="font-semibold">Justificatif (facultatif)</legend>
      <p className="text-sm text-encre-douce">Photo du bordereau de dépôt ou PDF, 10 Mo au maximum. Il reste sur cet appareil.</p>

      {existant && !retire && !fichier ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-champ border border-trait bg-surface-2 px-3 py-2">
          <span>
            <span className="font-semibold">{existant.nom}</span> <span className="chiffres text-encre-douce">({formaterTaille(existant.tailleOctets)})</span>
          </span>
          <Bouton variante="discret" onClick={() => onRetirer?.(true)}>
            Retirer le justificatif
          </Bouton>
        </div>
      ) : null}
      {existant && retire && !fichier ? (
        <p className="text-attention" role="status">
          Le justificatif actuel sera retiré à l’enregistrement.{' '}
          <button type="button" className="min-h-11 font-semibold underline" onClick={() => onRetirer?.(false)}>
            Annuler
          </button>
        </p>
      ) : null}

      {fichier ? (
        <div className="flex flex-wrap items-center gap-3 rounded-champ border border-trait bg-surface-2 p-2">
          {apercu ? <img src={apercu} alt="Aperçu du justificatif" className="size-20 rounded-champ object-cover" /> : null}
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{fichier.name}</p>
            <p className="chiffres text-sm text-encre-douce">{formaterTaille(fichier.size)}</p>
          </div>
          <Bouton variante="discret" onClick={() => onChange(null)}>
            Retirer
          </Bouton>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Bouton onClick={() => refPhoto.current?.click()}>Prendre une photo</Bouton>
        <Bouton onClick={() => refFichier.current?.click()}>Choisir une photo ou un PDF</Bouton>
      </div>
      <input
        ref={refPhoto}
        type="file"
        accept={TYPES_PHOTO_ACCEPTES}
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-label="Prendre une photo du justificatif"
        onChange={(e) => {
          choisir(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={refFichier}
        type="file"
        accept={TYPES_PIECE_JOINTE_ACCEPTES}
        className="sr-only"
        tabIndex={-1}
        aria-label="Choisir un justificatif (photo ou PDF)"
        onChange={(e) => {
          choisir(e.target.files);
          e.target.value = '';
        }}
      />
      <p role="alert" className="min-h-0 text-sm font-semibold text-critique">
        {erreur}
      </p>
    </fieldset>
  );
}

// ─── Affichage ──────────────────────────────────────────────────────────────

export function PieceJointeVue({ pieceJointeId }: { pieceJointeId: string }) {
  const pj = usePieceJointe(pieceJointeId);
  const autorise = pj ? estTypeMimeAutorise(pj.typeMime) : false;
  // Blob retypé : le type affiché par le navigateur est celui VÉRIFIÉ (jamais celui du Blob stocké).
  const contenu = useMemo(
    () => (pj ? new Blob([pj.contenu], { type: autorise ? pj.typeMime : 'application/octet-stream' }) : undefined),
    [pj, autorise],
  );
  const url = useUrlObjet(contenu);
  if (pj === undefined) return <Squelette lignes={2} libelle="Chargement du justificatif…" />;
  if (pj === null) return <p className="text-encre-douce">Le justificatif n’est plus disponible.</p>;
  const image = autorise && estImage(pj.typeMime);
  return (
    <div className="flex flex-col gap-3">
      <p>
        <span className="font-semibold">{pj.nom}</span> <span className="chiffres text-encre-douce">({formaterTaille(pj.tailleOctets)})</span>
      </p>
      {image && url ? <img src={url} alt={`Justificatif : ${pj.nom}`} className="max-h-96 w-full max-w-xl rounded-champ border border-trait object-contain" /> : null}
      {!autorise ? (
        <p className="text-attention" role="note">
          Type de fichier non pris en charge ({pj.typeMime || 'inconnu'}) : il ne peut pas être ouvert ici, seulement téléchargé.
        </p>
      ) : null}
      {url ? (
        <div className="flex flex-wrap gap-2">
          {autorise ? (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center rounded-bouton border border-trait-fort bg-surface px-4 font-semibold text-bic hover:bg-surface-2"
            >
              Ouvrir dans un nouvel onglet
            </a>
          ) : null}
          <a
            href={url}
            download={pj.nom}
            className="inline-flex min-h-11 items-center gap-2 rounded-bouton border border-trait-fort bg-surface px-4 font-semibold text-bic hover:bg-surface-2"
          >
            <IconeTelecharger /> Télécharger
          </a>
        </div>
      ) : null}
    </div>
  );
}

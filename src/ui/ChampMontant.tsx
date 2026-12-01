/**
 * Saisie d'un montant en euros : pavé numérique mobile (`inputmode="decimal"`), saisie française
 * (« 1 234,56 », « 12.5 », « 12 € »), conversion immédiate en centimes via `parserMontant`.
 * L'erreur de format n'apparaît qu'à la sortie du champ (pas pendant la frappe).
 *
 * `onChange(centimes, { invalide })` : `null` signifie « champ vide » OU « saisie illisible » ;
 * `invalide` les distingue (revue #13) — un formulaire ne doit jamais traiter une saisie
 * illisible comme un effacement volontaire.
 */
import { clsx } from 'clsx';
import { useState, type InputHTMLAttributes } from 'react';
import { parserMontant } from '@/domaine/montants';
import { Champ, CLASSES_SAISIE } from './Champ';

const formateurSaisie = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Texte affiché dans le champ pour une valeur : « 1 234,50 ». */
export function texteSaisieMontant(centimes: number): string {
  const negatif = centimes < 0;
  const absolu = Math.abs(centimes);
  const texte = formateurSaisie.format(`${Math.trunc(absolu / 100)}.${String(absolu % 100).padStart(2, '0')}` as Intl.StringNumericLiteral);
  return negatif ? `-${texte}` : texte;
}

type Analyse = { centimes: number | null; erreur: string | null };

function analyser(texte: string, autoriserNegatif: boolean): Analyse {
  if (texte.trim() === '') return { centimes: null, erreur: null };
  const r = parserMontant(texte);
  if (!r.ok) return { centimes: null, erreur: r.erreur };
  if (r.centimes < 0 && !autoriserNegatif) return { centimes: null, erreur: 'Le montant doit être positif' };
  return { centimes: r.centimes, erreur: null };
}

export interface EtatSaisieMontant {
  invalide: boolean;
}

export interface ProprietesChampMontant
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'value' | 'onChange' | 'type' | 'className' | 'size'> {
  libelle: string;
  valeurCentimes: number | null;
  /** `etat.invalide` : texte présent mais illisible (ou négatif refusé) — `centimes` vaut alors `null`. */
  onChange: (centimes: number | null, etat: EtatSaisieMontant) => void;
  aide?: string;
  /** Erreur fournie par le formulaire (prioritaire sur l'erreur de format). */
  erreur?: string | undefined;
  obligatoire?: boolean;
  autoriserNegatif?: boolean;
  /** Symbole affiché à droite (défaut « € »). */
  symbole?: string;
  taille?: 'normal' | 'grand';
  className?: string;
}

export function ChampMontant({
  libelle,
  valeurCentimes,
  onChange,
  aide,
  erreur,
  obligatoire = false,
  autoriserNegatif = false,
  symbole = '€',
  taille = 'normal',
  className,
  onBlur,
  ...props
}: ProprietesChampMontant) {
  const [texte, setTexte] = useState(() => (valeurCentimes === null ? '' : texteSaisieMontant(valeurCentimes)));
  const [valeurConnue, setValeurConnue] = useState(valeurCentimes);
  const [touche, setTouche] = useState(false);

  // Valeur modifiée de l'extérieur (réinitialisation, brouillon restauré…) : on resynchronise le texte.
  if (valeurCentimes !== valeurConnue) {
    setValeurConnue(valeurCentimes);
    if (analyser(texte, autoriserNegatif).centimes !== valeurCentimes) {
      setTexte(valeurCentimes === null ? '' : texteSaisieMontant(valeurCentimes));
    }
  }

  const analyse = analyser(texte, autoriserNegatif);
  const erreurAffichee = erreur ?? (touche ? (analyse.erreur ?? undefined) : undefined);

  return (
    <Champ libelle={libelle} aide={aide} erreur={erreurAffichee} obligatoire={obligatoire} {...(className ? { className } : {})}>
      {(a11y) => (
        <div className="relative">
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="next"
            className={clsx(
              CLASSES_SAISIE,
              'chiffres pr-9 text-right',
              taille === 'grand' ? 'min-h-14 text-montant-lg font-bold' : 'text-montant',
            )}
            value={texte}
            onChange={(e) => {
              const nouveau = e.target.value;
              setTexte(nouveau);
              const { centimes, erreur: probleme } = analyser(nouveau, autoriserNegatif);
              setValeurConnue(centimes);
              onChange(centimes, { invalide: probleme !== null });
            }}
            onBlur={(e) => {
              setTouche(true);
              const { centimes } = analyser(texte, autoriserNegatif);
              if (centimes !== null) setTexte(texteSaisieMontant(centimes));
              onBlur?.(e);
            }}
            {...props}
            {...a11y}
          />
          <span
            className={clsx(
              'pointer-events-none absolute inset-y-0 right-3 flex items-center text-encre-douce',
              taille === 'grand' && 'text-lg',
            )}
            aria-hidden="true"
          >
            {symbole}
          </span>
        </div>
      )}
    </Champ>
  );
}

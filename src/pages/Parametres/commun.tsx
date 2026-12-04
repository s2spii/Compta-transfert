/**
 * Briques communes aux sections des Paramètres : carte de section, formulaire synchronisé avec
 * les paramètres enregistrés, groupe de boutons radio, pied de formulaire.
 */
import { clsx } from 'clsx';
import { useEffect, useId, useState, type ReactNode } from 'react';
import type { Parametres } from '@/domaine/types';
import { Bouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';

export type IdSection = 'general' | 'calcul' | 'alertes' | 'securite' | 'sauvegarde' | 'synchronisation' | 'stockage' | 'demo' | 'a-propos';

export const SECTIONS: readonly { id: IdSection; libelle: string }[] = [
  { id: 'general', libelle: 'Général' },
  { id: 'calcul', libelle: 'Règles de calcul' },
  { id: 'alertes', libelle: 'Alertes' },
  { id: 'securite', libelle: 'Sécurité' },
  { id: 'sauvegarde', libelle: 'Sauvegarde' },
  { id: 'synchronisation', libelle: 'Synchronisation' },
  { id: 'stockage', libelle: 'Stockage' },
  { id: 'demo', libelle: 'Démonstration' },
  { id: 'a-propos', libelle: 'À propos' },
];

/** Signale à la page qu'une section a des modifications non enregistrées. */
export type SignalerModification = (id: IdSection, modifie: boolean) => void;

export function egal(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface ProprietesSection {
  id: IdSection;
  titre: string;
  intro?: ReactNode;
  children: ReactNode;
}

export function Section({ id, titre, intro, children }: ProprietesSection) {
  return (
    <Carte as="section" id={id} aria-labelledby={`${id}-titre`} titre={<span id={`${id}-titre`}>{titre}</span>} className="scroll-mt-20">
      {intro ? <div className="mb-5 flex max-w-prose flex-col gap-2 text-encre-douce">{intro}</div> : null}
      {children}
    </Carte>
  );
}

export interface FormulaireSection<T> {
  valeur: T;
  setValeur: (modifier: (precedente: T) => T) => void;
  modifie: boolean;
  annuler: () => void;
}

/**
 * État d'un formulaire de section, recalé sur les paramètres enregistrés : si les paramètres
 * changent ailleurs (autre onglet) et que l'utilisateur n'a rien modifié, le formulaire suit ;
 * sinon ses modifications sont conservées.
 */
export function useFormulaireSection<T>(
  id: IdSection,
  parametres: Parametres,
  extraire: (p: Parametres) => T,
  signaler: SignalerModification,
): FormulaireSection<T> {
  const [version, setVersion] = useState(parametres.version);
  const [base, setBase] = useState(() => extraire(parametres));
  const [valeur, setValeurBrute] = useState(base);
  if (parametres.version !== version) {
    const enregistree = extraire(parametres);
    setVersion(parametres.version);
    setBase(enregistree);
    if (egal(valeur, base)) setValeurBrute(enregistree);
  }
  const modifie = !egal(valeur, base);
  useEffect(() => {
    signaler(id, modifie);
  }, [id, modifie, signaler]);
  useEffect(() => () => signaler(id, false), [id, signaler]);
  return { valeur, setValeur: setValeurBrute, modifie, annuler: () => setValeurBrute(base) };
}

export interface OptionRadio<V extends string> {
  valeur: V;
  libelle: ReactNode;
  aide?: ReactNode;
}

/** Groupe de boutons radio accessible (fieldset + legend), lignes entières cliquables. */
export function ChoixRadio<V extends string>({
  legende,
  aide,
  options,
  valeur,
  onChange,
  className,
}: {
  legende: ReactNode;
  aide?: ReactNode;
  options: readonly OptionRadio<V>[];
  valeur: V;
  onChange: (valeur: V) => void;
  className?: string;
}) {
  const nom = useId();
  return (
    <fieldset className={clsx('flex flex-col gap-2', className)}>
      <legend className="mb-1 font-semibold">{legende}</legend>
      {aide ? <p className="-mt-1 mb-1 text-sm text-encre-douce">{aide}</p> : null}
      {options.map((o) => {
        const idOption = `${nom}-${o.valeur}`;
        const coche = o.valeur === valeur;
        return (
          <label
            key={o.valeur}
            htmlFor={idOption}
            className={clsx(
              'flex min-h-11 cursor-pointer items-start gap-3 rounded-champ border px-3 py-2.5 transition-colors',
              coche ? 'border-bic bg-bic-clair' : 'border-trait hover:bg-surface-2',
            )}
          >
            <input
              id={idOption}
              type="radio"
              name={nom}
              value={o.valeur}
              checked={coche}
              onChange={() => onChange(o.valeur)}
              className="mt-1 size-4 shrink-0 accent-[var(--bic)]"
              {...(o.aide ? { 'aria-describedby': `${idOption}-aide` } : {})}
            />
            <span className="flex flex-col gap-0.5">
              <span className="font-semibold">{o.libelle}</span>
              {o.aide ? (
                <span id={`${idOption}-aide`} className="text-sm text-encre-douce">
                  {o.aide}
                </span>
              ) : null}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

/** Boutons « Annuler les modifications » / « Enregistrer » d'une section. */
export function PiedFormulaire({ modifie, chargement, onAnnuler }: { modifie: boolean; chargement: boolean; onAnnuler: () => void }) {
  return (
    <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-trait pt-4">
      {modifie ? (
        <p className="mr-auto text-sm text-encre-douce" aria-live="polite">
          Modifications non enregistrées
        </p>
      ) : null}
      <Bouton variante="discret" onClick={onAnnuler} disabled={!modifie || chargement}>
        Annuler les modifications
      </Bouton>
      <Bouton type="submit" variante="principal" disabled={!modifie} chargement={chargement}>
        Enregistrer
      </Bouton>
    </div>
  );
}

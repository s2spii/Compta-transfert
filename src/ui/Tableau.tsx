/**
 * Tableau responsive : vrai `<table>` sur PC (≥ 768 px), cartes empilées sur mobile.
 */
import { clsx } from 'clsx';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

export interface ColonneTableau<T> {
  cle: string;
  entete: ReactNode;
  rendu: (ligne: T) => ReactNode;
  alignement?: 'gauche' | 'droite' | 'centre';
  /** Masque la colonne dans la vue en cartes (mobile). */
  masquerSurMobile?: boolean;
  /** Classes supplémentaires des cellules (ex. largeur). */
  classe?: string;
}

export interface ProprietesTableau<T> {
  colonnes: readonly ColonneTableau<T>[];
  lignes: readonly T[];
  cleLigne: (ligne: T) => string;
  /** Légende du tableau (`<caption>`), lue par les lecteurs d'écran. */
  legende: string;
  legendeVisible?: boolean;
  /** Contenu affiché quand `lignes` est vide. */
  vide?: ReactNode;
  /** Lien vers le détail : le contenu de la première colonne devient un lien. */
  lienLigne?: (ligne: T) => string;
  /** Titre de la carte mobile (défaut : première colonne). */
  titreCarte?: (ligne: T) => ReactNode;
  /** Ligne mise en évidence (ex. erreur). */
  classeLigne?: (ligne: T) => string | undefined;
  /**
   * Rendu compact d'une ligne sur mobile, à la place de la carte détaillée (toutes les colonnes) :
   * une ligne dense par élément pour les longues listes. Le contenu est placé dans un `<li>`
   * en `flex flex-wrap` (voir `ActionsRepliees` pour des actions repliées).
   */
  ligneMobile?: (ligne: T) => ReactNode;
  className?: string;
}

const ALIGNEMENTS = { gauche: 'text-left', droite: 'text-right', centre: 'text-center' } as const;

export function Tableau<T>({
  colonnes,
  lignes,
  cleLigne,
  legende,
  legendeVisible = false,
  vide,
  lienLigne,
  titreCarte,
  classeLigne,
  ligneMobile,
  className,
}: ProprietesTableau<T>) {
  if (lignes.length === 0 && vide !== undefined) return <>{vide}</>;
  const [premiere, ...autres] = colonnes;
  const contenuPremiere = (ligne: T) => {
    const contenu = premiere ? premiere.rendu(ligne) : null;
    return lienLigne ? (
      <Link to={lienLigne(ligne)} className="font-semibold text-bic underline-offset-4 hover:underline">
        {contenu}
      </Link>
    ) : (
      contenu
    );
  };

  return (
    <div className={className}>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-left">
          <caption className={clsx('pb-2 text-left font-semibold', !legendeVisible && 'sr-only')}>{legende}</caption>
          <thead>
            <tr className="border-b-2 border-trait-fort">
              {colonnes.map((c) => (
                <th key={c.cle} scope="col" className={clsx('px-3 py-2 text-sm font-semibold text-encre-douce', ALIGNEMENTS[c.alignement ?? 'gauche'], c.classe)}>
                  {c.entete}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lignes.map((ligne) => (
              <tr key={cleLigne(ligne)} className={clsx('border-b border-trait hover:bg-surface-2/60', classeLigne?.(ligne))}>
                {colonnes.map((c, index) => (
                  <td key={c.cle} className={clsx('px-3 py-2.5 align-middle', ALIGNEMENTS[c.alignement ?? 'gauche'], c.classe)}>
                    {index === 0 ? contenuPremiere(ligne) : c.rendu(ligne)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className={clsx('flex flex-col md:hidden', ligneMobile ? 'gap-1.5' : 'gap-2')} aria-label={legende}>
        {lignes.map((ligne) =>
          ligneMobile ? (
            <li
              key={cleLigne(ligne)}
              className={clsx('flex flex-wrap items-center gap-x-2 gap-y-1 rounded-bouton border border-trait bg-surface py-1 pl-3 pr-1', classeLigne?.(ligne))}
            >
              {ligneMobile(ligne)}
            </li>
          ) : (
            <li key={cleLigne(ligne)} className={clsx('rounded-bouton border border-trait bg-surface px-4 py-3', classeLigne?.(ligne))}>
              <div className="mb-1.5 font-semibold">{titreCarte ? titreCarte(ligne) : contenuPremiere(ligne)}</div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                {(titreCarte ? colonnes : autres)
                  .filter((c) => !c.masquerSurMobile)
                  .map((c) => (
                    <div key={c.cle} className="contents">
                      <dt className="text-sm text-encre-douce">{c.entete}</dt>
                      <dd className="text-right">{c.rendu(ligne)}</dd>
                    </div>
                  ))}
              </dl>
            </li>
          ),
        )}
      </ul>
    </div>
  );
}

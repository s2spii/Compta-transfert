/**
 * Composants de navigation dans une page : pagination, onglets, en-tête de page, barre de filtres.
 */
import { clsx } from 'clsx';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Bouton } from './Bouton';
import { IconeChevronDroite, IconeChevronGauche, IconeFiltre } from './icones';
import { typo } from './typographie';

// ─── Pagination ─────────────────────────────────────────────────────────────

export interface ProprietesPagination {
  total: number;
  offset: number;
  limite: number;
  onChange: (offset: number) => void;
  /** Nom des éléments au pluriel (« opérations »). */
  libelleElements?: string;
  className?: string;
}

export function Pagination({ total, offset, limite, onChange, libelleElements = 'éléments', className }: ProprietesPagination) {
  if (total === 0) return null;
  const debut = Math.min(offset + 1, total);
  const fin = Math.min(offset + limite, total);
  const page = Math.floor(offset / limite) + 1;
  const pages = Math.max(1, Math.ceil(total / limite));
  return (
    <nav aria-label="Pagination" className={clsx('flex flex-wrap items-center justify-between gap-3', className)}>
      <p className="text-encre-douce" aria-live="polite">
        <span className="chiffres">
          {debut}–{fin}
        </span>{' '}
        sur <span className="chiffres">{total}</span> {libelleElements}
      </p>
      <div className="flex items-center gap-2">
        <Bouton onClick={() => onChange(Math.max(0, offset - limite))} disabled={offset === 0} icone={<IconeChevronGauche />}>
          Précédent
        </Bouton>
        <span className="chiffres px-1 text-encre-douce">
          {page} / {pages}
        </span>
        <Bouton onClick={() => onChange(offset + limite)} disabled={fin >= total}>
          Suivant
          <IconeChevronDroite />
        </Bouton>
      </div>
    </nav>
  );
}

// ─── Onglets ────────────────────────────────────────────────────────────────

export interface Onglet<I extends string = string> {
  id: I;
  libelle: ReactNode;
  /** Pastille numérique (ex. nombre d'éléments). */
  compteur?: number;
}

export interface ProprietesOnglets<I extends string = string> {
  onglets: readonly Onglet<I>[];
  actif: I;
  onChange: (id: I) => void;
  /** Nom accessible de la liste d'onglets. */
  libelle: string;
  /** Contenu du panneau de l'onglet actif. */
  children?: ReactNode;
  className?: string;
}

/** Onglets accessibles (motif ARIA « tabs ») : flèches, Début, Fin. */
export function Onglets<I extends string = string>({ onglets, actif, onChange, libelle, children, className }: ProprietesOnglets<I>) {
  const id = useId();
  const refs = useRef<Map<I, HTMLButtonElement>>(new Map());
  const surTouche = (e: KeyboardEvent<HTMLButtonElement>) => {
    const index = onglets.findIndex((o) => o.id === actif);
    let cible = -1;
    if (e.key === 'ArrowRight') cible = (index + 1) % onglets.length;
    else if (e.key === 'ArrowLeft') cible = (index - 1 + onglets.length) % onglets.length;
    else if (e.key === 'Home') cible = 0;
    else if (e.key === 'End') cible = onglets.length - 1;
    if (cible < 0) return;
    e.preventDefault();
    const onglet = onglets[cible];
    if (!onglet) return;
    onChange(onglet.id);
    refs.current.get(onglet.id)?.focus();
  };
  return (
    <div className={className}>
      <div role="tablist" aria-label={libelle} className="flex gap-1 overflow-x-auto border-b border-trait">
        {onglets.map((o) => {
          const selectionne = o.id === actif;
          return (
            <button
              key={o.id}
              ref={(el) => {
                if (el) refs.current.set(o.id, el);
                else refs.current.delete(o.id);
              }}
              type="button"
              role="tab"
              id={`${id}-onglet-${o.id}`}
              aria-selected={selectionne}
              aria-controls={`${id}-panneau`}
              tabIndex={selectionne ? 0 : -1}
              onClick={() => onChange(o.id)}
              onKeyDown={surTouche}
              className={clsx(
                '-mb-px inline-flex min-h-11 items-center gap-2 border-b-[3px] px-4 font-semibold whitespace-nowrap',
                selectionne ? 'border-bic text-bic' : 'border-transparent text-encre-douce hover:text-encre',
              )}
            >
              {o.libelle}
              {o.compteur !== undefined ? <span className="chiffres rounded-full bg-surface-2 px-2 text-sm text-encre">{o.compteur}</span> : null}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" id={`${id}-panneau`} aria-labelledby={`${id}-onglet-${actif}`} tabIndex={0} className="pt-4">
        {children}
      </div>
    </div>
  );
}

// ─── En-tête de page ────────────────────────────────────────────────────────

export interface ProprietesEnTetePage {
  titre: string;
  description?: ReactNode;
  /** Boutons d'action principaux de la page. */
  actions?: ReactNode;
  /** Lien de retour (ex. vers la liste). */
  retour?: { vers: string; libelle: string };
  /** Met à jour `document.title` (défaut : vrai). */
  titreDocument?: boolean;
}

/** Titre de page (h1) avec le trait de marge rouge, signature de l'application. */
export function EnTetePage({ titre, description, actions, retour, titreDocument = true }: ProprietesEnTetePage) {
  useEffect(() => {
    if (titreDocument) document.title = `${titre} — Compta-Transfert`;
  }, [titre, titreDocument]);
  return (
    <header className="mb-5 flex flex-col gap-3 sm:mb-6">
      {retour ? (
        <Link to={retour.vers} className="inline-flex min-h-11 w-fit items-center gap-1 font-semibold text-bic hover:underline">
          <IconeChevronGauche taille={18} />
          {retour.libelle}
        </Link>
      ) : null}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="trait-marge flex flex-col gap-1 pl-4">
          <h1 className="text-2xl font-bold leading-tight sm:text-3xl">{titre}</h1>
          {description ? <div className="text-encre-douce">{typo(description)}</div> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}

// ─── Barre de filtres ───────────────────────────────────────────────────────

export interface ProprietesBarreFiltres {
  /** Champs de filtre (Selecteur, SelecteurDate, ChampTexte…). */
  children: ReactNode;
  /** Nombre de filtres actifs (affiché sur le bouton mobile). */
  nombreActifs: number;
  onReinitialiser: () => void;
  libelle?: string;
  className?: string;
}

/** Filtres toujours visibles sur PC, repliables sur mobile. */
export function BarreFiltres({ children, nombreActifs, onReinitialiser, libelle = 'Filtres', className }: ProprietesBarreFiltres) {
  const [ouvert, setOuvert] = useState(false);
  const id = useId();
  return (
    <section aria-label={libelle} className={clsx('rounded-carte border border-trait bg-surface p-3 sm:p-4', className)}>
      <div className="flex items-center justify-between gap-2 md:hidden">
        <Bouton aria-expanded={ouvert} aria-controls={id} onClick={() => setOuvert((o) => !o)} icone={<IconeFiltre />}>
          {libelle}
          {nombreActifs > 0 ? <span className="chiffres rounded-full bg-bic px-2 text-sm text-sur-bic">{nombreActifs}</span> : null}
        </Bouton>
        {nombreActifs > 0 ? (
          <Bouton variante="discret" onClick={onReinitialiser}>
            Réinitialiser
          </Bouton>
        ) : null}
      </div>
      <div id={id} className={clsx('mt-3 md:mt-0 md:block', ouvert ? 'block' : 'hidden')}>
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">{children}</div>
        <div className="mt-3 hidden justify-end md:flex">
          <Bouton variante="discret" onClick={onReinitialiser} disabled={nombreActifs === 0}>
            Réinitialiser les filtres
          </Bouton>
        </div>
      </div>
    </section>
  );
}

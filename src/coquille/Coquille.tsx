/**
 * Coquille de l'application : barre latérale (PC), en-tête (date du jour, état réseau),
 * barre de navigation basse (mobile), raccourci clavier `N`, indicateur de chargement de page.
 */
import { clsx } from 'clsx';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { NavLink, Outlet, ScrollRestoration, useLocation, useNavigate, useNavigation } from 'react-router';
import { chemins } from '@/chemins';
import { BoutonVerrouiller } from '@/securite/BoutonVerrouiller';
import { aujourdhui, formaterJour, type Jour } from '@/domaine/dates';
import { LienBouton } from '@/ui/Bouton';
import { Dialogue } from '@/ui/Dialogue';
import { useEnLigne } from '@/ui/hooks';
import { IconeEnLigne, IconeHorsLigne, IconeMenu, IconePlus } from '@/ui/icones';
import { NAVIGATION_BASSE, NAVIGATION_PLUS, NAVIGATION_PRINCIPALE, NAVIGATION_SECONDAIRE, type EntreeNavigation } from './navigation';

// ─── Jour courant (se met à jour à minuit) ──────────────────────────────────

function abonnerJour(rappel: () => void): () => void {
  const minuterie = setInterval(rappel, 60_000);
  document.addEventListener('visibilitychange', rappel);
  return () => {
    clearInterval(minuterie);
    document.removeEventListener('visibilitychange', rappel);
  };
}

export function useJourCourant(): Jour {
  return useSyncExternalStore(abonnerJour, () => aujourdhui(), () => aujourdhui());
}

// ─── Raccourci « N » : nouvelle opération ───────────────────────────────────

function estChampDeSaisie(cible: EventTarget | null): boolean {
  if (!(cible instanceof HTMLElement)) return false;
  return cible.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(cible.tagName) || cible.closest('dialog[open]') !== null;
}

function useRaccourciNouvelleOperation(): void {
  const naviguer = useNavigate();
  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'n' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (estChampDeSaisie(e.target) || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      void naviguer(chemins.nouvelleOperation);
    };
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  }, [naviguer]);
}

// ─── Éléments ───────────────────────────────────────────────────────────────

function Marque() {
  return (
    <span className="flex items-center gap-2.5 font-bold">
      <img src="/icone.svg" alt="" width={32} height={32} className="rounded-md" />
      <span className="text-lg leading-tight">Compta-Transfert</span>
    </span>
  );
}

function IndicateurReseau() {
  const enLigne = useEnLigne();
  return (
    <span
      role="status"
      title={enLigne ? 'Connexion disponible' : 'Hors ligne : vos données restent enregistrées sur cet appareil.'}
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-semibold',
        enLigne ? 'bg-succes-fond text-succes' : 'bg-attention-fond text-attention',
      )}
    >
      {enLigne ? <IconeEnLigne taille={16} /> : <IconeHorsLigne taille={16} />}
      {enLigne ? 'En ligne' : 'Hors ligne'}
    </span>
  );
}

function LienLateral({ entree }: { entree: EntreeNavigation }) {
  const Icone = entree.icone;
  return (
    <NavLink
      to={entree.vers}
      end={entree.exact ?? false}
      className={({ isActive }) =>
        clsx(
          'flex min-h-11 items-center gap-3 rounded-bouton px-3 font-semibold transition-colors',
          isActive ? 'bg-bic-clair text-bic' : 'text-encre-douce hover:bg-surface-2 hover:text-encre',
        )
      }
    >
      <Icone />
      {entree.libelle}
    </NavLink>
  );
}

function BarreLaterale() {
  return (
    <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col gap-5 overflow-y-auto border-r border-trait bg-surface px-3 py-4 pc:flex">
      <div className="px-2">
        <Marque />
      </div>
      <LienBouton to={chemins.nouvelleOperation} variante="principal" icone={<IconePlus />} pleineLargeur className="whitespace-nowrap">
        Nouvelle opération
        <kbd className="ml-auto rounded border border-sur-bic/40 px-1.5 text-xs font-semibold" aria-label="raccourci N">
          N
        </kbd>
      </LienBouton>
      <nav aria-label="Navigation principale" className="flex flex-col gap-1">
        {NAVIGATION_PRINCIPALE.map((e) => (
          <LienLateral key={e.vers} entree={e} />
        ))}
      </nav>
      <nav aria-label="Administration" className="mt-auto flex flex-col gap-1 border-t border-trait pt-3">
        {NAVIGATION_SECONDAIRE.map((e) => (
          <LienLateral key={e.vers} entree={e} />
        ))}
      </nav>
      {/* Visible uniquement si un code PIN est défini (Paramètres › Sécurité). */}
      <BoutonVerrouiller pleineLargeur />
    </aside>
  );
}

function BarreBasse({ onPlus }: { onPlus: () => void }) {
  const lien = (entree: EntreeNavigation) => {
    const Icone = entree.icone;
    return (
      <NavLink
        key={entree.vers}
        to={entree.vers}
        end={entree.exact ?? false}
        className={({ isActive }) =>
          clsx(
            'flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-semibold',
            isActive ? 'text-bic' : 'text-encre-douce',
          )
        }
      >
        <Icone taille={22} />
        {entree.libelle}
      </NavLink>
    );
  };
  const [accueil, journee, balances] = NAVIGATION_BASSE;
  return (
    <nav
      aria-label="Navigation principale"
      className="zone-securisee-bas fixed inset-x-0 bottom-0 z-40 flex items-stretch border-t border-trait bg-surface px-1 pc:hidden"
    >
      {accueil ? lien(accueil) : null}
      {journee ? lien(journee) : null}
      <div className="flex flex-1 items-start justify-center">
        <NavLink
          to={chemins.nouvelleOperation}
          className="-mt-5 flex size-16 flex-col items-center justify-center rounded-full bg-bic text-xs font-bold text-sur-bic shadow-flottante ring-4 ring-papier"
        >
          <IconePlus taille={24} />
          Saisie
        </NavLink>
      </div>
      {balances ? lien(balances) : null}
      <button type="button" onClick={onPlus} className="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-semibold text-encre-douce">
        <IconeMenu taille={22} />
        Plus
      </button>
    </nav>
  );
}

function MenuPlus({ ouvert, onFermer }: { ouvert: boolean; onFermer: () => void }) {
  return (
    <Dialogue ouvert={ouvert} onFermer={onFermer} titre="Toutes les pages" variante="feuille">
      <nav aria-label="Autres pages">
        <ul className="grid grid-cols-2 gap-2">
          {NAVIGATION_PLUS.map((e) => {
            const Icone = e.icone;
            return (
              <li key={e.vers}>
                <NavLink
                  to={e.vers}
                  onClick={onFermer}
                  className={({ isActive }) =>
                    clsx(
                      'flex min-h-14 items-center gap-3 rounded-bouton border px-3 font-semibold',
                      isActive ? 'border-bic bg-bic-clair text-bic' : 'border-trait text-encre',
                    )
                  }
                >
                  <Icone />
                  {e.libelle}
                </NavLink>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="mt-4">
        <BoutonVerrouiller pleineLargeur />
      </div>
    </Dialogue>
  );
}

/** Mise en page commune à toutes les routes. */
export function Coquille() {
  const jour = useJourCourant();
  const navigation = useNavigation();
  const emplacement = useLocation();
  const [menuOuvert, setMenuOuvert] = useState(false);
  useRaccourciNouvelleOperation();

  return (
    <div className="flex min-h-dvh">
      <a
        href="#contenu"
        className="sr-only z-50 rounded-bouton bg-bic px-4 py-3 font-semibold text-sur-bic focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Aller au contenu
      </a>
      <BarreLaterale />
      <div className="flex min-w-0 flex-1 flex-col">
        {navigation.state === 'loading' ? (
          <div className="fixed inset-x-0 top-0 z-50 h-1 animate-pulse bg-bic" role="progressbar" aria-label="Chargement de la page" />
        ) : null}
        <header className="sticky top-0 z-30 flex min-h-14 items-center justify-between gap-3 border-b border-trait bg-papier/95 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <img src="/icone.svg" alt="Compta-Transfert" width={28} height={28} className="rounded-md pc:hidden" />
            <p className="text-encre-douce first-letter:uppercase">
              <time dateTime={jour}>
                <span className="sm:hidden">{formaterJour(jour, 'abrege')}</span>
                <span className="hidden sm:inline">{formaterJour(jour, 'complet')}</span>
              </time>
            </p>
          </div>
          <IndicateurReseau />
        </header>
        <main id="contenu" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 pb-28 pt-5 outline-none sm:px-6 pc:pb-10">
          <Outlet />
        </main>
      </div>
      <BarreBasse onPlus={() => setMenuOuvert(true)} />
      <MenuPlus key={emplacement.pathname} ouvert={menuOuvert} onFermer={() => setMenuOuvert(false)} />
      <ScrollRestoration />
    </div>
  );
}

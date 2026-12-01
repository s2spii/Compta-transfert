/**
 * Écran d'erreur des routes (erreur de rendu, module de page non chargé hors ligne…).
 */
import { isRouteErrorResponse, useRouteError } from 'react-router';
import { chemins } from '@/chemins';
import { Bouton, LienBouton } from '@/ui/Bouton';
import { EtatVide } from '@/ui/Etats';
import Introuvable from '@/pages/Introuvable';

export function ErreurRoute() {
  const erreur = useRouteError();
  if (isRouteErrorResponse(erreur) && erreur.status === 404) return <Introuvable />;
  const detail = erreur instanceof Error ? erreur.message : String(erreur);
  return (
    <div className="mx-auto max-w-2xl p-6">
      <EtatVide
        titre="Cette page n’a pas pu s’afficher"
        message={
          <>
            <p>Vos données ne sont pas touchées : elles restent enregistrées sur cet appareil.</p>
            <p className="mt-2">Rechargez la page. Si le problème persiste après une mise à jour, fermez puis rouvrez l’application.</p>
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer">Détail technique</summary>
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap">{detail}</pre>
            </details>
          </>
        }
        action={
          <div className="flex flex-wrap gap-2">
            <Bouton variante="principal" onClick={() => window.location.reload()}>
              Recharger la page
            </Bouton>
            <LienBouton to={chemins.accueil} reloadDocument>
              Retour à l’accueil
            </LienBouton>
          </div>
        }
      />
    </div>
  );
}

/** Affiché pendant le tout premier chargement d'une page (module différé). */
export function ChargementInitial() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-papier" role="status">
      <span className="text-encre-douce">Chargement de Compta-Transfert…</span>
    </div>
  );
}

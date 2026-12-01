/**
 * Écran de verrouillage plein écran (D-12) : champ « Code PIN » (clavier physique, Entrée),
 * pavé numérique tactile, annonces `aria-live`, temporisation affichée avec compte à rebours.
 */
import { clsx } from 'clsx';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { messageErreur } from '@/donnees/erreurs';
import { useActionUnique } from '@/ui/actionUnique';
import { IconeEffacer, IconeValider } from './icones';
import { LONGUEUR_MAX_PIN, messageFormatPin } from './pin';
import { messageEchec, tenterDeverrouillage } from './verrouillage';

const TOUCHES = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

/** Horloge rafraîchie chaque seconde, seulement quand c'est utile (compte à rebours). */
function useMaintenant(actif: boolean): number {
  const [maintenant, setMaintenant] = useState(() => Date.now());
  useEffect(() => {
    if (!actif) return;
    const rafraichir = () => setMaintenant(Date.now());
    const immediat = window.setTimeout(rafraichir, 0);
    const minuterie = window.setInterval(rafraichir, 1000);
    return () => {
      window.clearTimeout(immediat);
      window.clearInterval(minuterie);
    };
  }, [actif]);
  return maintenant;
}

function formaterCompteARebours(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export interface ProprietesEcranVerrouillage {
  poste: string;
  /** Temporisation en cours (persistée dans les paramètres). */
  bloqueJusquA: string | null;
  onDeverrouille: () => void;
}

export function EcranVerrouillage({ poste, bloqueJusquA, onDeverrouille }: ProprietesEcranVerrouillage) {
  const id = useId();
  const champ = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  // Revue K (défaut n° 2) : un seul essai à la fois (verrou synchrone : double Entrée, double clic).
  const essai = useActionUnique();
  const verification = essai.enCours;
  const maintenant = useMaintenant(bloqueJusquA !== null);
  const restantMs = bloqueJusquA ? Date.parse(bloqueJusquA) - maintenant : 0;
  const bloque = restantMs > 0;
  const desactive = bloque || verification;

  // Focus sur le champ avec un pointeur précis (PC) ; sur mobile, le pavé à l'écran suffit
  // (pas de clavier virtuel qui recouvrirait le pavé).
  useEffect(() => {
    if (!desactive && window.matchMedia?.('(pointer: fine)').matches) champ.current?.focus();
  }, [desactive]);

  const saisir = (valeur: string) => {
    setCode(valeur.replace(/\D/g, '').slice(0, LONGUEUR_MAX_PIN));
  };

  const soumettre = (e?: FormEvent) => {
    e?.preventDefault();
    if (desactive) return;
    const probleme = messageFormatPin(code);
    if (probleme) {
      setMessage(probleme);
      return;
    }
    void essai.executer(async () => {
      setMessage(null);
      try {
        const resultat = await tenterDeverrouillage(code);
        setCode('');
        if (resultat.ok) {
          onDeverrouille();
          return;
        }
        setMessage(messageEchec(resultat));
      } catch (erreur) {
        setMessage(messageErreur(erreur));
      }
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${id}-titre`}
      aria-describedby={`${id}-consigne`}
      className="fixed inset-0 z-[100] flex overflow-y-auto overscroll-contain bg-papier"
    >
      <div className="m-auto flex w-full max-w-sm flex-col gap-6 px-5 py-8 zone-securisee-bas">
        <div className="flex items-center gap-3">
          <img src="/icone.svg" alt="" width={40} height={40} className="rounded-lg" />
          <div className="min-w-0">
            <p className="font-bold leading-tight">Compta-Transfert</p>
            <p className="truncate text-sm text-encre-douce">{poste}</p>
          </div>
        </div>

        <div className="trait-marge flex flex-col gap-1 pl-4">
          <h1 id={`${id}-titre`} className="text-2xl font-bold leading-tight">
            Application verrouillée
          </h1>
          <p id={`${id}-consigne`} className="text-encre-douce">
            Saisissez votre code PIN pour reprendre.
          </p>
        </div>

        <form onSubmit={soumettre} className="flex flex-col gap-3" noValidate>
          <label htmlFor={`${id}-code`} className="font-semibold">
            Code PIN
          </label>
          <input
            ref={champ}
            id={`${id}-code`}
            name="pin"
            type="password"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="off"
            spellCheck={false}
            maxLength={LONGUEUR_MAX_PIN}
            value={code}
            onChange={(e) => saisir(e.target.value)}
            disabled={desactive}
            aria-describedby={`${id}-message`}
            className="chiffres block min-h-14 w-full rounded-champ border-2 border-trait-fort bg-surface px-4 text-center text-3xl tracking-[0.4em] text-encre disabled:opacity-60"
          />

          <p id={`${id}-message`} role="status" aria-live="polite" className={clsx('min-h-6 font-semibold', message ? 'text-critique' : 'text-encre-douce')}>
            {message ?? (verification ? 'Vérification…' : '')}
          </p>
          {bloque ? (
            <p className="rounded-champ bg-attention-fond px-3 py-2 font-semibold text-attention">
              Trop d’essais : nouvel essai possible dans <span className="chiffres">{formaterCompteARebours(restantMs)}</span>.
            </p>
          ) : null}

          <div className="grid grid-cols-3 gap-3" role="group" aria-label="Pavé numérique">
            {TOUCHES.map((chiffre) => (
              <ToucheChiffre key={chiffre} chiffre={chiffre} desactive={desactive} onClick={() => saisir(code + chiffre)} />
            ))}
            <button
              type="button"
              aria-label="Effacer le dernier chiffre"
              disabled={desactive || code === ''}
              onClick={() => saisir(code.slice(0, -1))}
              className="inline-flex h-16 items-center justify-center rounded-bouton text-encre-douce transition-colors hover:bg-surface-2 active:bg-surface-2 disabled:opacity-40"
            >
              <IconeEffacer taille={26} />
            </button>
            <ToucheChiffre chiffre="0" desactive={desactive} onClick={() => saisir(`${code}0`)} />
            <button
              type="submit"
              aria-label="Déverrouiller"
              disabled={desactive}
              aria-busy={verification || undefined}
              className="inline-flex h-16 items-center justify-center rounded-bouton bg-bic text-sur-bic transition-colors hover:bg-bic-survol disabled:opacity-50"
            >
              {verification ? (
                <span className="size-5 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden="true" />
              ) : (
                <IconeValider taille={28} />
              )}
            </button>
          </div>
        </form>

        <details className="rounded-carte border border-trait bg-surface px-4 py-1 text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-bic">Code oublié ?</summary>
          <div className="flex flex-col gap-2 pb-3 text-encre-douce">
            <p>Le code ne peut pas être récupéré : il n’est enregistré nulle part en clair.</p>
            <p>
              Pour repartir de zéro, effacez les données de ce site dans les réglages du navigateur (toutes les données locales seront
              supprimées), puis restaurez votre dernière sauvegarde depuis Paramètres › Sauvegarde.
            </p>
          </div>
        </details>
      </div>
    </div>
  );
}

function ToucheChiffre({ chiffre, desactive, onClick }: { chiffre: string; desactive: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={desactive}
      onClick={onClick}
      className="chiffres inline-flex h-16 items-center justify-center rounded-bouton border border-trait bg-surface text-2xl font-semibold text-encre transition-colors hover:bg-surface-2 active:bg-bic-clair disabled:opacity-50"
    >
      {chiffre}
    </button>
  );
}

/** Historique d'une opération : qui, quand, quoi, avec les valeurs avant / après. */
import { useLiveQuery } from 'dexie-react-hooks';
import { formaterDateHeure } from '@/domaine/dates';
import { historiqueEntite } from '@/donnees/audit';
import { Carte } from '@/ui/Carte';
import { Squelette } from '@/ui/Etats';
import { versLignesHistorique } from './historique';

export function HistoriqueOperation({ operationId }: { operationId: string }) {
  const lignes = useLiveQuery(async () => versLignesHistorique(await historiqueEntite('operation', operationId)), [operationId]);
  return (
    <Carte titre="Historique">
      {!lignes ? (
        <Squelette lignes={2} />
      ) : lignes.length === 0 ? (
        <p className="text-encre-douce">Aucun événement enregistré pour cette opération.</p>
      ) : (
        <ol className="flex flex-col gap-4">
          {lignes.map((l) => (
            <li key={l.id} className="border-l-2 border-trait-fort pl-4">
              <p className="font-semibold">{l.resume}</p>
              <p className="chiffres text-sm text-encre-douce">
                {formaterDateHeure(l.quand)} · {l.qui}
              </p>
              {l.changements.length > 0 ? (
                <ul className="mt-1.5 flex flex-col gap-0.5 text-sm">
                  {l.changements.map((c) => (
                    <li key={c.champ}>
                      <span className="text-encre-douce">{c.champ} :</span> <span className="chiffres">{c.avant}</span> → <span className="chiffres font-semibold">{c.apres}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </Carte>
  );
}

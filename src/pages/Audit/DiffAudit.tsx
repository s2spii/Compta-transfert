/**
 * Présentation lisible d'une entrée d'audit : avant / après champ par champ.
 */
import { clsx } from 'clsx';
import { useState } from 'react';
import { Link } from 'react-router';
import type { AuditEntree } from '@/domaine/types';
import { CaseACocher } from '@/ui/Champ';
import { calculerDiff, estLigneTechnique, type LigneDiff, type TypeDiff } from './diff';
import { lienEntite } from './outils';

const LIBELLES_TYPE_DIFF: Record<TypeDiff, string> = {
  ajoute: 'Ajouté',
  supprime: 'Retiré',
  modifie: 'Modifié',
  inchange: 'Inchangé',
};

const CLASSES_TYPE_DIFF: Record<TypeDiff, string> = {
  ajoute: 'bg-succes-fond text-succes',
  supprime: 'bg-critique-fond text-critique',
  modifie: 'bg-attention-fond text-attention',
  inchange: 'bg-surface-2 text-encre-douce',
};

export function TableauDiff({ lignes }: { lignes: readonly LigneDiff[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[32rem] border-collapse text-left">
        <caption className="sr-only">Champs modifiés, avant et après</caption>
        <thead>
          <tr className="border-b border-trait text-sm text-encre-douce">
            <th scope="col" className="py-1.5 pr-3 font-semibold">
              Champ
            </th>
            <th scope="col" className="py-1.5 pr-3 font-semibold">
              Avant
            </th>
            <th scope="col" className="py-1.5 font-semibold">
              Après
            </th>
          </tr>
        </thead>
        <tbody>
          {lignes.map((l) => (
            <tr key={l.chemin} className="border-b border-trait/60 align-top last:border-0">
              <th scope="row" className="py-2 pr-3 font-semibold">
                {l.libelle}
                <span className={clsx('ml-2 rounded-full px-2 py-0.5 text-xs font-semibold', CLASSES_TYPE_DIFF[l.type])}>{LIBELLES_TYPE_DIFF[l.type]}</span>
              </th>
              <td className={clsx('chiffres py-2 pr-3 break-words', l.type === 'supprime' || l.type === 'modifie' ? 'text-critique' : 'text-encre-douce')}>{l.avant ?? '—'}</td>
              <td className={clsx('chiffres py-2 break-words', l.type === 'ajoute' || l.type === 'modifie' ? 'font-semibold text-succes' : 'text-encre-douce')}>{l.apres ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Détail d'une entrée : diff, lien vers l'entité. */
export function DetailEntreeAudit({ entree, entiteExiste }: { entree: AuditEntree; entiteExiste: boolean }) {
  const [technique, setTechnique] = useState(false);
  const diff = calculerDiff(entree.avant, entree.apres);
  const utiles = diff.filter((l) => l.type !== 'inchange');
  const visibles = (technique ? diff : utiles.filter((l) => !estLigneTechnique(l))).filter((l) => technique || l.type !== 'inchange');
  const lien = entiteExiste ? lienEntite(entree) : null;
  const aDesDonnees = entree.avant !== undefined || entree.apres !== undefined;
  const resteTechnique = utiles.some(estLigneTechnique);

  return (
    <div className="flex flex-col gap-3">
      {lien ? (
        <p>
          <Link to={lien} className="inline-flex min-h-11 items-center font-semibold text-bic underline-offset-4 hover:underline">
            Ouvrir l’élément concerné
          </Link>
        </p>
      ) : entree.entiteId && ['operation', 'depot'].includes(entree.entite) ? (
        <p className="text-sm text-encre-douce">L’élément n’existe plus (supprimé définitivement).</p>
      ) : null}
      {!aDesDonnees ? (
        <p className="text-encre-douce">Cette entrée ne contient pas de détail avant / après.</p>
      ) : visibles.length === 0 ? (
        <p className="text-encre-douce">Aucun champ visible n’a changé.</p>
      ) : (
        <TableauDiff lignes={visibles} />
      )}
      {resteTechnique || technique ? (
        <CaseACocher libelle="Afficher aussi les détails techniques et les champs inchangés" coche={technique} onChange={setTechnique} />
      ) : null}
    </div>
  );
}

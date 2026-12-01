/**
 * Évolution des balances : bascule jour / semaine / mois, courbes (une par opérateur + total),
 * légende interactive et alternative textuelle (résumé + tableau des valeurs).
 */
import { lazy, Suspense, useMemo, useState } from 'react';
import { agregerParPeriode, type Mouvement, type PointPeriode } from '@/domaine/calculs/balances';
import { aujourdhui, debutMois, debutSemaine, decalerJour, decalerMois, formaterJour, formaterMois } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { Carte } from '@/ui/Carte';
import { EtatVide, Squelette } from '@/ui/Etats';
import { SERIES_BALANCE, type CleSerie, type PointGraphique } from './series';

const chargerGraphique = () => import('./GraphiqueBalance');
const GraphiqueBalance = lazy(chargerGraphique);

/**
 * Lance le chargement du graphique (Recharts, ≈ 400 Ko) sans attendre les données : il se fait
 * pendant la lecture de l'historique au lieu de s'y ajouter. Appelé à l'ouverture de la page.
 */
export function prechargerGraphique(): void {
  void chargerGraphique().catch(() => undefined);
}

export type Granularite = 'jour' | 'semaine' | 'mois';

const OPTIONS: { valeur: Granularite; libelle: string; description: string }[] = [
  { valeur: 'jour', libelle: 'Jour', description: '30 derniers jours' },
  { valeur: 'semaine', libelle: 'Semaine', description: '12 dernières semaines' },
  { valeur: 'mois', libelle: 'Mois', description: '12 derniers mois' },
];

export function libellePoint(p: Pick<PointPeriode, 'cle' | 'debut'>, g: Granularite): string {
  if (g === 'mois') return formaterMois(p.cle);
  if (g === 'semaine') return `sem. du ${formaterJour(p.debut, 'abrege')}`;
  return formaterJour(p.cle, 'abrege');
}

/** Période affichée pour chaque granularité (fin = aujourd'hui, incluse). */
export function periodeGraphique(g: Granularite, maintenant: Date = new Date()): { debut: string; fin: string } {
  const fin = aujourdhui(maintenant);
  if (g === 'jour') return { debut: decalerJour(fin, -29), fin };
  if (g === 'semaine') return { debut: debutSemaine(decalerJour(fin, -77)), fin };
  return { debut: debutMois(decalerMois(fin, -11)), fin };
}

export function construirePoints(journal: readonly Mouvement[], g: Granularite, maintenant?: Date): PointGraphique[] {
  const { debut, fin } = periodeGraphique(g, maintenant);
  return agregerParPeriode(journal, g, { remplirTrous: true, debut, fin }).map((p) => ({
    cle: p.cle,
    libelle: libellePoint(p, g),
    WU: p.balanceFinParOperateurCentimes.WU,
    RIA: p.balanceFinParOperateurCentimes.RIA,
    MG: p.balanceFinParOperateurCentimes.MG,
    global: p.balanceFinGlobaleCentimes,
  }));
}

export function resumeEvolution(points: readonly PointGraphique[], g: Granularite): string {
  const premier = points[0];
  const dernier = points[points.length - 1];
  if (!premier || !dernier) return 'Aucune donnée sur la période.';
  const unite = g === 'jour' ? 'jours' : g === 'semaine' ? 'semaines' : 'mois';
  return `Sur ${points.length} ${unite} (de ${premier.libelle} à ${dernier.libelle}), la balance totale passe de ${formaterMontant(premier.global)} à ${formaterMontant(dernier.global)}.`;
}

export function EvolutionBalance({ journal }: { journal: readonly Mouvement[] }) {
  const [granularite, setGranularite] = useState<Granularite>('jour');
  const [visibles, setVisibles] = useState<ReadonlySet<CleSerie>>(() => new Set(SERIES_BALANCE.map((s) => s.cle)));
  const points = useMemo(() => construirePoints(journal, granularite), [journal, granularite]);
  const actif = OPTIONS.find((o) => o.valeur === granularite);

  const basculer = (cle: CleSerie) =>
    setVisibles((v) => {
      const suivant = new Set(v);
      if (suivant.has(cle)) {
        if (suivant.size > 1) suivant.delete(cle);
      } else suivant.add(cle);
      return suivant;
    });

  return (
    <Carte titre="Évolution des balances" registre>
      {journal.length === 0 ? (
        <EtatVide titre="Pas encore de mouvement" message="Le graphique apparaîtra dès la première opération validée." />
      ) : (
        <figure className="flex flex-col gap-3" aria-labelledby="legende-evolution">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div role="group" aria-label="Période d’agrégation" className="inline-flex overflow-hidden rounded-bouton border border-trait-fort">
              {OPTIONS.map((o) => (
                <button
                  key={o.valeur}
                  type="button"
                  aria-pressed={granularite === o.valeur}
                  onClick={() => setGranularite(o.valeur)}
                  className={`min-h-11 px-4 font-semibold ${granularite === o.valeur ? 'bg-bic text-sur-bic' : 'bg-surface text-encre hover:bg-surface-2'}`}
                >
                  {o.libelle}
                </button>
              ))}
            </div>
            <ul className="flex flex-wrap gap-2" aria-label="Séries affichées">
              {SERIES_BALANCE.map((s) => (
                <li key={s.cle}>
                  <button
                    type="button"
                    aria-pressed={visibles.has(s.cle)}
                    onClick={() => basculer(s.cle)}
                    className={`inline-flex min-h-11 items-center gap-2 rounded-bouton border px-3 ${visibles.has(s.cle) ? 'border-trait-fort bg-surface' : 'border-trait bg-surface-2 text-encre-douce line-through'}`}
                  >
                    <svg width="22" height="8" aria-hidden="true">
                      <line x1="0" y1="4" x2="22" y2="4" stroke={s.couleur} strokeWidth={s.epaisseur} strokeDasharray={s.tirets} />
                    </svg>
                    {s.libelle}
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <figcaption id="legende-evolution" className="text-encre-douce">
            Balance de fin de période ({actif?.description}). {resumeEvolution(points, granularite)}
          </figcaption>
          <Suspense fallback={<Squelette lignes={4} libelle="Chargement du graphique…" />}>
            <GraphiqueBalance points={points} visibles={visibles} />
          </Suspense>
          <details>
            <summary className="min-h-11 cursor-pointer py-2 font-semibold text-bic">Afficher les valeurs sous forme de tableau</summary>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <caption className="sr-only">Balances de fin de période ({actif?.description})</caption>
                <thead>
                  <tr className="border-b-2 border-trait-fort">
                    <th scope="col" className="px-3 py-2 text-sm text-encre-douce">
                      Période
                    </th>
                    {SERIES_BALANCE.map((s) => (
                      <th key={s.cle} scope="col" className="px-3 py-2 text-right text-sm text-encre-douce">
                        {s.libelle}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {points.map((p) => (
                    <tr key={p.cle} className="border-b border-trait">
                      <th scope="row" className="px-3 py-1.5 text-left font-normal">
                        {p.libelle}
                      </th>
                      {SERIES_BALANCE.map((s) => (
                        <td key={s.cle} className="chiffres px-3 py-1.5 text-right">
                          {formaterMontant(p[s.cle])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </figure>
      )}
    </Carte>
  );
}


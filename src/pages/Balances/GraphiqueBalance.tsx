/**
 * Courbes d'évolution des balances (Recharts, chargé à la demande). Une courbe par opérateur
 * + le total. Infobulle : toutes les séries à la date survolée ou ciblée au clavier.
 */
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import { formaterMontant } from '@/domaine/montants';
import { SERIES_BALANCE, type CleSerie, type PointGraphique } from './series';

const FORMAT_AXE = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });

function Infobulle({ active, payload, label, visibles }: TooltipContentProps & { visibles: ReadonlySet<CleSerie> }) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload as PointGraphique | undefined;
  return (
    <div className="rounded-champ border border-trait-fort bg-surface p-3 shadow-flottante">
      <p className="mb-1 font-semibold">{point?.libelle ?? String(label)}</p>
      <ul className="flex flex-col gap-1">
        {SERIES_BALANCE.filter((s) => visibles.has(s.cle)).map((s) => (
          <li key={s.cle} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2">
              <svg width="18" height="6" aria-hidden="true">
                <line x1="0" y1="3" x2="18" y2="3" stroke={s.couleur} strokeWidth={s.epaisseur} strokeDasharray={s.tirets} />
              </svg>
              <span className="text-encre-douce">{s.libelle}</span>
            </span>
            <span className="chiffres font-bold">{formaterMontant(point?.[s.cle] ?? 0)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface PropsGraphiqueBalance {
  points: readonly PointGraphique[];
  visibles: ReadonlySet<CleSerie>;
}

export default function GraphiqueBalance({ points, visibles }: PropsGraphiqueBalance) {
  return (
    <ResponsiveContainer width="100%" height={320} initialDimension={{ width: 640, height: 320 }}>
      <LineChart data={[...points]} margin={{ top: 8, right: 16, bottom: 4, left: 4 }} accessibilityLayer>
        <CartesianGrid stroke="var(--color-trait)" strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="libelle" tick={{ fill: 'var(--color-encre-douce)', fontSize: 13 }} tickLine={false} axisLine={{ stroke: 'var(--color-trait-fort)' }} minTickGap={28} />
        <YAxis
          width={72}
          tick={{ fill: 'var(--color-encre-douce)', fontSize: 13 }}
          tickLine={false}
          axisLine={false}
          tickFormatter={(c: number) => FORMAT_AXE.format(c / 100)}
        />
        <Tooltip content={(p) => <Infobulle {...p} visibles={visibles} />} cursor={{ stroke: 'var(--color-encre-douce)', strokeWidth: 1 }} />
        {SERIES_BALANCE.filter((s) => visibles.has(s.cle)).map((s) => (
          <Line
            key={s.cle}
            type="linear"
            dataKey={s.cle}
            name={s.libelle}
            stroke={s.couleur}
            strokeWidth={s.epaisseur}
            strokeDasharray={s.tirets}
            dot={false}
            activeDot={{ r: 5, stroke: 'var(--color-surface)', strokeWidth: 2 }}
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

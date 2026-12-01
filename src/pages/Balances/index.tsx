/**
 * Balances : balance courante par opérateur, évolution, saisie d'une balance constatée,
 * historique chronologique traçable et exports.
 */
import { useEffect } from 'react';
import { formaterDateHeure } from '@/domaine/dates';
import { OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import { BadgeOperateur } from '@/ui/Badge';
import { Carte } from '@/ui/Carte';
import { Squelette } from '@/ui/Etats';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { EnTetePage } from '@/ui/Navigation';
import { useDonneesBalances } from './donnees';
import { EvolutionBalance, prechargerGraphique } from './EvolutionBalance';
import { HistoriqueBalance } from './HistoriqueBalance';
import { SaisieConstatee } from './SaisieConstatee';

export default function PageBalances() {
  const donnees = useDonneesBalances();
  useEffect(prechargerGraphique, []);
  const dernier = donnees?.journal[donnees.journal.length - 1];
  return (
    <div className="flex flex-col gap-5">
      <EnTetePage
        titre="Balances"
        description={dernier ? `Montants dus aux opérateurs. Dernier mouvement : ${formaterDateHeure(dernier.horodatage)}.` : 'Montants dus aux opérateurs, évolution et historique.'}
      />
      {!donnees ? (
        <Squelette lignes={6} />
      ) : (
        <>
          <section aria-labelledby="titre-courantes" className="flex flex-col gap-3">
            <h2 id="titre-courantes" className="sr-only">
              Balances courantes
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 pc:grid-cols-4">
              {OPERATEURS_ORDONNES.map((op) => (
                <Carte key={op} as="article" niveauTitre={3} titre={<BadgeOperateur operateur={op} format="long" />} registre>
                  <p className="text-encre-douce">Balance courante</p>
                  <MontantAffiche centimes={donnees.balances.parOperateurCentimes[op]} taille="xl" />
                </Carte>
              ))}
              <Carte as="article" niveauTitre={3} titre="Total" registre>
                <p className="text-encre-douce">Balance globale</p>
                <MontantAffiche centimes={donnees.balances.globaleCentimes} taille="xl" ton="bic" />
              </Carte>
            </div>
          </section>
          <EvolutionBalance journal={donnees.journal} />
          <SaisieConstatee donnees={donnees} />
          <HistoriqueBalance lignes={donnees.lignes} balances={donnees.balances} />
        </>
      )}
    </div>
  );
}

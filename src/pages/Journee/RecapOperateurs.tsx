/**
 * Récapitulatif d'une journée par opérateur (+ total) : ouverture, envois, réceptions, dépôts,
 * clôture calculée, balance constatée (saisie) et écart. Une carte par opérateur : lisible sur
 * mobile comme sur PC.
 */
import { useState, type ReactNode } from 'react';
import type { RecapJournee, RecapOperateurJournee } from '@/domaine/calculs/journee';
import { messageErreur } from '@/donnees/erreurs';
import { saisirConstatee } from '@/donnees/journees';
import { LIBELLES_OPERATEUR, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import { pluriel } from '@/domaine/texte';
import { OPERATEURS, type Operateur } from '@/domaine/types';
import { BadgeOperateur } from '@/ui/Badge';
import { Bouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { ChampMontant } from '@/ui/ChampMontant';
import { MontantAffiche } from '@/ui/MontantAffiche';
import { useToast } from '@/ui/Toasts';
import { evaluerEcart } from './ecart';
import { IndicateurEcart } from './IndicateurEcart';

type Saisies = Partial<Record<Operateur, number | null>>;

function Ligne({ libelle, children, fort = false }: { libelle: string; children: ReactNode; fort?: boolean }) {
  return (
    <div className={fort ? 'flex flex-wrap items-baseline justify-between gap-x-3 border-t border-trait pt-2 font-bold' : 'flex flex-wrap items-baseline justify-between gap-x-3'}>
      <dt className={fort ? undefined : 'text-encre-douce'}>{libelle}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

function Mouvements({ nombre, totalCentimes, singulier }: { nombre: number; totalCentimes: number; singulier: string }) {
  return (
    <>
      <span className="mr-2 text-sm text-encre-douce">{pluriel(nombre, singulier)}</span>
      <MontantAffiche centimes={totalCentimes} />
    </>
  );
}

function CorpsRecap({ r }: { r: RecapOperateurJournee }) {
  return (
    <>
      <Ligne libelle="Balance d’ouverture">
        <MontantAffiche centimes={r.ouvertureCentimes} />
      </Ligne>
      <Ligne libelle="Envois">
        <Mouvements nombre={r.envois.nombre} totalCentimes={r.envois.totalCentimes} singulier="envoi" />
      </Ligne>
      <Ligne libelle="Réceptions / retraits">
        <Mouvements nombre={r.receptions.nombre} totalCentimes={r.receptions.totalCentimes} singulier="réception" />
      </Ligne>
      <Ligne libelle="Dépôts en banque">
        <Mouvements nombre={r.depots.nombre} totalCentimes={r.depots.totalCentimes} singulier="dépôt" />
      </Ligne>
      <Ligne libelle="Clôture calculée" fort>
        <MontantAffiche centimes={r.clotureCalculeeCentimes} taille="lg" />
      </Ligne>
    </>
  );
}

export interface PropsRecapOperateurs {
  recap: RecapJournee;
  toleranceCentimes: number;
  /** Saisie possible (journée ouverte). */
  modifiable: boolean;
}

export function RecapOperateurs({ recap, toleranceCentimes, modifiable }: PropsRecapOperateurs) {
  const toast = useToast();
  const [saisies, setSaisies] = useState<Saisies>({});
  const [enCours, setEnCours] = useState(false);
  const modifie = OPERATEURS.some((op) => saisies[op] !== undefined);

  const constatee = (op: Operateur): number | null => (saisies[op] !== undefined ? saisies[op] : recap.parOperateur[op].constateeCentimes);

  const evaluations = Object.fromEntries(
    OPERATEURS.map((op) => [op, evaluerEcart(constatee(op), recap.parOperateur[op].clotureCalculeeCentimes, toleranceCentimes)]),
  ) as Record<Operateur, ReturnType<typeof evaluerEcart>>;

  // Total : constatée seulement si les trois sont connues ; écart = somme des écarts disponibles.
  const toutesConnues = OPERATEURS.every((op) => constatee(op) !== null);
  const constateeGlobale = toutesConnues ? OPERATEURS.reduce((s, op) => s + (constatee(op) ?? 0), 0) : null;
  const ecartsDispo = OPERATEURS.map((op) => evaluations[op].ecartCentimes).filter((e): e is number => e !== null);
  const ecartGlobal = ecartsDispo.length > 0 ? ecartsDispo.reduce((s, e) => s + e, 0) : null;
  const evaluationGlobale = evaluerEcart(
    ecartGlobal === null ? null : recap.global.clotureCalculeeCentimes + ecartGlobal,
    recap.global.clotureCalculeeCentimes,
    toleranceCentimes,
  );

  async function enregistrer() {
    setEnCours(true);
    try {
      await saisirConstatee(recap.jour, saisies);
      setSaisies({});
      toast.succes('Balances constatées enregistrées');
    } catch (e) {
      toast.erreur(messageErreur(e));
    } finally {
      setEnCours(false);
    }
  }

  return (
    <section aria-labelledby="titre-recap" className="flex flex-col gap-3">
      <h2 id="titre-recap" className="text-lg font-bold">
        Récapitulatif par opérateur
      </h2>
      <div className="grid gap-3 md:grid-cols-2 pc:grid-cols-4">
        {OPERATEURS_ORDONNES.map((op) => (
          <Carte key={op} as="article" niveauTitre={3} titre={<BadgeOperateur operateur={op} format="long" />} registre>
            <dl className="flex flex-col gap-2" aria-label={`Récapitulatif ${LIBELLES_OPERATEUR[op]}`}>
              <CorpsRecap r={recap.parOperateur[op]} />
              <Ligne libelle="Balance constatée">
                {modifiable ? (
                  <span className="block min-w-44">
                    <ChampMontant
                      libelle={`Balance constatée ${LIBELLES_OPERATEUR[op]}`}
                      className="[&>label]:sr-only"
                      autoriserNegatif
                      valeurCentimes={constatee(op)}
                      onChange={(c) => setSaisies((s) => ({ ...s, [op]: c }))}
                    />
                  </span>
                ) : evaluations[op].ecartCentimes === null ? (
                  <span className="text-encre-douce">Non saisie</span>
                ) : (
                  <MontantAffiche centimes={constatee(op) ?? 0} />
                )}
              </Ligne>
              <Ligne libelle="Écart">
                <span aria-live="polite">
                  <IndicateurEcart {...evaluations[op]} />
                </span>
              </Ligne>
            </dl>
          </Carte>
        ))}
        <Carte as="article" niveauTitre={3} titre="Total" registre>
          <dl className="flex flex-col gap-2" aria-label="Récapitulatif global">
            <CorpsRecap r={recap.global} />
            <Ligne libelle="Balance constatée">
              {constateeGlobale === null ? <span className="text-encre-douce">Non saisie (3 opérateurs requis)</span> : <MontantAffiche centimes={constateeGlobale} />}
            </Ligne>
            <Ligne libelle="Écart">
              <span aria-live="polite">
                <IndicateurEcart {...evaluationGlobale} />
              </span>
            </Ligne>
          </dl>
        </Carte>
      </div>
      {modifiable ? (
        <div className="flex flex-wrap items-center gap-3">
          <Bouton variante="principal" disabled={!modifie} chargement={enCours} onClick={() => void enregistrer()}>
            Enregistrer les balances constatées
          </Bouton>
          {modifie ? (
            <Bouton variante="discret" onClick={() => setSaisies({})} disabled={enCours}>
              Annuler la saisie
            </Bouton>
          ) : null}
        </div>
      ) : (
        <p className="text-encre-douce">Journée clôturée : les balances constatées sont en lecture seule.</p>
      )}
    </section>
  );
}

/**
 * Récapitulatif d'une journée par opérateur (+ total) : ouverture, envois, réceptions, dépôts,
 * clôture calculée, balance constatée (saisie) et écart. Une carte par opérateur : lisible sur
 * mobile comme sur PC.
 *
 * Revue #15 : le récapitulatif s'additionne toujours — la part des frais intégrée à la balance
 * (D-05.5) a sa ligne, et les dépôts sans effet sur la balance (D-05.6) sont signalés comme tels.
 * Revue #13 : une saisie illisible bloque l'enregistrement (elle n'efface jamais une constatée).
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
import { useActionUnique } from '@/ui/actionUnique';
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

function CorpsRecap({ r, depotsReduisentBalance }: { r: RecapOperateurJournee; depotsReduisentBalance: boolean }) {
  const partFrais = r.envois.impactBalanceCentimes - r.envois.totalCentimes;
  return (
    <>
      <Ligne libelle="Balance d’ouverture">
        <MontantAffiche centimes={r.ouvertureCentimes} />
      </Ligne>
      <Ligne libelle="Envois">
        <Mouvements nombre={r.envois.nombre} totalCentimes={r.envois.totalCentimes} singulier="envoi" />
      </Ligne>
      {partFrais !== 0 ? (
        <Ligne libelle="Part des frais intégrée">
          <MontantAffiche centimes={partFrais} />
        </Ligne>
      ) : null}
      <Ligne libelle="Réceptions / retraits">
        <Mouvements nombre={r.receptions.nombre} totalCentimes={r.receptions.totalCentimes} singulier="réception" />
      </Ligne>
      <Ligne libelle={depotsReduisentBalance ? 'Dépôts en banque' : 'Dépôts en banque (sans effet sur la balance)'}>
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
  const [invalides, setInvalides] = useState<ReadonlySet<Operateur>>(new Set());
  // Revue K (défaut n° 2) : un seul enregistrement à la fois (verrou synchrone).
  const action = useActionUnique();
  const enCours = action.enCours;
  const modifie = OPERATEURS.some((op) => saisies[op] !== undefined);
  const operateursInvalides = OPERATEURS_ORDONNES.filter((op) => invalides.has(op));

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

  function enregistrer() {
    return action.executer(async () => {
      if (operateursInvalides.length > 0) return;
      try {
        await saisirConstatee(recap.jour, saisies);
        setSaisies({});
        toast.succes('Balances constatées enregistrées');
      } catch (e) {
        toast.erreur(messageErreur(e));
      }
    });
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
              <CorpsRecap r={recap.parOperateur[op]} depotsReduisentBalance={recap.depotsReduisentBalance} />
              <Ligne libelle="Balance constatée">
                {modifiable ? (
                  <span className="block min-w-44">
                    <ChampMontant
                      libelle={`Balance constatée ${LIBELLES_OPERATEUR[op]}`}
                      className="[&>label]:sr-only"
                      autoriserNegatif
                      valeurCentimes={constatee(op)}
                      onChange={(c, { invalide }) => {
                        setSaisies((s) => ({ ...s, [op]: c }));
                        setInvalides((avant) => {
                          const suivant = new Set(avant);
                          if (invalide) suivant.add(op);
                          else suivant.delete(op);
                          return suivant;
                        });
                      }}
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
            <CorpsRecap r={recap.global} depotsReduisentBalance={recap.depotsReduisentBalance} />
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
          {operateursInvalides.length > 0 ? (
            <p role="alert" className="basis-full font-semibold text-critique">
              Montant illisible pour {operateursInvalides.map((op) => LIBELLES_OPERATEUR[op]).join(', ')} : corrigez-le (par exemple « 1 234,56 »), ou videz le
              champ pour retirer la balance constatée.
            </p>
          ) : null}
          <Bouton variante="principal" disabled={!modifie || operateursInvalides.length > 0} chargement={enCours} onClick={() => void enregistrer()}>
            Enregistrer les balances constatées
          </Bouton>
          {modifie ? (
            <Bouton
              variante="discret"
              onClick={() => {
                setSaisies({});
                setInvalides(new Set());
              }}
              disabled={enCours}
            >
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

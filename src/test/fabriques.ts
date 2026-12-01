/**
 * Fabriques d'entités pour les tests (domaine et données). Réservé aux tests.
 */
import { jourLocal } from '@/domaine/dates';
import { empreinteOperation, referenceDoublon } from '@/domaine/doublons';
import { parametresParDefaut } from '@/domaine/parametres';
import type { Depot, Journee, Operation, Parametres } from '@/domaine/types';

let compteur = 0;
function idSuivant(prefixe: string): string {
  compteur += 1;
  return `${prefixe}-${String(compteur).padStart(4, '0')}`;
}

const META = {
  creeLe: '2026-11-01T08:00:00.000Z',
  modifieLe: '2026-11-01T08:00:00.000Z',
  creePar: 'Caisse 1',
  modifiePar: 'Caisse 1',
  version: 1,
  supprimeLe: null,
  supprimePar: null,
};

export function fabriquerOperation(partiel: Partial<Operation> = {}): Operation {
  const dateHeure = partiel.dateHeure ?? '2026-12-01T10:00:00.000Z';
  const base: Operation = {
    ...META,
    id: idSuivant('op'),
    dateHeure,
    jour: jourLocal(dateHeure),
    operateur: 'WU',
    type: 'ENVOI',
    montantCentimes: 10_000,
    devise: 'EUR',
    fraisCentimes: 0,
    commissionCentimes: 0,
    statut: 'validee',
    empreinte: '',
    refNormalisee: '',
    ...partiel,
  };
  if (partiel.jour === undefined) base.jour = jourLocal(base.dateHeure);
  base.refNormalisee = partiel.refNormalisee ?? referenceDoublon(base);
  base.empreinte = partiel.empreinte ?? empreinteOperation(base);
  return base;
}

export function fabriquerDepot(partiel: Partial<Depot> = {}): Depot {
  const dateHeure = partiel.dateHeure ?? '2026-12-01T16:00:00.000Z';
  const repartition = partiel.repartition ?? [{ operateur: 'WU' as const, montantCentimes: partiel.montantCentimes ?? 5_000 }];
  return {
    ...META,
    id: idSuivant('dep'),
    dateHeure,
    jour: jourLocal(dateHeure),
    montantCentimes: repartition.reduce((s, l) => s + l.montantCentimes, 0),
    devise: 'EUR',
    repartition,
    statut: 'valide',
    ...partiel,
  };
}

export function fabriquerJournee(partiel: Partial<Journee> & { jour: string }): Journee {
  return {
    statut: 'ouverte',
    balancesConstatees: {},
    historique: [],
    modifieLe: META.modifieLe,
    version: 1,
    ...partiel,
  };
}

export function parametres(partiel: Partial<Parametres> = {}): Parametres {
  return { ...parametresParDefaut(), ...partiel };
}

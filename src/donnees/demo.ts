/**
 * Données de démonstration : ~30 jours d'activité réaliste sur les trois opérateurs, des dépôts
 * réguliers, des journées clôturées (dont une avec un écart) et un doublon (même MTCN).
 * Générées de façon déterministe (graine fixe). Refusé si la base contient déjà des opérations.
 * Le journal d'audit reçoit l'historique simulé de chaque élément (daté de l'événement) et une
 * entrée « Chargement des données de démonstration ».
 */
import { indexBalancesParJour } from '@/domaine/calculs/balances';
import { aujourdhui, dateHeureLocaleVersIso, decalerJour, formaterJour, jourVersDate, type Jour } from '@/domaine/dates';
import { parametresParDefaut } from '@/domaine/parametres';
import type { SaisieOperation } from '@/domaine/schemas';
import { OPERATEURS, type Depot, type Journee, type Operateur, type Operation } from '@/domaine/types';
import { ecrireAudit, ecrireOutbox, genererId, TABLES_TRACE, type EntreeAuditSaisie } from './commun';
import { db } from './db';
import { ErreurDonneesExistantes } from './erreurs';
import { decrireDepot } from './depots';
import { construireOperation, decrireOperation } from './operations';
import { lireParametres } from './parametres';

export interface ResultatDemo {
  operations: number;
  depots: number;
  journeesCloturees: number;
}

/** Générateur pseudo-aléatoire reproductible (mulberry32). */
function generateur(graine: number): () => number {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CLIENTS = [
  'Aminata Diallo',
  'Mohamed Benali',
  'Fatou Ndiaye',
  'Karim Haddad',
  'Marie-Claire Dubois',
  'Ousmane Traoré',
  'Leïla Mansouri',
  'Jean-Baptiste Koffi',
  'Nadia Chérif',
  'Ibrahima Sow',
  'Sofia Pereira',
  'Youssef El Amrani',
  'Awa Konaté',
  'Thomas Martin',
  'Rokia Coulibaly',
  'Samir Boukhalfa',
];

/** Volume quotidien [min, max] et barème de frais (base en centimes, taux en ‰). */
const PROFILS: Record<Operateur, { volume: [number, number]; fraisBase: number; fraisPourMille: number; chiffresMtcn: number }> = {
  WU: { volume: [3, 8], fraisBase: 490, fraisPourMille: 15, chiffresMtcn: 10 },
  RIA: { volume: [2, 6], fraisBase: 300, fraisPourMille: 10, chiffresMtcn: 11 },
  MG: { volume: [1, 4], fraisBase: 399, fraisPourMille: 12, chiffresMtcn: 8 },
};

function formaterMtcn(chiffres: string, operateur: Operateur): string {
  return operateur === 'WU' ? `${chiffres.slice(0, 3)}-${chiffres.slice(3, 6)}-${chiffres.slice(6)}` : chiffres;
}

/** Charge les données de démonstration. `maintenant` permet des tests reproductibles. */
export async function chargerDonneesDemo(options: { maintenant?: Date } = {}): Promise<ResultatDemo> {
  const maintenant = options.maintenant ?? new Date();
  const aleatoire = generateur(20261201);
  const entier = (min: number, max: number) => min + Math.floor(aleatoire() * (max - min + 1));
  const choisir = <T>(liste: readonly T[]): T => liste[Math.floor(aleatoire() * liste.length)]!;

  return db.transaction('rw', [db.operations, db.depots, db.journees, ...TABLES_TRACE()], async () => {
    if ((await db.operations.count()) > 0) {
      throw new ErreurDonneesExistantes(
        'Les données de démonstration ne peuvent être chargées que sur une base vide (des opérations existent déjà).',
      );
    }
    const parametres = (await db.parametres.get('parametres')) ? await lireParametres() : parametresParDefaut();
    const poste = parametres.nomPoste;
    const jourCourant = aujourdhui(maintenant);
    const premierJour = decalerJour(jourCourant, -29);
    const minutesMaxAujourdhui = maintenant.getHours() * 60 + maintenant.getMinutes() - 5;

    const operations: Operation[] = [];
    const depots: Depot[] = [];
    const netDepuisDepot: Record<Operateur, number> = { WU: 0, RIA: 0, MG: 0 };
    const construire = (saisie: SaisieOperation) => construireOperation(saisie, { poste, maintenant: saisie.dateHeure, parametres });

    for (let jour: Jour = premierJour; jour <= jourCourant; jour = decalerJour(jour, 1)) {
      const estAujourdhui = jour === jourCourant;
      const finJournee = estAujourdhui ? Math.min(20 * 60, minutesMaxAujourdhui) : 20 * 60;
      const minutesPrises = new Set<number>();
      for (const operateur of OPERATEURS) {
        const profil = PROFILS[operateur];
        const nombre = entier(profil.volume[0], profil.volume[1]);
        for (let i = 0; i < nombre; i++) {
          let minute = entier(9 * 60, Math.max(9 * 60, finJournee));
          while (minutesPrises.has(minute)) minute += 1;
          if (minute > finJournee && estAujourdhui) continue;
          minutesPrises.add(minute);
          const heure = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
          const envoi = aleatoire() < 0.62;
          const gros = aleatoire() < 0.06;
          const euros = envoi ? (gros ? entier(80, 150) * 10 : entier(5, 60) * 10) : gros ? entier(60, 120) * 10 : entier(3, 50) * 10;
          const montantCentimes = euros * 100 + (aleatoire() < 0.3 ? entier(1, 99) : 0);
          const fraisCentimes = envoi ? profil.fraisBase + Math.floor((montantCentimes * profil.fraisPourMille + 500) / 1000) : 0;
          const chiffres = Array.from({ length: profil.chiffresMtcn }, () => entier(0, 9)).join('');
          const op = construire({
            dateHeure: dateHeureLocaleVersIso(jour, heure),
            operateur,
            type: envoi ? 'ENVOI' : 'RECEPTION',
            montantCentimes,
            fraisCentimes,
            commissionCentimes: Math.floor(fraisCentimes * 0.3),
            mtcn: formaterMtcn(chiffres, operateur),
            client: choisir(CLIENTS),
          });
          operations.push(op);
          netDepuisDepot[operateur] += envoi ? montantCentimes : -montantCentimes;
        }
      }

      // Dépôts les lundis, mercredis et vendredis à 17h30 (pas encore aujourd'hui avant 17h30).
      const jourSemaine = jourVersDate(jour).getDay();
      const heureDepotPassee = !estAujourdhui || minutesMaxAujourdhui >= 17 * 60 + 30;
      if ([1, 3, 5].includes(jourSemaine) && heureDepotPassee) {
        const repartition = OPERATEURS.map((operateur) => ({
          operateur,
          montantCentimes: Math.floor(Math.max(0, netDepuisDepot[operateur]) / 1000) * 1000,
        })).filter((l) => l.montantCentimes > 0);
        if (repartition.length > 0) {
          const dateHeure = dateHeureLocaleVersIso(jour, '17:30');
          depots.push({
            id: genererId(),
            creeLe: dateHeure,
            modifieLe: dateHeure,
            creePar: poste,
            modifiePar: poste,
            version: 1,
            supprimeLe: null,
            supprimePar: null,
            dateHeure,
            jour,
            montantCentimes: repartition.reduce((s, l) => s + l.montantCentimes, 0),
            devise: parametres.deviseParDefaut,
            repartition,
            reference: `BORD-${jour.replaceAll('-', '').slice(2)}`,
            banque: 'Banque du quartier',
            compteMasque: '•••• 4821',
            statut: 'valide',
          });
          for (const l of repartition) netDepuisDepot[l.operateur] -= l.montantCentimes;
        }
      }
    }

    // Doublon : une opération WU d'il y a 4 jours ressaisie 2 minutes plus tard (même MTCN).
    const jourDoublon = decalerJour(jourCourant, -4);
    const original = operations.find((o) => o.jour === jourDoublon && o.operateur === 'WU' && o.type === 'ENVOI');
    if (original) {
      const dateHeure = new Date(new Date(original.dateHeure).getTime() + 2 * 60_000 + 17_000).toISOString();
      operations.push(
        construire({
          dateHeure,
          operateur: original.operateur,
          type: original.type,
          montantCentimes: original.montantCentimes,
          fraisCentimes: original.fraisCentimes,
          commissionCentimes: original.commissionCentimes,
          mtcn: original.mtcn,
          client: original.client,
          commentaire: 'Saisie en double (démonstration)',
        }),
      );
    }

    // Un brouillon à vérifier aujourd'hui.
    operations.push(
      construire({
        dateHeure: new Date(maintenant.getTime() - 3 * 60_000).toISOString(),
        operateur: 'RIA',
        type: 'RECEPTION',
        montantCentimes: 12_000,
        client: choisir(CLIENTS),
        commentaire: 'Pièce d’identité à revérifier',
        statut: 'brouillon',
      }),
    );

    // Journées passées clôturées (sauf la veille), constatées = calculées, sauf un écart de 20 € (J-6).
    const index = indexBalancesParJour(operations, depots, parametres);
    const journees: Journee[] = [];
    const jourEcart = decalerJour(jourCourant, -6);
    for (let jour: Jour = premierJour; jour < decalerJour(jourCourant, -1); jour = decalerJour(jour, 1)) {
      const calculees = index.finDeJour(jour).parOperateurCentimes;
      const constatees = { ...calculees };
      if (jour === jourEcart) constatees.WU -= 2_000;
      const le = dateHeureLocaleVersIso(jour, '20:15');
      journees.push({
        jour,
        statut: 'cloturee',
        balancesConstatees: constatees,
        clotureeLe: le,
        clotureePar: poste,
        historique: [
          { action: 'saisie_constatee', le, par: poste },
          { action: 'cloture', le, par: poste },
        ],
        modifieLe: le,
        version: 2,
        ...(jour === jourEcart ? { commentaire: 'Écart de caisse à expliquer (démonstration)' } : {}),
      });
    }

    await db.operations.bulkAdd(operations);
    await db.depots.bulkAdd(depots);
    await db.journees.bulkPut(journees);
    const ctx = { poste, maintenant: maintenant.toISOString() };
    for (const o of operations) await ecrireOutbox(ctx, 'operation', o.id, 'upsert', o.version);
    for (const d of depots) await ecrireOutbox(ctx, 'depot', d.id, 'upsert', d.version);
    for (const j of journees) await ecrireOutbox(ctx, 'journee', j.jour, 'upsert', j.version);

    // Historique simulé, daté de chaque événement : chaque élément de démonstration a ainsi un
    // historique consultable (détail d'une opération, d'un dépôt, d'une journée), comme en vrai.
    const evenements: { horodatage: string; entree: EntreeAuditSaisie }[] = [
      ...operations.map((o) => ({
        horodatage: o.creeLe,
        entree: { action: 'creation' as const, entite: 'operation' as const, entiteId: o.id, resume: `Création : ${decrireOperation(o)} (démonstration)`, apres: o },
      })),
      ...depots.map((d) => ({
        horodatage: d.creeLe,
        entree: { action: 'creation' as const, entite: 'depot' as const, entiteId: d.id, resume: `Création : ${decrireDepot(d)} (démonstration)`, apres: d },
      })),
      ...journees.flatMap((j) => [
        {
          horodatage: j.clotureeLe ?? j.modifieLe,
          entree: { action: 'saisie_constatee' as const, entite: 'journee' as const, entiteId: j.jour, resume: `Balances constatées du ${formaterJour(j.jour)} (démonstration)` },
        },
        {
          horodatage: j.clotureeLe ?? j.modifieLe,
          entree: { action: 'cloture' as const, entite: 'journee' as const, entiteId: j.jour, resume: `Clôture de la journée du ${formaterJour(j.jour)} (démonstration)`, apres: j },
        },
      ]),
    ];
    evenements.sort((a, b) => (a.horodatage < b.horodatage ? -1 : a.horodatage > b.horodatage ? 1 : 0));
    for (const { horodatage, entree } of evenements) await ecrireAudit({ poste, maintenant: horodatage }, entree);

    await ecrireAudit(ctx, {
      action: 'import',
      entite: 'systeme',
      resume: `Chargement des données de démonstration : ${operations.length} opérations, ${depots.length} dépôts, ${journees.length} journées clôturées`,
    });
    return { operations: operations.length, depots: depots.length, journeesCloturees: journees.length };
  });
}

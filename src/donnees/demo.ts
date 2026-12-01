/**
 * Données de démonstration : ~30 jours d'activité réaliste sur les trois opérateurs, des dépôts
 * réguliers, des journées clôturées (dont une avec un écart) et un doublon (même MTCN).
 * Générées de façon déterministe (graine fixe).
 *
 * Revue #14 (D-19) : chargement refusé si la base n'est pas TOTALEMENT vide (aucune opération,
 * aucun dépôt, aucune journée, aucun lot d'import) ; chaque opération, dépôt et journée de
 * démonstration porte la marque `demo: true` ; `retirerDonneesDemo()` les supprime définitivement
 * (journées clôturées comprises) sans jamais toucher aux données réelles, avec une entrée d'audit.
 *
 * Le journal d'audit reçoit l'historique simulé de chaque élément (daté de l'événement) et une
 * entrée « Chargement des données de démonstration ».
 */
import { indexBalancesParJour } from '@/domaine/calculs/balances';
import { figerCloture, retirerDeClotureFigee } from '@/domaine/calculs/journee';
import { aujourdhui, dateHeureLocaleVersIso, decalerJour, formaterJour, jourVersDate, type Jour } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { pluriel } from '@/domaine/texte';
import { parametresParDefaut } from '@/domaine/parametres';
import { schemaJournee, type SaisieOperation } from '@/domaine/schemas';
import { OPERATEURS, type ClotureFigee, type Depot, type Journee, type Operateur, type Operation } from '@/domaine/types';
import { contexteEcriture, ecrireAudit, ecrireOutbox, genererId, TABLES_TRACE, validerOuLever, type EntreeAuditSaisie } from './commun';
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

  return db.transaction('rw', [db.operations, db.depots, db.journees, db.importLots, ...TABLES_TRACE()], async () => {
    const [nbOperations, nbDepots, nbJournees, nbLots] = await Promise.all([
      db.operations.count(),
      db.depots.count(),
      db.journees.count(),
      db.importLots.count(),
    ]);
    if (nbOperations + nbDepots + nbJournees + nbLots > 0) {
      throw new ErreurDonneesExistantes(
        'Les données de démonstration ne peuvent être chargées que sur une base totalement vide (aucune opération, aucun dépôt, aucune journée, aucun import).',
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
    const construire = (saisie: SaisieOperation): Operation => ({
      ...construireOperation(saisie, { poste, maintenant: saisie.dateHeure, parametres }),
      demo: true,
    });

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
            demo: true,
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
        // Montants figés comme par une vraie clôture (D-19).
        figee: figerCloture(jour, operations, depots, parametres, le),
        demo: true,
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

export interface CompteDemo {
  operations: number;
  depots: number;
  journees: number;
}

/** Nombre d'enregistrements de démonstration présents (corbeille comprise). */
export async function compterDonneesDemo(): Promise<CompteDemo> {
  return db.transaction('r', [db.operations, db.depots, db.journees], async () => {
    const [operations, depots, journees] = await Promise.all([
      db.operations.filter((o) => o.demo === true).count(),
      db.depots.filter((d) => d.demo === true).count(),
      db.journees.filter((j) => j.demo === true).count(),
    ]);
    return { operations, depots, journees };
  });
}

export interface ResultatRetraitDemo extends CompteDemo {
  /**
   * Journées de démonstration conservées (marque retirée) parce qu'elles contiennent aussi des
   * opérations ou des dépôts réels : les supprimer ferait perdre leur statut et leurs constatées.
   */
  journeesConservees: Jour[];
  /**
   * Revue K (défaut n° 4) : journées clôturées conservées dont les montants figés incluaient la
   * démonstration, refigées sans elle (ancien figeage gardé dans leur historique).
   */
  journeesRefigees: Jour[];
}

/** Motif tracé dans l'historique et l'audit des journées refigées au retrait de la démonstration. */
export const JUSTIFICATION_REFIGEAGE_DEMO = 'Retrait des données de démonstration';

interface PlanRetraitDemo {
  operations: Operation[];
  depots: Depot[];
  journees: Journee[];
  aSupprimer: Journee[];
  aConserver: Journee[];
  /** Journées clôturées qui restent, avec leurs nouveaux montants figés (sans la démonstration). */
  aRefiger: { journee: Journee; figee: ClotureFigee }[];
}

/**
 * Ce que ferait le retrait (lecture seule ; à appeler dans une transaction pour l'appliquer) :
 * enregistrements marqués `demo`, journées supprimées ou conservées, journées clôturées à refiger.
 */
async function planifierRetraitDemo(maintenant: string): Promise<PlanRetraitDemo> {
  const [operations, depots, toutesJournees] = await Promise.all([
    db.operations.filter((o) => o.demo === true).toArray(),
    db.depots.filter((d) => d.demo === true).toArray(),
    db.journees.toArray(),
  ]);
  const journees = toutesJournees.filter((j) => j.demo === true);
  // Jours portant encore des données réelles (opération ou dépôt non marqué).
  const joursDemo = journees.map((j) => j.jour);
  const [opsJours, depotsJours] = await Promise.all([
    db.operations.where('jour').anyOf(joursDemo).toArray(),
    db.depots.where('jour').anyOf(joursDemo).toArray(),
  ]);
  const joursReels = new Set([...opsJours, ...depotsJours].filter((e) => e.demo !== true).map((e) => e.jour));
  const aSupprimer = journees.filter((j) => !joursReels.has(j.jour));
  const aConserver = journees.filter((j) => joursReels.has(j.jour));
  const supprimees = new Set(aSupprimer.map((j) => j.jour));
  // Revue K (défaut n° 4) : une journée clôturée qui reste (réelle, ou de démonstration conservée)
  // a figé des montants calculés AVEC la démonstration : elle est refigée sans elle.
  const aRefiger: PlanRetraitDemo['aRefiger'] = [];
  for (const journee of toutesJournees) {
    if (journee.statut !== 'cloturee' || !journee.figee || supprimees.has(journee.jour)) continue;
    const figee = retirerDeClotureFigee(journee.jour, journee.figee, operations, depots, maintenant);
    if (figee) aRefiger.push({ journee, figee });
  }
  aRefiger.sort((a, b) => (a.journee.jour < b.journee.jour ? -1 : 1));
  return { operations, depots, journees, aSupprimer, aConserver, aRefiger };
}

export interface ApercuRetraitDemo {
  /** Journées clôturées dont les montants figés incluent la démonstration : refigées au retrait. */
  journeesARefiger: Jour[];
}

/** Aperçu du retrait (aucune écriture) : à présenter dans la confirmation. */
export async function apercuRetraitDemo(): Promise<ApercuRetraitDemo> {
  return db.transaction('r', [db.operations, db.depots, db.journees], async () => {
    const plan = await planifierRetraitDemo(new Date().toISOString());
    return { journeesARefiger: plan.aRefiger.map((r) => r.journee.jour) };
  });
}

/**
 * Supprime définitivement les opérations, dépôts (et leurs justificatifs) et journées marqués
 * `demo`, y compris les journées clôturées, en une transaction. Les données réelles ne sont
 * jamais touchées ; le journal d'audit est conservé (append-only) et reçoit une entrée « purge ».
 *
 * Revue K (défaut n° 4) : dans la MÊME transaction, les journées clôturées qui restent et dont
 * les montants figés incluaient la démonstration sont refigées sans elle (part de la démonstration
 * soustraite, avec les paramètres de leur clôture) ; l'ancien figeage est conservé dans un
 * événement « refigeage » de leur historique, avec une entrée d'audit par journée.
 */
export async function retirerDonneesDemo(): Promise<ResultatRetraitDemo> {
  return db.transaction('rw', [db.operations, db.depots, db.journees, db.piecesJointes, ...TABLES_TRACE()], async () => {
    const ctx = await contexteEcriture();
    const { operations, depots, journees, aSupprimer, aConserver, aRefiger } = await planifierRetraitDemo(ctx.maintenant);

    await db.operations.bulkDelete(operations.map((o) => o.id));
    const pieces = depots.map((d) => d.pieceJointeId).filter((id): id is string => id !== undefined);
    await db.depots.bulkDelete(depots.map((d) => d.id));
    if (pieces.length > 0) await db.piecesJointes.bulkDelete(pieces);
    await db.journees.bulkDelete(aSupprimer.map((j) => j.jour));

    // Journées réécrites : marque de démonstration retirée et/ou montants refigés.
    const nouvellesFigees = new Map(aRefiger.map((r) => [r.journee.jour, r.figee]));
    const aReecrire = new Map<Jour, Journee>();
    for (const j of aConserver) aReecrire.set(j.jour, j);
    for (const { journee } of aRefiger) aReecrire.set(journee.jour, journee);
    for (const jour of [...aReecrire.keys()].sort()) {
      const avant = aReecrire.get(jour)!;
      const apres: Journee = { ...avant, modifieLe: ctx.maintenant, version: avant.version + 1 };
      delete apres.demo;
      const figee = nouvellesFigees.get(jour);
      if (figee && avant.figee) {
        apres.figee = figee;
        apres.historique = [
          ...avant.historique,
          { action: 'refigeage', le: ctx.maintenant, par: ctx.poste, justification: JUSTIFICATION_REFIGEAGE_DEMO, figeeAnterieure: avant.figee },
        ];
      }
      const valide = validerOuLever(schemaJournee, apres);
      await db.journees.put(valide);
      if (figee && avant.figee) {
        const g = (f: ClotureFigee) => f.global;
        await ecrireAudit(ctx, {
          action: 'refigeage',
          entite: 'journee',
          entiteId: jour,
          resume:
            `Montants figés de la journée clôturée du ${formaterJour(jour)} recalculés sans les données de démonstration (${JUSTIFICATION_REFIGEAGE_DEMO}) : ` +
            `ouverture ${formaterMontant(g(avant.figee).ouvertureCentimes)} → ${formaterMontant(g(figee).ouvertureCentimes)}, ` +
            `clôture calculée ${formaterMontant(g(avant.figee).clotureCalculeeCentimes)} → ${formaterMontant(g(figee).clotureCalculeeCentimes)}`,
          avant,
          apres: valide,
        });
      }
      await ecrireOutbox(ctx, 'journee', jour, 'upsert', valide.version);
    }
    for (const o of operations) await ecrireOutbox(ctx, 'operation', o.id, 'delete', o.version + 1);
    for (const d of depots) await ecrireOutbox(ctx, 'depot', d.id, 'delete', d.version + 1);
    for (const id of pieces) await ecrireOutbox(ctx, 'piece_jointe', id, 'delete', 1);
    for (const j of aSupprimer) await ecrireOutbox(ctx, 'journee', j.jour, 'delete', j.version + 1);

    const conservees = aConserver.map((j) => j.jour).sort();
    const refigees = aRefiger.map((r) => r.journee.jour);
    await ecrireAudit(ctx, {
      action: 'purge',
      entite: 'systeme',
      resume:
        `Retrait des données de démonstration : ${pluriel(operations.length, 'opération')}, ${pluriel(depots.length, 'dépôt')}, ` +
        `${pluriel(aSupprimer.length, 'journée')} supprimés définitivement` +
        (conservees.length > 0 ? ` ; ${pluriel(conservees.length, 'journée conservée', 'journées conservées')} car elle${conservees.length > 1 ? 's contiennent' : ' contient'} des données réelles (${conservees.map((j) => formaterJour(j)).join(', ')})` : '') +
        (refigees.length > 0 ? ` ; ${pluriel(refigees.length, 'journée clôturée refigée', 'journées clôturées refigées')} sans la démonstration (${refigees.map((j) => formaterJour(j)).join(', ')})` : ''),
      avant: { operations: operations.map((o) => o.id), depots: depots.map((d) => d.id), journees: journees.map((j) => j.jour) },
      ...(refigees.length > 0 ? { apres: { journeesRefigees: refigees } } : {}),
    });
    return { operations: operations.length, depots: depots.length, journees: aSupprimer.length, journeesConservees: conservees, journeesRefigees: refigees };
  });
}

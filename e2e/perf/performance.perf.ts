/**
 * Performance avec 50 000 opérations sur 2 ans (+ dépôts, journées clôturées, audit) :
 * temps d'ouverture des écrans principaux, de filtrage et de recherche, réactivité de la saisie.
 *
 * Lancement : `npm run perf` (build de production servi par `vite preview`). Les mesures sont
 * écrites dans `test-results/…/mesures.json` et affichées dans la console ; voir
 * `docs/PERFORMANCE.md` pour les résultats commentés.
 *
 * - « Ouverture » : du début de la navigation (rechargement complet, comme une ouverture de
 *   l'application sur cet écran) jusqu'au contenu affiché (plus aucun squelette de chargement) ;
 *   médiane de 3 ouvertures. Pour la liste des opérations et les balances, deux jalons :
 *   écran utilisable (liste / chiffres affichés), puis élément secondaire (totaux / graphique).
 * - « Recherche » : de la dernière touche (frappe réaliste) jusqu'au résultat affiché.
 * - « Frappe » : plus longue tâche bloquante (long task) pendant la frappe au clavier.
 * - « Référence machine » : lecture brute (IndexedDB natif, sans l'application) de toutes les
 *   opérations. Les écrans qui ont besoin de tout l'historique (balances, alertes, ouverture de
 *   journée) ne peuvent pas descendre sous cette durée sans agrégats persistés : leur budget est
 *   donc « 1,5 s, ou une lecture complète + 1 s si la machine lit plus lentement ».
 */
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { genererEtInjecter, type BilanGeneration } from './generation';

const NOMBRE_OPERATIONS = 50_000;
const JOURS = 730;
/** Objectif : chaque écran utilisable en moins de 1,5 s. */
const OBJECTIF_ECRAN_MS = 1_500;
/** Une frappe ne doit jamais être bloquée par une tâche de plus de 200 ms. */
const OBJECTIF_TACHE_FRAPPE_MS = 200;
/** Marge accordée au-delà d'une lecture complète de l'historique (calculs et rendu). */
const MARGE_APRES_LECTURE_MS = 1_000;
/** Mesures qui exigent tout l'historique (lu une fois par session) : budget relatif à la machine. */
const ECRANS_HISTORIQUE_COMPLET = ['Tableau de bord', 'Balances : chiffres affichés', 'Journée', 'Opérations : totaux affichés'];
/** Mesures rapportées sans objectif : éléments secondaires affichés après l'écran utilisable. */
const MESURES_INFORMATIVES = ['Balances : graphique affiché'];
/** Délai entre deux touches d'une frappe réaliste (≈ 8 caractères par seconde). */
const DELAI_FRAPPE_MS = 120;

interface TacheLongue {
  debut: number;
  duree: number;
}

declare global {
  interface Window {
    __tachesLongues?: TacheLongue[];
  }
}

async function contenuPret(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
}

/** Nombre d'ouvertures par écran : la médiane écarte les à-coups d'une machine partagée. */
const REPETITIONS = 3;

function mediane(valeurs: number[]): number {
  const triees = [...valeurs].sort((a, b) => a - b);
  return triees[Math.floor(triees.length / 2)] ?? Number.NaN;
}

/**
 * Ouvre un écran (rechargement complet) `REPETITIONS` fois et renvoie, pour chaque étape, la
 * médiane du temps écoulé depuis le début de la navigation (ms). Les étapes sont attendues dans
 * l'ordre ; la dernière est toujours « contenu complet » (plus aucun squelette).
 */
async function ouvrir(page: Page, chemin: string, etapes: (() => Promise<void>)[] = []): Promise<number[]> {
  const series: number[][] = [];
  for (let i = 0; i < REPETITIONS; i++) {
    await page.goto(chemin);
    const temps: number[] = [];
    for (const etape of etapes) {
      await etape();
      temps.push(await page.evaluate(() => performance.now()));
    }
    await contenuPret(page);
    temps.push(await page.evaluate(() => performance.now()));
    series.push(temps);
  }
  return (series[0] ?? []).map((_, k) => Math.round(mediane(series.map((t) => t[k] ?? Number.NaN))));
}

/** Durée d'une action jusqu'à une condition (ms, horloge du test). */
async function chronometrer(action: () => Promise<void>, pret: () => Promise<void>): Promise<number> {
  const debut = Date.now();
  await action();
  await pret();
  return Date.now() - debut;
}

/** Lecture brute (IndexedDB natif) de toutes les opérations : référence de vitesse de la machine. */
async function referenceLecture(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const ouverture = indexedDB.open('compta-transfert');
        ouverture.onerror = () => reject(ouverture.error ?? new Error('Erreur IndexedDB'));
        ouverture.onsuccess = () => {
          const debut = performance.now();
          const lecture = ouverture.result.transaction('operations').objectStore('operations').getAll();
          lecture.onsuccess = () => {
            const duree = performance.now() - debut;
            ouverture.result.close();
            resolve(Math.round(duree));
          };
          lecture.onerror = () => reject(lecture.error ?? new Error('Erreur IndexedDB'));
        };
      }),
  );
}

/** Plus longue tâche bloquante depuis l'instant `depuis` (performance.now de la page). */
async function plusLongueTache(page: Page, depuis: number): Promise<number> {
  return page.evaluate((t0) => Math.round(Math.max(0, ...(window.__tachesLongues ?? []).filter((t) => t.debut >= t0).map((t) => t.duree))), depuis);
}

test('50 000 opérations : ouverture des écrans, filtres, recherche et saisie', async ({ page }, infoTest) => {
  await page.addInitScript(() => {
    window.__tachesLongues = [];
    new PerformanceObserver((liste) => {
      for (const e of liste.getEntries()) window.__tachesLongues?.push({ debut: e.startTime, duree: e.duration });
    }).observe({ type: 'longtask', buffered: true });
  });

  // Base créée par l'application, puis injection directe.
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Charger des données de démonstration' })).toBeVisible();
  const bilan: BilanGeneration = await page.evaluate(genererEtInjecter, {
    nombreOperations: NOMBRE_OPERATIONS,
    jours: JOURS,
    maintenantIso: new Date().toISOString(),
  });
  expect(bilan.operations).toBe(NOMBRE_OPERATIONS);

  const mesures: Record<string, number> = {};
  const montant = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2 }).format(bilan.montantExempleCentimes / 100);

  // Premier passage (cache disque froid côté IndexedDB) non compté, puis mesures.
  await page.goto('/');
  await contenuPret(page);
  const references: number[] = [];
  for (let i = 0; i < REPETITIONS; i++) references.push(await referenceLecture(page));
  const reference = mediane(references);
  const ouvertureSimple = async (chemin: string) => (await ouvrir(page, chemin))[0] ?? Number.NaN;
  mesures['Tableau de bord'] = await ouvertureSimple('/');
  // Chiffres et historique affichés (écran utilisable), puis graphique (Recharts) rendu.
  const [balances, graphique] = await ouvrir(page, '/balances', [
    () => expect(page.getByRole('region', { name: 'Balances courantes' })).toBeVisible({ timeout: 30_000 }),
  ]);
  mesures['Balances : chiffres affichés'] = balances ?? Number.NaN;
  mesures['Balances : graphique affiché'] = graphique ?? Number.NaN;
  mesures['Journée'] = await ouvertureSimple('/journee');
  // Liste utilisable (lignes affichées, par index) puis totaux de la sélection (tout l'historique).
  const [liste, totaux] = await ouvrir(page, '/operations', [
    () => expect(page.getByRole('link', { name: /^\d\d\/\d\d\/\d{4} \d\d:\d\d/ }).filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 }),
  ]);
  mesures['Opérations : liste utilisable'] = liste ?? Number.NaN;
  mesures['Opérations : totaux affichés'] = totaux ?? Number.NaN;

  const totalOperations = page.getByRole('term').filter({ hasText: /^Opérations$/ }).locator('xpath=following-sibling::dd[1]');
  const avantFiltre = await totalOperations.textContent();
  // Sur mobile, les filtres sont repliés derrière le bouton « Filtres ».
  const ouvrirFiltres = page.getByRole('region', { name: 'Filtres' }).getByRole('button', { name: /^Filtres/ });
  if ((await ouvrirFiltres.isVisible()) && (await ouvrirFiltres.getAttribute('aria-expanded')) === 'false') await ouvrirFiltres.click();
  mesures['Opérations : filtre texte (client)'] = await chronometrer(
    () => page.getByRole('searchbox', { name: 'Recherche' }).fill(bilan.clientExemple),
    async () => {
      await expect(totalOperations).not.toHaveText(avantFiltre ?? '', { timeout: 30_000 });
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
    },
  );

  mesures['Recherche (ouverture)'] = await ouvertureSimple('/recherche');
  const champ = page.getByRole('searchbox', { name: 'Rechercher' });
  const statut = page.getByRole('status').filter({ hasText: /résultat/ });
  // Frappe réaliste du MTCN (sans tirets), chronométrée depuis la dernière touche.
  await champ.pressSequentially(bilan.mtcnExemple.replace(/-/g, '').slice(0, -1), { delay: DELAI_FRAPPE_MS });
  mesures['Recherche : MTCN'] = await chronometrer(
    () => champ.press(bilan.mtcnExemple.slice(-1)),
    () => expect(statut).toHaveText(/^1 résultat/, { timeout: 30_000 }),
  );
  await champ.clear();
  await champ.pressSequentially(montant.slice(0, -1), { delay: DELAI_FRAPPE_MS });
  mesures['Recherche : montant'] = await chronometrer(
    () => champ.press(montant.slice(-1)),
    async () => {
      // Tous les résultats affichés portent le montant cherché (le précédent était un MTCN).
      const tableau = page.getByRole('table', { name: 'Opérations trouvées' }).locator(':scope > tbody > tr');
      const cartes = page.getByRole('list', { name: 'Opérations trouvées' }).locator(':scope > li');
      await expect(tableau.or(cartes).filter({ visible: true }).first()).toContainText(`${montant} €`, { timeout: 30_000 });
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
    },
  );

  // Réactivité de la frappe : recherche, puis saisie d'une opération (et son enregistrement).
  const t0 = await page.evaluate(() => performance.now());
  await champ.clear();
  await champ.pressSequentially('Konaté 120', { delay: 40 });
  mesures['Frappe recherche : plus longue tâche'] = await plusLongueTache(page, t0);

  await page.goto('/operations/nouvelle');
  await contenuPret(page);
  await page.getByRole('group', { name: 'Opérateur', exact: true }).getByText('Western Union', { exact: true }).click();
  await page.getByRole('group', { name: 'Type d’opération', exact: true }).getByText('Envoi', { exact: true }).click();
  const t1 = await page.evaluate(() => performance.now());
  await page.getByRole('textbox', { name: 'Montant', exact: true }).pressSequentially('245,50', { delay: 40 });
  mesures['Frappe saisie : plus longue tâche'] = await plusLongueTache(page, t1);
  mesures['Enregistrement d’une opération'] = await chronometrer(
    () => page.getByRole('button', { name: 'Enregistrer', exact: true }).click(),
    () => expect(page.getByRole('status').filter({ hasText: 'Opération enregistrée' })).toBeVisible({ timeout: 30_000 }),
  );

  const budgetOuverture = Math.max(OBJECTIF_ECRAN_MS, reference + MARGE_APRES_LECTURE_MS);
  const rapport = { date: new Date().toISOString(), projet: infoTest.project.name, bilan, referenceLectureMs: reference, budgetOuvertureMs: budgetOuverture, mesures };
  await infoTest.attach('mesures', { body: JSON.stringify(rapport, null, 2), contentType: 'application/json' });
  process.stdout.write(`MESURES ${infoTest.project.name} ${JSON.stringify(rapport, null, 2)}\n`);

  for (const [nom, duree] of Object.entries(mesures)) {
    if (MESURES_INFORMATIVES.includes(nom)) continue;
    if (nom.startsWith('Frappe')) expect.soft(duree, nom).toBeLessThanOrEqual(OBJECTIF_TACHE_FRAPPE_MS);
    else if (ECRANS_HISTORIQUE_COMPLET.includes(nom)) expect.soft(duree, `${nom} (budget ${budgetOuverture} ms, référence ${reference} ms)`).toBeLessThanOrEqual(budgetOuverture);
    else expect.soft(duree, nom).toBeLessThanOrEqual(OBJECTIF_ECRAN_MS);
  }
});

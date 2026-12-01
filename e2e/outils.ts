/**
 * Utilitaires partagés des tests de bout en bout : actions courantes passant par l'interface
 * (sélecteurs par rôle et libellé), lecture des montants affichés.
 */
import { expect, type Locator, type Page } from '@playwright/test';

export type Operateur = 'WU' | 'RIA' | 'MG';
export type TypeOperation = 'ENVOI' | 'RECEPTION';

export const LIBELLES_OPERATEUR: Record<Operateur, string> = { WU: 'Western Union', RIA: 'RIA', MG: 'MoneyGram' };
const LIBELLES_TYPE: Record<TypeOperation, string> = { ENVOI: 'Envoi', RECEPTION: 'Réception / retrait' };

/** Pages principales de l'application (accessibilité, responsive). */
export const PAGES_PRINCIPALES = [
  '/',
  '/operations',
  '/operations/nouvelle',
  '/journee',
  '/balances',
  '/depots',
  '/depots/nouveau',
  '/imports',
  '/imports/profils',
  '/recherche',
  '/audit',
  '/corbeille',
  '/parametres',
] as const;

/** Attend le rendu complet d'une page : titre principal affiché et plus aucun squelette de chargement. */
export async function attendrePageChargee(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
}

/** Charge le jeu de démonstration par le bouton du tableau de bord (base vide requise). */
export async function chargerDemo(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Charger des données de démonstration' }).click();
  await expect(page.getByRole('heading', { name: 'Ce que vous devez aux opérateurs' })).toBeVisible({ timeout: 15_000 });
}

/**
 * Choisit une option d'un groupe de boutons radio habillés (radio natif masqué, libellé
 * cliquable) : on clique le libellé, comme l'utilisateur, puis on vérifie l'état.
 */
export async function choisirOption(page: Page, groupe: string, libelle: string): Promise<void> {
  const fieldset = page.getByRole('group', { name: groupe, exact: true });
  await fieldset.getByText(libelle, { exact: true }).click();
  await expect(fieldset.getByRole('radio', { name: libelle, exact: true })).toBeChecked();
}

export interface SaisieOperationE2E {
  operateur: Operateur;
  type: TypeOperation;
  /** Montant tel que tapé au clavier (« 150 », « 12,50 »). */
  montant: string;
  mtcn?: string;
  reference?: string;
  client?: string;
}

/** Saisit une opération via `/operations/nouvelle` et attend la confirmation. */
export async function saisirOperation(page: Page, saisie: SaisieOperationE2E): Promise<void> {
  await page.goto('/operations/nouvelle');
  await expect(page.getByRole('heading', { level: 1, name: 'Nouvelle opération' })).toBeVisible();
  await choisirOption(page, 'Opérateur', LIBELLES_OPERATEUR[saisie.operateur]);
  await choisirOption(page, 'Type d’opération', LIBELLES_TYPE[saisie.type]);
  await page.getByRole('textbox', { name: 'Montant', exact: true }).fill(saisie.montant);
  if (saisie.mtcn !== undefined || saisie.reference !== undefined || saisie.client !== undefined) {
    await page.getByRole('button', { name: 'Plus de détails' }).click();
    if (saisie.mtcn !== undefined) await page.getByRole('textbox', { name: 'MTCN', exact: true }).fill(saisie.mtcn);
    if (saisie.reference !== undefined) await page.getByRole('textbox', { name: 'Référence', exact: true }).fill(saisie.reference);
    if (saisie.client !== undefined) await page.getByRole('textbox', { name: 'Client', exact: true }).fill(saisie.client);
  }
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Opération enregistrée' })).toBeVisible();
  await expect(page).toHaveURL(/\/operations$/);
}

/** Carte (`<section>` du composant `Carte`) identifiée par son titre. */
export function carte(page: Page, titre: string | RegExp): Locator {
  return page.locator('section').filter({ has: page.getByRole('heading', { name: titre }) });
}

/** Carte « Ce que vous devez aux opérateurs » du tableau de bord. */
export function carteBalancesTableauDeBord(page: Page): Locator {
  return carte(page, 'Ce que vous devez aux opérateurs');
}

/** Vérifie les balances affichées au tableau de bord (montants formatés « 150,00 € »). */
export async function verifierBalancesTableauDeBord(page: Page, attendu: { globale: string } & Record<Operateur, string>): Promise<void> {
  await page.goto('/');
  const carte = carteBalancesTableauDeBord(page);
  await expect(carte.getByText('Solde global').locator('..')).toContainText(attendu.globale);
  for (const op of ['WU', 'RIA', 'MG'] as const) {
    await expect(carte.getByRole('listitem').filter({ hasText: LIBELLES_OPERATEUR[op] })).toContainText(attendu[op]);
  }
}

/** Vérifie les balances courantes de `/balances`. */
export async function verifierBalancesPage(page: Page, attendu: { globale: string } & Record<Operateur, string>): Promise<void> {
  await page.goto('/balances');
  const courantes = page.getByRole('region', { name: 'Balances courantes' });
  for (const op of ['WU', 'RIA', 'MG'] as const) {
    await expect(courantes.getByRole('article').filter({ has: page.getByRole('heading', { name: LIBELLES_OPERATEUR[op], exact: true }) })).toContainText(
      attendu[op],
    );
  }
  await expect(courantes.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Total', exact: true }) })).toContainText(attendu.globale);
}

/** Ouvre une page via la navigation (barre latérale PC, menu « Plus » ou barre basse mobile). */
export async function naviguerVers(page: Page, libelle: string, isMobile: boolean): Promise<void> {
  if (!isMobile) {
    await page.getByRole('complementary').getByRole('link', { name: libelle, exact: true }).click();
    return;
  }
  const barre = page.getByRole('navigation', { name: 'Navigation principale' });
  const direct = barre.getByRole('link', { name: libelle, exact: true });
  if (await direct.count()) {
    await direct.click();
    return;
  }
  await barre.getByRole('button', { name: 'Plus' }).click();
  await page.getByRole('dialog', { name: 'Toutes les pages' }).getByRole('link', { name: libelle, exact: true }).click();
}

/**
 * Ligne visible d'une liste responsive (`<tr>` du tableau sur PC, carte `<li>` sur mobile)
 * contenant le texte donné.
 */
export function ligneVisible(conteneur: Page | Locator, texte: string | RegExp): Locator {
  return conteneur.getByRole('row').or(conteneur.getByRole('listitem')).filter({ hasText: texte }).filter({ visible: true });
}

/**
 * Lignes de données d'un `Tableau` visible : lignes du corps du tableau (PC) ou cartes de
 * premier niveau (mobile) — pas les listes imbriquées dans les cellules.
 */
export function lignesTableau(page: Page, legende: string): Locator {
  const tableau = page.getByRole('table', { name: legende, exact: true }).filter({ visible: true });
  const liste = page.getByRole('list', { name: legende, exact: true }).filter({ visible: true });
  return tableau.locator(':scope > tbody > tr').or(liste.locator(':scope > li'));
}

/** Remplit (si demandé) la justification d'un dialogue de confirmation et confirme. */
export async function confirmerDialogue(page: Page, titre: string | RegExp, bouton: string, justification?: string): Promise<void> {
  const dialogue = page.getByRole('dialog', { name: titre });
  await expect(dialogue).toBeVisible();
  if (justification !== undefined) await dialogue.getByRole('textbox').fill(justification);
  await dialogue.getByRole('button', { name: bouton, exact: true }).click();
  await expect(dialogue).toBeHidden();
}

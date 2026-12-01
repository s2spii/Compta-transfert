/**
 * Génération de données volumineuses et réalistes (exécutée DANS le navigateur via
 * `page.evaluate`) : opérations réparties sur plusieurs années, dépôts trois fois par semaine,
 * journées passées clôturées (constatées = calculées), journal d'audit (une entrée par
 * création, deux par clôture), comme si l'application avait servi tout ce temps.
 *
 * Écriture directe dans IndexedDB (base `compta-transfert` déjà créée par l'application) :
 * c'est la seule façon d'injecter 50 000 opérations en quelques secondes. La fonction doit
 * rester autonome (aucune variable extérieure) car elle est sérialisée vers la page.
 */

export interface OptionsGeneration {
  nombreOperations: number;
  jours: number;
  /** ISO 8601 : fin de la période (aujourd'hui). */
  maintenantIso: string;
}

export interface BilanGeneration {
  operations: number;
  depots: number;
  journees: number;
  audit: number;
  dureeMs: number;
  /** Échantillons pour les recherches : un MTCN unique et un montant présent. */
  mtcnExemple: string;
  montantExempleCentimes: number;
  clientExemple: string;
}

export async function genererEtInjecter(options: OptionsGeneration): Promise<BilanGeneration> {
  const debut = performance.now();
  let graine = 20261201;
  const alea = () => {
    graine = (graine + 0x6d2b79f5) >>> 0;
    let t = graine;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const entier = (min: number, max: number) => min + Math.floor(alea() * (max - min + 1));
  const deux = (n: number) => String(n).padStart(2, '0');
  const jourLocal = (d: Date) => `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
  const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
  const libelles: Record<string, string> = { WU: 'Western Union', RIA: 'RIA', MG: 'MoneyGram' };
  const clients = [
    'Aminata Diallo', 'Mohamed Benali', 'Fatou Ndiaye', 'Karim Haddad', 'Marie-Claire Dubois', 'Ousmane Traoré', 'Leïla Mansouri',
    'Jean-Baptiste Koffi', 'Nadia Chérif', 'Ibrahima Sow', 'Sofia Pereira', 'Youssef El Amrani', 'Awa Konaté', 'Thomas Martin',
    'Rokia Coulibaly', 'Samir Boukhalfa', 'Mariam Keïta', 'Hugo Lefèvre', 'Binta Bâ', 'Ahmed Zerrouki',
  ];
  const poste = 'Caisse 1';
  const maintenant = new Date(options.maintenantIso);
  const minutesMaxAujourdhui = maintenant.getHours() * 60 + maintenant.getMinutes() - 5;

  // Nombre d'opérations par jour : volume moyen, plus fort le samedi, total exact.
  const jours: Date[] = [];
  for (let i = options.jours - 1; i >= 0; i--) jours.push(new Date(maintenant.getFullYear(), maintenant.getMonth(), maintenant.getDate() - i));
  const poidsJour = jours.map((d) => (d.getDay() === 6 ? 1.4 : d.getDay() === 0 ? 0.5 : 1) * (0.8 + alea() * 0.4));
  const sommePoids = poidsJour.reduce((s, p) => s + p, 0);
  const volumes = poidsJour.map((p) => Math.floor((p / sommePoids) * options.nombreOperations));
  let reste = options.nombreOperations - volumes.reduce((s, v) => s + v, 0);
  for (let i = 0; reste > 0; i = (i + 1) % volumes.length, reste--) volumes[i] = (volumes[i] ?? 0) + 1;

  const operations: Record<string, unknown>[] = [];
  const depots: Record<string, unknown>[] = [];
  const journees: Record<string, unknown>[] = [];
  const audit: Record<string, unknown>[] = [];
  let compteurAudit = 0;
  const auditer = (horodatage: string, action: string, entite: string, entiteId: string, resume: string, apres: unknown) => {
    compteurAudit += 1;
    audit.push({
      id: `${horodatage}_${String(compteurAudit % 10_000).padStart(4, '0')}_${crypto.randomUUID().slice(0, 8)}`,
      horodatage,
      poste,
      action,
      entite,
      entiteId,
      resume,
      apres,
    });
  };

  const balance: Record<string, number> = { WU: 0, RIA: 0, MG: 0 };
  const netDepuisDepot: Record<string, number> = { WU: 0, RIA: 0, MG: 0 };
  let compteurMtcn = 0;
  let mtcnExemple = '';
  let montantExempleCentimes = 0;
  let clientExemple = '';
  const hier = jourLocal(new Date(maintenant.getFullYear(), maintenant.getMonth(), maintenant.getDate() - 1));

  jours.forEach((date, index) => {
    const jour = jourLocal(date);
    const estAujourdhui = index === jours.length - 1;
    const finJournee = estAujourdhui ? Math.max(9 * 60, Math.min(20 * 60, minutesMaxAujourdhui)) : 20 * 60;
    const volume = volumes[index] ?? 0;
    const minutes = Array.from({ length: volume }, () => entier(9 * 60, finJournee)).sort((a, b) => a - b);
    for (const minute of minutes) {
      const tirage = alea();
      const operateur = tirage < 0.45 ? 'WU' : tirage < 0.8 ? 'RIA' : 'MG';
      const envoi = alea() < 0.62;
      const gros = alea() < 0.05;
      const montantCentimes = (envoi ? (gros ? entier(80, 200) * 10 : entier(2, 60) * 10) : gros ? entier(60, 150) * 10 : entier(2, 50) * 10) * 100 + (alea() < 0.3 ? entier(1, 99) : 0);
      const fraisCentimes = envoi ? 300 + Math.floor((montantCentimes * 12 + 500) / 1000) : 0;
      compteurMtcn += 1;
      const chiffres = `${entier(10, 99)}${String(compteurMtcn).padStart(8, '0')}`;
      const mtcn = operateur === 'WU' ? `${chiffres.slice(0, 3)}-${chiffres.slice(3, 6)}-${chiffres.slice(6)}` : operateur === 'RIA' ? `${chiffres}${entier(0, 9)}` : chiffres.slice(2);
      const refNormalisee = mtcn.replace(/[\s-]/g, '').toUpperCase();
      const dateHeure = new Date(date.getFullYear(), date.getMonth(), date.getDate(), Math.floor(minute / 60), minute % 60, entier(0, 59)).toISOString();
      const recent = index >= jours.length - 3;
      const sort = alea();
      const statut = sort < 0.006 ? 'annulee' : recent && sort < 0.02 ? 'brouillon' : 'validee';
      const supprime = sort > 0.997;
      const type = envoi ? 'ENVOI' : 'RECEPTION';
      const client = clients[Math.floor(alea() * clients.length)] ?? 'Client';
      const operation: Record<string, unknown> = {
        id: crypto.randomUUID(),
        creeLe: dateHeure,
        modifieLe: dateHeure,
        creePar: poste,
        modifiePar: poste,
        version: supprime || statut === 'annulee' ? 2 : 1,
        supprimeLe: supprime ? dateHeure : null,
        supprimePar: supprime ? poste : null,
        dateHeure,
        jour,
        operateur,
        type,
        montantCentimes,
        devise: 'EUR',
        fraisCentimes,
        commissionCentimes: Math.floor(fraisCentimes * 0.3),
        mtcn,
        client,
        statut,
        ...(statut === 'annulee' ? { motifAnnulation: 'Erreur de saisie' } : {}),
        empreinte: `${operateur}|${type}|${montantCentimes}|${jour}|${refNormalisee}`,
        refNormalisee,
      };
      operations.push(operation);
      auditer(dateHeure, 'creation', 'operation', operation.id as string, `Création : ${libelles[operateur]}, ${envoi ? 'envoi' : 'réception'} de ${euros.format(montantCentimes / 100)}`, operation);
      if (statut === 'validee' && !supprime) {
        const variation = envoi ? montantCentimes : -montantCentimes;
        balance[operateur] = (balance[operateur] ?? 0) + variation;
        netDepuisDepot[operateur] = (netDepuisDepot[operateur] ?? 0) + variation;
      }
      if (compteurMtcn === Math.floor(options.nombreOperations / 2)) {
        mtcnExemple = mtcn;
        montantExempleCentimes = montantCentimes;
        clientExemple = client;
      }
    }

    // Dépôts : lundi, mercredi, vendredi à 17 h 30.
    if ([1, 3, 5].includes(date.getDay()) && (!estAujourdhui || minutesMaxAujourdhui >= 17 * 60 + 30)) {
      const repartition = ['WU', 'RIA', 'MG']
        .map((operateur) => ({ operateur, montantCentimes: Math.floor(Math.max(0, netDepuisDepot[operateur] ?? 0) / 1000) * 1000 }))
        .filter((l) => l.montantCentimes > 0);
      if (repartition.length > 0) {
        const dateHeure = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 17, 30).toISOString();
        const montantCentimes = repartition.reduce((s, l) => s + l.montantCentimes, 0);
        const depot = {
          id: crypto.randomUUID(),
          creeLe: dateHeure,
          modifieLe: dateHeure,
          creePar: poste,
          modifiePar: poste,
          version: 1,
          supprimeLe: null,
          supprimePar: null,
          dateHeure,
          jour,
          montantCentimes,
          devise: 'EUR',
          repartition,
          reference: `BORD-${jour.replaceAll('-', '')}`,
          banque: 'Banque du quartier',
          compteMasque: '•••• 4821',
          statut: 'valide',
        };
        depots.push(depot);
        auditer(dateHeure, 'creation', 'depot', depot.id, `Création : dépôt de ${euros.format(montantCentimes / 100)}`, depot);
        for (const l of repartition) {
          balance[l.operateur] = (balance[l.operateur] ?? 0) - l.montantCentimes;
          netDepuisDepot[l.operateur] = (netDepuisDepot[l.operateur] ?? 0) - l.montantCentimes;
        }
      }
    }

    // Journées passées clôturées (sauf la veille et aujourd'hui), constatées = calculées.
    if (jour < hier) {
      const le = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 20, 15).toISOString();
      const journee = {
        jour,
        statut: 'cloturee',
        balancesConstatees: { WU: balance.WU, RIA: balance.RIA, MG: balance.MG },
        clotureeLe: le,
        clotureePar: poste,
        historique: [
          { action: 'saisie_constatee', le, par: poste },
          { action: 'cloture', le, par: poste },
        ],
        modifieLe: le,
        version: 2,
      };
      journees.push(journee);
      auditer(le, 'saisie_constatee', 'journee', jour, `Balances constatées du ${jour}`, undefined);
      auditer(le, 'cloture', 'journee', jour, `Clôture de la journée du ${jour}`, journee);
    }
  });

  await new Promise<void>((resolve, reject) => {
    const ouverture = indexedDB.open('compta-transfert');
    ouverture.onerror = () => reject(ouverture.error ?? new Error('Erreur IndexedDB'));
    ouverture.onsuccess = () => {
      const base = ouverture.result;
      const transaction = base.transaction(['operations', 'depots', 'journees', 'audit'], 'readwrite');
      const ecrire = (table: string, lignes: Record<string, unknown>[]) => {
        const magasin = transaction.objectStore(table);
        for (const ligne of lignes) {
          if (ligne.apres === undefined) delete ligne.apres;
          magasin.put(ligne);
        }
      };
      ecrire('operations', operations);
      ecrire('depots', depots);
      ecrire('journees', journees);
      ecrire('audit', audit);
      transaction.oncomplete = () => {
        base.close();
        resolve();
      };
      transaction.onerror = () => reject(transaction.error ?? new Error('Erreur IndexedDB'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Erreur IndexedDB'));
    };
  });

  return {
    operations: operations.length,
    depots: depots.length,
    journees: journees.length,
    audit: audit.length,
    dureeMs: Math.round(performance.now() - debut),
    mtcnExemple,
    montantExempleCentimes,
    clientExemple,
  };
}

import { describe, expect, it } from 'vitest';
import type { ContexteValidation, LigneATraiter, LigneConvertie } from '../types';
import { CODES_REGLES, REGLES, reglesActives, validerLigne, type CodeRegle } from './regles';

const maintenant = new Date('2026-12-01T12:00:00Z');
const contexte = (modifs: Partial<ContexteValidation> = {}): ContexteValidation => ({
  maintenant,
  parametres: { deviseParDefaut: 'EUR', seuilMontantInhabituelCentimes: 300_000 },
  joursClotures: new Set(),
  ...modifs,
});

const convertieValide: LigneConvertie = {
  dateHeure: '2026-11-30T10:00:00.000Z',
  operateur: 'WU',
  type: 'ENVOI',
  montantCentimes: 15_000,
  mtcn: '1234567890',
};

function ligne(modifs: Partial<LigneATraiter> & { convertie?: Partial<LigneConvertie> } = {}): LigneATraiter {
  return {
    numero: 2,
    cellules: ['30/11/2026 11:00', 'Envoi', '150,00', '1234567890'],
    nombreColonnesAttendu: 4,
    valeursLues: { dateHeure: '30/11/2026 11:00', type: 'Envoi', montant: '150,00', mtcn: '1234567890' },
    valeurs: { dateHeure: '30/11/2026 11:00', type: 'Envoi', montant: '150,00', mtcn: '1234567890' },
    erreurs: {},
    ...modifs,
    convertie: { ...convertieValide, ...modifs.convertie },
  };
}

/** Problèmes d'une seule règle. */
function verifier(code: CodeRegle, l: LigneATraiter, ctx = contexte()) {
  const regle = REGLES.find((r) => r.code === code)!;
  return validerLigne(l, ctx, [regle]);
}

describe('type_signe_incoherent (suite revue import)', () => {
  it('avertit quand le type de la colonne contredit le signe du montant', () => {
    const l = ligne({ convertie: { type: 'RECEPTION', montantCentimes: 5_000 }, avertissements: { type: 'Type « Send » (envoi) mais montant négatif : importé comme réception' } });
    const [p] = verifier('type_signe_incoherent', l);
    expect(p).toMatchObject({ niveau: 'avertissement', champ: 'type' });
    expect(p?.message).toMatch(/« Send »/);
    expect(p?.correction?.modifications).toEqual({ type: 'ENVOI' });
    expect(verifier('type_signe_incoherent', ligne())).toEqual([]);
  });
});

describe('registre des règles', () => {
  it('chaque règle a un code unique, un libellé et un niveau', () => {
    expect(new Set(REGLES.map((r) => r.code)).size).toBe(REGLES.length);
    expect(REGLES.map((r) => r.code)).toEqual(CODES_REGLES);
    for (const r of REGLES) {
      expect(r.libelle).not.toBe('');
      expect(['erreur', 'avertissement']).toContain(r.niveau);
    }
  });

  it('une ligne correcte ne produit aucun problème avec les règles par défaut', () => {
    expect(validerLigne(ligne(), contexte())).toEqual([]);
  });

  it('active ou désactive les règles à la demande ; les règles indispensables restent actives', () => {
    const codes = reglesActives({ montant_inhabituel: false, reference_absente: true, date_valide: false }).map((r) => r.code);
    expect(codes).not.toContain('montant_inhabituel');
    expect(codes).toContain('reference_absente');
    expect(codes).toContain('date_valide');
    expect(reglesActives().map((r) => r.code)).not.toContain('reference_absente');
  });
});

describe('règles', () => {
  it('ligne_vide : ignore une ligne dont les colonnes choisies sont vides', () => {
    const [p] = verifier('ligne_vide', ligne({ valeursLues: {}, cellules: ['', '', 'note', ''] }));
    expect(p).toMatchObject({ code: 'ligne_vide', niveau: 'avertissement', ignorer: true });
  });

  it('ligne_total : ignore une ligne de total sans date', () => {
    const l = ligne({ cellules: ['Total', '', '1 234,00', ''], erreurs: { dateHeure: 'Date absente' }, convertie: { dateHeure: undefined } });
    expect(verifier('ligne_total', l)[0]).toMatchObject({ ignorer: true, message: 'Ligne de total ignorée' });
    expect(verifier('ligne_total', ligne())).toEqual([]);
  });

  it('ligne_total : une vraie ligne à la date mal formée n’est pas prise pour un total (revue #11)', () => {
    // Client « Total Energies », date illisible : c'est une ligne normale (en erreur), pas un total.
    const l = ligne({
      cellules: ['2/12/26 9h', 'Envoi', '450,00', 'Total Energies'],
      valeursLues: { dateHeure: '2/12/26 9h', type: 'Envoi', montant: '450,00', client: 'Total Energies' },
      erreurs: { dateHeure: 'Date illisible : « 2/12/26 9h »' },
      convertie: { dateHeure: undefined, client: 'Total Energies' },
    });
    expect(verifier('ligne_total', l)).toEqual([]);
    // Même client en première colonne, date valide : ligne normale.
    const premiere = ligne({ cellules: ['Total Energies', '30/11/2026 11:00', '450,00'], valeursLues: { client: 'Total Energies', dateHeure: '30/11/2026 11:00', montant: '450,00' } });
    expect(verifier('ligne_total', premiere)).toEqual([]);
  });

  it('ligne_total : date vide, ou première cellule « Total »/« Sous-total » hors champ texte (revue #11)', () => {
    const sansDate = ligne({ cellules: ['', 'Total WU', '1 234,00', ''], valeursLues: { type: 'Total WU', montant: '1 234,00' }, convertie: { dateHeure: undefined } });
    expect(verifier('ligne_total', sansDate)[0]).toMatchObject({ ignorer: true });
    const sousTotalDate = ligne({
      cellules: ['Sous-total', '30/11/2026', '', '575,00'],
      valeursLues: { dateHeure: '30/11/2026', montant: '575,00' },
      convertie: { dateHeure: new Date(2026, 10, 30).toISOString() },
    });
    expect(verifier('ligne_total', sousTotalDate)[0]).toMatchObject({ ignorer: true });
  });

  it('date_valide : reprend le message de conversion', () => {
    const [p] = verifier('date_valide', ligne({ erreurs: { dateHeure: 'Date illisible : « x »' }, convertie: { dateHeure: undefined } }));
    expect(p).toMatchObject({ niveau: 'erreur', message: 'Date illisible : « x »', champ: 'dateHeure' });
    expect(p?.correction?.libelle).toMatch(/format de date/);
  });

  it('date_future : refuse une date future et propose d’inverser jour et mois', () => {
    // 12/03/2027 lu au lieu du 03/12/2026 ? Non : l'inversion de 2026-12-05 (5 décembre) donne le 12 mai.
    const [p] = verifier('date_future', ligne({ convertie: { dateHeure: new Date(2026, 11, 5, 10, 0).toISOString() } }));
    expect(p).toMatchObject({ niveau: 'erreur', champ: 'dateHeure' });
    expect(p?.message).toBe('Date dans le futur : 05/12/2026 10:00');
    expect(p?.correction).toEqual({
      libelle: 'Jour et mois inversés ? Lire le 12/05/2026 10:00',
      modifications: { dateHeure: new Date(2026, 4, 12, 10, 0).toISOString() },
    });
    expect(verifier('date_future', ligne())).toEqual([]);
  });

  it('montant_valide : reprend le message de conversion', () => {
    const [p] = verifier('montant_valide', ligne({ erreurs: { montantCentimes: 'Montant absent' }, convertie: { montantCentimes: undefined } }));
    expect(p).toMatchObject({ niveau: 'erreur', message: 'Montant absent' });
  });

  it('montant_positif : un montant négatif propose une réception', () => {
    const [p] = verifier('montant_positif', ligne({ convertie: { montantCentimes: -5_000 } }));
    expect(p?.message.replace(/[\u202f\u00a0]/g, ' ')).toBe('Montant négatif : -50,00 €');
    expect(p?.correction?.libelle.replace(/[\u202f\u00a0]/g, ' ')).toBe('Interpréter comme une réception de 50,00 € ?');
    expect(p?.correction?.modifications).toEqual({ type: 'RECEPTION', montantCentimes: 5_000 });
  });

  it('montant_positif : un montant négatif déjà en réception propose de retirer le signe ; zéro est refusé', () => {
    const [p] = verifier('montant_positif', ligne({ convertie: { type: 'RECEPTION', montantCentimes: -5_000 } }));
    expect(p?.correction?.modifications).toEqual({ montantCentimes: 5_000 });
    expect(verifier('montant_positif', ligne({ convertie: { montantCentimes: 0 } }))[0]?.message).toBe('Montant nul');
  });

  it('type_connu et operateur_connu : reprennent la conversion et expliquent quoi faire', () => {
    const t = verifier('type_connu', ligne({ erreurs: { type: 'Type inconnu : « Change »' }, valeurs: { type: 'Change' }, convertie: { type: undefined } }));
    expect(t[0]).toMatchObject({ niveau: 'erreur', message: 'Type inconnu : « Change »' });
    expect(t[0]?.correction?.libelle).toBe('Ajoutez « Change » aux valeurs d’envoi ou de réception (étape « Colonnes »).');
    const o = verifier('operateur_connu', ligne({ erreurs: { operateur: 'Opérateur absent' }, convertie: { operateur: undefined } }));
    expect(o[0]).toMatchObject({ niveau: 'erreur', message: 'Opérateur absent' });
  });

  it('devise_connue : refuse un code illisible ou inexistant', () => {
    expect(verifier('devise_connue', ligne({ erreurs: { devise: 'Devise inconnue : « Euros »' } }))[0]?.niveau).toBe('erreur');
    expect(verifier('devise_connue', ligne({ convertie: { devise: 'ZZZ' } }))[0]?.message).toBe('Devise inconnue : ZZZ');
    expect(verifier('devise_connue', ligne({ convertie: { devise: 'USD' } }))).toEqual([]);
  });

  it('devise_geree : avertit qu’une autre devise ne compte pas dans les balances', () => {
    const [p] = verifier('devise_geree', ligne({ convertie: { devise: 'USD' } }));
    expect(p).toMatchObject({ niveau: 'avertissement' });
    expect(p?.message).toBe('Devise USD : l’opération ne comptera pas dans les balances (seul EUR est suivi).');
    expect(verifier('devise_geree', ligne({ convertie: { devise: 'EUR' } }))).toEqual([]);
  });

  it('frais_valides : frais illisibles ou négatifs', () => {
    expect(verifier('frais_valides', ligne({ erreurs: { fraisCentimes: 'Frais invalides : « x »' } }))[0]?.message).toBe('Frais invalides : « x »');
    const [p] = verifier('frais_valides', ligne({ convertie: { fraisCentimes: -300 } }));
    expect(p?.correction?.modifications).toEqual({ fraisCentimes: 300 });
    expect(verifier('frais_valides', ligne({ convertie: { commissionCentimes: -1 } }))).toHaveLength(1);
  });

  it('frais_superieurs_montant : avertit si les frais dépassent le montant', () => {
    expect(verifier('frais_superieurs_montant', ligne({ convertie: { fraisCentimes: 20_000 } }))[0]?.niveau).toBe('avertissement');
    expect(verifier('frais_superieurs_montant', ligne({ convertie: { fraisCentimes: 500 } }))).toEqual([]);
  });

  it('montant_inhabituel : avertit au-delà du seuil des paramètres', () => {
    const [p] = verifier('montant_inhabituel', ligne({ convertie: { montantCentimes: 350_000 } }));
    expect(p?.niveau).toBe('avertissement');
    expect(p?.message.replace(/[\u202f\u00a0]/g, ' ')).toBe('Montant inhabituel : 3 500,00 € (seuil : 3 000,00 €)');
  });

  it('journee_cloturee : refuse une ligne datée d’une journée clôturée', () => {
    const [p] = verifier('journee_cloturee', ligne(), contexte({ joursClotures: new Set(['2026-11-30']) }));
    expect(p).toMatchObject({ niveau: 'erreur', message: 'La journée du 30/11/2026 est clôturée.' });
    expect(p?.correction?.libelle).toMatch(/Rouvrez la journée/);
  });

  it('colonnes_incoherentes : ERREUR si le nombre de cellules diffère de l’en-tête (revue #3)', () => {
    const [p] = verifier('colonnes_incoherentes', ligne({ cellules: ['a', 'b', 'c'] }));
    expect(p).toMatchObject({ niveau: 'erreur' });
    expect(p?.message).toBe('La ligne compte 3 cellules au lieu de 4 : les valeurs risquent d’être décalées. Vérifiez le séparateur ou les guillemets.');
    // « 150,50 » coupé en deux par un séparateur virgule : les cellules suivantes sont décalées.
    expect(verifier('colonnes_incoherentes', ligne({ cellules: ['30/11/2026 11:00', 'Envoi', '150', '50', '1234567890'] }))[0]?.niveau).toBe('erreur');
    // Cellules vides en trop à la fin (séparateur final) : rien n'est décalé.
    expect(verifier('colonnes_incoherentes', ligne({ cellules: ['30/11/2026 11:00', 'Envoi', '150,00', '1234567890', '', ' '] }))).toEqual([]);
  });

  it('colonnes_incoherentes : désactivable seulement explicitement, avec un avertissement (revue #3)', () => {
    const regle = REGLES.find((r) => r.code === 'colonnes_incoherentes');
    expect(regle).toMatchObject({ niveau: 'erreur', desactivable: true, activeParDefaut: true });
    expect(regle?.avertissementDesactivation).toMatch(/décalées/);
    expect(reglesActives().map((r) => r.code)).toContain('colonnes_incoherentes');
  });

  it('transaction_annulee : ignore (par défaut) une transaction annulée, remboursée ou refusée (revue #6)', () => {
    for (const valeurs of [{ statut: 'Annulée' }, { statut: 'CANCELLED' }, { statut: 'Remboursé' }, { statut: 'Refunded' }, { statut: 'Refusé' }, { statut: 'Void' }, { type: 'Refund' }, { type: 'Cancel' }]) {
      const [p] = verifier('transaction_annulee', ligne({ valeurs: { ...ligne().valeurs, ...valeurs }, valeursLues: { ...ligne().valeursLues, ...valeurs } }));
      expect(p, JSON.stringify(valeurs)).toMatchObject({ code: 'transaction_annulee', ignorer: true });
      expect(p?.message).toMatch(/annulée, remboursée ou refusée/);
    }
    for (const statut of ['Payé', 'Paid', 'Disponible', 'Envoyé', 'Reversement commission']) {
      expect(verifier('transaction_annulee', ligne({ valeurs: { ...ligne().valeurs, statut }, valeursLues: { ...ligne().valeursLues, statut } })), statut).toEqual([]);
    }
    expect(REGLES.find((r) => r.code === 'transaction_annulee')).toMatchObject({ desactivable: true, activeParDefaut: true });
  });

  it('saut_de_ligne : un saut de ligne dans un champ clé met la ligne en erreur (revue #2)', () => {
    for (const champ of ['dateHeure', 'montant', 'operateur', 'type', 'client', 'mtcn'] as const) {
      const valeursLues = { ...ligne().valeursLues, [champ]: 'Dupont\n01/12/2026 11:00;WU' };
      const [p] = verifier('saut_de_ligne', ligne({ valeursLues }));
      expect(p, champ).toMatchObject({ code: 'saut_de_ligne', niveau: 'erreur' });
      expect(p?.message).toMatch(/^Saut de ligne dans la cellule/);
    }
    // Un commentaire sur plusieurs lignes reste permis.
    expect(verifier('saut_de_ligne', ligne({ valeursLues: { ...ligne().valeursLues, commentaire: 'ligne 1\nligne 2' } }))).toEqual([]);
    expect(REGLES.find((r) => r.code === 'saut_de_ligne')?.desactivable).toBe(false);
  });

  it('reference_alteree : repère une référence transformée par un tableur', () => {
    expect(verifier('reference_alteree', ligne({ convertie: { mtcn: '1,23457E+09' } }))[0]?.niveau).toBe('avertissement');
    expect(verifier('reference_alteree', ligne()).length).toBe(0);
  });

  it('reference_absente : avertit sans MTCN ni référence (désactivée par défaut)', () => {
    expect(verifier('reference_absente', ligne({ convertie: { mtcn: undefined } }))[0]?.niveau).toBe('avertissement');
  });

  it('texte_trop_long : propose de tronquer', () => {
    const [p] = verifier('texte_trop_long', ligne({ convertie: { client: 'x'.repeat(250) } }));
    expect(p?.niveau).toBe('erreur');
    expect(p?.correction?.modifications).toEqual({ client: 'x'.repeat(200) });
  });
});

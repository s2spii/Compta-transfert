/**
 * GABARIT RIA — HYPOTHÈSE : aucun fichier réel n'a encore été fourni.
 * Dès réception d'un export réel : anonymiser, déposer dans `docs/samples/`, ajuster ce gabarit
 * et ajouter un test de non-régression (voir `docs/IMPORT_CSV.md`).
 */
import type { DefinitionProfilPredefini } from '../registre';

const profil: DefinitionProfilPredefini = {
  id: 'predefini-ria',
  ordre: 2,
  nom: 'RIA (gabarit)',
  description:
    'Hypothèse à ajuster dès réception d’un fichier réel : relevé agent (Date avec l’heure, Order Number, PIN, Type « Send » / « Payout », Amount, Fee, Currency, Customer).',
  operateur: 'RIA',
  encodage: 'auto',
  separateur: 'auto',
  lignesAIgnorer: 0,
  aEntete: true,
  mapping: {
    dateHeure: 'Date',
    reference: 'Order Number',
    mtcn: 'PIN',
    type: 'Type',
    montant: 'Amount',
    frais: 'Fee',
    devise: 'Currency',
    client: 'Customer',
  },
  formatDate: 'dd/MM/yyyy HH:mm|yyyy-MM-dd HH:mm',
  separateurDecimal: 'auto',
  valeursType: { ENVOI: ['Send', 'Sent', 'Envoi'], RECEPTION: ['Payout', 'Paid', 'Pay', 'Paiement', 'Réception'] },
  typeSelonSigne: false,
  valeursParDefaut: { devise: 'EUR' },
  version: 1,
};

export default profil;

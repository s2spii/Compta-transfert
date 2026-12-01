/**
 * GABARIT Western Union — HYPOTHÈSE : aucun fichier réel n'a encore été fourni.
 * Dès réception d'un export réel : anonymiser, déposer dans `docs/samples/`, ajuster ce gabarit
 * (noms de colonnes, format de date, valeurs de type) et ajouter un test de non-régression
 * (voir `docs/IMPORT_CSV.md`).
 */
import type { DefinitionProfilPredefini } from '../registre';

const profil: DefinitionProfilPredefini = {
  id: 'predefini-western-union',
  ordre: 1,
  nom: 'Western Union (gabarit)',
  description:
    'Hypothèse à ajuster dès réception d’un fichier réel : relevé d’activité agent en anglais (Date, Time, MTCN, Transaction Type « Send » / « Pay », Principal, Charges, Currency, Customer Name).',
  operateur: 'WU',
  encodage: 'auto',
  separateur: 'auto',
  lignesAIgnorer: 0,
  aEntete: true,
  mapping: {
    date: 'Date',
    heure: 'Time',
    mtcn: 'MTCN',
    type: 'Transaction Type',
    montant: 'Principal',
    frais: 'Charges',
    devise: 'Currency',
    client: 'Customer Name',
  },
  formatDate: 'dd/MM/yyyy|yyyy-MM-dd',
  separateurDecimal: 'auto',
  valeursType: { ENVOI: ['Send', 'Sent', 'Send Money', 'Envoi'], RECEPTION: ['Pay', 'Paid', 'Receive', 'Paiement', 'Réception'] },
  typeSelonSigne: false,
  valeursParDefaut: { devise: 'EUR' },
  version: 1,
};

export default profil;

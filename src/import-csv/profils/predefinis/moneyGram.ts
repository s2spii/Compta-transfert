/**
 * GABARIT MoneyGram — HYPOTHÈSE : aucun fichier réel n'a encore été fourni.
 * Dès réception d'un export réel : anonymiser, déposer dans `docs/samples/`, ajuster ce gabarit
 * et ajouter un test de non-régression (voir `docs/IMPORT_CSV.md`).
 */
import type { DefinitionProfilPredefini } from '../registre';

const profil: DefinitionProfilPredefini = {
  id: 'predefini-moneygram',
  ordre: 3,
  nom: 'MoneyGram (gabarit)',
  description:
    'Hypothèse à ajuster dès réception d’un fichier réel : relevé agent (Date/Time, Reference Number, Transaction Type « Send » / « Receive », Face Amount, Fee, Currency, Consumer Name) ; un montant négatif est lu comme une réception.',
  operateur: 'MG',
  encodage: 'auto',
  separateur: 'auto',
  lignesAIgnorer: 0,
  aEntete: true,
  mapping: {
    dateHeure: 'Date/Time',
    mtcn: 'Reference Number',
    type: 'Transaction Type',
    montant: 'Face Amount',
    frais: 'Fee',
    devise: 'Currency',
    client: 'Consumer Name',
  },
  formatDate: 'dd/MM/yyyy HH:mm|yyyy-MM-dd HH:mm',
  separateurDecimal: 'auto',
  valeursType: { ENVOI: ['Send', 'Sent', 'Envoi'], RECEPTION: ['Receive', 'Received', 'Pay', 'Paiement', 'Réception'] },
  typeSelonSigne: true,
  valeursParDefaut: { devise: 'EUR' },
  version: 1,
};

export default profil;

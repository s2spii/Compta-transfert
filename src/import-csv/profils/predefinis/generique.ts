/**
 * Profil « Générique (FR) » : fichier tenu à la main ou exporté d'un tableur, en français.
 * Le moteur reconnaît aussi les codes usuels (WU, RIA, MG ; envoi, réception…) sans les déclarer ici.
 */
import type { DefinitionProfilPredefini } from '../registre';

const profil: DefinitionProfilPredefini = {
  id: 'predefini-generique-fr',
  ordre: 0,
  nom: 'Générique (FR)',
  description:
    'Fichier en français avec une ligne de titres : Date ; Heure ; Opérateur ; Type ; Montant ; Frais ; Commission ; Devise ; MTCN ; Référence ; Client ; Commentaire. Séparateur et encodage détectés automatiquement.',
  operateur: null,
  encodage: 'auto',
  separateur: 'auto',
  lignesAIgnorer: 0,
  aEntete: true,
  mapping: {
    date: 'Date',
    heure: 'Heure',
    operateur: 'Opérateur',
    type: 'Type',
    montant: 'Montant',
    frais: 'Frais',
    commission: 'Commission',
    devise: 'Devise',
    mtcn: 'MTCN',
    reference: 'Référence',
    client: 'Client',
    commentaire: 'Commentaire',
  },
  formatDate: 'dd/MM/yyyy HH:mm|yyyy-MM-dd HH:mm',
  separateurDecimal: 'auto',
  valeursType: { ENVOI: ['Envoi', 'E', 'Envoyé'], RECEPTION: ['Réception', 'R', 'Retrait', 'Paiement'] },
  typeSelonSigne: false,
  valeursOperateur: { WU: ['WU', 'Western Union'], RIA: ['RIA'], MG: ['MG', 'MoneyGram'] },
  valeursParDefaut: { devise: 'EUR' },
  version: 1,
};

export default profil;

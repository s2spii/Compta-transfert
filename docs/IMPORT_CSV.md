# Import CSV — fonctionnement et ajout d’un format

Ce guide décrit le moteur d’import des relevés d’opérateurs (Western Union, RIA, MoneyGram) et la façon d’ajouter un nouveau format **sans modifier le moteur**. Contrat : [`DECISIONS.md`](../DECISIONS.md) D‑08 (doublons) et D‑09 (import).

> **État actuel : aucun format réel d’opérateur n’est connu.** Les profils « Western Union (gabarit) », « RIA (gabarit) » et « MoneyGram (gabarit) » sont des **hypothèses** à ajuster dès réception d’un fichier réel. Le profil « Générique (FR) » et la détection automatique couvrent les fichiers tenus à la main.

---

## 1. Le parcours côté utilisateur (`/imports`)

1. **Fichier** : glisser-déposer ou « Choisir un fichier » (`.csv`, `.txt`, 20 Mo max.) et choix du format (« Détection automatique » par défaut, ou un profil).
2. **Aperçu** : premières lignes brutes, encodage et séparateur détectés (modifiables), lignes à ignorer en haut, en‑tête oui/non.
3. **Colonnes** : où trouver chaque information (pré‑rempli), signification des valeurs de type et d’opérateur, format de date, séparateur décimal, aperçu des lignes converties, **« Enregistrer comme profil »**.
4. **Vérification** : chaque ligne reçoit un statut (*Prête*, *À vérifier*, *Erreur*, *Doublon*, *Ignorée*), ses messages et une **correction proposée** (applicable d’un clic, ou à toutes les lignes semblables) ; filtres par statut ; « Importer quand même » pour un doublon certain ; règles activables.
5. **Import** : les lignes retenues sont écrites **en brouillon** dans un **lot** (elles ne comptent pas encore) → « Valider définitivement » ou « Annuler l’import » (motif obligatoire, tracé dans l’audit).

L’onglet **Historique** liste les lots (fichier, date, profil, statut, compteurs) avec le rapport ligne par ligne, la validation, l’annulation et l’export du rapport en CSV. `/imports/profils` gère les profils (création, modification, duplication, suppression, export/import JSON ; les modèles livrés sont en lecture seule mais duplicables).

## 2. Le pipeline (`src/import-csv/`)

Chaque étape est une fonction pure, testée séparément. Seul `importeur.ts` touche la base.

```
octets ─► lecture/encodage.ts    decoderOctets()        BOM → UTF‑16 sans BOM → UTF‑8 strict → repli windows‑1252
       ─► lecture/separateur.ts  detecterSeparateur()   ; , tabulation | — régularité du nombre de colonnes (guillemets respectés)
                                 suggererLignesAIgnorer() lignes de titre avant l’en‑tête
       ─► lecture/parseur.ts     analyserCsv()          PapaParse (chargé à la demande), n° de ligne physique, lignes vides, en‑têtes uniques
       ─► lecture/empreinte.ts   empreinteSha256()      détection d’un fichier déjà importé
       ─► mapping.ts             resoudreMapping(), suggererMapping(), extraireValeurs(), indicesPourConfiguration()
       ─► conversion.ts          convertirValeurs()     dates (dates.ts), montants (parserMontant), type, opérateur, devise
       ─► validation/regles.ts   REGLES, validerLigne() règles séparées, activables
       ─► doublons.ts            DetecteurDoublons      base + fichier, sur detecterDoublons() du domaine (index pour 10 000+ lignes)
       ─► analyse.ts             analyserLignes()       statut de chaque ligne, résumé, rapport (D‑04)
       ─► importeur.ts           analyserFichier(), importerEnBrouillon(), validerImport(), annulerImport()
```

Modules annexes : `preparation.ts` (détection automatique du profil et configuration de départ), `profils/` (registre, prédéfinis, JSON, reconnaissance), `rapport.ts` (export CSV du rapport), `libelles.ts`.

### Règles de décision

| Situation | Résultat |
|---|---|
| Ligne vide (colonnes choisies vides) ou ligne de total sans date | **Ignorée** |
| Au moins une règle de niveau `erreur` | **Erreur** (non importée) ; correction proposée si possible |
| Doublon **certain** (même opérateur + même MTCN, à défaut même référence ; base ou fichier) | **Doublon** (non importé) — « Importer quand même » possible |
| Doublon **probable** (même opérateur, type, montant, à ≤ `fenetreDoublonMinutes`) | Importée en brouillon, **À vérifier** |
| Avertissements seulement | Importée, **À vérifier** |
| Aucun problème | **Prête** |
| Fichier dont l’empreinte SHA‑256 correspond à un lot non annulé | Bandeau d’avertissement ; l’import exige une confirmation explicite |
| Journée clôturée (analyse) | Ligne en **Erreur** ; si la journée est clôturée entre l’analyse et l’import, **rien n’est écrit** (`ErreurJourneeCloturee`) |

Performance : lecture, conversion et règles sont traitées par tranches de 2 000 lignes en rendant la main au navigateur (indicateur d’avancement). PapaParse est chargé à la demande.

## 3. Schéma d’un profil (`ProfilImport`, D‑09)

| Champ | Rôle | Exemple |
|---|---|---|
| `nom`, `description` | Identification | « RIA — relevé mensuel » |
| `operateur` | Opérateur fixe, ou `null` si une colonne le donne | `'RIA'` |
| `encodage` | `auto`, `utf-8`, `windows-1252`, `iso-8859-1`, `utf-16le` | `'auto'` |
| `separateur` | `auto`, `,`, `;`, `\t`, `\|` | `'auto'` |
| `lignesAIgnorer` | Lignes de titre avant l’en‑tête | `2` |
| `aEntete` | Première ligne = titres des colonnes | `true` |
| `mapping` | Champ → **titre** de colonne (avec en‑tête) ou **index** (0 = première) | `{ dateHeure: 'Date', montant: 'Amount', mtcn: 'PIN' }` |
| `formatDate` | Format date‑fns ; plusieurs formats séparés par `\|` | `'dd/MM/yyyy HH:mm\|yyyy-MM-dd HH:mm'` |
| `separateurDecimal` | `,`, `.` ou `auto` | `'auto'` |
| `valeursType` | Valeurs signifiant envoi / réception (sans casse ni accents) | `{ ENVOI: ['Send'], RECEPTION: ['Payout'] }` |
| `typeSelonSigne` | Montant négatif ⇒ réception (valeur absolue retenue) | `false` |
| `valeursOperateur` | Valeurs d’une colonne opérateur | `{ MG: ['MGI'] }` |
| `valeursParDefaut` | Valeurs utilisées si la colonne est absente ou vide | `{ devise: 'EUR', heure: '12:00' }` |
| `version` | Version du format de profil | `1` |

Champs d’import (`ChampImport`) : `dateHeure` **ou** `date` (+ `heure`), `operateur`, `type`, `montant`, `devise`, `frais`, `commission`, `reference`, `mtcn`, `client`, `commentaire`.

Toujours reconnus sans configuration : *envoi, envoyé, send, sent* ; *réception, reçu, retrait, paiement, payé, receive, pay, paid, payout* ; *WU, Western Union, RIA, MG, MoneyGram, MGI* ; le symbole « € » pour EUR ; l’ISO 8601 complet pour les dates.

Format JSON d’échange : `{ "format": "compta-transfert/profil-import", "version": 1, "profil": { … } }` (validé par Zod ; l’identité n’est jamais exportée).

## 4. Ajouter un nouveau format à partir d’un fichier réel

1. **Anonymiser** le fichier (voir [`samples/README.md`](samples/README.md)) : remplacer noms, téléphones, comptes, MTCN par des valeurs fictives **de même forme** ; conserver l’encodage, le séparateur, les titres, les formats de date et de montant, les lignes de titre et de total.
2. **Déposer** l’échantillon dans `docs/samples/` (ex. `wu-releve-agent.csv`).
3. **Créer le profil** :
   - soit dans l’application : importer le fichier, régler les colonnes, « Enregistrer comme profil », puis l’exporter en JSON depuis `/imports/profils` ;
   - soit **dans le code** pour le livrer à tous : ajouter un fichier `src/import-csv/profils/predefinis/<nom>.ts` qui exporte par défaut une `DefinitionProfilPredefini` (identifiant fixe `predefini-…`, `ordre` d’affichage). Il est **chargé automatiquement** (`import.meta.glob`) : aucun registre à modifier. Pour un opérateur dont le gabarit existe, **mettez à jour le gabarit** et retirez la mention « hypothèse » de sa description.
4. **Écrire le test de non‑régression** : ajouter un cas dans `CAS` de [`src/import-csv/echantillons.test.ts`](../src/import-csv/echantillons.test.ts) (profil utilisé, encodage et séparateur attendus, statut de chaque ligne, compteurs du rapport, quelques valeurs converties). Le test « chaque fichier de docs/samples a son cas de test » échoue tant que ce cas manque.
5. Lancer `npx vitest run src/import-csv` : tout doit être vert. Aucun fichier du moteur n’a été modifié.

Si un nouvel en‑tête usuel doit être reconnu par la **suggestion automatique**, ajoutez son synonyme (normalisé : minuscules, sans accents ni ponctuation) dans `SYNONYMES_CHAMPS` (`mapping.ts`) avec un test dans `mapping.test.ts`.

## 5. Ajouter une règle de validation

Dans `src/import-csv/validation/regles.ts` :

1. ajouter son code à `CODES_REGLES` ;
2. la déclarer dans `REGLES` avec `regle({ code, libelle, niveau: 'erreur' | 'avertissement', desactivable?, activeParDefaut?, constater(ligne, contexte) })` ; `constater` renvoie `null`, un constat ou une liste de constats `{ message, champ?, correction?: { libelle, modifications? }, ignorer? }` ;
3. ajouter un test dans `regles.test.ts`.

La règle apparaît automatiquement dans l’assistant (statuts, messages, corrections, réglages « Règles de vérification » si elle est désactivable). Les règles indispensables à une opération valide (`desactivable: false`) restent toujours actives ; un dernier contrôle Zod (`schemaSaisieOperation`) protège de toute façon l’écriture.

Règles livrées : ligne vide, ligne de total, date lisible, date non future (correction : inverser jour et mois), montant lisible, montant > 0 (correction : réception), type reconnu, opérateur reconnu, devise connue, devise non suivie (avertissement), frais lisibles et positifs, frais > montant, montant inhabituel (seuil des paramètres), journée clôturée, nombre de colonnes incohérent, référence abîmée par un tableur (notation scientifique), référence absente (désactivée par défaut), texte trop long (correction : tronquer).

## 6. FAQ

**Les accents sont illisibles (« Ã© », « � »).** Mauvais encodage : à l’étape « Aperçu », choisissez « Windows‑1252 » (export Excel sous Windows) ou « UTF‑8 ». Le profil enregistré retiendra ce choix.

**Tout est dans une seule colonne.** Le séparateur ne correspond pas : choisissez point‑virgule, virgule, tabulation ou barre verticale.

**Les titres des colonnes sont des données / la première ligne est un titre de rapport.** Réglez « Lignes à ignorer en haut » et « La première ligne contient les titres ».

**Les montants sont faux d’un facteur 100 ou 1 000.** Réglez le séparateur des décimales (« 1.234 » est lu 1 234 € en automatique, 1,234 € avec le point).

**Les dates sont dans le futur ou refusées.** Le format de date ne correspond pas (jour et mois inversés ?) : choisissez le bon format ; une correction « Jour et mois inversés ? » est proposée.

**Le MTCN ressemble à « 1,23457E+09 ».** Le fichier a été ouvert puis enregistré dans Excel : réexportez‑le depuis le portail de l’opérateur sans l’ouvrir dans un tableur.

**J’ai importé le mauvais fichier.** Historique → le lot → « Annuler l’import » (motif) : ses opérations vont à la corbeille, l’annulation est tracée. Un lot annulé n’empêche pas de réimporter le bon fichier.

**Une ligne d’une journée clôturée est en erreur.** Rouvrez la journée (écran Journée, justification obligatoire), puis relancez la vérification.

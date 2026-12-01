# Import CSV — fonctionnement et ajout d’un format

Ce guide décrit le moteur d’import des relevés d’opérateurs (Western Union, RIA, MoneyGram) et la façon d’ajouter un nouveau format **sans modifier le moteur**. Contrat : [`DECISIONS.md`](../DECISIONS.md) D‑08 (doublons), D‑09 (import) et **D‑17 (règles de sûreté de l’import)**.

> **État actuel : aucun format réel d’opérateur n’est connu.** Les profils « Western Union (gabarit) », « RIA (gabarit) » et « MoneyGram (gabarit) » sont des **hypothèses** à ajuster dès réception d’un fichier réel. Le profil « Générique (FR) » et la détection automatique couvrent les fichiers tenus à la main.

---

## 1. Le parcours côté utilisateur (`/imports`)

1. **Fichier** : glisser-déposer ou « Choisir un fichier » (`.csv`, `.txt`, 20 Mo max.) et choix du format (« Détection automatique » par défaut, ou un profil).
2. **Aperçu** : premières lignes brutes, encodage et séparateur détectés (modifiables), lignes à ignorer en haut, en‑tête oui/non. Un **guillemet non refermé ou mal placé** rend le fichier illisible tel quel : bandeau « import impossible » avec le numéro de ligne, on ne peut pas continuer (voir §2.2).
3. **Colonnes** : où trouver chaque information (pré‑rempli), signification des valeurs de type et d’opérateur, colonne **statut** (facultative), format de date, séparateur décimal, aperçu des lignes converties, **« Enregistrer comme profil »**. Sans profil, si toutes les dates se lisent aussi bien jour/mois que mois/jour (« 03/04/2026 »), l’assistant **demande** lequel choisir (aperçu des deux lectures) et bloque la vérification d’ici là.
4. **Vérification** : chaque ligne reçoit un statut (*Prête*, *À vérifier*, *Erreur*, *Doublon*, *Ignorée*), ses messages et une **correction proposée** (applicable d’un clic, ou à toutes les lignes semblables) ; filtres par statut ; « Importer quand même » pour un doublon certain ou une transaction annulée ; règles activables (une règle de sûreté désactivée affiche un avertissement). Toute modification ultérieure des réglages (lecture, profil, colonnes, conversion) **efface les corrections et les « Importer quand même »**, avec le message « Les corrections ont été réinitialisées ».
5. **Import** : les lignes retenues sont écrites **en brouillon** dans un **lot** (elles ne comptent pas encore) → « Valider définitivement » ou « Annuler l’import » (motif obligatoire, tracé dans l’audit). La confirmation de validation indique combien d’opérations seront validées et **liste nommément les doublons possibles qui resteront en brouillon** (case « Valider aussi … » explicite) ; après validation, le lot affiche les opérations restées en brouillon, à valider une par une (voir §2.3).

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
       ─► separateurDecimal.ts   deduireSeparateursDecimaux() séparateur décimal « automatique » déduit par colonne
       ─► conversion.ts          convertirValeurs()     dates (dates.ts), montants (lireMontant), type, opérateur, devise
       ─► validation/regles.ts   REGLES, validerLigne() règles séparées, activables
       ─► doublons.ts            DetecteurDoublons      base + fichier, sur detecterDoublons() du domaine (index pour 10 000+ lignes)
       ─► analyse.ts             analyserLignes()       statut de chaque ligne, résumé, rapport (D‑04)
       ─► importeur.ts           analyserFichier(), importerEnBrouillon(), validerImport(), annulerImport()
```

Modules annexes : `preparation.ts` (détection automatique du profil et configuration de départ), `profils/` (registre, prédéfinis, JSON, reconnaissance), `rapport.ts` (export CSV du rapport), `libelles.ts`.

### Règles de décision

| Situation | Résultat |
|---|---|
| Guillemet non refermé ou mal placé (erreur de structure) | **Import impossible** pour tout le fichier (`problemesGeneraux`, ligne indiquée) ; `importerEnBrouillon` refuse aussi |
| Ligne vide (colonnes choisies vides) ou ligne de total (voir §5) | **Ignorée** |
| Transaction **annulée / remboursée / refusée** (colonne statut ou type) | **Ignorée** par défaut — « Importer quand même » possible |
| Au moins une règle de niveau `erreur` | **Erreur** (non importée) ; correction proposée si possible |
| Doublon **certain** : même opérateur + même MTCN (à défaut même référence), base ou fichier ; **ou ligne strictement identique** à une opération enregistrée (même opérateur, type, montant, même minute, sans MTCN/référence/client contradictoires) | **Doublon** (non importé) — « Importer quand même » possible (la ligne est alors **marquée**) |
| Doublon **probable** (même opérateur, type, montant, à ≤ `fenetreDoublonMinutes`) | Importée en brouillon, **marquée** (`doublonPotentielDe`), **À vérifier** ; ne sera **pas** validée avec le lot |
| Avertissements seulement | Importée, **À vérifier** |
| Aucun problème | **Prête** |
| Fichier dont l’empreinte SHA‑256 correspond à un lot non annulé | Bandeau d’avertissement ; l’import exige une confirmation explicite |
| Journée clôturée (analyse) | Ligne en **Erreur** ; si la journée est clôturée entre l’analyse et l’import, **rien n’est écrit** (`ErreurJourneeCloturee`) |

### 2.1 Montants : séparateur décimal

- Séparateur **imposé** par le profil (`,` ou `.`) : lecture directe, jamais ambiguë.
- Séparateur **automatique** : il est **déduit de toute la colonne**, jamais valeur par valeur (`separateurDecimal.ts`). « 12,34 », « 1.234,56 », « 0,500 » prouvent la virgule ; « 250.00 », « 1,234.56 », « 1,234,567 » prouvent le point. Une colonne sans preuve reprend la convention des autres colonnes de montants (montant, frais, commission) du fichier.
- Une valeur **ambiguë** (« 1,500 » ou « 1.500 » : 1 à 3 chiffres, un séparateur, 3 chiffres) dans une colonne où rien ne tranche (ou qui mélange les deux conventions) met la ligne en **Erreur** : « Montant ambigu : « 1,500 » se lit 1,50 € ou 1 500,00 € », correction « Précisez le séparateur décimal du profil ». L’étape « Colonnes » affiche la convention déduite ou « indéterminé : à préciser ».
- `parserMontant` (saisie manuelle comprise) : un premier groupe « 0 » n’est jamais un groupe de milliers (« 0.500 » = 0,50 €) ; « (12) » = −12 (convention comptable) ; « (-12) » est refusé.

### 2.2 Structure du fichier

- Les fins de ligne sont unifiées avant découpage : un fichier qui mélange CRLF et LF ne fusionne plus deux lignes.
- Un guillemet non refermé avale la suite du fichier dans une cellule : erreur bloquante « Guillemet non refermé à la ligne N du fichier : la suite du fichier (k lignes) a été lue comme une seule cellule ». Un guillemet mal placé donne « Guillemet mal placé à la ligne N ».
- Un saut de ligne dans une cellule utile (date, heure, montant, frais, type, opérateur, client, MTCN, référence, devise, statut) met la ligne en **Erreur** ; seul le commentaire peut tenir sur plusieurs lignes.
- Une ligne dont le nombre de cellules diffère de l’en‑tête est en **Erreur** (valeurs décalées) ; des cellules vides en trop à la fin sont tolérées. La règle se désactive dans « Règles de vérification », avec un avertissement.

### 2.3 Doublons et réimport d’un fichier corrigé

Cas typique : un relevé importé et validé, puis réimporté après correction d’une ligne. Les lignes inchangées sont des **doublons certains** (identiques à la minute près) : ignorées. Une ligne légèrement modifiée (heure corrigée) est un **doublon probable** : importée en brouillon **avec une marque persistante** `Operation.doublonPotentielDe` (identifiant de l’opération qu’elle semble répéter, ou de l’autre ligne du même lot). Un doublon certain forcé (« Importer quand même ») est marqué de la même façon.

`validerImport(lotId, { validerAussi? })` (`donnees/importLots.ts › validerLot`) :

1. **relance la détection** des doublons contre les opérations **validées** au moment de la validation (y compris celles validées juste avant dans le même passage, et un autre lot validé entre‑temps) ;
2. ne valide **jamais** en masse une opération marquée (marque encore valable : l’opération d’origine n’est ni à la corbeille ni annulée) ou nouvellement repérée — elle reste en **brouillon** et reçoit la marque ;
3. `validerAussi` : id de l’opération → ids des doublons **présentés** à l’utilisateur ; elle n’est validée que si aucun autre doublon n’est apparu depuis ;
4. renvoie `enBrouillon` (opération, doublons, motif lisible) ; le lot passe en `valide` ; l’audit indique « N validées, M laissées en brouillon (doublons possibles) ».

`apercuValidationImport(lotId)` donne la même décision sans rien écrire (boîte de confirmation). Les opérations restées en brouillon sont listées dans le lot (« Valider » une par une, lien vers l’opération répétée) et dans l’alerte des brouillons de plus de 24 h.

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

Champs d’import (`ChampImport`) : `dateHeure` **ou** `date` (+ `heure`), `operateur`, `type`, `montant`, `devise`, `frais`, `commission`, `reference`, `mtcn`, `client`, `commentaire`, `statut` (D‑17 : statut de la transaction chez l’opérateur, utilisé **seulement** pour écarter les transactions annulées ; ce n’est jamais un type).

Toujours reconnus sans configuration : *envoi, envoyé, send, sent* ; *réception, reçu, retrait, paiement, receive, pay, payout* ; *WU, Western Union, RIA, MG, MoneyGram, MGI* ; le symbole « € » pour EUR ; l’ISO 8601 complet pour les dates. **« Payé » / « Paid » ne sont plus reconnus d’office comme réception** : ce sont des statuts (un envoi peut être « payé ») ; un profil peut toujours les déclarer explicitement dans `valeursType`. Les en‑têtes « Statut », « Status », « État » sont proposés pour le champ `statut`, jamais pour le type.

Une valeur de type **non reconnue** est toujours une erreur, même avec `typeSelonSigne` (le signe ne décide que si la cellule de type est vide). Si la cellule indique un **envoi** mais que le montant est **négatif**, le signe l’emporte (réception) avec l’avertissement `type_signe_incoherent` (« Type « Send » (envoi) mais montant négatif… ») et la correction « Garder le type de la colonne (envoi) ? » (D‑19).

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

Une règle de sûreté désactivable peut déclarer `avertissementDesactivation` : le texte s’affiche sous la case quand l’utilisateur la décoche.

Règles livrées : ligne vide ; ligne de total (date vide — aucun chiffre — et une cellule « Total »/« Sous‑total », ou **première** cellule « Total »/« Sous‑total » hors colonne de texte libre : un client « Total Energies » reste une vraie ligne) ; **transaction annulée, remboursée ou refusée** (colonne statut ou type : *annul, cancel, refund, rembours, refus, rejet, reject, void, reversal, extourne, échec, failed, declined, expired* — ignorée par défaut, forçable ; « reversement » n’en fait pas partie) ; **saut de ligne dans une cellule utile** (erreur, non désactivable) ; date lisible ; date non future (correction : inverser jour et mois) ; montant lisible (montant ambigu : « Précisez le séparateur décimal du profil ») ; montant > 0 (correction : réception) ; type reconnu ; **type contredit par le signe** (avertissement, `typeSelonSigne`) ; opérateur reconnu ; devise connue ; devise non suivie (avertissement) ; frais lisibles et positifs ; frais > montant ; montant inhabituel (seuil des paramètres) ; journée clôturée ; **nombre de cellules incohérent (erreur, désactivable avec avertissement)** ; référence abîmée par un tableur (notation scientifique) ; référence absente (désactivée par défaut) ; texte trop long (correction : tronquer).

## 6. FAQ

**Les accents sont illisibles (« Ã© », « � »).** Mauvais encodage : à l’étape « Aperçu », choisissez « Windows‑1252 » (export Excel sous Windows) ou « UTF‑8 ». Le profil enregistré retiendra ce choix.

**Tout est dans une seule colonne.** Le séparateur ne correspond pas : choisissez point‑virgule, virgule, tabulation ou barre verticale.

**Les titres des colonnes sont des données / la première ligne est un titre de rapport.** Réglez « Lignes à ignorer en haut » et « La première ligne contient les titres ».

**Les montants sont faux d’un facteur 100 ou 1 000.** Réglez le séparateur des décimales. En automatique, il est déduit de toute la colonne ; quand rien ne tranche, « 1,500 » ou « 1.500 » sont mis en erreur « Montant ambigu » au lieu d’être devinés : choisissez « Virgule » ou « Point » à l’étape « Colonnes ».

**« Montant ambigu » sur plusieurs lignes.** La colonne ne contient que des valeurs du type « 1,500 » (aucune avec 2 décimales) : précisez le séparateur des décimales du profil.

**Les dates sont dans le futur ou refusées.** Le format de date ne correspond pas (jour et mois inversés ?) : choisissez le bon format ; une correction « Jour et mois inversés ? » est proposée.

**« Jour ou mois en premier ? »** Sans profil, toutes les dates du fichier se lisent dans les deux sens (aucun jour au‑delà de 12) : cliquez sur la bonne lecture (« 3 avril 2026 » ou « 4 mars 2026 »). Enregistrez ensuite le profil pour ne plus avoir à choisir.

**« Guillemet non refermé à la ligne N ».** Une cellule ouvre un guillemet sans le fermer : tout le reste du fichier serait lu comme une seule cellule et des opérations disparaîtraient. Corrigez la ligne N dans un éditeur de texte (ajoutez le guillemet manquant ou retirez‑le), puis déposez le fichier à nouveau.

**Des lignes sont en erreur « La ligne compte 7 cellules au lieu de 6 ».** Une virgule décimale dans un fichier séparé par des virgules (« 150,50 » non entouré de guillemets) décale les colonnes : réexportez avec le point‑virgule, ou entourez les montants de guillemets.

**Des transactions sont « Ignorées » : annulées ou remboursées.** La colonne statut (ou type) indique une annulation : elles ne comptent pas. Si l’une d’elles a bien eu lieu, cochez « Importer quand même ».

**Après validation, des opérations du lot restent en brouillon.** Ce sont des doublons possibles d’opérations déjà validées (réimport d’un fichier corrigé, saisie manuelle de la même opération…). Ouvrez chacune (lien « Voir l’opération qu’elle semble répéter »), puis validez‑la ou mettez‑la à la corbeille.

**Le MTCN ressemble à « 1,23457E+09 ».** Le fichier a été ouvert puis enregistré dans Excel : réexportez‑le depuis le portail de l’opérateur sans l’ouvrir dans un tableur.

**J’ai importé le mauvais fichier.** Historique → le lot → « Annuler l’import » (motif) : ses opérations vont à la corbeille, l’annulation est tracée. Un lot annulé n’empêche pas de réimporter le bon fichier.

**Une ligne d’une journée clôturée est en erreur.** Rouvrez la journée (écran Journée, justification obligatoire), puis relancez la vérification.

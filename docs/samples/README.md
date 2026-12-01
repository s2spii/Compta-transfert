# Échantillons de fichiers d’import

Ce dossier contient des fichiers CSV servant de **tests de non‑régression** au moteur d’import (`src/import-csv/echantillons.test.ts`). Chaque fichier de ce dossier doit avoir un cas de test ; sinon la suite de tests échoue.

## Échantillons fictifs livrés

Tous les fichiers `exemple-*.csv` sont **inventés** (noms « Client Exemple », MTCN fictifs) : aucune donnée réelle.

| Fichier | Ce qu’il couvre | Profil utilisé |
|---|---|---|
| `exemple-utf8-pointvirgule.csv` | UTF‑8, `;`, virgule décimale, fins de ligne CRLF, date et heure dans deux colonnes, une ligne vide, **une ligne en erreur** (« douze ») et **un doublon** (même MTCN que la ligne 2) | Générique (FR) |
| `exemple-utf8-bom-virgule.csv` | UTF‑8 **avec BOM**, `,`, point décimal, champs entre guillemets contenant des virgules, une devise USD (avertissement) | Western Union (gabarit) |
| `exemple-windows1252-accents.csv` | **windows‑1252** avec accents et « € », en‑têtes français reconnus par la suggestion automatique, un montant négatif en erreur | Générique (FR) sans mapping (suggestion) |
| `exemple-tabulation-date-heure.csv` | **Tabulation**, date et heure dans une seule colonne (`yyyy-MM-dd HH:mm`), ligne de total ignorée, doublon probable | RIA (gabarit) |
| `exemple-montants-signes.csv` | Barre verticale `\|`, deux lignes de titre à ignorer, **montants signés** (négatif = réception), montant inhabituel | MoneyGram (gabarit), `lignesAIgnorer: 2` |
| `exemple-reimport-corrige-v1.csv` | Relevé tenu à la main **sans MTCN**, une ligne au montant illisible | Générique (FR) |
| `exemple-reimport-corrige-v2.csv` | Le **même relevé corrigé** (montant rectifié, heure modifiée, ligne ajoutée) : réimporté après validation de la v1, ses lignes inchangées sont des doublons certains et la ligne à l’heure modifiée reste en brouillon à la validation du lot (D‑17) | Générique (FR) |

## Déposer un vrai fichier d’opérateur

1. Récupérez un export réel (portail agent Western Union, RIA, MoneyGram…) **sans l’ouvrir ni l’enregistrer dans Excel** (Excel modifie l’encodage, les dates et abîme les longs numéros).
2. **Anonymisez‑le** avant de le déposer ici (ce dépôt peut être partagé) :
   - remplacez noms, prénoms, adresses, téléphones, pièces d’identité par des valeurs fictives (« Client Exemple 1 ») ;
   - remplacez MTCN, PIN, numéros de transaction et de compte par des valeurs fictives **de même longueur et de même forme** (chiffres → chiffres, tirets conservés) ;
   - gardez **tel quel** tout le reste : encodage, séparateur, titres de colonnes, lignes de titre ou de total, formats de date et de montant, valeurs de type et de statut ;
   - une dizaine de lignes suffit ; gardez au moins un envoi, une réception, et les cas particuliers observés (annulation, frais nuls, autre devise…).
   - Astuce : faites le remplacement dans un éditeur de texte qui conserve l’encodage (VS Code, Notepad++ : vérifiez l’encodage affiché en bas de la fenêtre).
3. Nommez‑le d’après l’opérateur et l’export : `wu-releve-agent.csv`, `ria-transactions-mensuel.csv`…
4. Suivez la procédure « Ajouter un nouveau format » de [`../IMPORT_CSV.md`](../IMPORT_CSV.md) (profil + cas de test).

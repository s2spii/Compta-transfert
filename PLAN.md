# PLAN.md — Compta‑Transfert

PWA offline‑first de suivi quotidien des transferts d'argent (Western Union, RIA, MoneyGram) réalisés en épicerie. Outil de **contrôle, rapprochement et alerte** — il ne remplace pas les systèmes des opérateurs.

Décisions détaillées : [`DECISIONS.md`](DECISIONS.md).

---

## 1. Objectifs

1. Connaître à tout instant la **balance due** à chaque opérateur et la balance globale, avec une traçabilité totale (chaque centime expliqué par une opération ou un dépôt).
2. Saisir une opération en **moins de 10 secondes** sur mobile ou PC.
3. **Rapprocher** chaque journée : balance calculée vs constatée, dépôts vs mouvements attendus, et **alerter** sur les incohérences, doublons, écarts.
4. **Importer** les relevés CSV des opérateurs, quel que soit leur format, via des profils configurables sans réécriture du moteur.
5. Fonctionner **sans Internet**, sans backend, avec sauvegarde/restauration complète et verrouillage optionnel.
6. Préparer la synchronisation multi‑appareils, l'authentification et la sauvegarde cloud — **réalisée par le lot 5** (synchronisation chiffrée facultative, D‑20).

## 2. Architecture

```
┌──────────────────────────── UI (React + Tailwind) ────────────────────────────┐
│ pages/ : TableauDeBord · Operations · Journee · Balances · Depots · Imports    │
│          Recherche · Audit · Corbeille · Parametres                            │
│ ui/    : composants réutilisables (MontantInput, ConfirmDialog, Tableau, …)    │
└───────────────┬──────────────────────────────┬────────────────────────────────┘
                │ hooks useLiveQuery           │ actions
┌───────────────▼───────────┐  ┌───────────────▼────────────┐  ┌──────────────┐
│ donnees/ (Dexie)          │  │ import-csv/                │  │ export/      │
│ repositories + audit      │  │ lecture → profil → règles  │  │ CSV · PDF    │
│ + outbox synchro + backup │  │ → doublons → lot brouillon │  └──────────────┘
└───────────────┬───────────┘  └───────────────┬────────────┘  ┌──────────────┐
                │                              │               │ securite/    │
┌───────────────▼──────────────────────────────▼────────────┐  │ PIN · AES    │
│ domaine/ (TypeScript pur) : types, Zod, montants, dates,   │  └──────────────┘
│ balances, journée, alertes, doublons                       │
└────────────────────────────────────────────────────────────┘
          IndexedDB (local)            Service Worker (Workbox) · Manifest
```

## 3. Découpage en sous‑agents

> Le cahier des charges reçu était tronqué au début de la liste des sous‑agents : le découpage ci‑dessous est défini par l'orchestrateur. Chaque sous‑agent possède un **périmètre de fichiers exclusif** ; seuls les fichiers partagés listés comme tels peuvent être modifiés avec précaution. Les sous‑agents ne commitent pas : l'orchestrateur vérifie puis commite chaque lot.

| # | Sous‑agent | Modèle | Lot | Périmètre (fichiers possédés) | Skills à utiliser |
|---|---|---|---|---|---|
| A | **socle-architecte** | opus | 1 | scaffolding, config, `src/domaine/**`, `src/donnees/**`, `src/export/**`, `src/ui/**`, shell/navigation, routes, PWA minimale | typescript-pro, test-driven-development, vercel-react-best-practices, frontend-design |
| B | **ecrans-operations** | sonnet | 2 | `src/pages/TableauDeBord/**`, `src/pages/Operations/**`, `src/pages/Corbeille/**` | react-expert, vercel-react-best-practices, web-design-guidelines |
| C | **ecrans-journee-balances** | sonnet | 2 | `src/pages/Journee/**`, `src/pages/Balances/**` | react-expert, dataviz, vercel-react-best-practices |
| D | **import-csv** | opus | 2 | `src/import-csv/**`, `src/pages/Imports/**`, `docs/IMPORT_CSV.md`, `docs/samples/**` | typescript-pro, test-driven-development |
| E | **depots-recherche-audit** | sonnet | 2 | `src/pages/Depots/**`, `src/pages/Recherche/**`, `src/pages/Audit/**` | react-expert, web-design-guidelines |
| F | **pwa-securite-sauvegarde** | opus | 2 | `src/pwa/**`, `src/securite/**`, `src/pages/Parametres/**`, `src/pages/Verrouillage/**`, `public/**`, `vite.config.ts` (section PWA) | secure-code-guardian, test-driven-development |
| G | **qa-e2e-accessibilite** | sonnet | 3 | `e2e/**`, `playwright.config.ts`, corrections mineures signalées | webapp-testing, playwright-expert, web-design-guidelines |
| H | **revue-code** | opus | 3 | lecture seule → rapport | code-review / security-reviewer |

## 4. Ordre d'exécution

```
Lot 0 (orchestrateur) : find-skills, PLAN.md, DECISIONS.md            ── séquentiel
Lot 1 (A)             : socle complet + contrats + tests du domaine   ── séquentiel, bloquant
Lot 2 (B, C, D, E, F) : modules fonctionnels                          ── en parallèle
Lot 3 (G, H)          : E2E, accessibilité, responsive, offline, revue ── en parallèle
Lot 4 (orchestrateur) : corrections, vérification finale, PR          ── séquentiel
```

Après chaque lot : `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, contrôle responsive / offline, mise à jour de ce fichier, commit.

## 5. Critères d'acceptation

### Fonctionnels
- [x] Tableau de bord : date du jour, solde global, balances WU/RIA/MG, envois et réceptions du jour (nombre + montant), dépôts du jour, écarts, alertes (5 types minimum), accès rapides.
- [x] Opérations : création, modification, annulation (motif), suppression logique → corbeille → restauration ; confirmation avant toute action destructive ; audit de chaque action.
- [x] Balance initiale 0 ; ENVOI +, RÉCEPTION − ; frais séparés et configurables ; dépôts selon paramètre ; `journalBalance()` explique chaque variation.
- [x] Balances : courante par opérateur et globale, historique chronologique, graphique jour/semaine/mois, détail des mouvements, filtres (date, opérateur, type, montant, référence, statut), export CSV et PDF, saisie de balance constatée, calcul d'écart.
- [x] Journée : récap par opérateur, ouverture / clôture calculée / constatée, dépôts, écart, liste modifiable, clôture, réouverture justifiée, comparaison J‑1 / S‑1 / M‑1, export CSV/PDF.
- [x] Dépôts : saisie complète, répartition multi‑opérateurs, pièce jointe image/PDF, comparaison aux mouvements attendus, écarts.
- [x] Import CSV : glisser‑déposer, aperçu, détection séparateur + encodage, mapping, profils réutilisables, validation, rapport, brouillon → validation, annulation complète d'un lot, échantillons dans `docs/samples/`, guide d'ajout de format.
- [x] Recherche globale + filtres combinables + pagination performante ; journal d'audit consultable ; corbeille.
### Techniques
- [x] Fonctionne hors‑ligne après le premier chargement (rechargement compris) ; installable (manifest valide, icônes).
- [x] Sauvegarde JSON/ZIP, chiffrée optionnelle ; restauration validée.
- [x] Verrouillage PIN optionnel.
- [x] Typecheck strict sans erreur, lint propre, tests unitaires/intégration verts, build OK, E2E essentiels verts.
- [x] Aucune violation axe‑core critique/sérieuse sur les écrans principaux ; rendu correct à 390 px et 1280 px.

## 6. Risques et parades

| Risque | Impact | Parade |
|---|---|---|
| Formats CSV réels inconnus | Import inutilisable tel quel | Moteur piloté par profils + mapping UI ; échantillons à fournir dans `docs/samples/` |
| Perte de données IndexedDB (nettoyage navigateur, changement d'appareil) | Critique | `storage.persist()`, instantanés locaux, rappel d'export, sauvegarde ZIP |
| Erreurs d'arrondi | Balances fausses | Centimes entiers partout |
| Règle « dépôts / frais » différente de la réalité de l'épicerie | Balance mal interprétée | Paramètres `depotsReduisentBalance`, `fraisDansBalance` + documentation |
| Conflits entre sous‑agents parallèles | Régressions | Périmètres de fichiers disjoints, contrats figés au lot 1, commits par l'orchestrateur |
| SW servant une version obsolète | Bugs persistants | `registerType: 'prompt'` + invite de mise à jour |
| PIN perçu comme chiffrement | Fausse sécurité | Documentation explicite ; sauvegardes chiffrées séparément |

## 7. État d'avancement

| Lot | Statut | Notes |
|---|---|---|
| 0 — Cadrage | ✅ Terminé | `find-skills` exécuté (registre bloqué → packs GitHub installés), PLAN.md, DECISIONS.md |
| 1 — Socle | ✅ Terminé | 272 tests verts (domaine 99,5 % de couverture), typecheck/lint/build OK, E2E fumée OK. TypeScript 6.0.3 (typescript-eslint). API : `docs/ARCHITECTURE.md` |
| 2 — Modules | ✅ Terminé | B, C, D, E, F livrés et commités séparément ; 599 tests verts, typecheck/lint/build OK ; hors-ligne vérifié en conditions réelles par F |
| 3 — QA / revue | ✅ Terminé | G : 102 E2E verts (PC + mobile), 0 violation axe serious/critical (56 analyses), aucun débordement à 390 px, performances ×5 à ×100 sur 50 000 opérations (`docs/PERFORMANCE.md`). H : 19 défauts relevés ; I a corrigé les 9 de l'import (D-17) |
| 4 — Finalisation | ✅ Terminé | J : 10 défauts restants corrigés (D-19 clôture figée, D-16 audit conservé). Revue ciblée K : 6 défauts, corrigés par L (double clic, confirmations D-19 partout, retrait de démo refigé, PIN). Final : 802 tests unitaires, 110 E2E verts, typecheck/lint/build OK |
| 5 — Synchronisation multi-appareils | ✅ Terminé | Netlify + Neon, chiffrement de bout en bout, facultative : compte unique, protocole à révisions globales, conflits tracés, raccordement Fusionner / Remplacer, restauration propagée. 15 tâches (SDD), décision D‑20. Spec : `docs/superpowers/specs/2026-12-02-synchro-neon-design.md` ; plan : `docs/superpowers/plans/2026-12-02-synchro-neon.md`. Documentation : `docs/SECURITE.md` §7, `docs/ARCHITECTURE.md` §13, `docs/DEPLOIEMENT.md` §8. Mis en ligne le 2026-12-04 sur https://compta-transfert-7214e8.netlify.app (Neon, Francfort) ; `/api/*` vérifié face à `_redirects` (`docs/DEPLOIEMENT.md` §8.6) |

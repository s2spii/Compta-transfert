/**
 * Lot d'import : actions (valider, annuler, exporter le rapport, voir les opérations), rapport
 * détaillé ligne par ligne, et résumé. Partagé par l'étape « Import » et l'historique.
 *
 * Validation (D-17) : la boîte de confirmation dit combien d'opérations seront validées et liste
 * NOMMÉMENT les doublons possibles qui resteront en brouillon (option explicite pour les valider
 * aussi). Après validation, les opérations restées en brouillon sont listées avec leur motif.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { chemins } from '@/chemins';
import { formaterDateHeure } from '@/domaine/dates';
import { formaterMontant } from '@/domaine/montants';
import { LIBELLES_TYPE } from '@/domaine/operateurs';
import { pluriel } from '@/domaine/texte';
import type { ImportLot, LigneRapportImport, Operation, StatutLigneImport } from '@/domaine/types';
import { messageErreur } from '@/donnees/erreurs';
import { useOperations } from '@/donnees/hooks';
import type { ApercuValidationLot, OperationEnAttente } from '@/donnees/importLots';
import { LONGUEUR_MIN_MOTIF, validerOperation } from '@/donnees/operations';
import { annulerImport, apercuValidationImport, validerImport } from '@/import-csv/importeur';
import { exporterRapportLot, LIBELLES_STATUT_RAPPORT, resumeRapport } from '@/import-csv/rapport';
import { useActionUnique } from '@/ui/actionUnique';
import { Badge, BadgeStatut, type TonBadge } from '@/ui/Badge';
import { Bouton, LienBouton } from '@/ui/Bouton';
import { CaseACocher } from '@/ui/Champ';
import { ConfirmerDialogue } from '@/ui/Dialogue';
import { IconeTelecharger, IconeValide } from '@/ui/icones';
import { Onglets, Pagination } from '@/ui/Navigation';
import { Tableau } from '@/ui/Tableau';
import { useToast } from '@/ui/Toasts';
import { AvertissementJoursClotures, useConfirmationEcritureAnterieure } from '../../Journee/ConfirmationAnterieure';
import { formaterTaille } from '../outils';

const TONS_RAPPORT: Record<StatutLigneImport, TonBadge> = { importee: 'succes', ignoree: 'neutre', erreur: 'critique', doublon: 'bic' };

// ─── Actions ────────────────────────────────────────────────────────────────

/**
 * D-19 (revue K, défaut n° 3) : annuler un lot VALIDÉ retire des opérations qui comptaient ;
 * l'avertissement nomme les journées clôturées dont l'ouverture changera.
 */
function AvertissementAnnulationLot({ lot }: { lot: ImportLot }) {
  const page = useOperations(lot.statut === 'valide' ? { importId: lot.id, statuts: ['validee'] } : { importId: '' }, { limite: Number.MAX_SAFE_INTEGER });
  if (lot.statut !== 'valide' || !page || page.elements.length === 0) return null;
  return <AvertissementJoursClotures jours={page.elements.map((o) => o.jour)} />;
}

export function ActionsLot({ lot, compact = false }: { lot: ImportLot; compact?: boolean }) {
  const toast = useToast();
  const [dialogue, setDialogue] = useState<'valider' | 'annuler' | null>(null);
  const exportRapport = useActionUnique();
  const exporter = () =>
    exportRapport.executer(async () => {
      try {
        await exporterRapportLot(lot);
        toast.succes('Rapport exporté');
      } catch (e) {
        toast.erreur(messageErreur(e));
      }
    });
  return (
    <div className="flex flex-wrap gap-2">
      {lot.statut === 'brouillon' ? (
        <Bouton variante="principal" icone={<IconeValide />} onClick={() => setDialogue('valider')}>
          Valider définitivement
        </Bouton>
      ) : null}
      {lot.statut !== 'annule' ? (
        <Bouton variante={compact ? 'discret' : 'secondaire'} onClick={() => setDialogue('annuler')}>
          Annuler l’import
        </Bouton>
      ) : null}
      <LienBouton to={`${chemins.operations}?import=${encodeURIComponent(lot.id)}${lot.statut === 'annule' ? '&corbeille=seulement' : ''}`} variante="discret">
        Voir les opérations
      </LienBouton>
      <Bouton variante="discret" icone={<IconeTelecharger />} chargement={exportRapport.enCours} onClick={() => void exporter()}>
        Exporter le rapport (CSV)
      </Bouton>

      <DialogueValidation lot={lot} ouvert={dialogue === 'valider'} onFermer={() => setDialogue(null)} />
      <ConfirmerDialogue
        ouvert={dialogue === 'annuler'}
        onFermer={() => setDialogue(null)}
        titre="Annuler tout cet import ?"
        message={
          <>
            <p>{`Toutes les opérations importées depuis « ${lot.nomFichier} » iront à la corbeille${lot.statut === 'valide' ? ' et ne compteront plus dans les balances' : ''}. Cette annulation est tracée dans le journal.`}</p>
            {dialogue === 'annuler' ? <AvertissementAnnulationLot lot={lot} /> : null}
          </>
        }
        libelleConfirmer="Annuler l’import"
        libelleAnnuler="Garder l’import"
        justification={{ libelle: 'Motif de l’annulation', minimum: LONGUEUR_MIN_MOTIF, aide: 'Par exemple : mauvais fichier, mauvais profil.' }}
        onConfirmer={async (motif) => {
          const r = await annulerImport(lot.id, motif);
          toast.succes(`Import annulé : ${r.nombreOperations} opération${r.nombreOperations > 1 ? 's' : ''} mise${r.nombreOperations > 1 ? 's' : ''} à la corbeille`);
        }}
      />
    </div>
  );
}

// ─── Validation du lot (D-17) ──────────────────────────────────────────────

const accord = (n: number, singulier: string, pluriel_: string) => (n > 1 ? pluriel_ : singulier);

function decrireOperationLot(op: Operation): string {
  return `${formaterDateHeure(op.dateHeure)}, ${LIBELLES_TYPE[op.type].toLowerCase()} de ${formaterMontant(op.montantCentimes, op.devise)}`;
}

/** Résumé du résultat de validation, pour le toast. */
export function messageValidation(validees: number, enBrouillon: number): string {
  const base = `Import validé : ${pluriel(validees, 'opération')} ${accord(validees, 'validée', 'validées')}`;
  return enBrouillon > 0 ? `${base}, ${enBrouillon} ${accord(enBrouillon, 'laissée', 'laissées')} en brouillon (${accord(enBrouillon, 'doublon possible', 'doublons possibles')})` : base;
}

function DialogueValidation({ lot, ouvert, onFermer }: { lot: ImportLot; ouvert: boolean; onFermer: () => void }) {
  const toast = useToast();
  const [apercu, setApercu] = useState<ApercuValidationLot | null>(null);
  const [erreurApercu, setErreurApercu] = useState<string | null>(null);
  const [validerAussi, setValiderAussi] = useState(false);
  const [etaitOuvert, setEtaitOuvert] = useState(ouvert);

  // Réinitialise l'aperçu à chaque ouverture (pendant le rendu, comme ConfirmerDialogue).
  if (ouvert !== etaitOuvert) {
    setEtaitOuvert(ouvert);
    if (ouvert) {
      setApercu(null);
      setErreurApercu(null);
      setValiderAussi(false);
    }
  }

  useEffect(() => {
    if (!ouvert) return;
    let actif = true;
    apercuValidationImport(lot.id).then(
      (a) => {
        if (actif) setApercu(a);
      },
      (e: unknown) => {
        if (actif) setErreurApercu(messageErreur(e));
      },
    );
    return () => {
      actif = false;
    };
  }, [ouvert, lot.id]);

  const enAttente = apercu?.enAttente ?? [];
  const message = erreurApercu ? (
    <p className="font-semibold text-critique">{erreurApercu}</p>
  ) : !apercu ? (
    <p className="text-encre-douce">Recherche des doublons possibles…</p>
  ) : (
    <div className="flex flex-col gap-3">
      <p>
        {pluriel(apercu.aValider.length, 'opération')} {accord(apercu.aValider.length, 'deviendra validée et comptera', 'deviendront validées et compteront')} dans les
        balances.
      </p>
      {/* D-19 : des opérations datées d'avant une clôture changent l'ouverture des journées clôturées suivantes. */}
      <AvertissementJoursClotures jours={[...apercu.aValider, ...(validerAussi ? enAttente.map((e) => e.operation) : [])].map((o) => o.jour)} />
      {enAttente.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-champ border border-attention bg-attention-fond p-3">
          <p className="font-semibold">
            {pluriel(enAttente.length, 'opération')} {accord(enAttente.length, 'restera', 'resteront')} en brouillon : {accord(enAttente.length, 'c’est peut-être un doublon', 'ce sont peut-être des doublons')}{' '}
            d’opérations déjà enregistrées.
          </p>
          <ListeEnAttente enAttente={enAttente} />
          <CaseACocher
            libelle={enAttente.length > 1 ? `Valider aussi ces ${enAttente.length} opérations (je les ai vérifiées)` : 'Valider aussi cette opération (je l’ai vérifiée)'}
            coche={validerAussi}
            onChange={setValiderAussi}
          />
        </div>
      ) : null}
    </div>
  );

  return (
    <ConfirmerDialogue
      ouvert={ouvert}
      onFermer={onFermer}
      variante="principal"
      titre="Valider définitivement cet import ?"
      message={message}
      libelleConfirmer="Valider définitivement"
      onConfirmer={async () => {
        const accepte = validerAussi ? Object.fromEntries(enAttente.map((e) => [e.operation.id, e.doublons.map((d) => d.id)])) : undefined;
        const r = await validerImport(lot.id, accepte ? { validerAussi: accepte } : {});
        toast.succes(messageValidation(r.nombreOperations, r.enBrouillon.length));
      }}
    />
  );
}

function ListeEnAttente({ enAttente }: { enAttente: readonly OperationEnAttente[] }) {
  return (
    <ul className="flex max-h-60 flex-col gap-2 overflow-y-auto text-sm">
      {enAttente.map(({ operation, motif }) => (
        <li key={operation.id}>
          <span className="font-semibold">
            {operation.ligneImport !== undefined ? `Ligne ${operation.ligneImport} — ` : ''}
            {decrireOperationLot(operation)}
          </span>
          <br />
          <span className="text-encre-douce">{motif}</span>
        </li>
      ))}
    </ul>
  );
}

/** Opérations d'un lot validé restées en brouillon (doublons possibles) : à vérifier une par une. */
export function BrouillonsRestants({ lot }: { lot: ImportLot }) {
  const toast = useToast();
  const page = useOperations(lot.statut === 'valide' ? { importId: lot.id, statuts: ['brouillon'] } : { importId: '' }, { limite: 200, tri: 'date_asc' });
  // Revue K (défaut n° 2) : une validation à la fois (verrou synchrone, double clic).
  const validation = useActionUnique();
  const confirmationAnterieure = useConfirmationEcritureAnterieure();
  if (lot.statut !== 'valide' || !page || page.total === 0) return null;
  const valider = (op: Operation) =>
    validation.executer(async () => {
      try {
        if (!(await confirmationAnterieure.confirmer([op.jour]))) return;
        await validerOperation(op.id, { versionAttendue: op.version });
        toast.succes(`Opération validée : ${decrireOperationLot(op)}`);
      } catch (e) {
        toast.erreur(messageErreur(e));
      }
    }, op.id);
  return (
    <div className="flex flex-col gap-2 rounded-carte border border-attention bg-attention-fond px-4 py-3" role="status">
      <p className="font-semibold">
        {pluriel(page.total, 'opération')} de cet import {accord(page.total, 'reste', 'restent')} en brouillon et ne{' '}
        {accord(page.total, 'compte', 'comptent')} pas : {accord(page.total, 'c’est peut-être un doublon', 'ce sont peut-être des doublons')}. Vérifiez-
        {accord(page.total, 'la', 'les')}, puis {accord(page.total, 'validez-la', 'validez-les une par une')} — ou mettez-{accord(page.total, 'la', 'les')} à la corbeille.
      </p>
      <ul className="flex flex-col gap-2 text-sm">
        {page.elements.map((op) => (
          <li key={op.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link to={chemins.operation(op.id)} className="font-semibold text-bic underline-offset-4 hover:underline">
              {op.ligneImport !== undefined ? `Ligne ${op.ligneImport} — ` : ''}
              {decrireOperationLot(op)}
            </Link>
            {op.doublonPotentielDe ? (
              <Link to={chemins.operation(op.doublonPotentielDe)} className="text-encre-douce underline underline-offset-4">
                Voir l’opération qu’elle semble répéter
              </Link>
            ) : null}
            <Bouton
              variante="discret"
              className="min-h-11 px-2"
              chargement={validation.cle === op.id}
              disabled={validation.enCours}
              onClick={() => void valider(op)}
              aria-label={`Valider l’opération de la ligne ${op.ligneImport ?? '?'}`}
            >
              Valider
            </Bouton>
          </li>
        ))}
      </ul>
      {confirmationAnterieure.dialogue}
    </div>
  );
}

// ─── Rapport ligne par ligne ────────────────────────────────────────────────

type FiltreRapport = 'toutes' | StatutLigneImport;
const LIMITE = 50;

export function RapportLot({ lot }: { lot: ImportLot }) {
  const [filtre, setFiltre] = useState<FiltreRapport>('toutes');
  const [offset, setOffset] = useState(0);
  const { rapport } = lot;
  const lignes = filtre === 'toutes' ? rapport.lignes : rapport.lignes.filter((l) => l.statut === filtre);
  return (
    <Onglets<FiltreRapport>
      libelle="Filtrer le rapport par statut"
      actif={filtre}
      onChange={(f) => {
        setFiltre(f);
        setOffset(0);
      }}
      onglets={[
        { id: 'toutes', libelle: 'Toutes', compteur: rapport.total },
        { id: 'importee', libelle: 'Importées', compteur: rapport.importees },
        { id: 'erreur', libelle: 'Erreurs', compteur: rapport.erreurs },
        { id: 'doublon', libelle: 'Doublons', compteur: rapport.doublons },
        { id: 'ignoree', libelle: 'Ignorées', compteur: rapport.ignorees },
      ]}
    >
      <div className="flex flex-col gap-3">
        <Tableau<LigneRapportImport>
          legende={`Rapport ligne par ligne de « ${lot.nomFichier} »`}
          lignes={lignes.slice(offset, offset + LIMITE)}
          cleLigne={(l) => String(l.numero)}
          titreCarte={(l) => (
            <span className="flex items-center justify-between gap-2">
              <span>
                Ligne <span className="chiffres">{l.numero}</span>
              </span>
              <Badge ton={TONS_RAPPORT[l.statut]}>{LIBELLES_STATUT_RAPPORT[l.statut]}</Badge>
            </span>
          )}
          vide={<p className="py-4 text-encre-douce">Aucune ligne dans cette catégorie.</p>}
          colonnes={[
            { cle: 'numero', entete: 'Ligne', rendu: (l) => <span className="chiffres">{l.numero}</span>, masquerSurMobile: true, classe: 'w-16' },
            { cle: 'statut', entete: 'Statut', rendu: (l) => <Badge ton={TONS_RAPPORT[l.statut]}>{LIBELLES_STATUT_RAPPORT[l.statut]}</Badge>, masquerSurMobile: true },
            {
              cle: 'messages',
              entete: 'Messages',
              rendu: (l) =>
                l.messages.length > 0 ? (
                  <ul className="flex flex-col gap-0.5 text-left text-sm">
                    {l.messages.map((m, i) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ul>
                ) : (
                  <span className="text-encre-douce">—</span>
                ),
            },
            { cle: 'correction', entete: 'Correction proposée', rendu: (l) => <span className="text-sm text-encre-douce">{l.correction ?? '—'}</span> },
          ]}
        />
        <Pagination total={lignes.length} offset={offset} limite={LIMITE} onChange={setOffset} libelleElements="lignes" />
      </div>
    </Onglets>
  );
}

// ─── Résumé ─────────────────────────────────────────────────────────────────

export function ResumeLot({ lot, nomProfil }: { lot: ImportLot; nomProfil?: string | undefined }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
      <div>
        <dt className="text-sm text-encre-douce">Fichier</dt>
        <dd className="font-semibold break-all">
          {lot.nomFichier} <span className="font-normal text-encre-douce">({formaterTaille(lot.tailleOctets)})</span>
        </dd>
      </div>
      <div>
        <dt className="text-sm text-encre-douce">Statut</dt>
        <dd>
          <BadgeStatut entite="import" statut={lot.statut} />
        </dd>
      </div>
      <div>
        <dt className="text-sm text-encre-douce">Importé le</dt>
        <dd className="chiffres">
          {formaterDateHeure(lot.importeLe)} <span className="font-sans text-encre-douce">({lot.poste})</span>
        </dd>
      </div>
      <div>
        <dt className="text-sm text-encre-douce">Profil</dt>
        <dd>{nomProfil ?? 'Réglage ponctuel'}</dd>
      </div>
      <div className="sm:col-span-2">
        <dt className="text-sm text-encre-douce">Résultat</dt>
        <dd>{resumeRapport(lot.rapport)}</dd>
      </div>
    </dl>
  );
}

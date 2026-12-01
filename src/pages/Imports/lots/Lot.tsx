/**
 * Lot d'import : actions (valider, annuler, exporter le rapport, voir les opérations), rapport
 * détaillé ligne par ligne, et résumé. Partagé par l'étape « Import » et l'historique.
 */
import { useState } from 'react';
import { chemins } from '@/chemins';
import { formaterDateHeure } from '@/domaine/dates';
import type { ImportLot, LigneRapportImport, StatutLigneImport } from '@/domaine/types';
import { messageErreur } from '@/donnees/erreurs';
import { LONGUEUR_MIN_MOTIF } from '@/donnees/operations';
import { annulerImport, validerImport } from '@/import-csv/importeur';
import { exporterRapportLot, LIBELLES_STATUT_RAPPORT, resumeRapport } from '@/import-csv/rapport';
import { Badge, BadgeStatut, type TonBadge } from '@/ui/Badge';
import { Bouton, LienBouton } from '@/ui/Bouton';
import { ConfirmerDialogue } from '@/ui/Dialogue';
import { IconeTelecharger, IconeValide } from '@/ui/icones';
import { Onglets, Pagination } from '@/ui/Navigation';
import { Tableau } from '@/ui/Tableau';
import { useToast } from '@/ui/Toasts';
import { formaterTaille } from '../outils';

const TONS_RAPPORT: Record<StatutLigneImport, TonBadge> = { importee: 'succes', ignoree: 'neutre', erreur: 'critique', doublon: 'bic' };

// ─── Actions ────────────────────────────────────────────────────────────────

export function ActionsLot({ lot, compact = false }: { lot: ImportLot; compact?: boolean }) {
  const toast = useToast();
  const [dialogue, setDialogue] = useState<'valider' | 'annuler' | null>(null);
  const [export_, setExport] = useState(false);
  const exporter = async () => {
    setExport(true);
    try {
      await exporterRapportLot(lot);
      toast.succes('Rapport exporté');
    } catch (e) {
      toast.erreur(messageErreur(e));
    } finally {
      setExport(false);
    }
  };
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
      <Bouton variante="discret" icone={<IconeTelecharger />} chargement={export_} onClick={() => void exporter()}>
        Exporter le rapport (CSV)
      </Bouton>

      <ConfirmerDialogue
        ouvert={dialogue === 'valider'}
        onFermer={() => setDialogue(null)}
        variante="principal"
        titre="Valider définitivement cet import ?"
        message={`Les ${lot.rapport.importees} opérations en brouillon de « ${lot.nomFichier} » deviendront des opérations validées et compteront dans les balances.`}
        libelleConfirmer="Valider définitivement"
        onConfirmer={async () => {
          const r = await validerImport(lot.id);
          toast.succes(`Import validé : ${r.nombreOperations} opération${r.nombreOperations > 1 ? 's' : ''} validée${r.nombreOperations > 1 ? 's' : ''}`);
        }}
      />
      <ConfirmerDialogue
        ouvert={dialogue === 'annuler'}
        onFermer={() => setDialogue(null)}
        titre="Annuler tout cet import ?"
        message={`Toutes les opérations importées depuis « ${lot.nomFichier} » iront à la corbeille${lot.statut === 'valide' ? ' et ne compteront plus dans les balances' : ''}. Cette annulation est tracée dans le journal.`}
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

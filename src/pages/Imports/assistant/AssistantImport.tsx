/**
 * Assistant d'import CSV en 5 étapes : fichier → aperçu → colonnes → vérification → import.
 */
import { useLotImport, useLotsImport } from '@/donnees/hooks';
import { Bouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { DialogueQuitter } from '@/ui/DialogueQuitter';
import { Squelette } from '@/ui/Etats';
import { useProfilsDisponibles } from '../hooks';
import { ActionsLot, BrouillonsRestants, RapportLot, ResumeLot } from '../lots/Lot';
import { Bandeau, BarreEtapes, IndicateurTravail } from './Elements';
import { EtapeColonnes } from './EtapeColonnes';
import { EtapeApercu, EtapeFichier } from './EtapesLecture';
import { EtapeVerification } from './EtapeVerification';
import { rangEtape, useAssistantImport, type Etape } from './useAssistantImport';

export function AssistantImport({ onVoirHistorique }: { onVoirHistorique: () => void }) {
  const profils = useProfilsDisponibles();
  const lots = useLotsImport();
  const { etat, actions } = useAssistantImport();
  if (!profils) return <Squelette lignes={4} libelle="Chargement des profils d’import…" />;

  const atteinte: Etape = etat.analyse ? 'verification' : etat.lecture ? 'colonnes' : 'fichier';
  const lotsEnAttente = (lots ?? []).filter((l) => l.statut === 'brouillon').length;
  const occupe = etat.travail !== null;

  return (
    <div>
      <DialogueQuitter
        modifie={etat.fichier !== null && etat.etape !== 'resultat'}
        message="L’import n’est pas terminé : si vous quittez cette page, le fichier et vos réglages seront perdus."
      />
      <BarreEtapes etape={etat.etape} atteinte={rangEtape(atteinte) > rangEtape(etat.etape) ? atteinte : etat.etape} verrouillee={etat.etape === 'resultat' || occupe} onAller={actions.allerA} />
      <IndicateurTravail travail={etat.travail} />
      {etat.erreur ? (
        <Bandeau ton="critique" titre="L’opération n’a pas abouti" role="alert" onFermer={actions.fermerErreur} className="mb-4">
          {etat.erreur}
        </Bandeau>
      ) : null}

      {etat.etape === 'fichier' ? (
        <EtapeFichier
          choixProfil={etat.choixProfil}
          profils={profils}
          occupe={occupe}
          lotsEnAttente={lotsEnAttente}
          onChoisirProfil={(choix) => void actions.choisirProfil(choix, profils)}
          onFichier={(fichier) => void actions.deposerFichier(fichier, profils)}
          onVoirHistorique={onVoirHistorique}
        />
      ) : null}
      {etat.etape === 'apercu' ? (
        <EtapeApercu
          etat={etat}
          onModifierLecture={(r) => void actions.modifierLecture(r)}
          onRetour={actions.recommencer}
          onContinuer={() => actions.allerA('colonnes')}
        />
      ) : null}
      {etat.etape === 'colonnes' ? <EtapeColonnes etat={etat} actions={actions} /> : null}
      {etat.etape === 'verification' ? <EtapeVerification etat={etat} actions={actions} /> : null}
      {etat.etape === 'resultat' && etat.lotId ? <EtapeResultat lotId={etat.lotId} nomProfil={etat.profil?.nom} onRecommencer={actions.recommencer} /> : null}
    </div>
  );
}

function EtapeResultat({ lotId, nomProfil, onRecommencer }: { lotId: string; nomProfil: string | undefined; onRecommencer: () => void }) {
  const lot = useLotImport(lotId);
  if (lot === undefined) return <Squelette lignes={3} />;
  if (lot === null) return <Bandeau ton="critique">Ce lot d’import est introuvable.</Bandeau>;
  const titre =
    lot.statut === 'brouillon' ? '5. Import enregistré en brouillon' : lot.statut === 'valide' ? 'Import validé définitivement' : 'Import annulé';
  return (
    <div className="flex flex-col gap-4">
      <Carte titre={titre} registre>
        <div className="flex flex-col gap-4">
          <p aria-live="polite">
            {lot.statut === 'brouillon'
              ? `${lot.rapport.importees} opération${lot.rapport.importees > 1 ? 's sont' : ' est'} en brouillon : elles ne comptent pas encore dans les balances. Vérifiez-les si besoin, puis validez définitivement — ou annulez l’import.`
              : lot.statut === 'valide'
                ? 'Les opérations validées comptent désormais dans les balances. Vous pouvez encore annuler l’import si nécessaire.'
                : 'Les opérations de cet import sont à la corbeille et ne comptent pas.'}
          </p>
          <BrouillonsRestants lot={lot} />
          <ResumeLot lot={lot} nomProfil={nomProfil} />
          <ActionsLot lot={lot} />
        </div>
      </Carte>
      <Carte titre="Rapport ligne par ligne">
        <RapportLot lot={lot} />
      </Carte>
      <div>
        <Bouton onClick={onRecommencer}>Importer un autre fichier</Bouton>
      </div>
    </div>
  );
}

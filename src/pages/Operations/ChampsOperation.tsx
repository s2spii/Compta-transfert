/**
 * Champs du formulaire d'opération, partagés entre la saisie (`Nouvelle`) et la modification
 * (`Detail`). Le premier écran (opérateur, type, montant) suffit à enregistrer en quelques secondes ;
 * le reste est replié dans « Plus de détails ».
 */
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { ChampTexte, CaseACocher, ZoneTexte } from '@/ui/Champ';
import { ChampMontant } from '@/ui/ChampMontant';
import { FONDS_OPERATEUR } from '@/ui/Badge';
import { SelecteurDateHeure } from '@/ui/SelecteurDate';
import { Bouton } from '@/ui/Bouton';
import { LIBELLES_OPERATEUR, OPERATEURS_ORDONNES } from '@/domaine/operateurs';
import { TYPES_OPERATION } from '@/domaine/types';
import { LONGUEUR_MAX } from '@/domaine/schemas';
import { aDesDetails, type ChampOperation, type ErreursOperation, type EtatOperation } from './formulaire';
import { ChoixBoutons } from './ChoixBoutons';

const LIBELLES_TYPE_COURTS = { ENVOI: 'Envoi', RECEPTION: 'Réception / retrait' } as const;

interface Proprietes {
  valeur: EtatOperation;
  setValeur: Dispatch<SetStateAction<EtatOperation>>;
  erreurs: ErreursOperation;
  /** Devise par défaut (paramètres), affichée en indication. */
  deviseParDefaut: string;
  /** Édition d'une opération existante : le statut ne se choisit plus ici. */
  edition?: boolean;
  /** Donne le focus au montant au montage (saisie rapide). */
  focusMontant?: boolean;
  /** Incrémenté pour redonner le focus au montant (« Enregistrer et saisir une autre »). */
  declencheurFocus?: number;
}

export function ChampsOperation({ valeur, setValeur, erreurs, deviseParDefaut, edition = false, focusMontant = false, declencheurFocus = 0 }: Proprietes) {
  const conteneur = useRef<HTMLDivElement>(null);
  const [detailsOuverts, setDetailsOuverts] = useState(() => aDesDetails(valeur) || edition);
  // Date « maintenant » affichée tant que l'utilisateur n'en a pas choisi une.
  const [maintenant] = useState(() => new Date().toISOString());

  useEffect(() => {
    if (declencheurFocus > 0 || focusMontant) conteneur.current?.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.focus();
  }, [declencheurFocus, focusMontant]);

  // Une erreur dans les détails les déplie.
  const erreurDansDetails = (['fraisCentimes', 'commissionCentimes', 'reference', 'mtcn', 'client', 'commentaire', 'dateHeure', 'devise'] as ChampOperation[]).some((c) => erreurs[c]);
  const detailsVisibles = detailsOuverts || erreurDansDetails;

  const maj = <K extends ChampOperation>(cle: K, v: EtatOperation[K]) => setValeur((e) => ({ ...e, [cle]: v }));

  return (
    <div ref={conteneur} className="flex flex-col gap-5">
      <ChoixBoutons
        legende="Opérateur"
        nom="operateur"
        valeur={valeur.operateur}
        onChange={(v) => maj('operateur', v)}
        erreur={erreurs.operateur}
        options={OPERATEURS_ORDONNES.map((o) => ({ valeur: o, libelle: LIBELLES_OPERATEUR[o], pastille: FONDS_OPERATEUR[o] }))}
      />
      <ChoixBoutons
        legende="Type d’opération"
        nom="type"
        valeur={valeur.type}
        onChange={(v) => maj('type', v)}
        erreur={erreurs.type}
        options={TYPES_OPERATION.map((t) => ({ valeur: t, libelle: LIBELLES_TYPE_COURTS[t] }))}
      />
      <ChampMontant
        libelle="Montant"
        taille="grand"
        obligatoire
        valeurCentimes={valeur.montantCentimes}
        onChange={(c) => maj('montantCentimes', c)}
        erreur={erreurs.montantCentimes}
        aide={valeur.type ? `Montant ${valeur.type === 'ENVOI' ? 'envoyé' : 'reçu ou retiré'}, hors frais.` : undefined}
      />

      <div>
        <Bouton
          variante="discret"
          aria-expanded={detailsVisibles}
          aria-controls="details-operation"
          onClick={() => setDetailsOuverts((o) => !o)}
        >
          {detailsVisibles ? 'Masquer les détails' : 'Plus de détails'}
        </Bouton>
        <div id="details-operation" hidden={!detailsVisibles} className="mt-3 flex flex-col gap-4 rounded-carte border border-trait bg-surface-2/50 p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <ChampMontant libelle="Frais" valeurCentimes={valeur.fraisCentimes} onChange={(c) => maj('fraisCentimes', c)} erreur={erreurs.fraisCentimes} aide="Payés par le client, en plus du montant." />
            <ChampMontant libelle="Commission" valeurCentimes={valeur.commissionCentimes} onChange={(c) => maj('commissionCentimes', c)} erreur={erreurs.commissionCentimes} aide="Votre part, si vous la connaissez." />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <ChampTexte libelle="MTCN" value={valeur.mtcn} onChange={(e) => maj('mtcn', e.target.value)} erreur={erreurs.mtcn} autoComplete="off" spellCheck={false} maxLength={LONGUEUR_MAX.reference + 20} placeholder="Ex. 123 456 7890…" />
            <ChampTexte libelle="Référence" value={valeur.reference} onChange={(e) => maj('reference', e.target.value)} erreur={erreurs.reference} autoComplete="off" spellCheck={false} maxLength={LONGUEUR_MAX.reference + 20} />
          </div>
          <ChampTexte libelle="Client" value={valeur.client} onChange={(e) => maj('client', e.target.value)} erreur={erreurs.client} autoComplete="off" maxLength={LONGUEUR_MAX.client + 20} placeholder="Nom ou identifiant…" />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <SelecteurDateHeure libelle="Date et heure" valeurIso={valeur.dateHeure ?? maintenant} onChange={(iso) => maj('dateHeure', iso)} erreur={erreurs.dateHeure} />
              {valeur.dateHeure !== null ? (
                <Bouton variante="discret" className="w-fit" onClick={() => maj('dateHeure', null)}>
                  Utiliser l’heure actuelle
                </Bouton>
              ) : null}
            </div>
            <ChampTexte
              libelle="Devise"
              value={valeur.devise}
              onChange={(e) => maj('devise', e.target.value.toUpperCase())}
              erreur={erreurs.devise}
              placeholder={deviseParDefaut}
              maxLength={3}
              autoComplete="off"
              spellCheck={false}
              aide={`Laissez vide pour utiliser ${deviseParDefaut}.`}
            />
          </div>
          {!edition ? (
            <CaseACocher
              libelle="Enregistrer comme brouillon"
              aide="Un brouillon ne compte pas dans les balances tant qu’il n’est pas validé."
              coche={valeur.statut === 'brouillon'}
              onChange={(c) => maj('statut', c ? 'brouillon' : 'validee')}
            />
          ) : null}
          <ZoneTexte libelle="Commentaire" value={valeur.commentaire} onChange={(e) => maj('commentaire', e.target.value)} erreur={erreurs.commentaire} maxLength={LONGUEUR_MAX.commentaire + 50} />
        </div>
      </div>
    </div>
  );
}

/**
 * Restauration d'une sauvegarde : lecture du fichier → mot de passe si chiffré → aperçu
 * (date, poste, compteurs comparés aux données actuelles) → confirmation explicite →
 * remplacement. Un fichier invalide est refusé sans rien modifier.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { formaterDateHeure } from '@/domaine/dates';
import { messageErreur } from '@/donnees/erreurs';
import { lireEtatSynchro } from '@/donnees/synchro/etat';
import { messagePiecesTelechargementSeul } from '@/sauvegarde/export';
import { compterPiecesTelechargementSeul, TABLES_SAUVEGARDEES, LIBELLES_TABLES, type CompteursSauvegarde, type SauvegardeValidee } from '@/sauvegarde/format';
import { dechiffrerFichierSauvegarde, lireFichierSauvegarde } from '@/sauvegarde/lecture';
import { compterDonneesActuelles, restaurerSauvegarde } from '@/sauvegarde/restauration';
import type { EnveloppeChiffree } from '@/securite/chiffrement';
import { Bouton } from '@/ui/Bouton';
import { CaseACocher, ChampTexte } from '@/ui/Champ';
import { Dialogue } from '@/ui/Dialogue';
import { IconeAlerte } from '@/ui/icones';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';

export type EtapeRestauration =
  | { type: 'lecture'; nom: string }
  | { type: 'motDePasse'; nom: string; enveloppe: EnveloppeChiffree; empreinteFichier: string }
  | { type: 'apercu'; nom: string; sauvegarde: SauvegardeValidee; actuels: CompteursSauvegarde }
  | { type: 'erreur'; nom: string; message: string };

const TABLES_APERCU = TABLES_SAUVEGARDEES.filter((t) => t !== 'outbox' && t !== 'parametres');

/** Lit un fichier choisi et renvoie l'étape suivante (jamais d'exception). */
export async function preparerRestauration(fichier: File): Promise<EtapeRestauration> {
  try {
    const lu = await lireFichierSauvegarde(fichier);
    if (lu.chiffre) return { type: 'motDePasse', nom: fichier.name, enveloppe: lu.enveloppe, empreinteFichier: lu.empreinteFichier };
    return { type: 'apercu', nom: fichier.name, sauvegarde: lu.sauvegarde, actuels: await compterDonneesActuelles() };
  } catch (erreur) {
    return { type: 'erreur', nom: fichier.name, message: messageErreur(erreur) };
  }
}

function EtapeMotDePasse({ etape, onSuivant }: { etape: Extract<EtapeRestauration, { type: 'motDePasse' }>; onSuivant: (e: EtapeRestauration) => void }) {
  const [motDePasse, setMotDePasse] = useState('');
  const [erreur, setErreur] = useState<string | undefined>();
  const [chargement, setChargement] = useState(false);

  const dechiffrer = async (e: FormEvent) => {
    e.preventDefault();
    if (motDePasse === '') {
      setErreur('Saisissez le mot de passe de la sauvegarde.');
      return;
    }
    setChargement(true);
    setErreur(undefined);
    try {
      const sauvegarde = await dechiffrerFichierSauvegarde(etape.enveloppe, motDePasse, etape.empreinteFichier);
      onSuivant({ type: 'apercu', nom: etape.nom, sauvegarde, actuels: await compterDonneesActuelles() });
    } catch (err) {
      setErreur(messageErreur(err));
      setChargement(false);
    }
  };

  return (
    <form onSubmit={(e) => void dechiffrer(e)} noValidate className="flex flex-col gap-4">
      <p>
        Le fichier <span className="font-semibold break-all">« {etape.nom} »</span> est protégé par un mot de passe.
      </p>
      <ChampTexte
        libelle="Mot de passe de la sauvegarde"
        type="password"
        autoComplete="current-password"
        spellCheck={false}
        value={motDePasse}
        onChange={(e) => setMotDePasse(e.target.value)}
        erreur={erreur}
        name="mot-de-passe-restauration"
      />
      <div className="flex justify-end">
        <Bouton type="submit" variante="principal" chargement={chargement}>
          {chargement ? 'Déchiffrement…' : 'Déchiffrer'}
        </Bouton>
      </div>
    </form>
  );
}

function EtapeApercu({
  etape,
  onFermer,
  onChargement,
}: {
  etape: Extract<EtapeRestauration, { type: 'apercu' }>;
  onFermer: () => void;
  onChargement: (c: boolean) => void;
}) {
  const toast = useToast();
  const [compris, setCompris] = useState(false);
  // Revue K (défaut n° 2) : une seule restauration (verrou synchrone, double clic).
  const action = useActionUnique();
  const chargement = action.enCours;
  const [erreur, setErreur] = useState<string | null>(null);
  const synchroActive = useLiveQuery(async () => (await lireEtatSynchro()).actif, [], false);
  const { meta } = etape.sauvegarde;
  // Revue K (D-16) : justificatifs d'un format non pris en charge, restaurés en téléchargement seul.
  const telechargementSeul = messagePiecesTelechargementSeul(compterPiecesTelechargementSeul(etape.sauvegarde.tables.piecesJointes), 'restauration');

  const restaurer = () =>
    action.executer(async () => {
      onChargement(true);
      setErreur(null);
      try {
        await restaurerSauvegarde(etape.sauvegarde);
        toast.succes('Sauvegarde restaurée');
        onFermer();
      } catch (err) {
        setErreur(messageErreur(err));
      } finally {
        onChargement(false);
      }
    });

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        <dt className="text-encre-douce">Fichier</dt>
        <dd className="font-semibold break-all">{etape.nom}</dd>
        <dt className="text-encre-douce">Créée le</dt>
        <dd className="chiffres font-semibold">{formaterDateHeure(meta.creeLe)}</dd>
        <dt className="text-encre-douce">Poste</dt>
        <dd className="font-semibold">{meta.poste}</dd>
        <dt className="text-encre-douce">Version</dt>
        <dd>{meta.versionApp}</dd>
      </dl>
      <table className="w-full text-left">
        <caption className="sr-only">Nombre d’enregistrements dans la sauvegarde et actuellement sur cet appareil</caption>
        <thead>
          <tr className="border-b border-trait text-sm text-encre-douce">
            <th scope="col" className="py-1.5 font-semibold">
              Données
            </th>
            <th scope="col" className="py-1.5 text-right font-semibold">
              Sauvegarde
            </th>
            <th scope="col" className="py-1.5 text-right font-semibold">
              Actuellement
            </th>
          </tr>
        </thead>
        <tbody>
          {TABLES_APERCU.map((t) => (
            <tr key={t} className="border-b border-trait last:border-0">
              <th scope="row" className="py-1.5 font-normal">
                {LIBELLES_TABLES[t]}
              </th>
              <td className="chiffres py-1.5 text-right font-semibold">
                {meta.piecesJointes === 'exclues' && t === 'piecesJointes' ? 'non incluses' : meta.compteurs[t]}
              </td>
              <td className="chiffres py-1.5 text-right">{etape.actuels[t]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {telechargementSeul ? (
        <p role="note" className="flex gap-3 rounded-champ bg-attention-fond p-3 text-attention">
          <IconeAlerte className="mt-0.5 shrink-0" />
          <span>{telechargementSeul}</span>
        </p>
      ) : null}
      <div className="flex gap-3 rounded-champ bg-critique-fond p-3 text-critique">
        <IconeAlerte className="mt-0.5 shrink-0" />
        <p className="font-semibold">
          Toutes les données actuelles de cet appareil seront remplacées par celles de la sauvegarde. Une copie des données actuelles est
          conservée dans les instantanés locaux, pour pouvoir revenir en arrière. Le journal d’audit de cet appareil est conservé : celui
          de la sauvegarde y est ajouté.
          {synchroActive ? ' Tous vos appareils reviendront à cet état.' : ''}
        </p>
      </div>
      <CaseACocher libelle="J’ai compris : remplacer les données actuelles" coche={compris} onChange={setCompris} />
      {erreur ? (
        <p role="alert" className="font-semibold text-critique">
          {erreur}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2 border-t border-trait pt-4">
        <Bouton onClick={onFermer} disabled={chargement}>
          Annuler
        </Bouton>
        <Bouton variante="danger" disabled={!compris} chargement={chargement} onClick={() => void restaurer()}>
          Remplacer les données
        </Bouton>
      </div>
    </div>
  );
}

export function DialogueRestauration({
  etape,
  onEtape,
  onFermer,
  onAutreFichier,
}: {
  etape: EtapeRestauration | null;
  onEtape: (e: EtapeRestauration) => void;
  onFermer: () => void;
  onAutreFichier: () => void;
}) {
  const [chargement, setChargement] = useState(false);
  const titre =
    etape?.type === 'motDePasse' ? 'Sauvegarde chiffrée' : etape?.type === 'erreur' ? 'Fichier refusé' : 'Restaurer une sauvegarde';
  return (
    <Dialogue
      ouvert={etape !== null}
      onFermer={() => {
        if (!chargement) onFermer();
      }}
      titre={titre}
      fermerAuClicExterieur={!chargement}
      taille="large"
    >
      {etape?.type === 'lecture' ? (
        <p role="status" className="flex items-center gap-3">
          <span className="size-5 animate-spin rounded-full border-2 border-bic border-r-transparent" aria-hidden="true" />
          Lecture et vérification de « {etape.nom} »…
        </p>
      ) : null}
      {etape?.type === 'motDePasse' ? <EtapeMotDePasse etape={etape} onSuivant={onEtape} /> : null}
      {etape?.type === 'apercu' ? <EtapeApercu etape={etape} onFermer={onFermer} onChargement={setChargement} /> : null}
      {etape?.type === 'erreur' ? (
        <div className="flex flex-col gap-4">
          <p role="alert" className="flex gap-3 rounded-champ bg-critique-fond p-3 font-semibold text-critique">
            <IconeAlerte className="mt-0.5 shrink-0" />
            <span>{etape.message}</span>
          </p>
          <p className="text-encre-douce">Aucune donnée n’a été modifiée.</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Bouton onClick={onFermer}>Fermer</Bouton>
            <Bouton variante="principal" onClick={onAutreFichier}>
              Choisir un autre fichier
            </Bouton>
          </div>
        </div>
      ) : null}
    </Dialogue>
  );
}

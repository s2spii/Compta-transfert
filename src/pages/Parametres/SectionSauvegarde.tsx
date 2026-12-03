/**
 * Paramètres › Sauvegarde (D-11) : date de la dernière sauvegarde, export, restauration,
 * instantanés locaux automatiques.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState, type ChangeEvent } from 'react';
import { formaterDateHeure } from '@/domaine/dates';
import type { Parametres } from '@/domaine/types';
import { messageErreur } from '@/donnees/erreurs';
import { lireEtatSynchro } from '@/donnees/synchro/etat';
import { creerInstantane, LIBELLES_MOTIF_INSTANTANE, listerInstantanes, NOMBRE_INSTANTANES_CONSERVES, type ResumeInstantane } from '@/sauvegarde/instantanes';
import { restaurerInstantane } from '@/sauvegarde/restauration';
import { Badge } from '@/ui/Badge';
import { Bouton } from '@/ui/Bouton';
import { ConfirmerDialogue } from '@/ui/Dialogue';
import { Squelette } from '@/ui/Etats';
import { IconeTelecharger } from '@/ui/icones';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { Section } from './commun';
import { DialogueExport } from './DialogueExport';
import { DialogueRestauration, preparerRestauration, type EtapeRestauration } from './DialogueRestauration';

const JOUR_MS = 24 * 60 * 60 * 1000;
const relatif = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });

/** « aujourd’hui », « hier », « il y a 3 jours ». */
export function ageEnJours(iso: string, maintenant: Date = new Date()): { jours: number; texte: string } {
  const debut = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const jours = Math.round((debut(maintenant) - debut(new Date(iso))) / JOUR_MS);
  return { jours, texte: relatif.format(-jours, 'day') };
}

function DerniereSauvegarde({ parametres }: { parametres: Parametres }) {
  const derniere = parametres.derniereSauvegardeLe;
  if (!derniere) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Badge ton="attention">Jamais</Badge>
        <span>Aucune sauvegarde n’a encore été exportée depuis cet appareil.</span>
      </div>
    );
  }
  const { jours, texte } = ageEnJours(derniere);
  const ancienne = jours >= parametres.rappelSauvegardeJours;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {ancienne ? <Badge ton="attention">À refaire</Badge> : <Badge ton="succes">À jour</Badge>}
      <span>
        Dernière sauvegarde exportée <span className="font-semibold">{texte}</span>{' '}
        <span className="chiffres text-encre-douce">({formaterDateHeure(derniere)})</span>
      </span>
    </div>
  );
}

function ListeInstantanes() {
  const toast = useToast();
  const instantanes = useLiveQuery(listerInstantanes, []);
  const [aRestaurer, setARestaurer] = useState<ResumeInstantane | null>(null);
  const synchroActive = useLiveQuery(async () => (await lireEtatSynchro()).actif, [], false);
  // Revue K (défaut n° 2) : une seule exécution à la fois (verrou synchrone, double clic).
  const action = useActionUnique();
  const creation = action.enCours;

  const creer = () =>
    action.executer(async () => {
      try {
        const cree = await creerInstantane('manuel');
        if (cree) toast.succes('Instantané créé');
        else toast.info('Rien à copier pour l’instant : aucune opération ni aucun dépôt.');
      } catch (erreur) {
        toast.erreur(messageErreur(erreur));
      }
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-prose">
          <h3 className="text-lg font-bold">Instantanés automatiques</h3>
          <p className="text-sm text-encre-douce">
            Chaque jour, une copie des données (sans les pièces jointes) est gardée sur cet appareil ; les {NOMBRE_INSTANTANES_CONSERVES} plus
            récentes sont conservées. Utile après une fausse manipulation, mais elles disparaissent avec l’appareil : elles ne remplacent
            pas une sauvegarde exportée.
          </p>
        </div>
        <Bouton onClick={() => void creer()} chargement={creation}>
          Créer un instantané
        </Bouton>
      </div>
      {instantanes === undefined ? (
        <Squelette lignes={2} libelle="Chargement des instantanés…" />
      ) : instantanes.length === 0 ? (
        <p className="rounded-champ border border-dashed border-trait-fort px-4 py-3 text-encre-douce">
          Aucun instantané pour l’instant : le premier sera créé automatiquement dès qu’il y aura des opérations.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-trait rounded-champ border border-trait">
          {instantanes.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="flex flex-col">
                <span className="chiffres font-semibold">{formaterDateHeure(i.creeLe)}</span>
                <span className="text-sm text-encre-douce">{LIBELLES_MOTIF_INSTANTANE[i.motif]}</span>
              </span>
              <Bouton variante="discret" onClick={() => setARestaurer(i)} aria-label={`Restaurer l’instantané du ${formaterDateHeure(i.creeLe)}`}>
                Restaurer
              </Bouton>
            </li>
          ))}
        </ul>
      )}
      <ConfirmerDialogue
        ouvert={aRestaurer !== null}
        onFermer={() => setARestaurer(null)}
        titre="Restaurer cet instantané ?"
        message={
          aRestaurer ? (
            <>
              Les données actuelles seront remplacées par celles du <span className="chiffres font-semibold">{formaterDateHeure(aRestaurer.creeLe)}</span>.
              Une copie des données actuelles est gardée avant (instantané « Avant une restauration ») et les pièces jointes actuelles sont
              conservées.{synchroActive ? ' Tous vos appareils reviendront à cet état.' : ''}
            </>
          ) : null
        }
        libelleConfirmer="Restaurer l’instantané"
        onConfirmer={async () => {
          if (!aRestaurer) return;
          await restaurerInstantane(aRestaurer.id);
          toast.succes('Instantané restauré');
        }}
      />
    </div>
  );
}

export function SectionSauvegarde({ parametres }: { parametres: Parametres }) {
  const [exportOuvert, setExportOuvert] = useState(false);
  const [etape, setEtape] = useState<EtapeRestauration | null>(null);
  const champFichier = useRef<HTMLInputElement>(null);

  const surFichier = async (e: ChangeEvent<HTMLInputElement>) => {
    const fichier = e.target.files?.[0];
    e.target.value = '';
    if (!fichier) return;
    setEtape({ type: 'lecture', nom: fichier.name });
    setEtape(await preparerRestauration(fichier));
  };

  return (
    <Section
      id="sauvegarde"
      titre="Sauvegarde"
      intro={
        <p>
          Toutes les données sont enregistrées dans ce navigateur, sur cet appareil. Exportez régulièrement une sauvegarde et copiez-la
          ailleurs : en cas de panne, de vol ou d’effacement du navigateur, c’est le seul moyen de tout récupérer.
        </p>
      }
    >
      <div className="flex flex-col gap-6">
        <DerniereSauvegarde parametres={parametres} />
        <div className="flex flex-wrap gap-2">
          <Bouton variante="principal" icone={<IconeTelecharger />} onClick={() => setExportOuvert(true)}>
            Exporter une sauvegarde
          </Bouton>
          <Bouton onClick={() => champFichier.current?.click()}>Restaurer une sauvegarde</Bouton>
          <input
            ref={champFichier}
            type="file"
            accept=".json,.zip,application/json,application/zip"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => void surFichier(e)}
          />
        </div>
        <ListeInstantanes />
      </div>
      <DialogueExport ouvert={exportOuvert} onFermer={() => setExportOuvert(false)} />
      <DialogueRestauration
        etape={etape}
        onEtape={setEtape}
        onFermer={() => setEtape(null)}
        onAutreFichier={() => {
          setEtape(null);
          champFichier.current?.click();
        }}
      />
    </Section>
  );
}

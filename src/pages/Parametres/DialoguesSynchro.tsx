/**
 * Dialogues de la synchronisation : création du compte (avec code de secours), connexion d'un
 * appareil, raccordement, changement de mot de passe, mot de passe oublié, remise à zéro.
 *
 * Secrets : mots de passe et code de secours ne vivent que dans l'état d'un composant monté
 * pendant l'ouverture du dialogue (démonté à la fermeture) ; jamais journalisés ni stockés.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState, type FormEvent, type MutableRefObject } from 'react';
import { LONGUEUR_MIN_MOT_DE_PASSE_SYNCHRO } from '@/domaine/synchro';
import { ErreurMetier } from '@/donnees/erreurs';
import { lireParametres } from '@/donnees/parametres';
import { ErreurApi, ErreurReseau } from '@/donnees/synchro/client';
import {
  changerMotDePasseSynchro,
  choisirRaccordement,
  connecterAppareil,
  contientDemo,
  creerCompteSynchro,
  MESSAGE_DEMO_CREATION,
  remettreCompteAZero,
  reinitialiserMotDePasse,
} from '@/donnees/synchro/compte';
import { lireEtatSynchro } from '@/donnees/synchro/etat';
import { evaluerRobustesse } from '@/securite/robustesse';
import { formaterDuree } from '@/securite/verrouillage';
import { Bouton } from '@/ui/Bouton';
import { CaseACocher, ChampTexte } from '@/ui/Champ';
import { Dialogue } from '@/ui/Dialogue';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { IndicateurRobustesse } from './DialogueExport';

/** Message français d'une erreur de parcours de synchronisation. */
export function messageErreurSynchro(erreur: unknown): string {
  if (erreur instanceof ErreurApi) {
    // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check -- les autres codes gardent le message du serveur
    switch (erreur.code) {
      case 'identifiants_invalides':
        return 'Mot de passe incorrect.';
      case 'code_invalide':
        return 'Code incorrect.';
      case 'compte_existant':
        return 'Un compte de synchronisation existe déjà : utilisez « Connecter cet appareil ».';
      case 'temporise':
        return `Trop d’essais : réessayez dans ${formaterDuree(erreur.reessayerDansMs ?? 30_000)}.`;
      default:
        return erreur.message;
    }
  }
  if (erreur instanceof ErreurReseau) return 'Connexion impossible : vérifiez votre accès à Internet.';
  if (erreur instanceof ErreurMetier) return erreur.message;
  return 'Une erreur inattendue est survenue. Réessayez.';
}

function MessageErreur({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="font-semibold text-critique">
      {message}
    </p>
  ) : null;
}

function PiedDialogue({ onAnnuler, libelle, chargement, desactive }: { onAnnuler: () => void; libelle: string; chargement: boolean; desactive?: boolean }) {
  return (
    <div className="flex flex-wrap justify-end gap-2 border-t border-trait pt-4">
      <Bouton onClick={onAnnuler} disabled={chargement}>
        Annuler
      </Bouton>
      <Bouton type="submit" variante="principal" chargement={chargement} disabled={desactive === true}>
        {libelle}
      </Bouton>
    </div>
  );
}

const AVERTISSEMENT_MOT_DE_PASSE = 'Sans ce mot de passe ni le code de secours, la copie en ligne est irrécupérable.';

/** Contrôle commun d'un nouveau mot de passe saisi deux fois ; renvoie le message d'erreur ou `null`. */
function verifierNouveauMotDePasse(motDePasse: string, confirmation: string): string | null {
  if ([...motDePasse.normalize('NFC')].length < LONGUEUR_MIN_MOT_DE_PASSE_SYNCHRO) {
    return `Le mot de passe doit contenir au moins ${LONGUEUR_MIN_MOT_DE_PASSE_SYNCHRO} caractères.`;
  }
  if (confirmation !== motDePasse) return 'Les deux mots de passe ne sont pas identiques.';
  return null;
}

interface ProprietesChampsNouveauMotDePasse {
  motDePasse: string;
  confirmation: string;
  onMotDePasse: (v: string) => void;
  onConfirmation: (v: string) => void;
  libelle?: string;
  nom: string;
}

/** Mot de passe saisi deux fois, indicateur de robustesse (celui de la sauvegarde chiffrée), avertissement. */
function ChampsNouveauMotDePasse({ motDePasse, confirmation, onMotDePasse, onConfirmation, libelle = 'Mot de passe', nom }: ProprietesChampsNouveauMotDePasse) {
  const [afficher, setAfficher] = useState(false);
  const type = afficher ? 'text' : 'password';
  return (
    <div className="flex flex-col gap-4 rounded-champ border border-trait bg-surface-2 p-4">
      <ChampTexte
        libelle={libelle}
        type={type}
        autoComplete="new-password"
        spellCheck={false}
        name={`${nom}-nouveau`}
        value={motDePasse}
        onChange={(e) => onMotDePasse(e.target.value)}
      />
      <IndicateurRobustesse robustesse={evaluerRobustesse(motDePasse)} vide={motDePasse === ''} minimum={LONGUEUR_MIN_MOT_DE_PASSE_SYNCHRO} />
      <ChampTexte
        libelle={`Confirmer le mot de passe`}
        type={type}
        autoComplete="new-password"
        spellCheck={false}
        name={`${nom}-confirmation`}
        value={confirmation}
        onChange={(e) => onConfirmation(e.target.value)}
      />
      <CaseACocher libelle="Afficher les mots de passe" coche={afficher} onChange={setAfficher} />
      <p className="rounded-champ bg-attention-fond px-3 py-2 text-sm font-semibold text-attention">{AVERTISSEMENT_MOT_DE_PASSE}</p>
    </div>
  );
}

interface ProprietesDialogueSimple {
  ouvert: boolean;
  onFermer: () => void;
}

// ─── Création du compte ─────────────────────────────────────────────────────

function EtapeCodeSecours({ code, onFermer }: { code: string; onFermer: () => void }) {
  const [note, setNote] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <p>Notez ce code de secours sur papier et gardez-le en lieu sûr. Il ne sera plus jamais affiché. Sans lui, un mot de passe oublié ne peut pas être récupéré.</p>
      <p
        aria-label="Code de secours"
        className="chiffres select-all break-all rounded-champ border-2 border-trait-fort bg-surface-2 px-4 py-3 text-center text-xl font-bold tracking-wider"
      >
        {code}
      </p>
      <CaseACocher libelle="J’ai noté mon code de secours" coche={note} onChange={setNote} />
      <div className="flex justify-end border-t border-trait pt-4">
        <Bouton variante="principal" disabled={!note} onClick={onFermer}>
          Fermer
        </Bouton>
      </div>
    </div>
  );
}

/** `null` tant que la vérification court ; sinon vrai si l'appareil contient les données de démonstration. */
function useContientDemo(): boolean | null {
  const [demo, setDemo] = useState<boolean | null>(null);
  useEffect(() => {
    let actif = true;
    void contientDemo().then((d) => {
      if (actif) setDemo(d);
    });
    return () => {
      actif = false;
    };
  }, []);
  return demo;
}

function FormulaireCreation({ onFermer, onCree, requeteEnCours }: { onFermer: () => void; onCree: (code: string) => void; requeteEnCours: MutableRefObject<boolean> }) {
  const [codeInscription, setCodeInscription] = useState('');
  const [motDePasse, setMotDePasse] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const action = useActionUnique();
  // Même règle que « Fusionner » : la démonstration ne doit pas partir vers le compte.
  const demo = useContientDemo();

  const soumettre = (e: FormEvent) => {
    e.preventDefault();
    void action.executer(async () => {
      if (demo !== false) return;
      if (codeInscription.trim() === '') return setErreur('Saisissez le code d’inscription.');
      const probleme = verifierNouveauMotDePasse(motDePasse, confirmation);
      if (probleme) return setErreur(probleme);
      setErreur(null);
      // Verrou posé avant tout await : tant que la requête court, le dialogue ne peut pas se fermer
      // (le code de secours, affiché une seule fois, serait perdu).
      requeteEnCours.current = true;
      try {
        const nomAppareil = (await lireParametres()).nomPoste;
        const { codeSecours } = await creerCompteSynchro({ codeInscription: codeInscription.trim(), motDePasse, nomAppareil });
        setMotDePasse('');
        setConfirmation('');
        setCodeInscription('');
        onCree(codeSecours);
      } catch (cause) {
        requeteEnCours.current = false;
        setErreur(messageErreurSynchro(cause));
      }
    });
  };

  return (
    <form onSubmit={soumettre} noValidate className="flex flex-col gap-5">
      {demo === true ? (
        <p role="note" className="rounded-champ bg-attention-fond px-3 py-2 text-attention">
          {MESSAGE_DEMO_CREATION}
        </p>
      ) : null}
      <ChampTexte
        libelle="Code d’inscription"
        aide="Le code fourni par le propriétaire du service."
        type="password"
        autoComplete="off"
        spellCheck={false}
        name="code-inscription-synchro"
        value={codeInscription}
        onChange={(e) => setCodeInscription(e.target.value)}
      />
      <ChampsNouveauMotDePasse
        motDePasse={motDePasse}
        confirmation={confirmation}
        onMotDePasse={setMotDePasse}
        onConfirmation={setConfirmation}
        nom="synchro-creation"
      />
      <MessageErreur message={erreur} />
      <PiedDialogue onAnnuler={onFermer} libelle="Créer le compte" chargement={action.enCours} desactive={demo !== false} />
    </form>
  );
}

function ContenuCreation({ onFermer, fermetureBloquee }: { onFermer: () => void; fermetureBloquee: MutableRefObject<boolean> }) {
  const [code, setCode] = useState<string | null>(null);
  // Le verrou tombe avec le contenu (fermeture par « Fermer » ou démontage).
  useEffect(
    () => () => {
      fermetureBloquee.current = false;
    },
    [fermetureBloquee],
  );
  return code === null ? <FormulaireCreation onFermer={onFermer} onCree={setCode} requeteEnCours={fermetureBloquee} /> : <EtapeCodeSecours code={code} onFermer={onFermer} />;
}

export function DialogueCreerCompte({ ouvert, onFermer }: ProprietesDialogueSimple) {
  // Pendant la requête de création et tant que le code de secours est affiché, seul le bouton « Fermer » du code ferme le dialogue.
  const fermetureBloquee = useRef(false);
  return (
    <Dialogue
      ouvert={ouvert}
      onFermer={() => {
        if (!fermetureBloquee.current) onFermer();
      }}
      titre="Créer le compte de synchronisation"
      description="Vos données sont chiffrées sur cet appareil avant d’être envoyées : le serveur ne peut pas les lire."
      fermerAuClicExterieur={false}
      boutonFermer={false}
      taille="large"
    >
      {ouvert ? (
        <ContenuCreation onFermer={onFermer} fermetureBloquee={fermetureBloquee} />
      ) : null}
    </Dialogue>
  );
}

// ─── Connexion d'un appareil ────────────────────────────────────────────────

function FormulaireConnexion({ onFermer, onRaccordement }: { onFermer: () => void; onRaccordement: () => void }) {
  const toast = useToast();
  const [motDePasse, setMotDePasse] = useState('');
  const [afficher, setAfficher] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const action = useActionUnique();

  const soumettre = (e: FormEvent) => {
    e.preventDefault();
    void action.executer(async () => {
      if (motDePasse === '') return setErreur('Saisissez le mot de passe de synchronisation.');
      setErreur(null);
      try {
        const nomAppareil = (await lireParametres()).nomPoste;
        const { raccordementRequis } = await connecterAppareil({ motDePasse, nomAppareil });
        setMotDePasse('');
        onFermer();
        if (raccordementRequis) onRaccordement();
        else toast.succes('Appareil connecté');
      } catch (cause) {
        setErreur(messageErreurSynchro(cause));
      }
    });
  };

  return (
    <form onSubmit={soumettre} noValidate className="flex flex-col gap-5">
      <ChampTexte
        libelle="Mot de passe de synchronisation"
        type={afficher ? 'text' : 'password'}
        autoComplete="current-password"
        spellCheck={false}
        name="mot-de-passe-synchro"
        value={motDePasse}
        onChange={(e) => setMotDePasse(e.target.value)}
      />
      <CaseACocher libelle="Afficher le mot de passe" coche={afficher} onChange={setAfficher} />
      <MessageErreur message={erreur} />
      <PiedDialogue onAnnuler={onFermer} libelle="Connecter" chargement={action.enCours} />
    </form>
  );
}

export function DialogueConnecter({ ouvert, onFermer, onRaccordement }: ProprietesDialogueSimple & { onRaccordement: () => void }) {
  return (
    <Dialogue ouvert={ouvert} onFermer={onFermer} titre="Connecter cet appareil" description="Saisissez le mot de passe choisi à la création du compte de synchronisation.">
      {ouvert ? <FormulaireConnexion onFermer={onFermer} onRaccordement={onRaccordement} /> : null}
    </Dialogue>
  );
}

// ─── Raccordement ───────────────────────────────────────────────────────────

function ContenuRaccordement({ onFermer }: { onFermer: () => void }) {
  const toast = useToast();
  const etat = useLiveQuery(() => lireEtatSynchro(), []);
  const [demo, setDemo] = useState<boolean | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const action = useActionUnique();

  useEffect(() => {
    let actif = true;
    void contientDemo().then((d) => {
      if (actif) setDemo(d);
    });
    return () => {
      actif = false;
    };
  }, []);

  const apresRestauration = etat?.raccordement === 'generation';
  const fusionBloquee = !apresRestauration && demo === true;

  const choisir = (choix: 'fusionner' | 'remplacer') =>
    action.executer(async () => {
      setErreur(null);
      try {
        // La synchronisation suit en arrière-plan : sa progression s'affiche dans la section.
        await choisirRaccordement(choix);
        toast.succes(choix === 'fusionner' ? 'Fusion avec le compte en cours' : 'Réception des données du compte en cours');
        onFermer();
      } catch (cause) {
        setErreur(messageErreurSynchro(cause));
      }
    }, choix);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-lg font-semibold">{apresRestauration ? 'Vos données ont été restaurées depuis un autre appareil.' : 'Cet appareil contient déjà des données.'}</p>
      {fusionBloquee ? (
        <p role="note" className="rounded-champ bg-attention-fond px-3 py-2 text-attention">
          Cet appareil contient des données de démonstration : retirez-les d’abord (Paramètres › Démonstration) ou choisissez « Remplacer ».
        </p>
      ) : null}
      <div className="flex flex-col gap-1">
        <Bouton
          variante="principal"
          onClick={() => void choisir('fusionner')}
          disabled={fusionBloquee || demo === null || (action.enCours && action.cle !== 'fusionner')}
          chargement={action.cle === 'fusionner'}
          aria-describedby="aide-fusionner"
        >
          Fusionner avec le compte
        </Bouton>
        <p id="aide-fusionner" className="text-sm text-encre-douce">
          Les données de cet appareil sont ajoutées à celles du compte. Les suppressions faites sur cet appareil et pas encore envoyées seront aussi appliquées.
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <Bouton
          onClick={() => void choisir('remplacer')}
          disabled={action.enCours && action.cle !== 'remplacer'}
          chargement={action.cle === 'remplacer'}
          aria-describedby="aide-remplacer"
        >
          Remplacer par les données du compte
        </Bouton>
        <p id="aide-remplacer" className="text-sm text-encre-douce">
          Les données de cet appareil sont remplacées ; une copie de sécurité locale est créée avant. Les justificatifs (photos) de cet appareil sont conservés.
        </p>
      </div>
      <MessageErreur message={erreur} />
    </div>
  );
}

export function DialogueRaccordement({ ouvert, onFermer }: ProprietesDialogueSimple) {
  return (
    <Dialogue
      ouvert={ouvert}
      onFermer={onFermer}
      titre="Raccorder cet appareil"
      description="Choisissez comment raccorder cet appareil. La synchronisation reprend dès que vous avez choisi."
      fermerAuClicExterieur={false}
      taille="large"
    >
      {ouvert ? <ContenuRaccordement onFermer={onFermer} /> : null}
    </Dialogue>
  );
}

// ─── Changer le mot de passe ────────────────────────────────────────────────

function FormulaireChangement({ onFermer }: { onFermer: () => void }) {
  const toast = useToast();
  const [ancien, setAncien] = useState('');
  const [nouveau, setNouveau] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const action = useActionUnique();

  const soumettre = (e: FormEvent) => {
    e.preventDefault();
    void action.executer(async () => {
      if (ancien === '') return setErreur('Saisissez le mot de passe actuel.');
      const probleme = verifierNouveauMotDePasse(nouveau, confirmation);
      if (probleme) return setErreur(probleme);
      setErreur(null);
      try {
        await changerMotDePasseSynchro(ancien, nouveau);
        setAncien('');
        setNouveau('');
        setConfirmation('');
        toast.succes('Mot de passe de synchronisation changé');
        onFermer();
      } catch (cause) {
        setErreur(messageErreurSynchro(cause));
      }
    });
  };

  return (
    <form onSubmit={soumettre} noValidate className="flex flex-col gap-5">
      <ChampTexte
        libelle="Mot de passe actuel"
        type="password"
        autoComplete="current-password"
        spellCheck={false}
        name="mot-de-passe-synchro-actuel"
        value={ancien}
        onChange={(e) => setAncien(e.target.value)}
      />
      <ChampsNouveauMotDePasse
        libelle="Nouveau mot de passe"
        motDePasse={nouveau}
        confirmation={confirmation}
        onMotDePasse={setNouveau}
        onConfirmation={setConfirmation}
        nom="synchro-changement"
      />
      <MessageErreur message={erreur} />
      <PiedDialogue onAnnuler={onFermer} libelle="Changer le mot de passe" chargement={action.enCours} />
    </form>
  );
}

export function DialogueChangerMotDePasse({ ouvert, onFermer }: ProprietesDialogueSimple) {
  return (
    <Dialogue ouvert={ouvert} onFermer={onFermer} titre="Changer le mot de passe" taille="large">
      {ouvert ? <FormulaireChangement onFermer={onFermer} /> : null}
    </Dialogue>
  );
}

// ─── Mot de passe oublié ────────────────────────────────────────────────────

function FormulaireOubli({ onFermer }: { onFermer: () => void }) {
  const toast = useToast();
  const [code, setCode] = useState('');
  const [nouveau, setNouveau] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const action = useActionUnique();

  const soumettre = (e: FormEvent) => {
    e.preventDefault();
    void action.executer(async () => {
      if (code.trim() === '') return setErreur('Saisissez le code de secours.');
      const probleme = verifierNouveauMotDePasse(nouveau, confirmation);
      if (probleme) return setErreur(probleme);
      setErreur(null);
      try {
        await reinitialiserMotDePasse(code.trim(), nouveau);
        setCode('');
        setNouveau('');
        setConfirmation('');
        toast.succes('Mot de passe de synchronisation réinitialisé');
        onFermer();
      } catch (cause) {
        setErreur(messageErreurSynchro(cause));
      }
    });
  };

  return (
    <form onSubmit={soumettre} noValidate className="flex flex-col gap-5">
      <ChampTexte
        libelle="Code de secours"
        type="password"
        autoComplete="off"
        spellCheck={false}
        name="code-secours-synchro"
        value={code}
        onChange={(e) => setCode(e.target.value)}
      />
      <ChampsNouveauMotDePasse
        libelle="Nouveau mot de passe"
        motDePasse={nouveau}
        confirmation={confirmation}
        onMotDePasse={setNouveau}
        onConfirmation={setConfirmation}
        nom="synchro-oubli"
      />
      <MessageErreur message={erreur} />
      <PiedDialogue onAnnuler={onFermer} libelle="Réinitialiser le mot de passe" chargement={action.enCours} />
    </form>
  );
}

export function DialogueMotDePasseOublie({ ouvert, onFermer }: ProprietesDialogueSimple) {
  return (
    <Dialogue
      ouvert={ouvert}
      onFermer={onFermer}
      titre="Mot de passe oublié"
      description="Le code de secours remplace l’ancien mot de passe ; vos données en ligne sont conservées."
      taille="large"
    >
      {ouvert ? <FormulaireOubli onFermer={onFermer} /> : null}
    </Dialogue>
  );
}

// ─── Remise à zéro du compte ────────────────────────────────────────────────

function FormulaireRemiseAZero({ onFermer }: { onFermer: () => void }) {
  const toast = useToast();
  const [code, setCode] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const action = useActionUnique();

  const soumettre = (e: FormEvent) => {
    e.preventDefault();
    void action.executer(async () => {
      if (code.trim() === '') return setErreur('Saisissez le code de secours.');
      setErreur(null);
      try {
        await remettreCompteAZero(code.trim());
        setCode('');
        toast.succes('Compte en ligne remis à zéro');
        onFermer();
      } catch (cause) {
        setErreur(messageErreurSynchro(cause));
      }
    });
  };

  return (
    <form onSubmit={soumettre} noValidate className="flex flex-col gap-5">
      <p className="rounded-champ bg-critique-fond px-3 py-2 font-semibold text-critique">
        Toutes les données en ligne seront effacées et la synchronisation sera désactivée sur cet appareil. Les données restent sur cet appareil.
      </p>
      <ChampTexte
        libelle="Code de secours"
        type="password"
        autoComplete="off"
        spellCheck={false}
        name="code-secours-remise-a-zero"
        value={code}
        onChange={(e) => setCode(e.target.value)}
      />
      <MessageErreur message={erreur} />
      <div className="flex flex-wrap justify-end gap-2 border-t border-trait pt-4">
        <Bouton onClick={onFermer} disabled={action.enCours}>
          Annuler
        </Bouton>
        <Bouton type="submit" variante="danger" chargement={action.enCours}>
          Remettre le compte en ligne à zéro
        </Bouton>
      </div>
    </form>
  );
}

export function DialogueRemiseAZero({ ouvert, onFermer }: ProprietesDialogueSimple) {
  return (
    <Dialogue ouvert={ouvert} onFermer={onFermer} titre="Remettre le compte en ligne à zéro" taille="large">
      {ouvert ? <FormulaireRemiseAZero onFermer={onFermer} /> : null}
    </Dialogue>
  );
}

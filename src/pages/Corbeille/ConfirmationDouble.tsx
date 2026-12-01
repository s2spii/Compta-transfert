/**
 * Double confirmation d'une action irréversible : un premier dialogue explique, un second demande
 * une dernière fois avant d'agir.
 */
import { useRef, useState, type ReactNode } from 'react';
import { ConfirmerDialogue } from '@/ui/Dialogue';

interface Proprietes {
  ouvert: boolean;
  onFermer: () => void;
  titre: string;
  message: ReactNode;
  libelleConfirmer: string;
  /** Texte de la seconde étape. */
  derniereChance: ReactNode;
  onConfirmer: () => void | Promise<void>;
}

export function ConfirmationDouble({ ouvert, onFermer, titre, message, libelleConfirmer, derniereChance, onConfirmer }: Proprietes) {
  const [etape, setEtape] = useState<1 | 2>(1);
  const [ouvertConnu, setOuvertConnu] = useState(ouvert);
  const versEtape2 = useRef(false);

  // Chaque ouverture repart de la première étape.
  if (ouvert !== ouvertConnu) {
    setOuvertConnu(ouvert);
    if (ouvert) setEtape(1);
  }

  return (
    <>
      <ConfirmerDialogue
        ouvert={ouvert && etape === 1}
        onFermer={() => {
          // La fermeture qui suit « Continuer » ouvre la seconde étape au lieu de tout fermer.
          if (versEtape2.current) {
            versEtape2.current = false;
            setEtape(2);
          } else onFermer();
        }}
        titre={titre}
        message={message}
        libelleConfirmer="Continuer"
        libelleAnnuler="Annuler"
        onConfirmer={() => {
          versEtape2.current = true;
        }}
      />
      <ConfirmerDialogue
        ouvert={ouvert && etape === 2}
        onFermer={onFermer}
        titre="Dernière confirmation"
        message={derniereChance}
        libelleConfirmer={libelleConfirmer}
        libelleAnnuler="Annuler"
        onConfirmer={onConfirmer}
      />
    </>
  );
}

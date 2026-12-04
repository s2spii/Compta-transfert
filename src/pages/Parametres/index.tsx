/**
 * Paramètres (D-06, D-11, D-12) : poste, règles de calcul, alertes, sécurité, sauvegardes,
 * stockage, démonstration, à propos. Toute modification passe par `mettreAJourParametres`
 * (audit) ou par les modules sécurité / sauvegarde.
 */
import { useCallback, useState } from 'react';
import { useParametres } from '@/donnees/hooks';
import { DialogueQuitter } from '@/ui/DialogueQuitter';
import { Squelette } from '@/ui/Etats';
import { EnTetePage } from '@/ui/Navigation';
import { SECTIONS, type IdSection, type SignalerModification } from './commun';
import { SectionAlertes } from './SectionAlertes';
import { SectionCalcul } from './SectionCalcul';
import { SectionGeneral } from './SectionGeneral';
import { SectionSauvegarde } from './SectionSauvegarde';
import { SectionSecurite } from './SectionSecurite';
import { SectionSynchronisation } from './SectionSynchronisation';
import { SectionAPropos, SectionDemo, SectionStockage } from './SectionsInfos';

function Sommaire() {
  return (
    <nav aria-label="Sections des paramètres" className="-mx-4 overflow-x-auto px-4 pc:sticky pc:top-20 pc:mx-0 pc:self-start pc:overflow-visible pc:px-0">
      <ul className="flex gap-2 pc:flex-col pc:gap-0.5 pc:border-l-2 pc:border-trait">
        {SECTIONS.map((s) => (
          <li key={s.id} className="shrink-0">
            <a
              href={`#${s.id}`}
              className="flex min-h-11 items-center whitespace-nowrap rounded-full border border-trait bg-surface px-4 font-semibold text-encre-douce hover:text-encre pc:-ml-0.5 pc:rounded-none pc:border-0 pc:border-l-2 pc:border-transparent pc:bg-transparent pc:px-4 pc:hover:border-trait-fort"
            >
              {s.libelle}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export default function PageParametres() {
  const parametres = useParametres();
  const [modifiees, setModifiees] = useState<ReadonlySet<IdSection>>(() => new Set());
  const signaler = useCallback<SignalerModification>((id, modifie) => {
    setModifiees((precedent) => {
      if (precedent.has(id) === modifie) return precedent;
      const suivant = new Set(precedent);
      if (modifie) suivant.add(id);
      else suivant.delete(id);
      return suivant;
    });
  }, []);

  return (
    <>
      <EnTetePage titre="Paramètres" description="Réglages de ce poste : calcul des balances, alertes, sécurité et sauvegardes." />
      {parametres === undefined ? (
        <Squelette lignes={8} libelle="Chargement des paramètres…" />
      ) : (
        <div className="grid gap-5 pc:grid-cols-[12rem_minmax(0,1fr)] pc:gap-8">
          <Sommaire />
          <div className="flex min-w-0 flex-col gap-5">
            <SectionGeneral parametres={parametres} signaler={signaler} />
            <SectionCalcul parametres={parametres} signaler={signaler} />
            <SectionAlertes parametres={parametres} signaler={signaler} />
            <SectionSecurite parametres={parametres} />
            <SectionSauvegarde parametres={parametres} />
            <SectionSynchronisation />
            <SectionStockage />
            <SectionDemo />
            <SectionAPropos />
          </div>
        </div>
      )}
      <DialogueQuitter
        modifie={modifiees.size > 0}
        message="Des paramètres ont été modifiés sans être enregistrés. Quitter la page les abandonnera."
      />
    </>
  );
}

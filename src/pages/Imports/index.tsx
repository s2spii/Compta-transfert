/**
 * Imports CSV (`/imports`) : assistant d'import (onglet par défaut) et historique des lots
 * (`?onglet=historique`, rapport d'un lot avec `&lot=<id>`).
 */
import { useSearchParams } from 'react-router';
import { chemins } from '@/chemins';
import { useLotsImport } from '@/donnees/hooks';
import { LienBouton } from '@/ui/Bouton';
import { IconeParametres } from '@/ui/icones';
import { EnTetePage, Onglets } from '@/ui/Navigation';
import { AssistantImport } from './assistant/AssistantImport';
import { HistoriqueImports } from './lots/HistoriqueImports';

type IdOnglet = 'importer' | 'historique';

export default function PageImports() {
  const [params, setParams] = useSearchParams();
  const lots = useLotsImport();
  const actif: IdOnglet = params.get('onglet') === 'historique' ? 'historique' : 'importer';
  const aller = (id: IdOnglet) => setParams(id === 'importer' ? new URLSearchParams() : new URLSearchParams({ onglet: id }));
  const enAttente = (lots ?? []).filter((l) => l.statut === 'brouillon').length;

  return (
    <>
      <EnTetePage
        titre="Imports CSV"
        description="Importez le relevé d’un opérateur : chaque ligne est contrôlée, puis enregistrée en brouillon jusqu’à votre validation."
        actions={
          <LienBouton to={chemins.profilsImport} icone={<IconeParametres />}>
            Profils d’import
          </LienBouton>
        }
      />
      <Onglets<IdOnglet>
        libelle="Imports"
        actif={actif}
        onChange={aller}
        onglets={[
          { id: 'importer', libelle: 'Nouvel import' },
          { id: 'historique', libelle: enAttente > 0 ? 'Historique (à valider)' : 'Historique', ...(lots ? { compteur: lots.length } : {}) },
        ]}
      >
        {/* L'assistant reste monté (masqué) pendant la consultation de l'historique : un import en cours n'est pas perdu. */}
        <div hidden={actif !== 'importer'}>
          <AssistantImport onVoirHistorique={() => aller('historique')} />
        </div>
        {actif === 'historique' ? <HistoriqueImports onNouvelImport={() => aller('importer')} /> : null}
      </Onglets>
    </>
  );
}

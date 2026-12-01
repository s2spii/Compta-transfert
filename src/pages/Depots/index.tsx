/**
 * Dépôts en banque (`/depots`) : liste filtrable et comparaison avec les mouvements attendus.
 */
import { useSearchParams } from 'react-router';
import { chemins } from '@/chemins';
import { LienBouton } from '@/ui/Bouton';
import { IconePlus } from '@/ui/icones';
import { EnTetePage, Onglets } from '@/ui/Navigation';
import { ComparaisonDepots } from './ComparaisonDepots';
import { ListeDepots } from './ListeDepots';

type IdOnglet = 'liste' | 'comparaison';

export default function PageDepots() {
  const [params, setParams] = useSearchParams();
  const actif: IdOnglet = params.get('onglet') === 'comparaison' ? 'comparaison' : 'liste';
  return (
    <>
      <EnTetePage
        titre="Dépôts en banque"
        description="L’argent déposé à la banque, et ce qu’il reste à déposer selon vos envois et réceptions."
        actions={
          <LienBouton to={chemins.nouveauDepot} variante="principal" icone={<IconePlus />}>
            Nouveau dépôt
          </LienBouton>
        }
      />
      <Onglets<IdOnglet>
        libelle="Affichage des dépôts"
        actif={actif}
        onChange={(id) => setParams(id === 'liste' ? new URLSearchParams() : new URLSearchParams({ onglet: id }))}
        onglets={[
          { id: 'liste', libelle: 'Liste des dépôts' },
          { id: 'comparaison', libelle: 'Comparaison aux attendus' },
        ]}
      >
        {actif === 'liste' ? <ListeDepots /> : <ComparaisonDepots />}
      </Onglets>
    </>
  );
}

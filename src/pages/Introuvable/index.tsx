/**
 * Page 404.
 */
import { chemins } from '@/chemins';
import { LienBouton } from '@/ui/Bouton';
import { EtatVide } from '@/ui/Etats';
import { EnTetePage } from '@/ui/Navigation';

export default function PageIntrouvable() {
  return (
    <>
      <EnTetePage titre="Page introuvable" />
      <EtatVide
        titre="Cette adresse ne correspond à aucune page"
        message="Le lien est peut-être incomplet, ou l’élément a été supprimé définitivement."
        action={
          <LienBouton to={chemins.accueil} variante="principal">
            Retour à l’accueil
          </LienBouton>
        }
      />
    </>
  );
}

/**
 * Journée — squelette du lot 1, à remplacer par l'agent du lot 2 (export par défaut obligatoire).
 * Routes : `/journee` (aujourd'hui) et `/journee/:jour` (`YYYY-MM-DD`).
 */
import { useParams } from 'react-router';
import { PageEnConstruction } from '@/coquille/PageEnConstruction';
import { aujourdhui, estJourValide, formaterJour } from '@/domaine/dates';

export default function PageJournee() {
  const { jour: parametre } = useParams();
  const jour = parametre && estJourValide(parametre) ? parametre : aujourdhui();
  return <PageEnConstruction titre="Journée" description={`Récapitulatif et clôture du ${formaterJour(jour, 'complet')}.`} />;
}

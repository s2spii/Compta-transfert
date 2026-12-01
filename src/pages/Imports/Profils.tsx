/**
 * Profils d'import (`/imports/profils`) : liste, création, modification, duplication, suppression,
 * export et import JSON. Les modèles livrés sont en lecture seule mais duplicables.
 */
import { useId, useState, type ReactNode } from 'react';
import { chemins } from '@/chemins';
import { LIBELLES_OPERATEUR } from '@/domaine/operateurs';
import { CHAMPS_IMPORT, type ProfilImport } from '@/domaine/types';
import { journaliserExport } from '@/donnees/audit';
import { messageErreur } from '@/donnees/erreurs';
import { creerProfil, supprimerProfil, type DonneesProfil } from '@/donnees/profilsImport';
import { telechargerBlob } from '@/export/telechargement';
import { formatDateLisible } from '@/import-csv/dates';
import { LIBELLES_SEPARATEUR } from '@/import-csv/lecture/separateur';
import { LIBELLES_CHAMPS_IMPORT } from '@/import-csv/libelles';
import { exporterProfilJson, lireProfilJson, nomFichierProfil } from '@/import-csv/profils/json';
import { donneesPourDuplication, profilVide } from '@/import-csv/profils/registre';
import { Badge, BadgeOperateur } from '@/ui/Badge';
import { Bouton, classesBouton } from '@/ui/Bouton';
import { Carte } from '@/ui/Carte';
import { ConfirmerDialogue } from '@/ui/Dialogue';
import { EtatVide, Squelette } from '@/ui/Etats';
import { IconePlus, IconeTelecharger } from '@/ui/icones';
import { EnTetePage } from '@/ui/Navigation';
import { useActionUnique } from '@/ui/actionUnique';
import { useToast } from '@/ui/Toasts';
import { useProfilsDisponibles } from './hooks';
import { EditeurProfil, type ProprietesEditeurProfil } from './profils/EditeurProfil';

export default function PageProfilsImport() {
  const profils = useProfilsDisponibles();
  const toast = useToast();
  const idImport = useId();
  const [edition, setEdition] = useState<ProprietesEditeurProfil['cible']>(null);
  const [aSupprimer, setASupprimer] = useState<ProfilImport | null>(null);
  // Revue K (défaut n° 2) : duplication, export et import un à la fois (verrou synchrone, double clic).
  const action = useActionUnique();

  const noms = (profils ?? []).map((p) => p.nom);
  const nomLibre = (nom: string) => {
    let candidat = nom;
    for (let i = 2; noms.some((n) => n.toLocaleLowerCase('fr') === candidat.toLocaleLowerCase('fr')); i++) candidat = `${nom} (${i})`;
    return candidat;
  };

  const dupliquer = (profil: ProfilImport) =>
    action.executer(async () => {
      try {
        const copie = await creerProfil(donneesPourDuplication(profil, noms));
        toast.succes(`Profil dupliqué : « ${copie.nom} »`, { action: { libelle: 'Modifier', onClick: () => setEdition({ mode: 'modification', profil: copie }) } });
      } catch (e) {
        toast.erreur(messageErreur(e));
      }
    });

  const exporter = (profil: ProfilImport) =>
    action.executer(async () => {
      try {
        telechargerBlob(new Blob([exporterProfilJson(profil)], { type: 'application/json' }), nomFichierProfil(profil));
        await journaliserExport({ format: 'json', objet: `profil d’import « ${profil.nom} »`, nombreLignes: 1 });
        toast.succes('Profil exporté');
      } catch (e) {
        toast.erreur(messageErreur(e));
      }
    });

  const importer = (fichier: File) =>
    action.executer(async () => {
      try {
        const lu = lireProfilJson(await fichier.text());
        if (!lu.ok) {
          toast.erreur(`Profil invalide : ${lu.erreurs.slice(0, 3).join(' ; ')}`, { duree: 0 });
          return;
        }
        const donnees: DonneesProfil = { ...lu.donnees, nom: nomLibre(lu.donnees.nom) };
        const profil = await creerProfil(donnees);
        toast.succes(`Profil importé : « ${profil.nom} »`);
      } catch (e) {
        toast.erreur(messageErreur(e));
      }
    });

  const propres = (profils ?? []).filter((p) => !p.predefini);
  const livres = (profils ?? []).filter((p) => p.predefini);

  return (
    <>
      <EnTetePage
        titre="Profils d’import"
        description="Un profil décrit le format d’un fichier d’opérateur : colonnes, dates, montants. Il est reconnu automatiquement à l’import."
        retour={{ vers: chemins.imports, libelle: 'Imports CSV' }}
        actions={
          <>
            <label className={`${classesBouton()} cursor-pointer has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-bic`} htmlFor={idImport}>
              Importer un profil (JSON)
              <input
                id={idImport}
                type="file"
                accept=".json,application/json"
                className="sr-only"
                onChange={(e) => {
                  const fichier = e.target.files?.[0];
                  e.target.value = '';
                  if (fichier) void importer(fichier);
                }}
              />
            </label>
            <Bouton variante="principal" icone={<IconePlus />} onClick={() => setEdition({ mode: 'creation', donnees: profilVide() })}>
              Nouveau profil
            </Bouton>
          </>
        }
      />

      {!profils ? (
        <Squelette lignes={5} libelle="Chargement des profils…" />
      ) : (
        <div className="flex flex-col gap-8">
          <section aria-labelledby="titre-profils-propres" className="flex flex-col gap-3">
            <h2 id="titre-profils-propres" className="text-xl font-bold">
              Vos profils
            </h2>
            {propres.length === 0 ? (
              <EtatVide
                titre="Aucun profil enregistré"
                message="Lors d’un import, réglez les colonnes puis choisissez « Enregistrer comme profil » : le format sera reconnu la fois suivante. Vous pouvez aussi dupliquer un modèle livré."
              />
            ) : (
              <ul className="grid grid-cols-1 gap-3 pc:grid-cols-2">
                {propres.map((p) => (
                  <li key={p.id}>
                    <CarteProfil
                      profil={p}
                      actions={
                        <>
                          <Bouton variante="principal" onClick={() => setEdition({ mode: 'modification', profil: p })}>
                            Modifier
                          </Bouton>
                          <Bouton onClick={() => void dupliquer(p)}>Dupliquer</Bouton>
                          <Bouton variante="discret" icone={<IconeTelecharger />} onClick={() => void exporter(p)}>
                            Exporter
                          </Bouton>
                          <Bouton variante="discret" className="text-critique" onClick={() => setASupprimer(p)}>
                            Supprimer
                          </Bouton>
                        </>
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="titre-profils-livres" className="flex flex-col gap-3">
            <h2 id="titre-profils-livres" className="text-xl font-bold">
              Modèles livrés
            </h2>
            <p className="max-w-prose text-encre-douce">
              Les formats réels des opérateurs ne sont pas encore connus : ces modèles sont des hypothèses, en lecture seule. Dupliquez-en un pour l’adapter à vos
              fichiers.
            </p>
            <ul className="grid grid-cols-1 gap-3 pc:grid-cols-2">
              {livres.map((p) => (
                <li key={p.id}>
                  <CarteProfil
                    profil={p}
                    actions={
                      <>
                        <Bouton onClick={() => void dupliquer(p)}>Dupliquer pour l’adapter</Bouton>
                        <Bouton variante="discret" icone={<IconeTelecharger />} onClick={() => void exporter(p)}>
                          Exporter
                        </Bouton>
                      </>
                    }
                  />
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}

      <EditeurProfil cible={edition} onFermer={() => setEdition(null)} />
      <ConfirmerDialogue
        ouvert={aSupprimer !== null}
        onFermer={() => setASupprimer(null)}
        titre={`Supprimer le profil « ${aSupprimer?.nom ?? ''} » ?`}
        message="Les imports déjà faits ne sont pas touchés ; seul le réglage disparaît. Cette suppression est tracée dans le journal."
        libelleConfirmer="Supprimer le profil"
        onConfirmer={async () => {
          if (!aSupprimer) return;
          await supprimerProfil(aSupprimer.id);
          toast.succes('Profil supprimé');
        }}
      />
    </>
  );
}

function CarteProfil({ profil, actions }: { profil: ProfilImport; actions: ReactNode }) {
  const colonnes = CHAMPS_IMPORT.filter((c) => profil.mapping[c] !== undefined);
  return (
    <Carte
      as="article"
      niveauTitre={3}
      titre={profil.nom}
      actions={profil.predefini ? <Badge ton={profil.operateur ? 'attention' : 'neutre'}>{profil.operateur ? 'Hypothèse' : 'Modèle livré'}</Badge> : undefined}
      className="h-full"
    >
      <div className="flex h-full flex-col gap-3">
        {profil.description ? <p className="text-encre-douce">{profil.description}</p> : null}
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-encre-douce">Opérateur</dt>
          <dd>{profil.operateur ? <BadgeOperateur operateur={profil.operateur} format="long" /> : 'Lu dans une colonne'}</dd>
          <dt className="text-encre-douce">Lecture</dt>
          <dd>
            {profil.separateur === 'auto' ? 'Séparateur automatique' : LIBELLES_SEPARATEUR[profil.separateur]}, {profil.aEntete ? 'avec titres de colonnes' : 'sans titres'}
            {profil.lignesAIgnorer > 0 ? `, ${profil.lignesAIgnorer} ligne${profil.lignesAIgnorer > 1 ? 's' : ''} ignorée${profil.lignesAIgnorer > 1 ? 's' : ''}` : ''}
          </dd>
          <dt className="text-encre-douce">Dates</dt>
          <dd className="chiffres">{formatDateLisible(profil.formatDate)}</dd>
          <dt className="text-encre-douce">Colonnes</dt>
          <dd>
            {colonnes.length > 0 ? (
              <ul className="flex flex-col">
                {colonnes.map((c) => (
                  <li key={c}>
                    {LIBELLES_CHAMPS_IMPORT[c].replace(/ \(.*\)$/, '')} : <span className="text-encre-douce">{typeof profil.mapping[c] === 'number' ? `colonne n° ${Number(profil.mapping[c]) + 1}` : `« ${String(profil.mapping[c])} »`}</span>
                  </li>
                ))}
              </ul>
            ) : (
              'Proposées automatiquement'
            )}
          </dd>
          {profil.operateur === null && profil.valeursOperateur ? (
            <>
              <dt className="text-encre-douce">Opérateurs</dt>
              <dd>
                {Object.entries(profil.valeursOperateur)
                  .map(([op, v]) => `${LIBELLES_OPERATEUR[op as keyof typeof LIBELLES_OPERATEUR]} : ${v.join(', ')}`)
                  .join(' ; ')}
              </dd>
            </>
          ) : null}
        </dl>
        <div className="mt-auto flex flex-wrap gap-2 pt-1">{actions}</div>
      </div>
    </Carte>
  );
}

/**
 * Icônes SVG inline (trait 2 px, 24 × 24), décoratives par défaut (`aria-hidden`).
 * Toujours accompagner d'un libellé texte ou d'un `aria-label` sur le bouton parent.
 */
import type { SVGProps } from 'react';

export type ProprietesIcone = SVGProps<SVGSVGElement> & { taille?: number };

function Icone({ taille = 20, children, ...props }: ProprietesIcone) {
  return (
    <svg
      width={taille}
      height={taille}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

export const IconeAccueil = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="M3 10.5 12 3l9 7.5" />
    <path d="M5 9.5V21h14V9.5" />
    <path d="M10 21v-6h4v6" />
  </Icone>
);

export const IconeJournee = (p: ProprietesIcone) => (
  <Icone {...p}>
    <rect x="3" y="4.5" width="18" height="16.5" rx="2" />
    <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
    <path d="M7.5 14h3M7.5 17.5h6" />
  </Icone>
);

export const IconePlus = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="M12 5v14M5 12h14" />
  </Icone>
);

export const IconeBalance = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="M12 3v18M5 21h14" />
    <path d="M4 7h16" />
    <path d="M7 7 4 14a3 3 0 0 0 6 0L7 7ZM17 7l-3 7a3 3 0 0 0 6 0l-3-7Z" />
  </Icone>
);

export const IconeMenu = (p: ProprietesIcone) => (
  <Icone {...p}>
    <circle cx="5" cy="12" r="1.3" />
    <circle cx="12" cy="12" r="1.3" />
    <circle cx="19" cy="12" r="1.3" />
  </Icone>
);

export const IconeOperations = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="M7 4h13M7 10h13M7 16h13" />
    <path d="M3.5 4h.01M3.5 10h.01M3.5 16h.01" />
    <path d="M7 21h9" />
  </Icone>
);

export const IconeDepot = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="M3 9.5 12 4l9 5.5" />
    <path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8" />
    <path d="M3 21h18" />
  </Icone>
);

export const IconeImport = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="M12 3v12M7 10l5 5 5-5" />
    <path d="M4 17v3h16v-3" />
  </Icone>
);

export const IconeRecherche = (p: ProprietesIcone) => (
  <Icone {...p}>
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="m20 20-4.8-4.8" />
  </Icone>
);

export const IconeAudit = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
    <path d="M3 3.5V8h4.5" />
    <path d="M12 7.5V12l3 2" />
  </Icone>
);

export const IconeCorbeille = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="M4 6.5h16M9.5 6.5V4h5v2.5" />
    <path d="M6 6.5 7 21h10l1-14.5" />
    <path d="M10 11v6M14 11v6" />
  </Icone>
);

export const IconeParametres = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
    <circle cx="16" cy="6" r="2" />
    <circle cx="10" cy="12" r="2" />
    <circle cx="18" cy="18" r="2" />
  </Icone>
);

export const IconeFermer = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Icone>
);

export const IconeChevronGauche = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="m15 5-7 7 7 7" />
  </Icone>
);

export const IconeChevronDroite = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="m9 5 7 7-7 7" />
  </Icone>
);

export const IconeAlerte = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="M12 3.5 2.5 20h19L12 3.5Z" />
    <path d="M12 10v4.5M12 17.5h.01" />
  </Icone>
);

export const IconeInfo = (p: ProprietesIcone) => (
  <Icone {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5.5M12 7.5h.01" />
  </Icone>
);

export const IconeValide = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="m4.5 12.5 5 5 10-11" />
  </Icone>
);

export const IconeFiltre = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="M3.5 5h17l-6.5 8v6l-4-2v-4L3.5 5Z" />
  </Icone>
);

export const IconeTelecharger = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" />
    <path d="M5 20h14" />
  </Icone>
);

export const IconeSynchro = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4" />
    <path d="M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4" />
  </Icone>
);

export const IconeEnLigne = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.5 16a5 5 0 0 1 7 0" />
    <path d="M12 19.5h.01" />
  </Icone>
);

export const IconeHorsLigne = (p: ProprietesIcone) => (
  <Icone {...p}>
    <path d="M3 3l18 18" />
    <path d="M8.5 16a5 5 0 0 1 7 0M5.5 12.5a9.5 9.5 0 0 1 4.3-2.3M2.5 9a14 14 0 0 1 4.6-2.9M14.6 10.3a9.5 9.5 0 0 1 3.9 2.2M11 5.1A14 14 0 0 1 21.5 9" />
    <path d="M12 19.5h.01" />
  </Icone>
);

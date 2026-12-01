/**
 * Icônes propres au module sécurité (même style que `ui/icones.tsx` : trait 2, décoratives).
 */
import type { ProprietesIcone } from '@/ui/icones';

function Svg({ taille = 20, children, ...props }: ProprietesIcone) {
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

export const IconeCadenas = (p: ProprietesIcone) => (
  <Svg {...p}>
    <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
    <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
    <path d="M12 14.5v2.5" />
  </Svg>
);

export const IconeEffacer = (p: ProprietesIcone) => (
  <Svg {...p}>
    <path d="M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7 6-7Z" />
    <path d="m12.5 9.5 5 5M17.5 9.5l-5 5" />
  </Svg>
);

export const IconeValider = (p: ProprietesIcone) => (
  <Svg {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Svg>
);

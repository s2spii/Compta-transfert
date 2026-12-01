/**
 * Typographie française des textes passés aux composants (voir `typographie` du domaine) : seules
 * les chaînes sont traitées, les éléments React sont rendus tels quels.
 */
import type { ReactNode } from 'react';
import { typographie } from '@/domaine/texte';

export function typo<T extends ReactNode>(contenu: T): T | string {
  return typeof contenu === 'string' ? typographie(contenu) : contenu;
}

/**
 * Texte avec mise en évidence du terme recherché (balises `<mark>`, jamais de HTML injecté).
 */
import { decouperSurlignage } from './recherche';

export function Surlignage({ texte, terme }: { texte: string; terme: string }) {
  return (
    <>
      {decouperSurlignage(texte, terme).map((m, i) =>
        m.trouve ? (
          <mark key={i} className="rounded-sm bg-attention-fond px-0.5 font-semibold text-encre">
            {m.texte}
          </mark>
        ) : (
          <span key={i}>{m.texte}</span>
        ),
      )}
    </>
  );
}

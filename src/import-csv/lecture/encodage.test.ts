import { describe, expect, it } from 'vitest';
import { decoderOctets } from './encodage';

const octets = (...valeurs: number[]) => new Uint8Array(valeurs);
const utf8 = (texte: string) => new TextEncoder().encode(texte);

/** Encode en windows-1252 les caractères utilisés dans les tests. */
function cp1252(texte: string): Uint8Array {
  const table: Record<string, number> = { é: 0xe9, è: 0xe8, à: 0xe0, ç: 0xe7, ô: 0xf4, '€': 0x80, É: 0xc9 };
  return new Uint8Array([...texte].map((c) => table[c] ?? c.charCodeAt(0)));
}

function utf16(texte: string, boutisme: 'le' | 'be', bom = true): Uint8Array {
  const resultat: number[] = bom ? (boutisme === 'le' ? [0xff, 0xfe] : [0xfe, 0xff]) : [];
  for (const c of texte) {
    const code = c.charCodeAt(0);
    if (boutisme === 'le') resultat.push(code & 0xff, code >> 8);
    else resultat.push(code >> 8, code & 0xff);
  }
  return new Uint8Array(resultat);
}

describe('decoderOctets — détection automatique', () => {
  it('reconnaît le BOM UTF-8, le retire et annonce une confiance haute', () => {
    const r = decoderOctets(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('Date;Montant\nété;12')]));
    expect(r).toMatchObject({ encodage: 'utf-8', confiance: 'haute', source: 'bom', bom: true });
    expect(r.texte).toBe('Date;Montant\nété;12');
  });

  it('reconnaît le BOM UTF-16 LE', () => {
    const r = decoderOctets(utf16('Référence;Montant', 'le'));
    expect(r).toMatchObject({ encodage: 'utf-16le', source: 'bom', confiance: 'haute' });
    expect(r.texte).toBe('Référence;Montant');
  });

  it('reconnaît le BOM UTF-16 BE', () => {
    const r = decoderOctets(utf16('Référence;Montant', 'be'));
    expect(r).toMatchObject({ encodage: 'utf-16be', source: 'bom' });
    expect(r.texte).toBe('Référence;Montant');
  });

  it('détecte de l’UTF-16 LE sans BOM (octets nuls en position impaire)', () => {
    const r = decoderOctets(utf16('Date;Montant\n01/12/2026;12,50', 'le', false));
    expect(r).toMatchObject({ encodage: 'utf-16le', source: 'detection', confiance: 'moyenne' });
    expect(r.texte).toBe('Date;Montant\n01/12/2026;12,50');
  });

  it('retient l’UTF-8 quand le décodage strict réussit avec des caractères accentués', () => {
    const r = decoderOctets(utf8('Opérateur;Montant\nWU;12,50 €'));
    expect(r).toMatchObject({ encodage: 'utf-8', confiance: 'haute', source: 'detection', bom: false, caracteresIllisibles: 0 });
    expect(r.texte).toBe('Opérateur;Montant\nWU;12,50 €');
  });

  it('un fichier purement ASCII est lu en UTF-8 avec une confiance haute', () => {
    expect(decoderOctets(utf8('a;b\n1;2'))).toMatchObject({ encodage: 'utf-8', confiance: 'haute' });
  });

  it('se replie sur windows-1252 si l’UTF-8 strict échoue (accents et euro lisibles)', () => {
    const r = decoderOctets(cp1252('Opération;Montant\nRéception;12,50 €'));
    expect(r).toMatchObject({ encodage: 'windows-1252', confiance: 'moyenne', source: 'detection' });
    expect(r.texte).toBe('Opération;Montant\nRéception;12,50 €');
  });

  it('un fichier vide donne un texte vide', () => {
    expect(decoderOctets(new Uint8Array())).toMatchObject({ texte: '', encodage: 'utf-8' });
  });
});

describe('decoderOctets — choix forcé', () => {
  it('applique l’encodage choisi même si la détection dirait autre chose', () => {
    const r = decoderOctets(cp1252('Opération'), 'utf-8');
    expect(r).toMatchObject({ encodage: 'utf-8', source: 'force' });
    expect(r.caracteresIllisibles).toBe(1);
    expect(r.texte).toBe('Op\ufffdration');
  });

  it('lit l’ISO-8859-1 demandé', () => {
    const r = decoderOctets(octets(0x63, 0x61, 0x66, 0xe9), 'iso-8859-1');
    expect(r).toMatchObject({ encodage: 'iso-8859-1', source: 'force', texte: 'café' });
  });

  it('retire le BOM même avec un encodage forcé', () => {
    const r = decoderOctets(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('a;b')]), 'utf-8');
    expect(r.texte).toBe('a;b');
  });

  it('« auto » équivaut à la détection', () => {
    expect(decoderOctets(cp1252('é'), 'auto').encodage).toBe('windows-1252');
  });

  it('accepte un ArrayBuffer', () => {
    expect(decoderOctets(utf8("ok").buffer).texte).toBe('ok');
  });
});

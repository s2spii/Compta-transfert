import { describe, expect, it } from 'vitest';
import { compterChamps, detecterSeparateur, suggererLignesAIgnorer } from './separateur';

describe('compterChamps', () => {
  it('compte les champs en respectant les guillemets', () => {
    expect(compterChamps('a;"b;c";d', ';')).toBe(3);
    expect(compterChamps('"il dit ""bonjour"";"x', ';')).toBe(1);
    expect(compterChamps('', ';')).toBe(1);
  });
});

describe('detecterSeparateur', () => {
  it('détecte le point-virgule malgré les virgules décimales', () => {
    const texte = 'Date;Montant;Frais;Type\n01/12/2026;150,00;4,90;Envoi\n01/12/2026;80,5;3,00;Réception\n';
    expect(detecterSeparateur(texte)).toMatchObject({ separateur: ';', colonnes: 4, confiance: 'haute' });
  });

  it('détecte la virgule (montants avec point décimal, champs entre guillemets)', () => {
    const texte = 'Date,Amount,Client\n2026-12-01,150.00,"Dupont, Jean"\n2026-12-01,80.50,"Martin, Paul"\n';
    expect(detecterSeparateur(texte)).toMatchObject({ separateur: ',', colonnes: 3 });
  });

  it('détecte la tabulation', () => {
    const texte = 'Date\tMontant\tType\n01/12/2026\t150,00\tEnvoi\n02/12/2026\t1 200,00\tEnvoi\n';
    expect(detecterSeparateur(texte)).toMatchObject({ separateur: '\t', colonnes: 3 });
  });

  it('détecte la barre verticale', () => {
    const texte = 'Date|Montant|Type\n01/12/2026|150,00|Envoi\n';
    expect(detecterSeparateur(texte).separateur).toBe('|');
  });

  it('ignore les lignes vides et les lignes à ignorer en tête', () => {
    const texte = 'Relevé agence, décembre\nExporté le 01/12/2026\n\nDate;Montant\n01/12/2026;150,00\n\n02/12/2026;80,00\n';
    expect(detecterSeparateur(texte, { lignesAIgnorer: 2 })).toMatchObject({ separateur: ';', colonnes: 2 });
  });

  it('préfère un séparateur cohérent à un séparateur qui donne plus de colonnes mais irrégulières', () => {
    const texte = 'Date;Montant\n01/12/2026;12,50\n01/12/2026;12\n01/12/2026;1,5\n';
    expect(detecterSeparateur(texte).separateur).toBe(';');
  });

  it('gère un champ entre guillemets qui contient un saut de ligne', () => {
    const texte = 'Date;Commentaire;Montant\n01/12/2026;"ligne 1\nligne 2";12,00\n02/12/2026;ok;13,00\n';
    expect(detecterSeparateur(texte)).toMatchObject({ separateur: ';', colonnes: 3 });
  });

  it('une seule colonne : confiance basse et point-virgule par défaut', () => {
    expect(detecterSeparateur('Montant\n12\n13\n')).toMatchObject({ separateur: ';', colonnes: 1, confiance: 'basse' });
  });

  it('un texte vide renvoie le point-virgule avec une confiance basse', () => {
    expect(detecterSeparateur('')).toMatchObject({ separateur: ';', confiance: 'basse' });
  });

  it('respecte un choix forcé', () => {
    expect(detecterSeparateur('a;b,c\n1;2,3', { choix: ',' })).toMatchObject({ separateur: ',', source: 'force', colonnes: 2 });
  });

  it('confiance moyenne si quelques lignes sont irrégulières', () => {
    const lignes = ['a;b;c', ...Array.from({ length: 8 }, () => '1;2;3'), '1;2'];
    expect(detecterSeparateur(lignes.join('\n'))).toMatchObject({ separateur: ';', confiance: 'moyenne' });
  });
});

describe('suggererLignesAIgnorer', () => {
  it('saute les lignes de titre qui précèdent l’en-tête', () => {
    const texte = 'Relevé agence\nPériode : novembre\n\nDate|Montant|Type\n01/12/2026|150,00|Envoi\n02/12/2026|80,00|Envoi\n';
    expect(suggererLignesAIgnorer(texte, '|')).toBe(3);
  });

  it('renvoie 0 quand l’en-tête est en première ligne ou pour une seule colonne', () => {
    expect(suggererLignesAIgnorer('Date;Montant\n01/12/2026;150,00\n', ';')).toBe(0);
    expect(suggererLignesAIgnorer('Montant\n12\n', ';')).toBe(0);
  });
});

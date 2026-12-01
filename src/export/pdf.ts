/**
 * Export PDF d'un tableau (jsPDF + jspdf-autotable), 100 % local.
 *
 * jsPDF (~350 Ko) est chargé par `import()` dynamique : il n'alourdit pas le bundle initial.
 */
import { formaterDateHeure } from '@/domaine/dates';
import { formaterCellule, texteCompatiblePdf, type ColonneExport } from './csv';

export interface OptionsPdfTableau<T> {
  titre: string;
  sousTitre?: string;
  colonnes: readonly ColonneExport<T>[];
  lignes: readonly T[];
  /** Ligne de totaux (une cellule par colonne, `null` pour vide), déjà formatée. */
  totaux?: readonly (string | null)[];
  orientation?: 'portrait' | 'paysage';
  /** Texte de pied de page (défaut : « Compta-Transfert — généré le … »). */
  piedDePage?: string;
}

const ENCRE: [number, number, number] = [26, 34, 51];
const BLEU: [number, number, number] = [29, 63, 174];
const GRIS_LIGNE: [number, number, number] = [244, 246, 250];

function alignementPdf<T>(c: ColonneExport<T>): 'left' | 'right' | 'center' {
  const a = c.alignement ?? (c.type === 'montant' || c.type === 'nombre' ? 'droite' : 'gauche');
  return a === 'droite' ? 'right' : a === 'centre' ? 'center' : 'left';
}

/** Génère un PDF A4 contenant un tableau paginé, avec titre, sous-titre et numéros de page. */
export async function genererPdfTableau<T>(options: OptionsPdfTableau<T>): Promise<Blob> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ orientation: options.orientation === 'paysage' ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
  const largeur = doc.internal.pageSize.getWidth();
  const hauteur = doc.internal.pageSize.getHeight();
  const marge = 12;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(...ENCRE);
  doc.text(texteCompatiblePdf(options.titre), marge, 16);
  let y = 22;
  if (options.sousTitre) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(85, 96, 117);
    doc.text(texteCompatiblePdf(options.sousTitre), marge, y);
    y += 5;
  }

  const styles = options.colonnes.map((c) => ({ halign: alignementPdf(c) }));
  autoTable(doc, {
    startY: y + 2,
    margin: { left: marge, right: marge, bottom: 16 },
    head: [options.colonnes.map((c) => texteCompatiblePdf(c.entete))],
    body: options.lignes.map((l) => options.colonnes.map((c) => formaterCellule(c.valeur(l), c.type, 'pdf'))),
    ...(options.totaux ? { foot: [options.totaux.map((t) => texteCompatiblePdf(t ?? ''))] } : {}),
    styles: { font: 'helvetica', fontSize: 8, cellPadding: 1.6, textColor: ENCRE, lineColor: [217, 222, 232], lineWidth: 0.1 },
    headStyles: { fillColor: BLEU, textColor: [255, 255, 255], fontStyle: 'bold' },
    footStyles: { fillColor: [232, 238, 252], textColor: ENCRE, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: GRIS_LIGNE },
    columnStyles: Object.fromEntries(styles.map((s, i) => [i, s])),
    didParseCell: (data) => {
      const style = styles[data.column.index];
      if (style) data.cell.styles.halign = style.halign;
    },
  });

  const pied = options.piedDePage ?? `Compta-Transfert — généré le ${formaterDateHeure(new Date())}`;
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(85, 96, 117);
    doc.text(texteCompatiblePdf(pied), marge, hauteur - 8);
    doc.text(`Page ${i} / ${pages}`, largeur - marge, hauteur - 8, { align: 'right' });
  }
  return doc.output('blob');
}

import { jsPDF } from 'jspdf';
import { drawLetterheadHeader, drawLetterheadFooter, type LetterheadContext } from '../../../utils/documentLetterhead';
import { formatDay } from '../../../utils/billingDates';
import { formatMoney } from '../../../utils/money';
import { orderSummary, lineAmount, showQty, type PurchaseOrder } from '../../../utils/purchaseOrders';

// The supplier copy is the original order. Keep internal receiving notes,
// delivery quantities and vendor invoices out of the PDF.
export function purchaseOrderPdf(order: PurchaseOrder, projectName: string, branding: LetterheadContext): Blob {
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  doc.setProperties({ title: 'Purchase order ' + order.number });
  const summary = orderSummary(order);
  const left = 36, right = 576;
  let y = 0, bottom = 0;
  const font = (size: number, bold = false, color = '#172635') =>
    doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size).setTextColor(color);
  const page = () => {
    if (y) doc.addPage();
    y = drawLetterheadHeader(doc, branding) + 9;
    bottom = drawLetterheadFooter(doc, branding) - 22;
    font(19, true).text('Purchase order', left, y);
    font(12, true).text(order.number, right, y, { align: 'right', maxWidth: 330 });
    y += 25;
  };
  const tableHead = () => {
    doc.setFillColor('#213444').rect(left, y, right - left, 24, 'F');
    font(9, true, '#ffffff');
    doc.text('MATERIAL', 44, y + 16);
    doc.text('QTY', 313, y + 16, { align: 'right' });
    doc.text('UNIT', 325, y + 16);
    doc.text('UNIT PRICE', 462, y + 16, { align: 'right' });
    doc.text('AMOUNT', 568, y + 16, { align: 'right' });
    y += 24;
  };
  const fit = (height: number, table = false) => {
    if (y + height <= bottom) return;
    page();
    if (table) tableHead();
  };
  page();
  const pair = (a: string, valueA: string, b: string, valueB: string) => {
    font(10);
    const ac = doc.splitTextToSize(valueA || '—', 252) as string[];
    const bc = doc.splitTextToSize(valueB || '—', 252) as string[];
    const height = 31 + Math.max(ac.length, bc.length) * 13;
    fit(height);
    font(8, true, '#526779').text(a, left, y).text(b, 314, y);
    font(10).text(ac, left, y + 15).text(bc, 314, y + 15);
    y += height;
  };
  pair('PROJECT', projectName, 'ORDERED  /  REQUESTED DELIVERY', formatDay(order.orderedOn) + '   /   ' + (order.requiredBy ? formatDay(order.requiredBy) : 'As arranged'));
  pair('SUPPLIER', [order.supplier, order.supplierAddress, order.supplierEmail].filter(Boolean).join('\n'), 'SHIP TO', order.shipTo || projectName);
  for (const [index, line] of order.lines.entries()) {
    font(10);
    const text = doc.splitTextToSize(line.description, 188) as string[];
    const unit = doc.splitTextToSize(line.unit, 52) as string[];
    const height = 14 + 12 * Math.max(text.length, unit.length);
    if (!index) { fit(height + 24); tableHead(); }
    else fit(height, true);
    if (index % 2) doc.setFillColor('#f2f5f8').rect(left, y, right - left, height, 'F');
    font(10).text(text, 44, y + 16).text(unit, 325, y + 16);
    font(9).text(showQty(line.quantityMilli), 313, y + 16, { align: 'right' })
      .text(formatMoney(line.priceCents), 462, y + 16, { align: 'right' });
    font(9, true).text(formatMoney(lineAmount(line)), 568, y + 16, { align: 'right' });
    y += height;
  }
  fit(94);
  doc.setDrawColor(...branding.brandRgb).setLineWidth(1.5).line(left, y, right, y);
  y += 20;
  for (const [label, amount] of [['Materials', summary.subtotal], ['Freight', order.freightCents], ['Tax', order.taxCents], ['Order total', summary.total]] as const) {
    const bold = label === 'Order total';
    font(bold ? 12 : 10, bold).text(label, 345, y).text(formatMoney(amount), 568, y, { align: 'right' });
    y += 18;
  }
  if (order.notes) {
    fit(46);
    font(9, true, '#526779').text('DELIVERY INSTRUCTIONS AND TERMS', left, y + 12);
    y += 28;
    font(10);
    for (const row of doc.splitTextToSize(order.notes, right - left)) {
      fit(13);
      font(10).text(row, left, y);
      y += 13;
    }
  }
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    font(9, false, '#526779').text('Please include ' + order.number + ' on delivery tickets and invoices.', left, bottom + 18);
    doc.text(i + ' / ' + pages, right, bottom + 18, { align: 'right' });
  }
  return doc.output('blob');
}

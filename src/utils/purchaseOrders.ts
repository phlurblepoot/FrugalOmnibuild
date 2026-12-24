// A PO, its material lines and its delivery / invoice history form one versioned
// record. Quantities are thousandths of the unit on each line, money is cents.
export interface MaterialLine {
  id: string;
  description: string;
  unit: string;
  quantityMilli: number;
  priceCents: number;
}

export interface OrderDetails {
  number: string;
  supplier: string;
  supplierEmail: string;
  supplierAddress: string;
  shipTo: string;
  orderedOn: string;
  requiredBy: string;
  notes: string;
  taxCents: number;
  freightCents: number;
  lines: MaterialLine[];
}

export type EntryKind = 'delivery' | 'invoice';
export interface OrderEntry {
  id: string;
  kind: EntryKind;
  reference: string;
  date: string;
  notes: string;
  items: { lineId: string; quantityMilli: number }[];
  // Actual billed amount, including any tax, freight or price differences.
  amountCents: number | null;
  attachments: { id: string; name: string }[];
}

export interface PurchaseOrder extends OrderDetails {
  id: string;
  projectId: string;
  entries: OrderEntry[];
  version: number;
  createdAt: number;
  updatedAt: number;
}

export const lineAmount = (line: MaterialLine) => Math.round(line.quantityMilli * line.priceCents / 1000);
export const showQty = (milli: number) => (milli / 1000).toLocaleString(undefined, { maximumFractionDigits: 3 });

export function orderSummary(order: OrderDetails & { entries?: OrderEntry[] }) {
  const received = new Map<string, number>(), billed = new Map<string, number>();
  let invoiced = 0;
  for (const entry of order.entries ?? []) {
    const totals = entry.kind === 'delivery' ? received : billed;
    if (entry.kind === 'invoice') invoiced += entry.amountCents ?? 0;
    for (const { lineId, quantityMilli } of entry.items) {
      totals.set(lineId, (totals.get(lineId) ?? 0) + quantityMilli);
    }
  }
  const lines = order.lines.map(line => {
    const delivered = received.get(line.id) ?? 0;
    const invoicedQty = billed.get(line.id) ?? 0;
    return { ...line, delivered, invoicedQty, open: Math.max(0, line.quantityMilli - delivered),
      over: delivered > line.quantityMilli || invoicedQty > line.quantityMilli };
  });
  const subtotal = order.lines.reduce((total, line) => total + lineAmount(line), 0);
  const total = subtotal + order.taxCents + order.freightCents;
  const receivedAll = lines.every(line => line.open === 0);
  const billedAll = lines.every(line => line.invoicedQty >= line.quantityMilli);
  const over = lines.some(line => line.over) || invoiced > total;
  const status = over ? 'Over order' : receivedAll && billedAll ? 'Complete' : receivedAll ? 'Delivered'
    : lines.some(line => line.delivered > 0) ? 'Part delivered' : 'Ordered';
  return { lines, subtotal, total, invoiced, receivedAll, billedAll, over, status };
}

import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { orderSummary, type MaterialLine, type OrderDetails, type OrderEntry, type PurchaseOrder } from '../src/utils/purchaseOrders';

type DB = Database.Database;
type Input = Record<string, unknown>;

export class OrderError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
function requireProject(db: DB, id: string) {
  if (!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(id)) throw new OrderError('Project not found.', 404);
}

function object(value: unknown): Input {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new OrderError('Invalid purchase order data.');
  return value as Input;
}
function field(value: unknown, label: string, max: number, required = false) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (required && !s) throw new OrderError(label + ' is required.');
  if (s.length > max) throw new OrderError(label + ' must be ' + max + ' characters or less.');
  return s;
}
function day(value: unknown, label: string, required = false) {
  const s = field(value, label, 10, required);
  if (s && (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !Number.isFinite(Date.parse(s)) ||
    new Date(s).toISOString().slice(0, 10) !== s)) throw new OrderError('Enter a valid ' + label.toLowerCase() + '.');
  return s;
}
function integer(value: unknown, label: string, min = 0) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > 1_000_000_000_000) {
    throw new OrderError('Enter a valid ' + label + '.');
  }
  return value;
}
function distinct(id: string, seen: Set<string>) {
  if (seen.has(id)) throw new OrderError('A material or attachment appears more than once.');
  seen.add(id);
  return id;
}
function details(raw: Input): OrderDetails {
  if (!Array.isArray(raw.lines) || !raw.lines.length || raw.lines.length > 500) {
    throw new OrderError('Add between 1 and 500 material lines.');
  }
  const seen = new Set<string>();
  const lines = raw.lines.map((value): MaterialLine => {
    const r = object(value);
    const quantityMilli = integer(r.quantityMilli, 'quantity greater than zero', 1);
    const priceCents = integer(r.priceCents, 'unit price');
    if (!Number.isSafeInteger(quantityMilli * priceCents)) throw new OrderError('This material line is too large.');
    return {
      id: distinct(field(r.id, 'Line ID', 80, true), seen),
      description: field(r.description, 'Material description', 240, true),
      unit: field(r.unit, 'Unit', 16, true),
      quantityMilli, priceCents,
    };
  });
  const supplierEmail = field(raw.supplierEmail, 'Supplier email', 254);
  if (supplierEmail && !/^[^@\s]+@[^@\s]+$/.test(supplierEmail)) throw new OrderError('Enter a valid supplier email.');
  return {
    number: field(raw.number, 'PO number', 40),
    supplier: field(raw.supplier, 'Supplier', 140, true), supplierEmail,
    supplierAddress: field(raw.supplierAddress, 'Supplier address', 360),
    shipTo: field(raw.shipTo, 'Delivery address', 360),
    orderedOn: day(raw.orderedOn, 'Order date', true),
    requiredBy: day(raw.requiredBy, 'Requested delivery date'),
    taxCents: integer(raw.taxCents ?? 0, 'tax amount'),
    freightCents: integer(raw.freightCents ?? 0, 'freight amount'),
    notes: field(raw.notes, 'Notes', 4000), lines,
  };
}

type Row = Omit<PurchaseOrder, keyof OrderDetails | 'entries'> & { details: string; number: string; entries: string };
const columns = 'id, projectId, number, details, entries, version, createdAt, updatedAt';
function read({ details, entries, ...row }: Row): PurchaseOrder {
  return { ...JSON.parse(details), ...row, entries: JSON.parse(entries) };
}
export function listPurchaseOrders(db: DB, projectId: string) {
  requireProject(db, projectId);
  return (db.prepare(`SELECT ${columns} FROM purchase_orders WHERE projectId = ? ORDER BY updatedAt DESC, seq DESC`)
    .all(projectId) as Row[]).map(read);
}
export function getPurchaseOrder(db: DB, id: string) {
  const row = db.prepare(`SELECT ${columns} FROM purchase_orders WHERE id = ?`).get(id) as Row | undefined;
  if (!row) throw new OrderError('Purchase order not found.', 404);
  return read(row);
}
function current(db: DB, id: string, version: unknown) {
  const po = getPurchaseOrder(db, id);
  if (version !== po.version) throw new OrderError('This order changed elsewhere. Reopen it before saving.', 409);
  return po;
}
function orderNumber(db: DB, projectId: string, value: string, id: string) {
  const taken = db.prepare('SELECT 1 FROM purchase_orders WHERE projectId = ? AND number = ? AND id != ?');
  if (value) {
    if (taken.get(projectId, value, id)) throw new OrderError('This project already has that PO number.', 409);
    return value;
  }
  // Keep automatic numbers moving forward even if the most recent PO was removed.
  const last = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'purchase_orders'").get() as { seq: number } | undefined;
  let next = (last?.seq ?? 0) + 1;
  let number: string;
  do { number = 'PO-' + String(next++).padStart(4, '0'); } while (taken.get(projectId, number, id));
  return number;
}
export function createPurchaseOrder(db: DB, projectId: string, body: Input, userId?: string) {
  return db.transaction(() => {
    requireProject(db, projectId);
    const data = details(body);
    const id = randomUUID(), now = Date.now();
    const { number, ...rest } = data;
    db.prepare(`INSERT INTO purchase_orders (id, projectId, number, details, createdAt, updatedAt, createdByUserId)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, projectId, orderNumber(db, projectId, number, id),
        JSON.stringify(rest), now, now, userId ?? null);
    return getPurchaseOrder(db, id);
  })();
}
export function savePurchaseOrder(db: DB, id: string, body: Input) {
  return db.transaction(() => {
    const order = current(db, id, body.version);
    const { number, ...rest } = details(body);
    const used = new Set(order.entries.flatMap(entry => entry.items.map(item => item.lineId)));
    for (const line of order.lines) {
      if (!used.has(line.id)) continue;
      const next = rest.lines.find(l => l.id === line.id);
      if (!next || next.unit !== line.unit) {
        throw new OrderError('Keep the material and unit for every line already on a ticket or invoice.');
      }
    }
    db.prepare(`UPDATE purchase_orders SET number = ?, details = ?, updatedAt = ?, version = version + 1 WHERE id = ?`)
      .run(orderNumber(db, order.projectId, number || order.number, id), JSON.stringify(rest), Date.now(), id);
    return getPurchaseOrder(db, id);
  })();
}

function entryData(db: DB, order: PurchaseOrder, body: Input, previous?: OrderEntry): OrderEntry {
  const kind = body.kind;
  if (kind !== 'invoice' && kind !== 'delivery') throw new OrderError('Choose a delivery ticket or a supplier invoice.');
  if (previous && previous.kind !== kind) throw new OrderError('The record type cannot change.');
  const reference = field(body.reference, kind === 'invoice' ? 'Invoice number' : 'Ticket number', 80, true);
  if (order.entries.some(e => e.id !== previous?.id && e.kind === kind && e.reference.toLowerCase() === reference.toLowerCase())) {
    throw new OrderError('That reference is already recorded on this order.', 409);
  }
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > order.lines.length) {
    throw new OrderError('Enter at least one material quantity.');
  }
  const seen = new Set<string>();
  const items = body.items.map(value => {
    const item = object(value);
    const lineId = distinct(field(item.lineId, 'Material', 80, true), seen);
    if (!order.lines.some(l => l.id === lineId)) throw new OrderError('This material is not on the order.');
    return { lineId, quantityMilli: integer(item.quantityMilli, 'quantity greater than zero', 1) };
  });
  const files = body.fileIds ?? [];
  if (!Array.isArray(files) || files.length > 30) throw new OrderError('Choose up to 30 photos or PDFs.');
  const seenFiles = new Set<string>();
  const attachments = files.map(value => {
    const id = distinct(field(value, 'File', 120, true), seenFiles);
    const file = db.prepare(`SELECT name, mime FROM files WHERE id = ? AND projectId = ? AND parentFileId IS NULL
      AND sourceType = 'purchase-order' AND sourceId = ? AND kind = 'purchase-order-attachment'`)
      .get(id, order.projectId, order.id) as { name: string | null; mime: string } | undefined;
    if (!file || !(file.mime === 'application/pdf' || file.mime.startsWith('image/'))) {
      throw new OrderError('Choose a photo or PDF uploaded for this order.');
    }
    return { id, name: file.name || 'Attachment' };
  });
  return {
    id: previous?.id ?? randomUUID(), kind, reference, items, attachments,
    date: day(body.date, 'Date', true), notes: field(body.notes, 'Notes', 2000),
    amountCents: kind === 'invoice' ? integer(body.amountCents, 'invoice total') : null,
  };
}

// Only this operation changes ticket and invoice history. A stale order form
// can never erase rows created after it was opened.
export function changeOrderEntry(db: DB, id: string, entryId: string | null, body: Input, remove = false) {
  return db.transaction(() => {
    const order = current(db, id, body.version);
    const previous = order.entries.find(e => e.id === entryId);
    if ((entryId !== null || remove) && !previous) throw new OrderError('Ticket or invoice not found.', 404);
    const entries = order.entries.filter(e => e.id !== entryId);
    if (!remove) entries.unshift(entryData(db, order, body, previous));
    if (!Number.isSafeInteger(orderSummary({ ...order, entries }).invoiced)) throw new OrderError('Invoice total too large.');
    // Removing a link preserves the original in archived Documents.
    for (const file of previous?.attachments ?? []) {
      if (!entries.some(e => e.attachments.some(a => a.id === file.id))) {
        db.prepare('UPDATE files SET archived = 1 WHERE id = ? AND sourceId = ?').run(file.id, id);
      }
    }
    db.prepare('UPDATE purchase_orders SET entries = ?, updatedAt = ?, version = version + 1 WHERE id = ?')
      .run(JSON.stringify(entries), Date.now(), id);
    return getPurchaseOrder(db, id);
  })();
}
export function deletePurchaseOrder(db: DB, id: string, version: unknown) {
  return db.transaction(() => {
    const order = current(db, id, version);
    if (order.entries.length) throw new OrderError('Remove delivery tickets and invoices before deleting this order.', 409);
    db.prepare("UPDATE files SET archived = 1 WHERE sourceType = 'purchase-order' AND sourceId = ? AND projectId = ?")
      .run(id, order.projectId);
    db.prepare('DELETE FROM purchase_orders WHERE id = ?').run(id);
    return order;
  })();
}

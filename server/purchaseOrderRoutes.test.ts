import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type Database from 'better-sqlite3';
import express from 'express';
import request from 'supertest';
import { PDFDocument } from 'pdf-lib';
import { purchaseOrderPdf } from '../src/pages/project/purchasing/purchaseOrderPdf';
import { openDb } from './db';
import { runMigrations } from './migrations';
import { migrations } from './migrationList';
import { registerDataRoutes } from './routes';
import { projectDataSummary, visibleDataSummary } from './projectStore';
import { orderSummary, type PurchaseOrder } from '../src/utils/purchaseOrders';
import type { EntityChangedEvent } from './realtime/changeFeed';

let db: Database.Database, dir: string, app: express.Express;
let events: EntityChangedEvent[];
function buildApp(role: 'admin' | 'user') {
  const a = express();
  a.use(express.json());
  registerDataRoutes(a, {
    db, dataDir: dir, dbFile: path.join(dir, 'app.db'),
    authenticateToken: (req: any, _res, next) => { req.user = { id: 'user1', role }; next(); },
    requireAdmin: (_req, res, next) => { if (role === 'admin') next(); else res.sendStatus(403); },
    broadcastChange: event => events.push(event), verifyToken: () => null,
  });
  return a;
}
const list = '/api/projects/p1/purchase-orders';
const pathFor = (po: PurchaseOrder) => '/api/purchase-orders/' + po.id;
const line = { id: 'l1', description: 'Drywall', quantityMilli: 2500, priceCents: 505, unit: 'sheet' };
const details = { supplier: 'Example Supply', orderedOn: '2026-10-06', taxCents: 25, freightCents: 100, lines: [line] };
const delivery = { kind: 'delivery', date: '2026-10-08', reference: 'T-01', items: [{ lineId: 'l1', quantityMilli: 1000 }] };
const create = async (): Promise<PurchaseOrder> => (await request(app).post(list).send(details).expect(200)).body;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'po-orders-'));
  db = openDb(':memory:');
  runMigrations(db, dir, migrations);
  db.exec("INSERT INTO projects(id, name, createdAt) VALUES ('p1','Test project',1), ('p2','Second project',2)");
  events = [];
  app = buildApp('admin');
});
afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('material purchase orders', () => {
  it('prints branded, paginated supplier copies without internal receiving notes', async () => {
    const po = await create();
    const branding = { brandRgb: [100, 140, 80] as [number, number, number], company: { email: 'buyer@example.com' } };
    const pdf = purchaseOrderPdf({ ...po, entries: [{
      ...delivery, kind: 'delivery', id: 't1', notes: 'Private note', amountCents: null, attachments: [],
    }] }, 'Example project', branding);
    const bytes = await pdf.arrayBuffer();
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    const content = Buffer.from(bytes).toString('latin1');
    for (const text of ['buyer@example.com', 'Example project', 'Drywall', 'Order total', '$13.88']) expect(content).toContain(text);
    expect(content).not.toContain('Private note');
    const large = purchaseOrderPdf({ ...po, lines: Array.from({ length: 90 }, (_, i) =>
      ({ ...line, id: 'line-' + i, description: 'Material ' + i })) }, 'Example project', branding);
    expect((await PDFDocument.load(await large.arrayBuffer())).getPageCount()).toBeGreaterThan(1);
  });
  it('requires an admin for the order, its records and their file uploads', async () => {
    const user = request(buildApp('user'));
    for (const path of [list, '/api/purchase-orders/id']) await user.get(path).expect(403);
    await user.post(list).send(details).expect(403);
    const url = '/api/purchase-orders/id';
    await user.put(url).send(details).expect(403);
    await user.delete(url).expect(403);
    await user.post(url + '/entries').send(delivery).expect(403);
    await user.put(url + '/entries/x').send(delivery).expect(403);
    await user.delete(url + '/entries/x').expect(403);
    await user.post('/api/files/photo?projectId=p1&kind=purchase-order-attachment').type('application/pdf').send(Buffer.from('file')).expect(403);
  });

  it('assigns unique numbers, keeps projects separate and guards project deletion', async () => {
    const po = await create();
    expect(po).toMatchObject({ number: 'PO-0001', supplier: details.supplier, version: 1, entries: [] });
    expect(events.at(-1)).toMatchObject({ type: 'purchaseOrder', action: 'created', projectId: 'p1', id: po.id });
    expect(orderSummary(po)).toMatchObject({ subtotal: 1263, total: 1388, status: 'Ordered' });
    expect(projectDataSummary(db, 'p1')).toEqual({ hasData: true, summary: { purchaseOrders: 1 } });
    expect(visibleDataSummary({ purchaseOrders: 1 }, false)).toEqual({ otherRecords: 1 });
    await request(app).post(list).send({ ...details, number: 'po-0001' }).expect(409);
    expect((await request(app).get('/api/projects/p2/purchase-orders')).body).toEqual([]);
    await request(app).post('/api/projects/nonexistent/purchase-orders').send(details).expect(404);
    await request(app).delete(pathFor(po) + '?version=1').expect(200);
    expect((await create()).number).toBe('PO-0002');
  });

  it('tracks partial deliveries and invoice quantities separately, including adjustments and overages', async () => {
    const po = await create();
    const url = pathFor(po), entries = url + '/entries';
    const first = (await request(app).post(entries).send({ ...delivery, version: 1 }).expect(200)).body;
    expect(orderSummary(first)).toMatchObject({ status: 'Part delivered', lines: [{ delivered: 1000, open: 1500, invoicedQty: 0 }] });
    await request(app).post(entries).send({ ...delivery, version: 2 }).expect(409);
    const invoice = { kind: 'invoice', reference: 'I-1', amountCents: 1388, items: [{ lineId: 'l1', quantityMilli: 2500 }], date: delivery.date };
    const second = (await request(app).post(entries).send({ ...invoice, version: 2 }).expect(200)).body;
    expect(orderSummary(second)).toMatchObject({ status: 'Part delivered', invoiced: 1388, billedAll: true });
    const third = (await request(app).post(entries).send({ ...delivery, reference: 'T-2', version: 3, items: [{ lineId: 'l1', quantityMilli: 1500 }] }).expect(200)).body;
    expect(orderSummary(third)).toMatchObject({ status: 'Complete', receivedAll: true });
    const ticket = entries + '/' + first.entries[0].id;
    const fourth = (await request(app).put(ticket).send({ ...delivery, version: 4, items: [{ lineId: 'l1', quantityMilli: 2000 }] }).expect(200)).body;
    expect(orderSummary(fourth)).toMatchObject({ status: 'Over order', lines: [{ open: 0, delivered: 3500 }] });
    await request(app).put(url).send({ ...details, version: 1 }).expect(409);
    await request(app).put(url).send({ ...details, version: 5, lines: [{ ...line, id: 'other' }] }).expect(400);
    await request(app).delete(url + '?version=5').expect(409);
    const changed = (await request(app).put(url).send({ ...details, version: 5, supplier: 'Other Company', entries: [] }).expect(200)).body;
    expect(changed.entries).toHaveLength(3);
    await request(app).delete(ticket + '?version=5').expect(409);
    const final = (await request(app).delete(ticket + '?version=6').expect(200)).body;
    expect(orderSummary(final)).toMatchObject({ lines: [{ open: 1000, delivered: 1500 }] });
    expect((await request(app).get(url)).body).toEqual(final);
  });

  it('rejects invalid dates, negative money, duplicate material IDs and bad record references', async () => {
    for (const patch of [
      { supplier: ' ' }, { orderedOn: '2026-02-30' }, { taxCents: -1 }, { freightCents: 5.5 },
      { lines: [] }, { lines: [line, line] }, { lines: [{ ...line, quantityMilli: 0 }] },
    ]) await request(app).post(list).send({ ...details, ...patch }).expect(400);
    const url = pathFor(await create()) + '/entries';
    for (const patch of [
      { reference: '' }, { kind: 'invoice' }, { items: [] }, { items: [...delivery.items, ...delivery.items] },
      { items: [{ lineId: 'other', quantityMilli: 1 }] }, { fileIds: ['missing'] },
    ]) await request(app).post(url).send({ ...delivery, version: 1, ...patch }).expect(400);
  });

  it('preserves multiple ticket attachments, blocks cross-order links and archives removed files', async () => {
    const po = await create(), other = await create();
    for (const file of ['one', 'two']) {
      await request(app).post('/api/files/' + file).query({
        projectId: 'p1', kind: 'purchase-order-attachment', sourceType: 'purchase-order', sourceId: po.id, name: file + '.pdf',
      }).type('application/pdf').send(Buffer.from('%PDF ' + file)).expect(200);
    }
    const data = { ...delivery, version: 1, fileIds: ['one', 'two'] };
    await request(app).post(pathFor(other) + '/entries').send(data).expect(400);
    const updated = (await request(app).post(pathFor(po) + '/entries').send(data).expect(200)).body;
    expect(updated.entries[0].attachments.map((a: { name: string }) => a.name)).toEqual(['one.pdf', 'two.pdf']);
    const docs = (await request(app).get('/api/documents').expect(200)).body;
    expect(JSON.stringify(docs)).toContain('/project/p1/purchase-orders?open=' + po.id);
    expect(JSON.stringify((await request(buildApp('user')).get('/api/documents')).body)).not.toContain('one.pdf');
    await request(app).delete(pathFor(po) + '/entries/' + updated.entries[0].id + '?version=2').expect(200);
    expect(db.prepare("SELECT COUNT(*) AS c FROM files WHERE archived = 1 AND sourceId = ?").get(po.id)).toEqual({ c: 2 });
  });
});

import type express from 'express';
import type Database from 'better-sqlite3';
import { logActivity } from './activity';
import { requestMeta, type BroadcastChange } from './realtime/changeFeed';
import {
  OrderError, createPurchaseOrder, savePurchaseOrder, deletePurchaseOrder,
  getPurchaseOrder, listPurchaseOrders, changeOrderEntry,
} from './purchaseOrderStore';
import type { PurchaseOrder } from '../src/utils/purchaseOrders';

type Deps = {
  db: Database.Database;
  authenticateToken: express.RequestHandler;
  requireAdmin: express.RequestHandler;
  broadcastChange: BroadcastChange;
};

export function registerPurchaseOrderRoutes(app: express.Express, deps: Deps) {
  const { db, authenticateToken, requireAdmin, broadcastChange } = deps;
  const gate = [authenticateToken, requireAdmin];
  const handle = (run: (req: express.Request) => unknown): express.RequestHandler => (req, res) => {
    try { res.json(run(req)); }
    catch (error) {
      if (error instanceof OrderError) { res.status(error.status).json({ error: error.message }); return; }
      console.error('Purchase order operation failed', error);
      res.status(500).json({ error: 'Purchase order operation failed.' });
    }
  };
  function changed(req: express.Request, po: PurchaseOrder, action: 'created' | 'updated' | 'deleted') {
    const { id, projectId, version } = po;
    const meta = requestMeta(req);
    logActivity(db, { projectId, userId: meta.byUserId, type: 'purchase_order_' + action, message: 'Purchase order ' + action });
    broadcastChange({ type: 'purchaseOrder', id, projectId, action, version: action === 'deleted' ? undefined : version, ...meta });
    return action === 'deleted' ? { success: true } : po;
  }
  const list = '/api/projects/:projectId/purchase-orders';
  const path = '/api/purchase-orders/:id';
  app.get(list, ...gate, handle(req => listPurchaseOrders(db, req.params.projectId)));
  app.post(list, ...gate, handle(req => changed(req,
    createPurchaseOrder(db, req.params.projectId, req.body ?? {}, requestMeta(req).byUserId), 'created')));
  app.get(path, ...gate, handle(req => getPurchaseOrder(db, req.params.id)));
  app.put(path, ...gate, handle(req => changed(req, savePurchaseOrder(db, req.params.id, req.body ?? {}), 'updated')));
  app.delete(path, ...gate, handle(req => changed(req,
    deletePurchaseOrder(db, req.params.id, Number(req.query.version)), 'deleted')));
  app.post(path + '/entries', ...gate, handle(req => changed(req,
    changeOrderEntry(db, req.params.id, null, req.body ?? {}), 'updated')));
  app.put(path + '/entries/:entryId', ...gate, handle(req => changed(req,
    changeOrderEntry(db, req.params.id, req.params.entryId, req.body ?? {}), 'updated')));
  app.delete(path + '/entries/:entryId', ...gate, handle(req => changed(req,
    changeOrderEntry(db, req.params.id, req.params.entryId, { version: Number(req.query.version) }, true), 'updated')));
}

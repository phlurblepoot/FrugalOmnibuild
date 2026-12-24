import { getAuthHeaders, handleResponse } from './store';
import type { OrderDetails, OrderEntry, PurchaseOrder } from './purchaseOrders';

const api = async <T>(path: string, method = 'GET', data?: unknown): Promise<T> => {
  const response = await fetch(path, {
    method, headers: { ...getAuthHeaders(), ...(data ? { 'Content-Type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  await handleResponse(response);
  return response.json();
};

const collection = (projectId: string) => '/api/projects/' + encodeURIComponent(projectId) + '/purchase-orders';
const single = (order: PurchaseOrder) => '/api/purchase-orders/' + encodeURIComponent(order.id);
export const listPurchaseOrders = (projectId: string) => api<PurchaseOrder[]>(collection(projectId));
export const savePurchaseOrder = (projectId: string, details: OrderDetails, original?: PurchaseOrder) =>
  original ? api<PurchaseOrder>(single(original), 'PUT', { ...details, version: original.version })
    : api<PurchaseOrder>(collection(projectId), 'POST', details);
export const deletePurchaseOrder = (order: PurchaseOrder) =>
  api(single(order) + '?version=' + order.version, 'DELETE');

type EntryInput = Omit<OrderEntry, 'id' | 'attachments'> & { fileIds: string[] };
export const saveOrderEntry = (order: PurchaseOrder, data: EntryInput, original?: OrderEntry) =>
  api<PurchaseOrder>(single(order) + '/entries' + (original ? '/' + encodeURIComponent(original.id) : ''),
    original ? 'PUT' : 'POST', { ...data, version: order.version });
export const removeOrderEntry = (order: PurchaseOrder, entry: OrderEntry) =>
  api<PurchaseOrder>(single(order) + '/entries/' + encodeURIComponent(entry.id) + '?version=' + order.version, 'DELETE');

import React, { useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Paperclip, Pencil, Plus, ReceiptText, ShieldAlert, ShoppingCart, Trash2, Truck } from 'lucide-react';
import { useToast } from '../../components/Toast';
import { useConfirm } from '../../components/ConfirmDialog';
import { useDocumentViewer } from '../../components/documents/useDocumentViewer';
import { Button, Card, CardBody, CardHeader, EmptyState, Input, Skeleton, StatusPill, Table, TBody, TD, TH, THead, TR } from '../../components/ui';
import { useLiveQuery } from '../../hooks/useLiveQuery';
import { getFileMeta, getSettings } from '../../utils/store';
import { DocumentActionsBar } from '../../components/documents/DocumentActionsBar';
import { mailApi } from '../../utils/mailApi';
import { formatDay } from '../../utils/billingDates';
import { formatMoney } from '../../utils/money';
import { deletePurchaseOrder, listPurchaseOrders, removeOrderEntry } from '../../utils/purchaseOrdersApi';
import { lineAmount, orderSummary, showQty, type EntryKind, type OrderEntry, type PurchaseOrder } from '../../utils/purchaseOrders';
import { useProjectOutlet } from './ProjectLayout';
import { buildLetterhead } from './proposal/proposalLetterhead';
import { PurchaseOrderEditor } from './purchasing/PurchaseOrderEditor';
import { OrderEntryEditor } from './purchasing/OrderEntryEditor';
import { purchaseOrderPdf } from './purchasing/purchaseOrderPdf';

const Status = ({ status }: { status: string }) => <StatusPill tone={
  status === 'Over order' ? 'red' : status === 'Complete' ? 'emerald' : status === 'Part delivered' ? 'amber' : 'blue'
}>{status}</StatusPill>;

function Totals({ values }: { values: [string, string][] }) {
  return <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
    {values.map(([label, value]) => <div key={label}>
      <p className="text-xs text-ink-soft">{label}</p>
      <p className="mt-1 break-words text-lg font-semibold tabular-nums text-ink">{value}</p>
    </div>)}
  </div>;
}

export function ProjectPurchaseOrders() {
  const { projectId } = useParams();
  if (JSON.parse(localStorage.getItem('user') || '{}').role !== 'admin') {
    return <EmptyState icon={<ShieldAlert size={20} />} title="Purchase orders are admin-only" description="Ask an administrator for access to purchasing." />;
  }
  return projectId ? <Orders key={projectId} projectId={projectId} /> : null;
}

function Orders({ projectId }: { projectId: string }) {
  const { summary } = useProjectOutlet();
  const [params, setParams] = useSearchParams();
  const { toast } = useToast();
  const confirm = useConfirm();
  const viewer = useDocumentViewer();
  const [rows, setRows] = useState<PurchaseOrder[] | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Keep the version the user started editing, even if a live refresh arrives.
  const [editing, setEditing] = useState<PurchaseOrder | 'new' | null>(null);
  const [record, setRecord] = useState<{ order: PurchaseOrder; kind: EntryKind; entry?: OrderEntry } | null>(null);
  const sequence = useRef(0);
  const load = async () => {
    const seq = ++sequence.current;
    try {
      const data = await listPurchaseOrders(projectId);
      if (seq === sequence.current) { setRows(data); setError(''); }
    } catch {
      if (seq === sequence.current) setError('Unable to load the latest purchase orders.');
    }
  };
  useLiveQuery(load, { types: ['purchaseOrder'], projectId });
  const order = rows?.find(o => o.id === params.get('open'));
  const material = order && orderSummary(order);
  const all = (rows ?? []).map(po => ({ po, totals: orderSummary(po) }));
  const key = query.trim().toLowerCase();
  const matches = all.filter(({ po }) => !key || [po.number, po.supplier, ...po.lines.map(l => l.description),
    ...po.entries.map(e => e.reference)].some(value => value.toLowerCase().includes(key)));
  const select = (id?: string, replace = false) => setParams(id ? { open: id } : {}, { replace });
  const saved = (value: PurchaseOrder) => {
    sequence.current++;
    setRows(prev => [value, ...(prev ?? []).filter(r => r.id !== value.id)]);
    setRecord(null); setEditing(null);
    if (value.id !== params.get('open')) select(value.id);
    void load();
    toast('Purchase order saved', { type: 'success' });
  };
  const failed = (e: unknown) => toast(e instanceof Error ? e.message : 'Unable to complete that action.', { type: 'error' });
  const remove = async (target: PurchaseOrder, entry?: OrderEntry) => {
    const title = entry ? entry.kind === 'delivery' ? 'Delete delivery ticket?' : 'Delete supplier invoice?' : 'Delete purchase order?';
    if (!await confirm({ title, message: 'This removes ' + (entry?.reference ?? target.number) + ' and archives its files in Documents.', tone: 'danger', confirmLabel: 'Delete' })) return;
    setBusy(true);
    try {
      if (entry) saved(await removeOrderEntry(target, entry));
      else {
        await deletePurchaseOrder(target);
        select(undefined, true);
        setRows(prev => (prev ?? []).filter(o => o.id !== target.id));
        void load();
        toast('Purchase order deleted', { type: 'success' });
      }
    } catch (e) { failed(e); }
    finally { setBusy(false); }
  };
  const pdfName = order && (order.number + ' - ' + order.supplier).replace(/[\\/:*?"<>|]/g, '-') + '.pdf';
  const viewAttachment = async (id: string) => {
    try {
      const file = await getFileMeta(id);
      if (!file) throw new Error('Attachment not found.');
      viewer.open(file, file.kind, projectId);
    } catch (e) { failed(e); }
  };
  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 md:px-8">
      {error && <div role="alert" className="flex items-center gap-2 text-sm text-red-600">{error}<Button variant="secondary" onClick={load}>Retry</Button></div>}
      {!rows ? <Skeleton className="h-28" /> : !order ? <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-bold text-ink">Purchase Orders</h1>
          <Button onClick={() => setEditing('new')}><Plus size={16} />New purchase order</Button>
        </div>
        {!!rows.length && <Card><CardBody><Totals values={[
          ['Total ordered', formatMoney(all.reduce((s, r) => s + r.totals.total, 0))],
          ['Supplier invoices', formatMoney(all.reduce((s, r) => s + r.totals.invoiced, 0))],
          ['Awaiting delivery', String(all.filter(r => !r.totals.receivedAll).length)],
          ['Over order', String(all.filter(r => r.totals.over).length)],
        ]} /></CardBody></Card>}
        <Card>
          {!rows.length ? <EmptyState icon={<ShoppingCart size={22} />} title="No purchase orders yet"
            description="Order materials from a supplier, then record delivery tickets and invoices against each line." />
          : <>
            <div className="border-b border-edge p-4"><Input aria-label="Search purchase orders" type="search" value={query}
              placeholder="Search by supplier, material, PO, ticket or invoice" onChange={e => setQuery(e.target.value)} /></div>
            {!matches.length ? <CardBody className="text-sm text-ink-soft">No orders match this search.</CardBody> :
              <Table><THead><TR><TH>Order</TH><TH>Supplier</TH><TH>Requested</TH><TH>Progress</TH><TH className="text-right">Ordered</TH><TH className="text-right">Invoiced</TH></TR></THead>
                <TBody>{matches.map(({ po, totals }) => <TR key={po.id} interactive onClick={() => select(po.id)}>
                  <TD><button className="text-left font-semibold text-accent-600 hover:underline dark:text-accent-400" onClick={e => { e.stopPropagation(); select(po.id); }}>{po.number}</button>
                    <p className="text-xs text-ink-faint">{formatDay(po.orderedOn)}</p></TD>
                  <TD className="min-w-32 break-words font-medium">{po.supplier}</TD>
                  <TD>{formatDay(po.requiredBy)}</TD><TD><Status status={totals.status} /></TD>
                  <TD className="text-right tabular-nums">{formatMoney(totals.total)}</TD>
                  <TD className="text-right tabular-nums">{formatMoney(totals.invoiced)}</TD>
                </TR>)}</TBody>
              </Table>}
          </>}
        </Card>
      </> : <>
        <button onClick={() => select()} className="inline-flex items-center gap-2 text-sm font-medium text-ink-soft hover:text-ink"><ArrowLeft size={15} />All purchase orders</button>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><h1 className="break-all text-xl font-bold text-ink">{order.number}</h1><Status status={material.status} /></div>
            <p className="mt-1 break-words text-sm text-ink-soft">{order.supplier} · Ordered {formatDay(order.orderedOn)}{order.requiredBy && ' · Requested ' + formatDay(order.requiredBy)}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => setEditing(order)}><Pencil size={14} />Edit order</Button>
          </div>
        </div>
        {summary && <DocumentActionsBar key={order.id} source={{ sourceType: 'purchase-order', sourceId: order.id }}
          kind="purchase-order" format="pdf" projectId={projectId} fileName={pdfName} updatedAt={order.updatedAt}
          testIdPrefix="po" dirty={false} save={async () => true}
          build={async ({ headerEmail }) => purchaseOrderPdf(order, summary.name, await buildLetterhead(await getSettings(), headerEmail))}
          send={{
            composer: {
              title: 'Send purchase order', defaultTo: order.supplierEmail,
              defaultSubject: order.number + ' — ' + summary.name,
              defaultBody: 'Please confirm receipt of the attached purchase order and your expected delivery date. Thank you.',
            },
            sendFn: (fileId, req) => mailApi.send({ ...req, attachments: [
              { fileId, name: pdfName, itemType: 'purchaseOrder', itemId: order.id }, ...req.attachments,
            ] }),
          }}
        />}
        <Card><CardBody>
          <Totals values={[
            ['Materials', formatMoney(material.subtotal)], ['Freight and tax', formatMoney(order.freightCents + order.taxCents)],
            ['Order total', formatMoney(material.total)], ['Invoiced', formatMoney(material.invoiced)],
          ]} />
          {(order.shipTo || order.supplierEmail || order.supplierAddress || order.notes) && <div className="mt-4 grid gap-3 border-t border-edge pt-4 text-sm text-ink-soft sm:grid-cols-3">
            {[[ 'Supplier', [order.supplierEmail, order.supplierAddress].filter(Boolean).join('\n') ], ['Ship to', order.shipTo], ['Instructions and terms', order.notes]]
              .map(([label, value]) => value && <div key={label}><strong className="font-medium text-ink">{label}</strong><p className="whitespace-pre-line break-words">{value}</p></div>)}
          </div>}
        </CardBody></Card>
        <Card>
          <CardHeader title="Materials" />
          <Table><THead><TR><TH>Material</TH><TH>Unit price</TH><TH>Ordered</TH><TH>Delivered</TH><TH>Still due</TH><TH>Invoiced</TH><TH className="text-right">Line total</TH></TR></THead>
            <TBody>{material.lines.map(l => <TR key={l.id} className={l.over ? 'bg-amber-500/10' : undefined}>
              <TD className="min-w-36 break-words font-medium">{l.description}</TD>
              <TD>{formatMoney(l.priceCents)}</TD><TD>{showQty(l.quantityMilli)} {l.unit}</TD>
              <TD>{showQty(l.delivered)}</TD><TD className="font-semibold">{showQty(l.open)}</TD>
              <TD>{showQty(l.invoicedQty)}</TD><TD className="text-right tabular-nums">{formatMoney(lineAmount(l))}</TD>
            </TR>)}</TBody>
          </Table>
          {material.over && <p className="border-t border-edge p-4 text-sm text-amber-700 dark:text-amber-300">Delivered or invoiced quantities or charges exceed the order. Check the records below.</p>}
        </Card>
        {(['delivery', 'invoice'] as const).map(kind => {
          const delivery = kind === 'delivery';
          const entries = order.entries.filter(e => e.kind === kind).sort((a, b) => b.date.localeCompare(a.date));
          return <Card key={kind}>
            <CardHeader className="flex-wrap" title={delivery ? 'Delivery tickets' : 'Supplier invoices'} actions={
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => setRecord({ kind, order })}>
                {delivery ? <Truck size={15} /> : <ReceiptText size={15} />}{delivery ? 'Add delivery ticket' : 'Add invoice'}
              </Button>} />
            <CardBody className="divide-y divide-edge py-0">
              {!entries.length && <p className="py-4 text-sm text-ink-faint">{delivery ? 'No delivery tickets recorded.' : 'No supplier invoices recorded.'}</p>}
              {entries.map(entry => <div key={entry.id} className="flex flex-wrap items-start justify-between gap-3 py-4">
                <div className="min-w-0 flex-1 text-sm text-ink-soft">
                  <p className="break-words"><strong className="text-ink">{entry.reference}</strong> · {formatDay(entry.date)}</p>
                  {entry.items.map(item => {
                    const line = order.lines.find(l => l.id === item.lineId)!;
                    return <p className="mt-1 break-words" key={item.lineId}>{showQty(item.quantityMilli)} {line.unit} · {line.description}</p>;
                  })}
                  {entry.notes && <p className="mt-2 whitespace-pre-line break-words text-xs">{entry.notes}</p>}
                  {entry.attachments.map(file => <button className="mt-2 flex max-w-full items-center gap-1 text-left text-accent-600 hover:underline dark:text-accent-400"
                    key={file.id} onClick={() => viewAttachment(file.id)}><Paperclip size={14} /><span className="truncate">{file.name}</span></button>)}
                </div>
                <div className="flex flex-wrap items-center">
                  {!delivery && <strong className="mr-2 text-sm text-ink">{formatMoney(entry.amountCents)}</strong>}
                  <Button size="sm" variant="ghost" disabled={busy} aria-label={'Edit ' + entry.reference} onClick={() => setRecord({ kind, order, entry })}><Pencil size={15} /></Button>
                  <Button size="sm" variant="ghost" disabled={busy} aria-label={'Delete ' + entry.reference} onClick={() => remove(order, entry)}><Trash2 size={15} /></Button>
                </div>
              </div>)}
            </CardBody>
          </Card>;
        })}
        <Button className="text-red-600 dark:text-red-400" variant="ghost" disabled={busy || !!order.entries.length} onClick={() => remove(order)}>
          <Trash2 size={15} />Delete order
        </Button>
        {!!order.entries.length && <span className="ml-2 text-xs text-ink-faint">Remove tickets and invoices first.</span>}
      </>}
      {editing && <PurchaseOrderEditor projectId={projectId} address={summary?.address} order={editing === 'new' ? undefined : editing} onSaved={saved} onClose={() => setEditing(null)} />}
      {record && <OrderEntryEditor {...record} onSaved={saved} onClose={() => setRecord(null)} />}
      {viewer.modal}
    </div>
  );
}

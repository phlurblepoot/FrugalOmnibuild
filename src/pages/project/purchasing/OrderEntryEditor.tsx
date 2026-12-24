import React, { useRef, useState } from 'react';
import { Paperclip, X } from 'lucide-react';
import { Button, Field, Input, Modal, Textarea } from '../../../components/ui';
import { useDiscardGuard } from '../../../components/ui/useDiscardGuard';
import { AddFilesButton } from '../../../components/documents/AddFilesButton';
import { uploadProjectFile } from '../../../utils/store';
import { todayDay } from '../../../utils/billingDates';
import { formatMoney } from '../../../utils/money';
import { lineAmount, orderSummary, showQty, type EntryKind, type OrderEntry, type PurchaseOrder } from '../../../utils/purchaseOrders';
import { saveOrderEntry } from '../../../utils/purchaseOrdersApi';

interface Props {
  order: PurchaseOrder;
  kind: EntryKind;
  entry?: OrderEntry;
  onSaved: (result: PurchaseOrder) => void;
  onClose: () => void;
}
type Pick = { name: string; id?: string; file?: File };

export function OrderEntryEditor({ order, kind, entry, onSaved, onClose }: Props) {
  const invoice = kind === 'invoice';
  const [reference, setReference] = useState(entry?.reference ?? '');
  const [date, setDate] = useState(entry?.date ?? todayDay());
  const [notes, setNotes] = useState(entry?.notes ?? '');
  const [amount, setAmount] = useState(entry?.amountCents != null ? String(entry.amountCents / 100) : '');
  const [quantities, setQuantities] = useState(() => order.lines.map(l => {
    const item = entry?.items.find(i => i.lineId === l.id);
    return item ? String(item.quantityMilli / 1000) : '';
  }));
  const [files, setFiles] = useState<Pick[]>(entry?.attachments ?? []);
  const uploaded = useRef(new Map<File, string>());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const cancel = useDiscardGuard(dirty, onClose);
  const previous = orderSummary({ ...order, entries: order.entries.filter(e => e.id !== entry?.id) });
  const remaining = previous.lines.map(l => Math.max(0, l.quantityMilli - (invoice ? l.invoicedQty : l.delivered)));
  const items = order.lines.map((line, i) => ({ lineId: line.id, quantityMilli: Math.round(Number(quantities[i]) * 1000) }));
  const estimate = order.lines.reduce((s, l, i) => s + lineAmount({ ...l, quantityMilli: items[i].quantityMilli }), 0);
  const stage = (selection: File[]) => {
    setDirty(true);
    setFiles(old => [...old, ...selection.map(file => ({ file, name: file.name }))]);
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const materialRows = items.filter(item => item.quantityMilli > 0);
    if (!materialRows.length) { setError('Enter at least one material quantity.'); return; }
    if (files.length > 30) { setError('Choose up to 30 photos or PDFs.'); return; }
    if (order.entries.some(e => e.id !== entry?.id && e.kind === kind && e.reference.toLowerCase() === reference.trim().toLowerCase())) {
      setError('That reference is already recorded on this order.'); return;
    }
    setBusy(true);
    try {
      const fileIds: string[] = [];
      for (const picked of files) {
        if (picked.id) fileIds.push(picked.id);
        else if (picked.file) {
          let fileId = uploaded.current.get(picked.file);
          if (!fileId) {
            const result = await uploadProjectFile(order.projectId, picked.file, 'purchase-order-attachment',
              { sourceType: 'purchase-order', sourceId: order.id });
            fileId = result.fileId;
            uploaded.current.set(picked.file, fileId);
          }
          fileIds.push(fileId);
        }
      }
      onSaved(await saveOrderEntry(order, {
        kind, reference, date, notes, items: materialRows, fileIds,
        amountCents: invoice ? Math.round(Number(amount) * 100) : null,
      }, entry));
    } catch (e) { setError(e instanceof Error ? e.message : 'Failed to save record.'); setBusy(false); }
  };
  return (
    <Modal open title={(entry ? 'Edit ' : 'Add ') + (invoice ? 'supplier invoice' : 'delivery ticket')} width="lg"
      onClose={() => { if (!busy) onClose(); }} dirty={dirty} footer={<>
        {error && <p className="w-full text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}
        <Button variant="secondary" disabled={busy} onClick={cancel}>Cancel</Button>
        <Button type="submit" form="po-entry" disabled={busy}>{busy ? 'Saving…' : invoice ? 'Save invoice' : 'Save ticket'}</Button>
      </>}>
      <form id="po-entry" onSubmit={submit} onChange={() => setDirty(true)}>
        <fieldset disabled={busy} className="space-y-4">
          <p className="break-words text-sm text-ink-soft">{order.number} · {order.supplier}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={invoice ? 'Invoice number' : 'Ticket number'} htmlFor="po-ref">
              <Input id="po-ref" required maxLength={80} value={reference} onChange={e => setReference(e.target.value)} />
            </Field>
            <Field label={invoice ? 'Invoice date' : 'Delivery date'} htmlFor="po-record-date">
              <Input id="po-record-date" type="date" required value={date} onChange={e => setDate(e.target.value)} />
            </Field>
          </div>
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge pb-2">
              <h3 className="text-sm font-semibold text-ink">{invoice ? 'Quantities on this invoice' : 'Quantities on this ticket'}</h3>
              <Button variant="secondary" size="sm" onClick={() => {
                setDirty(true); setQuantities(remaining.map(q => q ? String(q / 1000) : ''));
              }}>Fill remaining</Button>
            </div>
            {order.lines.map((line, i) => (
              <div key={line.id} className="flex items-center justify-between gap-3 border-b border-edge py-2">
                <div className="min-w-0">
                  <label className="block break-words text-sm font-medium text-ink" htmlFor={'po-record-qty-' + i}>{line.description}</label>
                  <p className="text-xs text-ink-faint">{showQty(remaining[i])} of {showQty(line.quantityMilli)} {line.unit} {invoice ? 'not yet invoiced' : 'still due'}</p>
                  {items[i].quantityMilli > remaining[i] && <p className="text-xs text-amber-700 dark:text-amber-300">Exceeds the quantity ordered</p>}
                </div>
                <Input id={'po-record-qty-' + i} type="number" min="0" step="0.001" inputMode="decimal" className="w-28 shrink-0" value={quantities[i]} placeholder="0"
                  onChange={e => setQuantities(quantities.map((q, j) => i === j ? e.target.value : q))} />
              </div>
            ))}
          </div>
          {invoice && <div className="grid items-end gap-2 sm:grid-cols-2">
            <Field label="Invoice total including tax and freight ($)" htmlFor="po-invoice-total">
              <Input id="po-invoice-total" type="number" inputMode="decimal" step="0.01" min={0} required value={amount} onChange={e => setAmount(e.target.value)} />
            </Field>
            <Button variant="secondary" onClick={() => { setDirty(true); setAmount((estimate / 100).toFixed(2)); }}>Use material cost · {formatMoney(estimate)}</Button>
          </div>}
          <Field label="Notes" htmlFor="po-record-notes">
            <Textarea id="po-record-notes" rows={2} maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} placeholder={invoice ? 'Price changes or terms' : 'Received by, shortages or damage'} />
          </Field>
          <div>
            <AddFilesButton label="Add photos or PDFs" size="sm" accept="image-pdf" defaultTab="upload"
              upload={{ projectId: order.projectId, kind: 'purchase-order-attachment' }} initialProjectIds={[order.projectId]}
              returnBlobs onPickFiles={stage} onPickBlobs={picks => stage(picks.map(({ row, blob }) =>
                new File([blob], row.name ?? 'Attachment', { type: row.mime })))} />
            {files.map((f, i) => (
              <div key={i} className="mt-2 flex items-center gap-2 text-sm text-ink-soft">
                <Paperclip size={14} /><span className="min-w-0 flex-1 truncate">{f.name}</span>
                <Button variant="ghost" size="sm" aria-label={'Remove ' + f.name} onClick={() => {
                  setDirty(true); setFiles(files.filter((_, j) => i !== j));
                }}><X size={15} /></Button>
              </div>
            ))}
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}

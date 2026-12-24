import React, { useState } from 'react';
import { v4 as uuid } from 'uuid';
import { Plus, Trash2 } from 'lucide-react';
import { Button, Field, Input, Modal, Textarea } from '../../../components/ui';
import { useDiscardGuard } from '../../../components/ui/useDiscardGuard';
import { todayDay } from '../../../utils/billingDates';
import { formatMoney } from '../../../utils/money';
import { lineAmount, orderSummary, type OrderDetails, type PurchaseOrder } from '../../../utils/purchaseOrders';
import { savePurchaseOrder } from '../../../utils/purchaseOrdersApi';

const newLine = () => ({ id: uuid(), description: '', unit: 'ea', quantity: '1', price: '' });
type Props = {
  projectId: string;
  address?: string;
  order?: PurchaseOrder;
  onSaved: (value: PurchaseOrder) => void;
  onClose: () => void;
};

export function PurchaseOrderEditor({ projectId, address, order, onSaved, onClose }: Props) {
  const [header, setHeader] = useState(() => ({
    number: order?.number ?? '', supplier: order?.supplier ?? '', supplierEmail: order?.supplierEmail ?? '',
    supplierAddress: order?.supplierAddress ?? '', shipTo: order?.shipTo ?? address ?? '',
    orderedOn: order?.orderedOn ?? todayDay(), requiredBy: order?.requiredBy ?? '', notes: order?.notes ?? '',
    freight: order?.freightCents ? String(order.freightCents / 100) : '',
    tax: order?.taxCents ? String(order.taxCents / 100) : '',
  }));
  const [lines, setLines] = useState(() => order?.lines.map(l => ({
    id: l.id, description: l.description, unit: l.unit, quantity: String(l.quantityMilli / 1000), price: String(l.priceCents / 100),
  })) ?? [newLine()]);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const cancel = useDiscardGuard(dirty, onClose);
  const linked = new Set(order?.entries.flatMap(entry => entry.items.map(item => item.lineId)) ?? []);
  const updateLine = (i: number, key: keyof typeof lines[number], value: string) =>
    setLines(prev => prev.map((l, idx) => i === idx ? { ...l, [key]: value } : l));
  const field = (key: keyof typeof header) => ({
    id: 'po-' + key, value: header[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setHeader({ ...header, [key]: event.target.value }),
  });
  const { tax, freight, ...text } = header;
  const details: OrderDetails = {
    ...text, freightCents: Math.round(Number(freight) * 100), taxCents: Math.round(Number(tax) * 100),
    lines: lines.map(({ quantity, price, ...l }) => ({
      ...l, quantityMilli: Math.round(Number(quantity) * 1000), priceCents: Math.round(Number(price) * 100),
    })),
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try { onSaved(await savePurchaseOrder(projectId, details, order)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to save the purchase order.'); setBusy(false); }
  };
  return (
    <Modal open title={order ? 'Edit purchase order' : 'New purchase order'} width="xl" dirty={dirty}
      onClose={() => { if (!busy) onClose(); }} footer={<>
        {error && <p className="w-full text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}
        <div className="mr-auto self-center text-sm text-ink">Total <strong>{formatMoney(orderSummary(details).total)}</strong></div>
        <Button variant="secondary" disabled={busy} onClick={cancel}>Cancel</Button>
        <Button type="submit" form="po-editor" disabled={busy}>{busy ? 'Saving…' : order ? 'Save changes' : 'Create order'}</Button>
      </>}>
      <form id="po-editor" onSubmit={submit} onChange={() => setDirty(true)}>
        <fieldset disabled={busy} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="PO number" htmlFor="po-number"><Input {...field('number')} maxLength={40} placeholder="Assigned on save" /></Field>
            <Field label="Order date" htmlFor="po-orderedOn"><Input {...field('orderedOn')} required type="date" /></Field>
            <Field label="Requested delivery" htmlFor="po-requiredBy"><Input {...field('requiredBy')} type="date" /></Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Supplier" htmlFor="po-supplier"><Input {...field('supplier')} required maxLength={140} placeholder="Supplier name" /></Field>
            <Field label="Supplier email" htmlFor="po-supplierEmail"><Input {...field('supplierEmail')} type="email" maxLength={254} /></Field>
            <Field label="Supplier address" htmlFor="po-supplierAddress"><Textarea {...field('supplierAddress')} rows={2} maxLength={360} /></Field>
            <Field label="Ship to" htmlFor="po-shipTo"><Textarea {...field('shipTo')} rows={2} maxLength={360} /></Field>
          </div>
          <div className="space-y-3 border-y border-edge py-4">
            <h3 className="font-semibold text-ink">Materials</h3>
            {lines.map((line, i) => (
              <div className="grid grid-cols-3 items-end gap-2 rounded-lg bg-sunken p-3 sm:grid-cols-[minmax(0,1fr)_100px_85px_112px_104px_44px] sm:bg-transparent sm:p-0" key={line.id}>
                <div className="col-span-3 sm:col-span-1">
                  <Field label="Material" htmlFor={'po-line-' + i}>
                    <Input id={'po-line-' + i} maxLength={240} value={line.description} placeholder="Description or SKU" required onChange={e => updateLine(i, 'description', e.target.value)} />
                  </Field>
                </div>
                <Field label="Quantity" htmlFor={'po-qty-' + i}>
                  <Input id={'po-qty-' + i} type="number" inputMode="decimal" min="0.001" step="0.001" required value={line.quantity} onChange={e => updateLine(i, 'quantity', e.target.value)} />
                </Field>
                <Field label="Unit" htmlFor={'po-unit-' + i}>
                  <Input id={'po-unit-' + i} required maxLength={16} value={line.unit} readOnly={linked.has(line.id)}
                    title={linked.has(line.id) ? 'Used by a ticket or invoice' : undefined} onChange={e => updateLine(i, 'unit', e.target.value)} />
                </Field>
                <Field label="Unit price" htmlFor={'po-price-' + i}>
                  <Input id={'po-price-' + i} type="number" min={0} step="0.01" inputMode="decimal" required value={line.price} placeholder="0.00" onChange={e => updateLine(i, 'price', e.target.value)} />
                </Field>
                <span className="col-span-2 py-2 text-sm font-medium tabular-nums text-ink sm:col-span-1 sm:text-right">{formatMoney(lineAmount(details.lines[i]))}</span>
                <Button variant="ghost" className="justify-self-end" disabled={lines.length === 1 || linked.has(line.id)}
                  aria-label={'Remove material ' + (i + 1)} title={linked.has(line.id) ? 'Used by a ticket or invoice' : 'Remove material'}
                  onClick={() => { setDirty(true); setLines(lines.filter(l => l.id !== line.id)); }}><Trash2 size={15} /></Button>
              </div>
            ))}
            <Button variant="secondary" size="sm" onClick={() => { setDirty(true); setLines([...lines, newLine()]); }}><Plus size={14} />Add material</Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_128px_128px]">
            <Field label="Delivery instructions and terms" htmlFor="po-notes"><Textarea {...field('notes')} maxLength={4000} rows={2} /></Field>
            <Field label="Freight ($)" htmlFor="po-freight"><Input {...field('freight')} type="number" min={0} inputMode="decimal" step="0.01" placeholder="0.00" /></Field>
            <Field label="Tax ($)" htmlFor="po-tax"><Input {...field('tax')} type="number" min={0} inputMode="decimal" step="0.01" placeholder="0.00" /></Field>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}

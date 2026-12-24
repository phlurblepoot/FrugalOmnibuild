import { expect, type Page } from '@playwright/test';
import { settle } from './shot';

/** Reuse the same delivery, invoice and site record in both themes. */
export async function captureField(
  page: Page,
  projectId: string,
  capture: (name: string, clip: { x: number; y: number; width: number; height: number }) => Promise<void>,
) {
  const original = page.viewportSize()!;
  const project = '/project/' + projectId;
  const api = '/api/projects/' + projectId;
  await page.goto(project + '/purchase-orders');
  const token = await page.evaluate(() => localStorage.getItem('token'));
  const headers = { Authorization: 'Bearer ' + token };
  const post = async (url: string, data: object) => {
    const response = await page.request.post(url, { headers, data });
    expect(response.ok()).toBeTruthy();
    return response.json();
  };

  const orders = api + '/purchase-orders';
  const number = 'PO-1042';
  let order = (await (await page.request.get(orders, { headers })).json()).find((o: { number: string }) => o.number === number);
  if (!order) {
    order = await post(orders, {
      number, supplier: 'Summit Building Supply', orderedOn: '2026-12-07', requiredBy: '2026-12-15',
      lines: [{ id: 'panels', description: 'Exterior panels', quantityMilli: 20000, unit: 'ea', priceCents: 3250 }],
    });
    const url = '/api/purchase-orders/' + order.id + '/entries';
    const receipt = { date: '2026-12-10', items: [{ lineId: 'panels', quantityMilli: 8000 }] };
    const delivery = await post(url, { ...receipt, version: order.version, kind: 'delivery', reference: 'DT-2084' });
    await post(url, { ...receipt, version: delivery.version, kind: 'invoice', reference: 'INV-845', amountCents: 26000 });
  }
  await page.goto(project + '/purchase-orders?open=' + order.id);
  await expect(page.getByText('Part delivered', { exact: true })).toBeVisible();
  const table = page.getByRole('table').filter({ hasText: 'Exterior panels' });
  await expect(table).toBeVisible();
  // Keep the full materials row and the delivery ticket in frame regardless of sidebar width.
  const width = 880;
  await page.setViewportSize({ width: Math.round(original.width - (await table.boundingBox())!.width + width), height: 900 });
  await settle(page);
  const header = (await page.getByRole('heading', { name: number }).boundingBox())!;
  const frame = (await table.boundingBox())!.width + 36;
  await capture('orders', { x: header.x - 16, y: header.y - 12, width: frame, height: frame * 5 / 8 });

  await page.setViewportSize(original);
  const issues = api + '/issues';
  const title = 'Crane blocked the panel delivery';
  const existing = (await (await page.request.get(issues, { headers })).json()).find((i: { title: string }) => i.title === title);
  const issue = existing ?? await post(issues, {
    title, issueType: 'delay', occurredOn: '2026-12-10', location: 'North loading dock',
    description: 'The crane blocked access at 8 am. We notified the superintendent at 8:10 am. The crew unloaded eight panels when the dock reopened at 10 am.',
  });
  await page.goto(project + '/issues?open=' + issue.id);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Location on site')).toHaveValue('North loading dock');
  await settle(page);
  const box = (await dialog.boundingBox())!;
  await capture('issues', { ...box, height: box.width * 5 / 8 });
}

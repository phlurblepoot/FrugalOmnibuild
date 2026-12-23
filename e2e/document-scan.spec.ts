import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { test, expect, seedProjectWithPage } from './fixtures/test';

test('a phone scan becomes one ordered, project-linked PDF without uploading the original photos', async ({
  authedPage: page, request, apiToken,
}) => {
  const { projectId } = await seedProjectWithPage(request, apiToken.token);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/project/' + projectId + '/documents');
  const uploads: string[] = [];
  page.on('request', r => {
    if (r.method() === 'POST' && new URL(r.url()).pathname.startsWith('/api/files/')) {
      uploads.push(r.headers()['content-type']);
    }
  });
  // Simulate the native rear camera returning a tilted document on a dark table.
  const photo = {
    name: 'image.jpg', mimeType: 'image/jpeg',
    buffer: await sharp(Buffer.from(`<svg width="640" height="860" xmlns="http://www.w3.org/2000/svg">
      <rect width="640" height="860" fill="#292c2f"/>
      <polygon points="92,65 551,107 592,803 61,782" fill="#fbfbf7"/>
      <path d="M150 210L490 230 M155 390L494 398" stroke="#333" stroke-width="5"/>
    </svg>`)).jpeg().toBuffer(),
  };
  await page.getByTestId('documents-scan').click();
  await expect(page.getByTestId('scan-camera')).toHaveAttribute('capture', 'environment');
  await page.getByTestId('scan-camera').setInputFiles(photo);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(button('Auto')).toBeEnabled();
  const topLeft = button('Top left corner');
  // Let the dialog settle before using screen coordinates for the drag.
  await topLeft.click({ trial: true });
  const cropX = () => topLeft.evaluate(el => parseFloat(el.style.left));
  const detectedX = await cropX();
  const box = await topLeft.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2 + 14, box!.y + box!.height / 2 + 6, { steps: 5 });
  await page.mouse.up();
  expect((await topLeft.boundingBox())!.x).toBeGreaterThan(box!.x + 8);
  await button('Auto').click();
  await expect.poll(cropX).toBeCloseTo(detectedX);
  await topLeft.press('ArrowRight');
  await expect.poll(cropX).toBeCloseTo(detectedX + 0.5);
  await button('Use page').click();
  await expect(button('Edit page 1')).toBeVisible();
  await button('Edit page 1').click();
  await button('Full photo').click();
  await button('Auto').click();
  await button('Use page').click();
  await expect(button('Edit page 1')).toBeVisible();
  await page.getByTestId('scan-library').setInputFiles(photo);
  await button('Rotate').click();
  await button('Use page').click();
  await button('Move page 2 up').click();
  await page.getByLabel('PDF name').fill('Delivery receipt');
  await button('Create PDF').click();
  await expect(page.getByLabel('Project', { exact: true })).toHaveValue(projectId);
  expect(uploads).toHaveLength(0);
  const done = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/api/files/'));
  await button('Upload (1)').click();
  const res = await done;
  expect(res.ok()).toBe(true);
  expect(uploads).toEqual(['application/pdf']);
  const id = (await res.json()).fileId;
  const stored = await request.get('/api/files/' + id + '/content', { headers: { Authorization: 'Bearer ' + apiToken.token } });
  expect(stored.ok()).toBe(true);
  const doc = await PDFDocument.load(await stored.body());
  expect(doc.getTitle()).toBe('Delivery receipt');
  expect(doc.getPages().map(p => p.getWidth() > p.getHeight())).toEqual([true, false]);
  await expect(page.locator('[data-testid=documents-row]:visible').filter({ hasText: 'Delivery receipt.pdf' })).toHaveCount(1);
});

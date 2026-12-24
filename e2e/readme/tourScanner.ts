import { expect, type Page } from '@playwright/test';
import sharp from 'sharp';

// A tilted delivery slip goes through the real edge detector and crop controls.
const ticket = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="520">
  <defs>
    <linearGradient id="desk" x2="1" y2="1">
      <stop stop-color="#ad9177"/><stop offset="1" stop-color="#675346"/>
    </linearGradient>
  </defs>
  <rect width="1000" height="520" fill="url(#desk)"/>
  <g transform="rotate(-4 500 260)" font-family="Arial, sans-serif" font-size="30" fill="#20364b">
    <rect x="75" y="75" width="860" height="390" fill="#241a12" opacity=".4"/>
    <rect x="70" y="65" width="860" height="390" fill="#fffdf6"/>
    <text x="112" y="140" font-size="52" font-weight="bold">Delivery ticket</text>
    <text x="886" y="137" text-anchor="end" font-weight="bold">DT-2084</text>
    <text x="112" y="190">Meridian Dental</text>
    <text x="886" y="190" text-anchor="end">PO-1042</text>
    <rect x="110" y="220" width="780" height="54" fill="#dce7eb"/>
    <g font-size="23" font-weight="bold">
      <text x="130" y="255">MATERIAL</text><text x="850" y="255" text-anchor="end">DELIVERED</text>
    </g>
    <path d="M110 342H890 M110 409H890" stroke="#a3b3bc" stroke-width="2"/>
    <text x="130" y="319">Exterior panels</text><text x="850" y="319" text-anchor="end">8 sheets</text>
    <text x="130" y="387" font-size="24">Received at the north loading dock</text>
  </g>
</svg>`;

export async function captureScanner(page: Page, capture: (name: string, clip: {
  x: number; y: number; width: number; height: number;
}) => Promise<void>) {
  await page.goto('/documents');
  await page.getByTestId('documents-scan').click();
  await page.getByTestId('scan-camera').setInputFiles({
    name: 'ticket.jpg', mimeType: 'image/jpeg', buffer: await sharp(Buffer.from(ticket)).jpeg({ quality: 95 }).toBuffer(),
  });
  const auto = page.getByRole('button', { name: 'Auto', exact: true });
  await expect(auto).toBeEnabled();
  await auto.click({ trial: true });
  await page.mouse.move(0, 0);
  const { x, y, width } = (await page.getByAltText('Original page').boundingBox())!;
  // Frame all four handles and the row of controls below them.
  await capture('scanner', { x: x - 39, y: y - 28, width: width + 78, height: (width + 78) * 10 / 16 });
}

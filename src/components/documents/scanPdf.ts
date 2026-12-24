import { detectPaper, fullFrame, rectify, type Crop } from './scanGeometry';

export interface ScanPhoto {
  file: File;
  turns: number;
  detected: Crop | null;
  crop: Crop;
  brighten: boolean;
}

export interface ScannedPage extends ScanPhoto {
  jpeg: Blob;
  thumbnail: string;
}

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('This phone could not process the image. Try a smaller photo.');
  return ctx;
}

function shrink(image: HTMLCanvasElement, longest: number) {
  const scale = Math.min(1, longest / Math.max(image.width, image.height));
  const ctx = makeCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height);
  return ctx;
}

// The native image decoder applies phone EXIF orientation. Keep the original
// File (not its decoded pixels) for re-cropping, and release canvases promptly
// because several full camera frames can exhaust mobile Safari's canvas budget.
async function withPhoto<T>(file: File, turns: number, longest: number, work: (ctx: CanvasRenderingContext2D) => Promise<T> | T) {
  if (file.type === 'image/svg+xml') throw new Error('Choose a photo, such as a JPEG or PNG.');
  const img = new Image();
  const url = URL.createObjectURL(file);
  try {
    img.src = url;
    try { await img.decode(); }
    catch { throw new Error('This photo could not be opened. Try taking a new photo or choosing a JPEG or PNG.'); }
    if (Math.min(img.naturalWidth, img.naturalHeight) < 32) throw new Error('Choose a larger photo.');
    const scale = Math.min(1, longest / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
    const ctx = turns % 2 ? makeCanvas(h, w) : makeCanvas(w, h);
    try {
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      ctx.translate(ctx.canvas.width / 2, ctx.canvas.height / 2);
      ctx.rotate(turns * Math.PI / 2);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, -w / 2, -h / 2, w, h);
      img.removeAttribute('src');
      return await work(ctx);
    } finally { ctx.canvas.width = 0; }
  } finally { URL.revokeObjectURL(url); }
}

export async function preparePhoto(file: File, previous?: ScanPhoto) {
  const turns = previous?.turns ?? 0;
  return withPhoto(file, turns, 1000, ctx => {
    const { width, height } = ctx.canvas;
    const small = shrink(ctx.canvas, 384);
    const detected = previous ? previous.detected : detectPaper(small.getImageData(0, 0, small.canvas.width, small.canvas.height));
    small.canvas.width = 0;
    const photo: ScanPhoto = previous ?? { file, turns, detected, crop: detected ?? fullFrame, brighten: false };
    return { photo, preview: ctx.canvas.toDataURL('image/jpeg', 0.9), ratio: width / height };
  });
}

export async function renderPage(photo: ScanPhoto): Promise<ScannedPage> {
  return withPhoto(photo.file, photo.turns, 2300, async ctx => {
    const { width, height } = ctx.canvas;
    const { crop } = photo;
    const length = (i: number, j: number) => Math.hypot(
      width * (crop[i].x - crop[j].x), height * (crop[i].y - crop[j].y),
    );
    const w = Math.round(Math.max(length(0, 1), length(3, 2)));
    const h = Math.round(Math.max(length(0, 3), length(1, 2)));
    const dest = makeCanvas(w, h);
    try {
      const pixels = dest.createImageData(w, h);
      rectify(ctx.getImageData(0, 0, width, height), crop, pixels, photo.brighten);
      dest.putImageData(pixels, 0, 0);
      const small = shrink(dest.canvas, 260);
      const thumbnail = small.canvas.toDataURL('image/jpeg', 0.82);
      small.canvas.width = 0;
      const jpeg = await new Promise<Blob>((resolve, reject) => {
        dest.canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not save this page. Try a smaller photo.')),
          'image/jpeg', 0.89);
      });
      return { ...photo, jpeg, thumbnail };
    } finally { dest.canvas.width = 0; }
  });
}

export const scanName = (name: string) => name.trim().replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]/g, '-').trim();

export async function makeScanPdf(pages: ScannedPage[], name: string): Promise<File> {
  if (!pages.length || !scanName(name)) throw new Error('Add a page and a file name first.');
  if (pages.reduce((size, p) => size + p.jpeg.size, 0) > 99 * 1024 * 1024) {
    throw new Error('This scan is too large for one upload. Remove some pages and scan them separately.');
  }
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  pdf.setTitle(scanName(name));
  for (const { jpeg } of pages) {
    const image = await pdf.embedJpg(await jpeg.arrayBuffer());
    // Fit a printable Letter page without stretching the cropped document.
    const [w, h] = image.width > image.height ? [792, 612] : [612, 792];
    const page = pdf.addPage([w, h]);
    const { width, height } = image.scaleToFit(w - 24, h - 24);
    page.drawImage(image, { x: (w - width) / 2, y: (h - height) / 2, width, height });
  }
  const bytes = await pdf.save();
  return new File([bytes as Uint8Array<ArrayBuffer>], scanName(name) + '.pdf', { type: 'application/pdf' });
}

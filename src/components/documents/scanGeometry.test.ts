import { describe, expect, it } from 'vitest';
import { detectPaper, fullFrame, rectify, rotateCrop, validCrop, type Crop } from './scanGeometry';
import { scanName } from './scanPdf';

function pixels(width: number, height: number, color: (x: number, y: number) => number): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = color(x, y);
    data.set([v, v, v, 255], (y * width + x) * 4);
  }
  return { width, height, data } as ImageData;
}

describe('scan to PDF', () => {
  it('identifies the outer edges of a skewed page despite uneven light and printing', () => {
    const corners: Crop = [{ x: 48, y: 19 }, { x: 204, y: 43 }, { x: 255, y: 310 }, { x: 21, y: 323 }];
    const data = pixels(280, 360, (x, y) => {
      const inside = corners.every((p, i) => {
        const q = corners[(i + 1) % 4];
        return (q.x - p.x) * (y - p.y) > (q.y - p.y) * (x - p.x);
      });
      const noise = ((x * 331 + y * 251) % 19) - 9;
      if (!inside) return 38 + x * 0.15 + noise;
      if (x >= 68 && x <= 190 && x % 10 < 8 && y > 60 && y < 276 && y % 18 < 4) return 5;
      return 165 + y * 0.22 + noise;
    });
    const found = detectPaper(data);
    expect(found).not.toBeNull();
    corners.forEach((p, i) => {
      expect(Math.abs(p.x - found![i].x * data.width)).toBeLessThan(6);
      expect(Math.abs(p.y - found![i].y * data.height)).toBeLessThan(6);
    });
  });

  it('avoids cropping a featureless or incomplete page', () => {
    expect(detectPaper(pixels(220, 300, () => 255))).toBeNull();
    expect(detectPaper(pixels(220, 300, (x, y) => x > 18 && x < 182 && y > 40 ? 215 : 55))).toBeNull();
  });

  it('keeps crop handles convex, in bounds and attached to a rotated page', () => {
    expect(validCrop(fullFrame)).toBe(true);
    expect(rotateCrop(fullFrame)).toEqual(fullFrame);
    const [a, b, c, d] = fullFrame;
    expect(validCrop([b, a, c, d])).toBe(false);
    expect(validCrop([{ x: 0.8, y: 0.7 }, b, c, d])).toBe(false);
    expect(validCrop([{ x: -0.1, y: 0.2 }, b, c, d])).toBe(false);
    expect(rotateCrop([{ x: 0.12, y: 0.20 }, b, c, d])[1]).toEqual({ x: 0.80, y: 0.12 });
  });

  it('samples all pixels exactly for a full frame and projects the center to the diagonal intersection', () => {
    const input = pixels(100, 100, (_, y) => y * 2);
    const output = pixels(100, 100, () => 0);
    rectify(input, fullFrame, output, false);
    expect(output.data.every((v, i) => v === input.data[i])).toBe(true);
    const center = pixels(1, 1, () => 0);
    // Top edge half as wide as bottom. Their diagonals meet 1/3 down.
    rectify(input, [{ x: 0.25, y: 0 }, { x: 0.75, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], center, false);
    expect(center.data[0]).toBe(66);
  });

  it('normalizes the PDF name for downloads', () => {
    expect(scanName('  05/24: ticket.PDF  ')).toBe('05-24- ticket');
    expect(scanName(' .pdf  ')).toBe('');
  });
});

// Scanner coordinates are normalized to the camera image, clockwise from the
// top left. The preview, handle gestures and full-resolution warp share them.
export type Corner = { x: number; y: number };
export type Crop = [Corner, Corner, Corner, Corner];
export const fullFrame: Crop = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

export function rotateCrop([a,b,c,d]: Crop): Crop {
  const turn = (p: Corner) => ({ x: 1 - p.y, y: p.x });
  return [turn(d), turn(a), turn(b), turn(c)];
}

export function validCrop(crop: Crop): boolean {
  return crop.every((a, i) => {
    const b = crop[(i + 1) % 4], c = crop[(i + 2) % 4];
    // Keep the crop convex and non-degenerate even during a drag.
    return a.x >= 0 && a.x <= 1 && a.y >= 0 && a.y <= 1 &&
      (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0.006;
  });
}

type Edge = { slope: number; intercept: number; votes: number };

// Each high-contrast pixel votes for nearby line directions in a small Hough
// accumulator. Working on a thumbnail keeps this independent of camera size.
// Swap the axes to find vertical edges with the same code.
function edgePairs(grey: Float32Array, w: number, h: number, vertical: boolean) {
  const span = vertical ? h : w, depth = vertical ? w : h;
  const steps = 20;
  const slopes = Array.from({ length: 2 * steps + 1 }, (_, i) => Math.tan((i - steps) * Math.PI / 90));
  const votes = slopes.map(() => new Float32Array(depth));
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const dx = grey[i + 1] - grey[i - 1], dy = grey[i + w] - grey[i - w];
      const across = vertical ? dx : dy, along = vertical ? dy : dx;
      if (Math.abs(across) < 7 || Math.abs(along) > 1.5 * Math.abs(across)) continue;
      const peak = steps + Math.round(Math.atan(-along / across) * 90 / Math.PI);
      const u = (vertical ? y : x) - span / 2, v = vertical ? x : y;
      for (let s = Math.max(0, peak - 6); s <= Math.min(2 * steps, peak + 6); s++) {
        const bin = Math.round(v - slopes[s] * u);
        if (bin > 0 && bin < depth - 1) votes[s][bin] += Math.min(Math.abs(across), 50);
      }
    }
  }
  const candidates: Edge[] = [];
  for (let s = 0; s < slopes.length; s++) {
    const row = votes[s];
    for (let b = 1; b < depth - 1; b++) {
      const weight = row[b - 1] + row[b] + row[b + 1];
      if (weight < span * 3 || row[b] < row[b - 1] || row[b] < row[b + 1]) continue;
      candidates.push({ slope: slopes[s], intercept: b - slopes[s] * span / 2, votes: weight });
    }
  }
  candidates.sort((a, b) => b.votes - a.votes);
  const sides: [Edge[], Edge[]] = [[], []];
  for (const e of candidates) {
    const side = sides[e.intercept + e.slope * span / 2 < depth / 2 ? 0 : 1];
    if (side.length >= 6) continue;
    if (side.some(o => Math.abs(o.intercept - e.intercept) +
        Math.abs(o.intercept - e.intercept + (o.slope - e.slope) * span) < 14)) continue;
    side.push(e);
  }
  return sides;
}

// Score continuous changes *across* an edge. Interior lettering often has
// stronger gradients than paper but it alternates direction or stops early.
function support(grey: Float32Array, w: number, h: number, a: Corner, b: Corner) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const dist = Math.hypot(dx, dy);
  const nx = -dy / dist, ny = dx / dist;
  const sample = (x: number, y: number) => grey[
    Math.max(0, Math.min(h - 1, Math.round(y))) * w + Math.max(0, Math.min(w - 1, Math.round(x)))
  ];
  let positive = 0, negative = 0;
  for (let i = 1; i <= 25; i++) {
    const x = a.x + dx * i / 26, y = a.y + dy * i / 26;
    const delta = sample(x + 3 * nx, y + 3 * ny) - sample(x - 3 * nx, y - 3 * ny);
    if (delta > 10) positive += Math.min(1, delta / 38);
    if (delta < -10) negative += Math.min(1, -delta / 38);
  }
  return Math.max(positive, negative) / 25;
}

/** Return null when four page edges aren't distinct enough to crop safely. */
export function detectPaper({ data, width: w, height: h }: Pick<ImageData, 'data' | 'width' | 'height'>): Crop | null {
  const luma = new Float32Array(w * h);
  for (let i = 0; i < luma.length; i++) {
    luma[i] = (data[4*i] + 2 * data[4*i+1] + data[4*i+2]) / 4;
  }
  const grey = luma.slice();
  for (let i = w + 1; i < luma.length - w - 1; i++) {
    if (i % w === 0 || i % w === w - 1) continue;
    grey[i] = (luma[i - 1] + luma[i + 1] + luma[i - w] + luma[i + w] + 4 * luma[i]) / 8;
  }
  const [tops, bottoms] = edgePairs(grey, w, h, false);
  const [lefts, rights] = edgePairs(grey, w, h, true);
  const intersect = (hor: Edge, vert: Edge): Corner => {
    const x = (vert.slope * hor.intercept + vert.intercept) / (1 - vert.slope * hor.slope);
    return { x, y: hor.slope * x + hor.intercept };
  };
  let best = 0, result: Crop | null = null;
  for (const top of tops) for (const bottom of bottoms) {
    for (const left of lefts) for (const right of rights) {
      const pts = [intersect(top, left), intersect(top, right), intersect(bottom, right), intersect(bottom, left)];
      if (pts.some(p => p.x < -2 || p.x > w + 2 || p.y < -2 || p.y > h + 2)) continue;
      const crop = pts.map(p => ({
        x: Math.max(0, Math.min(1, (p.x + 0.5) / w)), y: Math.max(0, Math.min(1, (p.y + 0.5) / h)),
      })) as Crop;
      if (!validCrop(crop)) continue;
      const [a, b, c, d] = crop;
      const area = ((c.x - a.x) * (d.y - b.y) - (c.y - a.y) * (d.x - b.x)) / 2;
      if (area < 0.1) continue;
      const sides = pts.map((p, i) => support(grey, w, h, p, pts[(i + 1) % 4]));
      const weakest = Math.min(...sides);
      const mean = sides.reduce((sum, n) => sum + n, 0) / 4;
      if (weakest < 0.38 || mean < 0.56) continue;
      const score = mean + weakest * 0.3 + area * 0.65;
      if (score > best) { best = score; result = crop; }
    }
  }
  return result;
}

// Project a rectangle back onto the photographed quadrilateral. Interpolating
// opposite sides independently would bend lines on a tilted page.
export function rectify(source: ImageData, crop: Crop, output: ImageData, brighten: boolean) {
  const { data, width: w, height: h } = source;
  const [a, b, c, d] = crop;
  const dx = a.x - b.x + c.x - d.x, dy = a.y - b.y + c.y - d.y;
  const det = (b.x - c.x) * (d.y - c.y) - (d.x - c.x) * (b.y - c.y);
  const g = (dx * (d.y - c.y) - dy * (d.x - c.x)) / det;
  const k = (dy * (b.x - c.x) - dx * (b.y - c.y)) / det;
  const ux = (1 + g) * b.x - a.x, vx = (1 + k) * d.x - a.x;
  const uy = (1 + g) * b.y - a.y, vy = (1 + k) * d.y - a.y;
  let out = 0;
  for (let row = 0; row < output.height; row++) {
    const v = (row + 0.5) / output.height;
    for (let col = 0; col < output.width; col++) {
      const u = (col + 0.5) / output.width;
      const z = 1 + g * u + k * v;
      const x = Math.max(0, Math.min(w - 1, w * (a.x + u * ux + v * vx) / z - 0.5));
      const y = Math.max(0, Math.min(h - 1, h * (a.y + u * uy + v * vy) / z - 0.5));
      const l = Math.min(w - 2, Math.floor(x)), t = Math.min(h - 2, Math.floor(y));
      const fx = x - l, fy = y - t;
      const offset = 4 * (t * w + l);
      for (let channel = 0; channel < 3; channel++) {
        const p = offset + channel, q = p + 4 * w;
        const value = (data[p] * (1 - fx) + data[p + 4] * fx) * (1 - fy)
          + (data[q] * (1 - fx) + data[q + 4] * fx) * fy;
        output.data[out++] = brighten ? (value - 16) * 1.25 : value;
      }
      output.data[out++] = 255;
    }
  }
}

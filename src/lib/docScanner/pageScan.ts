/**
 * Turns a phone photo of a page into something like a scan: finds the page,
 * crops off the desk around it, squares it up, and whitens the paper so the
 * print stands out. All in the browser.
 */

export type Point = { x: number; y: number };

/** The page's corners as fractions of the photo: top left, top right, bottom right, bottom left. */
export type Corners = [Point, Point, Point, Point];

export type Rotation = 0 | 90 | 180 | 270;

export const WHOLE_PHOTO: Corners = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 }
];

/** Photos are worked on no bigger than this on their long side. */
const SOURCE_MAX_SIDE = 3000;
/** Finished pages are no bigger than this - the same as photos filed as they are. */
const PAGE_MAX_SIDE = 2200;
const PAGE_JPEG_QUALITY = 0.75;
/** The page is found on a copy this small; plenty for its outline and quick on a phone. */
const DETECT_SIDE = 320;
/** A bright patch smaller than this share of the photo isn't taken for the page. */
const MIN_PAGE_SHARE = 0.15;
/** Paper's brightness is estimated over squares this big (px), wider than any printed stroke. */
const BACKGROUND_BLOCK = 24;
/** After dividing by the paper's brightness: at or below this is full black, at or above full white. */
const INK_LEVEL = 0.3;
const PAPER_LEVEL = 0.9;

const context2d = (canvas: HTMLCanvasElement) => {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser can't draw the photo");
  return context;
};

const newCanvas = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
};

/** The photo drawn upright (browsers apply the camera's orientation) at a workable size. */
export const loadPhoto = async (file: Blob, maxSide = SOURCE_MAX_SIDE) => {
  const bitmap = await createImageBitmap(file);
  const ratio = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = newCanvas(bitmap.width * ratio, bitmap.height * ratio);
  context2d(canvas).drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
};

const toGray = (data: Uint8ClampedArray) => {
  const gray = new Float32Array(data.length / 4);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  }
  return gray;
};

/** Otsu's threshold: the brightness that best splits the pixels into two groups. */
const otsu = (gray: Float32Array) => {
  const histogram = new Array<number>(256).fill(0);
  for (const g of gray) histogram[Math.min(255, Math.round(g))]++;

  const total = gray.length;
  const sumAll = histogram.reduce((s, n, i) => s + n * i, 0);
  let sumBelow = 0;
  let countBelow = 0;
  let best = { threshold: 128, spread: -1 };

  for (let t = 0; t < 256; t++) {
    countBelow += histogram[t];
    if (!countBelow || countBelow === total) continue;
    sumBelow += histogram[t] * t;
    const meanBelow = sumBelow / countBelow;
    const meanAbove = (sumAll - sumBelow) / (total - countBelow);
    const spread = countBelow * (total - countBelow) * (meanBelow - meanAbove) ** 2;
    if (spread > best.spread) best = { threshold: t, spread };
  }

  return best.threshold;
};

/**
 * Where the page is: the biggest bright patch, standing out from a darker desk.
 * Its corners are its furthest points along the two diagonals, which holds for
 * a page held up to about 30 degrees off square - past that, or on a pale desk,
 * the corners can be dragged into place. Falls back to the whole photo.
 */
export const findPage = (photo: HTMLCanvasElement): Corners => {
  const ratio = DETECT_SIDE / Math.max(photo.width, photo.height);
  const small = newCanvas(photo.width * ratio, photo.height * ratio);
  const context = context2d(small);
  // Shrinking this far averages away print and paper texture on its own.
  context.drawImage(photo, 0, 0, small.width, small.height);
  const { width, height } = small;
  const gray = toGray(context.getImageData(0, 0, width, height).data);
  const threshold = otsu(gray);

  // Bright patches, labelled by flooding from each unlabelled bright pixel.
  const label = new Int32Array(gray.length);
  const stack: number[] = [];
  let biggest = { label: 0, size: 0 };
  let next = 0;

  for (let start = 0; start < gray.length; start++) {
    if (label[start] || gray[start] <= threshold) continue;
    next++;
    let size = 0;
    label[start] = next;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      size++;
      const x = i % width;
      const neighbours = [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width];
      for (const n of neighbours) {
        if (n >= 0 && n < gray.length && !label[n] && gray[n] > threshold) {
          label[n] = next;
          stack.push(n);
        }
      }
    }
    if (size > biggest.size) biggest = { label: next, size };
  }

  if (biggest.size < gray.length * MIN_PAGE_SHARE) return WHOLE_PHOTO;

  let tl = { at: 0, score: Infinity };
  let br = { at: 0, score: -Infinity };
  let tr = { at: 0, score: -Infinity };
  let bl = { at: 0, score: Infinity };
  for (let i = 0; i < label.length; i++) {
    if (label[i] !== biggest.label) continue;
    const x = i % width;
    const y = Math.floor(i / width);
    if (x + y < tl.score) tl = { at: i, score: x + y };
    if (x + y > br.score) br = { at: i, score: x + y };
    if (x - y > tr.score) tr = { at: i, score: x - y };
    if (x - y < bl.score) bl = { at: i, score: x - y };
  }

  const point = (i: number) => ({ x: (i % width) / (width - 1), y: Math.floor(i / width) / (height - 1) });
  return [point(tl.at), point(tr.at), point(br.at), point(bl.at)];
};

/** Solves the 8x8 system for the projection taking the page's rectangle onto the photo. */
const projection = (from: Point[], to: Point[]) => {
  const rows: number[][] = [];
  from.forEach(({ x: u, y: v }, i) => {
    const { x, y } = to[i];
    rows.push([u, v, 1, 0, 0, 0, -u * x, -v * x, x]);
    rows.push([0, 0, 0, u, v, 1, -u * y, -v * y, y]);
  });

  // Gaussian elimination with partial pivoting.
  for (let col = 0; col < 8; col++) {
    let pivot = col;
    for (let r = col + 1; r < 8; r++) if (Math.abs(rows[r][col]) > Math.abs(rows[pivot][col])) pivot = r;
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    for (let r = 0; r < 8; r++) {
      if (r === col) continue;
      const f = rows[r][col] / rows[col][col];
      for (let c = col; c < 9; c++) rows[r][c] -= f * rows[col][c];
    }
  }
  return rows.map((row, i) => row[8] / row[i]);
};

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Cuts the page out of the photo and squares it up. */
const straighten = (photo: HTMLCanvasElement, corners: Corners) => {
  const quad = corners.map((c) => ({ x: c.x * photo.width, y: c.y * photo.height }));
  const [tl, tr, br, bl] = quad;
  let width = Math.max(distance(tl, tr), distance(bl, br));
  let height = Math.max(distance(tl, bl), distance(tr, br));
  const ratio = Math.min(1, PAGE_MAX_SIDE / Math.max(width, height));
  width = Math.max(1, Math.round(width * ratio));
  height = Math.max(1, Math.round(height * ratio));

  const h = projection(
    [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height }
    ],
    quad
  );

  const src = context2d(photo).getImageData(0, 0, photo.width, photo.height).data;
  const page = newCanvas(width, height);
  const context = context2d(page);
  const out = context.createImageData(width, height);
  const maxX = photo.width - 1;
  const maxY = photo.height - 1;

  // Each page pixel, from the four photo pixels around where it lands.
  const stride = photo.width * 4;
  for (let v = 0; v < height; v++) {
    const pv = v + 0.5;
    for (let u = 0; u < width; u++) {
      const pu = u + 0.5;
      const w = h[6] * pu + h[7] * pv + 1;
      const sx = Math.min(maxX, Math.max(0, (h[0] * pu + h[1] * pv + h[2]) / w - 0.5));
      const sy = Math.min(maxY, Math.max(0, (h[3] * pu + h[4] * pv + h[5]) / w - 0.5));
      const x0 = sx | 0;
      const y0 = sy | 0;
      const fx = sx - x0;
      const fy = sy - y0;
      const a = y0 * stride + x0 * 4;
      const b = x0 < maxX ? a + 4 : a;
      const c = y0 < maxY ? a + stride : a;
      const d = x0 < maxX ? c + 4 : c;
      const o = (v * width + u) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const top = src[a + ch] + (src[b + ch] - src[a + ch]) * fx;
        const bottom = src[c + ch] + (src[d + ch] - src[c + ch]) * fx;
        out.data[o + ch] = top + (bottom - top) * fy;
      }
      out.data[o + 3] = 255;
    }
  }

  context.putImageData(out, 0, 0);
  return page;
};

/**
 * Whitens the paper and darkens the print, evening out shadows: each pixel is
 * divided by how bright the paper around it is, so a shadowed corner comes
 * out as white as the rest. Grey print stays grey rather than vanishing.
 */
const cleanUp = (page: HTMLCanvasElement) => {
  const { width, height } = page;
  const context = context2d(page);
  const image = context.getImageData(0, 0, width, height);
  const gray = toGray(image.data);

  // The brightest pixel in each square is paper, whatever's printed on it.
  const cols = Math.ceil(width / BACKGROUND_BLOCK);
  const rows = Math.ceil(height / BACKGROUND_BLOCK);
  const paper = new Float32Array(cols * rows);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const b = Math.floor(y / BACKGROUND_BLOCK) * cols + Math.floor(x / BACKGROUND_BLOCK);
      if (gray[y * width + x] > paper[b]) paper[b] = gray[y * width + x];
    }
  }

  // Smoothed over neighbouring squares, so one square full of print doesn't stand out.
  const smooth = new Float32Array(paper.length);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      let n = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) {
            sum += paper[rr * cols + cc];
            n++;
          }
        }
      }
      smooth[r * cols + c] = Math.max(1, sum / n);
    }
  }

  // Between square centres, the paper's brightness is blended.
  const at = (r: number, c: number) =>
    smooth[Math.min(rows - 1, Math.max(0, r)) * cols + Math.min(cols - 1, Math.max(0, c))];
  for (let y = 0; y < height; y++) {
    const fr = y / BACKGROUND_BLOCK - 0.5;
    const r0 = Math.floor(fr);
    const ty = fr - r0;
    for (let x = 0; x < width; x++) {
      const fc = x / BACKGROUND_BLOCK - 0.5;
      const c0 = Math.floor(fc);
      const tx = fc - c0;
      const background =
        (at(r0, c0) * (1 - tx) + at(r0, c0 + 1) * tx) * (1 - ty) +
        (at(r0 + 1, c0) * (1 - tx) + at(r0 + 1, c0 + 1) * tx) * ty;
      const level = (gray[y * width + x] / background - INK_LEVEL) / (PAPER_LEVEL - INK_LEVEL);
      const value = 255 * Math.min(1, Math.max(0, level));
      const o = (y * width + x) * 4;
      image.data[o] = image.data[o + 1] = image.data[o + 2] = value;
    }
  }

  context.putImageData(image, 0, 0);
};

const rotate = (page: HTMLCanvasElement, rotation: Rotation) => {
  if (!rotation) return page;
  const sideways = rotation === 90 || rotation === 270;
  const turned = newCanvas(sideways ? page.height : page.width, sideways ? page.width : page.height);
  const context = context2d(turned);
  context.translate(turned.width / 2, turned.height / 2);
  context.rotate((rotation * Math.PI) / 180);
  context.drawImage(page, -page.width / 2, -page.height / 2);
  return turned;
};

export const toJpeg = (canvas: HTMLCanvasElement, quality = PAGE_JPEG_QUALITY) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not save the page"))), "image/jpeg", quality)
  );

/** The finished page from a photo, as a JPEG. */
export const scanPage = async (
  photo: HTMLCanvasElement,
  { corners, rotation, clean }: { corners: Corners; rotation: Rotation; clean: boolean }
) => {
  const page = straighten(photo, corners);
  if (clean) cleanUp(page);
  return toJpeg(rotate(page, rotation));
};

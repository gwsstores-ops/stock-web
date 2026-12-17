import type { Box, OcrWord } from "./types";

/**
 * Reads a document in the browser: page 1's words with their positions (for
 * the template fields) and every page's text (for search).
 *
 * A PDF's own text layer is used when it has one; scans are rendered and read
 * with Tesseract. Photos are first turned into a PDF so everything is stored
 * the same way.
 */

/** Below this many words a page is treated as a scan rather than a text PDF. */
const TEXT_LAYER_MIN_WORDS = 12;

/** Pages are rendered this wide for OCR - about 290 dpi on A4. */
const OCR_WIDTH = 2400;

/**
 * Each field's box is read again on its own, drawn this many times larger
 * than for the whole page. Small print reads far better that way.
 */
const ZONE_ZOOM = 2;

/**
 * A little room around a field's box, as a fraction of the page - more across
 * than down, since a box drawn tight round a short value can clip its first
 * letter on another scan, while the next line is close below.
 */
const ZONE_MARGIN_X = 0.008;
const ZONE_MARGIN_Y = 0.003;

/**
 * Grey print (e.g. the picking list header) is scanned as a pattern of dots,
 * which OCR can't read, along with specks of dirt. Blurring a close-up by this
 * many pixels and making it black and white again joins the dots into solid
 * letters and fades the specks out.
 */
const ZONE_CLEAN_RADIUS = 3;

/** After that blur, anything darker than this (0-255) is printed. */
const ZONE_CLEAN_THRESHOLD = 200;

/**
 * Two readings of a page overlapping by more than this share of the smaller
 * word are the same word.
 */
const SAME_WORD_OVERLAP = 0.3;

/** A word read with less confidence than this (0-100) gives way to any surer word it touches. */
const WEAK_WORD_CONF = 30;

/** Photos are shrunk to this on their long side before going into the PDF. */
const PHOTO_MAX_SIDE = 2200;
const PHOTO_JPEG_QUALITY = 0.72;

/** See src/lib/containers/extract.ts - scans often use JBIG2 images, which need these. */
const PDFJS_WASM_URL = "/pdfjs-wasm/";

export type ZoneReading = { text: string; conf: number };

export type ReadResult = {
  pages: number;
  /** Page 1 as rendered, for showing the boxes on. */
  image: HTMLCanvasElement;
  words: OcrWord[];
  text: string;
  /**
   * Reads one area of a scanned page 1 again, close up: as scanned, then
   * cleaned up. Null when page 1 is typed text rather than a scan.
   */
  readZone: ((box: Box) => Promise<ZoneReading[]>) | null;
  /** Frees the PDF once the zones have been read. */
  close: () => Promise<void>;
};

export type ReadProgress = { page: number; pages: number; stage: "text" | "ocr" };

type PdfJs = typeof import("pdfjs-dist");
type TesseractWorker = Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>>;

let pdfjsPromise: Promise<PdfJs> | null = null;
let workerPromise: Promise<TesseractWorker> | null = null;

const loadPdfJs = () => {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      return pdfjs;
    });
  }
  return pdfjsPromise;
};

/** One OCR worker for the whole session; starting one takes a few seconds. */
const loadWorker = () => {
  if (!workerPromise) {
    workerPromise = import("tesseract.js").then(({ createWorker }) => createWorker("eng"));
  }
  return workerPromise;
};

type TessWord = { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } };
type TessBlock = { paragraphs: { lines: { words: TessWord[] }[] }[] };

/** Tesseract page layouts: 3 finds the layout itself, 6 is one block, 7 one line. */
type Layout = "3" | "6" | "7";

const ocrCanvas = async (
  canvas: HTMLCanvasElement,
  layout: Layout = "3"
): Promise<{ words: OcrWord[]; text: string; conf: number }> => {
  const worker = await loadWorker();
  await worker.setParameters({ tessedit_pageseg_mode: layout as never });
  // Word boxes only come back when blocks output is asked for explicitly.
  const result = await worker.recognize(canvas, {}, { blocks: true, text: true });
  const blocks = ((result.data as unknown as { blocks?: TessBlock[] | null }).blocks ?? []) as TessBlock[];
  const { width, height } = canvas;

  const words = blocks
    .flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)))
    .filter((w) => w.text.trim())
    .map((w) => ({
      text: w.text,
      conf: Math.round(w.confidence),
      box: {
        x: w.bbox.x0 / width,
        y: w.bbox.y0 / height,
        w: (w.bbox.x1 - w.bbox.x0) / width,
        h: (w.bbox.y1 - w.bbox.y0) / height
      }
    }));

  return { words, text: result.data.text ?? "", conf: result.data.confidence };
};

const overlap = (a: Box, b: Box) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.max(Math.min(a.w * a.h, b.w * b.h), 1e-9);
};

/**
 * One set of words from two readings of the same page. Where they overlap the
 * surer word is kept, so a label one reading missed, or read as a line of
 * nonsense on top of the real one, comes from the other.
 */
const mergeReadings = (...readings: OcrWord[][]) => {
  const merged: OcrWord[] = [];
  for (const word of readings.flat().sort((a, b) => b.conf - a.conf)) {
    const limit = word.conf < WEAK_WORD_CONF ? 0 : SAME_WORD_OVERLAP;
    if (!merged.some((kept) => overlap(kept.box, word.box) > limit)) merged.push(word);
  }
  return merged;
};

/** See ZONE_CLEAN_RADIUS: a box blur, then back to black and white. */
const cleanScan = (canvas: HTMLCanvasElement) => {
  const context = canvas.getContext("2d");
  if (!context) return;
  const { width, height } = canvas;
  const image = context.getImageData(0, 0, width, height);
  const px = image.data;
  const r = ZONE_CLEAN_RADIUS;
  const span = r * 2 + 1;
  const grey = new Float32Array(width * height);
  const across = new Float32Array(width * height);
  const clampX = (x: number) => Math.min(width - 1, Math.max(0, x));
  const clampY = (y: number) => Math.min(height - 1, Math.max(0, y));

  for (let i = 0; i < grey.length; i += 1) {
    grey[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  }

  // Running sums along each row, then down each column.
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = 0;
    for (let x = -r; x <= r; x += 1) sum += grey[row + clampX(x)];
    for (let x = 0; x < width; x += 1) {
      across[row + x] = sum / span;
      sum += grey[row + clampX(x + r + 1)] - grey[row + clampX(x - r)];
    }
  }
  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let y = -r; y <= r; y += 1) sum += across[clampY(y) * width + x];
    for (let y = 0; y < height; y += 1) {
      const value = sum / span < ZONE_CLEAN_THRESHOLD ? 0 : 255;
      const i = (y * width + x) * 4;
      px[i] = px[i + 1] = px[i + 2] = value;
      sum += across[clampY(y + r + 1) * width + x] - across[clampY(y - r) * width + x];
    }
  }

  context.putImageData(image, 0, 0);
};

const readPdf = async (file: File, onProgress?: (p: ReadProgress) => void): Promise<ReadResult> => {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true, wasmUrl: PDFJS_WASM_URL }).promise;

  let image: HTMLCanvasElement | null = null;
  let firstWords: OcrWord[] = [];
  let scanned = false;
  const texts: string[] = [];

  for (let n = 1; n <= doc.numPages; n += 1) {
    onProgress?.({ page: n, pages: doc.numPages, stage: "text" });

    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: OCR_WIDTH / base.width });

    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser can't draw the page");

    // Page 1 is always drawn - it's shown with the boxes on it.
    if (n === 1) await page.render({ canvas, canvasContext: context, viewport }).promise;

    const words = textLayerWords(await page.getTextContent(), viewport);

    // A scan stamped with typed text (eg a cert with the GWS address and PO
    // added on top) has a text layer, but most of what's on it is the picture.
    if (words.length >= TEXT_LAYER_MIN_WORDS && !(await hasScanImage(page, pdfjs))) {
      texts.push(words.map((w) => w.text).join(" "));
      if (n === 1) firstWords = words;
    } else {
      onProgress?.({ page: n, pages: doc.numPages, stage: "ocr" });
      if (n !== 1) await page.render({ canvas, canvasContext: context, viewport }).promise;
      const read = await ocrCanvas(canvas);
      // Tesseract's own layout finding can skip a whole column (the item
      // descriptions, heat numbers). Reading the page again as one block picks
      // those up, so search sees both.
      const block = await ocrCanvas(canvas, "6");
      texts.push(words.map((w) => w.text).join(" "), read.text, block.text);
      if (n === 1) {
        // Text-layer words are sure (100), so they win where OCR read the same spot.
        firstWords = mergeReadings(words, read.words, block.words);
        scanned = true;
      }
    }

    if (n === 1) image = canvas;
    page.cleanup();
  }

  const readZone = async (box: Box): Promise<ZoneReading[]> => {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = (OCR_WIDTH * ZONE_ZOOM) / base.width;
    const full = page.getViewport({ scale });

    const x = Math.max(0, box.x - ZONE_MARGIN_X) * full.width;
    const y = Math.max(0, box.y - ZONE_MARGIN_Y) * full.height;
    const viewport = page.getViewport({ scale, offsetX: -x, offsetY: -y });

    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil((box.w + ZONE_MARGIN_X * 2) * full.width);
    canvas.height = Math.ceil((box.h + ZONE_MARGIN_Y * 2) * full.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser can't draw the page");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: context, viewport }).promise;

    // Taller than about two lines of print: read as a block rather than a line.
    const layout = box.h > 0.03 ? "6" : "7";
    const asScanned = await ocrCanvas(canvas, layout);
    cleanScan(canvas);
    const cleaned = await ocrCanvas(canvas, layout);
    return [asScanned, cleaned].map((read) => ({ text: read.text.trim(), conf: read.conf }));
  };

  return {
    pages: doc.numPages,
    image: image!,
    words: firstWords,
    text: texts.join("\n"),
    readZone: scanned ? readZone : null,
    close: () => doc.destroy()
  };
};

/** An image covering more than this share of the page makes it a scan, whatever text it carries. */
const SCAN_IMAGE_SHARE = 0.3;

type PdfPage = Awaited<ReturnType<Awaited<ReturnType<PdfJs["getDocument"]>["promise"]>["getPage"]>>;

/**
 * Whether the page draws a picture over a large part of it. The drawing steps
 * are followed with their transforms, since an image is drawn as a unit square
 * scaled up to its size on the page.
 */
const hasScanImage = async (page: PdfPage, pdfjs: PdfJs) => {
  const { OPS } = pdfjs;
  const { fnArray, argsArray } = await page.getOperatorList();
  const [x0, y0, x1, y1] = page.view;
  const pageArea = Math.abs((x1 - x0) * (y1 - y0));
  const images = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);

  const times = (m: number[], n: number[]) => [
    n[0] * m[0] + n[1] * m[2],
    n[0] * m[1] + n[1] * m[3],
    n[2] * m[0] + n[3] * m[2],
    n[2] * m[1] + n[3] * m[3],
    n[4] * m[0] + n[5] * m[2] + m[4],
    n[4] * m[1] + n[5] * m[3] + m[5]
  ];
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [];

  for (let i = 0; i < fnArray.length; i += 1) {
    const fn = fnArray[i];
    const args = argsArray[i] as unknown[] | null;
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() ?? ctm;
    else if (fn === OPS.transform) ctm = times(ctm, args as number[]);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      if (Array.isArray(args?.[0])) ctm = times(ctm, args[0] as number[]);
    } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
    else if (images.has(fn) && Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]) > pageArea * SCAN_IMAGE_SHARE) {
      return true;
    }
  }
  return false;
};

type TextItem = { str?: string; transform?: number[]; width?: number; height?: number };

/**
 * Splits a text-layer run into words, sharing its length out by characters.
 * Runs can go any way round (eg up the side of a page turned sideways), so
 * each word's corners are worked out along the run and the box is taken round
 * them. Positions are turned into fractions of the page, top-left based like OCR.
 */
const textLayerWords = (
  content: { items: unknown[] },
  viewport: { width: number; height: number; convertToViewportPoint: (x: number, y: number) => number[] }
): OcrWord[] => {
  const words: OcrWord[] = [];

  for (const raw of content.items as TextItem[]) {
    if (!raw.str?.trim() || !raw.transform) continue;

    const [a, b, c, d, e, f] = raw.transform;
    const along = Math.hypot(a, b) || 1;
    const up = Math.hypot(c, d) || 1;
    // Unit directions along the run and up the letters, in PDF space.
    const [ax, ay] = [a / along, b / along];
    const [ux, uy] = [c / up, d / up];
    const fontHeight = raw.height || up;
    const perChar = raw.str.length ? (raw.width ?? 0) / raw.str.length : 0;

    const corner = (chars: number, rise: number) =>
      viewport.convertToViewportPoint(e + ax * chars * perChar + ux * rise, f + ay * chars * perChar + uy * rise);

    let offset = 0;
    for (const part of raw.str.split(/(\s+)/)) {
      if (part.trim()) {
        const points = [
          corner(offset, 0),
          corner(offset + part.length, 0),
          corner(offset, fontHeight),
          corner(offset + part.length, fontHeight)
        ];
        const xs = points.map((p) => p[0]);
        const ys = points.map((p) => p[1]);
        const left = Math.min(...xs);
        const top = Math.min(...ys);
        words.push({
          text: part,
          conf: 100,
          box: {
            x: left / viewport.width,
            y: top / viewport.height,
            w: (Math.max(...xs) - left) / viewport.width,
            h: (Math.max(...ys) - top) / viewport.height
          }
        });
      }
      offset += part.length;
    }
  }

  return words;
};

const loadImage = (file: File) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Could not open ${file.name}`));
    };
    img.src = url;
  });

/** Shrinks a photo to a sensible size as a JPEG. A JPEG already small enough is kept as it is. */
const photoToJpeg = async (file: File) => {
  const img = await loadImage(file);
  if (file.type === "image/jpeg" && Math.max(img.naturalWidth, img.naturalHeight) <= PHOTO_MAX_SIDE) {
    return { bytes: new Uint8Array(await file.arrayBuffer()), width: img.naturalWidth, height: img.naturalHeight };
  }
  const ratio = Math.min(1, PHOTO_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.naturalWidth * ratio);
  canvas.height = Math.round(img.naturalHeight * ratio);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't draw the photo");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(img, 0, 0, canvas.width, canvas.height);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", PHOTO_JPEG_QUALITY)
  );
  if (!blob) throw new Error("Could not convert the photo");
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height };
};

/** Puts photos (one per page, in order) into a single PDF, each page sized to A4 width. */
export const photosToPdf = async (photos: File[], name: string): Promise<File> => {
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const A4_WIDTH = 595;

  for (const photo of photos) {
    const jpeg = await photoToJpeg(photo);
    const embedded = await pdf.embedJpg(jpeg.bytes);
    const height = (A4_WIDTH * jpeg.height) / jpeg.width;
    pdf.addPage([A4_WIDTH, height]).drawImage(embedded, { x: 0, y: 0, width: A4_WIDTH, height });
  }

  const bytes = await pdf.save();
  return new File([bytes as BlobPart], name, { type: "application/pdf" });
};

/** Puts the pages of one PDF into another, before its page at index at (0 = in front). */
export const joinPdfs = async (into: File, extra: File, at: number, name = into.name): Promise<File> => {
  const { PDFDocument } = await import("pdf-lib");
  const [base, added] = await Promise.all([
    PDFDocument.load(await into.arrayBuffer()),
    PDFDocument.load(await extra.arrayBuffer())
  ]);
  const joined = await PDFDocument.create();
  const basePages = await joined.copyPages(base, base.getPageIndices());
  const addedPages = await joined.copyPages(added, added.getPageIndices());
  for (const page of [...basePages.slice(0, at), ...addedPages, ...basePages.slice(at)]) joined.addPage(page);
  const bytes = await joined.save();
  return new File([bytes as BlobPart], name, { type: "application/pdf" });
};

/** Everything is stored as a PDF, so a single image is converted first. */
export const toPdf = async (file: File): Promise<File> => {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return file;
  if (!file.type.startsWith("image/")) throw new Error(`${file.name} isn't a PDF or a photo`);
  return photosToPdf([file], file.name.replace(/\.[^.]+$/, "") + ".pdf");
};

export const readDocument = (file: File, onProgress?: (p: ReadProgress) => void) =>
  readPdf(file, onProgress);

/** Draws page 1 of a stored PDF for viewing, without reading it. */
export const renderFirstPage = async (url: string, width = 1200) => {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ url, wasmUrl: PDFJS_WASM_URL }).promise;
  const page = await doc.getPage(1);
  const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't draw the page");
  await page.render({ canvas, canvasContext: context, viewport }).promise;
  await doc.destroy();
  return canvas.toDataURL("image/jpeg", 0.85);
};

/** Fetches a stored PDF back as a File, e.g. to read it again with another template. */
export const downloadAsFile = async (url: string, name: string) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error("Could not download the document");
  return new File([await res.blob()], name, { type: "application/pdf" });
};

export const sha256 = async (file: File) => {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
};

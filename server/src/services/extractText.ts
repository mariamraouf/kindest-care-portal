// Pulls readable text out of an uploaded document so it can be checked and filled in.
// Everything here runs on the portal's own server. No document leaves it.
//
//  - PDFs with a text layer: read directly.
//  - Scanned PDFs (pictures of pages): each of the first pages is turned into an image and read with OCR.
//  - Photos (JPG, PNG, WEBP, TIFF, HEIC where supported): cleaned up (straightened, greyscale, sharpened) and read with OCR.

import { createRequire } from "node:module";
import sharp from "sharp";
import { createWorker, type Worker } from "tesseract.js";

const require = createRequire(import.meta.url);
// @ts-expect-error no types for the inner module
const pdfParse = (await import("pdf-parse/lib/pdf-parse.js")).default as (b: Buffer) => Promise<{ text: string; numpages: number }>;

export type Extracted = { text: string; method: "text" | "ocr" | "none"; pages: number; ocrConfidence: number | null };

const IMAGE_EXT = /\.(jpe?g|png|webp|tiff?|heic|heif|gif|bmp)$/i;
const MAX_OCR_PAGES = 3;

// One OCR worker is kept warm and reused; OCR jobs run one at a time.
let workerPromise: Promise<Worker> | null = null;
let queue: Promise<unknown> = Promise.resolve();
function getWorker() {
  workerPromise ??= (async () => {
    const data = require("@tesseract.js-data/eng") as { langPath: string };
    const w = await createWorker("eng", 1, { langPath: data.langPath, gzip: true, cachePath: process.env.OCR_CACHE_DIR ?? "/tmp" });
    await w.setParameters({ preserve_interword_spaces: "1" });
    return w;
  })();
  return workerPromise;
}

async function ocrImage(img: Buffer): Promise<{ text: string; confidence: number }> {
  const run = async () => {
    // Clean the image up: fix rotation from the phone, greyscale, scale to a good size, sharpen.
    const prepared = await sharp(img, { failOn: "none" })
      .rotate()
      .greyscale()
      .resize({ width: 2000, withoutEnlargement: false, fit: "inside" })
      .normalise()
      .sharpen()
      .png()
      .toBuffer();
    const w = await getWorker();
    const out = await w.recognize(prepared);
    return { text: out.data.text ?? "", confidence: (out.data.confidence ?? 0) / 100 };
  };
  const p = queue.then(run, run);
  queue = p.catch(() => undefined);
  return p;
}

/**
 * A scanned PDF is a picture of each page wrapped in a PDF. This pulls those pictures straight out
 * (largest image on each page) so they can be read with OCR. No page rendering is needed.
 */
async function pdfPageImages(data: Buffer, maxPages: number): Promise<Buffer[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false, disableFontFace: true, verbosity: 0 }).promise;
  const out: Buffer[] = [];
  try {
    for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
      const page = await doc.getPage(i);
      const ops = await page.getOperatorList();
      type PdfImage = { width: number; height: number; data: Uint8ClampedArray | Uint8Array; kind: number } | null;
      let best: PdfImage = null;
      for (let k = 0; k < ops.fnArray.length; k++) {
        if (ops.fnArray[k] !== pdfjs.OPS.paintImageXObject) continue;
        const name = ops.argsArray[k][0] as string;
        const img: PdfImage = await new Promise<PdfImage>((resolve) => {
          const store = name.startsWith("g_") ? page.commonObjs : page.objs;
          try {
            store.get(name, (o: unknown) => resolve(o as PdfImage));
          } catch {
            resolve(null);
          }
        });
        if (img && img.data && (!best || img.width * img.height > best.width * best.height)) best = img;
      }
      if (!best) continue;
      // pdf.js image kinds: 1 = 1-bit greyscale, 2 = RGB, 3 = RGBA
      let raw: Buffer;
      let channels: 1 | 3 | 4;
      if (best.kind === 3) {
        raw = Buffer.from(best.data);
        channels = 4;
      } else if (best.kind === 2) {
        raw = Buffer.from(best.data);
        channels = 3;
      } else {
        // Unpack 1 bit per pixel into 1 byte per pixel.
        const rowBytes = Math.ceil(best.width / 8);
        raw = Buffer.alloc(best.width * best.height);
        for (let y = 0; y < best.height; y++) {
          for (let x = 0; x < best.width; x++) {
            const bit = (best.data[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1;
            raw[y * best.width + x] = bit ? 255 : 0;
          }
        }
        channels = 1;
      }
      out.push(await sharp(raw, { raw: { width: best.width, height: best.height, channels } }).png().toBuffer());
    }
  } finally {
    await doc.destroy();
  }
  return out;
}

export async function extractDocumentText(fileName: string, data: Buffer): Promise<Extracted> {
  const lower = fileName.toLowerCase();
  try {
    if (lower.endsWith(".pdf")) {
      let text = "";
      let pages = 1;
      try {
        const out = await pdfParse(data);
        text = String(out.text ?? "");
        pages = out.numpages ?? 1;
      } catch {
        /* fall through to OCR */
      }
      // A scanned PDF has little or no real text: read the page images instead.
      if (text.replace(/\s/g, "").length >= 40) return { text, method: "text", pages, ocrConfidence: null };
      const images = await pdfPageImages(data, MAX_OCR_PAGES);
      const results = [];
      for (const img of images) results.push(await ocrImage(img));
      const ocrText = results.map((r) => r.text).join("\n\n");
      const conf = results.length ? results.reduce((s, r) => s + r.confidence, 0) / results.length : 0;
      return { text: ocrText, method: ocrText.trim() ? "ocr" : "none", pages, ocrConfidence: conf };
    }
    if (IMAGE_EXT.test(lower)) {
      const r = await ocrImage(data);
      return { text: r.text, method: r.text.trim() ? "ocr" : "none", pages: 1, ocrConfidence: r.confidence };
    }
    if (/\.(txt|md|csv)$/i.test(lower)) return { text: data.toString("utf8"), method: "text", pages: 1, ocrConfidence: null };
  } catch (e) {
    console.error("Couldn't read document", fileName, (e as Error).message);
  }
  return { text: "", method: "none", pages: 0, ocrConfidence: null };
}

/** Older callers only need the text. */
export async function extractText(fileName: string, data: Buffer): Promise<string> {
  return (await extractDocumentText(fileName, data)).text;
}

export async function shutdownOcr() {
  if (workerPromise) (await workerPromise).terminate();
}

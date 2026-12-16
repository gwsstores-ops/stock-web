import { supabase } from "@/lib/supabase";
import { cleanValue, extractFields, matchTemplate } from "./extract";
import { downloadAsFile, joinPdfs, readDocument, sha256, toPdf, type ReadProgress, type ReadResult } from "./read";
import type { DocRecord, DocTemplate, FieldResult } from "./types";

/** Browser-side calls to the Doc Scanner API. */

const json = async <T>(res: Response): Promise<T> => {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
};

export const fetchTemplates = async () =>
  (await json<{ templates: DocTemplate[] }>(await fetch("/api/doc-scanner/templates"))).templates;

/** Uploads straight to storage through a one-off signed link; returns the stored path. */
export const uploadFile = async (file: Blob, fileName: string, folder: "docs" | "samples") => {
  const { path, token } = await json<{ path: string; token: string }>(
    await fetch("/api/doc-scanner/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileName, folder })
    })
  );

  const { error } = await supabase.storage
    .from("documents")
    .uploadToSignedUrl(path, token, file, { contentType: file.type || "application/pdf" });

  if (error) throw new Error(error.message);
  return path;
};

/** A close-up reading below this confidence (0-100) isn't trusted over the whole-page one. */
const ZONE_MIN_CONFIDENCE = 60;

/**
 * Reads each field's box again close up, and keeps that reading when it's
 * surer than the whole-page one and makes sense - small print is often
 * misread on the whole page, but a close-up can clip a value that runs to
 * the edge of its box, so neither always wins.
 */
const refineFields = async (
  fields: Record<string, FieldResult>,
  template: DocTemplate,
  readZone: NonNullable<ReadResult["readZone"]>
) => {
  const refined = { ...fields };

  for (const field of template.fields) {
    const current = fields[field.key];
    if (!current?.box) continue;

    // As scanned, then cleaned up.
    const readings = (await readZone(current.box))
      .map((zone) => ({ zone, clean: cleanValue(zone.text, field) }))
      .filter(({ clean }) => clean.ok && clean.value);

    // A close-up agreeing with the whole page settles it.
    if (readings.some(({ clean }) => clean.value === current.value)) continue;

    const surest = [...readings].sort((a, b) => b.zone.conf - a.zone.conf)[0];
    const chosen =
      surest &&
      surest.zone.conf >= ZONE_MIN_CONFIDENCE &&
      !(current.ok && current.value && surest.zone.conf <= (current.conf ?? 0))
        ? surest
        : null;

    if (chosen) {
      refined[field.key] = { ...current, value: chosen.clean.value, ok: true, conf: Math.round(chosen.zone.conf) };
    }
  }

  return refined;
};

/** Page 1 is sent to the AI no bigger than this on its long side - the most it looks at. */
const AI_IMAGE_LONG_SIDE = 1568;

const pageForAi = (page: HTMLCanvasElement) => {
  const ratio = Math.min(1, AI_IMAGE_LONG_SIDE / Math.max(page.width, page.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(page.width * ratio);
  canvas.height = Math.round(page.height * ratio);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't draw the page");
  context.drawImage(page, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
};

type FieldReading = { fields: Record<string, FieldResult>; cost?: number };

/**
 * A template's fields from a read page: by AI for AI templates, otherwise from
 * the boxes. With fallBack, a failed AI reading falls back to the boxes with
 * every field marked for checking, so a batch of uploads carries on.
 */
const readFields = async (read: ReadResult, template: DocTemplate, fallBack: boolean): Promise<FieldReading> => {
  if (template.reader === "ai") {
    try {
      return await json<FieldReading>(
        await fetch("/api/doc-scanner/ai-read", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ template, image: pageForAi(read.image) })
        })
      );
    } catch (err) {
      if (!fallBack) throw err;
      const fields = extractFields(read.words, template);
      for (const key of Object.keys(fields)) fields[key] = { ...fields[key], ok: false };
      return { fields };
    }
  }

  let fields = extractFields(read.words, template);
  if (read.readZone) fields = await refineFields(fields, template, read.readZone);
  return { fields };
};

type Identity = { template: DocTemplate | null; by: "words" | "ai" | null; cost?: number };

/**
 * Which template a read page is: by its printed phrases, or failing that by
 * asking the AI. An AI that can't be reached just leaves the page unrecognised.
 */
const identify = async (read: ReadResult, templates: DocTemplate[]): Promise<Identity> => {
  const byWords = matchTemplate(read.words, templates);
  if (byWords) return { template: byWords, by: "words" };
  if (!templates.length) return { template: null, by: null };

  try {
    const { templateId, cost } = await json<{ templateId: number | null; cost: number }>(
      await fetch("/api/doc-scanner/ai-identify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templates, image: pageForAi(read.image) })
      })
    );
    const template = templates.find((t) => t.id === templateId) ?? null;
    return { template, by: template ? "ai" : null, cost };
  } catch {
    return { template: null, by: null };
  }
};

const addCosts = (...costs: (number | undefined)[]) =>
  costs.some((c) => c !== undefined) ? costs.reduce<number>((sum, c) => sum + (c ?? 0), 0) : undefined;

/** Reads a document and, if it matches a template (or is said to be one with known), its fields. */
export const readAndExtract = async (
  file: File,
  templates: DocTemplate[],
  onProgress?: (p: ReadProgress) => void,
  known?: DocTemplate
) => {
  const read = await readDocument(file, onProgress);
  try {
    const template = known ?? (await identify(read, templates)).template;
    const { fields } = template ? await readFields(read, template, true) : { fields: {} };
    return { read, template, fields };
  } finally {
    await read.close();
  }
};

/** As readAndExtract, for one template whether or not the page matches it. */
export const extractWith = async (file: File, template: DocTemplate, onProgress?: (p: ReadProgress) => void) => {
  const read = await readDocument(file, onProgress);
  try {
    const identity = await identify(read, [template]);
    const { fields, cost } = await readFields(read, template, false);
    return { read, matchedBy: identity.by, fields, cost: addCosts(identity.cost, cost) };
  } finally {
    await read.close();
  }
};

export const allFieldsOk =(template: DocTemplate | null, fields: Record<string, FieldResult>) =>
  template !== null && template.fields.every((f) => fields[f.key]?.ok);

export type FileOutcome =
  | { kind: "filed"; id: number; status: "indexed" | "review"; templateName: string | null; fields: Record<string, FieldResult> }
  | { kind: "joined"; id: number; status: "indexed" | "review"; page: number; pages: number; joinedTo: string }
  | { kind: "duplicate"; id: number; note?: string };

export type FileStage = "preparing" | "reading" | "joining" | "uploading" | ReadProgress;

/**
 * Compared ignoring spaces, case, punctuation and leading zeros, which OCR
 * adds or drops: SO00022339/1 is SO0022339/1.
 */
const plainNumber = (value: string) =>
  value
    .toUpperCase()
    .replace(/(^|[^0-9])0+(?=\d)/g, "$1")
    .replace(/[^A-Z0-9]/g, "");

const sameNumber = (a: string, b: string) => plainNumber(a) !== "" && plainNumber(a) === plainNumber(b);

/** The longest run of digits without its leading zeros, to look the number up by. */
const numberCore = (value: string) =>
  (value.match(/\d+/g) ?? []).map((d) => d.replace(/^0+(?=\d)/, "")).sort((x, y) => y.length - x.length)[0] ?? value;

/** The page a file starts on, from its printed page number: "2/2" and "Page 2 of 3" are 2. */
const printedPage = (template: DocTemplate | null, fields: Record<string, FieldResult>) => {
  const field = template?.fields.find((f) => f.pageNumber);
  const page = Number(field && fields[field.key]?.value.match(/\d+/)?.[0]);
  return page > 0 && page < 1000 ? page : 0;
};

/** One label per page of a file: its pages counted on from the printed number, or 0 when unknown. */
const labelsFrom = (page: number, count: number) => Array.from({ length: count }, (_, i) => (page ? page + i : 0));

/** The first values, with any they're missing taken from the second. */
const fillGaps = (first: Record<string, FieldResult>, second: Record<string, FieldResult>) => {
  const merged = { ...first };
  for (const [key, result] of Object.entries(second)) {
    if (result.ok && result.value && !(merged[key]?.ok && merged[key].value)) merged[key] = result;
  }
  return merged;
};

type Earlier = { doc: DocRecord; url: string };

const openDoc = async (id: number): Promise<Earlier | null> => {
  const { doc, url } = await json<{ doc: DocRecord; url: string | null }>(await fetch(`/api/doc-scanner/docs/${id}`));
  return url ? { doc, url } : null;
};

/**
 * The document this file is a page of: the same type with the same document
 * number. Scanners that save one file per page split a two-page delivery
 * note into two files. With a printed page number the other pages can be
 * anywhere; without one, only the file just before (earlierId) counts.
 */
const findDocOf = async (
  file: { template: DocTemplate | null; fields: Record<string, FieldResult>; page: number },
  earlierId: number | null | undefined
): Promise<Earlier | null> => {
  const { template, fields, page } = file;
  const numberField = template?.fields.find((f) => f.docNumber);
  const number = numberField ? fields[numberField.key]?.value : "";
  if (!template || !numberField || !number) return null;

  if (page) {
    // Looked up by the number's digits, then compared in full.
    const params = new URLSearchParams({ template: String(template.id), field: numberField.key, value: numberCore(number) });
    const { docs } = await json<{ docs: DocRecord[] }>(await fetch(`/api/doc-scanner/docs?${params}`));
    const match = docs.find((d) => sameNumber(d.fields?.[numberField.key]?.value ?? "", number));
    return match ? openDoc(match.id) : null;
  }

  if (!earlierId) return null;
  const earlier = await openDoc(earlierId);
  return earlier &&
    earlier.doc.template_id === template.id &&
    sameNumber(earlier.doc.fields?.[numberField.key]?.value ?? "", number)
    ? earlier
    : null;
};

/**
 * Reads, matches, uploads and records one document - or, when it's another
 * page of a document already filed, joins it into that one in page order.
 * earlierId is the document the file before went into. known files it as
 * that template without working out which one it is (a template's own sample).
 */
export const fileDocument = async (
  original: File,
  source: "upload" | "phone",
  templates: DocTemplate[],
  onStage?: (stage: FileStage) => void,
  earlierId?: number | null,
  known?: DocTemplate
): Promise<FileOutcome> => {
  onStage?.("preparing");
  const file = await toPdf(original);
  const hash = await sha256(file);

  const existing = await json<{ docs: { id: number }[] }>(
    await fetch(`/api/doc-scanner/docs?hash=${hash}`)
  );
  if (existing.docs.length) return { kind: "duplicate", id: existing.docs[0].id };

  onStage?.("reading");
  const { read, template, fields } = await readAndExtract(file, templates, onStage, known);
  const page = printedPage(template, fields);
  const labels = labelsFrom(page, read.pages);

  const earlier = await findDocOf({ template, fields, page }, earlierId);
  if (earlier) {
    const { doc } = earlier;
    const known = doc.page_labels?.length === doc.pages ? doc.page_labels : labelsFrom(0, doc.pages);
    if (page && known.includes(page)) {
      return { kind: "duplicate", id: doc.id, note: `Page ${page} is already in ${doc.file_name}` };
    }

    // In front of the first page numbered after it; at the end otherwise.
    const after = page ? known.findIndex((label) => label > page) : -1;
    const at = after === -1 ? known.length : after;
    const name = at === 0 ? file.name : doc.file_name;

    onStage?.("joining");
    const joined = await joinPdfs(await downloadAsFile(earlier.url, doc.file_name), file, at, name);
    // The first page's values, with any it couldn't read taken from the other.
    const merged = at === 0 ? fillGaps(fields, doc.fields) : fillGaps(doc.fields, fields);
    const status = allFieldsOk(template, merged) ? "indexed" : "review";

    onStage?.("uploading");
    const path = await uploadFile(joined, name, "docs");
    await json(
      await fetch(`/api/doc-scanner/docs/${doc.id}/pages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file_path: path,
          file_name: name,
          file_size: joined.size,
          pages: doc.pages + read.pages,
          page_hash: hash,
          page_labels: [...known.slice(0, at), ...labels, ...known.slice(at)],
          fields: merged,
          status,
          ocr_text: read.text
        })
      })
    );
    return { kind: "joined", id: doc.id, status, page: at + 1, pages: doc.pages + read.pages, joinedTo: doc.file_name };
  }

  const status = allFieldsOk(template, fields) ? "indexed" : "review";

  onStage?.("uploading");
  const path = await uploadFile(file, file.name, "docs");

  const { id } = await json<{ id: number }>(
    await fetch("/api/doc-scanner/docs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        file_path: path,
        file_name: file.name,
        file_hash: hash,
        file_size: file.size,
        source,
        pages: read.pages,
        page_labels: labels,
        template_id: template?.id ?? null,
        fields,
        status,
        ocr_text: read.text
      })
    })
  );

  return { kind: "filed", id, status, templateName: template?.name ?? null, fields };
};

export { json };

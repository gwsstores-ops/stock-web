import { supabase } from "@/lib/supabase";
import { cleanValue, extractFields, hasPrefix, matchTemplate } from "./extract";
import { readDocument, sha256, toPdf, type ReadProgress, type ReadResult } from "./read";
import type { DocTemplate, FieldResult } from "./types";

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
 *
 * A close-up that includes the field's printed prefix ("SPN0030760") wins
 * however unsure OCR says it is: cleaned-up grey print reads correctly but
 * with low confidence.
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
      .map((zone) => ({ zone, clean: cleanValue(zone.text, field.kind, field.prefix) }))
      .filter(({ clean }) => clean.ok && clean.value);

    // A close-up agreeing with the whole page settles it. Otherwise the
    // cleaned-up one, which reads grey print right even when OCR rates it low.
    const prefixed = readings.filter(({ zone }) => hasPrefix(zone.text, field.prefix));
    if (prefixed.some(({ clean }) => clean.value === current.value)) continue;

    const surest = [...readings].sort((a, b) => b.zone.conf - a.zone.conf)[0];
    const chosen =
      prefixed.at(-1) ??
      (surest &&
      surest.zone.conf >= ZONE_MIN_CONFIDENCE &&
      !(current.ok && current.value && surest.zone.conf <= (current.conf ?? 0))
        ? surest
        : null);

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

/** Reads a document and, if it matches a template, its fields. */
export const readAndExtract = async (
  file: File,
  templates: DocTemplate[],
  onProgress?: (p: ReadProgress) => void
) => {
  const read = await readDocument(file, onProgress);
  try {
    const { template } = await identify(read, templates);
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
  | { kind: "duplicate"; id: number };

export type FileStage = "preparing" | "reading" | "uploading" | ReadProgress;

/** Reads, matches, uploads and records one document. */
export const fileDocument = async (
  original: File,
  source: "upload" | "phone",
  templates: DocTemplate[],
  onStage?: (stage: FileStage) => void
): Promise<FileOutcome> => {
  onStage?.("preparing");
  const file = await toPdf(original);
  const hash = await sha256(file);

  const existing = await json<{ docs: { id: number }[] }>(
    await fetch(`/api/doc-scanner/docs?hash=${hash}`)
  );
  if (existing.docs.length) return { kind: "duplicate", id: existing.docs[0].id };

  onStage?.("reading");
  const { read, template, fields } = await readAndExtract(file, templates, onStage);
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

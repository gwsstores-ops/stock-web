import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ADMIN_SESSION_COOKIE, isValidAdminToken } from "@/lib/adminAuth";
import type { FieldResult } from "./types";

export const BUCKET = "documents";

/** A 401 response unless the request comes from someone signed in to Admin - templates are set up there. */
export const adminOnly = async () => {
  const token = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  return (await isValidAdminToken(token)) ? null : NextResponse.json({ error: "Not authorized" }, { status: 401 });
};

/** Printed page numbers sent from the browser, one per page; 0 when unknown. */
export const pageLabels = (labels: unknown) =>
  Array.isArray(labels) ? labels.map((n) => Math.max(0, Math.min(999, Math.round(Number(n)) || 0))) : [];

/** Signed links to view a file last this long (seconds). */
export const VIEW_LINK_SECONDS = 60 * 60;

/**
 * Lower case, with letters OCR mixes up with digits made the same, so a
 * search for heat number DF16A8473007B finds it read as DF16A84730078.
 * Both the stored text and every search are folded this way.
 */
export const foldForSearch = (text: string) =>
  text
    .toLowerCase()
    .replace(/[o]/g, "0")
    .replace(/[il|]/g, "1")
    .replace(/s/g, "5")
    .replace(/b/g, "8")
    .replace(/z/g, "2");

/**
 * Without the null and other control characters some PDFs' text layers
 * carry - Postgres refuses to store \u0000 ("unsupported Unicode escape sequence").
 */
export const storable = (text: string) =>
  text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    // Half of a broken emoji-style character pair can't be stored either.
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");

export const storableFields = (fields: Record<string, FieldResult>) =>
  Object.fromEntries(
    Object.entries(fields).map(([key, result]) => [key, { ...result, value: storable(String(result?.value ?? "")) }])
  );

export const buildSearchText = (
  fields: Record<string, FieldResult>,
  fileName: string,
  ocrText: string
) =>
  foldForSearch(
    [...Object.values(fields).map((f) => f.value), fileName, ocrText].join(" ").replace(/\s+/g, " ")
  );

/** The value of the template's date field, if it was read as a real date. */
export const pickDocDate = (fields: Record<string, FieldResult>, dateKeys: string[]) => {
  for (const key of dateKeys) {
    const value = fields[key]?.value;
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  }
  return null;
};

/** Keeps stored paths to plain characters whatever the uploaded file was called. */
export const safeName = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[^\w.\-]+/g, "_")
    .replace(/_+/g, "_")
    .slice(-120) || "document.pdf";

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { buildSearchText, foldForSearch, pageLabels, pickDocDate, storable, storableFields } from "@/lib/docScanner/server";
import type { FieldResult, TemplateField } from "@/lib/docScanner/types";

const LIST_COLUMNS =
  "id, template_id, file_path, file_name, file_size, source, pages, status, fields, doc_date, created_at, doc_template(name)";

const PAGE_SIZE = 50;

type Row = Record<string, unknown> & { doc_template?: { name: string } | { name: string }[] | null };

const flatten = (row: Row) => {
  const { doc_template, ...rest } = row;
  const template = Array.isArray(doc_template) ? doc_template[0] : doc_template;
  return { ...rest, template_name: template?.name ?? null };
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The day after a yyyy-mm-dd date, for "scanned before the end of that day". */
const dayAfter = (iso: string) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};

// GET ?q=22928 tubs&from=2026-11-01&to=2026-11-30&customer=kelliher&status=review&hash=...&offset=0
// Every word of q must appear somewhere in the document's fields or text.
// The dates are the document's own date, or the day it was scanned when it has none.
// customer is part of the value read into a "Customer" field.
// f_<field>=value: part of the value read into that field, e.g. f_heat_number=A123.
// type=<template id> or type=none: only that kind of document, or ones no template recognised.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const q = foldForSearch(params.get("q")?.trim() ?? "");
  const from = ISO_DATE.test(params.get("from") ?? "") ? params.get("from")! : "";
  const to = ISO_DATE.test(params.get("to") ?? "") ? params.get("to")! : "";
  // Characters that mean something to the filter syntax aren't needed in a name.
  const customer = (params.get("customer") ?? "").trim().replace(/[%_\\,()]/g, "");
  const status = params.get("status");
  const hash = params.get("hash");
  const offset = Math.max(0, Number(params.get("offset")) || 0);
  // template + field + value: documents of that type whose field contains value, to join pages onto.
  const template = Number(params.get("template")) || 0;
  const field = /^[a-z0-9_]+$/.test(params.get("field") ?? "") ? params.get("field")! : "";
  const value = (params.get("value") ?? "").trim().replace(/[%_\\]/g, "");

  const db = supabaseAdmin();
  let query = db.from("document").select(LIST_COLUMNS, { count: "exact" });

  // kind=certs|sales: documents filed under a template whose name starts CERT / SALES,
  // and ones no template recognised, which could be either.
  const prefix = { certs: "CERT", sales: "SALES" }[params.get("kind") ?? ""];
  if (prefix) {
    const { data: kinds, error: kindError } = await db.from("doc_template").select("id").ilike("name", `${prefix}%`);
    if (kindError) return NextResponse.json({ error: kindError.message }, { status: 500 });
    const ids = (kinds ?? []).map((t) => t.id);
    query = query.or(ids.length ? `template_id.in.(${ids.join(",")}),template_id.is.null` : "template_id.is.null");
  }

  // A file joined onto another document as a later page counts as filed too.
  if (hash) {
    query = /^[0-9a-f]{64}$/.test(hash)
      ? query.or(`file_hash.eq.${hash},page_hashes.cs.{${hash}}`)
      : query.eq("file_hash", hash);
  }
  const type = params.get("type") ?? "";
  if (type === "none") query = query.is("template_id", null);
  else if (Number(type) > 0) query = query.eq("template_id", Number(type));

  if (status === "indexed" || status === "review") query = query.eq("status", status);
  for (const term of q.split(/\s+/).filter(Boolean)) {
    // % and _ are wildcards to ilike; searching for them literally isn't needed.
    query = query.ilike("search_text", `%${term.replace(/[%_\\]/g, "")}%`);
  }
  if (template && field && value) {
    query = query.eq("template_id", template).ilike(`fields->${field}->>value`, `%${value}%`);
  }
  if (customer) query = query.ilike("fields->customer->>value", `%${customer}%`);
  for (const [name, raw] of params) {
    const key = name.match(/^f_([a-z0-9_]+)$/)?.[1];
    const part = raw.trim().replace(/[%_\\,()]/g, "");
    if (key && part) query = query.ilike(`fields->${key}->>value`, `%${part}%`);
  }
  if (from || to) {
    const dated = [from && `doc_date.gte.${from}`, to && `doc_date.lte.${to}`].filter(Boolean);
    const scanned = [from && `created_at.gte.${from}`, to && `created_at.lt.${dayAfter(to)}`].filter(Boolean);
    query = query.or(`and(${dated.join(",")}),and(doc_date.is.null,${scanned.join(",")})`);
  }

  const { data, error, count } = await query
    .order("doc_date", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .range(offset, offset + PAGE_SIZE - 1);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ docs: (data as unknown as Row[]).map(flatten), total: count ?? 0, pageSize: PAGE_SIZE });
}

// POST { file_path, file_name, file_hash, file_size, source, pages, page_labels, template_id, fields, status, ocr_text } -> { id }
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);

  if (!body?.file_path || !body?.file_hash) {
    return NextResponse.json({ error: "Missing file" }, { status: 400 });
  }

  const db = supabaseAdmin();
  const fields = storableFields((body.fields ?? {}) as Record<string, FieldResult>);
  const fileName = storable(String(body.file_name ?? "document.pdf"));
  const ocrText = storable(String(body.ocr_text ?? ""));

  let dateKeys: string[] = [];
  if (body.template_id) {
    const { data } = await db.from("doc_template").select("fields").eq("id", body.template_id).maybeSingle();
    dateKeys = ((data?.fields ?? []) as TemplateField[]).filter((f) => f.kind === "date").map((f) => f.key);
  }

  const { data, error } = await db
    .from("document")
    .insert({
      template_id: body.template_id ?? null,
      file_path: body.file_path,
      file_name: fileName,
      file_hash: body.file_hash,
      file_size: Math.max(0, Math.round(Number(body.file_size)) || 0),
      source: body.source === "phone" ? "phone" : "upload",
      pages: Number(body.pages) || 1,
      page_labels: pageLabels(body.page_labels),
      status: body.status === "indexed" ? "indexed" : "review",
      fields,
      doc_date: pickDocDate(fields, dateKeys),
      ocr_text: ocrText,
      search_text: buildSearchText(fields, fileName, ocrText)
    })
    .select("id")
    .single();

  if (error?.code === "23505") {
    return NextResponse.json({ error: "This file has already been filed" }, { status: 409 });
  }
  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? "Could not file the document" }, { status: 500 });
  }
  return NextResponse.json({ id: data.id });
}

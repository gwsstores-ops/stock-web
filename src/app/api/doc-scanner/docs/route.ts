import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { buildSearchText, foldForSearch, pickDocDate } from "@/lib/docScanner/server";
import type { FieldResult, TemplateField } from "@/lib/docScanner/types";

const LIST_COLUMNS =
  "id, template_id, file_path, file_name, source, pages, status, fields, doc_date, created_at, doc_template(name)";

const PAGE_SIZE = 50;

type Row = Record<string, unknown> & { doc_template?: { name: string } | { name: string }[] | null };

const flatten = (row: Row) => {
  const { doc_template, ...rest } = row;
  const template = Array.isArray(doc_template) ? doc_template[0] : doc_template;
  return { ...rest, template_name: template?.name ?? null };
};

// GET ?q=22928 tubs&status=review&hash=...&offset=0
// Every word of q must appear somewhere in the document's fields or text.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const q = foldForSearch(params.get("q")?.trim() ?? "");
  const status = params.get("status");
  const hash = params.get("hash");
  const offset = Math.max(0, Number(params.get("offset")) || 0);

  let query = supabaseAdmin().from("document").select(LIST_COLUMNS, { count: "exact" });

  if (hash) query = query.eq("file_hash", hash);
  if (status === "indexed" || status === "review") query = query.eq("status", status);
  for (const term of q.split(/\s+/).filter(Boolean)) {
    // % and _ are wildcards to ilike; searching for them literally isn't needed.
    query = query.ilike("search_text", `%${term.replace(/[%_\\]/g, "")}%`);
  }

  const { data, error, count } = await query
    .order("doc_date", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .range(offset, offset + PAGE_SIZE - 1);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ docs: (data as unknown as Row[]).map(flatten), total: count ?? 0, pageSize: PAGE_SIZE });
}

// POST { file_path, file_name, file_hash, file_size, source, pages, template_id, fields, status, ocr_text } -> { id }
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);

  if (!body?.file_path || !body?.file_hash) {
    return NextResponse.json({ error: "Missing file" }, { status: 400 });
  }

  const db = supabaseAdmin();
  const fields = (body.fields ?? {}) as Record<string, FieldResult>;
  const fileName = String(body.file_name ?? "document.pdf");
  const ocrText = String(body.ocr_text ?? "");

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

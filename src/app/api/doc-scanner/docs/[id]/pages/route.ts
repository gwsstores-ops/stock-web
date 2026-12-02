import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { BUCKET, buildSearchText, pageLabels, pickDocDate, storable, storableFields } from "@/lib/docScanner/server";
import type { FieldResult, TemplateField } from "@/lib/docScanner/types";

type Params = { params: Promise<{ id: string }> };

// POST { file_path, file_name, file_size, pages, page_hash, page_labels, fields, status, ocr_text }
// The document's PDF is replaced by one with another page joined in (the
// scanner saved the pages as separate files), and the old PDF is removed.
export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  const body = await req.json().catch(() => null);

  if (!body?.file_path || !/^[0-9a-f]{64}$/.test(String(body?.page_hash ?? ""))) {
    return NextResponse.json({ error: "Missing file" }, { status: 400 });
  }

  const db = supabaseAdmin();
  const { data: current, error: readError } = await db
    .from("document")
    .select("file_path, file_name, ocr_text, page_hashes, template_id")
    .eq("id", id)
    .maybeSingle();

  if (readError) return NextResponse.json({ error: readError.message }, { status: 500 });
  if (!current) return NextResponse.json({ error: "Document not found" }, { status: 404 });

  const fields = storableFields((body.fields ?? {}) as Record<string, FieldResult>);
  const ocrText = [current.ocr_text, storable(String(body.ocr_text ?? ""))].filter(Boolean).join("\n");

  let dateKeys: string[] = [];
  if (current.template_id) {
    const { data } = await db.from("doc_template").select("fields").eq("id", current.template_id).maybeSingle();
    dateKeys = ((data?.fields ?? []) as TemplateField[]).filter((f) => f.kind === "date").map((f) => f.key);
  }

  const { error } = await db
    .from("document")
    .update({
      file_path: body.file_path,
      file_name: String(body.file_name ?? current.file_name),
      file_size: Math.max(0, Math.round(Number(body.file_size)) || 0),
      pages: Number(body.pages) || 1,
      page_hashes: [...(current.page_hashes ?? []), body.page_hash],
      page_labels: pageLabels(body.page_labels),
      fields,
      status: body.status === "indexed" ? "indexed" : "review",
      doc_date: pickDocDate(fields, dateKeys),
      ocr_text: ocrText,
      search_text: buildSearchText(fields, String(body.file_name ?? current.file_name), ocrText),
      updated_at: new Date().toISOString()
    })
    .eq("id", id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (current.file_path !== body.file_path) await db.storage.from(BUCKET).remove([current.file_path]);
  return NextResponse.json({ ok: true });
}

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { BUCKET, VIEW_LINK_SECONDS, buildSearchText, pickDocDate } from "@/lib/docScanner/server";
import type { FieldResult, TemplateField } from "@/lib/docScanner/types";

type Params = { params: Promise<{ id: string }> };

// GET -> the document and a short-lived link to its PDF
export async function GET(_req: Request, { params }: Params) {
  const { id } = await params;
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("document")
    .select("id, template_id, file_path, file_name, source, pages, page_labels, status, fields, doc_date, created_at")
    .eq("id", id)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Document not found" }, { status: 404 });

  const signed = await db.storage.from(BUCKET).createSignedUrl(data.file_path, VIEW_LINK_SECONDS);

  return NextResponse.json({ doc: data, url: signed.data?.signedUrl ?? null });
}

// PATCH { fields, template_id, status } - corrections from the Review screen
export async function PATCH(req: Request, { params }: Params) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const db = supabaseAdmin();

  const { data: current, error: readError } = await db
    .from("document")
    .select("file_name, ocr_text, template_id")
    .eq("id", id)
    .maybeSingle();

  if (readError) return NextResponse.json({ error: readError.message }, { status: 500 });
  if (!current) return NextResponse.json({ error: "Document not found" }, { status: 404 });

  const fields = (body?.fields ?? {}) as Record<string, FieldResult>;
  const templateId = body?.template_id === undefined ? current.template_id : body.template_id;

  let dateKeys: string[] = [];
  if (templateId) {
    const { data } = await db.from("doc_template").select("fields").eq("id", templateId).maybeSingle();
    dateKeys = ((data?.fields ?? []) as TemplateField[]).filter((f) => f.kind === "date").map((f) => f.key);
  }

  const { error } = await db
    .from("document")
    .update({
      template_id: templateId,
      fields,
      status: body?.status === "review" ? "review" : "indexed",
      doc_date: pickDocDate(fields, dateKeys),
      search_text: buildSearchText(fields, current.file_name, current.ocr_text),
      updated_at: new Date().toISOString()
    })
    .eq("id", id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

// DELETE - removes the record and its file
export async function DELETE(_req: Request, { params }: Params) {
  const { id } = await params;
  const db = supabaseAdmin();
  const { data } = await db.from("document").select("file_path").eq("id", id).maybeSingle();
  const { error } = await db.from("document").delete().eq("id", id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (data?.file_path) await db.storage.from(BUCKET).remove([data.file_path]);
  return NextResponse.json({ ok: true });
}

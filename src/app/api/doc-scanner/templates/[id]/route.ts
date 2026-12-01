import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { BUCKET, VIEW_LINK_SECONDS, adminOnly } from "@/lib/docScanner/server";

type Params = { params: Promise<{ id: string }> };

// Everything here is for the template editor, so Admin only.

// GET -> the template with its sample's words and a link to the sample image
export async function GET(_req: Request, { params }: Params) {
  const denied = await adminOnly();
  if (denied) return denied;

  const { id } = await params;
  const db = supabaseAdmin();
  const { data, error } = await db.from("doc_template").select("*").eq("id", id).maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Template not found" }, { status: 404 });

  let sample_url: string | null = null;
  if (data.sample_path) {
    const signed = await db.storage.from(BUCKET).createSignedUrl(data.sample_path, VIEW_LINK_SECONDS);
    sample_url = signed.data?.signedUrl ?? null;
  }

  return NextResponse.json({ template: { ...data, sample_url } });
}

// PUT { name, keywords, fields, reader, sample_path?, sample_words? }
export async function PUT(req: Request, { params }: Params) {
  const denied = await adminOnly();
  if (denied) return denied;

  const { id } = await params;
  const body = await req.json().catch(() => null);
  const name = String(body?.name ?? "").trim();

  if (!name) return NextResponse.json({ error: "Give the template a name" }, { status: 400 });

  const update: Record<string, unknown> = {
    name,
    keywords: body.keywords ?? [],
    fields: body.fields ?? [],
    reader: body.reader === "ai" ? "ai" : "boxes",
    updated_at: new Date().toISOString()
  };
  if (body.sample_path !== undefined) update.sample_path = body.sample_path;
  if (body.sample_words !== undefined) update.sample_words = body.sample_words;

  const { error } = await supabaseAdmin().from("doc_template").update(update).eq("id", id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

// DELETE - documents filed with it keep their values, they just lose the link
export async function DELETE(_req: Request, { params }: Params) {
  const denied = await adminOnly();
  if (denied) return denied;

  const { id } = await params;
  const db = supabaseAdmin();
  const { data } = await db.from("doc_template").select("sample_path").eq("id", id).maybeSingle();
  const { error } = await db.from("doc_template").delete().eq("id", id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (data?.sample_path) await db.storage.from(BUCKET).remove([data.sample_path]);
  return NextResponse.json({ ok: true });
}

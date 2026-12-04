import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { BUCKET, adminOnly, safeName } from "@/lib/docScanner/server";

// GET -> every template (there are only a handful). Anyone can read them to scan with.
export async function GET() {
  const { data, error } = await supabaseAdmin()
    .from("doc_template")
    .select("id, name, keywords, fields, sample_path, reader")
    .order("name");

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ templates: data });
}

// POST { name, keywords, fields, reader, sample_path, sample_words, copy_sample_of? } -> { id } (Admin only)
export async function POST(req: Request) {
  const denied = await adminOnly();
  if (denied) return denied;

  const body = await req.json().catch(() => null);
  const name = String(body?.name ?? "").trim();

  if (!name) return NextResponse.json({ error: "Give the template a name" }, { status: 400 });

  const db = supabaseAdmin();
  let samplePath = body.sample_path ?? null;
  let sampleWords = body.sample_words ?? null;

  // "Save as new template": the copy gets its own copy of the original's sample
  // image, so deleting either template can't remove the other's sample.
  if (!samplePath && body.copy_sample_of != null) {
    const { data: source } = await db
      .from("doc_template")
      .select("sample_path, sample_words")
      .eq("id", body.copy_sample_of)
      .maybeSingle();
    if (source?.sample_path) {
      const month = new Date().toISOString().slice(0, 7);
      const to = `samples/${month}/${crypto.randomUUID()}_${safeName(`${name}.jpg`)}`;
      const { error: copyError } = await db.storage.from(BUCKET).copy(source.sample_path, to);
      if (copyError) return NextResponse.json({ error: copyError.message }, { status: 500 });
      samplePath = to;
      sampleWords = sampleWords ?? source.sample_words;
    }
  }

  const { data, error } = await db
    .from("doc_template")
    .insert({
      name,
      keywords: body.keywords ?? [],
      fields: body.fields ?? [],
      reader: body.reader === "ai" ? "ai" : "boxes",
      sample_path: samplePath,
      sample_words: sampleWords
    })
    .select("id")
    .single();

  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? "Could not save the template" }, { status: 500 });
  }
  return NextResponse.json({ id: data.id });
}

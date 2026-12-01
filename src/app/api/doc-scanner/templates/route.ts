import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { adminOnly } from "@/lib/docScanner/server";

// GET -> every template (there are only a handful). Anyone can read them to scan with.
export async function GET() {
  const { data, error } = await supabaseAdmin()
    .from("doc_template")
    .select("id, name, keywords, fields, sample_path, reader")
    .order("name");

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ templates: data });
}

// POST { name, keywords, fields, reader, sample_path, sample_words } -> { id } (Admin only)
export async function POST(req: Request) {
  const denied = await adminOnly();
  if (denied) return denied;

  const body = await req.json().catch(() => null);
  const name = String(body?.name ?? "").trim();

  if (!name) return NextResponse.json({ error: "Give the template a name" }, { status: 400 });

  const { data, error } = await supabaseAdmin()
    .from("doc_template")
    .insert({
      name,
      keywords: body.keywords ?? [],
      fields: body.fields ?? [],
      reader: body.reader === "ai" ? "ai" : "boxes",
      sample_path: body.sample_path ?? null,
      sample_words: body.sample_words ?? null
    })
    .select("id")
    .single();

  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? "Could not save the template" }, { status: 500 });
  }
  return NextResponse.json({ id: data.id });
}

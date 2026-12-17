import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { fetchAllPages } from "@/lib/supabasePaging";
import { adminOnly } from "@/lib/docScanner/server";
import type { CorrectionRow } from "@/lib/docScanner/types";

// GET -> { corrections } every correction from the Review screen, newest first
export async function GET() {
  const db = supabaseAdmin();
  const { data, error } = await fetchAllPages((from, to) =>
    db
      .from("doc_correction")
      .select("id, template_id, document_id, field_key, read_value, corrected_value, updated_at, document(file_name)")
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to)
  );
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const corrections: CorrectionRow[] = (data ?? []).map(({ document, ...row }) => ({
    ...row,
    file_name: (document as unknown as { file_name: string } | null)?.file_name ?? null
  }));
  return NextResponse.json({ corrections });
}

// DELETE ?id= - stops AI reading learning from a wrong correction (Admin only).
// The document keeps its value; only the hint goes.
export async function DELETE(req: Request) {
  const denied = await adminOnly();
  if (denied) return denied;

  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!(id > 0)) return NextResponse.json({ error: "Missing correction" }, { status: 400 });

  const { error } = await supabaseAdmin().from("doc_correction").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

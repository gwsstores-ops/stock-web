import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { fetchAllPages } from "@/lib/supabasePaging";

// GET -> { bytes } stored for all filed documents.
export async function GET() {
  const { data, error } = await fetchAllPages<{ file_size: number }>((from, to) =>
    supabaseAdmin().from("document").select("file_size").order("id").range(from, to)
  );

  if (error || !data) return NextResponse.json({ error: error?.message ?? "Could not total storage" }, { status: 500 });
  return NextResponse.json({ bytes: data.reduce((sum, row) => sum + Number(row.file_size), 0) });
}

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { fetchAllPages } from "@/lib/supabasePaging";

// GET ?field=heat_number -> { values } - every value read into that field, for a filter's suggestions.
export async function GET(req: Request) {
  const field = new URL(req.url).searchParams.get("field") ?? "";
  if (!/^[a-z0-9_]+$/.test(field)) return NextResponse.json({ error: "Bad field" }, { status: 400 });

  const { data, error } = await fetchAllPages<{ value: string | null }>((from, to) =>
    supabaseAdmin()
      .from("document")
      .select<string, { value: string | null }>(`value:fields->${field}->>value`)
      .not(`fields->${field}->>value`, "is", null)
      .order("id")
      .range(from, to)
  );

  if (error || !data) return NextResponse.json({ error: error?.message ?? "Could not list values" }, { status: 500 });

  const values = [...new Set(data.map((row) => row.value?.trim()).filter((v): v is string => Boolean(v)))];
  return NextResponse.json({ values: values.sort((a, b) => a.localeCompare(b)) });
}

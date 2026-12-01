import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { fetchAllPages } from "@/lib/supabasePaging";

// GET -> { customers } - every value read into a "Customer" field, for the search filter's suggestions.
export async function GET() {
  const { data, error } = await fetchAllPages<{ customer: string | null }>((from, to) =>
    supabaseAdmin()
      .from("document")
      .select("customer:fields->customer->>value")
      .not("fields->customer->>value", "is", null)
      .order("id")
      .range(from, to)
  );

  if (error || !data) return NextResponse.json({ error: error?.message ?? "Could not list customers" }, { status: 500 });

  const customers = [...new Set(data.map((row) => row.customer?.trim()).filter((c): c is string => Boolean(c)))];
  return NextResponse.json({ customers: customers.sort((a, b) => a.localeCompare(b)) });
}

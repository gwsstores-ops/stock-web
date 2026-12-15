import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/supabasePaging";
import { attachPalletLines } from "@/lib/palletLines";

type SearchRow = {
  id: number;
  location: string | null;
  pallet_id: string | null;
  area: string;
  item: string;
  size: string;
  qty: number | null;
  gws_in_since: string | null;
};

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const code = searchParams.get("code")?.trim();

    if (!code) {
      return NextResponse.json(
        { error: "Missing code" },
        { status: 400 }
      );
    }

    const { data, error } = await fetchAllPages<SearchRow>((from, to) =>
      supabase
        .from("stock_flat")
        .select("id, location, pallet_id, area, item, size, qty, gws_in_since")
        .eq("code", code)
        .in("area", ["GWS", "GWS-IN", "W3", "W4"])
        .order("location", { ascending: true, nullsFirst: false })
        .order("id", { ascending: true })
        .range(from, to)
    );

    if (error) throw new Error(error.message);

    return NextResponse.json({ rows: await attachPalletLines(data ?? []) });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "QR search failed";

    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}

import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/supabasePaging";
import { escapeLike, exactIlike } from "@/lib/exactMatch";
import { hasMixTag, stripMix } from "@/lib/palletId";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const locationQuery = searchParams.get("location");
    const area = searchParams.get("area");
    const matchMode = searchParams.get("match");
    const field = searchParams.get("field") === "pallet_id" ? "pallet_id" : "location";

    if (!locationQuery && !area) {
      return NextResponse.json(
        { error: "Missing location or area" },
        { status: 400 }
      );
    }

    const locationPattern = locationQuery
      ? matchMode === "contains" || matchMode === "contains-rows"
        ? `%${escapeLike(locationQuery)}%`
        : `${escapeLike(locationQuery)}%`
      : null;

    if (matchMode === "contains") {
      let query = supabase.from("stock_flat").select(field);
      if (locationPattern) query = query.ilike(field, locationPattern);
      if (area) query = query.eq("area", area);

      const { data, error } = await query
        .order(field, { ascending: true })
        .limit(100);

      if (error) throw error;

      const locations = [
        ...new Set(
          data.map((row) => (row as Record<string, string>)[field]).filter(Boolean)
        )
      ].slice(0, 20);

      return NextResponse.json({ locations });
    }

    // Paged: a plain select stops at 1000 rows (an area-wide preview can be more than that)
    const fetchRows = (value: string | null) =>
      fetchAllPages((from, to) => {
        let query = supabase
          .from("stock_flat")
          .select("id, location, pallet_id, area, item, size, qty, stock_check, needs_label");

        if (value && matchMode === "exact") {
          query = query.ilike(field, exactIlike(value));
        } else if (value) {
          query = query.ilike(
            field,
            matchMode === "contains-rows" ? `%${escapeLike(value)}%` : `${escapeLike(value)}%`
          );
        }
        if (area) query = query.eq("area", area);

        return query
          .order("location", { ascending: true, nullsFirst: false })
          .order("pallet_id", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to);
      });

    let { data, error } = await fetchRows(locationQuery);

    // An old label's "(MIX-N)" tag: once the record is plain, look it up without the tag.
    if (!error && !data?.length && field === "pallet_id" && locationQuery && hasMixTag(locationQuery)) {
      ({ data, error } = await fetchRows(stripMix(locationQuery)));
    }

    if (error) throw error;

    return NextResponse.json({ rows: data });

  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Preview failed";

    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}

import { supabase } from "@/lib/supabase";
import { fetchAllPages } from "@/lib/supabasePaging";
import { withPalletLines } from "@/lib/palletId";

type PalletRow = { area: string; location: string | null; pallet_id: string | null };

/** Server side: adds `pallet_lines` to search rows from the stock_flat view. */
export const attachPalletLines = <T extends PalletRow>(rows: T[]) =>
  withPalletLines(rows, async (palletIds) => {
    const { data, error } = await fetchAllPages<PalletRow>((from, to) =>
      supabase
        .from("stock_flat")
        .select("area, location, pallet_id")
        .in("pallet_id", palletIds)
        .order("id", { ascending: true })
        .range(from, to)
    );
    if (error) throw new Error(error.message);
    return data ?? [];
  });

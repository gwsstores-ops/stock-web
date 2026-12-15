// Pallet IDs are just the ID (eg GD205_23). Old labels and records carried a
// "(MIX-N)" tag on the end; it's stripped wherever an ID comes in, and a pallet
// counts as mixed when two or more lines share its ID at the same location.

/** Any "(MIX-N)" tag, including the odd forms found in old data: "(MIX2)", "(MIX-3))", "(MIX-3)\"". */
const MIX_TAG = /\s*\(\s*MIX-?\s*\d*\s*\)+"?/gi;

export const stripMix = (palletId: string) => palletId.replace(MIX_TAG, "").trim();

export const hasMixTag = (palletId: string) => stripMix(palletId) !== palletId.trim();

/** Mixed = two or more lines with the same pallet ID at the same location. */
export const isMixedPallet = (palletLines: number | null | undefined) => (palletLines ?? 0) >= 2;

/** "MIX-n" for the label's arrow, or null for a pallet with a single line. */
export const mixTag = (palletLines: number | null | undefined) =>
  isMixedPallet(palletLines) ? `MIX-${palletLines}` : null;

const palletKey = (area: string, location: string | null, palletId: string) =>
  [area, location ?? "", palletId.toUpperCase()].join("|");

type PalletRow = { area: string; location: string | null; pallet_id: string | null };

/**
 * Adds `pallet_lines` - how many stock lines share each row's pallet ID at its
 * location - using every line on those pallets, not just the rows passed in
 * (a search for one item only returns that item's line on a mixed pallet).
 */
export const withPalletLines = async <T extends PalletRow>(
  rows: T[],
  fetchLines: (palletIds: string[]) => Promise<PalletRow[]>
): Promise<(T & { pallet_lines: number })[]> => {
  const ids = [...new Set(rows.map((r) => r.pallet_id).filter((id): id is string => !!id))];
  const counts = new Map<string, number>();

  // Keep each request's URL short - pallet IDs go into an IN (...) filter.
  for (let i = 0; i < ids.length; i += 200) {
    for (const line of await fetchLines(ids.slice(i, i + 200))) {
      if (!line.pallet_id) continue;
      const key = palletKey(line.area, line.location, line.pallet_id);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  return rows.map((r) => ({
    ...r,
    pallet_lines: r.pallet_id ? counts.get(palletKey(r.area, r.location, r.pallet_id)) ?? 1 : 1
  }));
};

import type { ContainerRow, ParsedLine } from "./types";
import { padPallet, toCsvNumber } from "./rules";
import { parseCsv } from "@/lib/certs/combine";
import { stripMix } from "@/lib/palletId";

// Matches stock_import_sync()'s reading of the old `stock` table: `location`
// is the bay a pallet sits in (every freshly landed pallet sits in the
// CONTAINER bay, regardless of which container it came off), and `pallet_id`
// is the pallet's own label - container reference + pallet number, eg
// YF701_01 - which is what used to be written under `location` here.
export const CSV_HEADER = [
  "area",
  "cont",
  "pal",
  "location",
  "pallet_id",
  "cat",
  "item",
  "code",
  "diam_value",
  "length_value",
  "size",
  "qty",
  "diam_display",
  "length_display",
  "PO"
];

/** GTP tex screws are black - the stock list writes their size as eg 12 X 25 (BLACK). */
const blackSize = (item: string | null, size: string) =>
  /^GTP/i.test(item?.trim() ?? "") && !/\(BLACK\)/i.test(size) ? `${size} (BLACK)` : size;

/**
 * Turns parsed lines into finished rows.
 *
 * Pallet IDs stay plain (eg GD205_05). A pallet with two or more lines is a
 * mixed pallet - the label shows a MIX-n arrow, where n counts its lines.
 */
export const buildRows = (lines: ParsedLine[], cont: string): ContainerRow[] => {
  const counts = new Map<string, number>();

  for (const line of lines) {
    const key = padPallet(line.pallet);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return lines.map((line) => {
    const pal = padPallet(line.pallet);
    const palletLines = counts.get(pal) ?? 1;
    const location = `${cont}_${pal}`;
    const baseSize =
      line.sizeOverride ?? `${line.diamDisplay} X ${line.lengthDisplay}`;
    const size = blackSize(line.item, baseSize);

    return { ...line, pal, location, palletLines, size };
  });
};

const escapeCell = (value: string) =>
  /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

export const toCsv = (rows: ContainerRow[], cont: string): string => {
  const lines = rows.map((row) =>
    [
      "CONTAINER",
      cont,
      row.pal,
      "CONTAINER",
      row.location,
      row.cat ?? "",
      row.item ?? "",
      row.code ?? "",
      toCsvNumber(row.diamValue),
      toCsvNumber(row.lengthValue),
      row.size,
      row.qty === null ? "" : String(row.qty),
      row.diamDisplay,
      row.lengthDisplay,
      row.po
    ]
      .map(escapeCell)
      .join(",")
  );

  return [CSV_HEADER.join(","), ...lines].join("\n");
};

const toNumber = (text: string): number | null => {
  const cleaned = text.replace(/,/g, "").trim();
  const value = Number(cleaned);
  return cleaned && Number.isFinite(value) ? value : null;
};

/**
 * Reads a pallet-label CSV back into lines - either one this tool wrote, or
 * one filled in by hand for a supplier with no rules yet. Only `item` and
 * `qty` are strictly needed for a label; the pallet number comes from `pal`,
 * or failing that from the end of `pallet_id` (eg YF701_01 -> 01). Old
 * "(MIX-n)" tags are dropped - buildRows works mixed pallets out again.
 */
export const fromCsv = (text: string): { lines: ParsedLine[]; cont: string } => {
  const [header = [], ...data] = parseCsv(text);
  const columns = header.map((name) => name.trim().toLowerCase());
  const col = (name: string) => columns.indexOf(name);

  if (col("item") < 0 || col("qty") < 0) {
    throw new Error("The CSV needs at least an item and a qty column.");
  }

  let cont = "";

  const lines = data
    .filter((cells) => cells.some((cell) => cell.trim()))
    .map((cells): ParsedLine => {
      const get = (name: string) => (col(name) >= 0 ? (cells[col(name)] ?? "").trim() : "");
      const palletId = stripMix(get("pallet_id"));
      const underscore = palletId.lastIndexOf("_");

      if (!cont) cont = get("cont") || (underscore > 0 ? palletId.slice(0, underscore) : "");

      const pallet =
        stripMix(get("pal")) ||
        (underscore > 0 ? palletId.slice(underscore + 1) : palletId);

      const diamDisplay = get("diam_display") || get("diam_value");
      const lengthDisplay = get("length_display") || get("length_value");
      const size = get("size").toUpperCase();
      const item = get("item").toUpperCase() || null;
      const qty = toNumber(get("qty"));

      const review: string[] = [];
      if (!pallet) review.push("No pallet number");
      if (!item) review.push("No item");
      if (qty === null) review.push("No qty");

      return {
        pallet,
        cat: get("cat").toUpperCase() || null,
        item,
        code: get("code").toUpperCase() || null,
        diamValue: toNumber(get("diam_value") || diamDisplay),
        lengthValue: toNumber(get("length_value") || lengthDisplay),
        diamDisplay,
        lengthDisplay,
        sizeOverride: size && size !== `${diamDisplay} X ${lengthDisplay}` ? size : null,
        qty,
        po: get("po"),
        description: "",
        rawSize: get("size"),
        review
      };
    });

  return { lines, cont: cont.toUpperCase() };
};

import Anthropic from "@anthropic-ai/sdk";
import type { ParsedLine } from "./types";
import { stripMix } from "@/lib/palletId";

/**
 * Reads a packing list's pages with Claude Haiku, for when the supplier's
 * rules and OCR make a poor job of it (or the supplier has no rules yet).
 * The supplier's rule notes tell it how GWS names things, and whatever the
 * rules did read is passed in as a draft to correct. Server only - it needs
 * ANTHROPIC_API_KEY.
 */

const MODEL = "claude-haiku-5-5";

/** Haiku 5.5 list prices in dollars per million tokens, for prompts under 100K tokens. */
const INPUT_PRICE = 0.1;
const OUTPUT_PRICE = 0.5;

const SYSTEM = `You read supplier packing lists for GWS, a fasteners wholesaler in Ireland, and turn them into rows for pallet labels.
You are given every page of one packing list as an image. Ignore handwriting - only printed text counts.
Copy numbers exactly as printed. If you can't read something with confidence, say so in the row's note rather than guessing silently.`;

export type AiPackingRequest = {
  /** Each page as a base64 JPEG, in order. */
  images: string[];
  supplier: { label: string; notes: string[] };
  /** What the supplier's rules read, if they ran - may be wrong in places. */
  draft: ParsedLine[];
  /** The category and item names already in the stock list. */
  itemsByCat: Record<string, string[]>;
};

type AiRow = {
  pallet: string;
  cat: string | null;
  item: string | null;
  code: string | null;
  diam: string;
  length: string;
  size: string;
  qty: number | null;
  po: string;
  description: string;
  note: string;
};

type AiAnswer = { rows: AiRow[]; printed_total_qty: number | null };

export type AiPackingReading = {
  lines: ParsedLine[];
  /** The grand total quantity printed on the packing list, when there is one. */
  printedTotal: number | null;
  inputTokens: number;
  outputTokens: number;
  cost: number;
};

const ROW_SCHEMA = {
  type: "object",
  properties: {
    pallet: { type: "string" },
    cat: { anyOf: [{ type: "string" }, { type: "null" }] },
    item: { anyOf: [{ type: "string" }, { type: "null" }] },
    code: { anyOf: [{ type: "string" }, { type: "null" }] },
    diam: { type: "string" },
    length: { type: "string" },
    size: { type: "string" },
    qty: { anyOf: [{ type: "number" }, { type: "null" }] },
    po: { type: "string" },
    description: { type: "string" },
    note: { type: "string" }
  },
  required: ["pallet", "cat", "item", "code", "diam", "length", "size", "qty", "po", "description", "note"],
  additionalProperties: false
};

const SCHEMA = {
  type: "object",
  properties: {
    rows: { type: "array", items: ROW_SCHEMA },
    printed_total_qty: { anyOf: [{ type: "number" }, { type: "null" }] }
  },
  required: ["rows", "printed_total_qty"],
  additionalProperties: false
};

const describeDraft = (draft: ParsedLine[]) =>
  draft.length
    ? `\n\nThe supplier's rules already read it by OCR as below (pallet | cat | item | code | diam | length | size | qty | po | problems). Use it to see how GWS names and sizes this supplier's goods, but OCR often misreads numbers, so check every value against the pages and read the right one:\n${draft
        .map((l) =>
          [
            l.pallet,
            l.cat ?? "",
            l.item ?? "",
            l.code ?? "",
            l.diamDisplay,
            l.lengthDisplay,
            l.sizeOverride ?? `${l.diamDisplay} X ${l.lengthDisplay}`,
            l.qty ?? "",
            l.po,
            l.review.join("; ")
          ].join(" | ")
        )
        .join("\n")}`
    : "";

const describeVocab = (itemsByCat: Record<string, string[]>) => {
  const lines = Object.entries(itemsByCat).map(([cat, items]) => `- ${cat}: ${items.join(", ")}`);
  return lines.length
    ? `\n\nThe stock list's categories and their item names - use these names (cat, then item) wherever one fits:\n${lines.join("\n")}`
    : "";
};

const toNumber = (text: string): number | null => {
  const match = text.match(/\d+(\.\d+)?/);
  return match ? Number(match[0]) : null;
};


const clean = (text: string | null) => text?.trim().toUpperCase() || null;

export const readPackingListWithAi = async ({
  images,
  supplier,
  draft,
  itemsByCat
}: AiPackingRequest): Promise<AiPackingReading> => {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("AI reading isn't set up - ANTHROPIC_API_KEY is missing");

  const question = `This is a packing list from ${supplier.label}. Give one row per line item, in the order printed.

How GWS turns this supplier's packing lists into rows:
${supplier.notes.map((n) => `- ${n}`).join("\n")}

Each row:
- pallet: the pallet / case / package number as printed, number only - no (MIX-n), the tool works out mixed pallets itself (a pallet holding several products gets one row per product, each with the same pallet number)
- cat and item: the GWS category and item name (item includes the finish, eg BOLT HDG)
- code: the supplier's item code where the rules above use one, otherwise null
- diam and length: as GWS writes them, eg 16 and 40 for M16X40
- size: usually "diam X length", eg 16 X 40
- qty: the number of pieces on that row
- po: the buyer's order number, written the way the rules above say
- description: the description and size exactly as printed, so a person can check it
- note: anything you weren't sure of, or "" when the row reads clearly
Also give printed_total_qty: the grand total quantity printed on the packing list, or null if there isn't one.${describeDraft(draft)}${describeVocab(itemsByCat)}`;

  const response = await new Anthropic().messages.create({
    model: MODEL,
    max_tokens: 16000,
    system: SYSTEM,
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    messages: [
      {
        role: "user",
        content: [
          ...images.map((data) => ({
            type: "image" as const,
            source: { type: "base64" as const, media_type: "image/jpeg" as const, data }
          })),
          { type: "text", text: question }
        ]
      }
    ]
  });

  if (response.stop_reason === "refusal") throw new Error("The AI declined to read this packing list");
  if (response.stop_reason === "max_tokens") throw new Error("The AI's answer was cut off - the packing list may be too long");

  const text = response.content.find((b) => b.type === "text");
  if (!text || text.type !== "text") throw new Error("The AI gave no answer");

  const answer = JSON.parse(text.text) as AiAnswer;

  const lines = answer.rows.map((row): ParsedLine => {
    const diamDisplay = row.diam.trim().toUpperCase();
    const lengthDisplay = row.length.trim().toUpperCase();
    const size = row.size.trim().toUpperCase();
    const review = row.note.trim() ? [`AI: ${row.note.trim()}`] : [];
    // The tool works mixed pallets out itself, so a "(MIX-n)" the AI copied from the draft is dropped.
    const pallet = stripMix(row.pallet);
    if (!pallet) review.push("No pallet number");
    if (row.qty === null) review.push("No qty");

    return {
      pallet,
      cat: clean(row.cat),
      item: clean(row.item),
      code: clean(row.code),
      diamValue: toNumber(diamDisplay),
      lengthValue: toNumber(lengthDisplay),
      diamDisplay,
      lengthDisplay,
      sizeOverride: size && size !== `${diamDisplay} X ${lengthDisplay}` ? size : null,
      qty: row.qty,
      po: row.po.trim(),
      description: row.description.trim(),
      rawSize: "",
      review
    };
  });

  const { input_tokens: inputTokens, output_tokens: outputTokens } = response.usage;
  return {
    lines,
    printedTotal: answer.printed_total_qty,
    inputTokens,
    outputTokens,
    cost: (inputTokens * INPUT_PRICE + outputTokens * OUTPUT_PRICE) / 1_000_000
  };
};

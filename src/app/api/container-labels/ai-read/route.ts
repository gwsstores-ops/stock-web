import { NextResponse } from "next/server";
import { readPackingListWithAi, type AiPackingRequest } from "@/lib/containers/ai";

/** More pages than this won't fit in one request (4.5 MB) or one answer. */
const MAX_PAGES = 8;

// POST { images (base64 JPEG per page), supplier { label, notes }, draft, itemsByCat }
//   -> { lines, printedTotal, inputTokens, outputTokens, cost }
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as AiPackingRequest | null;

  if (!body || !Array.isArray(body.images) || !body.images.length || !body.supplier?.label) {
    return NextResponse.json({ error: "Missing pages or supplier" }, { status: 400 });
  }

  if (body.images.length > MAX_PAGES) {
    return NextResponse.json(
      { error: `AI reading takes up to ${MAX_PAGES} pages - this packing list has ${body.images.length}` },
      { status: 400 }
    );
  }

  try {
    return NextResponse.json(
      await readPackingListWithAi({
        images: body.images,
        supplier: { label: body.supplier.label, notes: body.supplier.notes ?? [] },
        draft: Array.isArray(body.draft) ? body.draft : [],
        itemsByCat: body.itemsByCat ?? {}
      })
    );
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "AI reading failed" }, { status: 502 });
  }
}

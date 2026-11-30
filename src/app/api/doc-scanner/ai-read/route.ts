import { NextResponse } from "next/server";
import { readWithAi } from "@/lib/docScanner/ai";
import type { DocTemplate } from "@/lib/docScanner/types";

// POST { template, image (page 1 as base64 JPEG) } -> { fields, inputTokens, outputTokens, cost }
// The template comes with the request so the editor can try changes before saving.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const template = body?.template as DocTemplate | undefined;

  if (!template?.name || !Array.isArray(template.fields) || typeof body.image !== "string") {
    return NextResponse.json({ error: "Missing template or page" }, { status: 400 });
  }

  try {
    return NextResponse.json(await readWithAi(body.image, template));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "AI reading failed" }, { status: 502 });
  }
}

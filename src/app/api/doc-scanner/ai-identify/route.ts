import { NextResponse } from "next/server";
import { identifyWithAi } from "@/lib/docScanner/ai";
import type { DocTemplate } from "@/lib/docScanner/types";

// POST { templates, image (page 1 as base64 JPEG) } -> { templateId, inputTokens, outputTokens, cost }
// The templates come with the request so the editor can try one before it's saved.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const templates = body?.templates as DocTemplate[] | undefined;

  if (!Array.isArray(templates) || !templates.length || typeof body.image !== "string") {
    return NextResponse.json({ error: "Missing templates or page" }, { status: 400 });
  }

  try {
    return NextResponse.json(await identifyWithAi(body.image, templates));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "AI reading failed" }, { status: 502 });
  }
}

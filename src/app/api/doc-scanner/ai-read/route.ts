import { NextResponse } from "next/server";
import { readWithAi, type Correction } from "@/lib/docScanner/ai";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { CORRECTIONS_SHOWN, type DocTemplate } from "@/lib/docScanner/types";

// POST { template, image (page 1 as base64 JPEG) } -> { fields, inputTokens, outputTokens, cost }
// The template comes with the request so the editor can try changes before saving.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const template = body?.template as DocTemplate | undefined;

  if (!template?.name || !Array.isArray(template.fields) || typeof body.image !== "string") {
    return NextResponse.json({ error: "Missing template or page" }, { status: 400 });
  }

  // A saved template's corrections from the Review screen. Without them it still reads, just without the hints.
  let corrections: Correction[] = [];
  // Only fields the template still has, so corrections to deleted ones don't use up places.
  const fieldKeys = template.fields.map((f) => f.key);
  if (template.id && fieldKeys.length) {
    const { data } = await supabaseAdmin()
      .from("doc_correction")
      .select("field_key, read_value, corrected_value")
      .eq("template_id", template.id)
      .in("field_key", fieldKeys)
      .order("updated_at", { ascending: false })
      // One save gives its corrections the same time; break ties as the Corrections tab does.
      .order("id", { ascending: false })
      .limit(CORRECTIONS_SHOWN);
    corrections = data ?? [];
  }

  try {
    return NextResponse.json(await readWithAi(body.image, template, corrections));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "AI reading failed" }, { status: 502 });
  }
}

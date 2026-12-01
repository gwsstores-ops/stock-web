import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { BUCKET, adminOnly, safeName } from "@/lib/docScanner/server";

// Files go straight from the browser to storage with this one-off link, since
// a scan can be bigger than a Vercel request is allowed to be (4.5 MB).
// POST { fileName, folder: "docs" | "samples" } -> { path, token }. Template samples are Admin only.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const folder = body.folder === "samples" ? "samples" : "docs";
  if (folder === "samples") {
    const denied = await adminOnly();
    if (denied) return denied;
  }
  const month = new Date().toISOString().slice(0, 7);
  const path = `${folder}/${month}/${crypto.randomUUID()}_${safeName(String(body.fileName ?? ""))}`;

  const { data, error } = await supabaseAdmin().storage.from(BUCKET).createSignedUploadUrl(path);

  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? "Could not start the upload" }, { status: 500 });
  }

  return NextResponse.json({ path: data.path, token: data.token });
}

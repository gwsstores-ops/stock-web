import { NextResponse } from "next/server";
import { adminOnly } from "@/lib/docScanner/server";

// GET -> { admin } whether this browser is logged into Admin, to show the Edit button.
export async function GET() {
  return NextResponse.json({ admin: (await adminOnly()) === null });
}

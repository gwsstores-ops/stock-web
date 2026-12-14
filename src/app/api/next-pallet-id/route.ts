import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

// POST -> { palletId } - the next unused pallet ID from the shared sequence
// (see migration 29). Each call uses one up, so it's only called on a click.
export async function POST() {
  const { data, error } = await supabaseAdmin().rpc("next_pallet_id");

  if (error || typeof data !== "string") {
    return NextResponse.json({ error: error?.message ?? "Could not get a new pallet ID" }, { status: 500 });
  }

  return NextResponse.json({ palletId: data });
}

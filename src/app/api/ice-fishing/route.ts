import { NextResponse } from "next/server";
import { buildIceFishingSnapshot } from "../../../lib/iceFishing";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

/** Ice Fishing-status, dygnsanalys och tidsteorier – bara när vyn är öppen. */
export async function GET() {
  try {
    const snapshot = await buildIceFishingSnapshot();
    return NextResponse.json(snapshot);
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Kunde inte hämta Ice Fishing-resultat";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import {
  assessOddsetEventById,
  searchOddsetMatches,
} from "../../../../lib/oddset";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

/** Sök öppna Oddset-matcher eller hämta en specifik matchbedömning. */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const eventIdRaw = searchParams.get("eventId");
    if (eventIdRaw) {
      const eventId = Number(eventIdRaw);
      const assessment = await assessOddsetEventById(eventId);
      if (!assessment) {
        return NextResponse.json(
          { error: "Hittade ingen matchinfo för det id:t" },
          { status: 404 }
        );
      }
      return NextResponse.json({ assessment });
    }

    const q = (searchParams.get("q") || "").trim();
    if (q.length < 2) {
      return NextResponse.json({
        assessments: [],
        note: "Skriv minst 2 tecken för att söka.",
      });
    }
    const assessments = await searchOddsetMatches(q, 8);
    return NextResponse.json({
      assessments,
      note: assessments.length
        ? null
        : "Inga öppna Oddset-matcher matchade sökningen.",
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Kunde inte söka Oddset-matcher";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

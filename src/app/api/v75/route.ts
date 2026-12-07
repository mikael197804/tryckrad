import { NextResponse } from "next/server";
import { buildV75DayTip } from "../../../lib/v75";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

export async function GET() {
  try {
    const tip = await buildV75DayTip();
    return NextResponse.json(tip);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Okänt fel vid V75-analys";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

import { NextResponse } from "next/server";
import { buildV64DayTip } from "../../../lib/v75";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

export async function GET() {
  try {
    const tip = await buildV64DayTip();
    return NextResponse.json(tip);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Okänt fel vid V64-analys";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

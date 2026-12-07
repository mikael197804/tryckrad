import { NextResponse } from "next/server";
import { buildTvillingDayTip } from "../../../lib/tvilling";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

export async function GET() {
  try {
    const tip = await buildTvillingDayTip();
    return NextResponse.json(tip);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Okänt fel vid Tvilling-analys";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

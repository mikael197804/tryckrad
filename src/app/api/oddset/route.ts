import { NextRequest, NextResponse } from "next/server";
import {
  buildOddsetDayTip,
  type OddsetCandidate,
  type OddsetLesson,
} from "../../../lib/oddset";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

type ClientTip = OddsetCandidate & { tippedAt?: string };

async function runOddset(opts: {
  clientTips?: ClientTip[];
  clientLessons?: OddsetLesson[];
}) {
  return buildOddsetDayTip({
    clientTips: opts.clientTips,
    clientLessons: opts.clientLessons,
  });
}

export async function GET() {
  try {
    const payload = await runOddset({});
    return NextResponse.json(payload);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Okänt fel vid Oddset-analys";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

export async function POST(req: NextRequest) {
  try {
    let clientTips: ClientTip[] | undefined;
    let clientLessons: OddsetLesson[] | undefined;
    try {
      const body = (await req.json()) as {
        clientTips?: ClientTip[];
        clientLessons?: OddsetLesson[];
      };
      if (Array.isArray(body?.clientTips)) clientTips = body.clientTips;
      if (Array.isArray(body?.clientLessons)) clientLessons = body.clientLessons;
    } catch {
      clientTips = undefined;
      clientLessons = undefined;
    }
    const payload = await runOddset({ clientTips, clientLessons });
    return NextResponse.json(payload);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Okänt fel vid Oddset-analys";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

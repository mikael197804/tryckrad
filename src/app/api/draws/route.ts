import { NextRequest, NextResponse } from "next/server";
import { runWithFreshFetch } from "../../../lib/fetch-mode";
import { buildAllDrawBundles } from "../../../lib/pipeline";
import { PRE_CLOSE_REFRESH_MS } from "../../../lib/refresh";
import type { ProductKind } from "../../../lib/svenskaspel";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    const raw = req.nextUrl.searchParams.get("product") ?? "powerplay";
    const allowed: ProductKind[] = [
      "powerplay",
      "topptipset",
      "stryktipset",
      "europatipset",
      "maltipset",
    ];
    const product: ProductKind = allowed.includes(raw as ProductKind)
      ? (raw as ProductKind)
      : "powerplay";
    const fresh =
      req.nextUrl.searchParams.get("fresh") === "1" ||
      req.nextUrl.searchParams.get("fresh") === "true";
    const light =
      req.nextUrl.searchParams.get("light") === "1" ||
      req.nextUrl.searchParams.get("light") === "true" ||
      req.nextUrl.searchParams.get("mallar") === "1";

    const draws = fresh
      ? await runWithFreshFetch(() =>
          buildAllDrawBundles(product, { light })
        )
      : await buildAllDrawBundles(product, { light });

    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      product,
      count: draws.length,
      draws,
      preCloseRefreshMinutes: PRE_CLOSE_REFRESH_MS / 60000,
      fresh,
      light,
      disclaimer:
        "Analysverktyg – inga spelråd med garanti. Spela ansvarsfullt (18+).",
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Okänt fel vid hämtning";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

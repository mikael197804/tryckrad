import { upstreamFetchInit } from "./fetch-mode";
import type { Distribution, Odds, Outcome, TeamInfo } from "./types";

const DRAWS_URL = "https://api.www.svenskaspel.se/draw/1/powerplay/draws";

export type ProductKind =
  | "powerplay"
  | "topptipset"
  | "stryktipset"
  | "europatipset"
  | "maltipset";

/** Stryk/Europa: 13 matcher, samma system (inkl. R 4-4-144). */
export function isStrykFamilyProduct(product: string): boolean {
  return product === "stryktipset" || product === "europatipset";
}

export type RawDraw = {
  drawNumber: number;
  productName: string;
  productId?: number;
  regCloseDescription: string;
  regCloseTime: string;
  regOpenTime: string;
  rowPrice: string;
  currentNetSale?: string;
  drawState?: string;
  sport?: { name: string };
  relatedDraws?: Array<{
    productId: number;
    drawNumber: number;
    regCloseTime: string;
  }>;
  drawEvents: RawEvent[];
};

export type RawMatchScore = {
  home?: string;
  away?: string;
  sportEventResultType?: string;
  description?: string;
  type?: number;
};

export type RawEvent = {
  eventNumber: number;
  eventDescription: string;
  cancelled: boolean;
  /** T.ex. "Lottad till 1 mål" när matchen strukits. */
  eventComment?: string | null;
  odds?: { one?: string; x?: string; two?: string } | null;
  startOdds?: { one?: string; x?: string; two?: string } | null;
  svenskaFolket?: {
    one?: string;
    x?: string;
    two?: string;
  } | null;
  providerIds?: Array<{ provider?: string; type?: string; id?: string }> | null;
  match: {
    matchId: number;
    matchStart: string;
    participants: Array<{
      id: number;
      type: "home" | "away";
      name: string;
      shortName: string;
    }>;
    league: { name: string };
    /** Live/FT-mål från Svenska Spel (90 min – inte aggregat). */
    result?: RawMatchScore[] | null;
  };
};

/** Officiell API-slug per productId – blanda aldrig kuponger. */
const PRODUCT_ID_SLUG: Record<number, string> = {
  1: "stryktipset",
  2: "europatipset",
  8: "maltipset",
  23: "topptipsetstryk",
  24: "topptipsetextra",
  25: "topptipset",
  28: "powerplay",
};

/**
 * Rätt Svenska Spel-slug för just denna kupong.
 * Topptipset / Stryk / Extra har olika drawNumber-serier.
 */
export function drawApiSlug(
  draw: Pick<RawDraw, "productId" | "productName">
): string {
  if (draw.productId != null && PRODUCT_ID_SLUG[draw.productId]) {
    return PRODUCT_ID_SLUG[draw.productId];
  }
  const name = String(draw.productName || "").toLowerCase();
  if (name.includes("topp") && name.includes("stryk")) return "topptipsetstryk";
  if (name.includes("topp") && name.includes("extra")) return "topptipsetextra";
  if (name.includes("topp")) return "topptipset";
  if (name.includes("europa")) return "europatipset";
  if (name.includes("stryk")) return "stryktipset";
  if (name.includes("mål") || name.includes("mal")) return "maltipset";
  if (name.includes("power")) return "powerplay";
  return "topptipset";
}

export type ParsedFacit = {
  outcome: Outcome | null;
  homeGoals: number;
  awayGoals: number;
  totalGoals: number;
  status: "ft" | "live" | "lottery";
  note: string | null;
};

/** Lottad match (Måltipset): "Lottad till 1 mål" → 1 mål i facit. */
function parseLotteryGoals(event: RawEvent): ParsedFacit | null {
  const comment = String(event.eventComment || "").trim();
  if (!comment) return null;
  const m = comment.match(/lottad\s+till\s+(\d+)\s*mål/i);
  if (!m) return null;
  const total = Number(m[1]);
  if (!Number.isFinite(total) || total < 0) return null;
  return {
    outcome: null,
    homeGoals: total,
    awayGoals: 0,
    totalGoals: total,
    status: "lottery",
    note: comment,
  };
}

/**
 * 1X2/mål-facit från Svenska Spels matchresultat.
 * Fulltime = klart (90 min). Current utan FT = live. Lottad = fast målantal.
 * Aldrig halvlek/aggregat.
 */
export function parseEventFacit(event: RawEvent): ParsedFacit | null {
  const lottery = parseLotteryGoals(event);
  if (lottery) return lottery;

  const results = event.match?.result;
  if (!Array.isArray(results) || results.length === 0) return null;
  const ft = results.find((r) => r.sportEventResultType === "Fulltime");
  const cur = results.find((r) => r.sportEventResultType === "Current");
  const row = ft || cur;
  if (!row) return null;
  const h = Number(row.home);
  const a = Number(row.away);
  if (!Number.isFinite(h) || !Number.isFinite(a)) return null;
  const outcome: Outcome = h > a ? "1" : h < a ? "2" : "X";
  return {
    outcome,
    homeGoals: h,
    awayGoals: a,
    totalGoals: h + a,
    status: ft ? "ft" : "live",
    note: null,
  };
}

/**
 * Måltipset-rank: flest mål, vid lika flest bortamål, därefter lägst matchnr
 * (Svenska Spels spelregler).
 */
export function rankMaltipsetTop8(
  events: Array<{
    eventNumber: number;
    homeGoals: number;
    awayGoals: number;
  }>
): { top8: Set<number>; rankByEvent: Map<number, number> } {
  const sorted = [...events].sort(
    (a, b) =>
      b.homeGoals +
        b.awayGoals -
        (a.homeGoals + a.awayGoals) ||
      b.awayGoals - a.awayGoals ||
      a.eventNumber - b.eventNumber
  );
  const rankByEvent = new Map<number, number>();
  sorted.forEach((e, i) => rankByEvent.set(e.eventNumber, i + 1));
  return {
    top8: new Set(sorted.slice(0, 8).map((e) => e.eventNumber)),
    rankByEvent,
  };
}

function parseSvNumber(value: string | undefined | null): number | null {
  if (value == null || value === "") return null;
  const n = Number(String(value).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

export function parseOdds(raw?: RawEvent["odds"]): Odds {
  return {
    one: parseSvNumber(raw?.one),
    x: parseSvNumber(raw?.x),
    two: parseSvNumber(raw?.two),
  };
}

export function parseDistribution(
  raw?: RawEvent["svenskaFolket"]
): Distribution {
  return {
    one: parseSvNumber(raw?.one) ?? 0,
    x: parseSvNumber(raw?.x) ?? 0,
    two: parseSvNumber(raw?.two) ?? 0,
  };
}

export function favouriteFromDist(dist: Distribution): Outcome {
  const entries: [Outcome, number][] = [
    ["1", dist.one],
    ["X", dist.x],
    ["2", dist.two],
  ];
  entries.sort((a, b) => b[1] - a[1]);
  return entries[0][0];
}

export function participants(
  event: RawEvent
): { home: TeamInfo; away: TeamInfo } {
  const homeRaw = event.match.participants.find((p) => p.type === "home");
  const awayRaw = event.match.participants.find((p) => p.type === "away");
  if (!homeRaw || !awayRaw) {
    throw new Error(`Saknar lag i event ${event.eventNumber}`);
  }
  return {
    home: {
      id: homeRaw.id,
      name: homeRaw.name,
      shortName: homeRaw.shortName,
      type: "home",
    },
    away: {
      id: awayRaw.id,
      name: awayRaw.name,
      shortName: awayRaw.shortName,
      type: "away",
    },
  };
}

/** Processminne – ingen Vercel Runtime/Data Cache. */
const svsMemCache = new Map<string, { at: number; data: unknown }>();
const SVS_MEM_TTL_MS = 60_000;

async function fetchJson(url: string): Promise<unknown> {
  const cached = svsMemCache.get(url);
  if (cached && Date.now() - cached.at < SVS_MEM_TTL_MS) {
    return cached.data;
  }
  const res = await fetch(
    url,
    upstreamFetchInit({
      headers: {
        Accept: "application/json",
        "User-Agent": "TryckRad/1.0 (analysverktyg)",
      },
    })
  );
  if (!res.ok) {
    throw new Error(`Kunde inte hämta ${url} (${res.status})`);
  }
  const data = await res.json();
  svsMemCache.set(url, { at: Date.now(), data });
  return data;
}

const HISTORY_KEEP_MS = 24 * 60 * 60 * 1000;

/**
 * Senaste relevanta tidpunkten för en omgång: sista avspark eller stängning.
 * Så gårdagens matcher syns i Resultat även om kupongen stängde tidigare.
 */
export function drawActivityMs(d: RawDraw): number {
  const close = Date.parse(d.regCloseTime);
  let latest = Number.isFinite(close) ? close : 0;
  for (const ev of d.drawEvents || []) {
    const kick = Date.parse(ev?.match?.matchStart || "");
    if (Number.isFinite(kick) && kick > latest) latest = kick;
  }
  return latest;
}

/** Stängda/finaliserade omgångar som fortfarande ska synas (Spelas nu + resultat 24 h bak). */
function isRecentClosedDraw(d: RawDraw, now = Date.now()): boolean {
  const state = String(d.drawState || "");
  if (state !== "Closed" && state !== "Finalized") return false;
  const activity = drawActivityMs(d);
  if (!activity) return false;
  return now - activity <= HISTORY_KEEP_MS;
}

export async function fetchPowerplayDraws(): Promise<RawDraw[]> {
  const data = (await fetchJson(DRAWS_URL)) as { draws?: RawDraw[] };
  const listed = (data.draws ?? []).filter(
    (d) => Array.isArray(d.drawEvents) && d.drawEvents.length > 0
  );

  // List-API ger bara Open – hämta nyligen Closed/Finalized bakåt så
  // "Spelas nu" (t.ex. Örebro–Frölunda) syns i tipp + resultat.
  const openNums = listed
    .map((d) => d.drawNumber)
    .filter((n) => Number.isFinite(n));
  const lowestOpen = openNums.length ? Math.min(...openNums) : null;
  const probeFrom = lowestOpen ?? null;
  const recentClosed: RawDraw[] = [];
  if (probeFrom != null && probeFrom > 1) {
    const probes: number[] = [];
    // Sondera tillräckligt bakåt så gårdagens omgångar (24 h) hittas
    for (let n = probeFrom - 1; n >= Math.max(1, probeFrom - 16); n--) {
      probes.push(n);
    }
    const fetched = await Promise.all(
      probes.map((n) => fetchOptionalDraw("powerplay", n))
    );
    for (const d of fetched) {
      if (!d?.drawEvents?.length) continue;
      if (!isRecentClosedDraw(d)) continue;
      recentClosed.push(d);
    }
  }

  const byNum = new Map<number, RawDraw>();
  for (const d of [...recentClosed, ...listed]) {
    byNum.set(d.drawNumber, d);
  }
  return [...byNum.values()].sort(
    (a, b) =>
      new Date(a.regCloseTime).getTime() - new Date(b.regCloseTime).getTime()
  );
}

async function fetchOptionalDraw(
  slug: string,
  drawNumber: number
): Promise<RawDraw | null> {
  try {
    const detail = (await fetchJson(
      `https://api.www.svenskaspel.se/draw/1/${slug}/draws/${drawNumber}`
    )) as { draw?: RawDraw };
    return detail.draw ?? null;
  } catch {
    return null;
  }
}

/** Hämta en specifik Powerplay-omgång (t.ex. #4826 Spelas nu). */
export async function fetchOptionalPowerplayDraw(
  drawNumber: number
): Promise<RawDraw | null> {
  return fetchOptionalDraw("powerplay", drawNumber);
}

/** Hitta högsta befintliga Topptipset-drawNumber (list-API kräver nyckel). */
async function findLatestTopptipsetDrawNumber(): Promise<number> {
  // Snabb sond: hitta en giltig ankare högt upp, gå sedan uppåt till latest.
  const seeds = [5200, 5000, 4800, 4600, 4500, 4470, 4400, 4200, 4000];
  let anchor: number | null = null;
  // Parallell första träff bland seeds (högsta som finns)
  {
    const hits = (
      await Promise.all(
        seeds.map(async (n) =>
          (await fetchOptionalDraw("topptipset", n)) ? n : 0
        )
      )
    ).filter((n) => n > 0);
    if (hits.length) anchor = Math.max(...hits);
  }
  if (anchor == null) {
    // Sista utväg: grov parallell-sweep
    const sweep: number[] = [];
    for (let n = 3500; n <= 5500; n += 50) sweep.push(n);
    const found = (
      await Promise.all(
        sweep.map(async (n) => ((await fetchOptionalDraw("topptipset", n)) ? n : 0))
      )
    ).filter((n) => n > 0);
    if (!found.length) return 4400;
    anchor = Math.max(...found);
  }

  let best = anchor;
  // Gå uppåt i parallella chunkar tills 404
  for (;;) {
    const probes = [best + 1, best + 2, best + 3, best + 4, best + 5];
    const hits = (
      await Promise.all(
        probes.map(async (n) => {
          const d = await fetchOptionalDraw("topptipset", n);
          return d ? n : 0;
        })
      )
    ).filter((n) => n > 0);
    if (!hits.length) break;
    best = Math.max(...hits);
  }
  return best;
}

/** Öppen tipp eller nyligen stängd (Spelas nu / facit inom HISTORY_KEEP_MS). */
function isOpenOrRecentResultDraw(
  d: RawDraw | null | undefined,
  now = Date.now()
): boolean {
  if (!d?.drawEvents?.length) return false;
  const state = String(d.drawState || "");
  if (state === "Closed" || state === "Finalized") {
    return isRecentClosedDraw(d, now);
  }
  // Open / okänd – hoppa över om stängningstid redan passerat med marginal
  if (new Date(d.regCloseTime).getTime() < now - 5 * 60 * 1000) {
    return false;
  }
  return true;
}

/** Dagliga Topptipset-omgångar (productId 25) – inkl. nyligen stängda för facit. */
async function fetchDailyTopptipsetDraws(
  opts?: { compact?: boolean }
): Promise<RawDraw[]> {
  const latest = await findLatestTopptipsetDrawNumber();
  // compact: färre omgångar (Mallar) – men måste nå dagens Closed/"Spelas nu"
  // bakom en kedja av framtida Open (annars hoppas t.ex. #4476 över).
  const back = opts?.compact ? 18 : 24;
  const ahead = opts?.compact ? 2 : 3;
  const start = Math.max(1, latest - back);
  const end = latest + ahead;
  const numbers: number[] = [];
  for (let n = start; n <= end; n++) numbers.push(n);

  const fetched = await Promise.all(
    numbers.map((n) => fetchOptionalDraw("topptipset", n))
  );
  const byNum = new Map<number, RawDraw>();
  for (const d of fetched) {
    if (d && isOpenOrRecentResultDraw(d)) byNum.set(d.drawNumber, d);
  }

  // Som Powerplay: sondera bakom lägsta Open så tippstängd kupong alltid hittas
  // även när många framtida Open fyller fönstret.
  const openNums = [...byNum.values()]
    .filter((d) => String(d.drawState || "") === "Open")
    .map((d) => d.drawNumber)
    .filter((n) => Number.isFinite(n));
  const lowestOpen = openNums.length ? Math.min(...openNums) : latest;
  const closedBack = opts?.compact ? 8 : 12;
  const closedProbes: number[] = [];
  for (
    let n = lowestOpen - 1;
    n >= Math.max(1, lowestOpen - closedBack);
    n--
  ) {
    if (!byNum.has(n)) closedProbes.push(n);
  }
  if (closedProbes.length) {
    const extra = await Promise.all(
      closedProbes.map((n) => fetchOptionalDraw("topptipset", n))
    );
    for (const d of extra) {
      if (d && isOpenOrRecentResultDraw(d)) byNum.set(d.drawNumber, d);
    }
  }

  return [...byNum.values()];
}

/** Hitta senaste föräldra-drawNumber när list-API är tomt eller bara framtida. */
async function findLatestParentDrawNumber(
  slug: string,
  seeds: number[]
): Promise<number | null> {
  const hits = (
    await Promise.all(
      seeds.map(async (n) => ((await fetchOptionalDraw(slug, n)) ? n : 0))
    )
  ).filter((n) => n > 0);
  if (!hits.length) return null;
  let best = Math.max(...hits);
  for (;;) {
    const probes = [best + 1, best + 2, best + 3, best + 4];
    const up = (
      await Promise.all(
        probes.map(async (n) => ((await fetchOptionalDraw(slug, n)) ? n : 0))
      )
    ).filter((n) => n > 0);
    if (!up.length) break;
    best = Math.max(...up);
  }
  return best;
}

/** Topptipset via Stryk/Europa relatedDraws (helgkuponger) – rätt slug per nation/kupong. */
async function fetchRelatedTopptipsetDraws(
  opts?: { compact?: boolean }
): Promise<RawDraw[]> {
  const parents: {
    slug: string;
    toppSlug: string;
    productId: number;
    seeds: number[];
  }[] = [
    {
      slug: "stryktipset",
      toppSlug: "topptipsetstryk",
      productId: 23,
      seeds: [6100, 5800, 5500, 5200, 5000, 4900],
    },
    {
      slug: "europatipset",
      toppSlug: "topptipsetextra",
      productId: 24,
      seeds: [2800, 2700, 2650, 2630, 2600, 2500],
    },
  ];
  const found: RawDraw[] = [];
  const seen = new Set<string>();
  // compact: färre stängda föräldrar bakåt (Mallar behöver främst Spelas nu)
  const back = opts?.compact ? 3 : 8;

  async function absorbRelated(parentDraw: RawDraw) {
    for (const rel of parentDraw.relatedDraws ?? []) {
      const meta = parents.find((p) => p.productId === rel.productId);
      if (!meta) continue;
      const key = `${meta.toppSlug}:${rel.drawNumber}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const draw = await fetchOptionalDraw(meta.toppSlug, rel.drawNumber);
      if (!draw || !isOpenOrRecentResultDraw(draw)) continue;
      found.push(draw);
    }
  }

  for (const parent of parents) {
    let listed: RawDraw[] = [];
    try {
      const list = (await fetchJson(
        `https://api.www.svenskaspel.se/draw/1/${parent.slug}/draws`
      )) as { draws?: RawDraw[] };
      listed = list.draws ?? [];
    } catch {
      listed = [];
    }

    for (const parentDraw of listed) {
      await absorbRelated(parentDraw);
    }

    // List-API tappar stängda / tippstängda föräldrar – sondera bakåt
    const openNums = listed
      .map((d) => d.drawNumber)
      .filter((n) => Number.isFinite(n));
    let cursor =
      openNums.length > 0 ? Math.min(...openNums) - 1 : null;
    if (cursor == null) {
      cursor = await findLatestParentDrawNumber(parent.slug, parent.seeds);
    }
    if (cursor != null && cursor >= 1) {
      const probes: number[] = [];
      for (let n = cursor; n >= Math.max(1, cursor - back + 1); n--) {
        probes.push(n);
      }
      const closedParents = await Promise.all(
        probes.map((n) => fetchOptionalDraw(parent.slug, n))
      );
      for (const pd of closedParents) {
        if (!pd) continue;
        const state = String(pd.drawState || "");
        if (
          (state === "Closed" || state === "Finalized") &&
          !isRecentClosedDraw(pd)
        ) {
          continue;
        }
        await absorbRelated(pd);
      }
    }
  }

  return found;
}

/**
 * Direkt sondering av Topptipset Extra/Stryk (egna drawNumber-serier).
 * Säkrar kuponger som redan startat (t.ex. avspark 15:05) även om
 * Europa/Stryk-listan tillfälligt saknar tippstängd förälder.
 */
async function fetchCouponFamilyTopptipsetDraws(
  opts?: { compact?: boolean }
): Promise<RawDraw[]> {
  const families: { slug: string; seeds: number[] }[] = [
    { slug: "topptipsetextra", seeds: [1950, 1900, 1888, 1880, 1850, 1800] },
    { slug: "topptipsetstryk", seeds: [1050, 1000, 990, 950, 900] },
  ];
  const back = opts?.compact ? 4 : 10;
  const ahead = opts?.compact ? 1 : 2;
  const found: RawDraw[] = [];

  for (const fam of families) {
    const latest = await findLatestParentDrawNumber(fam.slug, fam.seeds);
    if (latest == null) continue;
    const numbers: number[] = [];
    for (
      let n = Math.max(1, latest - back);
      n <= latest + ahead;
      n++
    ) {
      numbers.push(n);
    }
    const draws = await Promise.all(
      numbers.map((n) => fetchOptionalDraw(fam.slug, n))
    );
    for (const d of draws) {
      if (d && isOpenOrRecentResultDraw(d)) found.push(d);
    }
  }
  return found;
}

/**
 * Topptipset list kräver accesskey.
 * Hämtar: (1) dagliga topptipset-omgångar + (2) Stryk/Europa-relaterade
 * + (3) direkt Extra/Stryk (t.ex. kupong med matcher från 15:05).
 * `compact`: färre sonder – för Mallar, men inkluderar fortfarande Stryk/Extra.
 */
export async function fetchTopptipsetDraws(
  opts?: { compact?: boolean }
): Promise<RawDraw[]> {
  const [daily, related, couponFamily] = await Promise.all([
    fetchDailyTopptipsetDraws({ compact: opts?.compact }),
    fetchRelatedTopptipsetDraws({ compact: opts?.compact }),
    fetchCouponFamilyTopptipsetDraws({ compact: opts?.compact }),
  ]);

  const found: RawDraw[] = [];
  const seen = new Set<string>();
  for (const draw of [...daily, ...related, ...couponFamily]) {
    const key = `${draw.productId ?? draw.productName}:${draw.drawNumber}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(draw);
  }

  return found.sort(
    (a, b) =>
      new Date(a.regCloseTime).getTime() - new Date(b.regCloseTime).getTime()
  );
}

/** Öppna + nyligen stängda omgångar (facit / Spelas nu) för list-API-produkter. */
async function fetchListWithRecentClosed(slug: string): Promise<RawDraw[]> {
  const data = (await fetchJson(
    `https://api.www.svenskaspel.se/draw/1/${slug}/draws`
  )) as { draws?: RawDraw[] };
  const listed = (data.draws ?? []).filter(
    (d) => Array.isArray(d.drawEvents) && d.drawEvents.length > 0
  );
  const openListed = listed.filter(
    (d) => !d.drawState || d.drawState === "Open"
  );

  const openNums = openListed
    .map((d) => d.drawNumber)
    .filter((n) => Number.isFinite(n));
  const lowestOpen = openNums.length ? Math.min(...openNums) : null;
  const recentClosed: RawDraw[] = [];
  if (lowestOpen != null && lowestOpen > 1) {
    const probes: number[] = [];
    for (let n = lowestOpen - 1; n >= Math.max(1, lowestOpen - 12); n--) {
      probes.push(n);
    }
    const fetched = await Promise.all(
      probes.map((n) => fetchOptionalDraw(slug, n))
    );
    for (const d of fetched) {
      if (!d?.drawEvents?.length) continue;
      if (!isRecentClosedDraw(d)) continue;
      recentClosed.push(d);
    }
  }

  const byNum = new Map<number, RawDraw>();
  for (const d of [...recentClosed, ...openListed]) {
    byNum.set(d.drawNumber, d);
  }
  return [...byNum.values()];
}

export async function fetchStryktipsetDraws(): Promise<RawDraw[]> {
  return (await fetchListWithRecentClosed("stryktipset")).sort(
    (a, b) =>
      new Date(a.regCloseTime).getTime() - new Date(b.regCloseTime).getTime()
  );
}

export async function fetchEuropatipsetDraws(): Promise<RawDraw[]> {
  return (await fetchListWithRecentClosed("europatipset")).sort(
    (a, b) =>
      new Date(a.regCloseTime).getTime() - new Date(b.regCloseTime).getTime()
  );
}

/** Hitta senaste Måltipset-drawNumber (list-API kan vara tom när allt stängt). */
async function findLatestMaltipsetDrawNumber(): Promise<number | null> {
  let best: number | null = null;
  let probe = 2270;
  let step = 8;
  const first = await fetchOptionalDraw("maltipset", probe);
  if (first) best = probe;
  else {
    for (const start of [2200, 2100, 2000, 1800]) {
      const hit = await fetchOptionalDraw("maltipset", start);
      if (hit) {
        best = start;
        probe = start;
        break;
      }
    }
  }
  if (best == null) return null;

  while (probe < 30000) {
    const next = probe + step;
    const draw = await fetchOptionalDraw("maltipset", next);
    if (draw) {
      best = next;
      probe = next;
      step = Math.min(step * 2, 64);
    } else break;
  }
  let lo = (best ?? probe) + 1;
  let hi = probe + step;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const draw = await fetchOptionalDraw("maltipset", mid);
    if (draw) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

export async function fetchMaltipsetDraws(): Promise<RawDraw[]> {
  const fromList = await fetchListWithRecentClosed("maltipset");
  if (fromList.length) {
    return fromList.sort(
      (a, b) =>
        new Date(a.regCloseTime).getTime() - new Date(b.regCloseTime).getTime()
    );
  }

  // List tom (allt stängt) – hämta senaste + nyligen stängda för facit
  const latest = await findLatestMaltipsetDrawNumber();
  if (latest == null) return [];
  const numbers: number[] = [];
  for (let n = latest; n >= Math.max(1, latest - 4); n--) numbers.push(n);
  const draws = (
    await Promise.all(numbers.map((n) => fetchOptionalDraw("maltipset", n)))
  ).filter((d): d is RawDraw => isOpenOrRecentResultDraw(d));
  return draws.sort(
    (a, b) =>
      new Date(a.regCloseTime).getTime() - new Date(b.regCloseTime).getTime()
  );
}

export async function fetchDrawsForProduct(
  product: ProductKind,
  opts?: { compact?: boolean }
): Promise<RawDraw[]> {
  if (product === "topptipset") return fetchTopptipsetDraws(opts);
  if (product === "stryktipset") return fetchStryktipsetDraws();
  if (product === "europatipset") return fetchEuropatipsetDraws();
  if (product === "maltipset") return fetchMaltipsetDraws();
  return fetchPowerplayDraws();
}

export function isFootballProduct(product: ProductKind): boolean {
  return (
    product === "topptipset" ||
    product === "stryktipset" ||
    product === "europatipset" ||
    product === "maltipset"
  );
}

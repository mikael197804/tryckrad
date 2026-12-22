/**
 * Ice Fishing (Evolution) på Svenska Spel Live Casino.
 * Samma bord som i lobbyn: IceFishing000001.
 * Resultat hämtas från CasinoScores publika event-feed (samma Evolution-bord).
 */

export const ICE_FISHING_TABLE_ID = "IceFishing000001";
export const ICE_FISHING_PLAY_URL =
  "https://spela.svenskaspel.se/casino/spela/ice-fishing";
export const ICE_FISHING_INFO_URL =
  "https://spela.svenskaspel.se/casino/info/ice-fishing";

const EVENTS_URL =
  "https://api-cs.casino.org/svc-evolution-game-events/api/icefishing";
const PAGE_SIZE = 100;
const MAX_PAGES = 70;
const FETCH_CONCURRENCY = 5;
const HOUR_MS = 60 * 60 * 1000;
const EIGHT_HOURS_MS = 8 * HOUR_MS;
const HIT_X = 100;
const FISH_SECTORS = new Set(["LilBlues", "BigOranges", "HugeReds"]);
const MIN_HOUR_ROUNDS = 80;

export type IceFishingSector =
  | "Leaf1"
  | "Leaf2"
  | "LilBlues"
  | "BigOranges"
  | "HugeReds"
  | string;

export type IceFishingRound = {
  id: string;
  settledAt: string;
  sector: IceFishingSector;
  type: string;
  multiplier: number;
  wheelBoost: number | null;
  boostMatched: boolean;
  paidOut: number | null;
};

export type IceFishingHourSummary = {
  rounds: number;
  bonuses: number;
  bonusPct: number | null;
  peakMultiplier: number | null;
  leaf1: number;
  leaf2: number;
  lilBlues: number;
  bigOranges: number;
  hugeReds: number;
  topRounds: IceFishingRound[];
  recentRounds: IceFishingRound[];
  note: string;
};

export type IceFishingHit = IceFishingRound;

export type IceFishingHourBucket = {
  hour: number;
  label: string;
  rounds: number;
  fish: number;
  fishPct: number | null;
  avgMultiplier: number | null;
  peakMultiplier: number | null;
  hit50: number;
  hit100: number;
  paidOut: number;
};

export type IceFishingDaypartAnalysis = {
  sampleRounds: number;
  sampleFrom: string | null;
  sampleTo: string | null;
  sampleDays: number | null;
  overallFishPct: number | null;
  hours: IceFishingHourBucket[];
  bestFishHours: IceFishingHourBucket[];
  bestPayoutHours: IceFishingHourBucket[];
  currentHour: IceFishingHourBucket | null;
  fishNote: string;
  payoutNote: string;
  disclaimer: string;
};

export type IceFishingHitLite = {
  settledAt: string;
  sector: string;
  multiplier: number;
  clock: string;
};

export type IceFishingDoubleHit = {
  first: IceFishingHitLite;
  second: IceFishingHitLite;
  gapMin: number;
  sameFish: boolean;
  sameMultiplier: boolean;
};

export type IceFishingBucketStat = {
  key: string;
  label: string;
  rounds: number;
  fish: number;
  fishPct: number | null;
  hit100: number;
  peakMultiplier: number | null;
};

export type IceFishingTimeTheories = {
  sampleRounds: number;
  sampleFrom: string | null;
  sampleTo: string | null;
  sampleDays: number | null;
  doubles: IceFishingDoubleHit[];
  uniqueDoubleNote: string;
  weekdays: IceFishingBucketStat[];
  months: IceFishingBucketStat[];
  theories: string[];
  disclaimer: string;
};

export type IceFishingSnapshot = {
  generatedAt: string;
  tableId: string;
  tableName: string;
  playUrl: string;
  infoUrl: string;
  source: string;
  latest: IceFishingRound | null;
  lastHour: IceFishingHourSummary;
  last8h: {
    rounds: number;
    hit100: boolean;
    hits: IceFishingHit[];
    peakMultiplier: number | null;
    note: string;
  };
  dayparts: IceFishingDaypartAnalysis;
  timeTheories: IceFishingTimeTheories;
};

type CasinoScoresEvent = {
  id?: string;
  totalAmount?: number;
  data?: {
    id?: string;
    settledAt?: string;
    status?: string;
    table?: { id?: string; name?: string };
    result?: {
      wheelResult?: {
        type?: string;
        wheelSector?: string;
        maxMultiplier?: number;
        bonusMultiplier?: number;
        isBonusMultiplierMatched?: boolean;
      };
    };
  };
};

function sectorLabel(sector: string): string {
  switch (sector) {
    case "Leaf1":
      return "Löv 1";
    case "Leaf2":
      return "Löv 2";
    case "LilBlues":
      return "Lil' Blues";
    case "BigOranges":
      return "Big Oranges";
    case "HugeReds":
      return "Huge Reds";
    default:
      return sector;
  }
}

export function iceFishingSectorLabel(sector: string): string {
  return sectorLabel(sector);
}

function parseRound(raw: CasinoScoresEvent): IceFishingRound | null {
  const wr = raw.data?.result?.wheelResult;
  const settledAt = raw.data?.settledAt;
  if (!wr || !settledAt) return null;
  const multiplier = Number(wr.maxMultiplier);
  if (!Number.isFinite(multiplier)) return null;
  const boostRaw = wr.bonusMultiplier;
  const wheelBoost =
    boostRaw != null && Number.isFinite(Number(boostRaw))
      ? Number(boostRaw)
      : null;
  const paid = Number(raw.totalAmount);
  return {
    id: String(raw.id || raw.data?.id || settledAt),
    settledAt,
    sector: String(wr.wheelSector || "?"),
    type: String(wr.type || ""),
    multiplier,
    wheelBoost,
    boostMatched: wr.isBonusMultiplierMatched === true,
    paidOut: Number.isFinite(paid) ? paid : null,
  };
}

async function fetchEventsPage(page: number): Promise<CasinoScoresEvent[]> {
  const url = `${EVENTS_URL}?page=${page}&size=${PAGE_SIZE}&sort=data.settledAt,desc&duration=10080`;
  const res = await fetch(url, {
    method: "GET",
    headers: {
      Accept: "application/json",
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Origin: "https://www.casino.org",
      Referer: "https://www.casino.org/casinoscores/ice-fishing/",
    },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Ice Fishing-resultat ${res.status}`);
  }
  const json = (await res.json()) as unknown;
  return Array.isArray(json) ? (json as CasinoScoresEvent[]) : [];
}

async function loadHistoryRounds(): Promise<IceFishingRound[]> {
  const byId = new Map<string, IceFishingRound>();
  for (let page = 0; page < MAX_PAGES; page += FETCH_CONCURRENCY) {
    const pages = Array.from(
      { length: Math.min(FETCH_CONCURRENCY, MAX_PAGES - page) },
      (_, i) => page + i
    );
    const batches = await Promise.all(pages.map((p) => fetchEventsPage(p)));
    let sawShort = false;
    for (const batch of batches) {
      if (batch.length < PAGE_SIZE) sawShort = true;
      for (const raw of batch) {
        const round = parseRound(raw);
        if (round) byId.set(round.id, round);
      }
    }
    if (sawShort) break;
  }
  return [...byId.values()].sort(
    (a, b) => Date.parse(b.settledAt) - Date.parse(a.settledAt)
  );
}

function hourNote(summary: Omit<IceFishingHourSummary, "note">): string {
  if (summary.rounds === 0) {
    return "Inga avslutade rundor senaste timmen ännu.";
  }
  const bonus =
    summary.bonusPct == null
      ? ""
      : ` Bonus ${summary.bonuses}/${summary.rounds} (${String(summary.bonusPct).replace(".", ",")} %).`;
  const peak =
    summary.peakMultiplier == null
      ? ""
      : ` Högsta ${String(summary.peakMultiplier).replace(".", ",")}x.`;
  return `${summary.rounds} rundor senaste timmen.${bonus}${peak}`;
}

function summarizeHour(rounds: IceFishingRound[]): IceFishingHourSummary {
  const count = (sector: string) =>
    rounds.filter((r) => r.sector === sector).length;
  const bonuses = rounds.filter((r) => FISH_SECTORS.has(r.sector)).length;
  const peak =
    rounds.length === 0
      ? null
      : Math.max(...rounds.map((r) => r.multiplier));
  const base = {
    rounds: rounds.length,
    bonuses,
    bonusPct:
      rounds.length === 0
        ? null
        : Math.round((1000 * bonuses) / rounds.length) / 10,
    peakMultiplier: peak,
    leaf1: count("Leaf1"),
    leaf2: count("Leaf2"),
    lilBlues: count("LilBlues"),
    bigOranges: count("BigOranges"),
    hugeReds: count("HugeReds"),
    topRounds: [...rounds]
      .sort(
        (a, b) =>
          b.multiplier - a.multiplier ||
          Date.parse(b.settledAt) - Date.parse(a.settledAt)
      )
      .slice(0, 5),
    recentRounds: rounds.slice(0, 12),
  };
  return { ...base, note: hourNote(base) };
}

function stockholmHour(iso: string): number {
  const hour = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Stockholm",
    hour: "2-digit",
    hourCycle: "h23",
  })
    .formatToParts(new Date(iso))
    .find((p) => p.type === "hour")?.value;
  const n = Number(hour);
  return Number.isFinite(n) ? n : 0;
}

function hourLabel(hour: number): string {
  const next = (hour + 1) % 24;
  return `${String(hour).padStart(2, "0")}:00–${String(next).padStart(2, "0")}:00`;
}

function fmtPct(n: number | null): string {
  if (n == null) return "–";
  return `${String(n).replace(".", ",")} %`;
}

function fmtX(n: number | null): string {
  if (n == null) return "–";
  return `${String(n).replace(".", ",")}x`;
}

function analyzeDayparts(
  rounds: IceFishingRound[],
  now = Date.now()
): IceFishingDaypartAnalysis {
  const buckets: IceFishingHourBucket[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: hourLabel(hour),
    rounds: 0,
    fish: 0,
    fishPct: null,
    avgMultiplier: null,
    peakMultiplier: null,
    hit50: 0,
    hit100: 0,
    paidOut: 0,
  }));
  const sums = Array.from({ length: 24 }, () => 0);

  for (const round of rounds) {
    const hour = stockholmHour(round.settledAt);
    const bucket = buckets[hour]!;
    bucket.rounds += 1;
    if (FISH_SECTORS.has(round.sector)) bucket.fish += 1;
    sums[hour] += round.multiplier;
    bucket.peakMultiplier = Math.max(
      bucket.peakMultiplier ?? 0,
      round.multiplier
    );
    if (round.multiplier >= 50) bucket.hit50 += 1;
    if (round.multiplier >= HIT_X) bucket.hit100 += 1;
    if (round.paidOut != null) bucket.paidOut += round.paidOut;
  }

  for (const bucket of buckets) {
    if (bucket.rounds === 0) continue;
    bucket.fishPct = Math.round((1000 * bucket.fish) / bucket.rounds) / 10;
    bucket.avgMultiplier =
      Math.round((10 * sums[bucket.hour]!) / bucket.rounds) / 10;
  }

  const eligible = buckets.filter((b) => b.rounds >= MIN_HOUR_ROUNDS);
  const bestFishHours = [...eligible]
    .sort(
      (a, b) =>
        (b.fishPct ?? 0) - (a.fishPct ?? 0) ||
        b.fish - a.fish ||
        a.hour - b.hour
    )
    .slice(0, 3);
  const bestPayoutHours = [...eligible]
    .sort(
      (a, b) =>
        (b.peakMultiplier ?? 0) - (a.peakMultiplier ?? 0) ||
        b.hit100 - a.hit100 ||
        b.paidOut - a.paidOut ||
        a.hour - b.hour
    )
    .slice(0, 3);

  const newest = rounds[0]?.settledAt ?? null;
  const oldest = rounds[rounds.length - 1]?.settledAt ?? null;
  const sampleDays =
    newest && oldest
      ? Math.round(
          ((Date.parse(newest) - Date.parse(oldest)) / (24 * HOUR_MS)) * 10
        ) / 10
      : null;
  const fishTotal = rounds.filter((r) => FISH_SECTORS.has(r.sector)).length;
  const overallFishPct =
    rounds.length === 0
      ? null
      : Math.round((1000 * fishTotal) / rounds.length) / 10;
  const currentHourNum = stockholmHour(new Date(now).toISOString());
  const currentHour = buckets[currentHourNum] || null;

  const fishNote =
    bestFishHours.length === 0
      ? "För få rundor för att peka ut tider då fiskarna kommit oftast."
      : `Störst fiskchans i historiken: ${bestFishHours
          .map((h) => `${h.label} (${fmtPct(h.fishPct)})`)
          .join(", ")}. Snitt ${fmtPct(overallFishPct)}.`;

  const payoutNote =
    bestPayoutHours.length === 0
      ? "För få rundor för att peka ut tider med störst utdelning."
      : `Störst utdelning i historiken: ${bestPayoutHours
          .map(
            (h) =>
              `${h.label} (högsta ${fmtX(h.peakMultiplier)}${
                h.hit100 ? `, ${h.hit100}×100x` : ""
              })`
          )
          .join(", ")}.`;

  return {
    sampleRounds: rounds.length,
    sampleFrom: oldest,
    sampleTo: newest,
    sampleDays,
    overallFishPct,
    hours: buckets,
    bestFishHours,
    bestPayoutHours,
    currentHour,
    fishNote,
    payoutNote,
    disclaimer:
      "Tiderna bygger på redan spelade rundor. Ice Fishing är slump – historiken säger inte vad nästa runda ger.",
  };
}

const LCD_ROUNDS_URL =
  "https://livecasinodata.com/api/v1/games/ice-fishing/rounds";
const CASINODROP_HISTORY_URL =
  "https://casinodrop.com/tracker/icefishing-history.json";
const BEST_TIME_URL =
  "https://livecasinodata.com/games/ice-fishing/best-time";
const LONG_SAMPLE_MS = 30 * 24 * HOUR_MS;
const DOUBLE_GAP_MS = 15 * 60 * 1000;

function stockholmParts(iso: string): {
  hour: number;
  minute: number;
  weekday: string;
  monthKey: string;
  monthLabel: string;
  clock: string;
} {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Stockholm",
    weekday: "long",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value || "";
  const hour = Number(get("hour"));
  const minute = Number(get("minute"));
  const monthNum = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Stockholm",
    month: "2-digit",
    year: "numeric",
  }).format(d);
  return {
    hour: Number.isFinite(hour) ? hour : 0,
    minute: Number.isFinite(minute) ? minute : 0,
    weekday: get("weekday") || "okänd",
    monthKey: monthNum,
    monthLabel: `${get("month")} ${get("year")}`.trim(),
    clock: `${String(Number.isFinite(hour) ? hour : 0).padStart(2, "0")}:${String(
      Number.isFinite(minute) ? minute : 0
    ).padStart(2, "0")}`,
  };
}

function liteHit(round: IceFishingRound): IceFishingHitLite {
  return {
    settledAt: round.settledAt,
    sector: round.sector,
    multiplier: round.multiplier,
    clock: stockholmParts(round.settledAt).clock,
  };
}

async function loadCasinoDropRounds(): Promise<IceFishingRound[]> {
  try {
    const res = await fetch(CASINODROP_HISTORY_URL, {
      headers: {
        Accept: "application/json",
        "User-Agent": "MikaelsTips/1.0",
      },
      cache: "no-store",
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      rounds?: Array<[number, string, number, ...unknown[]]>;
    };
    const out: IceFishingRound[] = [];
    for (const row of json.rounds || []) {
      const ts = Number(row[0]);
      const multiplier = Number(row[2]);
      if (!Number.isFinite(ts) || !Number.isFinite(multiplier)) continue;
      out.push({
        id: `cd-${ts}-${row[1]}-${multiplier}`,
        settledAt: new Date(ts * 1000).toISOString(),
        sector: String(row[1] || "?"),
        type: FISH_SECTORS.has(String(row[1])) ? "Bonus" : "EvoLeaf",
        multiplier,
        wheelBoost: null,
        boostMatched: false,
        paidOut: null,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function loadLcdRounds(now = Date.now()): Promise<IceFishingRound[]> {
  const cutoff = now - LONG_SAMPLE_MS;
  const out: IceFishingRound[] = [];
  let before: string | null = null;
  for (let page = 0; page < 130; page++) {
    const url = new URL(LCD_ROUNDS_URL);
    url.searchParams.set("limit", "500");
    if (before) url.searchParams.set("before", before);
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "MikaelsTips/1.0",
      },
      cache: "no-store",
    });
    if (!res.ok) break;
    const json = (await res.json()) as {
      rounds?: Array<{
        result?: string;
        multiplier?: number;
        bonus?: boolean;
        created_at?: string;
      }>;
      next_before?: string | null;
    };
    const batch = json.rounds || [];
    if (!batch.length) break;
    let oldest = now;
    for (const row of batch) {
      const settledAt = row.created_at;
      const multiplier = Number(row.multiplier);
      if (!settledAt || !Number.isFinite(multiplier)) continue;
      const t = Date.parse(settledAt);
      if (!Number.isFinite(t)) continue;
      if (t < oldest) oldest = t;
      if (t >= cutoff) {
        out.push({
          id: `lcd-${settledAt}-${row.result}-${multiplier}-${out.length}`,
          settledAt,
          sector: String(row.result || "?"),
          type: row.bonus ? "Bonus" : "EvoLeaf",
          multiplier,
          wheelBoost: null,
          boostMatched: false,
          paidOut: null,
        });
      }
    }
    before = json.next_before || null;
    if (!before || oldest < cutoff) break;
  }
  return out.sort(
    (a, b) => Date.parse(b.settledAt) - Date.parse(a.settledAt)
  );
}

async function loadBestTimeNote(): Promise<string | null> {
  try {
    const res = await fetch(BEST_TIME_URL, {
      headers: {
        Accept: "text/html",
        "User-Agent": "MikaelsTips/1.0",
      },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const html = await res.text();
    const rounds = html.match(/Over\s+([\d,]+)\s+Ice Fishing rounds/i);
    const overall = html.match(/bonus rate was\s+([\d.]+)%/i);
    const low = html.match(/between\s+([\d.]+)%\s+and\s+([\d.]+)%/i);
    if (!rounds || !overall || !low) {
      return "Över 90 dagar ligger fiskandelen nära spelets förväntade nivå varje timme.";
    }
    return `90-dagarsteorin: ${rounds[1]} rundor, fiskandel ${overall[1].replace(".", ",")} %, timmarna ${low[1].replace(".", ",")}–${low[2].replace(".", ",")} %. Skillnaden ryms inom slump.`;
  } catch {
    return null;
  }
}

function findDoubles(rounds: IceFishingRound[]): IceFishingDoubleHit[] {
  const hits = rounds
    .filter((r) => r.multiplier >= HIT_X)
    .sort((a, b) => Date.parse(a.settledAt) - Date.parse(b.settledAt));
  const out: IceFishingDoubleHit[] = [];
  for (let i = 1; i < hits.length; i++) {
    const prev = hits[i - 1]!;
    const cur = hits[i]!;
    const gap = Date.parse(cur.settledAt) - Date.parse(prev.settledAt);
    if (gap <= 0 || gap > DOUBLE_GAP_MS) continue;
    out.push({
      first: liteHit(prev),
      second: liteHit(cur),
      gapMin: Math.round((gap / 60000) * 10) / 10,
      sameFish: prev.sector === cur.sector,
      sameMultiplier: prev.multiplier === cur.multiplier,
    });
  }
  return out.reverse();
}

function bucketStats(
  rounds: IceFishingRound[],
  keyOf: (round: IceFishingRound) => { key: string; label: string }
): IceFishingBucketStat[] {
  const map = new Map<
    string,
    IceFishingBucketStat & { sumPeak: number }
  >();
  for (const round of rounds) {
    const { key, label } = keyOf(round);
    const cur = map.get(key) || {
      key,
      label,
      rounds: 0,
      fish: 0,
      fishPct: null,
      hit100: 0,
      peakMultiplier: null,
      sumPeak: 0,
    };
    cur.rounds += 1;
    if (FISH_SECTORS.has(round.sector)) cur.fish += 1;
    if (round.multiplier >= HIT_X) cur.hit100 += 1;
    cur.peakMultiplier = Math.max(cur.peakMultiplier ?? 0, round.multiplier);
    map.set(key, cur);
  }
  return [...map.values()]
    .map((b) => ({
      key: b.key,
      label: b.label,
      rounds: b.rounds,
      fish: b.fish,
      fishPct:
        b.rounds === 0 ? null : Math.round((1000 * b.fish) / b.rounds) / 10,
      hit100: b.hit100,
      peakMultiplier: b.peakMultiplier,
    }))
    .sort((a, b) => a.key.localeCompare(b.key, "sv"));
}

function mergeExactRounds(
  primary: IceFishingRound[],
  extra: IceFishingRound[]
): IceFishingRound[] {
  const byKey = new Map<string, IceFishingRound>();
  for (const round of extra) {
    const key = `${round.settledAt.slice(0, 16)}:${round.sector}:${round.multiplier}`;
    byKey.set(key, round);
  }
  for (const round of primary) {
    const key = `${round.settledAt.slice(0, 16)}:${round.sector}:${round.multiplier}`;
    byKey.set(key, round);
  }
  return [...byKey.values()].sort(
    (a, b) => Date.parse(b.settledAt) - Date.parse(a.settledAt)
  );
}

function buildTimeTheories(
  longRounds: IceFishingRound[],
  exactRounds: IceFishingRound[],
  bestTimeNote: string | null
): IceFishingTimeTheories {
  const newest = longRounds[0]?.settledAt ?? exactRounds[0]?.settledAt ?? null;
  const oldest =
    longRounds[longRounds.length - 1]?.settledAt ??
    exactRounds[exactRounds.length - 1]?.settledAt ??
    null;
  const sampleDays =
    newest && oldest
      ? Math.round(
          ((Date.parse(newest) - Date.parse(oldest)) / (24 * HOUR_MS)) * 10
        ) / 10
      : null;
  const exactDoubles = findDoubles(exactRounds);
  const longDoubles = findDoubles(longRounds);
  const exactTwin = exactDoubles.find(
    (d) =>
      d.sameFish &&
      d.sameMultiplier &&
      d.first.sector === "BigOranges" &&
      d.first.multiplier === 150
  );
  const sameTwinCount = longDoubles.filter(
    (d) => d.sameFish && d.sameMultiplier
  ).length;
  const uniqueDoubleNote = exactTwin
    ? `${exactTwin.first.clock} och ${exactTwin.second.clock} med två ${iceFishingSectorLabel(exactTwin.first.sector)} ${exactTwin.first.multiplier}x är den tydligaste tvillingträffen i den exakta historiken. Övriga dubbla klockslag har inte upprepats.`
    : longDoubles.length
      ? `${longDoubles.length} dubbla 100x inom 15 min senaste ${sampleDays ?? "?"} dygn. ${sameTwinCount} av dem hade samma fisk och samma multiplikator. Klockslagen återkommer sällan.`
      : "Ingen dubbel 100x inom 15 min i det längre underlaget just nu.";

  const weekdays = bucketStats(longRounds, (round) => {
    const p = stockholmParts(round.settledAt);
    return { key: p.weekday, label: p.weekday };
  });
  const weekdayOrder = [
    "måndag",
    "tisdag",
    "onsdag",
    "torsdag",
    "fredag",
    "lördag",
    "söndag",
  ];
  weekdays.sort(
    (a, b) => weekdayOrder.indexOf(a.key) - weekdayOrder.indexOf(b.key)
  );
  const months = bucketStats(longRounds, (round) => {
    const p = stockholmParts(round.settledAt);
    return { key: p.monthKey, label: p.monthLabel };
  });

  const fishPcts = weekdays
    .map((w) => w.fishPct)
    .filter((n): n is number => n != null);
  const weekdaySpread =
    fishPcts.length >= 2
      ? Math.round((Math.max(...fishPcts) - Math.min(...fishPcts)) * 10) / 10
      : null;
  const monthPcts = months
    .map((m) => m.fishPct)
    .filter((n): n is number => n != null);
  const monthSpread =
    monthPcts.length >= 2
      ? Math.round((Math.max(...monthPcts) - Math.min(...monthPcts)) * 10) / 10
      : null;

  const theories = [
    "Timteorin: i ett kort urval ser vissa klockslag hetare ut. Det skiftar från dag till dag.",
    bestTimeNote ||
      "Längre urval: fiskandelen per timme ligger nära samma nivå dygnet runt.",
    weekdaySpread == null
      ? "Veckodag: för lite data för att jämföra dagar."
      : `Veckodag: fiskandelen skiljer ${String(weekdaySpread).replace(".", ",")} procentenheter mellan bästa och sämsta dag i urvalet.`,
    monthSpread == null
      ? "Månad: för lite data för att jämföra månader."
      : `Månad: fiskandelen skiljer ${String(monthSpread).replace(".", ",")} procentenheter mellan månaderna i urvalet.`,
    "Dubbelteorin: två 100x tätt är ovanligt och klockslagen återkommer sällan. En träff gör inte nästa mer trolig.",
  ];

  return {
    sampleRounds: longRounds.length || exactRounds.length,
    sampleFrom: oldest,
    sampleTo: newest,
    sampleDays,
    doubles: (longDoubles.length ? longDoubles : exactDoubles).slice(0, 20),
    uniqueDoubleNote,
    weekdays,
    months,
    theories,
    disclaimer:
      "Olika tidsteorier beskriver historik. 30-dagarstiderna kan skilja några minuter. Ice Fishing är slump och byter inte odds efter klocka, veckodag eller månad.",
  };
}

/** Bygg Ice Fishing-status: senaste timmen, 100x / 8 h och dygnsanalys. */
export async function buildIceFishingSnapshot(): Promise<IceFishingSnapshot> {
  const now = Date.now();
  const rounds = await loadHistoryRounds();
  const hourCutoff = now - HOUR_MS;
  const eightCutoff = now - EIGHT_HOURS_MS;
  const lastHourRounds = rounds.filter(
    (r) => Date.parse(r.settledAt) >= hourCutoff
  );
  const last8hRounds = rounds.filter(
    (r) => Date.parse(r.settledAt) >= eightCutoff
  );
  const hits = last8hRounds.filter((r) => r.multiplier >= HIT_X);
  const peak8 =
    last8hRounds.length === 0
      ? null
      : Math.max(...last8hRounds.map((r) => r.multiplier));
  const hit100 = hits.length > 0;
  return {
    generatedAt: new Date().toISOString(),
    tableId: ICE_FISHING_TABLE_ID,
    tableName: "Ice Fishing",
    playUrl: ICE_FISHING_PLAY_URL,
    infoUrl: ICE_FISHING_INFO_URL,
    source: "Svenska Spel Live Casino · Evolution IceFishing000001",
    latest: rounds[0] || null,
    lastHour: summarizeHour(lastHourRounds),
    last8h: {
      rounds: last8hRounds.length,
      hit100,
      hits: hits.slice(0, 12),
      peakMultiplier: peak8,
      note: hit100
        ? `Ja – minst en ${HIT_X}x de senaste 8 timmarna (${hits.length} träff${hits.length === 1 ? "" : "ar"}).`
        : `Nej – ingen ${HIT_X}x de senaste 8 timmarna${
            peak8 != null
              ? ` (högsta ${String(peak8).replace(".", ",")}x)`
              : ""
          }.`,
    },
    dayparts: analyzeDayparts(rounds, now),
    timeTheories: await (async () => {
      const [dropRounds, lcdRounds, bestTimeNote] = await Promise.all([
        loadCasinoDropRounds(),
        loadLcdRounds(now),
        loadBestTimeNote(),
      ]);
      const exactRounds = mergeExactRounds(rounds, dropRounds);
      return buildTimeTheories(
        lcdRounds.length ? lcdRounds : exactRounds,
        exactRounds,
        bestTimeNote
      );
    })(),
  };
}

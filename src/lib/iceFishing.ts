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
  };
}

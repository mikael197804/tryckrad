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
const MAX_PAGES = 12;
const HOUR_MS = 60 * 60 * 1000;
const EIGHT_HOURS_MS = 8 * HOUR_MS;
const HIT_X = 100;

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
};

type CasinoScoresEvent = {
  id?: string;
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
  return {
    id: String(raw.id || raw.data?.id || settledAt),
    settledAt,
    sector: String(wr.wheelSector || "?"),
    type: String(wr.type || ""),
    multiplier,
    wheelBoost,
    boostMatched: wr.isBonusMultiplierMatched === true,
  };
}

async function fetchEventsPage(page: number): Promise<CasinoScoresEvent[]> {
  const url = `${EVENTS_URL}?page=${page}&size=${PAGE_SIZE}&sort=data.settledAt,desc&duration=480`;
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

async function loadRoundsLast8h(now = Date.now()): Promise<IceFishingRound[]> {
  const cutoff = now - EIGHT_HOURS_MS;
  const byId = new Map<string, IceFishingRound>();
  for (let page = 0; page < MAX_PAGES; page++) {
    const batch = await fetchEventsPage(page);
    if (!batch.length) break;
    let oldest = now;
    for (const raw of batch) {
      const round = parseRound(raw);
      if (!round) continue;
      const t = Date.parse(round.settledAt);
      if (!Number.isFinite(t)) continue;
      if (t < oldest) oldest = t;
      if (t >= cutoff) byId.set(round.id, round);
    }
    if (oldest < cutoff || batch.length < PAGE_SIZE) break;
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
  const bonuses = rounds.filter(
    (r) =>
      r.sector === "LilBlues" ||
      r.sector === "BigOranges" ||
      r.sector === "HugeReds"
  ).length;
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
      .sort((a, b) => b.multiplier - a.multiplier || Date.parse(b.settledAt) - Date.parse(a.settledAt))
      .slice(0, 5),
    recentRounds: rounds.slice(0, 12),
  };
  return { ...base, note: hourNote(base) };
}

/** Bygg Ice Fishing-status för senaste timmen + 100x senaste 8 h. */
export async function buildIceFishingSnapshot(): Promise<IceFishingSnapshot> {
  const now = Date.now();
  const rounds = await loadRoundsLast8h(now);
  const hourCutoff = now - HOUR_MS;
  const lastHourRounds = rounds.filter(
    (r) => Date.parse(r.settledAt) >= hourCutoff
  );
  const hits = rounds.filter((r) => r.multiplier >= HIT_X);
  const peak8 =
    rounds.length === 0 ? null : Math.max(...rounds.map((r) => r.multiplier));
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
      rounds: rounds.length,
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
  };
}

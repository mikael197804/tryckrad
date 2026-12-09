export type MatchScoreResult = {
  homeGoals: number;
  awayGoals: number;
  totalGoals: number;
  /** true om totalt mål slår Oddset-linjen (Över 1,5 ⇒ ≥2). */
  overLineHit: boolean;
  status: "live" | "final";
  sourceName: string;
};

export type MatchCardsResult = {
  yellowCards: number;
  redCards: number;
  /** Approximation Oddset Antal kort: gul=1, rött=2. */
  totalCardPoints: number;
  status: "live" | "final";
  sourceName: string;
};

export type MatchCornersResult = {
  corners: number;
  status: "live" | "final";
  sourceName: string;
};

/** Statistik för första 45 min (1:a halvlek). */
export type FirstHalfStatsResult = {
  homeGoals: number;
  awayGoals: number;
  totalGoals: number;
  yellowCards: number;
  redCards: number;
  /** Oddset antal kort ≈ gul=1, rött=2. */
  totalCardPoints: number;
  corners: number;
  /** Halvlek klar (HT / 2H / FT) – då settlas 1H-tips. */
  halfComplete: boolean;
  status: "live" | "final";
  sourceName: string;
};

type EspnCompetitor = {
  homeAway?: string;
  score?: string | number;
  team?: { displayName?: string; shortDisplayName?: string; name?: string };
};

type EspnEvent = {
  id?: string | number;
  name?: string;
  shortName?: string;
  date?: string;
  status?: {
    type?: {
      name?: string;
      state?: string;
      completed?: boolean;
      description?: string;
    };
  };
  competitions?: Array<{
    competitors?: EspnCompetitor[];
  }>;
};

const STOCKHOLM = "Europe/Stockholm";

/** Vanliga översättningar/smeknamn så Kambi ↔ ESPN matchar. */
const NAME_ALIASES: Array<[RegExp, string]> = [
  [/\bbayern munchen\b/g, "bayern munich"],
  [/\bkoln\b|\bkoeln\b/g, "cologne"],
  [/\bfc cologne\b/g, "cologne"],
  [/\bathletic club\b|\bathletic bilbao\b/g, "athletic bilbao"],
  [/\bman united\b|\bmanchester utd\b|\bman utd\b/g, "manchester united"],
  [/\bman city\b/g, "manchester city"],
  [/\bpsg\b|\bparis sg\b/g, "paris saint germain"],
  [/\binternazionale\b|\binter milan\b/g, "inter"],
  [/\btottenham hotspur\b|\bspurs\b/g, "tottenham"],
  [/\bwolves\b/g, "wolverhampton"],
  [/\bnottm forest\b/g, "nottingham forest"],
  [/\batletico de madrid\b/g, "atletico madrid"],
  [/\bborussia dortmund\b/g, "dortmund"],
  [/\bgladbach\b|\bmonchengladbach\b/g, "monchengladbach"],
  [/\bbayer 04\b|\bbayer leverkusen\b/g, "leverkusen"],
];

function normalizeName(s: string): string {
  let out = s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(
      /\b(fc|cf|sc|ac|as|afc|fk|if|bk|sk|cd|ud|rcd|ssc|sv|vfl|vfb|tsg|hf|hc|1)\b/g,
      " "
    )
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b([a-z]+)\s+(\d+)\b/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
  for (const [re, rep] of NAME_ALIASES) {
    out = out.replace(re, rep);
  }
  return out.replace(/\s+/g, " ").trim();
}

function tokenSet(s: string): Set<string> {
  return new Set(
    normalizeName(s)
      .split(" ")
      .filter((t) => t.length > 2)
  );
}

/** Hur väl två lagnamn matchar (0–1). */
export function teamNameScore(a: string, b: string): number {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.92;

  const fa = na.split(" ")[0];
  const fb = nb.split(" ")[0];
  if (fa && fa === fb && fa.length >= 4) return 0.88;

  const ta = tokenSet(a);
  const tb = tokenSet(b);
  if (!ta.size || !tb.size) return 0;
  let hits = 0;
  for (const t of ta) if (tb.has(t)) hits++;
  const denom = Math.min(ta.size, tb.size);
  return hits / denom;
}

function ymdInZone(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

function ymdCompact(ymd: string): string {
  return ymd.replace(/-/g, "");
}

function neighborYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

async function fetchEspnScoreboard(ymd: string): Promise<EspnEvent[]> {
  const dates = ymdCompact(ymd);
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${dates}`;
  try {
    // Vanlig webbläsar-UA – ESPN/Akamai blockerar bot-UA (403).
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept-Language": "sv-SE,sv;q=0.9,en;q=0.8",
      },
      cache: "no-store",
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { events?: EspnEvent[] };
    return json.events || [];
  } catch {
    return [];
  }
}

function parseCompetitorGoals(c: EspnCompetitor | undefined): number | null {
  if (!c || c.score == null || c.score === "") return null;
  const n = Number(c.score);
  return Number.isFinite(n) ? n : null;
}

function eventTeams(ev: EspnEvent): { home: string; away: string } | null {
  const comps = ev.competitions?.[0]?.competitors || [];
  const home = comps.find((c) => c.homeAway === "home");
  const away = comps.find((c) => c.homeAway === "away");
  if (!home || !away) return null;
  return {
    home:
      home.team?.displayName ||
      home.team?.shortDisplayName ||
      home.team?.name ||
      "",
    away:
      away.team?.displayName ||
      away.team?.shortDisplayName ||
      away.team?.name ||
      "",
  };
}

function classifyStatus(
  ev: EspnEvent
): "pre" | "live" | "final" | "unknown" {
  const t = ev.status?.type;
  if (!t) return "unknown";
  if (
    t.completed ||
    t.state === "post" ||
    t.name === "STATUS_FULL_TIME" ||
    t.name === "STATUS_FINAL"
  ) {
    return "final";
  }
  if (
    t.state === "in" ||
    t.name?.includes("HALF") ||
    t.name === "STATUS_IN_PROGRESS" ||
    t.name === "STATUS_HALFTIME"
  ) {
    return "live";
  }
  if (t.state === "pre" || t.name === "STATUS_SCHEDULED") return "pre";
  return "unknown";
}

const scoreboardCache = new Map<string, { at: number; events: EspnEvent[] }>();

async function scoreboardForDates(dates: string[]): Promise<EspnEvent[]> {
  const out: EspnEvent[] = [];
  const seen = new Set<string>();
  for (const ymd of dates) {
    const cached = scoreboardCache.get(ymd);
    let events: EspnEvent[];
    if (cached && Date.now() - cached.at < 45_000) {
      events = cached.events;
    } else {
      events = await fetchEspnScoreboard(ymd);
      scoreboardCache.set(ymd, { at: Date.now(), events });
    }
    for (const ev of events) {
      const key = `${ev.date}|${ev.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(ev);
    }
  }
  return out;
}

async function lookupEspnScore(input: {
  home: string;
  away: string;
  kickoff: string;
}): Promise<MatchScoreResult | null> {
  const stockholm = ymdInZone(input.kickoff, STOCKHOLM);
  const utc = ymdInZone(input.kickoff, "UTC");
  const dates = Array.from(
    new Set([
      stockholm,
      utc,
      neighborYmd(stockholm, -1),
      neighborYmd(stockholm, 1),
    ])
  );

  const events = await scoreboardForDates(dates);
  let best: { score: number; ev: EspnEvent; homeG: number; awayG: number } | null =
    null;

  for (const ev of events) {
    const teams = eventTeams(ev);
    if (!teams) continue;
    const homeScore = teamNameScore(input.home, teams.home);
    const awayScore = teamNameScore(input.away, teams.away);
    const flippedHome = teamNameScore(input.home, teams.away);
    const flippedAway = teamNameScore(input.away, teams.home);
    const direct =
      Math.min(homeScore, awayScore) * 0.55 +
      ((homeScore + awayScore) / 2) * 0.45;
    const flipped =
      Math.min(flippedHome, flippedAway) * 0.55 +
      ((flippedHome + flippedAway) / 2) * 0.45;
    const useFlip = flipped > direct + 0.08;
    const matchScore = useFlip ? flipped : direct;
    if (matchScore < 0.55) continue;

    const comps = ev.competitions?.[0]?.competitors || [];
    const homeC = comps.find((c) => c.homeAway === "home");
    const awayC = comps.find((c) => c.homeAway === "away");
    let homeG = parseCompetitorGoals(homeC);
    let awayG = parseCompetitorGoals(awayC);
    if (homeG == null || awayG == null) continue;
    if (useFlip) {
      const tmp = homeG;
      homeG = awayG;
      awayG = tmp;
    }

    const st = classifyStatus(ev);
    const statusBoost = st === "final" ? 0.15 : st === "live" ? 0.05 : -0.2;
    const total = matchScore + statusBoost;
    if (!best || total > best.score) {
      best = { score: total, ev, homeG, awayG };
    }
  }

  if (!best) return null;
  const st = classifyStatus(best.ev);
  if (st === "pre" || st === "unknown") return null;

  const totalGoals = best.homeG + best.awayG;
  return {
    homeGoals: best.homeG,
    awayGoals: best.awayG,
    totalGoals,
    overLineHit: totalGoals >= 2,
    status: st === "final" ? "final" : "live",
    sourceName: best.ev.name || `${input.home} – ${input.away}`,
  };
}

/**
 * Hitta slutresultat (eller live) för en tippad match.
 * Primärt Flashscore – ESPN bara som backup om Flashscore saknar matchen.
 */
export async function lookupMatchScore(input: {
  home: string;
  away: string;
  kickoff: string;
}): Promise<MatchScoreResult | null> {
  try {
    const { lookupFlashscoreScore } = await import("./flashscore");
    const fs = await lookupFlashscoreScore(input);
    if (fs) return fs;
  } catch {
    /* fallback ESPN */
  }
  return lookupEspnScore(input);
}

type EspnStat = {
  name?: string;
  displayName?: string;
  label?: string;
  displayValue?: string | number;
  value?: string | number;
};

async function fetchEspnMatchStats(
  eventId: string
): Promise<{ yellow: number; red: number; corners: number } | null> {
  try {
    const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${eventId}`;
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept-Language": "sv-SE,sv;q=0.9,en;q=0.8",
      },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      boxscore?: {
        teams?: Array<{
          statistics?: EspnStat[];
        }>;
      };
    };
    const teams = json.boxscore?.teams || [];
    if (teams.length < 2) return null;
    let yellow = 0;
    let red = 0;
    let corners = 0;
    for (const t of teams) {
      for (const st of t.statistics || []) {
        const key = String(
          st.name || st.displayName || st.label || ""
        ).toLowerCase();
        const raw = st.displayValue ?? st.value;
        const n = Number(raw);
        if (!Number.isFinite(n)) continue;
        if (key === "yellowcards" || key.includes("yellow")) yellow += n;
        if (key === "redcards" || (key.includes("red") && key.includes("card")))
          red += n;
        if (
          key === "cornerkicks" ||
          key === "corners" ||
          (key.includes("corner") && !key.includes("won"))
        ) {
          corners += n;
        }
      }
    }
    return { yellow, red, corners };
  } catch {
    return null;
  }
}

async function findEspnMatchEvent(input: {
  home: string;
  away: string;
  kickoff: string;
}): Promise<{ ev: EspnEvent; status: "live" | "final" } | null> {
  const stockholm = ymdInZone(input.kickoff, STOCKHOLM);
  const utc = ymdInZone(input.kickoff, "UTC");
  const dates = Array.from(
    new Set([
      stockholm,
      utc,
      neighborYmd(stockholm, -1),
      neighborYmd(stockholm, 1),
    ])
  );
  const events = await scoreboardForDates(dates);
  let best: { score: number; ev: EspnEvent } | null = null;

  for (const ev of events) {
    const teams = eventTeams(ev);
    if (!teams) continue;
    const homeScore = teamNameScore(input.home, teams.home);
    const awayScore = teamNameScore(input.away, teams.away);
    const flippedHome = teamNameScore(input.home, teams.away);
    const flippedAway = teamNameScore(input.away, teams.home);
    const direct =
      Math.min(homeScore, awayScore) * 0.55 +
      ((homeScore + awayScore) / 2) * 0.45;
    const flipped =
      Math.min(flippedHome, flippedAway) * 0.55 +
      ((flippedHome + flippedAway) / 2) * 0.45;
    const matchScore = Math.max(direct, flipped);
    if (matchScore < 0.55) continue;
    const st = classifyStatus(ev);
    const statusBoost = st === "final" ? 0.15 : st === "live" ? 0.05 : -0.2;
    const total = matchScore + statusBoost;
    if (!best || total > best.score) best = { score: total, ev };
  }

  if (!best?.ev?.id) return null;
  const st = classifyStatus(best.ev);
  if (st === "pre" || st === "unknown") return null;
  return { ev: best.ev, status: st === "final" ? "final" : "live" };
}

/** Gula/röda kort via ESPN summary (för Oddset kort-tips). */
export async function lookupMatchCards(input: {
  home: string;
  away: string;
  kickoff: string;
}): Promise<MatchCardsResult | null> {
  const found = await findEspnMatchEvent(input);
  if (!found?.ev?.id) return null;

  const stats = await fetchEspnMatchStats(String(found.ev.id));
  if (!stats) return null;

  return {
    yellowCards: stats.yellow,
    redCards: stats.red,
    totalCardPoints: stats.yellow + stats.red * 2,
    status: found.status,
    sourceName: found.ev.name || `${input.home} – ${input.away}`,
  };
}

/** Antal hörnor via ESPN summary (för Oddset hörntips). */
export async function lookupMatchCorners(input: {
  home: string;
  away: string;
  kickoff: string;
}): Promise<MatchCornersResult | null> {
  const found = await findEspnMatchEvent(input);
  if (!found?.ev?.id) return null;

  const stats = await fetchEspnMatchStats(String(found.ev.id));
  if (!stats) return null;

  return {
    corners: stats.corners,
    status: found.status,
    sourceName: found.ev.name || `${input.home} – ${input.away}`,
  };
}

type EspnPeriodClock = {
  number?: number;
  displayValue?: string;
};

type EspnCommentaryItem = {
  time?: { displayValue?: string };
  text?: string;
  play?: {
    type?: { id?: string; text?: string; abbreviation?: string };
    text?: string;
    period?: EspnPeriodClock;
    clock?: { displayValue?: string };
    scoringPlay?: boolean;
  };
};

function isFirstHalfPeriod(period: EspnPeriodClock | undefined): boolean {
  if (!period) return false;
  if (period.number === 1) return true;
  const label = String(period.displayValue || "").toLowerCase();
  return /1st|first|1:a|halvlek\s*1|period\s*1/i.test(label);
}

function classifyCommentaryEvent(
  item: EspnCommentaryItem
): "goal" | "yellow" | "red" | "corner" | null {
  const typeText = String(
    item.play?.type?.text || item.play?.type?.abbreviation || ""
  ).toLowerCase();
  const blob = `${typeText} ${item.play?.text || ""} ${item.text || ""}`.toLowerCase();
  if (
    /red\s*card|second\s*yellow|straight\s*red|rött\s*kort|utvisning/.test(blob)
  ) {
    return "red";
  }
  if (/yellow\s*card|gult\s*kort|booking/.test(blob)) return "yellow";
  if (/corner\s*kick|corner|hörn/.test(blob) && !/won|earned/.test(typeText)) {
    return "corner";
  }
  if (
    item.play?.scoringPlay ||
    (/^goal\b|\bgoal\b|mål/.test(blob) &&
      !/own\s*goal\s*disallowed|goal\s*kick|no\s*goal/.test(blob))
  ) {
    // Own goals still count as goals for total 1H
    if (/goal\s*kick|kick[\s-]*off/.test(blob)) return null;
    if (/\bgoal\b|scoring|mål|own\s*goal/.test(blob)) return "goal";
  }
  return null;
}

function parseFirstHalfFromSummary(
  json: {
    header?: {
      competitions?: Array<{
        competitors?: Array<{
          homeAway?: string;
          linescores?: Array<{ value?: number | string; period?: number }>;
        }>;
        status?: {
          type?: { name?: string; state?: string; completed?: boolean };
          period?: number;
        };
      }>;
    };
    commentary?: EspnCommentaryItem[];
    keyEvents?: EspnCommentaryItem[];
  },
  matchStatus: "live" | "final",
  sourceName: string
): FirstHalfStatsResult | null {
  const comps = json.header?.competitions?.[0];
  const competitors = comps?.competitors || [];
  const home = competitors.find((c) => c.homeAway === "home");
  const away = competitors.find((c) => c.homeAway === "away");

  const periodValue = (
    c:
      | {
          linescores?: Array<{ value?: number | string; period?: number }>;
        }
      | undefined,
    period: number
  ): number | null => {
    const ls = c?.linescores || [];
    const hit = ls.find((x) => x.period === period) || ls[period - 1];
    if (!hit || hit.value == null || hit.value === "") return null;
    const n = Number(hit.value);
    return Number.isFinite(n) ? n : null;
  };

  let homeGoals = periodValue(home, 1);
  let awayGoals = periodValue(away, 1);

  const statusName = String(comps?.status?.type?.name || "").toUpperCase();
  const statusPeriod = comps?.status?.period;
  const halfComplete =
    matchStatus === "final" ||
    statusName.includes("HALF") ||
    statusName.includes("SECOND") ||
    statusName === "STATUS_HALFTIME" ||
    (typeof statusPeriod === "number" && statusPeriod >= 2);

  let yellow = 0;
  let red = 0;
  let corners = 0;
  let goalsFromEvents = 0;
  const events = [
    ...(json.keyEvents || []),
    ...(json.commentary || []),
  ];
  const seen = new Set<string>();
  for (const item of events) {
    const period = item.play?.period;
    if (period) {
      if (!isFirstHalfPeriod(period)) continue;
    } else {
      // Saknar period → räkna bara om klocka ≤ 45'
      const clock =
        item.play?.clock?.displayValue || item.time?.displayValue || "";
      const m = String(clock).match(/(\d{1,3})/);
      const minute = m ? Number(m[1]) : NaN;
      if (!(Number.isFinite(minute) && minute <= 45)) continue;
    }
    const kind = classifyCommentaryEvent(item);
    if (!kind) continue;
    const key = `${kind}|${item.play?.clock?.displayValue || item.time?.displayValue || ""}|${item.play?.text || item.text || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (kind === "yellow") yellow += 1;
    else if (kind === "red") red += 1;
    else if (kind === "corner") corners += 1;
    else if (kind === "goal") goalsFromEvents += 1;
  }

  if (homeGoals == null && awayGoals == null) {
    if (!halfComplete && goalsFromEvents === 0 && events.length === 0) {
      return null;
    }
    // Fallback utan linescores: totala 1H-mål från events
    homeGoals = goalsFromEvents;
    awayGoals = 0;
  } else {
    homeGoals = homeGoals ?? 0;
    awayGoals = awayGoals ?? 0;
  }

  return {
    homeGoals,
    awayGoals,
    totalGoals: homeGoals + awayGoals,
    yellowCards: yellow,
    redCards: red,
    totalCardPoints: yellow + red * 2,
    corners,
    halfComplete,
    status: matchStatus,
    sourceName,
  };
}

/**
 * 1:a halvlek via ESPN summary:
 * mål från linescores (period 1), kort/hörnor/rött från commentary/keyEvents.
 */
export async function lookupFirstHalfStats(input: {
  home: string;
  away: string;
  kickoff: string;
}): Promise<FirstHalfStatsResult | null> {
  const found = await findEspnMatchEvent(input);
  if (!found?.ev?.id) return null;
  try {
    const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${found.ev.id}`;
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept-Language": "sv-SE,sv;q=0.9,en;q=0.8",
      },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const json = (await res.json()) as Parameters<
      typeof parseFirstHalfFromSummary
    >[0];
    return parseFirstHalfFromSummary(
      json,
      found.status,
      found.ev.name || `${input.home} – ${input.away}`
    );
  } catch {
    return null;
  }
}

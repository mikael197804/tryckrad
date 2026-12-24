import type {
  OddsetCandidate,
  OddsetMatchAssessment,
} from "./oddset";

export type OddsetMixedBand = "safe" | "medium" | "high";

export type OddsetMixedLeg = {
  eventId: number;
  home: string;
  away: string;
  league: string;
  kickoff: string;
  day: "today" | "tomorrow";
  marketLabel: string;
  odds: number;
  probabilityPct: number;
  band: OddsetMixedBand;
  reason: string;
  url: string;
};

export type OddsetMixedSystem = {
  todayIso: string;
  tomorrowIso: string;
  todayLabel: string;
  tomorrowLabel: string;
  legs: OddsetMixedLeg[];
  todayLegs: OddsetMixedLeg[];
  tomorrowLegs: OddsetMixedLeg[];
  safeCount: number;
  combinedOdds: number | null;
  exampleStakeKr: number;
  examplePayoutKr: number | null;
  note: string;
};

type PoolPlay = OddsetMixedLeg & { score: number };

const SAFE_MIN = 1.3;
const SAFE_MAX = 2.5;
const MEDIUM_MIN = 3;
const MEDIUM_MAX = 5.99;
const HIGH_MIN = 6;
const HIGH_MAX = 10;
const SAFE_TARGET = 4;
const SAFE_MIN_COUNT = 3;
const MEDIUM_TARGET = 2;
const HIGH_TARGET = 2;
const EXAMPLE_STAKE_KR = 10;

function stockholmDateIso(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Stockholm",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function impliedPct(odds: number): number {
  return round1(100 / odds);
}

function twoWayPct(odds: number, other: number | null | undefined): number {
  if (other != null && other > 1) {
    const a = 1 / odds;
    const b = 1 / other;
    return round1((100 * a) / (a + b));
  }
  return impliedPct(odds);
}

function threeWayPct(
  odds: number,
  a: number | null | undefined,
  b: number | null | undefined,
  c: number | null | undefined
): number {
  if (a && b && c && a > 1 && b > 1 && c > 1) {
    const ia = 1 / a;
    const ib = 1 / b;
    const ic = 1 / c;
    const pick = odds === a ? ia : odds === b ? ib : ic;
    return round1((100 * pick) / (ia + ib + ic));
  }
  return impliedPct(odds);
}

function bandOf(odds: number): OddsetMixedBand | null {
  if (odds >= SAFE_MIN && odds <= SAFE_MAX) return "safe";
  if (odds >= MEDIUM_MIN && odds <= MEDIUM_MAX) return "medium";
  if (odds >= HIGH_MIN && odds <= HIGH_MAX) return "high";
  return null;
}

function minProb(band: OddsetMixedBand): number {
  if (band === "safe") return 52;
  if (band === "medium") return 22;
  return 11;
}

function playScore(play: PoolPlay): number {
  const bandBoost = play.band === "safe" ? 8 : play.band === "medium" ? 3 : 0;
  return play.probabilityPct + bandBoost + Math.min(6, play.score / 20);
}

function pushPlay(
  pool: PoolPlay[],
  base: Omit<PoolPlay, "band" | "day" | "score"> & { score?: number },
  todayIso: string,
  tomorrowIso: string
) {
  if (!(base.odds > 1) || !Number.isFinite(base.odds)) return;
  const band = bandOf(base.odds);
  if (!band) return;
  if (base.probabilityPct < minProb(band) - 8) return;
  const date = stockholmDateIso(base.kickoff);
  const day = date === todayIso ? "today" : date === tomorrowIso ? "tomorrow" : null;
  if (!day) return;
  pool.push({
    ...base,
    band,
    day,
    score: base.score ?? base.probabilityPct,
  });
}

function candidateLabel(c: OddsetCandidate): string {
  if (c.market === "1x2") {
    const sport = c.sport === "hockey" ? "Hockey 1X2" : "1X2";
    return `${sport} · ${c.pick1x2 || "?"}`;
  }
  if (c.market === "over_1_5" || c.market === "over_2_5") return "Över 1,5 mål";
  if (c.market === "red_card") return "Rött kort · Ja";
  if (c.market === "yellow_cards")
    return `Gula kort · Över ${String(c.line ?? "?").replace(".", ",")}`;
  if (c.market === "corners")
    return `Hörnor · Över ${String(c.line ?? "?").replace(".", ",")}`;
  if (c.market === "fh_goals")
    return `1H mål · Över ${String(c.line ?? "?").replace(".", ",")}`;
  if (c.market === "fh_red_card") return "1H rött kort · Ja";
  if (c.market === "fh_yellow_cards")
    return `1H kort · Över ${String(c.line ?? "?").replace(".", ",")}`;
  if (c.market === "fh_corners")
    return `1H hörnor · Över ${String(c.line ?? "?").replace(".", ",")}`;
  return c.market;
}

function candidateProbability(c: OddsetCandidate): number {
  if (c.market === "1x2") {
    const odds =
      c.pick1x2 === "1" ? c.homeOdds : c.pick1x2 === "2" ? c.awayOdds : c.drawOdds;
    return threeWayPct(odds || c.odds, c.homeOdds, c.drawOdds, c.awayOdds);
  }
  if (c.over25ProbPct >= 40 && c.over25ProbPct <= 92) return c.over25ProbPct;
  return impliedPct(c.odds);
}

function addCandidatePlays(
  pool: PoolPlay[],
  candidates: OddsetCandidate[],
  todayIso: string,
  tomorrowIso: string
) {
  for (const c of candidates) {
    pushPlay(
      pool,
      {
        eventId: c.eventId,
        home: c.home,
        away: c.away,
        league: c.league,
        kickoff: c.kickoff,
        marketLabel: candidateLabel(c),
        odds: c.odds,
        probabilityPct: candidateProbability(c),
        reason: c.reason,
        url: c.url,
        score: c.score,
      },
      todayIso,
      tomorrowIso
    );
  }
}

function addAssessmentPlays(
  pool: PoolPlay[],
  assessments: OddsetMatchAssessment[],
  todayIso: string,
  tomorrowIso: string
) {
  for (const a of assessments) {
    const base = {
      eventId: a.eventId,
      home: a.home,
      away: a.away,
      league: a.league,
      kickoff: a.kickoff,
      url: a.url,
    };
    const { one, x, two } = a.matchOdds;
    const outcomes: Array<["1" | "X" | "2", number | null]> = [
      ["1", one],
      ["X", x],
      ["2", two],
    ];
    for (const [pick, odds] of outcomes) {
      if (odds == null) continue;
      const probabilityPct = threeWayPct(odds, one, x, two);
      pushPlay(
        pool,
        {
          ...base,
          marketLabel: `1X2 · ${pick}`,
          odds,
          probabilityPct,
          reason: `Matchvinnare ${pick} @ ${odds.toFixed(2).replace(".", ",")} · marknadschans ca ${String(probabilityPct).replace(".", ",")} %.`,
        },
        todayIso,
        tomorrowIso
      );
    }

    const goals: Array<[string, number | null, number | null]> = [
      ["Över 1,5 mål", a.goals.odds15, a.goals.under15],
      ["Över 2,5 mål", a.goals.odds25, a.goals.under25],
      ["Under 2,5 mål", a.goals.under25, a.goals.odds25],
      ["Båda lagen gör mål · Ja", a.goals.bttsYes, a.goals.bttsNo],
      ["Båda lagen gör mål · Nej", a.goals.bttsNo, a.goals.bttsYes],
    ];
    for (const [label, odds, other] of goals) {
      if (odds == null) continue;
      const probabilityPct = twoWayPct(odds, other);
      pushPlay(
        pool,
        {
          ...base,
          marketLabel: label,
          odds,
          probabilityPct,
          reason: `${label} @ ${odds.toFixed(2).replace(".", ",")} · ca ${String(probabilityPct).replace(".", ",")} %.`,
        },
        todayIso,
        tomorrowIso
      );
    }

    if (a.redCard.oddsYes != null) {
      const probabilityPct =
        a.redCard.probabilityPct ?? impliedPct(a.redCard.oddsYes);
      pushPlay(
        pool,
        {
          ...base,
          marketLabel: "Rött kort · Ja",
          odds: a.redCard.oddsYes,
          probabilityPct,
          reason: a.redCard.note || "Rött kort Ja.",
        },
        todayIso,
        tomorrowIso
      );
    }

    const cards: Array<[string, number | null, number | null]> = [
      [
        `Gula kort · Över ${String(a.cards.overLine ?? "?").replace(".", ",")}`,
        a.cards.overOdds,
        a.cards.underOdds,
      ],
      [
        `Gula kort · Under ${String(a.cards.overLine ?? "?").replace(".", ",")}`,
        a.cards.underOdds,
        a.cards.overOdds,
      ],
    ];
    for (const [label, odds, other] of cards) {
      if (odds == null || a.cards.overLine == null) continue;
      const probabilityPct = twoWayPct(odds, other);
      pushPlay(
        pool,
        {
          ...base,
          marketLabel: label,
          odds,
          probabilityPct,
          reason: `${label} @ ${odds.toFixed(2).replace(".", ",")}.`,
        },
        todayIso,
        tomorrowIso
      );
    }

    const corners: Array<[string, number | null, number | null]> = [
      [
        `Hörnor · Över ${String(a.corners.overLine ?? "?").replace(".", ",")}`,
        a.corners.overOdds,
        a.corners.underOdds,
      ],
      [
        `Hörnor · Under ${String(a.corners.overLine ?? "?").replace(".", ",")}`,
        a.corners.underOdds,
        a.corners.overOdds,
      ],
    ];
    for (const [label, odds, other] of corners) {
      if (odds == null || a.corners.overLine == null) continue;
      const probabilityPct = twoWayPct(odds, other);
      pushPlay(
        pool,
        {
          ...base,
          marketLabel: label,
          odds,
          probabilityPct,
          reason: `${label} @ ${odds.toFixed(2).replace(".", ",")}.`,
        },
        todayIso,
        tomorrowIso
      );
    }
  }
}

function betterPlay(a: PoolPlay, b: PoolPlay): PoolPlay {
  return playScore(a) >= playScore(b) ? a : b;
}

function bestPerMatch(plays: PoolPlay[]): PoolPlay[] {
  const byEvent = new Map<number, PoolPlay>();
  for (const play of plays) {
    const prev = byEvent.get(play.eventId);
    byEvent.set(play.eventId, prev ? betterPlay(prev, play) : play);
  }
  return [...byEvent.values()].sort(
    (a, b) =>
      playScore(b) - playScore(a) ||
      b.probabilityPct - a.probabilityPct ||
      a.odds - b.odds
  );
}

function takeBand(
  pool: PoolPlay[],
  band: OddsetMixedBand,
  used: Set<number>,
  limit: number,
  day?: "today" | "tomorrow"
): PoolPlay[] {
  const eligible = bestPerMatch(
    pool.filter(
      (p) =>
        p.band === band &&
        p.probabilityPct >= minProb(band) &&
        !used.has(p.eventId) &&
        (day == null || p.day === day)
    )
  );
  const picked = eligible.slice(0, limit);
  for (const play of picked) used.add(play.eventId);
  return picked;
}

function combinedOdds(legs: OddsetMixedLeg[]): number | null {
  if (!legs.length) return null;
  const product = legs.reduce((acc, leg) => acc * leg.odds, 1);
  return Math.round(product * 100) / 100;
}

export function buildOddsetMixedSystem(opts: {
  todayIso: string;
  tomorrowIso: string;
  todayLabel: string;
  tomorrowLabel: string;
  candidates: OddsetCandidate[];
  assessments: OddsetMatchAssessment[];
}): OddsetMixedSystem {
  const pool: PoolPlay[] = [];
  addCandidatePlays(pool, opts.candidates, opts.todayIso, opts.tomorrowIso);
  addAssessmentPlays(pool, opts.assessments, opts.todayIso, opts.tomorrowIso);

  const used = new Set<number>();
  const safe = takeBand(pool, "safe", used, SAFE_TARGET);
  if (safe.length < SAFE_MIN_COUNT) {
    const extra = bestPerMatch(
      pool.filter(
        (p) =>
          p.band === "safe" &&
          !used.has(p.eventId) &&
          p.probabilityPct >= 45
      )
    ).slice(0, SAFE_MIN_COUNT - safe.length);
    for (const play of extra) {
      used.add(play.eventId);
      safe.push(play);
    }
  }

  const medium = takeBand(pool, "medium", used, MEDIUM_TARGET);
  const heldHighToday = bestPerMatch(
    pool.filter((p) => p.band === "high" && p.day === "today")
  ).length;
  const high = takeBand(pool, "high", used, HIGH_TARGET, "tomorrow");

  const legs = [...safe, ...medium, ...high].map((play) => ({
    eventId: play.eventId,
    home: play.home,
    away: play.away,
    league: play.league,
    kickoff: play.kickoff,
    day: play.day,
    marketLabel: play.marketLabel,
    odds: play.odds,
    probabilityPct: play.probabilityPct,
    band: play.band,
    reason: play.reason,
    url: play.url,
  }));
  const todayLegs = legs
    .filter((l) => l.day === "today")
    .sort((a, b) => Date.parse(a.kickoff) - Date.parse(b.kickoff));
  const tomorrowLegs = legs
    .filter((l) => l.day === "tomorrow")
    .sort((a, b) => Date.parse(a.kickoff) - Date.parse(b.kickoff));
  const odds = combinedOdds(legs);
  const notes: string[] = [];
  if (safe.length >= SAFE_MIN_COUNT) {
    notes.push(
      `${safe.length} säkra spel på odds 1,30–2,50.`
    );
  } else {
    notes.push(
      `Bara ${safe.length} säkra spel på odds 1,30–2,50 just nu. Systemet fylls på när fler korta odds öppnar.`
    );
  }
  if (medium.length) {
    notes.push(
      `${medium.length} hyfsat säkra spel på odds 3,00–5,99.`
    );
  }
  if (high.length) {
    notes.push(
      `${high.length} högre odds (6,00–10,00) ligger på ${opts.tomorrowLabel}.`
    );
  } else {
    notes.push(
      `Inga tillräckligt rimliga odds 6,00–10,00 på ${opts.tomorrowLabel} just nu.`
    );
  }
  if (heldHighToday) {
    notes.push(
      `${heldHighToday} höga odds idag lämnades utanför, eftersom de höga oddsen ska ligga dagen efter.`
    );
  }

  return {
    todayIso: opts.todayIso,
    tomorrowIso: opts.tomorrowIso,
    todayLabel: opts.todayLabel,
    tomorrowLabel: opts.tomorrowLabel,
    legs,
    todayLegs,
    tomorrowLegs,
    safeCount: safe.length,
    combinedOdds: odds,
    exampleStakeKr: EXAMPLE_STAKE_KR,
    examplePayoutKr:
      odds == null ? null : Math.round(odds * EXAMPLE_STAKE_KR),
    note: notes.join(" "),
  };
}

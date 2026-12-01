/**
 * Hockey 9 som Powerplay/Topptipset: fast kupong (9 matcher), folkstreck,
 * system 48–720 kr och omsättningsbaserad utdelning – källa 1X2-Tipset/PoolX.
 */
import { emptyLineup } from "./lineups";
import type { OddsetCandidate } from "./oddset";
import type { PoolxHockey9Fixture, PoolxHockey9Round } from "./poolx";
import { poolxFixturesMatch } from "./poolx";
import { generateSystems } from "./systems";
import type {
  Distribution,
  FatigueInfo,
  GeneratedSystem,
  GoalAnalysis,
  MatchAnalysis,
  Odds,
  Outcome,
  RestSignal,
  TableContext,
  TeamInfo,
  ValueOddsInfo,
} from "./types";

function teamInfo(name: string, type: "home" | "away"): TeamInfo {
  const short = name.split(" ")[0] || name;
  let id = 0;
  for (let i = 0; i < name.length; i++) id = (id * 31 + name.charCodeAt(i)) | 0;
  return { id: Math.abs(id) || 1, name, shortName: short, type };
}

function emptyTable(): TableContext {
  return {
    rank: null,
    points: null,
    played: null,
    leagueSize: null,
    comfort: "unknown",
    rankGapToOpponent: null,
    note: "ingen tabelldata",
  };
}

function emptyRest(): RestSignal {
  return {
    level: "none",
    note: "ingen vilasignal",
    nextMatchDescription: null,
    nextOpponentRank: null,
    hoursUntilNext: null,
  };
}

function emptyValueOdds(): ValueOddsInfo {
  return {
    outcomes: [],
    bestValue: null,
    overOddsOutcomes: [],
    trapOverOddsOutcomes: [],
    explanations: [],
    admin: {
      recommended: null,
      avoid: [],
      confidence: "low",
      verdict: "",
      safeWinner: null,
    },
    folkOddsDisagree: false,
    booksChecked: [],
    note: "",
    ryck: null,
  };
}

function emptyGoals(): GoalAnalysis {
  return {
    sport: "hockey",
    expectedGoals: null,
    likelyRange: "–",
    over25ProbPct: null,
    over35ProbPct: null,
    over45ProbPct: null,
    over55ProbPct: null,
    mainLine: null,
    mainLineOverOdds: null,
    homeAttackNeed: "medium",
    awayAttackNeed: "medium",
    homeNeedNote: "",
    awayNeedNote: "",
    equalizer: {
      level: "weak",
      score: 0,
      headline: "Utjämnarpress saknas",
      points: [],
      warnings: [],
      okForOver15: false,
    },
    note: "målanalys saknas",
  };
}

function emptyFatigue(): FatigueInfo {
  return {
    level: "low",
    gamesInWindow: 0,
    hoursSincePrevious: null,
    hoursUntilNext: null,
    note: "ingen belastning",
    upcoming: [],
  };
}

function oddsFromCandidate(c: OddsetCandidate | null, fix: PoolxHockey9Fixture): Odds {
  if (c?.homeOdds != null && c?.drawOdds != null && c?.awayOdds != null) {
    return { one: c.homeOdds, x: c.drawOdds, two: c.awayOdds };
  }
  const share = fix.modelProb || fix.poolShare;
  const fromPct = (pct: number) =>
    pct > 0 ? Math.round((100 / pct) * 100) / 100 : 2.5;
  return {
    one: fromPct(share.one),
    x: fromPct(share.x),
    two: fromPct(share.two),
  };
}

function folkFromFixture(fix: PoolxHockey9Fixture): Distribution {
  return {
    one: fix.poolShare.one,
    x: fix.poolShare.x,
    two: fix.poolShare.two,
  };
}

function favouriteFromOdds(odds: Odds): Outcome {
  const entries: Array<[Outcome, number]> = [
    ["1", odds.one ?? 99],
    ["X", odds.x ?? 99],
    ["2", odds.two ?? 99],
  ];
  entries.sort((a, b) => a[1] - b[1]);
  return entries[0]![0];
}

function findCandidate(
  fix: PoolxHockey9Fixture,
  candidates: OddsetCandidate[]
): OddsetCandidate | null {
  let best: OddsetCandidate | null = null;
  let bestScore = 0;
  for (const c of candidates) {
    const score = poolxFixturesMatch(
      { home: fix.home, away: fix.away },
      { home: c.home, away: c.away }
    );
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return bestScore >= 0.55 ? best : null;
}

export function matchAnalysisFromHockey9(
  fix: PoolxHockey9Fixture,
  candidate: OddsetCandidate | null
): MatchAnalysis {
  const odds = oddsFromCandidate(candidate, fix);
  const folk = folkFromFixture(fix);
  const home = teamInfo(candidate?.home || fix.home, "home");
  const away = teamInfo(candidate?.away || fix.away, "away");
  const pick: Outcome[] = candidate?.pickCover?.length
    ? ([...candidate.pickCover] as Outcome[])
    : candidate?.pick1x2
      ? [candidate.pick1x2 as Outcome]
      : [favouriteFromOdds(odds)];

  const fav = favouriteFromOdds(odds);
  const p1 = 1 / (odds.one || 3);
  const pX = 1 / (odds.x || 3);
  const p2 = 1 / (odds.two || 3);
  const sum = p1 + pX + p2 || 1;

  return {
    eventNumber: fix.eventNumber,
    description: `${home.name} – ${away.name}`,
    league: candidate?.league || "1X2-Tipset Hockey 9",
    matchStart: candidate?.kickoff || fix.kickoff,
    matchId: candidate?.eventId && candidate.eventId > 0 ? candidate.eventId : Number(fix.fixtureId) || fix.eventNumber,
    home,
    away,
    odds,
    svenskaFolket: folk,
    favourite: fav,
    valueOutcomes: [],
    uncertainty: Math.min(1, Math.max(0, 1 - Math.max(p1, pX, p2) / sum)),
    homeFatigue: candidate?.homeFatigue || emptyFatigue(),
    awayFatigue: candidate?.awayFatigue || emptyFatigue(),
    homeTable: candidate?.homeTable || emptyTable(),
    awayTable: candidate?.awayTable || emptyTable(),
    homeRest: candidate?.homeRest || emptyRest(),
    awayRest: candidate?.awayRest || emptyRest(),
    goals: candidate?.goals || emptyGoals(),
    lineup: emptyLineup(
      candidate?.kickoff || fix.kickoff,
      "Hockey 9 – laganalys ej aktiv"
    ),
    valueOdds: candidate?.valueOdds || emptyValueOdds(),
    learningNotes: candidate?.learningNotes || [],
    goalRank: null,
    malSelected: false,
    pick,
    pickReason:
      candidate?.reason ||
      `1X2-Tipset #${fix.eventNumber}: tippar ${pick.join("")} (folk ${folk.one}-${folk.x}-${folk.two})`,
    score1: p1 / sum,
    scoreX: pX / sum,
    score2: p2 / sum,
    safeWinner: null,
    tipOpenMatch: null,
    facit: null,
  };
}

export type Hockey9PoolBundle = {
  roundId: string;
  productName: string;
  closeTime: string;
  openTime: string;
  rowPrice: number;
  netSale: string | null;
  estimatedJackpotKr: number | null;
  matches: MatchAnalysis[];
  systems: GeneratedSystem[];
  source: "1x2-tipset";
};

/**
 * Bygg PP/Topp-liknande bundle: 9 matcher + system från officiell kupong.
 */
export function buildHockey9PoolBundle(args: {
  coupon: PoolxHockey9Round;
  candidates: OddsetCandidate[];
}): Hockey9PoolBundle {
  const { coupon, candidates } = args;
  const matches = coupon.fixtures.slice(0, 9).map((fix) => {
    const c = findCandidate(fix, candidates);
    return matchAnalysisFromHockey9(fix, c);
  });

  const netSale =
    coupon.turnoverKr != null ? String(Math.round(coupon.turnoverKr)) : null;
  const rowPrice = coupon.stakePerRowKr && coupon.stakePerRowKr > 0
    ? coupon.stakePerRowKr
    : 1;

  const systems = generateSystems(matches, {
    product: "hockey9",
    netSale,
    rowPrice,
  });

  // Synka tipprad med billigaste säkerhetssystem om det finns (som PP 48)
  const safety = systems.find((s) => s.costKr === 48) || systems[0];
  if (safety) {
    for (const p of safety.picks) {
      const m = matches.find((x) => x.eventNumber === p.eventNumber);
      if (m && p.outcomes?.length) {
        m.pick = [...p.outcomes];
        if (p.cover !== "enkel") {
          m.pickReason = `${m.pickReason} · system ${safety.costKr} kr: ${p.cover}`;
        }
      }
    }
  }

  return {
    roundId: coupon.roundId,
    productName: "Hockey 9",
    closeTime: coupon.openTo,
    openTime: coupon.openTo,
    rowPrice,
    netSale,
    estimatedJackpotKr: coupon.estimatedJackpotKr,
    matches,
    systems,
    source: "1x2-tipset",
  };
}

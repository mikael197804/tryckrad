import { analyzeDraw } from "./analyze";
import { fetchArticlesForMatches } from "./articles";
import { emptyLineup } from "./lineups";
import { loadLearningMemory } from "./learning";
import {
  applyExpertTipsToMatches,
  fetchPoolExpertTips,
} from "./poolTips";
import { rememberDaily192 } from "./pp192History";
import { generateMaltipsetSystems, generateSystems } from "./systems";
import {
  drawApiSlug,
  favouriteFromDist,
  fetchDrawsForProduct,
  parseDistribution,
  parseEventFacit,
  parseOdds,
  participants,
  type ProductKind,
  type RawDraw,
} from "./svenskaspel";
import type {
  DrawBundle,
  FatigueInfo,
  MatchAnalysis,
  RestSignal,
  TableContext,
  ValueOddsInfo,
} from "./types";

function parseRowPrice(value: string): number {
  const n = Number(String(value).replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : 1;
}

const RESULT_KEEP_MS = 24 * 60 * 60 * 1000;

/**
 * Visa omgångar som fortfarande går att tippa, eller med matcher
 * senaste 24 h ("Spelas nu" / resultat inkl. igår).
 */
function shouldIncludeDraw(
  draw: {
    regCloseTime: string;
    drawState?: string;
    drawEvents?: Array<{ match?: { matchStart?: string } }>;
  },
  graceMs = 2 * 60 * 1000
): boolean {
  const close = new Date(draw.regCloseTime).getTime();
  if (!Number.isFinite(close)) return false;
  const now = Date.now();
  const state = String(draw.drawState || "");
  let activity = close;
  for (const ev of draw.drawEvents || []) {
    const kick = Date.parse(ev?.match?.matchStart || "");
    if (Number.isFinite(kick) && kick > activity) activity = kick;
  }
  if (state === "Closed" || state === "Finalized") {
    return now - activity <= RESULT_KEEP_MS;
  }
  // Open / okänd status
  return close + graceMs >= now;
}

function defaultSport(product: ProductKind): string {
  if (product === "powerplay") return "Ishockey";
  return "Fotboll";
}

const LIGHT_FATIGUE: FatigueInfo = {
  level: "low",
  gamesInWindow: 0,
  hoursSincePrevious: null,
  hoursUntilNext: null,
  note: "",
  upcoming: [],
};

const LIGHT_TABLE: TableContext = {
  rank: null,
  points: null,
  played: null,
  leagueSize: null,
  comfort: "unknown",
  rankGapToOpponent: null,
  note: "",
};

const LIGHT_REST: RestSignal = {
  level: "none",
  note: "",
  nextMatchDescription: null,
  nextOpponentRank: null,
  hoursUntilNext: null,
};

const LIGHT_VALUE: ValueOddsInfo = {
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

/** Minimal matchrad för rättningsmall – odds + facit, ingen tung analys. */
function lightMatchFromEvent(
  event: RawDraw["drawEvents"][number],
  sport: "hockey" | "football"
): MatchAnalysis | null {
  if (event.cancelled) return null;
  const { home, away } = participants(event);
  const odds = parseOdds(event.odds);
  const folk = parseDistribution(event.svenskaFolket);
  const favourite = favouriteFromDist(folk);
  const facit = parseEventFacit(event);
  return {
    eventNumber: event.eventNumber,
    description: event.eventDescription,
    league: event.match.league.name,
    matchStart: event.match.matchStart,
    matchId: event.match.matchId,
    home,
    away,
    odds,
    svenskaFolket: folk,
    favourite,
    valueOutcomes: [],
    uncertainty: 0.5,
    homeFatigue: LIGHT_FATIGUE,
    awayFatigue: LIGHT_FATIGUE,
    homeTable: LIGHT_TABLE,
    awayTable: LIGHT_TABLE,
    homeRest: LIGHT_REST,
    awayRest: LIGHT_REST,
    goals: {
      sport,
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
        headline: "",
        points: [],
        warnings: [],
        okForOver15: false,
      },
      note: "",
    },
    lineup: emptyLineup(event.match.matchStart, "lättvy – ingen laganalys"),
    valueOdds: LIGHT_VALUE,
    learningNotes: [],
    goalRank: null,
    malSelected: false,
    pick: [favourite],
    pickReason: "lättvy för rättningsmall",
    score1: favourite === "1" ? 1 : 0.3,
    scoreX: favourite === "X" ? 1 : 0.3,
    score2: favourite === "2" ? 1 : 0.3,
    safeWinner: null,
    tipOpenMatch: null,
    facit,
  };
}

function sortDrawBundles(bundles: DrawBundle[]): DrawBundle[] {
  return [...bundles].sort((a, b) => {
    const rank = (d: DrawBundle) => {
      const s = String(d.drawState || "");
      if (s === "Closed") return 1;
      if (s === "Finalized") return 2;
      return 0;
    };
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return new Date(a.closeTime).getTime() - new Date(b.closeTime).getTime();
  });
}

/**
 * Lätt bundle-bygge för Mallar: snabb hämtning + odds/facit/system,
 * utan tippsajter, artiklar, multi-book eller learning.
 */
export async function buildLightDrawBundles(
  product: ProductKind = "powerplay"
): Promise<DrawBundle[]> {
  const draws = (await fetchDrawsForProduct(product, { compact: true })).filter(
    (x) => shouldIncludeDraw(x)
  );
  const sport: "hockey" | "football" =
    product === "powerplay" ? "hockey" : "football";

  const bundles: DrawBundle[] = [];
  for (const draw of draws) {
    try {
      const matches = draw.drawEvents
        .map((ev) => lightMatchFromEvent(ev, sport))
        .filter((m): m is MatchAnalysis => m != null);
      if (!matches.length) continue;
      const rowPrice = parseRowPrice(draw.rowPrice);
      const systems =
        product === "maltipset"
          ? generateMaltipsetSystems(matches, rowPrice)
          : generateSystems(matches, {
              product,
              netSale: draw.currentNetSale ?? null,
              rowPrice,
            });
      bundles.push({
        drawNumber: draw.drawNumber,
        productName: draw.productName,
        productKind: product,
        apiSlug: drawApiSlug(draw),
        closeDescription: draw.regCloseDescription,
        closeTime: draw.regCloseTime,
        openTime: draw.regOpenTime,
        drawState: draw.drawState,
        rowPrice,
        netSale: draw.currentNetSale ?? null,
        sport: draw.sport?.name ?? defaultSport(product),
        leagueSummary: [...new Set(matches.map((m) => m.league))].join(", "),
        matches,
        articles: [],
        systems,
        fatigueAlerts: [],
        tableAlerts: [],
        restAlerts: [],
        goalAlerts: [],
        lineupAlerts: [],
        valueAlerts: [],
        learningAlerts: [],
        safeWinners: [],
        malTip: [],
        expertTips: [],
        expertTipAlerts: [],
      });
    } catch (error) {
      console.error(
        `Hoppar lätt omgång ${draw.drawNumber}:`,
        error instanceof Error ? error.message : error
      );
    }
  }

  return sortDrawBundles(bundles);
}

export async function buildAllDrawBundles(
  product: ProductKind = "powerplay",
  opts?: { light?: boolean }
): Promise<DrawBundle[]> {
  if (opts?.light) {
    return buildLightDrawBundles(product);
  }

  const [draws, learning] = await Promise.all([
    fetchDrawsForProduct(product).then((d) =>
      d.filter((x) => shouldIncludeDraw(x))
    ),
    loadLearningMemory(product),
  ]);

  const bundles = await Promise.all(
    draws.map(async (draw) => {
      try {
        const {
          matches,
          fatigueAlerts,
          tableAlerts,
          restAlerts,
          goalAlerts,
          lineupAlerts,
          valueAlerts,
          learningAlerts,
          safeWinners,
          malTip,
          leagueSummary,
        } = await analyzeDraw(draw, draws, product, learning);
        const rowPrice = parseRowPrice(draw.rowPrice);

        // Öppna tippsajter → konsensus-spikar innan system byggs
        let tippedMatches = matches;
        let expertTips: DrawBundle["expertTips"] = [];
        let expertTipAlerts: string[] = [];
        if (product !== "maltipset") {
          const expert = await fetchPoolExpertTips(product, matches).catch(
            () => null
          );
          if (expert) {
            expertTips = expert.consensus;
            expertTipAlerts = expert.summary;
            const applied = applyExpertTipsToMatches(
              matches,
              expert.consensus
            );
            tippedMatches = applied.matches;
            expertTipAlerts = [...expertTipAlerts, ...applied.alerts];
          }
        }

        const [articles, systems] = await Promise.all([
          fetchArticlesForMatches(
            tippedMatches,
            draw.drawNumber,
            product
          ).catch(() => []),
          Promise.resolve(
            product === "maltipset"
              ? generateMaltipsetSystems(tippedMatches, rowPrice)
              : generateSystems(tippedMatches, {
                  product,
                  netSale: draw.currentNetSale ?? null,
                  rowPrice,
                })
          ),
        ]);

        const bundle: DrawBundle = {
          drawNumber: draw.drawNumber,
          productName: draw.productName,
          productKind: product,
          apiSlug: drawApiSlug(draw),
          closeDescription: draw.regCloseDescription,
          closeTime: draw.regCloseTime,
          openTime: draw.regOpenTime,
          drawState: draw.drawState,
          rowPrice,
          netSale: draw.currentNetSale ?? null,
          sport: draw.sport?.name ?? defaultSport(product),
          leagueSummary,
          matches: tippedMatches,
          articles,
          systems,
          fatigueAlerts: fatigueAlerts ?? [],
          tableAlerts: tableAlerts ?? [],
          restAlerts: restAlerts ?? [],
          goalAlerts: goalAlerts ?? [],
          lineupAlerts: lineupAlerts ?? [],
          valueAlerts: valueAlerts ?? [],
          learningAlerts: learningAlerts ?? [],
          safeWinners: safeWinners ?? [],
          malTip: malTip ?? [],
          expertTips,
          expertTipAlerts,
        };
        return bundle;
      } catch (error) {
        console.error(
          `Hoppar omgång ${draw.drawNumber}:`,
          error instanceof Error ? error.message : error
        );
        return null;
      }
    })
  );

  const open = bundles
    .filter((b): b is DrawBundle => b != null && b.matches.length > 0);

  const sorted = sortDrawBundles(open);

  // Powerplay + Topptipset 192 kr sparas varje dag till resultat (8 h)
  if ((product === "powerplay" || product === "topptipset") && sorted.length) {
    await rememberDaily192(sorted).catch(() => null);
  }

  return sorted;
}

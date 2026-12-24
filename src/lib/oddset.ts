import {
  assessEqualizerPressure,
  equalizerReasonLine,
  type EqualizerAssessment,
} from "./equalizerPressure";
import { upstreamFetchInit } from "./fetch-mode";
import {
  isMidUnderdogOdds,
  isSafeWinnerTwoOdds,
  VALUE_ODDS_INSIGHTS,
} from "./valueOdds";
import {
  importOddsetTips,
  listTrackedOddsetTips,
  ODDSET_TIP_RETENTION_HOURS,
  rememberOddsetTips,
  settleOddsetTips,
  type OddsetTrackedTip,
} from "./oddsetHistory";
import {
  importOddsetLessons,
  loadOddsetLearning,
  oddsetLearningAdjust,
  type OddsetLearningMemory,
  type OddsetLesson,
} from "./oddsetLearning";
import { overMarketValue } from "./valueOdds";
import type {
  FatigueInfo,
  GoalAnalysis,
  Outcome,
  RestSignal,
  TableContext,
  ValueOddsInfo,
} from "./types";
import {
  analyzeHockey9CouponLikePowerplay,
  buildHockey1x2LikePowerplay,
  emptyHockeyAlerts,
  type HockeyAnalysisAlerts,
} from "./oddsetHockey";
import {
  estimateHockey9Payout,
  MIN_PAYOUT_KR,
  type MaxPayoutEstimate,
} from "./poolPayout";
import {
  buildHockey9PoolBundle,
  type Hockey9PoolBundle,
} from "./hockey9Bundle";
import {
  applyExpertTipsToMatches,
  fetchPoolExpertTips,
  type ExpertSpikeConsensus,
} from "./poolTips";
import { generateSystems } from "./systems";
import {
  fetchActiveHockey9Round,
  poolxFixturesMatch,
  type PoolxHockey9Round,
  type PoolxPoolShare,
} from "./poolx";
import { OPEN_TIP_LEAD_MS } from "./refresh";
import {
  buildOddsetMixedSystem,
  type OddsetMixedSystem,
} from "./oddsetMixedSystem";
import {
  profileOddsBands,
  resolveFootballProfile,
  resolveHockeyProfile,
  shortFavouritePenalty,
} from "./leagueProfiles";
import { buildTableContext, loadLeagueTables } from "./context";
import type { ExpertSpikeTip, MatchAnalysis, TeamInfo } from "./types";

export type { OddsetTrackedTip } from "./oddsetHistory";
export type {
  OddsetMixedBand,
  OddsetMixedLeg,
  OddsetMixedSystem,
} from "./oddsetMixedSystem";
export type { OddsetLearningMemory, OddsetLesson } from "./oddsetLearning";
export type { EqualizerAssessment } from "./equalizerPressure";
export type { HockeyAnalysisAlerts } from "./oddsetHockey";
export type OddsetMarket =
  | "over_1_5"
  | "over_2_5"
  | "1x2"
  | "red_card"
  | "yellow_cards"
  | "corners"
  | "fh_goals"
  | "fh_red_card"
  | "fh_yellow_cards"
  | "fh_corners";
export type Oddset1x2Pick = "1" | "X" | "2";
export type OddsetSport = "football" | "hockey";

export type RivalryInfo = {
  level: "none" | "possible" | "likely";
  note: string;
};

export type RedCardInfo = {
  level: "low" | "medium" | "high";
  probabilityPct: number | null;
  oddsYes: number | null;
  totalCardsLine: number | null;
  totalCardsOverOdds: number | null;
  note: string;
};

/** Samlad bedömning per match – sökbart i Oddset (mål, kort, hörnor). */
/** Lätt katalograd för Oddset-sök (utan odds). */
export type OddsetOpenMatch = {
  eventId: number;
  home: string;
  away: string;
  league: string;
  country: string;
  kickoff: string;
  url: string;
};

export type OddsetMatchAssessment = {
  eventId: number;
  home: string;
  away: string;
  league: string;
  country: string;
  kickoff: string;
  url: string;
  rivalry: RivalryInfo;
  redCard: RedCardInfo;
  matchOdds: {
    one: number | null;
    x: number | null;
    two: number | null;
  };
  goals: {
    odds15: number | null;
    odds25: number | null;
    odds35: number | null;
    under15: number | null;
    under25: number | null;
    bttsYes: number | null;
    bttsNo: number | null;
    expectedGoals: number | null;
    over15ProbPct: number | null;
    note: string;
  };
  /** Oddset “Antal kort” ≈ antal gula (+röda räknas in). */
  cards: {
    overLine: number | null;
    overOdds: number | null;
    underOdds: number | null;
    /** Ungefärlig chans att gå över linjen (gula/kort). */
    overProbPct: number | null;
    note: string;
  };
  corners: {
    overLine: number | null;
    overOdds: number | null;
    underOdds: number | null;
    /** Ungefärlig chans att gå över hörnor-linjen. */
    overProbPct: number | null;
    mostHome: number | null;
    mostDraw: number | null;
    mostAway: number | null;
    note: string;
  };
  /** Första 45 min (1:a halvlek) – mål / kort / hörnor. */
  firstHalf: {
    goalsOverLine: number | null;
    goalsOverOdds: number | null;
    goalsUnderOdds: number | null;
    goalsOverProbPct: number | null;
    cardsOverLine: number | null;
    cardsOverOdds: number | null;
    cardsUnderOdds: number | null;
    cardsOverProbPct: number | null;
    cornersOverLine: number | null;
    cornersOverOdds: number | null;
    cornersUnderOdds: number | null;
    cornersOverProbPct: number | null;
    redCardOddsYes: number | null;
    note: string;
  };
  /** Vilka tipplistor matchen ingår i (om någon). */
  tipMarkets: Array<
    | "over_1_5"
    | "1x2"
    | "red_card"
    | "yellow_cards"
    | "corners"
    | "fh_goals"
    | "fh_red_card"
    | "fh_yellow_cards"
    | "fh_corners"
  >;
  highlights: string[];
};

export type OddsetCandidate = {
  eventId: number;
  home: string;
  away: string;
  league: string;
  country: string;
  kickoff: string;
  /** Fotboll (Oddset Ö1,5/1X2) eller ishockey (Hockey · 1X2 × 9). */
  sport?: OddsetSport;
  market: OddsetMarket;
  /** Ö1,5/Ö2,5 eller kortlinje (t.ex. 3,5 / 4,5) för antal gula kort. */
  line: number | null;
  /** 1X2-utgång när market === "1x2". */
  pick1x2?: Oddset1x2Pick | null;
  odds: number;
  odds15: number | null;
  odds25: number | null;
  odds35: number | null;
  under15?: number | null;
  homeOdds?: number | null;
  awayOdds?: number | null;
  drawOdds?: number | null;
  /**
   * Över 1,5: modell-p för ≥2 mål.
   * 1X2: konfidens (%) för tippad utgång.
   */
  over25ProbPct: number;
  expectedGoals: number | null;
  rivalry: RivalryInfo;
  redCard: RedCardInfo;
  /** Utjämnarpress – samma analys som övriga tips (jakt på 1–1 vid 0–1). */
  equalizer?: EqualizerAssessment;
  score: number;
  reason: string;
  url: string;
  /** Lärdomar som påverkat just detta tips. */
  learningNotes?: string[];
  /** Powerplay-lager (Hockey · 1X2). */
  pickCover?: Outcome[];
  valueOdds?: ValueOddsInfo | null;
  goals?: GoalAnalysis | null;
  homeFatigue?: FatigueInfo | null;
  awayFatigue?: FatigueInfo | null;
  homeTable?: TableContext | null;
  awayTable?: TableContext | null;
  homeRest?: RestSignal | null;
  awayRest?: RestSignal | null;
  /** Matchnummer på officiell 1X2-Tipset Hockey 9-kupong. */
  couponEventNumber?: number | null;
  /** Radfördelning (%) från PoolX / 1X2-Tipset. */
  poolShare?: PoolxPoolShare | null;
};

export type OddsetDayTip = {
  playDate: string;
  playDateLabel: string;
  generatedAt: string;
  /** Upp till 5 Över 1,5-tips. */
  selected: OddsetCandidate[];
  candidates: OddsetCandidate[];
  /** Upp till 5 1X2-tips (fotboll) med samma analysram. */
  selected1x2: OddsetCandidate[];
  candidates1x2: OddsetCandidate[];
  /** Upp till 5 rött kort Ja-tips. */
  selectedRedCard: OddsetCandidate[];
  candidatesRedCard: OddsetCandidate[];
  /** Upp till 5 antal kort / gula kort Över-tips. */
  selectedYellowCards: OddsetCandidate[];
  candidatesYellowCards: OddsetCandidate[];
  /** Upp till 5 antal hörnor Över-tips. */
  selectedCorners: OddsetCandidate[];
  candidatesCorners: OddsetCandidate[];
  /** Upp till 5 tips: mål i första halvlek (Över 0,5/1,5). */
  selectedFhGoals: OddsetCandidate[];
  candidatesFhGoals: OddsetCandidate[];
  /** Upp till 5 tips: rött kort i första halvlek. */
  selectedFhRedCard: OddsetCandidate[];
  candidatesFhRedCard: OddsetCandidate[];
  /** Upp till 5 tips: antal kort i första halvlek. */
  selectedFhYellowCards: OddsetCandidate[];
  candidatesFhYellowCards: OddsetCandidate[];
  /** Upp till 5 tips: antal hörnor i första halvlek. */
  selectedFhCorners: OddsetCandidate[];
  candidatesFhCorners: OddsetCandidate[];
  /** Upp till 9 ishockey-1X2 (regulation) – Hockey 9-stil. */
  selectedHockey1x2: OddsetCandidate[];
  candidatesHockey1x2: OddsetCandidate[];
  /**
   * Alla analyserade fotbollsmatcher med mål/kort/hörnor – för sök & bedömning.
   */
  matchAssessments?: OddsetMatchAssessment[];
  /**
   * Öppna fotbollsmatcher (katalog för sök) – även utan färdig bedömning.
   * Detaljer hämtas vid behov.
   */
  openMatches?: OddsetOpenMatch[];
  /** Tips som sparats senaste 8 h, med grönt/rött när resultatet är klart. */
  tracked: OddsetTrackedTip[];
  retentionHours: number;
  analyzedCount: number;
  eligibleCount: number;
  eligible1x2Count: number;
  eligibleRedCardCount: number;
  eligibleYellowCardsCount: number;
  eligibleCornersCount: number;
  eligibleFhGoalsCount: number;
  eligibleFhRedCardCount: number;
  eligibleFhYellowCardsCount: number;
  eligibleFhCornersCount: number;
  eligibleHockey1x2Count: number;
  picksPerDay: number;
  picksCards: number;
  picksCorners: number;
  picksFirstHalf: number;
  picksHockey1x2: number;
  /** Powerplay-liknande alertlistor för Hockey · 1X2. */
  hockeyAlerts?: HockeyAnalysisAlerts;
  /** Beräknad utdelning Hockey 9 (poolpott eller oddsprodukt-fallback). */
  hockey9EstimatedPayoutKr?: number | null;
  hockey9PayoutMeetsMin?: boolean;
  hockey9PayoutNote?: string | null;
  /** Officiell 1X2-Tipset (PoolX) Hockey 9-kupong när den hittats. */
  hockey9Coupon?: PoolxHockey9Round | null;
  /**
   * PP/Topp-liknande bundle: 9 matcher med folkstreck + system 108–720 kr.
   */
  hockey9Bundle?: Hockey9PoolBundle | null;
  /**
   * Spikar/varningar från öppna fotbollsgurus
   * (Hurbra, KickOff, PredictZ, Forebet, TATASOCCER …) mot Oddset-matcher.
   */
  expertTips?: ExpertSpikeTip[];
  /** Korta sammanfattningar från öppna tippsajter. */
  expertTipAlerts?: string[];
  /**
   * Blandat system: minst 3 säkra odds 1,30–2,50, hyfsat säkra 3–10,
   * och de högsta oddsen på morgondagen.
   */
  mixedSystem?: OddsetMixedSystem;
  rules: string[];
  disclaimer: string;
  /** Efteranalys + aspekter till nästa tips (uppdateras automatiskt). */
  learning: {
    updatedAt: string;
    summary: string[];
    biasesNote: string;
    lessons: OddsetLesson[];
  };
};

const PICKS_PER_DAY = 5;
/** Rött kort + antal gula/kort: samma antal tips som Ö1,5/1X2. */
const PICKS_CARDS = 5;
/** Första halvlek (mål/kort/hörnor/rött): samma antal tips. */
const PICKS_FIRST_HALF = 5;
/** Hockey · 1X2: nio matcher (samma upplägg som Hockey 9 / poolspel). */
const PICKS_HOCKEY_1X2 = 9;

const KAMBI_BASE =
  "https://eu.offering-api.kambicdn.com/offering/v2018/svenskaspel";

const STOCKHOLM = "Europe/Stockholm";

/** Oddset-linje: Över 1,5 (vinst vid ≥2 mål). */
export const ODDSET_GOAL_LINE = 1.5;
export const ODDSET_MIN_GOALS_TO_WIN = 2;
/**
 * Visa bara matcher där modellen tror Över 1,5 är sannolikt.
 * Högt golv: Ö1,5-matcher blir ofta 0–0 / 1 mål utan extra stege-check.
 */
const MIN_OVER15_PROB = 0.7;
/** Minsta xG innan Ö1,5 får tippas (annars 0–1-fälla). */
const MIN_LAMBDA_FOR_OVER15 = 2.2;
/** Max tillåten Poisson-sannolikhet för ≤1 mål. */
const MAX_P01_PCT = 32;

type KambiEvent = {
  id: number;
  name: string;
  homeName?: string;
  awayName?: string;
  start: string;
  group?: string;
  path?: Array<{ name?: string; englishName?: string; termKey?: string }>;
};

type KambiOutcome = {
  label?: string;
  odds?: number;
  line?: number;
};

type KambiBetOffer = {
  eventId?: number;
  criterion?: { label?: string; englishLabel?: string };
  betOfferType?: { id?: number; englishName?: string };
  outcomes?: KambiOutcome[];
};

type MatchMarkets = {
  odds15: number | null;
  odds25: number | null;
  odds35: number | null;
  /** Över 4,5 – signal för riktigt målrik match. */
  odds45: number | null;
  under15: number | null;
  under25: number | null;
  /** Båda lagen gör mål – Ja. */
  bttsYes: number | null;
  /** Båda lagen gör mål – Nej (lågmålssignal). */
  bttsNo: number | null;
  /** 1X2 hemma / borta / kryss. */
  homeOdds: number | null;
  awayOdds: number | null;
  /** 1X2-kryss (kort X + låg målbild ≈ 0–0-risk). */
  drawOdds: number | null;
  /** Lagets Över 0,5 – kort odds ≈ laget förväntas göra mål (utjämnarpress). */
  homeOver05: number | null;
  awayOver05: number | null;
  redCardYes: number | null;
  redCardNo: number | null;
  /** Oddset “Antal kort” – mest gula; rött räknas också. */
  totalCardsOver: { line: number; odds: number } | null;
  totalCardsUnder: { line: number; odds: number } | null;
  /** Antal hörnor (matchnivå). */
  totalCornersOver: { line: number; odds: number } | null;
  totalCornersUnder: { line: number; odds: number } | null;
  /** Flest hörnor 1/X/2. */
  mostCornersHome: number | null;
  mostCornersDraw: number | null;
  mostCornersAway: number | null;
  /** Första halvlek – antal mål. */
  fhGoalsOver: { line: number; odds: number } | null;
  fhGoalsUnder: { line: number; odds: number } | null;
  /** Första halvlek – rött kort Ja/Nej. */
  fhRedCardYes: number | null;
  fhRedCardNo: number | null;
  /** Första halvlek – antal kort. */
  fhCardsOver: { line: number; odds: number } | null;
  fhCardsUnder: { line: number; odds: number } | null;
  /** Första halvlek – antal hörnor. */
  fhCornersOver: { line: number; odds: number } | null;
  fhCornersUnder: { line: number; odds: number } | null;
};

function isFirstHalfMarketLabel(blob: string): boolean {
  return /1st\s*half|first\s*half|1:a\s*halvlek|f[oö]rsta\s*halvlek|1\.\s*halvlek|halvlek\s*1\b/i.test(
    blob
  );
}

function stockholmDateIso(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: STOCKHOLM,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Dagens svenska kalenderdag (öppna Oddset-spel nu). */
export function todaySwedishPlayDate(now = new Date()): {
  isoDate: string;
  label: string;
} {
  const isoDate = stockholmDateIso(now);
  const label = new Intl.DateTimeFormat("sv-SE", {
    timeZone: STOCKHOLM,
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(now);
  return { isoDate, label };
}

/** Morgondagens svenska kalenderdag (fallback om få öppna matcher idag). */
export function nextSwedishPlayDate(now = new Date()): {
  isoDate: string;
  label: string;
} {
  const today = stockholmDateIso(now);
  let probe = new Date(now.getTime());
  let isoDate = today;
  for (let i = 0; i < 50; i++) {
    probe = new Date(probe.getTime() + 60 * 60 * 1000);
    isoDate = stockholmDateIso(probe);
    if (isoDate !== today) break;
  }

  const label = new Intl.DateTimeFormat("sv-SE", {
    timeZone: STOCKHOLM,
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(probe);

  return { isoDate, label };
}

/** Processminne – ingen Vercel Runtime/Data Cache. */
const kambiMemCache = new Map<string, { at: number; data: unknown }>();
const KAMBI_MEM_TTL_MS = 90_000;

async function kambiFetch(path: string, tries = 4): Promise<unknown> {
  const cached = kambiMemCache.get(path);
  if (cached && Date.now() - cached.at < KAMBI_MEM_TTL_MS) {
    return cached.data;
  }
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(
        `${KAMBI_BASE}${path}`,
        upstreamFetchInit({
          headers: {
            Accept: "application/json",
            "User-Agent":
              "Mozilla/5.0 (compatible; MikaelsTips/1.0; +https://tryckrad.vercel.app)",
            Origin: "https://www.svenskaspel.se",
            Referer: "https://www.svenskaspel.se/oddset/fotboll",
          },
        })
      );
      if (res.status === 410 || res.status === 429 || res.status >= 500) {
        last = new Error(`Kambi ${res.status}`);
        await new Promise((r) => setTimeout(r, 250 * (i + 1)));
        continue;
      }
      if (!res.ok) throw new Error(`Kambi ${res.status} för ${path}`);
      const data = await res.json();
      kambiMemCache.set(path, { at: Date.now(), data });
      return data;
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 250 * (i + 1)));
    }
  }
  throw last instanceof Error ? last : new Error("Kambi-fel");
}

function parseOdds(raw?: number): number | null {
  if (raw == null || raw <= 0) return null;
  return Math.round((raw / 1000) * 1000) / 1000;
}

function parseLine(raw?: number): number | null {
  if (raw == null) return null;
  return Math.round((raw / 1000) * 10) / 10;
}

function factorial(n: number): number {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

function poissonCdfAtLeast(lambda: number, minGoals: number): number {
  if (lambda <= 0) return 0;
  let pLess = 0;
  for (let k = 0; k < minGoals; k++) {
    pLess += (Math.exp(-lambda) * Math.pow(lambda, k)) / factorial(k);
  }
  return Math.max(0, Math.min(1, 1 - pLess));
}

function poissonPExact(lambda: number, k: number): number {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  return (Math.exp(-lambda) * Math.pow(lambda, k)) / factorial(k);
}

type OpenGameCheck = {
  ok: boolean;
  p01Pct: number | null;
  green: string[];
  red: string[];
  equalizer: EqualizerAssessment;
};

/**
 * Extra läsning runt matchen för Över 1,5:
 * Ö1,5-odds ensamt räcker inte – många “billiga” Ö1,5 blir 0–0 eller 1–0.
 * Kräver Ö/U-stege + öppet-spel-signaler (xG, Under 2,5, BTTS, kryss)
 * + utjämnarpress: vid 0–1 ska laget bakom känna att det är fel och jaga 1–1.
 */
function assessOpenGameForOver15(args: {
  odds15: number;
  under15: number | null;
  odds25: number | null;
  under25: number | null;
  bttsYes: number | null;
  bttsNo: number | null;
  homeOdds: number | null;
  awayOdds: number | null;
  drawOdds: number | null;
  homeOver05: number | null;
  awayOver05: number | null;
  homeName?: string;
  awayName?: string;
  lambda: number | null;
  p15: number;
}): OpenGameCheck {
  const green: string[] = [];
  const red: string[] = [];
  let p01Pct: number | null = null;
  let fatal = false;

  const hasLadder =
    (args.under15 != null && args.under15 > 1) ||
    (args.odds25 != null &&
      args.odds25 > 1 &&
      args.under25 != null &&
      args.under25 > 1);
  if (!hasLadder) {
    red.push("saknar Ö/U-stege – kan inte utesluta 0–0/1-mål");
    return {
      ok: false,
      p01Pct,
      green,
      red,
      equalizer: assessEqualizerPressure({
        homeOdds: args.homeOdds,
        awayOdds: args.awayOdds,
        bttsYes: args.bttsYes,
        bttsNo: args.bttsNo,
        homeOver05: args.homeOver05,
        awayOver05: args.awayOver05,
        under25: args.under25,
      }),
    };
  }

  if (args.lambda != null) {
    const p0 = poissonPExact(args.lambda, 0);
    const p1 = poissonPExact(args.lambda, 1);
    p01Pct = Math.round((p0 + p1) * 1000) / 10;
    if (args.lambda < MIN_LAMBDA_FOR_OVER15) {
      red.push(
        `xG≈${args.lambda.toFixed(2).replace(".", ",")} för lågt (0–1-mål-risk)`
      );
      fatal = true;
    } else if (args.lambda >= 2.55) {
      green.push(
        `xG≈${args.lambda.toFixed(2).replace(".", ",")} stödjer öppet spel`
      );
    }

    if (p01Pct >= MAX_P01_PCT) {
      red.push(
        `Poisson P(≤1 mål) ≈ ${p01Pct.toFixed(0)}% – klassisk 0–0/1-0-fälla`
      );
      fatal = true;
    } else if (p01Pct <= 26) {
      green.push(`P(≤1 mål) ≈ ${p01Pct.toFixed(0)}% – låg lågmålsrisk`);
    }
  } else {
    red.push("kunde inte uppskatta xG från oddsstegen");
    fatal = true;
  }

  if (args.under15 != null && args.under15 > 1) {
    const a = 1 / args.odds15;
    const b = 1 / args.under15;
    const pUnder15 = b / (a + b);
    if (pUnder15 >= 0.36) {
      red.push(
        `marknad ger Under 1,5 ~${Math.round(pUnder15 * 100)}% – undvik`
      );
      fatal = true;
    } else if (args.under15 >= 3.1) {
      green.push(
        `Under 1,5 @ ${args.under15.toFixed(2).replace(".", ",")} – marknaden tror på mål`
      );
    }
  }

  if (args.under25 != null && args.odds25 != null) {
    if (args.under25 <= 1.68 && args.odds25 >= 2.05) {
      red.push(
        `Under 2,5 @ ${args.under25.toFixed(2).replace(".", ",")} / Ö2,5 @ ${args.odds25
          .toFixed(2)
          .replace(".", ",")} – lågmålsprofil`
      );
      fatal = true;
    } else if (args.odds25 <= 1.82 && args.under25 >= 1.9) {
      green.push(
        `Ö2,5 @ ${args.odds25.toFixed(2).replace(".", ",")} stödjer mer än ett mål`
      );
    } else if (args.under25 <= 1.72) {
      red.push(
        `kort Under 2,5 @ ${args.under25.toFixed(2).replace(".", ",")} – ofta 0–1 mål`
      );
    }
  }

  if (args.bttsYes != null && args.bttsNo != null) {
    if (args.bttsNo < args.bttsYes * 0.95) {
      red.push(
        `BTTS Nej @ ${args.bttsNo.toFixed(2).replace(".", ",")} favorit – 0–0/1–0-risk`
      );
    }
    // Positiv BTTS räknas under utjämnarpress längre ner (jakt på 1–1).
  }

  if (args.drawOdds != null) {
    const lowGoals =
      (args.under25 != null && args.under25 <= 1.85) ||
      (args.lambda != null && args.lambda < 2.45);
    if (args.drawOdds <= 2.95 && lowGoals) {
      red.push(
        `kort kryss @ ${args.drawOdds.toFixed(2).replace(".", ",")} + låg målbild`
      );
    } else if (args.drawOdds >= 3.5) {
      green.push(
        `kryss @ ${args.drawOdds.toFixed(2).replace(".", ",")} – mindre 0–0-favorit`
      );
    }
  }

  if (
    args.odds15 >= 1.4 &&
    args.under25 != null &&
    args.under25 <= 1.7
  ) {
    red.push(
      `Ö1,5 @ ${args.odds15.toFixed(2).replace(".", ",")} men Under 2,5 kort – ofta exakt 1 mål`
    );
    fatal = true;
  }

  if (args.p15 >= 0.78) {
    green.push(`modell ${Math.round(args.p15 * 100)}% på ≥2 mål`);
  } else if (args.p15 < MIN_OVER15_PROB) {
    red.push(`modell bara ${Math.round(args.p15 * 100)}% – för tunt`);
    fatal = true;
  }

  // --- Utjämnarpress (samma modul som Powerplay/Topptips/Måltipset) ---
  const equalizer = assessEqualizerPressure({
    homeOdds: args.homeOdds,
    awayOdds: args.awayOdds,
    drawOdds: args.drawOdds,
    bttsYes: args.bttsYes,
    bttsNo: args.bttsNo,
    homeOver05: args.homeOver05,
    awayOver05: args.awayOver05,
    under25: args.under25,
    homeName: args.homeName,
    awayName: args.awayName,
  });
  for (const p of equalizer.points) green.push(p);
  for (const w of equalizer.warnings) red.push(w);
  if (!equalizer.okForOver15 || equalizer.level === "weak") {
    red.push(equalizer.headline);
    fatal = true;
  }

  // Minst två positiva signaler och inga fatala lågmålsflaggor.
  // En mild röd tillåts bara om det finns tydligt överskott av gröna.
  const ok =
    !fatal &&
    green.length >= 2 &&
    equalizer.okForOver15 &&
    (red.length === 0 || (red.length === 1 && green.length >= 4));

  if (!ok && !fatal && green.length < 2) {
    red.push("för få öppet-spel-signaler runt matchen");
  }

  return { ok, p01Pct, green, red, equalizer };
}

/** Uppskatta λ (förväntade mål) från Ö/U-stegen. */
function estimateExpectedGoals(
  odds15: number | null,
  odds25: number | null,
  odds35: number | null,
  under15: number | null,
  under25: number | null,
  odds45: number | null = null
): number | null {
  const points: Array<{ line: number; pOver: number }> = [];

  const add = (line: number, over: number | null, under: number | null) => {
    if (over == null || over <= 1) return;
    let pOver = 1 / over;
    if (under != null && under > 1) {
      const invOver = 1 / over;
      const invUnder = 1 / under;
      const sum = invOver + invUnder;
      if (sum > 0) pOver = invOver / sum;
    }
    points.push({ line, pOver });
  };

  add(1.5, odds15, under15);
  add(2.5, odds25, under25);
  add(3.5, odds35, null);
  add(4.5, odds45, null);

  if (!points.length) return null;

  // Sök λ som bäst matchar P(X > line) ≈ poisson
  let bestL = 2.5;
  let bestErr = Infinity;
  for (let l = 1.2; l <= 5.5; l += 0.05) {
    let err = 0;
    for (const p of points) {
      const model = poissonCdfAtLeast(l, Math.floor(p.line) + 1);
      err += (model - p.pOver) ** 2;
    }
    if (err < bestErr) {
      bestErr = err;
      bestL = l;
    }
  }
  return Math.round(bestL * 100) / 100;
}

/**
 * Notis när matchen ser ut att kunna gå över 4,5 mål –
 * samma stil som övriga reason-rader i Oddset-tipsen.
 */
function over45GoalsNotice(
  lambda: number | null,
  odds45: number | null
): string | null {
  const pOver45 =
    lambda != null ? poissonCdfAtLeast(lambda, 5) : null; // ≥5 mål = över 4,5
  const marketSaysHigh = odds45 != null && odds45 > 1 && odds45 <= 2.25;
  const modelSaysHigh =
    (lambda != null && lambda >= 4.5) ||
    (pOver45 != null && pOver45 >= 0.42);

  if (!marketSaysHigh && !modelSaysHigh) return null;

  const parts: string[] = [
    "Notis: hög målförväntan – matchen kan gå över 4,5 mål",
  ];
  if (lambda != null) {
    parts.push(`xG≈${lambda.toFixed(2).replace(".", ",")}`);
  }
  if (pOver45 != null) {
    parts.push(
      `P(≥5 mål)≈${Math.round(pOver45 * 100)}%`
    );
  }
  if (odds45 != null && odds45 > 1) {
    parts.push(`Ö4,5 @ ${odds45.toFixed(2).replace(".", ",")}`);
  }
  return parts.join(" · ");
}

/** P(totalt mål ≥ 2) = Över 1,5. */
function estimateOver15Probability(
  lambda: number | null,
  odds15: number | null,
  under15: number | null
): number | null {
  const fromPoisson =
    lambda != null ? poissonCdfAtLeast(lambda, 2) : null;

  let fromOdds: number | null = null;
  if (odds15 != null && odds15 > 1) {
    if (under15 != null && under15 > 1) {
      const a = 1 / odds15;
      const b = 1 / under15;
      fromOdds = a / (a + b);
    } else {
      // grov de-vig ~3%
      fromOdds = Math.min(0.95, (1 / odds15) * 1.03);
    }
  }

  if (fromPoisson == null && fromOdds == null) return null;
  if (fromPoisson == null) return fromOdds;
  if (fromOdds == null) return fromPoisson;
  return fromPoisson * 0.65 + fromOdds * 0.35;
}

function extractMarkets(
  betOffers: KambiBetOffer[],
  homeName?: string,
  awayName?: string
): MatchMarkets {
  let odds15: number | null = null;
  let odds25: number | null = null;
  let odds35: number | null = null;
  let odds45: number | null = null;
  let under15: number | null = null;
  let under25: number | null = null;
  let bttsYes: number | null = null;
  let bttsNo: number | null = null;
  let homeOdds: number | null = null;
  let awayOdds: number | null = null;
  let drawOdds: number | null = null;
  let homeOver05: number | null = null;
  let awayOver05: number | null = null;
  let redCardYes: number | null = null;
  let redCardNo: number | null = null;
  let totalCardsOver: { line: number; odds: number } | null = null;
  let totalCardsUnder: { line: number; odds: number } | null = null;
  let totalCornersOver: { line: number; odds: number } | null = null;
  let totalCornersUnder: { line: number; odds: number } | null = null;
  let mostCornersHome: number | null = null;
  let mostCornersDraw: number | null = null;
  let mostCornersAway: number | null = null;
  let fhGoalsOver: { line: number; odds: number } | null = null;
  let fhGoalsUnder: { line: number; odds: number } | null = null;
  let fhRedCardYes: number | null = null;
  let fhRedCardNo: number | null = null;
  let fhCardsOver: { line: number; odds: number } | null = null;
  let fhCardsUnder: { line: number; odds: number } | null = null;
  let fhCornersOver: { line: number; odds: number } | null = null;
  let fhCornersUnder: { line: number; odds: number } | null = null;

  const homeN = homeName ? normalizeName(homeName) : "";
  const awayN = awayName ? normalizeName(awayName) : "";

  for (const bo of betOffers) {
    const eng = bo.criterion?.englishLabel || "";
    const sv = bo.criterion?.label || "";
    const label = eng || sv;
    const labelBlob = `${eng} ${sv}`.toLowerCase();
    const firstHalf = isFirstHalfMarketLabel(labelBlob);

    const isTotalGoals =
      !firstHalf &&
      (label === "Total Goals" ||
        label === "Antal mål" ||
        label === "Total Goals - Regular Time" ||
        label === "Antal mål - Ordinarie tid");
    if (isTotalGoals) {
      for (const o of bo.outcomes || []) {
        const side = (o.label || "").toLowerCase();
        const line = parseLine(o.line);
        const odds = parseOdds(o.odds);
        if (odds == null || line == null) continue;
        if (side === "över" || side === "over") {
          if (line === 1.5) odds15 = odds;
          if (line === 2.5) odds25 = odds;
          if (line === 3.5) odds35 = odds;
          if (line === 4.5) odds45 = odds;
        }
        if (side === "under") {
          if (line === 1.5) under15 = odds;
          if (line === 2.5) under25 = odds;
        }
      }
    }

    if (
      label === "Both Teams To Score" ||
      label === "Båda lagen gör mål"
    ) {
      for (const o of bo.outcomes || []) {
        const side = (o.label || "").toLowerCase();
        const odds = parseOdds(o.odds);
        if (odds == null) continue;
        if (side === "ja" || side === "yes") bttsYes = odds;
        if (side === "nej" || side === "no") bttsNo = odds;
      }
    }

    // Fotboll: Full Time / Match Odds. Ishockey Oddset: Match Odds - Regular Time (X efter 60 min).
    const isMatch1x2 =
      label === "Full Time" ||
      label === "Match Odds" ||
      label === "Matchodds" ||
      label === "Match Odds - Regular Time" ||
      label === "Matchodds - Ordinarie tid" ||
      /^Match Odds\b/i.test(label);
    if (isMatch1x2) {
      // Preferera regulation-linje när både OT och ordinarie finns.
      const isRegulation =
        /regular time|ordinarie/i.test(label) ||
        (!/overtime|inkl/i.test(label) && label !== "Match Odds - Including Overtime");
      if (!isRegulation && homeOdds != null) {
        // behåll redan satt regulation
      } else {
        for (const o of bo.outcomes || []) {
          const side = (o.label || "").toLowerCase();
          const odds = parseOdds(o.odds);
          if (odds == null) continue;
          if (side === "1" || side === "home") homeOdds = odds;
          if (side === "2" || side === "away") awayOdds = odds;
          if (side === "x" || side === "draw") drawOdds = odds;
        }
      }
    }

    // Lagets antal mål – Över 0,5 signalerar att laget förväntas kunna göra mål
    if (
      /^Total Goals by /i.test(label) ||
      /^Antal mål (av|för) /i.test(label)
    ) {
      const teamRaw = label
        .replace(/^Total Goals by /i, "")
        .replace(/ - Regular Time$/i, "")
        .replace(/ - Including Overtime.*$/i, "")
        .replace(/^Antal mål (av|för) /i, "");
      const teamN = normalizeName(teamRaw);
      const isHome =
        homeN &&
        (teamN.includes(homeN) ||
          homeN.includes(teamN) ||
          teamNameScoreLoose(homeN, teamN) >= 0.72);
      const isAway =
        awayN &&
        (teamN.includes(awayN) ||
          awayN.includes(teamN) ||
          teamNameScoreLoose(awayN, teamN) >= 0.72);
      if (!isHome && !isAway) {
        // fallthrough – namn matchade inte
      } else {
        for (const o of bo.outcomes || []) {
          const side = (o.label || "").toLowerCase();
          const line = parseLine(o.line);
          const odds = parseOdds(o.odds);
          if (odds == null || line == null) continue;
          if (line !== 0.5) continue;
          if (side !== "över" && side !== "over") continue;
          if (isHome) homeOver05 = odds;
          if (isAway) awayOver05 = odds;
        }
      }
    }

    // Matchnivå: Rött kort utdelat / Red Card given (inte lag-/spelarspecial)
    const isMatchRedCard =
      !firstHalf &&
      (eng === "Red Card given" ||
        sv === "Rött kort i matchen" ||
        sv === "Rött kort utdelat i matchen" ||
        (/red card given/i.test(eng) &&
          !/given a red card/i.test(eng) &&
          !/- /.test(eng)));
    if (isMatchRedCard) {
      for (const o of bo.outcomes || []) {
        const side = (o.label || "").toLowerCase();
        const odds = parseOdds(o.odds);
        if (odds == null) continue;
        if (side === "ja" || side === "yes") redCardYes = odds;
        if (side === "nej" || side === "no") redCardNo = odds;
      }
    }

    // Oddset “Antal kort” ≈ gula (+röda). Ej lag-specifik (“Antal kort - Lag”).
    const isMatchTotalCards =
      !firstHalf &&
      (eng === "Total Cards" || sv === "Antal kort") &&
      !/- /.test(eng) &&
      !/- /.test(sv) &&
      !labelBlob.includes("player") &&
      !labelBlob.includes("spelare");
    if (isMatchTotalCards) {
      for (const o of bo.outcomes || []) {
        const side = (o.label || "").toLowerCase();
        const line = parseLine(o.line);
        const odds = parseOdds(o.odds);
        if (odds == null || line == null) continue;
        if (side === "över" || side === "over") {
          // Prefer main line around 3.5–4.5 (gula kort-marknaden)
          if (
            !totalCardsOver ||
            Math.abs(line - 4) < Math.abs(totalCardsOver.line - 4)
          ) {
            totalCardsOver = { line, odds };
          }
        }
        if (side === "under") {
          if (
            !totalCardsUnder ||
            (totalCardsOver && line === totalCardsOver.line) ||
            Math.abs(line - 4) < Math.abs(totalCardsUnder.line - 4)
          ) {
            totalCardsUnder = { line, odds };
          }
        }
      }
    }

    // Antal hörnor (matchnivå) – inte lag/halvlek/intervall
    const isMatchTotalCorners =
      !firstHalf &&
      (eng === "Total Corners" || sv === "Antal hörnor") &&
      !/- /.test(eng) &&
      !/- /.test(sv) &&
      !/half|halvlek|interval|by |för /i.test(labelBlob);
    if (isMatchTotalCorners) {
      for (const o of bo.outcomes || []) {
        const side = (o.label || "").toLowerCase();
        const line = parseLine(o.line);
        const odds = parseOdds(o.odds);
        if (odds == null || line == null) continue;
        // Prefer main line around 9–11 hörnor
        if (side === "över" || side === "over") {
          if (
            !totalCornersOver ||
            Math.abs(line - 10) < Math.abs(totalCornersOver.line - 10)
          ) {
            totalCornersOver = { line, odds };
          }
        }
        if (side === "under") {
          if (
            !totalCornersUnder ||
            (totalCornersOver && line === totalCornersOver.line) ||
            Math.abs(line - 10) < Math.abs(totalCornersUnder.line - 10)
          ) {
            totalCornersUnder = { line, odds };
          }
        }
      }
    }

    const isMostCorners =
      (eng === "Most Corners" || sv === "Flest hörnor") &&
      !/- /.test(eng) &&
      !/- /.test(sv) &&
      !/half|halvlek/i.test(labelBlob);
    if (isMostCorners) {
      for (const o of bo.outcomes || []) {
        const side = (o.label || "").toLowerCase();
        const odds = parseOdds(o.odds);
        if (odds == null) continue;
        if (side === "1" || side === "home") mostCornersHome = odds;
        if (side === "2" || side === "away") mostCornersAway = odds;
        if (side === "x" || side === "draw") mostCornersDraw = odds;
      }
    }

    // —— Första halvlek (45 min) ——
    if (firstHalf) {
      const isFhGoals =
        (/total goals|antal mål/i.test(labelBlob) &&
          !/by |av |för |team|lag/i.test(labelBlob)) ||
        /goals?\s*-\s*1st|mål\s*-\s*1/i.test(labelBlob);
      if (isFhGoals) {
        for (const o of bo.outcomes || []) {
          const side = (o.label || "").toLowerCase();
          const line = parseLine(o.line);
          const odds = parseOdds(o.odds);
          if (odds == null || line == null) continue;
          if (side === "över" || side === "over") {
            // Prefer 0.5 / 1.5 (vanliga 1H-linjer)
            if (
              !fhGoalsOver ||
              Math.abs(line - 0.5) < Math.abs(fhGoalsOver.line - 0.5) ||
              (Math.abs(line - 1.5) <= 0.01 && fhGoalsOver.line > 1.5)
            ) {
              if (line === 0.5 || line === 1.5 || line === 2.5) {
                fhGoalsOver = { line, odds };
              }
            }
          }
          if (side === "under") {
            if (
              !fhGoalsUnder ||
              (fhGoalsOver && line === fhGoalsOver.line) ||
              Math.abs(line - 0.5) < Math.abs(fhGoalsUnder.line - 0.5)
            ) {
              fhGoalsUnder = { line, odds };
            }
          }
        }
      }

      const isFhRed =
        /red card given|rött kort/i.test(labelBlob) &&
        !/player|spelare|given a red/i.test(labelBlob);
      if (isFhRed) {
        for (const o of bo.outcomes || []) {
          const side = (o.label || "").toLowerCase();
          const odds = parseOdds(o.odds);
          if (odds == null) continue;
          if (side === "ja" || side === "yes") fhRedCardYes = odds;
          if (side === "nej" || side === "no") fhRedCardNo = odds;
        }
      }

      const isFhCards =
        (/total cards|antal kort/i.test(labelBlob) &&
          !/- /.test(eng) &&
          !labelBlob.includes("player") &&
          !labelBlob.includes("spelare")) ||
        /cards?\s*-\s*1st/i.test(labelBlob);
      if (isFhCards) {
        for (const o of bo.outcomes || []) {
          const side = (o.label || "").toLowerCase();
          const line = parseLine(o.line);
          const odds = parseOdds(o.odds);
          if (odds == null || line == null) continue;
          if (side === "över" || side === "over") {
            if (
              !fhCardsOver ||
              Math.abs(line - 1.5) < Math.abs(fhCardsOver.line - 1.5)
            ) {
              fhCardsOver = { line, odds };
            }
          }
          if (side === "under") {
            if (
              !fhCardsUnder ||
              (fhCardsOver && line === fhCardsOver.line) ||
              Math.abs(line - 1.5) < Math.abs(fhCardsUnder.line - 1.5)
            ) {
              fhCardsUnder = { line, odds };
            }
          }
        }
      }

      const isFhCorners =
        (/total corners|antal hörnor/i.test(labelBlob) &&
          !/by |interval|för /i.test(labelBlob)) ||
        /corners?\s*-\s*1st/i.test(labelBlob);
      if (isFhCorners) {
        for (const o of bo.outcomes || []) {
          const side = (o.label || "").toLowerCase();
          const line = parseLine(o.line);
          const odds = parseOdds(o.odds);
          if (odds == null || line == null) continue;
          if (side === "över" || side === "over") {
            if (
              !fhCornersOver ||
              Math.abs(line - 4.5) < Math.abs(fhCornersOver.line - 4.5)
            ) {
              fhCornersOver = { line, odds };
            }
          }
          if (side === "under") {
            if (
              !fhCornersUnder ||
              (fhCornersOver && line === fhCornersOver.line) ||
              Math.abs(line - 4.5) < Math.abs(fhCornersUnder.line - 4.5)
            ) {
              fhCornersUnder = { line, odds };
            }
          }
        }
      }
    }
  }

  return {
    odds15,
    odds25,
    odds35,
    odds45,
    under15,
    under25,
    bttsYes,
    bttsNo,
    homeOdds,
    awayOdds,
    drawOdds,
    homeOver05,
    awayOver05,
    redCardYes,
    redCardNo,
    totalCardsOver,
    totalCardsUnder,
    totalCornersOver,
    totalCornersUnder,
    mostCornersHome,
    mostCornersDraw,
    mostCornersAway,
    fhGoalsOver,
    fhGoalsUnder,
    fhRedCardYes,
    fhRedCardNo,
    fhCardsOver,
    fhCardsUnder,
    fhCornersOver,
    fhCornersUnder,
  };
}

/** Enkel namnlikhet för att koppla “Total Goals by X” till hemma/borta. */
function teamNameScoreLoose(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ta = new Set(a.split(" ").filter((t) => t.length > 2));
  const tb = new Set(b.split(" ").filter((t) => t.length > 2));
  if (!ta.size || !tb.size) return 0;
  let hits = 0;
  for (const t of ta) if (tb.has(t)) hits++;
  return hits / Math.min(ta.size, tb.size);
}

function eventUrl(eventId: number): string {
  return `https://www.svenskaspel.se/oddset/event/${eventId}`;
}

function countryOf(event: KambiEvent): string {
  return event.path?.[1]?.name || event.path?.[1]?.englishName || "";
}

function isSeniorMensMatch(event: KambiEvent): boolean {
  const blob = [
    event.name,
    event.homeName,
    event.awayName,
    event.group,
    ...(event.path || []).map((p) => p.name || p.englishName || ""),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (
    /\(d\)|\(w\)|women|woman|dames|damer|dam |female|u18|u19|u20|u21|u23|youth|ungdom|reserves| reserve|junior|academy|amateur|\(mani\)|\(sena\)/.test(
      blob
    )
  ) {
    return false;
  }
  // Inga esports / eSoccer / virtuala matcher i tipsen
  if (
    /esport|e-sport|esoccer|e-soccer|fifa\b|nba 2k|rocket league|counter-strike|\bcs:?\s*2\b|\blol\b|league of legends|dota|valorant|virtual\b|simulerad|esports\s*battle|8\s*min/.test(
      blob
    )
  ) {
    return false;
  }
  return true;
}

function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Kända derbyn / rivalpar (normaliserade namnfragment). */
const RIVALRY_PAIRS: Array<[string, string, string]> = [
  ["sevilla", "betis", "Sevilla-derby"],
  ["real madrid", "barcelona", "El Clásico"],
  ["atletico", "real madrid", "Madrid-derby"],
  ["inter", "milan", "Milano-derby"],
  ["juventus", "torino", "Derby della Mole"],
  ["roma", "lazio", "Rom-derby"],
  ["liverpool", "everton", "Merseyside-derby"],
  ["manchester united", "manchester city", "Manchester-derby"],
  ["arsenal", "tottenham", "North London-derby"],
  ["celtic", "rangers", "Old Firm"],
  ["ajax", "feyenoord", "De Klassieker"],
  ["benfica", "porto", "O Clássico"],
  ["galatasaray", "fenerbahce", "Istanbul-derby"],
  ["boca", "river", "Superclásico"],
  ["flamengo", "fluminense", "Fla-Flu"],
  ["aik", "djurgarden", "Stockholmsderby"],
  ["aik", "hammarby", "Stockholmsderby"],
  ["hammarby", "djurgarden", "Stockholmsderby"],
  ["ifk goteborg", "malmo", "Klassikermöte"],
  ["porto", "sporting", "Lisboa-rivalitet"],
  ["olympiacos", "panathinaikos", "Athensderby"],
  ["celtic", "hearts", "Skotsk rivalitet"],
  // Ishockey
  ["frolunda", "hv71", "SHL-rivalitet"],
  ["frolunda", "farjestad", "SHL-klassiker"],
  ["djurgarden", "aik", "Stockholmsderby ishockey"],
  ["brynas", "gavle", "Gävlederby"],
  ["skelleftea", "lulea", "Norrlandsderby"],
  ["malmo redhawks", "frolunda", "Västkustmöte"],
  ["toronto", "montreal", "Original Six"],
  ["boston", "montreal", "Original Six"],
  ["detroit", "chicago", "Original Six"],
  ["rangers", "islanders", "New York-derby"],
  ["rangers", "devils", "Hudson River"],
  ["penguins", "flyers", "Pennsylvania-derby"],
  ["oilers", "flames", "Battle of Alberta"],
  ["canucks", "oilers", "Pacific-rivalitet"],
  ["hifk", "jokerit", "Helsinkiderby"],
  ["tappara", "ilves", "Tammerforsderby"],
];

function analyzeRivalry(home: string, away: string, league: string): RivalryInfo {
  const h = normalizeName(home);
  const a = normalizeName(away);

  for (const [x, y, label] of RIVALRY_PAIRS) {
    const hit =
      (h.includes(x) && a.includes(y)) || (h.includes(y) && a.includes(x));
    if (hit) {
      return {
        level: "likely",
        note: `${label} – hög rivalitet, ofta hetsigare matchbild`,
      };
    }
  }

  // Samma stadsnamn i båda lagnamnen
  const cityHints = [
    "madrid",
    "milan",
    "manchester",
    "london",
    "glasgow",
    "lisboa",
    "lisbon",
    "stockholm",
    "goteborg",
    "malmo",
    "roma",
    "rome",
    "istanbul",
    "athens",
    "athen",
  ];
  for (const city of cityHints) {
    if (h.includes(city) && a.includes(city)) {
      return {
        level: "possible",
        note: `Möjligt lokalderby (${city})`,
      };
    }
  }

  if (/derby|klassiker|clásico|clasico/i.test(league)) {
    return { level: "possible", note: "Ligans derby-/klassikerprofil" };
  }

  return { level: "none", note: "Ingen tydlig derby-/bråksignal" };
}

function analyzeRedCard(
  markets: MatchMarkets,
  rivalry: RivalryInfo
): RedCardInfo {
  const notes: string[] = [];
  let level: RedCardInfo["level"] = "low";
  let probabilityPct: number | null = null;

  if (markets.redCardYes != null && markets.redCardYes > 1) {
    if (markets.redCardNo != null && markets.redCardNo > 1) {
      const y = 1 / markets.redCardYes;
      const n = 1 / markets.redCardNo;
      probabilityPct = Math.round((100 * y) / (y + n));
    } else {
      probabilityPct = Math.round(Math.min(90, (100 / markets.redCardYes) * 1.05));
    }
    notes.push(
      `Marknad rött kort Ja @ ${markets.redCardYes.toFixed(2).replace(".", ",")} (~${probabilityPct}%)`
    );
  }

  if (markets.totalCardsOver) {
    notes.push(
      `Kort Över ${markets.totalCardsOver.line.toFixed(1).replace(".", ",")} @ ${markets.totalCardsOver.odds.toFixed(2).replace(".", ",")}`
    );
    // Kort över 4.5 till lågt odds ≈ fysiskt
    if (
      markets.totalCardsOver.line >= 4 &&
      markets.totalCardsOver.odds <= 1.85
    ) {
      level = "medium";
      notes.push("hög kortlinje tyder på fysisk match");
    }
  }

  if (probabilityPct != null) {
    if (probabilityPct >= 32) level = "high";
    else if (probabilityPct >= 22) level = level === "low" ? "medium" : level;
  }

  if (rivalry.level === "likely") {
    if (level === "low") level = "medium";
    else if (level === "medium") level = "high";
    notes.push("rivalitet höjer risken för heta situationer/rött kort");
  } else if (rivalry.level === "possible" && level === "low") {
    level = "medium";
    notes.push("möjlig lokal rivalitet kan ge kort");
  }

  return {
    level,
    probabilityPct,
    oddsYes: markets.redCardYes,
    totalCardsLine: markets.totalCardsOver?.line ?? null,
    totalCardsOverOdds: markets.totalCardsOver?.odds ?? null,
    note: notes.join(" · ") || "ingen tydlig rött-kort-signal",
  };
}

function hockeyLeagueRank(league: string, country: string): number {
  if (/^nhl$/i.test(league)) return 0;
  if (/^shl$/i.test(league)) return 0;
  if (/hockeyallsvenskan|liiga|khl|extraliga|nla|nlb|del\b/i.test(league))
    return 1;
  if (
    /sverige|sweden|finland|usa|canada|kanada|tjeckien|schweiz|switzerland|tjeckiska/i.test(
      country
    ) &&
    /ahl|hockeyettan|mestis|1\.\s*liga|metal ligaen|ice hockey league|alps/i.test(
      league
    )
  )
    return 2;
  if (/sverige|sweden|finland|usa|canada|kanada/i.test(country)) return 2;
  return 3;
}

function buildCandidate(
  event: KambiEvent,
  markets: MatchMarkets
): OddsetCandidate | null {
  const home = event.homeName || event.name.split(" - ")[0] || event.name;
  const away =
    event.awayName || event.name.split(" - ").slice(1).join(" - ") || "";
  const league = event.group || "";
  const country = countryOf(event);

  if (markets.odds15 == null || markets.odds15 <= 1) return null;
  // För öppna spel: undvik nästan avgjorda/live-lika korta Över-odds
  if (markets.odds15 < 1.12) return null;
  // För “mjuka” Ö1,5 (≥1,48) krävs ännu tydligare öppet spel – annars 1-målsmatcher
  if (markets.odds15 > 1.55) return null;

  const lambda = estimateExpectedGoals(
    markets.odds15,
    markets.odds25,
    markets.odds35,
    markets.under15,
    markets.under25,
    markets.odds45
  );
  const p15 = estimateOver15Probability(
    lambda,
    markets.odds15,
    markets.under15
  );
  if (p15 == null || p15 < MIN_OVER15_PROB) return null;

  const openCheck = assessOpenGameForOver15({
    odds15: markets.odds15,
    under15: markets.under15,
    odds25: markets.odds25,
    under25: markets.under25,
    bttsYes: markets.bttsYes,
    bttsNo: markets.bttsNo,
    homeOdds: markets.homeOdds,
    awayOdds: markets.awayOdds,
    drawOdds: markets.drawOdds,
    homeOver05: markets.homeOver05,
    awayOver05: markets.awayOver05,
    homeName: home,
    awayName: away,
    lambda,
    p15,
  });
  if (!openCheck.ok) return null;

  const rivalry = analyzeRivalry(home, away, league);
  const redCard = analyzeRedCard(markets, rivalry);

  const over25ProbPct = Math.round(p15 * 1000) / 10;
  const equalizer = openCheck.equalizer;
  const reasons: string[] = [];
  reasons.push(equalizerReasonLine(equalizer));
  reasons.push(
    `Modell: ${over25ProbPct.toFixed(1).replace(".", ",")}% chans till minst 2 mål`
  );
  if (openCheck.p01Pct != null) {
    reasons.push(
      `lågmålskontroll: P(≤1 mål) ≈ ${openCheck.p01Pct
        .toFixed(0)
        .replace(".", ",")}%`
    );
  }
  if (lambda != null) {
    reasons.push(`förväntade mål ≈ ${lambda.toFixed(2).replace(".", ",")}`);
  }
  const over45Note = over45GoalsNotice(lambda, markets.odds45);
  if (over45Note) reasons.push(over45Note);
  reasons.push(
    `Över 1,5 @ ${markets.odds15.toFixed(2).replace(".", ",")}`
  );
  if (markets.odds25 != null) {
    reasons.push(`Ö2,5 @ ${markets.odds25.toFixed(2).replace(".", ",")}`);
  }
  if (markets.under25 != null) {
    reasons.push(
      `U2,5 @ ${markets.under25.toFixed(2).replace(".", ",")}`
    );
  }
  if (markets.bttsYes != null) {
    reasons.push(
      `BTTS Ja @ ${markets.bttsYes.toFixed(2).replace(".", ",")}`
    );
  }
  for (const g of equalizer.points.slice(0, 2)) {
    if (!reasons.includes(g)) reasons.push(g);
  }
  if (rivalry.level !== "none") reasons.push(rivalry.note);
  if (redCard.level !== "low") reasons.push(`rött kort: ${redCard.note}`);

  // Score: sannolikhet först, sedan liga, öppet-spel, rivalitet/kort
  let score = over25ProbPct * 1.2;
  if (lambda != null) score += Math.min(14, (lambda - 2.0) * 10);
  if (openCheck.p01Pct != null) {
    score += Math.max(0, (28 - openCheck.p01Pct) * 0.6);
  }
  score += equalizer.score * 4;
  score += openCheck.green.length * 2;
  score -= openCheck.red.length * 6;

  const topCountry =
    /england|spanien|spain|italien|italy|tyskland|germany|frankrike|france|nederländerna|netherlands|portugal|sverige|sweden|skottland|scotland/i.test(
      country
    );
  if (
    topCountry &&
    /premier league|la liga|serie a|bundesliga|ligue 1|championship|eredivisie|primeira|allsvenskan|liga portugal/i.test(
      league
    )
  ) {
    score += 6;
  }

  // Liten bonus för derby (underhållning/hets) men inte krav
  if (rivalry.level === "likely") score += 2;
  if (redCard.level === "high") score += 1;

  // Nation: Serie A/Ligue 1 mer lågmål → strängare Ö1,5; Bundesliga/Eredivisie mer mål
  const fbProfile = resolveFootballProfile(league, country);
  score += fbProfile.scoreBoost * 0.35;
  if (fbProfile.drawRate >= 0.28) {
    // Högre kryssandel → Ö1,5 behöver mer stöd
    if (markets.odds15 > 1.38) score -= 4;
    else score += 2;
    reasons.push(`${fbProfile.label}: högre kryssandel – Ö1,5 kräver öppnare odds`);
  } else if (fbProfile.family === "germany" || fbProfile.family === "netherlands") {
    score += 3;
    reasons.push(`${fbProfile.label}: mer målrikt spel – Ö1,5 gynnas`);
  } else if (fbProfile.family === "sweden_fb") {
    reasons.push(fbProfile.note);
  }

  // Preferera rimliga Över 1,5-odds (ca 1,22–1,40) – inte ultrakorta och inte mjuka
  score += Math.max(0, 14 - Math.abs(markets.odds15 - 1.3) * 12);

  // Överodds/värde: modellens p högre än oddsimplicit
  const ov = overMarketValue({
    overOdds: markets.odds15,
    modelProb: p15,
  });
  if (ov.isValue) {
    score += 8;
    if (ov.note) reasons.push(ov.note);
  } else if (ov.edgePct != null && ov.edgePct < -5) {
    score -= 4;
    if (ov.note) reasons.push(ov.note);
  }

  return {
    eventId: event.id,
    home,
    away,
    league,
    country,
    kickoff: event.start,
    sport: "football",
    market: "over_1_5",
    line: 1.5,
    odds: markets.odds15,
    odds15: markets.odds15,
    odds25: markets.odds25,
    odds35: markets.odds35,
    under15: markets.under15,
    over25ProbPct,
    expectedGoals: lambda,
    rivalry,
    redCard,
    equalizer,
    homeOdds: markets.homeOdds,
    awayOdds: markets.awayOdds,
    drawOdds: markets.drawOdds,
    pick1x2: null,
    score,
    reason: reasons.join(". "),
    url: eventUrl(event.id),
  };
}

/**
 * Oddset 1X2 med samma analysram: utjämnarpress, rivalitet, rött kort,
 * mittfält-underdog / säker vinnare 2 @ ca 2,00.
 * Nation/liga styr oddsband och tabelltänk (PL ≠ Allsvenskan, NHL ≠ SHL).
 */
function build1x2Candidate(
  event: KambiEvent,
  markets: MatchMarkets,
  sport: OddsetSport = "football",
  tableCtx?: {
    homeTable?: TableContext | null;
    awayTable?: TableContext | null;
  }
): OddsetCandidate | null {
  const home = event.homeName || event.name.split(" - ")[0] || event.name;
  const away =
    event.awayName || event.name.split(" - ").slice(1).join(" - ") || "";
  const league = event.group || "";
  const country = countryOf(event);
  const profile =
    sport === "hockey"
      ? resolveHockeyProfile(league, country)
      : resolveFootballProfile(league, country);
  const bands = profileOddsBands(profile);

  const o1 = markets.homeOdds;
  const oX = markets.drawOdds;
  const o2 = markets.awayOdds;
  if (o1 == null || oX == null || o2 == null || o1 <= 1 || oX <= 1 || o2 <= 1) {
    return null;
  }

  const equalizer = assessEqualizerPressure({
    homeOdds: o1,
    awayOdds: o2,
    drawOdds: oX,
    bttsYes: markets.bttsYes,
    bttsNo: markets.bttsNo,
    homeOver05: markets.homeOver05,
    awayOver05: markets.awayOver05,
    under25: markets.under25,
    homeName: home,
    awayName: away,
  });

  const rivalry = analyzeRivalry(home, away, league);
  const redCard =
    sport === "hockey"
      ? {
          level: "low" as const,
          probabilityPct: null,
          oddsYes: null,
          totalCardsLine: null,
          totalCardsOverOdds: null,
          note: "rött kort ej relevant i ishockey-1X2",
        }
      : analyzeRedCard(markets, rivalry);

  const favIsHome = o1 <= o2;
  const fav: Oddset1x2Pick = favIsHome ? "1" : "2";
  const dog: Oddset1x2Pick = favIsHome ? "2" : "1";
  const favOdds = favIsHome ? o1 : o2;
  const dogOdds = favIsHome ? o2 : o1;
  const homeTable = tableCtx?.homeTable ?? null;
  const awayTable = tableCtx?.awayTable ?? null;

  let pick: Oddset1x2Pick | null = null;
  let confidence = 0;
  const reasons: string[] = [];
  let kind = "";

  // 1) Säker vinnare: utgång 2 @ ca 2,00 (samma regel som övriga tips)
  // Högparitetsligor (Allsvenskan/MLS): kräva starkare equalizer
  if (
    isSafeWinnerTwoOdds(o2) &&
    equalizer.level !== "weak" &&
    (profile.parity < 0.75 || equalizer.level === "strong")
  ) {
    pick = "2";
    confidence = 78;
    kind = "säker vinnare";
    reasons.push(
      `Säker vinnare 2 @ ${o2.toFixed(2).replace(".", ",")} (band ca 2,00) · ${profile.label}`
    );
  }

  // 2) Mittfält-underdog mot kort favorit (4,xx-mönster)
  // England/Championship/Allsvenskan: mönstret väger tyngre (hög paritet)
  if (
    !pick &&
    isMidUnderdogOdds(dogOdds) &&
    favOdds <= VALUE_ODDS_INSIGHTS.shortFavMax &&
    favOdds >= 1.4
  ) {
    pick = dog;
    confidence = 70 + Math.round(profile.parity * 6);
    kind = "mittfält-underdog";
    reasons.push(
      `Mittfält-underdog ${dog} @ ${dogOdds
        .toFixed(2)
        .replace(".", ",")} mot favorit ${fav} @ ${favOdds
        .toFixed(2)
        .replace(".", ",")} · ${profile.label}`
    );
  }

  // 3) Tydlig favorit med utjämnarpress – oddsband per nation
  const favNeedsEqualizer =
    sport === "hockey" ? equalizer.level !== "weak" : equalizer.okForOver15;
  if (
    !pick &&
    favOdds >= bands.favMin &&
    favOdds <= bands.favMax &&
    favNeedsEqualizer &&
    equalizer.level !== "weak"
  ) {
    pick = fav;
    confidence = equalizer.level === "strong" ? 76 : 70;
    kind = "favorit + utjämnarpress";
    reasons.push(
      `Favorit ${fav} @ ${favOdds
        .toFixed(2)
        .replace(".", ",")} med ${equalizer.level} utjämnarpress · ${profile.label}-band`
    );
  }

  // 4) Kryss – nation styr X-band (Serie A/Italien bredare än Eredivisie)
  const closeTable =
    homeTable?.rankGapToOpponent != null && homeTable.rankGapToOpponent <= 2;
  const comfortX =
    homeTable?.comfort === "comfortable" ||
    awayTable?.comfort === "comfortable";
  if (
    !pick &&
    oX <= bands.xMax &&
    oX >= bands.xMin &&
    (equalizer.level === "weak" ||
      closeTable ||
      comfortX ||
      (markets.under25 != null && markets.under25 <= 1.8) ||
      (sport === "hockey" && favOdds >= bands.favMin && favOdds <= bands.favMax) ||
      profile.drawRate >= 0.28)
  ) {
    pick = "X";
    confidence = 64 + Math.round(profile.drawRate * 20);
    kind = "kryss / stängt läge";
    reasons.push(
      `Kryss X @ ${oX.toFixed(2).replace(".", ",")} · ${profile.label} (typisk kryssandel ~${Math.round(profile.drawRate * 100)}%)`
    );
    if (closeTable) reasons.push("jämna tabellplaceringar lyfter X");
    if (comfortX) reasons.push("tabellkomfort kan öka kryssrisk");
  }

  // 5) Hockey fallback: tydlig favorit utan stark equalizer-data
  if (
    !pick &&
    sport === "hockey" &&
    favOdds >= bands.favMin &&
    favOdds <= Math.min(bands.favMax, 1.9) &&
    oX >= bands.xMin
  ) {
    pick = fav;
    confidence = 64;
    kind = "hockey-favorit";
    reasons.push(
      `Hockey-favorit ${fav} @ ${favOdds
        .toFixed(2)
        .replace(".", ",")} · ${profile.label} (regulation 1X2)`
    );
  }

  // 6) Tabellstyrd favorit när odds saknar equalizer men gap är stort
  if (
    !pick &&
    sport === "football" &&
    homeTable?.rank != null &&
    awayTable?.rank != null &&
    favOdds >= bands.favMin &&
    favOdds <= bands.favMax
  ) {
    const favRank = favIsHome ? homeTable.rank : awayTable.rank;
    const dogRank = favIsHome ? awayTable.rank : homeTable.rank;
    if (
      favRank != null &&
      dogRank != null &&
      dogRank - favRank >= 5 &&
      homeTable.rankGapToOpponent != null &&
      homeTable.rankGapToOpponent >= 5
    ) {
      pick = fav;
      confidence = 67;
      kind = "tabellfavorit";
      reasons.push(
        `Tabellfavorit ${fav} (${favRank}:a vs ${dogRank}:a) · ${profile.label} – odds ${favOdds
          .toFixed(2)
          .replace(".", ",")}`
      );
    }
  }

  if (!pick) return null;

  // Undvik ultrakorta / longshots – max per ligaprofil
  const pickOdds = pick === "1" ? o1 : pick === "2" ? o2 : oX;
  if (pickOdds < 1.28 || pickOdds > bands.pickMax) return null;

  // Straffa ultrakort favorit i högparitetsligor
  const shortPen = shortFavouritePenalty(favOdds, profile);
  if (pick === fav && shortPen > 4) {
    confidence = Math.max(55, confidence - Math.round(shortPen / 2));
    reasons.push(
      `${profile.label}: favorit @ ${favOdds
        .toFixed(2)
        .replace(".", ",")} kortare än typiskt – sänkt konfidens`
    );
  }

  // Lågt-block-/skrällfälla: ultrakort hemmfavorit när bortlaget jagar poäng
  // (Madrid 1–2 Alavés: 74% boll, 24 skott, två försvarsmissar + rött sent)
  let lowBlockTrapCut = 0;
  const lowBlockTrap =
    sport === "football" &&
    pick === fav &&
    favIsHome &&
    favOdds < 1.4 &&
    (awayTable?.comfort === "fighting" ||
      awayTable?.comfort === "mid" ||
      (homeTable?.rankGapToOpponent != null &&
        homeTable.rankGapToOpponent >= 6));
  if (lowBlockTrap) {
    lowBlockTrapCut =
      profile.family === "spain" || profile.family === "italy" ? 14 : 8;
    confidence = Math.max(52, confidence - 10);
    reasons.push(
      `Skrällrisk/lågt block: ultrakort ${fav} @ ${favOdds
        .toFixed(2)
        .replace(".", ",")} mot poängjagande bortasida – dominans ≠ seger`
    );
    // Hellre inte tippa ultrakort 1 i La Liga/Serie A-fällan
    if (
      (profile.family === "spain" || profile.family === "italy") &&
      favOdds < 1.32
    ) {
      return null;
    }
  }

  reasons.unshift(profile.note);
  if (sport === "hockey") {
    reasons.unshift("Ishockey · 1X2 ordinarie tid (X efter 60 min)");
  } else {
    reasons.unshift(equalizerReasonLine(equalizer));
  }
  reasons.push(`1X2 ${pick} @ ${pickOdds.toFixed(2).replace(".", ",")}`);
  reasons.push(`1 @ ${o1.toFixed(2).replace(".", ",")} · X @ ${oX
    .toFixed(2)
    .replace(".", ",")} · 2 @ ${o2.toFixed(2).replace(".", ",")}`);
  for (const p of equalizer.points.slice(0, 2)) {
    if (!reasons.includes(p)) reasons.push(p);
  }
  if (homeTable?.note && homeTable.note !== "ingen tabelldata") {
    reasons.push(`Hemma: ${homeTable.note}`);
  }
  if (awayTable?.note && awayTable.note !== "ingen tabelldata") {
    reasons.push(`Borta: ${awayTable.note}`);
  }
  if (rivalry.level !== "none") reasons.push(rivalry.note);
  if (sport !== "hockey" && redCard.level !== "low") {
    reasons.push(`rött kort: ${redCard.note}`);
  }

  let score = confidence * 1.15 + equalizer.score * (sport === "hockey" ? 2 : 3);
  score += profile.scoreBoost;
  if (kind === "säker vinnare") score += 10;
  if (kind === "mittfält-underdog") score += 10 + Math.round(profile.parity * 4);
  if (kind === "favorit + utjämnarpress") score += 6;
  if (kind === "hockey-favorit") score += 4;
  if (kind === "tabellfavorit") score += 5;
  if (kind === "kryss / stängt läge") score += Math.round(profile.drawRate * 12);
  if (equalizer.level === "strong" && pick !== "X") score += 4;
  if (equalizer.warnings.length) score -= equalizer.warnings.length * 5;
  score -= shortPen * 0.35;
  score -= lowBlockTrapCut;

  if (sport === "hockey") {
    const hr = hockeyLeagueRank(league, country);
    score += Math.max(0, 6 - hr * 3);
  }

  // xG från målstege som extrakontext (samma data som Ö1,5)
  const lambda = estimateExpectedGoals(
    markets.odds15,
    markets.odds25,
    markets.odds35,
    markets.under15,
    markets.under25,
    markets.odds45
  );
  if (lambda != null) {
    reasons.push(`förväntade mål ≈ ${lambda.toFixed(2).replace(".", ",")}`);
  }
  if (sport !== "hockey") {
    const over45Note = over45GoalsNotice(lambda, markets.odds45);
    if (over45Note) reasons.push(over45Note);
  }

  return {
    eventId: event.id,
    home,
    away,
    league,
    country,
    kickoff: event.start,
    sport,
    market: "1x2",
    line: null,
    pick1x2: pick,
    odds: pickOdds,
    odds15: markets.odds15,
    odds25: markets.odds25,
    odds35: markets.odds35,
    under15: markets.under15,
    homeOdds: o1,
    awayOdds: o2,
    drawOdds: oX,
    over25ProbPct: confidence,
    expectedGoals: lambda,
    rivalry,
    redCard,
    equalizer,
    score,
    reason: reasons.join(". "),
    url: eventUrl(event.id),
  };
}

/** Oddset: Rött kort Ja – värde + rivalitet. */
function buildRedCardCandidate(
  event: KambiEvent,
  markets: MatchMarkets
): OddsetCandidate | null {
  if (markets.redCardYes == null || markets.redCardYes <= 1) return null;
  // Undvik ultrakorta (nästan given) och hopplösa longshots
  if (markets.redCardYes < 2.4 || markets.redCardYes > 7.5) return null;

  const home = event.homeName || event.name.split(" - ")[0] || event.name;
  const away =
    event.awayName || event.name.split(" - ").slice(1).join(" - ") || "";
  const league = event.group || "";
  const country = countryOf(event);
  const rivalry = analyzeRivalry(home, away, league);
  const redCard = analyzeRedCard(markets, rivalry);
  if (redCard.level === "low" && rivalry.level === "none") return null;
  if (redCard.probabilityPct != null && redCard.probabilityPct < 18) return null;

  const implied =
    markets.redCardNo != null && markets.redCardNo > 1
      ? (1 / markets.redCardYes) /
        (1 / markets.redCardYes + 1 / markets.redCardNo)
      : Math.min(0.55, 1 / markets.redCardYes);
  const confidence = Math.round(implied * 1000) / 10;

  const reasons: string[] = [];
  reasons.push(
    `Rött kort Ja @ ${markets.redCardYes.toFixed(2).replace(".", ",")} (~${confidence.toFixed(0).replace(".", ",")}%)`
  );
  if (markets.redCardNo != null) {
    reasons.push(
      `Nej @ ${markets.redCardNo.toFixed(2).replace(".", ",")}`
    );
  }
  if (rivalry.level !== "none") reasons.push(rivalry.note);
  if (redCard.note) reasons.push(redCard.note);
  if (markets.totalCardsOver) {
    reasons.push(
      `Antal kort Över ${markets.totalCardsOver.line.toFixed(1).replace(".", ",")} @ ${markets.totalCardsOver.odds.toFixed(2).replace(".", ",")} – fysisk match`
    );
  }

  let score = confidence * 1.1;
  if (rivalry.level === "likely") score += 14;
  else if (rivalry.level === "possible") score += 7;
  if (redCard.level === "high") score += 10;
  else if (redCard.level === "medium") score += 5;
  // Preferera odds ca 3,0–5,5
  score += Math.max(0, 12 - Math.abs(markets.redCardYes - 4.2) * 4);
  if (
    /premier league|la liga|serie a|bundesliga|ligue 1|championship|eredivisie|primeira|allsvenskan/i.test(
      league
    )
  ) {
    score += 4;
  }

  return {
    eventId: event.id,
    home,
    away,
    league,
    country,
    kickoff: event.start,
    sport: "football",
    market: "red_card",
    line: null,
    pick1x2: null,
    odds: markets.redCardYes,
    odds15: markets.odds15,
    odds25: markets.odds25,
    odds35: markets.odds35,
    under15: markets.under15,
    homeOdds: markets.homeOdds,
    awayOdds: markets.awayOdds,
    drawOdds: markets.drawOdds,
    over25ProbPct: confidence,
    expectedGoals: null,
    rivalry,
    redCard,
    score,
    reason: reasons.join(". "),
    url: eventUrl(event.id),
  };
}

/**
 * Oddset: Antal kort Över (gula dominerar marknaden).
 * Tippar Över huvudlinje ca 3,5–5,5.
 */
function buildYellowCardsCandidate(
  event: KambiEvent,
  markets: MatchMarkets
): OddsetCandidate | null {
  const over = markets.totalCardsOver;
  if (!over || over.odds <= 1) return null;
  if (over.line < 2.5 || over.line > 6.5) return null;
  if (over.odds < 1.45 || over.odds > 2.45) return null;

  const home = event.homeName || event.name.split(" - ")[0] || event.name;
  const away =
    event.awayName || event.name.split(" - ").slice(1).join(" - ") || "";
  const league = event.group || "";
  const country = countryOf(event);
  const rivalry = analyzeRivalry(home, away, league);
  const redCard = analyzeRedCard(markets, rivalry);

  let implied: number | null = null;
  if (
    markets.totalCardsUnder &&
    markets.totalCardsUnder.line === over.line &&
    markets.totalCardsUnder.odds > 1
  ) {
    const a = 1 / over.odds;
    const b = 1 / markets.totalCardsUnder.odds;
    implied = a / (a + b);
  } else {
    implied = Math.min(0.72, (1 / over.odds) * 1.04);
  }
  const confidence = Math.round(implied * 1000) / 10;
  if (confidence < 48) return null;

  const reasons: string[] = [];
  reasons.push(
    `Antal kort (gula) Över ${over.line.toFixed(1).replace(".", ",")} @ ${over.odds.toFixed(2).replace(".", ",")} (~${confidence.toFixed(0)}%)`
  );
  if (markets.totalCardsUnder && markets.totalCardsUnder.line === over.line) {
    reasons.push(
      `Under @ ${markets.totalCardsUnder.odds.toFixed(2).replace(".", ",")}`
    );
  }
  if (rivalry.level !== "none") {
    reasons.push(`${rivalry.note} – fler bokningar`);
  }
  if (redCard.level !== "low") {
    reasons.push(`hets/rött kort: ${redCard.note}`);
  }
  reasons.push("Oddset Antal kort = gula (+röda); tippar målrik kortmatch");

  let score = confidence * 1.15;
  if (rivalry.level === "likely") score += 12;
  else if (rivalry.level === "possible") score += 6;
  if (redCard.level === "high") score += 8;
  else if (redCard.level === "medium") score += 4;
  // Preferera linje nära 4 och odds ca 1,70–1,95
  score += Math.max(0, 10 - Math.abs(over.line - 4) * 5);
  score += Math.max(0, 10 - Math.abs(over.odds - 1.8) * 14);
  if (
    /premier league|la liga|serie a|bundesliga|ligue 1|championship|eredivisie|primeira|allsvenskan/i.test(
      league
    )
  ) {
    score += 5;
  }

  return {
    eventId: event.id,
    home,
    away,
    league,
    country,
    kickoff: event.start,
    sport: "football",
    market: "yellow_cards",
    line: over.line,
    pick1x2: null,
    odds: over.odds,
    odds15: markets.odds15,
    odds25: markets.odds25,
    odds35: markets.odds35,
    under15: markets.under15,
    homeOdds: markets.homeOdds,
    awayOdds: markets.awayOdds,
    drawOdds: markets.drawOdds,
    over25ProbPct: confidence,
    expectedGoals: null,
    rivalry,
    redCard,
    score,
    reason: reasons.join(". "),
    url: eventUrl(event.id),
  };
}

/**
 * Oddset: Antal hörnor Över (matchnivå).
 * Tippar Över huvudlinje ca 8,5–12,5.
 */
function buildCornersCandidate(
  event: KambiEvent,
  markets: MatchMarkets
): OddsetCandidate | null {
  const over = markets.totalCornersOver;
  if (!over || over.odds <= 1) return null;
  if (over.line < 7.5 || over.line > 13.5) return null;
  if (over.odds < 1.5 || over.odds > 2.35) return null;

  const home = event.homeName || event.name.split(" - ")[0] || event.name;
  const away =
    event.awayName || event.name.split(" - ").slice(1).join(" - ") || "";
  const league = event.group || "";
  const country = countryOf(event);
  const rivalry = analyzeRivalry(home, away, league);
  const redCard = analyzeRedCard(markets, rivalry);

  let implied: number | null = null;
  if (
    markets.totalCornersUnder &&
    markets.totalCornersUnder.line === over.line &&
    markets.totalCornersUnder.odds > 1
  ) {
    const a = 1 / over.odds;
    const b = 1 / markets.totalCornersUnder.odds;
    implied = a / (a + b);
  } else {
    implied = Math.min(0.7, (1 / over.odds) * 1.03);
  }
  const confidence = Math.round(implied * 1000) / 10;
  if (confidence < 48) return null;

  const reasons: string[] = [];
  reasons.push(
    `Antal hörnor Över ${over.line.toFixed(1).replace(".", ",")} @ ${over.odds.toFixed(2).replace(".", ",")} (~${confidence.toFixed(0)}%)`
  );
  if (
    markets.totalCornersUnder &&
    markets.totalCornersUnder.line === over.line
  ) {
    reasons.push(
      `Under @ ${markets.totalCornersUnder.odds.toFixed(2).replace(".", ",")}`
    );
  }
  if (
    markets.mostCornersHome != null ||
    markets.mostCornersAway != null
  ) {
    reasons.push(
      `Flest hörnor 1/X/2 ${fmtOddSv(markets.mostCornersHome)}/${fmtOddSv(markets.mostCornersDraw)}/${fmtOddSv(markets.mostCornersAway)}`
    );
  }
  if (markets.odds25 != null && markets.odds25 <= 1.85) {
    reasons.push("Öppen målbild → fler hörnor från tryck");
  }
  if (rivalry.level !== "none") {
    reasons.push(`${rivalry.note} – tempo/hörnor`);
  }

  let score = confidence * 1.12;
  if (markets.odds25 != null && markets.odds25 <= 1.75) score += 6;
  if (markets.odds25 != null && markets.odds25 <= 1.9) score += 3;
  // Preferera linje nära 10 och odds ca 1,70–1,95
  score += Math.max(0, 10 - Math.abs(over.line - 10) * 3);
  score += Math.max(0, 10 - Math.abs(over.odds - 1.8) * 14);
  if (
    /premier league|la liga|serie a|bundesliga|ligue 1|championship|eredivisie|primeira|allsvenskan/i.test(
      league
    )
  ) {
    score += 5;
  }

  return {
    eventId: event.id,
    home,
    away,
    league,
    country,
    kickoff: event.start,
    sport: "football",
    market: "corners",
    line: over.line,
    pick1x2: null,
    odds: over.odds,
    odds15: markets.odds15,
    odds25: markets.odds25,
    odds35: markets.odds35,
    under15: markets.under15,
    homeOdds: markets.homeOdds,
    awayOdds: markets.awayOdds,
    drawOdds: markets.drawOdds,
    over25ProbPct: confidence,
    expectedGoals: null,
    rivalry,
    redCard,
    score,
    reason: reasons.join(". "),
    url: eventUrl(event.id),
  };
}

function emptyMatchMarkets(): MatchMarkets {
  return {
    odds15: null,
    odds25: null,
    odds35: null,
    odds45: null,
    under15: null,
    under25: null,
    bttsYes: null,
    bttsNo: null,
    homeOdds: null,
    awayOdds: null,
    drawOdds: null,
    homeOver05: null,
    awayOver05: null,
    redCardYes: null,
    redCardNo: null,
    totalCardsOver: null,
    totalCardsUnder: null,
    totalCornersOver: null,
    totalCornersUnder: null,
    mostCornersHome: null,
    mostCornersDraw: null,
    mostCornersAway: null,
    fhGoalsOver: null,
    fhGoalsUnder: null,
    fhRedCardYes: null,
    fhRedCardNo: null,
    fhCardsOver: null,
    fhCardsUnder: null,
    fhCornersOver: null,
    fhCornersUnder: null,
  };
}

function baseFootballMeta(event: KambiEvent, markets: MatchMarkets) {
  const home = event.homeName || event.name.split(" - ")[0] || event.name;
  const away =
    event.awayName || event.name.split(" - ").slice(1).join(" - ") || "";
  const league = event.group || "";
  const country = countryOf(event);
  const rivalry = analyzeRivalry(home, away, league);
  const redCard = analyzeRedCard(markets, rivalry);
  return { home, away, league, country, rivalry, redCard };
}

function impliedOverConfidence(
  over: { line: number; odds: number },
  under: { line: number; odds: number } | null
): number {
  if (under && under.line === over.line && under.odds > 1) {
    const a = 1 / over.odds;
    const b = 1 / under.odds;
    return Math.round((a / (a + b)) * 1000) / 10;
  }
  return Math.round(Math.min(0.72, (1 / over.odds) * 1.03) * 1000) / 10;
}

/** Oddset: mål i 1:a halvlek Över (0,5 / 1,5). */
function buildFhGoalsCandidate(
  event: KambiEvent,
  markets: MatchMarkets
): OddsetCandidate | null {
  const over = markets.fhGoalsOver;
  if (!over || over.odds <= 1) return null;
  if (over.line !== 0.5 && over.line !== 1.5) return null;
  if (over.odds < 1.35 || over.odds > 2.55) return null;
  const conf = impliedOverConfidence(over, markets.fhGoalsUnder);
  if (conf < 48) return null;
  const meta = baseFootballMeta(event, markets);
  const reasons = [
    `1:a halvlek mål Över ${String(over.line).replace(".", ",")} @ ${over.odds.toFixed(2).replace(".", ",")} (~${conf.toFixed(0)}%)`,
  ];
  if (markets.fhGoalsUnder && markets.fhGoalsUnder.line === over.line) {
    reasons.push(
      `Under @ ${markets.fhGoalsUnder.odds.toFixed(2).replace(".", ",")}`
    );
  }
  if (markets.odds15 != null && markets.odds15 <= 1.45) {
    reasons.push("Stark helmatch-Ö1,5 → oftare tidiga mål");
  }
  let score = conf * 1.1;
  score += Math.max(0, 10 - Math.abs(over.odds - 1.75) * 12);
  if (over.line === 0.5) score += 3;
  return {
    eventId: event.id,
    ...meta,
    kickoff: event.start,
    sport: "football",
    market: "fh_goals",
    line: over.line,
    pick1x2: null,
    odds: over.odds,
    odds15: markets.odds15,
    odds25: markets.odds25,
    odds35: markets.odds35,
    under15: markets.under15,
    homeOdds: markets.homeOdds,
    awayOdds: markets.awayOdds,
    drawOdds: markets.drawOdds,
    over25ProbPct: conf,
    expectedGoals: null,
    score,
    reason: reasons.join(". "),
    url: eventUrl(event.id),
  };
}

/** Oddset: rött kort i 1:a halvlek · Ja. */
function buildFhRedCardCandidate(
  event: KambiEvent,
  markets: MatchMarkets
): OddsetCandidate | null {
  if (markets.fhRedCardYes == null || markets.fhRedCardYes <= 1) return null;
  if (markets.fhRedCardYes < 4.5 || markets.fhRedCardYes > 16) return null;
  const meta = baseFootballMeta(event, markets);
  if (meta.rivalry.level === "none" && meta.redCard.level === "low") return null;
  const implied =
    markets.fhRedCardNo != null && markets.fhRedCardNo > 1
      ? (1 / markets.fhRedCardYes) /
        (1 / markets.fhRedCardYes + 1 / markets.fhRedCardNo)
      : Math.min(0.35, 1 / markets.fhRedCardYes);
  const conf = Math.round(implied * 1000) / 10;
  if (conf < 8) return null;
  const reasons = [
    `1:a halvlek rött kort Ja @ ${markets.fhRedCardYes.toFixed(2).replace(".", ",")} (~${conf.toFixed(0)}%)`,
  ];
  if (meta.rivalry.level !== "none") reasons.push(meta.rivalry.note);
  let score = conf * 1.2;
  if (meta.rivalry.level === "likely") score += 12;
  else if (meta.rivalry.level === "possible") score += 6;
  if (meta.redCard.level === "high") score += 8;
  return {
    eventId: event.id,
    ...meta,
    kickoff: event.start,
    sport: "football",
    market: "fh_red_card",
    line: null,
    pick1x2: null,
    odds: markets.fhRedCardYes,
    odds15: markets.odds15,
    odds25: markets.odds25,
    odds35: markets.odds35,
    under15: markets.under15,
    homeOdds: markets.homeOdds,
    awayOdds: markets.awayOdds,
    drawOdds: markets.drawOdds,
    over25ProbPct: conf,
    expectedGoals: null,
    score,
    reason: reasons.join(". "),
    url: eventUrl(event.id),
  };
}

/** Oddset: antal kort i 1:a halvlek Över. */
function buildFhYellowCardsCandidate(
  event: KambiEvent,
  markets: MatchMarkets
): OddsetCandidate | null {
  const over = markets.fhCardsOver;
  if (!over || over.odds <= 1) return null;
  if (over.line < 0.5 || over.line > 3.5) return null;
  if (over.odds < 1.4 || over.odds > 2.5) return null;
  const conf = impliedOverConfidence(over, markets.fhCardsUnder);
  if (conf < 48) return null;
  const meta = baseFootballMeta(event, markets);
  const reasons = [
    `1:a halvlek antal kort Över ${String(over.line).replace(".", ",")} @ ${over.odds.toFixed(2).replace(".", ",")} (~${conf.toFixed(0)}%)`,
  ];
  if (meta.rivalry.level !== "none") {
    reasons.push(`${meta.rivalry.note} – fler tidiga bokningar`);
  }
  let score = conf * 1.12;
  if (meta.rivalry.level === "likely") score += 10;
  score += Math.max(0, 8 - Math.abs(over.line - 1.5) * 4);
  return {
    eventId: event.id,
    ...meta,
    kickoff: event.start,
    sport: "football",
    market: "fh_yellow_cards",
    line: over.line,
    pick1x2: null,
    odds: over.odds,
    odds15: markets.odds15,
    odds25: markets.odds25,
    odds35: markets.odds35,
    under15: markets.under15,
    homeOdds: markets.homeOdds,
    awayOdds: markets.awayOdds,
    drawOdds: markets.drawOdds,
    over25ProbPct: conf,
    expectedGoals: null,
    score,
    reason: reasons.join(". "),
    url: eventUrl(event.id),
  };
}

/** Oddset: antal hörnor i 1:a halvlek Över. */
function buildFhCornersCandidate(
  event: KambiEvent,
  markets: MatchMarkets
): OddsetCandidate | null {
  const over = markets.fhCornersOver;
  if (!over || over.odds <= 1) return null;
  if (over.line < 2.5 || over.line > 7.5) return null;
  if (over.odds < 1.45 || over.odds > 2.4) return null;
  const conf = impliedOverConfidence(over, markets.fhCornersUnder);
  if (conf < 48) return null;
  const meta = baseFootballMeta(event, markets);
  const reasons = [
    `1:a halvlek hörnor Över ${String(over.line).replace(".", ",")} @ ${over.odds.toFixed(2).replace(".", ",")} (~${conf.toFixed(0)}%)`,
  ];
  if (markets.odds25 != null && markets.odds25 <= 1.85) {
    reasons.push("Öppen helmatch → ofta fler tidiga hörnor");
  }
  let score = conf * 1.1;
  score += Math.max(0, 8 - Math.abs(over.line - 4.5) * 3);
  score += Math.max(0, 8 - Math.abs(over.odds - 1.8) * 12);
  return {
    eventId: event.id,
    ...meta,
    kickoff: event.start,
    sport: "football",
    market: "fh_corners",
    line: over.line,
    pick1x2: null,
    odds: over.odds,
    odds15: markets.odds15,
    odds25: markets.odds25,
    odds35: markets.odds35,
    under15: markets.under15,
    homeOdds: markets.homeOdds,
    awayOdds: markets.awayOdds,
    drawOdds: markets.drawOdds,
    over25ProbPct: conf,
    expectedGoals: null,
    score,
    reason: reasons.join(". "),
    url: eventUrl(event.id),
  };
}

async function fetchMarketsForEvents(
  events: KambiEvent[]
): Promise<Map<number, MatchMarkets>> {
  const map = new Map<number, MatchMarkets>();
  const concurrency = 6;
  for (let i = 0; i < events.length; i += concurrency) {
    const slice = events.slice(i, i + concurrency);
    await Promise.all(
      slice.map(async (ev) => {
        try {
          const data = (await kambiFetch(
            `/betoffer/event/${ev.id}.json?lang=sv_SE&market=SE`
          )) as { betOffers?: KambiBetOffer[] };
          const home =
            ev.homeName || ev.name.split(" - ")[0] || ev.name;
          const away =
            ev.awayName ||
            ev.name.split(" - ").slice(1).join(" - ") ||
            "";
          map.set(
            ev.id,
            extractMarkets(data.betOffers || [], home, away)
          );
        } catch {
          map.set(ev.id, emptyMatchMarkets());
        }
      })
    );
  }
  return map;
}

function fmtOddSv(n: number | null | undefined): string {
  if (n == null || !(n > 1)) return "–";
  return n.toFixed(2).replace(".", ",");
}

function buildMatchAssessment(
  event: KambiEvent,
  markets: MatchMarkets,
  tipMarkets: OddsetMatchAssessment["tipMarkets"] = []
): OddsetMatchAssessment {
  const home = event.homeName || event.name.split(" - ")[0] || event.name;
  const away =
    event.awayName || event.name.split(" - ").slice(1).join(" - ") || "";
  const league = event.group || "";
  const country = countryOf(event);
  const rivalry = analyzeRivalry(home, away, league);
  const redCard = analyzeRedCard(markets, rivalry);
  const lambda = estimateExpectedGoals(
    markets.odds15,
    markets.odds25,
    markets.odds35,
    markets.under15,
    markets.under25,
    markets.odds45
  );
  const p15 = estimateOver15Probability(
    lambda,
    markets.odds15,
    markets.under15
  );
  const over15ProbPct =
    p15 != null ? Math.round(p15 * 1000) / 10 : null;

  const goalParts: string[] = [];
  if (over15ProbPct != null) {
    goalParts.push(
      `P(≥2 mål)≈${String(over15ProbPct).replace(".", ",")}%`
    );
  }
  if (lambda != null) {
    goalParts.push(`xG≈${lambda.toFixed(2).replace(".", ",")}`);
  }
  if (markets.odds15 != null) {
    goalParts.push(`Ö1,5 @ ${fmtOddSv(markets.odds15)}`);
  }
  if (markets.odds25 != null) {
    goalParts.push(`Ö2,5 @ ${fmtOddSv(markets.odds25)}`);
  }
  if (markets.bttsYes != null) {
    goalParts.push(`BTTS Ja @ ${fmtOddSv(markets.bttsYes)}`);
  }

  let cardsOverProbPct: number | null = null;
  if (
    markets.totalCardsOver &&
    markets.totalCardsOver.odds > 1 &&
    markets.totalCardsUnder &&
    markets.totalCardsUnder.line === markets.totalCardsOver.line &&
    markets.totalCardsUnder.odds > 1
  ) {
    const a = 1 / markets.totalCardsOver.odds;
    const b = 1 / markets.totalCardsUnder.odds;
    cardsOverProbPct = Math.round((100 * a) / (a + b));
  } else if (markets.totalCardsOver && markets.totalCardsOver.odds > 1) {
    cardsOverProbPct = Math.round(
      Math.min(88, (100 / markets.totalCardsOver.odds) * 1.03)
    );
  }

  const cardParts: string[] = [];
  if (markets.totalCardsOver) {
    cardParts.push(
      `Gula/kort linje ${String(markets.totalCardsOver.line).replace(".", ",")} · Över @ ${fmtOddSv(markets.totalCardsOver.odds)}`
    );
  }
  if (markets.totalCardsUnder && markets.totalCardsOver) {
    cardParts.push(
      `Under @ ${fmtOddSv(markets.totalCardsUnder.odds)}`
    );
  }
  if (cardsOverProbPct != null) {
    cardParts.push(`P(över)≈${cardsOverProbPct}%`);
  }

  let cornersOverProbPct: number | null = null;
  if (
    markets.totalCornersOver &&
    markets.totalCornersUnder &&
    markets.totalCornersUnder.line === markets.totalCornersOver.line &&
    markets.totalCornersOver.odds > 1 &&
    markets.totalCornersUnder.odds > 1
  ) {
    const a = 1 / markets.totalCornersOver.odds;
    const b = 1 / markets.totalCornersUnder.odds;
    cornersOverProbPct = Math.round((100 * a) / (a + b));
  } else if (markets.totalCornersOver && markets.totalCornersOver.odds > 1) {
    cornersOverProbPct = Math.round(
      Math.min(85, (100 / markets.totalCornersOver.odds) * 1.03)
    );
  }

  const cornerParts: string[] = [];
  if (markets.totalCornersOver) {
    cornerParts.push(
      `Hörnor linje ${String(markets.totalCornersOver.line).replace(".", ",")} · Över @ ${fmtOddSv(markets.totalCornersOver.odds)}`
    );
  }
  if (markets.totalCornersUnder && markets.totalCornersOver) {
    cornerParts.push(`Under @ ${fmtOddSv(markets.totalCornersUnder.odds)}`);
  }
  if (cornersOverProbPct != null) {
    cornerParts.push(`P(över)≈${cornersOverProbPct}%`);
  }
  if (markets.mostCornersHome != null) {
    cornerParts.push(
      `flest 1/X/2 ${fmtOddSv(markets.mostCornersHome)}/${fmtOddSv(markets.mostCornersDraw)}/${fmtOddSv(markets.mostCornersAway)}`
    );
  }

  const highlights: string[] = [];
  if (over15ProbPct != null && over15ProbPct >= 70) {
    highlights.push("Stark Ö1,5-bild");
  }
  if (lambda != null && lambda >= 3.2) {
    highlights.push("Hög målförväntan");
  }
  if (redCard.level === "high") highlights.push("Hög rött-kort-risk");
  else if (redCard.level === "medium") highlights.push("Medel rött-kort-risk");
  if (
    markets.totalCardsOver &&
    markets.totalCardsOver.line >= 4 &&
    markets.totalCardsOver.odds <= 1.85
  ) {
    highlights.push(
      `Många gula kort (Ö${String(markets.totalCardsOver.line).replace(".", ",")})`
    );
  } else if (markets.totalCardsOver && cardsOverProbPct != null && cardsOverProbPct >= 58) {
    highlights.push(
      `Gula kort Ö${String(markets.totalCardsOver.line).replace(".", ",")} (~${cardsOverProbPct}%)`
    );
  }
  if (
    markets.totalCornersOver &&
    markets.totalCornersOver.odds <= 1.75 &&
    markets.totalCornersOver.line >= 9
  ) {
    highlights.push(
      `Öppet hörnspel Ö${String(markets.totalCornersOver.line).replace(".", ",")}`
    );
  } else if (
    markets.totalCornersOver &&
    cornersOverProbPct != null &&
    cornersOverProbPct >= 56
  ) {
    highlights.push(
      `Hörnor Ö${String(markets.totalCornersOver.line).replace(".", ",")} (~${cornersOverProbPct}%)`
    );
  }
  const fhGoalsProb =
    markets.fhGoalsOver != null
      ? impliedOverConfidence(markets.fhGoalsOver, markets.fhGoalsUnder)
      : null;
  const fhCardsProb =
    markets.fhCardsOver != null
      ? impliedOverConfidence(markets.fhCardsOver, markets.fhCardsUnder)
      : null;
  const fhCornersProb =
    markets.fhCornersOver != null
      ? impliedOverConfidence(markets.fhCornersOver, markets.fhCornersUnder)
      : null;
  const fhParts: string[] = [];
  if (markets.fhGoalsOver) {
    fhParts.push(
      `mål Ö${String(markets.fhGoalsOver.line).replace(".", ",")} @ ${fmtOddSv(markets.fhGoalsOver.odds)}`
    );
  }
  if (markets.fhCardsOver) {
    fhParts.push(
      `kort Ö${String(markets.fhCardsOver.line).replace(".", ",")} @ ${fmtOddSv(markets.fhCardsOver.odds)}`
    );
  }
  if (markets.fhCornersOver) {
    fhParts.push(
      `hörnor Ö${String(markets.fhCornersOver.line).replace(".", ",")} @ ${fmtOddSv(markets.fhCornersOver.odds)}`
    );
  }
  if (markets.fhRedCardYes != null) {
    fhParts.push(`rött Ja @ ${fmtOddSv(markets.fhRedCardYes)}`);
  }
  if (markets.fhGoalsOver && fhGoalsProb != null && fhGoalsProb >= 58) {
    highlights.push(
      `1H mål Ö${String(markets.fhGoalsOver.line).replace(".", ",")} (~${fhGoalsProb}%)`
    );
  }
  if (markets.fhCornersOver && fhCornersProb != null && fhCornersProb >= 56) {
    highlights.push(
      `1H hörnor Ö${String(markets.fhCornersOver.line).replace(".", ",")}`
    );
  }
  if (markets.fhCardsOver && fhCardsProb != null && fhCardsProb >= 56) {
    highlights.push(
      `1H kort Ö${String(markets.fhCardsOver.line).replace(".", ",")}`
    );
  }

  if (rivalry.level !== "none") highlights.push(rivalry.note);
  if (tipMarkets.length) {
    highlights.push(
      `I tipplista: ${tipMarkets
        .map((m) =>
          m === "over_1_5"
            ? "Ö1,5"
            : m === "1x2"
              ? "1X2"
              : m === "red_card"
                ? "Rött"
                : m === "corners"
                  ? "Hörnor"
                  : m === "fh_goals"
                    ? "1H mål"
                    : m === "fh_red_card"
                      ? "1H rött"
                      : m === "fh_yellow_cards"
                        ? "1H kort"
                        : m === "fh_corners"
                          ? "1H hörnor"
                          : "Gula kort"
        )
        .join(", ")}`
    );
  }

  return {
    eventId: event.id,
    home,
    away,
    league,
    country,
    kickoff: event.start,
    url: eventUrl(event.id),
    rivalry,
    redCard,
    matchOdds: {
      one: markets.homeOdds,
      x: markets.drawOdds,
      two: markets.awayOdds,
    },
    goals: {
      odds15: markets.odds15,
      odds25: markets.odds25,
      odds35: markets.odds35,
      under15: markets.under15,
      under25: markets.under25,
      bttsYes: markets.bttsYes,
      bttsNo: markets.bttsNo,
      expectedGoals: lambda,
      over15ProbPct,
      note: goalParts.join(" · ") || "Ingen tydlig målmarknad",
    },
    cards: {
      overLine: markets.totalCardsOver?.line ?? null,
      overOdds: markets.totalCardsOver?.odds ?? null,
      underOdds: markets.totalCardsUnder?.odds ?? null,
      overProbPct: cardsOverProbPct,
      note:
        cardParts.join(" · ") ||
        "Ingen marknad för antal gula kort just nu",
    },
    corners: {
      overLine: markets.totalCornersOver?.line ?? null,
      overOdds: markets.totalCornersOver?.odds ?? null,
      underOdds: markets.totalCornersUnder?.odds ?? null,
      overProbPct: cornersOverProbPct,
      mostHome: markets.mostCornersHome,
      mostDraw: markets.mostCornersDraw,
      mostAway: markets.mostCornersAway,
      note: cornerParts.join(" · ") || "Ingen hörnmarknad",
    },
    firstHalf: {
      goalsOverLine: markets.fhGoalsOver?.line ?? null,
      goalsOverOdds: markets.fhGoalsOver?.odds ?? null,
      goalsUnderOdds: markets.fhGoalsUnder?.odds ?? null,
      goalsOverProbPct: fhGoalsProb,
      cardsOverLine: markets.fhCardsOver?.line ?? null,
      cardsOverOdds: markets.fhCardsOver?.odds ?? null,
      cardsUnderOdds: markets.fhCardsUnder?.odds ?? null,
      cardsOverProbPct: fhCardsProb,
      cornersOverLine: markets.fhCornersOver?.line ?? null,
      cornersOverOdds: markets.fhCornersOver?.odds ?? null,
      cornersUnderOdds: markets.fhCornersUnder?.odds ?? null,
      cornersOverProbPct: fhCornersProb,
      redCardOddsYes: markets.fhRedCardYes,
      note: fhParts.join(" · ") || "Ingen 1H-marknad just nu",
    },
    tipMarkets,
    highlights,
  };
}

function selectUniquePicks(
  ranked: OddsetCandidate[],
  limit: number
): OddsetCandidate[] {
  const picked: OddsetCandidate[] = [];
  const usedTeams = new Set<string>();
  const usedLeagues = new Map<string, number>();

  const teamKey = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();

  for (const c of ranked) {
    if (picked.length >= limit) break;
    const h = teamKey(c.home);
    const a = teamKey(c.away);
    if (usedTeams.has(h) || usedTeams.has(a)) continue;
    const leagueCount = usedLeagues.get(c.league) || 0;
    // Max 2 tips per liga i samma batch → mer unika tips
    if (c.league && leagueCount >= 2) continue;
    picked.push(c);
    usedTeams.add(h);
    usedTeams.add(a);
    if (c.league) usedLeagues.set(c.league, leagueCount + 1);
  }

  // Fyll på om filtret blev för hårt
  if (picked.length < limit) {
    for (const c of ranked) {
      if (picked.length >= limit) break;
      if (picked.some((p) => p.eventId === c.eventId)) continue;
      picked.push(c);
    }
  }
  return picked;
}

function estimateHockey9FromCoupon(
  coupon: PoolxHockey9Round | null,
  picks: OddsetCandidate[]
): MaxPayoutEstimate {
  const jackpot = coupon?.estimatedJackpotKr;
  if (jackpot != null && jackpot > 0) {
    const meetsMin = jackpot >= MIN_PAYOUT_KR;
    const oms = coupon?.turnoverKr;
    return {
      estimatedKr: jackpot,
      lowKr: Math.round(jackpot * 0.7),
      highKr: jackpot,
      oddsProduct: 0,
      folkShare: 0,
      oddsBasedKr: jackpot,
      folkBasedKr: jackpot,
      meetsMin,
      minKr: MIN_PAYOUT_KR,
      note: meetsMin
        ? `Hockey 9 · 1X2-Tipset · uppskattad 9-rättspott ~${jackpot.toLocaleString("sv-SE")} kr${
            oms != null
              ? ` · omsättning ${Math.round(oms).toLocaleString("sv-SE")} kr`
              : ""
          }.`
        : `Hockey 9 · 1X2-Tipset · pott ~${jackpot.toLocaleString("sv-SE")} kr – under golvet ${MIN_PAYOUT_KR.toLocaleString("sv-SE")} kr.`,
    };
  }
  return estimateHockey9Payout({
    odds: picks.map((p) => p.odds),
    unitStakeKr: 100,
  });
}

function pick1x2FromShare(
  share: PoolxPoolShare
): { pick: Oddset1x2Pick; conf: number } {
  const entries: Array<[Oddset1x2Pick, number]> = [
    ["1", share.one],
    ["X", share.x],
    ["2", share.two],
  ];
  entries.sort((a, b) => b[1] - a[1]);
  const [pick, conf] = entries[0]!;
  return { pick, conf };
}

function stubHockeyFromCouponFixture(
  fix: PoolxHockey9Round["fixtures"][number],
  ev: {
    id: number;
    homeName?: string;
    awayName?: string;
    name: string;
    start: string;
    group?: string;
  } | null
): OddsetCandidate {
  const probs = fix.modelProb || fix.poolShare;
  const { pick, conf } = pick1x2FromShare(probs);
  const oddsFromPct = (pct: number) =>
    pct > 0 ? Math.round((100 / pct) * 100) / 100 : 2.5;
  const odds =
    pick === "1"
      ? oddsFromPct(probs.one)
      : pick === "X"
        ? oddsFromPct(probs.x)
        : oddsFromPct(probs.two);
  const eventId =
    ev?.id ||
    -Math.abs(
      [...fix.fixtureId].reduce((s, c) => (s * 31 + c.charCodeAt(0)) | 0, 7)
    );
  return {
    eventId,
    home: ev?.homeName || fix.home,
    away: ev?.awayName || fix.away,
    league: ev?.group || "1X2-Tipset Hockey 9",
    country: "",
    kickoff: ev?.start || fix.kickoff,
    sport: "hockey",
    market: "1x2",
    line: null,
    pick1x2: pick,
    pickCover: [pick],
    odds,
    odds15: null,
    odds25: null,
    odds35: null,
    homeOdds: oddsFromPct(probs.one),
    awayOdds: oddsFromPct(probs.two),
    drawOdds: oddsFromPct(probs.x),
    over25ProbPct: conf,
    expectedGoals: null,
    rivalry: { level: "none", note: "kupongmatch" },
    redCard: {
      level: "low",
      probabilityPct: null,
      oddsYes: null,
      totalCardsLine: null,
      totalCardsOverOdds: null,
      note: "ej relevant",
    },
    score: conf,
    reason: `1X2-Tipset #${fix.eventNumber}: tippar ${pick} efter ${
      fix.modelProb ? "modell" : "radfördelning"
    } (${conf} %)`,
    url: ev?.id
      ? `https://www.svenskaspel.se/oddset/event/${ev.id}`
      : "https://www.svenskaspel.se/oddset",
    couponEventNumber: fix.eventNumber,
    poolShare: fix.poolShare,
  };
}

/**
 * Hockey 9 från officiell 1X2-Tipset-kupong: behåll kupongordning (1–9).
 */
function selectHockey9FromCoupon(
  coupon: PoolxHockey9Round,
  ranked: OddsetCandidate[],
  events: Array<{
    id: number;
    homeName?: string;
    awayName?: string;
    name: string;
    start: string;
    group?: string;
  }>
): { picks: OddsetCandidate[]; estimate: MaxPayoutEstimate; matched: number } {
  const byEvent = new Map(ranked.map((c) => [c.eventId, c]));
  const picks: OddsetCandidate[] = [];
  let matched = 0;

  for (const fix of coupon.fixtures.slice(0, PICKS_HOCKEY_1X2)) {
    let bestEv: (typeof events)[number] | null = null;
    let bestScore = 0;
    for (const ev of events) {
      const home = ev.homeName || ev.name.split(" - ")[0] || ev.name;
      const away =
        ev.awayName || ev.name.split(" - ").slice(1).join(" - ") || "";
      const score = poolxFixturesMatch(
        { home: fix.home, away: fix.away },
        { home, away }
      );
      if (score > bestScore) {
        bestScore = score;
        bestEv = ev;
      }
    }
    const kambiHit = bestEv && bestScore >= 0.55 ? bestEv : null;
    const base = kambiHit ? byEvent.get(kambiHit.id) : undefined;
    if (base) {
      matched += 1;
      picks.push({
        ...base,
        couponEventNumber: fix.eventNumber,
        poolShare: fix.poolShare,
        reason: `1X2-Tipset #${fix.eventNumber}: ${base.reason}`,
      });
      continue;
    }
    // Alltid ta med kupongmatchen – stub om Oddset-analys saknas
    if (kambiHit) matched += 1;
    picks.push(stubHockeyFromCouponFixture(fix, kambiHit));
  }

  const estimate = estimateHockey9FromCoupon(coupon, picks);
  return { picks, estimate, matched };
}

/** Minimal MatchAnalysis-stub så samma fotbollsgurus som Topptipset kan matchas. */
function oddsetCandidatesToExpertMatches(
  candidates: OddsetCandidate[]
): MatchAnalysis[] {
  return candidates.map((c, i) => {
    const stub = {
      eventNumber: i + 1,
      description: `${c.home} – ${c.away}`,
      league: c.league || "",
      matchStart: c.kickoff,
      matchId: c.eventId,
      home: {
        id: c.eventId,
        name: c.home,
        shortName: c.home.split(" ")[0] || c.home,
        type: "home" as const,
      },
      away: {
        id: c.eventId + 1,
        name: c.away,
        shortName: c.away.split(" ")[0] || c.away,
        type: "away" as const,
      },
      odds: {
        one: c.homeOdds ?? null,
        x: c.drawOdds ?? null,
        two: c.awayOdds ?? null,
      },
      svenskaFolket: { one: 0, x: 0, two: 0 },
      favourite: (c.pick1x2 || "1") as Outcome,
      valueOutcomes: [],
      uncertainty: 0.5,
      pick: c.pick1x2 ? [c.pick1x2] : (["1"] as Outcome[]),
      pickReason: c.reason,
      score1: c.pick1x2 === "1" ? 0.45 : 0.3,
      scoreX: c.pick1x2 === "X" ? 0.4 : 0.25,
      score2: c.pick1x2 === "2" ? 0.45 : 0.3,
    };
    return stub as unknown as MatchAnalysis;
  });
}

function isTataSourceName(sources: string[]): boolean {
  return sources.some((s) => /tata/i.test(s));
}

function tataStarsFromNote(note: string): number | null {
  const m = note.match(/Förtroende:\s*(\d)\s*\/\s*5/i);
  return m ? Number(m[1]) : null;
}

/**
 * Väger in alla tillagda fotbollsgurus (KickOff, PredictZ, Forebet,
 * TATASOCCER, Hurbra, Betii …) i Oddset fotboll-1X2.
 */
async function applyFootballGurusToOddset1x2(
  candidates: OddsetCandidate[]
): Promise<{ tips: ExpertSpikeTip[]; alerts: string[] }> {
  if (!candidates.length) return { tips: [], alerts: [] };
  const matches = oddsetCandidatesToExpertMatches(candidates);
  const expert = await fetchPoolExpertTips("oddset", matches).catch(
    () => null
  );
  if (!expert) return { tips: [], alerts: [] };

  const consensus = expert.consensus || [];
  const openEvents = new Set(
    consensus.filter((c) => c.kind === "open").map((c) => c.eventNumber)
  );
  const lockable = new Set(
    consensus
      .filter((c) => {
        if (c.kind !== "spik" || openEvents.has(c.eventNumber)) return false;
        if (c.voteCount >= 2) return true;
        return isTataSourceName(c.sources);
      })
      .sort((a, b) => {
        const aStars = tataStarsFromNote(a.note) ?? 0;
        const bStars = tataStarsFromNote(b.note) ?? 0;
        return b.voteCount - a.voteCount || bStars - aStars;
      })
      .slice(0, 5)
      .map((c) => c.eventNumber)
  );

  const applyAlerts: string[] = [];
  for (const tip of consensus) {
    const c = candidates[tip.eventNumber - 1];
    if (!c || c.sport !== "football" || c.market !== "1x2") continue;
    const tata = isTataSourceName(tip.sources);
    const stars = tataStarsFromNote(tip.note);
    const strong = (tata && stars != null && stars >= 4) || tip.voteCount >= 2;

    if (tip.kind === "open") {
      c.score -= 8;
      c.pickCover = ["1", "X", "2"];
      c.reason = `${c.reason}. ${tip.note}`;
      applyAlerts.push(`${c.home}–${c.away}: ${tip.note}`);
      continue;
    }

    if (tip.kind === "spik") {
      if (c.pick1x2 === tip.outcome) {
        c.score += tip.voteCount >= 2 ? 14 : strong ? 11 : tata ? 8 : 6;
      } else if (strong && lockable.has(tip.eventNumber) && c.score < 78) {
        c.pick1x2 = tip.outcome;
        c.odds =
          tip.outcome === "1"
            ? c.homeOdds || c.odds
            : tip.outcome === "2"
              ? c.awayOdds || c.odds
              : c.drawOdds || c.odds;
        c.score += tip.voteCount >= 2 ? 10 : 8;
      } else {
        c.score -= tip.voteCount >= 2 ? 4 : 2;
      }
      if (strong || lockable.has(tip.eventNumber)) {
        c.pickCover = [tip.outcome];
      }
      c.reason = `${c.reason}. ${tip.note}`;
      applyAlerts.push(
        `${c.home}–${c.away}: guru-spik ${tip.outcome} (${tip.sources.join("+")})`
      );
      continue;
    }

    if (tip.kind === "cover") {
      c.score += tata ? 5 : 3;
      c.pickCover =
        tip.outcome === "1"
          ? ["1", "X"]
          : tip.outcome === "2"
            ? ["X", "2"]
            : c.pickCover;
      c.reason = `${c.reason}. ${tip.note}`;
      continue;
    }

    if (tip.kind === "fade") {
      c.score -= 3;
      c.reason = `${c.reason}. ${tip.note}`;
    }
  }

  const tips: ExpertSpikeTip[] = consensus.map((t: ExpertSpikeConsensus) => ({
    eventNumber: t.eventNumber,
    description: t.description,
    outcome: t.outcome,
    sources: t.sources,
    voteCount: t.voteCount,
    kind: t.kind,
    note: t.note,
    openReason: t.openReason ?? null,
  }));

  return {
    tips,
    alerts: [...(expert.summary || []), ...applyAlerts.slice(0, 8)],
  };
}

/**
 * Hockey 9: jakt på 9 rätt först, utdelningsgolv därefter.
 * Byter aldrig bort starka höga-score tips bara för längre odds.
 */
function selectHockey9ForMinPayout(
  ranked: OddsetCandidate[],
  limit = PICKS_HOCKEY_1X2
): { picks: OddsetCandidate[]; estimate: ReturnType<typeof estimateHockey9Payout> } {
  // Rank: konfidens/score först, korta odds som tiebreak (säkrare 9-rätt)
  const byHit = [...ranked].sort(
    (a, b) =>
      b.score - a.score ||
      (a.odds || 99) - (b.odds || 99) ||
      (b.over25ProbPct || 0) - (a.over25ProbPct || 0)
  );
  const pool = selectUniquePicks(byHit, Math.max(limit, 16));

  const scoreCombo = (picks: OddsetCandidate[]) => {
    const est = estimateHockey9Payout({
      odds: picks.map((p) => p.odds),
      unitStakeKr: 100,
    });
    const tipScore = picks.reduce((s, p) => s + p.score, 0);
    const conf = picks.reduce((s, p) => s + (p.over25ProbPct || 0), 0);
    return { est, tipScore, conf };
  };

  // Start: 9 starkaste tipsen
  let picks = pool.slice(0, limit);
  let best = scoreCombo(picks);

  // Utdelningsgolv: byt bara den svagaste tipset mot kandidat med liknande score
  if (!best.est.meetsMin && pool.length > limit) {
    const rest = pool.slice(limit);
    for (const cand of rest) {
      if (best.est.meetsMin) break;
      if (picks.some((p) => p.eventId === cand.eventId)) continue;
      let weakIdx = 0;
      let weakScore = picks[0]?.score ?? 999;
      for (let i = 1; i < picks.length; i++) {
        const s = picks[i]?.score ?? 999;
        if (s < weakScore) {
          weakScore = s;
          weakIdx = i;
        }
      }
      const weak = picks[weakIdx]!;
      // Skydda starka tips (≥72) – byt aldrig bort dem för odds
      if ((weak.over25ProbPct || 0) >= 72 || weak.score >= weakScore + 8) {
        // hitta näst svagaste under ribban
        let altIdx = -1;
        let altScore = 999;
        for (let i = 0; i < picks.length; i++) {
          const p = picks[i]!;
          if ((p.over25ProbPct || 0) >= 72) continue;
          if (p.score < altScore) {
            altScore = p.score;
            altIdx = i;
          }
        }
        if (altIdx < 0) continue;
        weakIdx = altIdx;
        weakScore = altScore;
      }
      const replaced = picks[weakIdx]!;
      if (cand.score < replaced.score * 0.9) continue;
      if ((cand.odds || 1) <= (replaced.odds || 1) * 1.02) continue;
      const trial = picks.map((p, i) => (i === weakIdx ? cand : p));
      const scored = scoreCombo(trial);
      // Kräv att tipscore inte rasar – 9 rätt före maxutdelning
      if (
        scored.tipScore >= best.tipScore * 0.92 &&
        (scored.est.meetsMin || scored.est.highKr > best.est.highKr)
      ) {
        picks = trial;
        best = scored;
      }
    }
  }

  return { picks: picks.slice(0, limit), estimate: best.est };
}

export async function buildOddsetDayTip(opts?: {
  clientTips?: Array<OddsetCandidate & { tippedAt?: string }>;
  clientLessons?: OddsetLesson[];
}): Promise<OddsetDayTip> {
  const now = new Date();
  const today = todaySwedishPlayDate(now);
  const tomorrow = nextSwedishPlayDate(now);

  if (opts?.clientLessons?.length) {
    await importOddsetLessons(opts.clientLessons);
  }
  // Importera + settla tidigare tips först så lärdomar finns innan nytt urval
  if (opts?.clientTips?.length) {
    await importOddsetTips(opts.clientTips);
  }
  await settleOddsetTips();
  const learning = await loadOddsetLearning();
  const recentTracked = await listTrackedOddsetTips();
  const recentEventIds = new Set(recentTracked.map((t) => t.eventId));
  const recentTeams = new Set<string>();
  const recentLeagues = new Set<string>();
  for (const t of recentTracked) {
    recentTeams.add(t.home);
    recentTeams.add(t.away);
    if (t.league) recentLeagues.add(t.league);
  }
  const [footballList, hockeyList] = await Promise.all([
    kambiFetch("/listView/football.json?lang=sv_SE&market=SE") as Promise<{
      events?: Array<{ event: KambiEvent; betOffers?: KambiBetOffer[] }>;
    }>,
    kambiFetch("/listView/ice_hockey.json?lang=sv_SE&market=SE") as Promise<{
      events?: Array<{ event: KambiEvent; betOffers?: KambiBetOffer[] }>;
    }>,
  ]);

  // Öppna spel nu: avspark minst ~2 min framåt
  // fortfarande kan ställa om tipsen efter färska odds.
  const minStart = now.getTime() + OPEN_TIP_LEAD_MS;
  const collectOpen = (
    list: { events?: Array<{ event: KambiEvent }> } | null
  ): KambiEvent[] => {
    const openEvents: KambiEvent[] = [];
    for (const wrap of list?.events || []) {
      const ev = wrap.event;
      if (!ev?.start || !ev.id) continue;
      const start = new Date(ev.start);
      if (start.getTime() < minStart) continue;
      if (!isSeniorMensMatch(ev)) continue;
      openEvents.push(ev);
    }
    return openEvents;
  };

  const openFootball = collectOpen(footballList);
  const openHockey = collectOpen(hockeyList);

  const splitDay = (openEvents: KambiEvent[]) => {
    const todayEvents = openEvents.filter(
      (ev) => stockholmDateIso(new Date(ev.start)) === today.isoDate
    );
    const tomorrowEvents = openEvents.filter(
      (ev) => stockholmDateIso(new Date(ev.start)) === tomorrow.isoDate
    );
    return { todayEvents, tomorrowEvents };
  };

  const fbSplit = splitDay(openFootball);
  const hkSplit = splitDay(openHockey);

  let dayEvents = [...fbSplit.todayEvents, ...fbSplit.tomorrowEvents];
  let play = today;
  let windowNote = "öppna matcher idag (svensk tid)";
  if (!fbSplit.todayEvents.length && fbSplit.tomorrowEvents.length) {
    play = tomorrow;
    windowNote = "öppna matcher imorgon (inga kvar idag)";
  } else if (fbSplit.todayEvents.length && fbSplit.tomorrowEvents.length) {
    windowNote = "öppna matcher idag + imorgon";
  } else if (!dayEvents.length) {
    windowNote = "inga öppna fotbollsmatcher just nu";
  }

  const hockeyDayEvents = [
    ...hkSplit.todayEvents,
    ...hkSplit.tomorrowEvents,
  ];
  let hockeyWindowNote = "öppna ishockeymatcher idag (svensk tid)";
  if (!hkSplit.todayEvents.length && hkSplit.tomorrowEvents.length) {
    hockeyWindowNote = "öppna ishockeymatcher imorgon (inga kvar idag)";
  } else if (hkSplit.todayEvents.length && hkSplit.tomorrowEvents.length) {
    hockeyWindowNote = "öppna ishockeymatcher idag + imorgon";
  } else if (!hockeyDayEvents.length) {
    hockeyWindowNote = "inga öppna ishockeymatcher just nu";
  }

  // Rangordna: dagens matcher före imorgon vid lika liga-kvalitet
  const isToday = (ev: KambiEvent) =>
    stockholmDateIso(new Date(ev.start)) === today.isoDate;

  const footballLeagueRank = (ev: KambiEvent) => {
    const league = ev.group || "";
    const country = countryOf(ev);
    const topCountry =
      /england|spanien|spain|italien|italy|tyskland|germany|frankrike|france|nederländerna|netherlands|portugal|sverige|sweden|skottland|scotland/i.test(
        country
      );
    if (
      topCountry &&
      /premier league|la liga|serie a|bundesliga|ligue 1/i.test(league)
    )
      return 0;
    if (
      topCountry &&
      /championship|eredivisie|primeira|liga portugal|allsvenskan|la liga 2|serie b/i.test(
        league
      )
    )
      return 1;
    if (/champions league|europa league/i.test(league)) return 1;
    if (/superliga|pro league|liga profesional|mls/i.test(league)) return 2;
    return 3;
  };
  dayEvents.sort(
    (a, b) =>
      Number(isToday(b)) - Number(isToday(a)) ||
      footballLeagueRank(a) - footballLeagueRank(b) ||
      new Date(a.start).getTime() - new Date(b.start).getTime()
  );
  hockeyDayEvents.sort(
    (a, b) =>
      Number(isToday(b)) - Number(isToday(a)) ||
      hockeyLeagueRank(a.group || "", countryOf(a)) -
        hockeyLeagueRank(b.group || "", countryOf(b)) ||
      new Date(a.start).getTime() - new Date(b.start).getTime()
  );

  const maxAnalyze = 100;
  const toAnalyze = dayEvents.slice(0, maxAnalyze);
  // Officiell 1X2-Tipset Hockey 9-kupong (PoolX) – prioriteras i analysen
  const hockey9Coupon = await fetchActiveHockey9Round();
  const couponEventIds = new Set<number>();
  if (hockey9Coupon) {
    for (const fix of hockey9Coupon.fixtures) {
      let bestId = 0;
      let bestScore = 0;
      for (const ev of hockeyDayEvents) {
        const home = ev.homeName || ev.name.split(" - ")[0] || ev.name;
        const away =
          ev.awayName || ev.name.split(" - ").slice(1).join(" - ") || "";
        const score = poolxFixturesMatch(
          { home: fix.home, away: fix.away },
          { home, away }
        );
        if (score > bestScore) {
          bestScore = score;
          bestId = ev.id;
        }
      }
      if (bestId && bestScore >= 0.55) couponEventIds.add(bestId);
    }
  }
  // Powerplay-lager på ishockey är tyngre – kupongmatcher först, sedan övriga
  const hockeyPrioritized = [
    ...hockeyDayEvents.filter((e) => couponEventIds.has(e.id)),
    ...hockeyDayEvents.filter((e) => !couponEventIds.has(e.id)),
  ];
  const toAnalyzeHockey = hockeyPrioritized.slice(0, 55);
  const footballLeagues = [
    ...new Set(toAnalyze.map((e) => e.group || "").filter(Boolean)),
  ];
  const [markets, hockeyPp, footballTables] = await Promise.all([
    fetchMarketsForEvents(toAnalyze),
    buildHockey1x2LikePowerplay(toAnalyzeHockey, { maxAnalyze: 55 }),
    loadLeagueTables(footballLeagues),
  ]);

  const floorBump = learning.biases.raiseProbFloor;
  const minProb = MIN_OVER15_PROB + floorBump;

  const teamInfoLocal = (name: string, type: "home" | "away"): TeamInfo => {
    const short = name.split(" ")[0] || name;
    let id = 0;
    for (let i = 0; i < name.length; i++) id = (id * 31 + name.charCodeAt(i)) | 0;
    return { id: Math.abs(id) || 1, name, shortName: short, type };
  };

  const candidates: OddsetCandidate[] = [];
  const candidates1x2: OddsetCandidate[] = [];
  const candidatesRedCard: OddsetCandidate[] = [];
  const candidatesYellowCards: OddsetCandidate[] = [];
  const candidatesCorners: OddsetCandidate[] = [];
  const candidatesFhGoals: OddsetCandidate[] = [];
  const candidatesFhRedCard: OddsetCandidate[] = [];
  const candidatesFhYellowCards: OddsetCandidate[] = [];
  const candidatesFhCorners: OddsetCandidate[] = [];
  for (const ev of toAnalyze) {
    const m = markets.get(ev.id);
    if (!m) continue;
    const c = buildCandidate(ev, m);
    if (c) {
      // Dynamisk ribba från missar (övertygade fel → höj golvet)
      if (c.over25ProbPct / 100 >= minProb) {
        const adj = oddsetLearningAdjust({
          memory: learning,
          candidate: c,
          recentEventIds,
          recentTeams,
          recentLeagues,
        });
        c.score += adj.scoreDelta;
        if (adj.notes.length) {
          c.learningNotes = adj.notes;
          c.reason = `${c.reason}. ${adj.notes[0]}`;
        }
        candidates.push(c);
      }
    }

    const homeName = ev.homeName || ev.name.split(" - ")[0] || ev.name;
    const awayName =
      ev.awayName || ev.name.split(" - ").slice(1).join(" - ") || "";
    const league = ev.group || "";
    const country = countryOf(ev);
    const fbProfile = resolveFootballProfile(league, country);
    const table = footballTables.get(league) ?? null;
    const homeT = teamInfoLocal(homeName, "home");
    const awayT = teamInfoLocal(awayName, "away");
    const tableOpts = {
      comfortPointGap: fbProfile.comfortPointGap,
      leagueLabel: fbProfile.label,
    };
    const homeTable = table
      ? buildTableContext(homeT, awayT, table, tableOpts)
      : null;
    const awayTable = table
      ? buildTableContext(awayT, homeT, table, tableOpts)
      : null;

    const c1 = build1x2Candidate(ev, m, "football", {
      homeTable,
      awayTable,
    });
    if (c1) {
      const adj = oddsetLearningAdjust({
        memory: learning,
        candidate: c1,
        recentEventIds,
        recentTeams,
        recentLeagues,
      });
      c1.score += adj.scoreDelta * 0.5;
      if (adj.notes.length) {
        c1.learningNotes = adj.notes;
        c1.reason = `${c1.reason}. ${adj.notes[0]}`;
      }
      candidates1x2.push(c1);
    }

    const cRed = buildRedCardCandidate(ev, m);
    if (cRed) candidatesRedCard.push(cRed);

    const cYellow = buildYellowCardsCandidate(ev, m);
    if (cYellow) candidatesYellowCards.push(cYellow);

    const cCorners = buildCornersCandidate(ev, m);
    if (cCorners) candidatesCorners.push(cCorners);

    const cFhGoals = buildFhGoalsCandidate(ev, m);
    if (cFhGoals) candidatesFhGoals.push(cFhGoals);
    const cFhRed = buildFhRedCardCandidate(ev, m);
    if (cFhRed) candidatesFhRedCard.push(cFhRed);
    const cFhYellow = buildFhYellowCardsCandidate(ev, m);
    if (cFhYellow) candidatesFhYellowCards.push(cFhYellow);
    const cFhCorners = buildFhCornersCandidate(ev, m);
    if (cFhCorners) candidatesFhCorners.push(cFhCorners);
  }

  const candidatesHockey1x2: OddsetCandidate[] = [];
  for (const c1 of hockeyPp.candidates) {
    const adj = oddsetLearningAdjust({
      memory: learning,
      candidate: c1,
      recentEventIds,
      recentTeams,
      recentLeagues,
    });
    c1.score += adj.scoreDelta * 0.35;
    if (adj.notes.length) {
      c1.learningNotes = adj.notes;
      c1.reason = `${c1.reason}. ${adj.notes[0]}`;
    }
    candidatesHockey1x2.push(c1);
  }

  // Sökbara matchbedömningar (mål / rött / gula / hörnor) för alla analyserade fotbollsmatcher
  const tipMarketsByEvent = new Map<
    number,
    OddsetMatchAssessment["tipMarkets"]
  >();
  const markTip = (
    list: OddsetCandidate[],
    market: OddsetMatchAssessment["tipMarkets"][number]
  ) => {
    for (const c of list) {
      const cur = tipMarketsByEvent.get(c.eventId) || [];
      if (!cur.includes(market)) cur.push(market);
      tipMarketsByEvent.set(c.eventId, cur);
    }
  };
  markTip(candidates, "over_1_5");
  markTip(candidates1x2, "1x2");
  markTip(candidatesRedCard, "red_card");
  markTip(candidatesYellowCards, "yellow_cards");
  markTip(candidatesCorners, "corners");
  markTip(candidatesFhGoals, "fh_goals");
  markTip(candidatesFhRedCard, "fh_red_card");
  markTip(candidatesFhYellowCards, "fh_yellow_cards");
  markTip(candidatesFhCorners, "fh_corners");

  const matchAssessments: OddsetMatchAssessment[] = [];
  for (const ev of toAnalyze) {
    const m = markets.get(ev.id);
    if (!m) continue;
    matchAssessments.push(
      buildMatchAssessment(ev, m, tipMarketsByEvent.get(ev.id) || [])
    );
  }
  matchAssessments.sort(
    (a, b) =>
      new Date(a.kickoff).getTime() - new Date(b.kickoff).getTime() ||
      a.home.localeCompare(b.home, "sv")
  );

  const todayIso = today.isoDate;
  const sortCandidates = (list: OddsetCandidate[]) => {
    list.sort((a, b) => {
      const aToday = stockholmDateIso(new Date(a.kickoff)) === todayIso ? 1 : 0;
      const bToday = stockholmDateIso(new Date(b.kickoff)) === todayIso ? 1 : 0;
      if (Math.abs(a.score - b.score) < 8 && aToday !== bToday) {
        return bToday - aToday;
      }
      return (
        b.score - a.score ||
        b.over25ProbPct - a.over25ProbPct ||
        new Date(a.kickoff).getTime() - new Date(b.kickoff).getTime()
      );
    });
  };
  // Alla tillagda fotbollsgurus (KickOff, PredictZ, Forebet, TATASOCCER …)
  // vägs in i Oddset fotboll-1X2 innan urval
  let footballExpertTips: ExpertSpikeTip[] = [];
  let footballExpertAlerts: string[] = [];
  try {
    const guru = await applyFootballGurusToOddset1x2(candidates1x2);
    footballExpertTips = guru.tips;
    footballExpertAlerts = guru.alerts;
  } catch {
    /* gurus är bonus – tipsen ska fortfarande byggas */
  }

  sortCandidates(candidates);
  sortCandidates(candidates1x2);
  sortCandidates(candidatesRedCard);
  sortCandidates(candidatesYellowCards);
  sortCandidates(candidatesCorners);
  sortCandidates(candidatesFhGoals);
  sortCandidates(candidatesFhRedCard);
  sortCandidates(candidatesFhYellowCards);
  sortCandidates(candidatesFhCorners);
  sortCandidates(candidatesHockey1x2);
  /** Tipslistor i tidsordning (avspark) – lättare att hitta matchen. */
  const byKickoff = (list: OddsetCandidate[]) =>
    [...list].sort(
      (a, b) =>
        new Date(a.kickoff).getTime() - new Date(b.kickoff).getTime() ||
        b.score - a.score
    );
  const selected = byKickoff(selectUniquePicks(candidates, PICKS_PER_DAY));
  const selected1x2 = byKickoff(
    selectUniquePicks(candidates1x2, PICKS_PER_DAY)
  );
  const selectedRedCard = byKickoff(
    selectUniquePicks(candidatesRedCard, PICKS_CARDS)
  );
  const selectedYellowCards = byKickoff(
    selectUniquePicks(candidatesYellowCards, PICKS_CARDS)
  );
  const selectedCorners = byKickoff(
    selectUniquePicks(candidatesCorners, PICKS_CARDS)
  );
  const selectedFhGoals = byKickoff(
    selectUniquePicks(candidatesFhGoals, PICKS_FIRST_HALF)
  );
  const selectedFhRedCard = byKickoff(
    selectUniquePicks(candidatesFhRedCard, PICKS_FIRST_HALF)
  );
  const selectedFhYellowCards = byKickoff(
    selectUniquePicks(candidatesFhYellowCards, PICKS_FIRST_HALF)
  );
  const selectedFhCorners = byKickoff(
    selectUniquePicks(candidatesFhCorners, PICKS_FIRST_HALF)
  );
  let selectedHockey1x2: OddsetCandidate[];
  let hockeyPickEstimate: MaxPayoutEstimate;
  let usedOfficialCoupon = false;
  let hockey9Bundle: Hockey9PoolBundle | null = null;
  if (hockey9Coupon && hockey9Coupon.fixtures.length >= 7) {
    // Inkludera även matcher som redan startat (finns ej i open-listan)
    const hockeyEventsForMatch = [
      ...hockeyDayEvents,
      ...openHockey,
      ...((hockeyList?.events || [])
        .map((w) => w.event)
        .filter((ev): ev is KambiEvent => !!ev?.id && !!ev?.start) as KambiEvent[]),
    ];
    const seenIds = new Set<number>();
    const dedupedEvents = hockeyEventsForMatch.filter((ev) => {
      if (seenIds.has(ev.id)) return false;
      seenIds.add(ev.id);
      return true;
    });
    // Samma analyslager som Powerplay på alla 9 kupongmatcher
    const couponAnalyzed = await analyzeHockey9CouponLikePowerplay({
      fixtures: hockey9Coupon.fixtures,
      events: dedupedEvents.map((ev) => ({
        id: ev.id,
        name: ev.name,
        homeName: ev.homeName,
        awayName: ev.awayName,
        start: ev.start,
        group: ev.group,
        path: ev.path,
      })),
    });
    for (const a of [
      "fatigueAlerts",
      "tableAlerts",
      "restAlerts",
      "goalAlerts",
      "valueAlerts",
    ] as const) {
      hockeyPp.alerts[a].push(...(couponAnalyzed.alerts[a] || []));
    }
    const enrichedCandidates = [
      ...couponAnalyzed.candidates,
      ...candidatesHockey1x2,
    ];
    const fromCoupon = selectHockey9FromCoupon(
      hockey9Coupon,
      enrichedCandidates,
      dedupedEvents
    );
    if (fromCoupon.picks.length >= 7) {
      // Kupongordning (1–9) – samma upplägg som Powerplay/Topptipset
      selectedHockey1x2 = fromCoupon.picks;
      hockeyPickEstimate = fromCoupon.estimate;
      usedOfficialCoupon = true;
      hockey9Bundle = buildHockey9PoolBundle({
        coupon: hockey9Coupon,
        candidates: enrichedCandidates,
      });
      // Öppna tippsajter (samma källor som Powerplay) → spikar i tipprad/system
      const expert = await fetchPoolExpertTips(
        "hockey9",
        hockey9Bundle.matches
      ).catch(() => null);
      if (expert && hockey9Bundle.matches.length) {
        const applied = applyExpertTipsToMatches(
          hockey9Bundle.matches,
          expert.consensus
        );
        const systems = generateSystems(applied.matches, {
          product: "hockey9",
          netSale: hockey9Bundle.netSale,
          rowPrice: hockey9Bundle.rowPrice,
        });
        hockey9Bundle = {
          ...hockey9Bundle,
          matches: applied.matches,
          systems,
          expertTips: expert.consensus,
          expertTipAlerts: [...expert.summary, ...applied.alerts],
        };
        for (const a of applied.alerts.slice(0, 8)) {
          hockeyPp.alerts.valueAlerts.push(a);
        }
      }
      // Synka folkstreck/analys – behåll rak tipprad (enkel 1/X/2), ej systemgardering
      if (hockey9Bundle.matches.length) {
        const byNum = new Map(
          hockey9Bundle.matches.map((m) => [m.eventNumber, m])
        );
        selectedHockey1x2 = selectedHockey1x2.map((c) => {
          const m = c.couponEventNumber
            ? byNum.get(c.couponEventNumber)
            : null;
          if (!m?.pick?.length) return c;
          const tipPick = (m.pick[0] as Oddset1x2Pick) || c.pick1x2;
          return {
            ...c,
            pick1x2: tipPick,
            pickCover: tipPick ? [tipPick] : c.pickCover,
            poolShare: c.poolShare || {
              one: m.svenskaFolket.one,
              x: m.svenskaFolket.x,
              two: m.svenskaFolket.two,
            },
            reason: m.pickReason || c.reason,
          };
        });
      }
      const safety =
        hockey9Bundle.systems.find((s) => s.costKr === 108) ||
        hockey9Bundle.systems[0];
      if (safety?.estimatedMaxPayoutKr != null) {
        hockeyPickEstimate = {
          ...hockeyPickEstimate,
          highKr: safety.estimatedMaxPayoutKr,
          lowKr: safety.estimatedLowPayoutKr ?? hockeyPickEstimate.lowKr,
          meetsMin: safety.payoutMeetsMin ?? hockeyPickEstimate.meetsMin,
          note:
            safety.payoutNote ||
            hockeyPickEstimate.note ||
            `Hockey 9 · system ${safety.costKr} kr`,
        };
      }
    } else {
      const hockeyPick = selectHockey9ForMinPayout(
        candidatesHockey1x2,
        PICKS_HOCKEY_1X2
      );
      selectedHockey1x2 = byKickoff(hockeyPick.picks);
      hockeyPickEstimate = hockeyPick.estimate;
    }
  } else {
    const hockeyPick = selectHockey9ForMinPayout(
      candidatesHockey1x2,
      PICKS_HOCKEY_1X2
    );
    selectedHockey1x2 = byKickoff(hockeyPick.picks);
    hockeyPickEstimate = hockeyPick.estimate;
  }
  const hockeyAlerts = hockeyPp.alerts || emptyHockeyAlerts();
  const mixedSystem = buildOddsetMixedSystem({
    todayIso: today.isoDate,
    tomorrowIso: tomorrow.isoDate,
    todayLabel: today.label,
    tomorrowLabel: tomorrow.label,
    candidates: [
      ...candidates,
      ...candidates1x2,
      ...candidatesRedCard,
      ...candidatesYellowCards,
      ...candidatesCorners,
      ...candidatesFhGoals,
      ...candidatesFhRedCard,
      ...candidatesFhYellowCards,
      ...candidatesFhCorners,
      ...candidatesHockey1x2,
    ],
    assessments: matchAssessments,
  });

  await rememberOddsetTips([
    ...selected,
    ...selected1x2,
    ...selectedRedCard,
    ...selectedYellowCards,
    ...selectedCorners,
    ...selectedFhGoals,
    ...selectedFhRedCard,
    ...selectedFhYellowCards,
    ...selectedFhCorners,
    ...selectedHockey1x2,
  ]);
  const tracked = await settleOddsetTips();
  const learningAfter = await loadOddsetLearning();

  return {
    playDate: play.isoDate,
    playDateLabel: play.label,
    generatedAt: new Date().toISOString(),
    selected,
    candidates: candidates.slice(0, 12),
    selected1x2,
    candidates1x2: candidates1x2.slice(0, 12),
    selectedRedCard,
    candidatesRedCard: candidatesRedCard.slice(0, 12),
    selectedYellowCards,
    candidatesYellowCards: candidatesYellowCards.slice(0, 12),
    selectedCorners,
    candidatesCorners: candidatesCorners.slice(0, 12),
    selectedFhGoals,
    candidatesFhGoals: candidatesFhGoals.slice(0, 12),
    selectedFhRedCard,
    candidatesFhRedCard: candidatesFhRedCard.slice(0, 12),
    selectedFhYellowCards,
    candidatesFhYellowCards: candidatesFhYellowCards.slice(0, 12),
    selectedFhCorners,
    candidatesFhCorners: candidatesFhCorners.slice(0, 12),
    selectedHockey1x2,
    candidatesHockey1x2: candidatesHockey1x2.slice(0, 18),
    matchAssessments,
    openMatches: dayEvents.map((ev) => {
      const home = ev.homeName || ev.name.split(" - ")[0] || ev.name;
      const away =
        ev.awayName || ev.name.split(" - ").slice(1).join(" - ") || "";
      return {
        eventId: ev.id,
        home,
        away,
        league: ev.group || "",
        country: countryOf(ev),
        kickoff: ev.start,
        url: eventUrl(ev.id),
      } satisfies OddsetOpenMatch;
    }),
    tracked,
    retentionHours: ODDSET_TIP_RETENTION_HOURS,
    analyzedCount: toAnalyze.length + hockeyPp.analyzedCount,
    eligibleCount: candidates.length,
    eligible1x2Count: candidates1x2.length,
    eligibleRedCardCount: candidatesRedCard.length,
    eligibleYellowCardsCount: candidatesYellowCards.length,
    eligibleCornersCount: candidatesCorners.length,
    eligibleFhGoalsCount: candidatesFhGoals.length,
    eligibleFhRedCardCount: candidatesFhRedCard.length,
    eligibleFhYellowCardsCount: candidatesFhYellowCards.length,
    eligibleFhCornersCount: candidatesFhCorners.length,
    eligibleHockey1x2Count: candidatesHockey1x2.length,
    picksPerDay: PICKS_PER_DAY,
    picksCards: PICKS_CARDS,
    picksCorners: PICKS_CARDS,
    picksFirstHalf: PICKS_FIRST_HALF,
    picksHockey1x2: PICKS_HOCKEY_1X2,
    hockeyAlerts,
    hockey9EstimatedPayoutKr: hockeyPickEstimate.highKr,
    hockey9PayoutMeetsMin: hockeyPickEstimate.meetsMin,
    hockey9PayoutNote: hockeyPickEstimate.note,
    hockey9Coupon: usedOfficialCoupon ? hockey9Coupon : null,
    hockey9Bundle: usedOfficialCoupon ? hockey9Bundle : null,
    expertTips: footballExpertTips,
    expertTipAlerts: footballExpertAlerts,
    mixedSystem,
    learning: {
      updatedAt: learningAfter.updatedAt,
      summary: learningAfter.lastSummary,
      biasesNote: learningAfter.biases.note,
      lessons: learningAfter.lessons.slice(0, 12),
    },
    rules: [
      "Blandat system: minst 3 säkra spel på odds 1,30–2,50, övriga hyfsat säkra på 3–10. Odds 6–10 läggs bara på morgondagen.",
      `${PICKS_PER_DAY} Över 1,5 + ${PICKS_PER_DAY} fotboll-1X2 + ${PICKS_CARDS} rött/gula/hörnor + ${PICKS_FIRST_HALF} tips per 1:a halvlek-marknad (mål/rött/gula/hörnor) + ${PICKS_HOCKEY_1X2} Hockey · 1X2.`,
      `Fönster fotboll: ${windowNote}.`,
      `Fönster ishockey: ${hockeyWindowNote}.`,
      "Bara matcher som inte startat ännu (för nya tips).",
      `Pågående tips syns ${ODDSET_TIP_RETENTION_HOURS} h; avgjorda sparas 14 dagar i Resultat med vinst/förlust-statistik.`,
      "Efter slutsignal: Över 1,5 = ≥2 mål; 1X2 = tippad utgång; rött kort = ≥1 rött; antal kort = gula (+röda) över linjen; hörnor = totalt över linjen.",
      "1:a halvlek (45 min): mål Över 0,5/1,5, rött kort Ja, antal kort Över och hörnor Över – settlas efter halvtid via ESPN.",
      "Fotboll-1X2: utjämnarpress, säker vinnare 2 @ ca 2,00, mittfält-underdog (4,xx), favorit med jakt på 1–1 + öppna gurus (KickOff, PredictZ, Forebet, TATASOCCER, Hurbra, Betii …).",
      "Rött kort: tippar Ja när marknad + derby/hets ger värde (ca 2,40–7,50).",
      "Antal gula kort: Oddset Antal kort Över (gula dominerar) kring linje 3,5–5,5.",
      "Antal hörnor: Oddset Antal hörnor Över kring linje 8,5–12,5.",
      "Sök matcher i Oddset: bedöm mål, rött kort, antal kort, hörnor och första halvlek.",
      "Nation/liga styr tänket: NHL ≠ SHL (paritet, kryss, resor, tabell); fotboll PL ≠ Allsvenskan ≠ Serie A (oddsband + tabell).",
      usedOfficialCoupon
        ? `Hockey 9: samma upplägg som Powerplay/Topptipset men 9 matcher – officiell 1X2-Tipset-kupong, folkstreck, system 108–720 kr och omsättningspott.`
        : `Hockey 9: jakt på 9 rätt först (hög konfidens/korta favoriter); utdelningsgolv ≥ ${MIN_PAYOUT_KR.toLocaleString("sv-SE")} kr därefter. Fallback när 1X2-Tipset-kupong saknas.`,
      "Lågmålskontroll: Ö1,5 ensamt räcker inte – Ö/U-stege, xG, P(≤1 mål), Under 2,5, BTTS och kryss måste stödja öppet spel.",
      "Utjämnarpress: vid 0–1 ska laget bakom känna att det är fel och jaga 1–1.",
      "Efter varje avgjort tips lär sig analysen varför det gick rätt/fel och justerar nästa urval automatiskt.",
      `Sannolikhetsgolv Ö1,5: ≥${Math.round(minProb * 100)}% (höjs efter övertygade missar).`,
      "Tips uppdateras när du öppnar appen. Avgjorda tips syns under Resultat.",
    ],
    disclaimer:
      "Oddset-tips är analys, ingen garanti. Odds från Svenska Spel/Kambi kan ändras. 18+ spela ansvarsfullt.",
  };
}

/** Enbart settlement av sparade/klienttips (lättare anrop). */
export async function settleStoredOddsetTips(
  clientTips?: Array<OddsetCandidate & { tippedAt?: string }>
): Promise<OddsetTrackedTip[]> {
  if (clientTips?.length) await importOddsetTips(clientTips);
  return settleOddsetTips();
}

function normalizeSearchText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9åäö]+/gi, " ")
    .trim();
}

/**
 * Sök öppna Oddset-fotbollsmatcher och returnera den info som finns
 * (mål/kort/hörnor/1X2 – bara marknader som Oddset erbjuder just nu).
 */
export async function searchOddsetMatches(
  query: string,
  limit = 8
): Promise<OddsetMatchAssessment[]> {
  const q = normalizeSearchText(query);
  if (q.length < 2) return [];
  const tokens = q.split(/\s+/).filter((t) => t.length >= 2);
  if (!tokens.length) return [];

  const now = Date.now();
  const minStart = now + OPEN_TIP_LEAD_MS;
  const footballList = (await kambiFetch(
    "/listView/football.json?lang=sv_SE&market=SE"
  )) as {
    events?: Array<{ event: KambiEvent }>;
  };

  const scored: Array<{ ev: KambiEvent; score: number }> = [];
  for (const wrap of footballList?.events || []) {
    const ev = wrap.event;
    if (!ev?.id || !ev?.start) continue;
    if (new Date(ev.start).getTime() < minStart) continue;
    if (!isSeniorMensMatch(ev)) continue;
    const home = ev.homeName || ev.name.split(" - ")[0] || ev.name;
    const away =
      ev.awayName || ev.name.split(" - ").slice(1).join(" - ") || "";
    const hay = normalizeSearchText(
      `${home} ${away} ${ev.group || ""} ${countryOf(ev)} ${ev.name || ""}`
    );
    if (!tokens.every((t) => hay.includes(t))) continue;
    let score = 0;
    for (const t of tokens) {
      if (normalizeSearchText(home).includes(t)) score += 3;
      if (normalizeSearchText(away).includes(t)) score += 3;
      if (normalizeSearchText(ev.group || "").includes(t)) score += 1;
    }
    scored.push({ ev, score });
  }
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      new Date(a.ev.start).getTime() - new Date(b.ev.start).getTime()
  );
  const picks = scored.slice(0, Math.max(1, Math.min(limit, 12))).map((x) => x.ev);
  if (!picks.length) return [];

  const markets = await fetchMarketsForEvents(picks);
  const out: OddsetMatchAssessment[] = [];
  for (const ev of picks) {
    const m = markets.get(ev.id);
    if (!m) continue;
    out.push(buildMatchAssessment(ev, m, []));
  }
  return out;
}

/** Hämta bedömning för en specifik Oddset-match (bara tillgänglig info). */
export async function assessOddsetEventById(
  eventId: number
): Promise<OddsetMatchAssessment | null> {
  if (!Number.isFinite(eventId) || eventId <= 0) return null;
  const footballList = (await kambiFetch(
    "/listView/football.json?lang=sv_SE&market=SE"
  )) as {
    events?: Array<{ event: KambiEvent }>;
  };
  const wrap = (footballList?.events || []).find((w) => w.event?.id === eventId);
  let ev = wrap?.event;
  if (!ev) {
    // Fallback: hämta event via betoffer-endpointens event-fält om listan saknas
    try {
      const data = (await kambiFetch(
        `/betoffer/event/${eventId}.json?lang=sv_SE&market=SE`
      )) as { events?: KambiEvent[]; betOffers?: KambiBetOffer[] };
      ev = data.events?.[0];
      if (!ev?.id) {
        // Bygg minimal event om bara betOffers finns
        const homeOffer = data.betOffers?.[0];
        void homeOffer;
        return null;
      }
      const markets = extractMarkets(
        data.betOffers || [],
        ev.homeName || ev.name.split(" - ")[0] || ev.name,
        ev.awayName || ev.name.split(" - ").slice(1).join(" - ") || ""
      );
      return buildMatchAssessment(ev, markets, []);
    } catch {
      return null;
    }
  }
  const markets = await fetchMarketsForEvents([ev]);
  const m = markets.get(ev.id);
  if (!m) return null;
  return buildMatchAssessment(ev, m, []);
}

export async function getTrackedOddsetTips(): Promise<OddsetTrackedTip[]> {
  return listTrackedOddsetTips();
}

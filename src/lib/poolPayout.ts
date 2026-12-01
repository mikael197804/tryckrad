import type {
  Distribution,
  MatchAnalysis,
  Odds,
  Outcome,
  SystemPick,
} from "./types";

/** Standardgolv (Stryk/Europa m.fl.). Ingen övre gräns. */
export const MIN_PAYOUT_KR = 3000;
/**
 * Golv för omsättningspoolerna Powerplay, Topptipset och Hockey 9
 * (samma rättningsmall-struktur: lås tipprad → sätt utfall → Från/Till).
 */
export const MIN_PAYOUT_PP_TOPP_KR = 2000;

/** Minsta utdelning per produkt (golv, ingen tak). */
export function minPayoutForProduct(product: string | null | undefined): number {
  const p = String(product || "").toLowerCase();
  if (p === "powerplay" || p === "topptipset" || p === "hockey9") {
    return MIN_PAYOUT_PP_TOPP_KR;
  }
  return MIN_PAYOUT_KR;
}

/**
 * Andel av omsättningen till max-rätt-potten.
 * Topptipset/Powerplay: officiellt 70 % till 8-rätt (1 % rullpott separat).
 * Stryk/Europa: schablon för 13-rättspotten (totalt ~65 % vinstmedel, flera grupper).
 */
const TIER_SHARE: Record<string, number> = {
  powerplay: 0.7,
  topptipset: 0.7,
  stryktipset: 0.28,
  europatipset: 0.28,
  /** PoolX / 1X2-Tipset: ca 80 % återbetalning till 9-rättspotten. */
  hockey9: 0.8,
  default: 0.35,
};

/** Poolspel där utdelning ≈ (omsättning × share) / vinnarrader. */
function isOmsattningsPoolProduct(product: string): boolean {
  const p = product.toLowerCase();
  return p === "topptipset" || p === "powerplay" || p === "hockey9";
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function parseNetSaleKr(netSale: string | number | null | undefined): number | null {
  if (netSale == null || netSale === "") return null;
  if (typeof netSale === "number") {
    return Number.isFinite(netSale) && netSale > 0 ? netSale : null;
  }
  const n = Number(String(netSale).replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function outcomeOdds(odds: Odds, o: Outcome): number | null {
  const v = o === "1" ? odds.one : o === "X" ? odds.x : odds.two;
  return v != null && v > 1 && v < 80 ? v : null;
}

function outcomeFolk(dist: Distribution, o: Outcome): number {
  const v = o === "1" ? dist.one : o === "X" ? dist.x : dist.two;
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * Tipputgång för utdelningsestimat inom tipset.
 * mode "high" = högst odds (högsta utdelning), "low" = lägst odds.
 */
export function primaryOutcomeForPayout(
  pick: SystemPick,
  match: MatchAnalysis,
  mode: "high" | "low" = "high"
): Outcome {
  const outs = pick.outcomes.length ? pick.outcomes : (["1"] as Outcome[]);
  if (outs.length === 1) return outs[0]!;
  let best: Outcome = outs[0]!;
  let bestOdds = mode === "high" ? -1 : Number.POSITIVE_INFINITY;
  for (const o of outs) {
    const od = outcomeOdds(match.odds, o) ?? 1;
    if (mode === "high" ? od > bestOdds : od < bestOdds) {
      bestOdds = od;
      best = o;
    }
  }
  return best;
}

export type MaxPayoutEstimate = {
  /** Typisk beräknad utdelning vid fullträff (kr). */
  estimatedKr: number;
  /** Lägsta beräknade utdelning (favoriter i gardering). */
  lowKr: number;
  /** Högsta beräknade utdelning för tipset (sällsynta utgångar i gardering). */
  highKr: number;
  /** Oddsprodukt för högsta-scenariot. */
  oddsProduct: number;
  /** Folkandel för samma rad (0–1). */
  folkShare: number;
  /** Utdelning via odds×omsättning. */
  oddsBasedKr: number;
  /** Utdelning via folk×omsättning. */
  folkBasedKr: number;
  /** true om högsta ≥ produktens golv (ingen tak). */
  meetsMin: boolean;
  /** Golvet som användes (kr). */
  minKr: number;
  note: string;
};

function blendPayoutKr(oddsBasedKr: number, folkBasedKr: number): number {
  return Math.round(
    Math.sqrt(Math.max(1, oddsBasedKr) * Math.max(1, folkBasedKr))
  );
}

function payoutForPath(args: {
  product: string;
  matches: MatchAnalysis[];
  picks: SystemPick[];
  netSale: string | number | null | undefined;
  rowPrice: number;
  mode: "high" | "low";
}): {
  estimatedKr: number;
  oddsProduct: number;
  folkShare: number;
  oddsBasedKr: number;
  folkBasedKr: number;
  highSideKr: number;
  potKr: number;
  estimatedWinningRows: number;
} {
  const product = String(args.product || "default").toLowerCase();
  const share = TIER_SHARE[product] ?? TIER_SHARE.default;
  const rowPrice =
    args.rowPrice > 0 && Number.isFinite(args.rowPrice) ? args.rowPrice : 1;
  const netSale = parseNetSaleKr(args.netSale);
  const byEvent = new Map(args.matches.map((m) => [m.eventNumber, m]));
  let oddsProduct = 1;
  let folkShare = 1;
  let used = 0;
  let folkUsed = 0;

  for (const pick of args.picks) {
    const m = byEvent.get(pick.eventNumber);
    if (!m) continue;
    const primary = primaryOutcomeForPayout(pick, m, args.mode);
    const od = outcomeOdds(m.odds, primary);
    const folk = outcomeFolk(m.svenskaFolket, primary);
    if (od != null) {
      oddsProduct *= od;
      used++;
    }
    if (folk > 0) {
      folkShare *= clamp(folk / 100, 0.01, 0.95);
      folkUsed++;
    }
  }

  if (used === 0 && folkUsed === 0) {
    return {
      estimatedKr: 0,
      oddsProduct: 1,
      folkShare: 1,
      oddsBasedKr: 0,
      folkBasedKr: 0,
      highSideKr: 0,
      potKr: 0,
      estimatedWinningRows: 0,
    };
  }

  // Oddsbaserad schablon (när streck/omsättning saknas).
  const oddsBasedKr =
    used > 0 ? share * rowPrice * oddsProduct : 0;

  // Omsättningsbaserad: potten = omsättning × share, delad på förväntade
  // vinnarrader ≈ (omsättning/radpris) × folkandel.
  // Förenklas till (share × radpris) / folkShare – samma som SS poolformel.
  const hasFolk = folkUsed > 0 && folkUsed >= Math.max(1, Math.ceil(used * 0.5));
  let folkBasedKr = oddsBasedKr;
  let potKr = 0;
  let estimatedWinningRows = 0;
  if (hasFolk) {
    folkBasedKr = (share * rowPrice) / folkShare;
    if (netSale != null && netSale > 0) {
      potKr = netSale * share;
      const rowsSold = Math.max(1, netSale / rowPrice);
      estimatedWinningRows = Math.max(0.01, rowsSold * folkShare);
      // Explicit pot/vinnare (samma tal, synlig via omsättning).
      folkBasedKr = potKr / estimatedWinningRows;
    }
  }

  const poolProduct = isOmsattningsPoolProduct(product);
  // Topp/PP: när streck finns, lita på omsättningsformeln (realistiskt).
  const estimatedKr =
    poolProduct && hasFolk
      ? Math.round(folkBasedKr)
      : blendPayoutKr(
          Math.max(1, oddsBasedKr),
          Math.max(1, hasFolk ? folkBasedKr : oddsBasedKr)
        );
  const highSideKr = Math.round(
    poolProduct && hasFolk
      ? Math.max(folkBasedKr, estimatedKr)
      : Math.max(oddsBasedKr, hasFolk ? folkBasedKr : 0, estimatedKr)
  );
  return {
    estimatedKr,
    oddsProduct: Math.round(oddsProduct * 100) / 100,
    folkShare: Math.round(folkShare * 1e6) / 1e6,
    oddsBasedKr: Math.round(oddsBasedKr),
    folkBasedKr: Math.round(folkBasedKr),
    highSideKr,
    potKr: Math.round(potKr),
    estimatedWinningRows:
      estimatedWinningRows > 0
        ? Math.round(estimatedWinningRows * 10) / 10
        : 0,
  };
}

/**
 * Beräkna utdelning vid max rätt.
 *
 * Topptipset/Powerplay (omsättningspool):
 *   utdelning ≈ (omsättning × 70 %) / förväntade vinnarrader
 *   där vinnarrader ≈ sålda rader × folkandel för tipset.
 *
 * Övriga: blanda odds×omsättning som tidigare.
 */
export function estimateMaxPayout(args: {
  product: string;
  matches: MatchAnalysis[];
  picks: SystemPick[];
  netSale: string | number | null | undefined;
  rowPrice: number;
}): MaxPayoutEstimate {
  const product = String(args.product || "default").toLowerCase();
  const minKr = minPayoutForProduct(product);
  const poolOms = isOmsattningsPoolProduct(product);
  const highPath = payoutForPath({ ...args, product, mode: "high" });
  const lowPath = payoutForPath({ ...args, product, mode: "low" });
  const netSaleKr = parseNetSaleKr(args.netSale);

  if (highPath.estimatedKr <= 0 && highPath.oddsBasedKr <= 0 && highPath.folkBasedKr <= 0) {
    return {
      estimatedKr: 0,
      lowKr: 0,
      highKr: 0,
      oddsProduct: 1,
      folkShare: 1,
      oddsBasedKr: 0,
      folkBasedKr: 0,
      meetsMin: false,
      minKr,
      note: "Saknar odds/streck för utdelningsestimat.",
    };
  }

  let estimatedKr: number;
  let highKr: number;
  let lowKr: number;

  if (poolOms) {
    // Realistiskt spann från streck/omsättning (inte uppblåst odds-max).
    highKr = Math.max(
      1,
      highPath.folkBasedKr || highPath.estimatedKr,
      highPath.highSideKr
    );
    lowKr = Math.min(
      Math.max(1, lowPath.folkBasedKr || lowPath.estimatedKr),
      highKr
    );
    estimatedKr = blendPayoutKr(highKr, lowKr);
  } else {
    estimatedKr = blendPayoutKr(
      highPath.estimatedKr,
      Math.max(1, lowPath.estimatedKr)
    );
    highKr = Math.max(
      highPath.highSideKr,
      highPath.estimatedKr,
      estimatedKr
    );
    lowKr = Math.min(Math.max(1, lowPath.estimatedKr), highKr);
  }

  const meetsMin = highKr >= minKr;
  const sharePct = Math.round((TIER_SHARE[product] ?? TIER_SHARE.default!) * 100);
  const hitLabel =
    product === "hockey9"
      ? `${Math.max(args.matches.length, 9)} rätt`
      : "8 rätt";
  let note: string;
  if (poolOms && netSaleKr != null && highPath.potKr > 0) {
    note = meetsMin
      ? `Omsättning ${Math.round(netSaleKr).toLocaleString("sv-SE")} kr · pott ${highPath.potKr.toLocaleString("sv-SE")} kr (${sharePct} %) · ~${lowKr.toLocaleString("sv-SE")}–${highKr.toLocaleString("sv-SE")} kr vid ${hitLabel} (~${highPath.estimatedWinningRows.toLocaleString("sv-SE")} vinnarrader).`
      : `Omsättning ${Math.round(netSaleKr).toLocaleString("sv-SE")} kr · spann ~${lowKr.toLocaleString("sv-SE")}–${highKr.toLocaleString("sv-SE")} kr – under golvet ${minKr.toLocaleString("sv-SE")} kr.`;
  } else if (poolOms) {
    note = meetsMin
      ? `Pool ${sharePct} % · spann ~${lowKr.toLocaleString("sv-SE")}–${highKr.toLocaleString("sv-SE")} kr vid ${hitLabel} (streckbaserat, saknar aktuell omsättning).`
      : `Spann ~${lowKr.toLocaleString("sv-SE")}–${highKr.toLocaleString("sv-SE")} kr – under golvet ${minKr.toLocaleString("sv-SE")} kr.`;
  } else {
    note = meetsMin
      ? `Golv ${minKr.toLocaleString("sv-SE")} kr · spann ~${lowKr.toLocaleString("sv-SE")}–${highKr.toLocaleString("sv-SE")} kr vid fullträff (odds×omsättning).`
      : `Spann ~${lowKr.toLocaleString("sv-SE")}–${highKr.toLocaleString("sv-SE")} kr – under golvet ${minKr.toLocaleString("sv-SE")} kr.`;
  }

  return {
    estimatedKr,
    lowKr,
    highKr,
    oddsProduct: highPath.oddsProduct,
    folkShare: highPath.folkShare,
    oddsBasedKr: highPath.oddsBasedKr,
    folkBasedKr: highPath.folkBasedKr,
    meetsMin,
    minKr,
    note,
  };
}

/** Utdelningsspann för en egen tipprad (gardering → lägsta–högsta). */
export function estimatePayoutRange(args: {
  product: string;
  matches: MatchAnalysis[];
  picks: SystemPick[];
  netSale: string | number | null | undefined;
  rowPrice: number;
}): MaxPayoutEstimate {
  return estimateMaxPayout(args);
}

/**
 * Utdelning för en fast 1X2-rad (rättningsmall: FT + simulerade utfall).
 * Ändras när användaren sätter/byter utfall på kvarvarande matcher.
 */
export function estimatePayoutForFixedOutcomes(args: {
  product: string;
  matches: MatchAnalysis[];
  /** Facit per eventNumber (måste täcka alla matcher för full estimat). */
  outcomesByEvent: Record<number, Outcome>;
  netSale: string | number | null | undefined;
  rowPrice: number;
}): MaxPayoutEstimate {
  const picks: SystemPick[] = args.matches.map((m) => {
    const o = args.outcomesByEvent[m.eventNumber] || "1";
    return {
      eventNumber: m.eventNumber,
      description: m.description,
      outcomes: [o],
      cover: "enkel" as const,
      reason: `facit ${o}`,
    };
  });
  return estimateMaxPayout({
    product: args.product,
    matches: args.matches,
    picks,
    netSale: args.netSale,
    rowPrice: args.rowPrice,
  });
}

/**
 * Utdelningsspann lägsta–högsta för tippet, med låsta utfall på klara matcher.
 * Kvarvarande matcher använder tippets gardering (låg/hög oddsväg).
 * Används i rättningsmall (t.ex. Topptipset Europa) för "från … till …".
 */
export function estimatePayoutRangeWithFixed(args: {
  product: string;
  matches: MatchAnalysis[];
  tipPicks: SystemPick[];
  /** Klara/simulerade utfall som redan är låsta (FT eller användarens 1X2). */
  fixedByEvent?: Record<number, Outcome | "">;
  netSale: string | number | null | undefined;
  rowPrice: number;
}): MaxPayoutEstimate {
  const tipByEvent = new Map(
    args.tipPicks.map((p) => [p.eventNumber, p] as const)
  );
  const picks: SystemPick[] = args.matches.map((m) => {
    const fixed = args.fixedByEvent?.[m.eventNumber];
    const tip = tipByEvent.get(m.eventNumber);
    if (fixed === "1" || fixed === "X" || fixed === "2") {
      return {
        eventNumber: m.eventNumber,
        description: m.description,
        outcomes: [fixed],
        cover: "enkel" as const,
        reason: `låst ${fixed}`,
      };
    }
    const outcomes =
      tip?.outcomes?.length ? tip.outcomes : (["1"] as Outcome[]);
    return {
      eventNumber: m.eventNumber,
      description: m.description,
      outcomes: [...outcomes],
      cover: coverFromOutcomes(outcomes),
      reason: tip?.reason || "tipp",
    };
  });
  return estimateMaxPayout({
    product: args.product,
    matches: args.matches,
    picks,
    netSale: args.netSale,
    rowPrice: args.rowPrice,
  });
}

export function coverFromOutcomes(
  outcomes: Outcome[]
): "enkel" | "halv" | "hel" {
  const n = outcomes.length;
  if (n >= 3) return "hel";
  if (n === 2) return "halv";
  return "enkel";
}

export function systemRowCount(picks: SystemPick[]): number {
  return picks.reduce((acc, p) => acc * Math.max(1, p.outcomes.length), 1);
}

/**
 * Hockey 9: systemrad-estimat = insats × oddsprodukt.
 * 100 kr på niofalt kräver oddsprodukt ≥ 20 för ≥ 2000 kr (samma golv som PP/Topp).
 */
export function estimateHockey9Payout(args: {
  odds: number[];
  unitStakeKr?: number;
}): MaxPayoutEstimate {
  const stake = args.unitStakeKr ?? 100;
  const odds = args.odds.filter((o) => o > 1 && o < 80);
  let product = 1;
  for (const o of odds) product *= o;
  const minKr = minPayoutForProduct("hockey9");
  const estimatedKr = Math.round(stake * product);
  const highKr = estimatedKr;
  const lowKr = estimatedKr;
  const meetsMin = highKr >= minKr && odds.length >= 9;
  return {
    estimatedKr,
    lowKr,
    highKr,
    oddsProduct: Math.round(product * 100) / 100,
    folkShare: 0,
    oddsBasedKr: estimatedKr,
    folkBasedKr: estimatedKr,
    meetsMin,
    minKr,
    note: meetsMin
      ? `Hockey 9 · golv ${minKr.toLocaleString("sv-SE")} kr · högsta ~${highKr.toLocaleString("sv-SE")} kr vid 9 rätt (oddsprodukt ${String(Math.round(product * 10) / 10).replace(".", ",")}).`
      : `Hockey 9 · högsta ~${highKr.toLocaleString("sv-SE")} kr – under golvet ${minKr.toLocaleString("sv-SE")} kr.`,
  };
}

function hockeyOutcomeOdds(
  oddsByOutcome: Partial<Record<Outcome, number | null | undefined>>,
  o: Outcome
): number | null {
  const v = oddsByOutcome[o];
  return v != null && v > 1 && v < 80 ? v : null;
}

/**
 * Hockey 9 egen rad: spann lägsta–högsta vid gardering (100 kr × oddsprodukt).
 * En kombination = en niofalt; kostnad = antal kombinationer × 100 kr.
 */
export function estimateHockey9PayoutRange(args: {
  /** Per match: valda tecken + odds 1/X/2. */
  legs: Array<{
    outcomes: Outcome[];
    oddsByOutcome: Partial<Record<Outcome, number | null | undefined>>;
  }>;
  unitStakeKr?: number;
}): MaxPayoutEstimate & { rows: number; costKr: number } {
  const stake = args.unitStakeKr ?? 100;
  const minKr = minPayoutForProduct("hockey9");
  const legs = args.legs.filter((l) => l.outcomes.length > 0);
  let lowProduct = 1;
  let highProduct = 1;
  let rows = 1;
  let used = 0;

  for (const leg of legs) {
    const oddsList = leg.outcomes
      .map((o) => hockeyOutcomeOdds(leg.oddsByOutcome, o))
      .filter((v): v is number => v != null);
    if (!oddsList.length) continue;
    used++;
    rows *= leg.outcomes.length;
    lowProduct *= Math.min(...oddsList);
    highProduct *= Math.max(...oddsList);
  }

  if (used === 0) {
    return {
      estimatedKr: 0,
      lowKr: 0,
      highKr: 0,
      oddsProduct: 1,
      folkShare: 0,
      oddsBasedKr: 0,
      folkBasedKr: 0,
      meetsMin: false,
      minKr,
      note: "Välj nio matcher och tecken för utdelningsspann.",
      rows: 0,
      costKr: 0,
    };
  }

  const lowKr = Math.round(stake * lowProduct);
  const highKr = Math.round(stake * highProduct);
  const estimatedKr = blendPayoutKr(lowKr, highKr);
  const meetsMin = highKr >= minKr && used >= 9;
  const costKr = Math.round(rows * stake);
  return {
    estimatedKr,
    lowKr: Math.min(lowKr, highKr),
    highKr: Math.max(lowKr, highKr),
    oddsProduct: Math.round(highProduct * 100) / 100,
    folkShare: 0,
    oddsBasedKr: highKr,
    folkBasedKr: highKr,
    meetsMin,
    minKr,
    note: meetsMin
      ? `Hockey 9 · golv ${minKr.toLocaleString("sv-SE")} kr · spann ~${Math.min(lowKr, highKr).toLocaleString("sv-SE")}–${Math.max(lowKr, highKr).toLocaleString("sv-SE")} kr (${rows} komb. × ${stake} kr).`
      : `Hockey 9 · spann ~${Math.min(lowKr, highKr).toLocaleString("sv-SE")}–${Math.max(lowKr, highKr).toLocaleString("sv-SE")} kr – under golvet ${minKr.toLocaleString("sv-SE")} kr.`,
    rows,
    costKr,
  };
}

/**
 * På enkelmatcher: byt till näst bästa utgång om det lyfter
 * beräknad utdelning mot produktens golv (ingen tak).
 * protectHitRate: PP/Topp – byt aldrig bort starka enklar (jakt på 8 rätt).
 */
export function liftPicksTowardMinPayout(args: {
  product: string;
  matches: MatchAnalysis[];
  picks: SystemPick[];
  netSale: string | number | null | undefined;
  rowPrice: number;
  /** Modellscore per eventNumber → Outcome → 0–1 */
  outcomeScore: (m: MatchAnalysis, o: Outcome) => number;
  /** true = träff före utdelning (Powerplay/Topptipset). */
  protectHitRate?: boolean;
}): { picks: SystemPick[]; estimate: MaxPayoutEstimate } {
  let picks = args.picks.map((p) => ({ ...p, outcomes: [...p.outcomes] }));
  let estimate = estimateMaxPayout({
    product: args.product,
    matches: args.matches,
    picks,
    netSale: args.netSale,
    rowPrice: args.rowPrice,
  });
  if (estimate.meetsMin) return { picks, estimate };

  const protect = args.protectHitRate === true;
  // PP/Topp: utdelningslyft får inte kosta 8-rätt – behåll tipset
  if (protect) return { picks, estimate };

  const byEvent = new Map(args.matches.map((m) => [m.eventNumber, m]));
  const order = [...picks.keys()].sort((ia, ib) => {
    const ma = byEvent.get(picks[ia]!.eventNumber);
    const mb = byEvent.get(picks[ib]!.eventNumber);
    if (!ma || !mb) return 0;
    const oa = primaryOutcomeForPayout(picks[ia]!, ma, "high");
    const ob = primaryOutcomeForPayout(picks[ib]!, mb, "high");
    const oddsa = outcomeOdds(ma.odds, oa) ?? 1;
    const oddsb = outcomeOdds(mb.odds, ob) ?? 1;
    return oddsa - oddsb; // lyft först korta favoriter
  });

  for (const idx of order) {
    if (estimate.meetsMin) break;
    const pick = picks[idx]!;
    if (pick.cover !== "enkel" || pick.outcomes.length !== 1) continue;
    const m = byEvent.get(pick.eventNumber);
    if (!m) continue;
    const current = pick.outcomes[0]!;
    const currentScore = args.outcomeScore(m, current);
    const alts = (["1", "X", "2"] as Outcome[])
      .filter((o) => o !== current)
      .map((o) => ({
        o,
        score: args.outcomeScore(m, o),
        odds: outcomeOdds(m.odds, o) ?? 1,
      }))
      .filter(
        (a) =>
          a.score >= 0.36 &&
          a.score + 0.02 >= currentScore &&
          a.odds > (outcomeOdds(m.odds, current) ?? 1) * 1.08
      )
      .sort((a, b) => b.score * 2 + b.odds * 0.05 - (a.score * 2 + a.odds * 0.05));
    for (const alt of alts) {
      const trial = picks.map((p, i) =>
        i === idx
          ? {
              ...p,
              outcomes: [alt.o],
              reason: `enkel ${alt.o} (utdelningslyft) – ${p.reason}`,
            }
          : p
      );
      const next = estimateMaxPayout({
        product: args.product,
        matches: args.matches,
        picks: trial,
        netSale: args.netSale,
        rowPrice: args.rowPrice,
      });
      if (next.highKr > estimate.highKr) {
        picks = trial;
        estimate = next;
        if (estimate.meetsMin) break;
      }
    }
  }

  return { picks, estimate };
}

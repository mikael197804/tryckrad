/**
 * Nation-/ligaprofiler: oddsutfall och tabelltänk skiljer sig mellan t.ex.
 * NHL vs SHL, Premier League vs Allsvenskan. Analys ska inte blanda dem.
 */

export type LeagueFamily =
  | "nhl"
  | "shl"
  | "hockey_europe"
  | "hockey_other"
  | "england"
  | "spain"
  | "italy"
  | "germany"
  | "france"
  | "sweden_fb"
  | "netherlands"
  | "portugal"
  | "belgium"
  | "scotland"
  | "usa_fb"
  | "europe_cups"
  | "other_fb";

export type LeagueProfile = {
  family: LeagueFamily;
  label: string;
  sport: "hockey" | "football";
  /** Kort beskrivning som syns i tipsskäl. */
  note: string;
  /**
   * Typisk draw-/kryssfrekvens (0–1) i regulation / 90 min.
   * Högre → mer X-vikt i scoring och bredare X-oddsband.
   */
  drawRate: number;
  /** Favoritodds som känns “spelbara” i den här ligan. */
  favOddsMin: number;
  favOddsMax: number;
  /** X-oddsband som ofta är värde (inte ultrakorta/långa). */
  xOddsMin: number;
  xOddsMax: number;
  /** Max odds för huvudtips (högre i kaosligor). */
  pickOddsMax: number;
  /** Poänglucka för “comfortable” i tabellen (NHL behöver större gap). */
  comfortPointGap: number;
  /** Hur starkt jämn tabellplacering lyfter X (0–1 skala i scoring). */
  closeRankXBoost: number;
  /** Hur starkt “comfortable” lyfter kryssrisk. */
  comfortXBoost: number;
  /** Travel/fatigue-vikt (NHL högre). */
  fatigueWeight: number;
  /** Paritet: högre → straffa ultrakorta favoriter mer. */
  parity: number;
  /** Score-bonus för tipp i den här familjen. */
  scoreBoost: number;
};

const NHL: LeagueProfile = {
  family: "nhl",
  label: "NHL",
  sport: "hockey",
  note: "NHL: hög paritet, OT/SO finns men tipset är regulation – X mer sällan än SHL; resor och jämnhet gör korta favoriter riskabla",
  drawRate: 0.18,
  favOddsMin: 1.45,
  favOddsMax: 2.25,
  xOddsMin: 3.6,
  xOddsMax: 4.9,
  pickOddsMax: 4.2,
  comfortPointGap: 10,
  closeRankXBoost: 0.03,
  comfortXBoost: 0.025,
  fatigueWeight: 1.35,
  parity: 0.85,
  scoreBoost: 8,
};

const SHL: LeagueProfile = {
  family: "shl",
  label: "SHL",
  sport: "hockey",
  note: "SHL: tät 14-lagsserie, fler regulation-kryss, tabellplacering väger tungt",
  drawRate: 0.24,
  favOddsMin: 1.35,
  favOddsMax: 2.05,
  xOddsMin: 3.2,
  xOddsMax: 4.4,
  pickOddsMax: 4.0,
  comfortPointGap: 5,
  closeRankXBoost: 0.055,
  comfortXBoost: 0.05,
  fatigueWeight: 1.0,
  parity: 0.7,
  scoreBoost: 8,
};

const HOCKEY_EUROPE: LeagueProfile = {
  family: "hockey_europe",
  label: "Europeisk hockey",
  sport: "hockey",
  note: "Liiga/KHL/DEL/NLA/HA: europeiskt tabelltänk, mer kryss än NHL men oftast lägre tempo än SHL-toppen",
  drawRate: 0.22,
  favOddsMin: 1.38,
  favOddsMax: 2.15,
  xOddsMin: 3.3,
  xOddsMax: 4.6,
  pickOddsMax: 4.2,
  comfortPointGap: 6,
  closeRankXBoost: 0.045,
  comfortXBoost: 0.04,
  fatigueWeight: 0.95,
  parity: 0.65,
  scoreBoost: 5,
};

const HOCKEY_OTHER: LeagueProfile = {
  family: "hockey_other",
  label: "Övrig hockey",
  sport: "hockey",
  note: "Övrig hockey: försiktigare oddsband, svagare tabellsignal",
  drawRate: 0.2,
  favOddsMin: 1.4,
  favOddsMax: 2.1,
  xOddsMin: 3.4,
  xOddsMax: 4.7,
  pickOddsMax: 4.4,
  comfortPointGap: 6,
  closeRankXBoost: 0.035,
  comfortXBoost: 0.03,
  fatigueWeight: 0.9,
  parity: 0.6,
  scoreBoost: 2,
};

const ENGLAND: LeagueProfile = {
  family: "england",
  label: "England",
  sport: "football",
  note: "England: högt tempo, färre kryss än Sydeuropa, korta favoriter ofta fälla i PL/Championship",
  drawRate: 0.24,
  favOddsMin: 1.4,
  favOddsMax: 1.95,
  xOddsMin: 3.0,
  xOddsMax: 3.6,
  pickOddsMax: 5.2,
  comfortPointGap: 6,
  closeRankXBoost: 0.04,
  comfortXBoost: 0.035,
  fatigueWeight: 1.05,
  parity: 0.75,
  scoreBoost: 6,
};

const SPAIN: LeagueProfile = {
  family: "spain",
  label: "Spanien",
  sport: "football",
  note: "La Liga: lågt block/skrällrisk (Madrid–Alavés-typ) – ultrakorta favoriter mot fembackslinje är fälla; mer kontroll/kryss än PL",
  drawRate: 0.28,
  favOddsMin: 1.4,
  favOddsMax: 1.95,
  xOddsMin: 2.85,
  xOddsMax: 3.5,
  pickOddsMax: 5.0,
  comfortPointGap: 7,
  closeRankXBoost: 0.05,
  comfortXBoost: 0.045,
  fatigueWeight: 0.95,
  parity: 0.55,
  scoreBoost: 6,
};

const ITALY: LeagueProfile = {
  family: "italy",
  label: "Italien",
  sport: "football",
  note: "Serie A: högst kryssandel bland storligorna – X och lågmål väger tyngre",
  drawRate: 0.3,
  favOddsMin: 1.38,
  favOddsMax: 1.95,
  xOddsMin: 2.75,
  xOddsMax: 3.4,
  pickOddsMax: 5.0,
  comfortPointGap: 6,
  closeRankXBoost: 0.055,
  comfortXBoost: 0.05,
  fatigueWeight: 0.95,
  parity: 0.6,
  scoreBoost: 6,
};

const GERMANY: LeagueProfile = {
  family: "germany",
  label: "Tyskland",
  sport: "football",
  note: "Bundesliga: mer mål, färre 0–0 – favoriter oftare öppna men underdog-mål vanliga",
  drawRate: 0.24,
  favOddsMin: 1.35,
  favOddsMax: 1.9,
  xOddsMin: 3.05,
  xOddsMax: 3.7,
  pickOddsMax: 5.2,
  comfortPointGap: 6,
  closeRankXBoost: 0.035,
  comfortXBoost: 0.03,
  fatigueWeight: 1.0,
  parity: 0.65,
  scoreBoost: 6,
};

const FRANCE: LeagueProfile = {
  family: "france",
  label: "Frankrike",
  sport: "football",
  note: "Ligue 1: mer lågmål/kryss än PL, PSG-favoriter ofta för korta",
  drawRate: 0.27,
  favOddsMin: 1.4,
  favOddsMax: 1.95,
  xOddsMin: 2.9,
  xOddsMax: 3.55,
  pickOddsMax: 5.2,
  comfortPointGap: 7,
  closeRankXBoost: 0.045,
  comfortXBoost: 0.04,
  fatigueWeight: 0.95,
  parity: 0.55,
  scoreBoost: 5,
};

const SWEDEN_FB: LeagueProfile = {
  family: "sweden_fb",
  label: "Sverige",
  sport: "football",
  note: "Allsvenskan/Superettan: liten serie, tabellgap och form väger tungt, mer paritet mitt i tabellen",
  drawRate: 0.27,
  favOddsMin: 1.45,
  favOddsMax: 2.05,
  xOddsMin: 2.9,
  xOddsMax: 3.5,
  pickOddsMax: 5.5,
  comfortPointGap: 5,
  closeRankXBoost: 0.055,
  comfortXBoost: 0.05,
  fatigueWeight: 0.9,
  parity: 0.8,
  scoreBoost: 7,
};

const NETHERLANDS: LeagueProfile = {
  family: "netherlands",
  label: "Nederländerna",
  sport: "football",
  note: "Eredivisie: målrikt, stora favoriter ofta vinner – X mindre värt än i Sydeuropa",
  drawRate: 0.22,
  favOddsMin: 1.3,
  favOddsMax: 1.85,
  xOddsMin: 3.2,
  xOddsMax: 3.9,
  pickOddsMax: 5.0,
  comfortPointGap: 7,
  closeRankXBoost: 0.03,
  comfortXBoost: 0.025,
  fatigueWeight: 0.95,
  parity: 0.5,
  scoreBoost: 5,
};

const PORTUGAL: LeagueProfile = {
  family: "portugal",
  label: "Portugal",
  sport: "football",
  note: "Primeira: topp 3 ofta dominerar – tabellgap stort, undvik korta hemmakryss",
  drawRate: 0.25,
  favOddsMin: 1.35,
  favOddsMax: 1.9,
  xOddsMin: 3.0,
  xOddsMax: 3.65,
  pickOddsMax: 5.2,
  comfortPointGap: 8,
  closeRankXBoost: 0.035,
  comfortXBoost: 0.03,
  fatigueWeight: 0.95,
  parity: 0.45,
  scoreBoost: 5,
};

const BELGIUM: LeagueProfile = {
  family: "belgium",
  label: "Belgien",
  sport: "football",
  note: "Pro League: ojämn kvalitet, underdogs och X mer levande än odds antyder",
  drawRate: 0.26,
  favOddsMin: 1.4,
  favOddsMax: 2.0,
  xOddsMin: 2.95,
  xOddsMax: 3.6,
  pickOddsMax: 5.4,
  comfortPointGap: 6,
  closeRankXBoost: 0.045,
  comfortXBoost: 0.04,
  fatigueWeight: 1.0,
  parity: 0.7,
  scoreBoost: 4,
};

const SCOTLAND: LeagueProfile = {
  family: "scotland",
  label: "Skottland",
  sport: "football",
  note: "Premiership: Celtic/Rangers-favoriter ofta för korta – övriga matcher mer öppna",
  drawRate: 0.25,
  favOddsMin: 1.45,
  favOddsMax: 2.0,
  xOddsMin: 3.0,
  xOddsMax: 3.7,
  pickOddsMax: 5.5,
  comfortPointGap: 8,
  closeRankXBoost: 0.04,
  comfortXBoost: 0.035,
  fatigueWeight: 1.0,
  parity: 0.55,
  scoreBoost: 4,
};

const USA_FB: LeagueProfile = {
  family: "usa_fb",
  label: "MLS",
  sport: "football",
  note: "MLS: hög paritet, resa/vila, hemmastyrka – undvik europeiskt tabelltänk 1:1",
  drawRate: 0.26,
  favOddsMin: 1.5,
  favOddsMax: 2.15,
  xOddsMin: 3.0,
  xOddsMax: 3.7,
  pickOddsMax: 5.5,
  comfortPointGap: 8,
  closeRankXBoost: 0.03,
  comfortXBoost: 0.025,
  fatigueWeight: 1.25,
  parity: 0.85,
  scoreBoost: 3,
};

const EUROPE_CUPS: LeagueProfile = {
  family: "europe_cups",
  label: "Europacup",
  sport: "football",
  note: "CL/EL: rotationsrisk och taktisk kryss – favoritodds ljuger oftare",
  drawRate: 0.26,
  favOddsMin: 1.45,
  favOddsMax: 2.1,
  xOddsMin: 3.1,
  xOddsMax: 3.8,
  pickOddsMax: 5.5,
  comfortPointGap: 6,
  closeRankXBoost: 0.04,
  comfortXBoost: 0.04,
  fatigueWeight: 1.15,
  parity: 0.7,
  scoreBoost: 4,
};

const OTHER_FB: LeagueProfile = {
  family: "other_fb",
  label: "Övrig fotboll",
  sport: "football",
  note: "Övrig liga: generellt europeiskt 1X2-tänk utan stark nationssignal",
  drawRate: 0.26,
  favOddsMin: 1.4,
  favOddsMax: 1.95,
  xOddsMin: 2.9,
  xOddsMax: 3.55,
  pickOddsMax: 5.5,
  comfortPointGap: 6,
  closeRankXBoost: 0.04,
  comfortXBoost: 0.035,
  fatigueWeight: 1.0,
  parity: 0.65,
  scoreBoost: 1,
};

function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

/** Hockey: NHL ≠ SHL ≠ Liiga/HA – olika odds och tabell. */
export function resolveHockeyProfile(
  league: string,
  country = ""
): LeagueProfile {
  const l = norm(league);
  const c = norm(country);
  if (/^nhl$/.test(l) || (l.includes("nhl") && !l.includes("ahl"))) return NHL;
  if (/^shl$/.test(l) || l === "swedish hockey league") return SHL;
  if (
    /hockeyallsvenskan|liiga|khl|extraliga|nla|nlb|del\b|ice hockey league|tipsport|swiss/.test(
      l
    ) ||
    /finland|tjeckien|schweiz|switzerland|tyskland|germany|ryssland|russia|osterrike|austria/.test(
      c
    )
  ) {
    return HOCKEY_EUROPE;
  }
  if (/sverige|sweden/.test(c) && /hockey|ishockey/.test(l)) return SHL;
  if (/usa|canada|kanada/.test(c)) return NHL;
  return HOCKEY_OTHER;
}

/** Fotboll: nation styr odds-/kryss-/tabelltänk. */
export function resolveFootballProfile(
  league: string,
  country = ""
): LeagueProfile {
  const l = norm(league);
  const c = norm(country);

  if (/champions league|europa league|conference league|uefa/.test(l)) {
    return EUROPE_CUPS;
  }
  if (
    /premier league|championship|league one|league two|fa cup|efl|national league/.test(
      l
    ) ||
    /england|storbritannien|united kingdom/.test(c)
  ) {
    return ENGLAND;
  }
  if (/la liga|laliga|segunda|copa del rey/.test(l) || /spanien|spain/.test(c)) {
    return SPAIN;
  }
  if (/serie a|serie b|coppa italia/.test(l) || /italien|italy/.test(c)) {
    return ITALY;
  }
  if (/bundesliga|2\.?\s*bundesliga|dfb/.test(l) || /tyskland|germany/.test(c)) {
    return GERMANY;
  }
  if (/ligue 1|ligue 2|coupe de france/.test(l) || /frankrike|france/.test(c)) {
    return FRANCE;
  }
  if (
    /allsvenskan|superettan|ettan|svenska cup/.test(l) ||
    /sverige|sweden/.test(c)
  ) {
    return SWEDEN_FB;
  }
  if (
    /eredivisie|eerste|keuken/.test(l) ||
    /nederlanderna|nederländerna|netherlands|holland/.test(c)
  ) {
    return NETHERLANDS;
  }
  if (
    /primeira|liga portugal|liga 2/.test(l) ||
    /portugal/.test(c)
  ) {
    return PORTUGAL;
  }
  if (/pro league|jupiler|challenger/.test(l) || /belgien|belgium/.test(c)) {
    return BELGIUM;
  }
  if (/scottish|premiership/.test(l) || /skottland|scotland/.test(c)) {
    return SCOTLAND;
  }
  if (/^mls$|major league soccer|usl/.test(l) || /usa|forenta staterna/.test(c)) {
    return USA_FB;
  }
  return OTHER_FB;
}

export function resolveLeagueProfile(args: {
  sport: "hockey" | "football";
  league: string;
  country?: string;
}): LeagueProfile {
  return args.sport === "hockey"
    ? resolveHockeyProfile(args.league, args.country || "")
    : resolveFootballProfile(args.league, args.country || "");
}

/** Straffa ultrakorta favoriter mer i höga paritetsligor (NHL, MLS, Allsvenskan). */
export function shortFavouritePenalty(
  favOdds: number,
  profile: LeagueProfile
): number {
  if (favOdds >= 1.45) return 0;
  const tooShort = 1.45 - favOdds;
  return tooShort * 18 * profile.parity;
}

/** Justera favorit-/X-band mot ligaprofil. */
export function profileOddsBands(profile: LeagueProfile): {
  favMin: number;
  favMax: number;
  xMin: number;
  xMax: number;
  pickMax: number;
} {
  return {
    favMin: profile.favOddsMin,
    favMax: profile.favOddsMax,
    xMin: profile.xOddsMin,
    xMax: profile.xOddsMax,
    pickMax: profile.pickOddsMax,
  };
}

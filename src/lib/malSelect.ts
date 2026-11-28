import type { MatchAnalysis } from "./types";
import { overMarketValue } from "./valueOdds";

/** Engelska lagre divisioner – ofta mer öppna matcher än PL-favoriter. */
export function isEnglishLowerLeague(league: string): boolean {
  const l = league.toLowerCase();
  return (
    l.includes("league one") ||
    l.includes("league two") ||
    l.includes("league 1") ||
    l.includes("league 2") ||
    l.includes("national league")
  );
}

/**
 * Kort hemmfavorit med dämpad målbild (Leicester/Harrogate-typen)
 * – ofta 1–0, sällan bland de 8 målrikaste.
 */
export function isShortFavouriteTrap(m: MatchAnalysis): boolean {
  const o1 = m.odds.one;
  const xg = m.goals.expectedGoals ?? 0;
  const ov25 = m.goals.over25ProbPct ?? 0;
  if (o1 == null || o1 > 1.55) return false;
  return xg < 2.9 && ov25 < 60;
}

/** Bortamål / öppet spel – lyfter Måltipset-rank vid lika. */
export function hasAwayGoalUpside(m: MatchAnalysis): boolean {
  if (m.goals.awayAttackNeed === "high") return true;
  if ((m.goals.over25ProbPct ?? 0) >= 62) return true;
  if ((m.goals.expectedGoals ?? 0) >= 3.0) return true;
  return false;
}

export type MalScoreBreakdown = {
  score: number;
  trap: boolean;
  lowerLeague: boolean;
  awayUpside: boolean;
  note: string;
};

/** Poäng för Måltipset-rangordning (högre = mer trolig bland topp 8). */
export function maltipsetScore(m: MatchAnalysis): MalScoreBreakdown {
  let s = m.goals.expectedGoals ?? 0;
  const ov = overMarketValue({
    overOdds: m.goals.mainLineOverOdds,
    modelProb:
      m.goals.over25ProbPct != null ? m.goals.over25ProbPct / 100 : null,
  });
  if (ov.isValue) s += 0.18;
  if (m.goals.equalizer.level === "strong") s += 0.22;
  else if (m.goals.equalizer.level === "medium") s += 0.1;
  else s -= 0.08;

  const trap = isShortFavouriteTrap(m);
  const lowerLeague = isEnglishLowerLeague(m.league);
  const awayUpside = hasAwayGoalUpside(m);

  if (trap) s -= 0.38;
  if (lowerLeague) s += 0.14;
  if (lowerLeague && awayUpside) s += 0.22;
  else if (awayUpside) s += 0.12;

  const bits: string[] = [];
  if (trap) bits.push("favoritfälla (lågt mål-tak)");
  if (lowerLeague && awayUpside) bits.push("lagre liga · bortamålspotential");
  else if (lowerLeague) bits.push("lagre liga");
  else if (awayUpside) bits.push("bortamålspotential");
  if (ov.note) bits.push(ov.note);

  return {
    score: s,
    trap,
    lowerLeague,
    awayUpside,
    note: bits.join(" · ") || m.goals.note,
  };
}

export function rankByMaltipsetScore(matches: MatchAnalysis[]): MatchAnalysis[] {
  return [...matches].sort((a, b) => {
    const sa = maltipsetScore(a);
    const sb = maltipsetScore(b);
    if (sb.score !== sa.score) return sb.score - sa.score;
    const oa = a.goals.over25ProbPct ?? 0;
    const ob = b.goals.over25ProbPct ?? 0;
    if (ob !== oa) return ob - oa;
    // Vid lika: hellre lagre liga / bortamål (SvS-tiebreak-anda)
    const la = isEnglishLowerLeague(a.league) ? 1 : 0;
    const lb = isEnglishLowerLeague(b.league) ? 1 : 0;
    if (lb !== la) return lb - la;
    return a.eventNumber - b.eventNumber;
  });
}

/**
 * R14: 14 markeringar. Byt ut upp till 2 favoritfällor mot lagre
 * matcher med bortamålspotential (lärdom från 6/8-checken).
 */
export function selectMalR14(matches: MatchAnalysis[]): {
  selected: MatchAnalysis[];
  swappedOut: MatchAnalysis[];
  swappedIn: MatchAnalysis[];
  tipLines: string[];
} {
  const ranked = rankByMaltipsetScore(matches);
  if (ranked.length <= 14) {
    return {
      selected: ranked,
      swappedOut: [],
      swappedIn: [],
      tipLines: [
        "R14: alla matcher markerade (färre än 14 på kupongen).",
        "Byt gärna 1–2 säkra favoriter mot lagre matcher med bortamålspotential.",
      ],
    };
  }

  const selected = ranked.slice(0, 14);
  const rest = ranked.slice(14);
  const traps = selected.filter((m) => isShortFavouriteTrap(m));
  const bombs = rest.filter(
    (m) => isEnglishLowerLeague(m.league) && hasAwayGoalUpside(m)
  );
  const altBombs = rest.filter(
    (m) =>
      !bombs.includes(m) &&
      (hasAwayGoalUpside(m) || isEnglishLowerLeague(m.league))
  );
  const pool = [...bombs, ...altBombs];

  const swappedOut: MatchAnalysis[] = [];
  const swappedIn: MatchAnalysis[] = [];
  const maxSwap = Math.min(2, traps.length, pool.length);

  for (let i = 0; i < maxSwap; i++) {
    const out = traps[i];
    const inn = pool[i];
    const idx = selected.findIndex((m) => m.eventNumber === out.eventNumber);
    if (idx < 0) continue;
    selected[idx] = inn;
    swappedOut.push(out);
    swappedIn.push(inn);
  }

  selected.sort((a, b) => a.eventNumber - b.eventNumber);

  const tipLines = [
    "R14: 14 markeringar · C(14,8) rader. Tippar de målrikaste med bredare nät.",
    "Byt ut 1–2 “säkra” favoriter (lågt mål-tak) mot lagre matcher med bortamålspotential — där fanns 7:an och 8:an senast.",
  ];
  if (swappedOut.length) {
    tipLines.push(
      `Bytte ut: ${swappedOut
        .map((m) => `#${m.eventNumber} ${m.description}`)
        .join(", ")} → in: ${swappedIn
        .map((m) => `#${m.eventNumber} ${m.description}`)
        .join(", ")}.`
    );
  } else {
    tipLines.push(
      "Inga tydliga favoritfällor i topp 14 — behåller modellens rangordning."
    );
  }

  return { selected, swappedOut, swappedIn, tipLines };
}

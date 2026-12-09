import type { OddsetCandidate } from "./oddset";
import { learnFromSettledTips } from "./oddsetLearning";
import {
  lookupFirstHalfStats,
  lookupMatchCards,
  lookupMatchCorners,
  lookupMatchScore,
} from "./oddsetSettle";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";

export type OddsetOutcome = "pending" | "live" | "won" | "lost";

export type OddsetTrackedTip = OddsetCandidate & {
  tippedAt: string;
  outcome: OddsetOutcome;
  homeGoals: number | null;
  awayGoals: number | null;
  totalGoals: number | null;
  yellowCards?: number | null;
  redCards?: number | null;
  corners?: number | null;
  settledAt: string | null;
  resultNote: string | null;
};

/** Pågående tips: 24 h. Avgjorda: 14 dagar (statistik). */
const PENDING_RETENTION_MS = 24 * 60 * 60 * 1000;
const SETTLED_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
const STORE_PATH = path.join("/tmp", "mikaels-oddset-history.json");

export function oddsetTipKey(
  t: Pick<OddsetCandidate, "eventId" | "market" | "pick1x2" | "line">
): string {
  if (t.market === "1x2") {
    return `${t.eventId}:1x2:${t.pick1x2 || "?"}`;
  }
  if (t.market === "yellow_cards") {
    return `${t.eventId}:yellow_cards:${t.line ?? "?"}`;
  }
  if (t.market === "corners") {
    return `${t.eventId}:corners:${t.line ?? "?"}`;
  }
  if (t.market === "red_card") {
    return `${t.eventId}:red_card`;
  }
  if (t.market === "fh_goals") {
    return `${t.eventId}:fh_goals:${t.line ?? "?"}`;
  }
  if (t.market === "fh_yellow_cards") {
    return `${t.eventId}:fh_yellow_cards:${t.line ?? "?"}`;
  }
  if (t.market === "fh_corners") {
    return `${t.eventId}:fh_corners:${t.line ?? "?"}`;
  }
  if (t.market === "fh_red_card") {
    return `${t.eventId}:fh_red_card`;
  }
  return `${t.eventId}:${t.market || "over_1_5"}`;
}

type GlobalStore = {
  tips: OddsetTrackedTip[];
  loaded: boolean;
};

function store(): GlobalStore {
  const g = globalThis as typeof globalThis & {
    __mikaelsOddsetHistory?: GlobalStore;
  };
  if (!g.__mikaelsOddsetHistory) {
    g.__mikaelsOddsetHistory = { tips: [], loaded: false };
  }
  return g.__mikaelsOddsetHistory;
}

function prune(tips: OddsetTrackedTip[], now = Date.now()): OddsetTrackedTip[] {
  return tips.filter((t) => {
    const kick = Date.parse(t.kickoff);
    // Avspark senaste 24 h → behåll alltid (gårdagens matcher i Resultat)
    if (
      Number.isFinite(kick) &&
      kick <= now &&
      now - kick <= PENDING_RETENTION_MS
    ) {
      return true;
    }
    if (t.outcome === "won" || t.outcome === "lost") {
      const settled = t.settledAt ? Date.parse(t.settledAt) : NaN;
      const at = Number.isFinite(settled)
        ? settled
        : Number.isFinite(kick)
          ? kick
          : Date.parse(t.tippedAt);
      return Number.isFinite(at) && now - at <= SETTLED_RETENTION_MS;
    }
    const tipped = Date.parse(t.tippedAt);
    const at =
      Number.isFinite(kick) && Number.isFinite(tipped)
        ? Math.max(kick, tipped)
        : Number.isFinite(kick)
          ? kick
          : tipped;
    return Number.isFinite(at) && now - at <= PENDING_RETENTION_MS;
  });
}

async function ensureLoaded(): Promise<void> {
  const s = store();
  if (s.loaded) return;
  s.loaded = true;
  try {
    const raw = await readFile(STORE_PATH, "utf8");
    const parsed = JSON.parse(raw) as { tips?: OddsetTrackedTip[] };
    if (Array.isArray(parsed.tips)) {
      s.tips = prune(parsed.tips);
    }
  } catch {
    // ingen fil ännu / ephemeral FS
  }
}

async function persist(): Promise<void> {
  const s = store();
  s.tips = prune(s.tips);
  try {
    await mkdir(path.dirname(STORE_PATH), { recursive: true });
    await writeFile(
      STORE_PATH,
      JSON.stringify({ tips: s.tips, savedAt: new Date().toISOString() }),
      "utf8"
    );
  } catch {
    // Vercel /tmp kan faila – minnet räcker för warm instances
  }
}

function outcomeRank(o: OddsetOutcome | undefined): number {
  if (o === "won" || o === "lost") return 3;
  if (o === "live") return 2;
  return 1;
}

function toTracked(
  c: OddsetCandidate & Partial<OddsetTrackedTip>,
  tippedAt: string,
  prev?: OddsetTrackedTip
): OddsetTrackedTip {
  const incomingOutcome = (c.outcome as OddsetOutcome | undefined) || "pending";
  const preferIncoming =
    outcomeRank(incomingOutcome) >= outcomeRank(prev?.outcome);
  const outcome = preferIncoming
    ? incomingOutcome
    : prev?.outcome || "pending";
  const useIncomingScore = preferIncoming && incomingOutcome !== "pending";
  return {
    ...c,
    tippedAt: prev?.tippedAt || tippedAt,
    outcome,
    homeGoals: useIncomingScore
      ? (c.homeGoals ?? prev?.homeGoals ?? null)
      : (prev?.homeGoals ?? c.homeGoals ?? null),
    awayGoals: useIncomingScore
      ? (c.awayGoals ?? prev?.awayGoals ?? null)
      : (prev?.awayGoals ?? c.awayGoals ?? null),
    totalGoals: useIncomingScore
      ? (c.totalGoals ?? prev?.totalGoals ?? null)
      : (prev?.totalGoals ?? c.totalGoals ?? null),
    settledAt: useIncomingScore
      ? (c.settledAt ?? prev?.settledAt ?? null)
      : (prev?.settledAt ?? c.settledAt ?? null),
    resultNote: useIncomingScore
      ? (c.resultNote ?? prev?.resultNote ?? null)
      : (prev?.resultNote ?? c.resultNote ?? null),
  };
}

/** Spara/uppdatera tips (pågående 24 h, avgjorda 14 dagar). */
export async function rememberOddsetTips(
  selected: OddsetCandidate[],
  tippedAt = new Date().toISOString()
): Promise<void> {
  await ensureLoaded();
  const s = store();
  const byId = new Map(s.tips.map((t) => [oddsetTipKey(t), t]));
  for (const c of selected) {
    const key = oddsetTipKey(c);
    const prev = byId.get(key);
    byId.set(key, toTracked(c, tippedAt, prev));
  }
  s.tips = prune([...byId.values()]);
  await persist();
}

/** Importera tips från klientens localStorage (överlever cold start). */
export async function importOddsetTips(
  tips: Array<OddsetCandidate & { tippedAt?: string }>
): Promise<void> {
  await ensureLoaded();
  const s = store();
  const byId = new Map(s.tips.map((t) => [oddsetTipKey(t), t]));
  const nowIso = new Date().toISOString();
  for (const raw of tips) {
    if (!raw?.eventId || !raw.home || !raw.away || !raw.kickoff) continue;
    const tippedAt = raw.tippedAt || nowIso;
    const key = oddsetTipKey(raw);
    const prev = byId.get(key);
    const candidate = toTracked(
      raw,
      tippedAt,
      prev ? { ...prev, tippedAt: prev.tippedAt } : undefined
    );
    // Låt prune avgöra retention (avgjorda behålls längre)
    if (!prune([candidate]).length) continue;
    byId.set(key, candidate);
  }
  s.tips = prune([...byId.values()]);
  await persist();
}

function applyScore(
  tip: OddsetTrackedTip,
  score: NonNullable<Awaited<ReturnType<typeof lookupMatchScore>>>
): OddsetTrackedTip {
  const is1x2 = tip.market === "1x2";
  const pick = tip.pick1x2;

  if (score.status === "live") {
    let liveNote = `Live ${score.homeGoals}–${score.awayGoals}`;
    if (is1x2 && pick) {
      liveNote += ` · tippat ${pick}`;
    } else {
      liveNote += ` · ${
        score.overLineHit ? "Över 1,5 redan inne" : "väntar på fler mål"
      }`;
    }
    return {
      ...tip,
      outcome: "live",
      homeGoals: score.homeGoals,
      awayGoals: score.awayGoals,
      totalGoals: score.totalGoals,
      settledAt: null,
      resultNote: liveNote,
    };
  }

  if (is1x2 && pick) {
    const actual: "1" | "X" | "2" =
      score.homeGoals > score.awayGoals
        ? "1"
        : score.homeGoals < score.awayGoals
          ? "2"
          : "X";
    const won = actual === pick;
    return {
      ...tip,
      outcome: won ? "won" : "lost",
      homeGoals: score.homeGoals,
      awayGoals: score.awayGoals,
      totalGoals: score.totalGoals,
      settledAt: new Date().toISOString(),
      resultNote: won
        ? `Rätt · ${score.homeGoals}–${score.awayGoals} (1X2 ${pick})`
        : `Fel · ${score.homeGoals}–${score.awayGoals} (tippat ${pick}, blev ${actual})`,
    };
  }

  const outcome: OddsetOutcome = score.overLineHit ? "won" : "lost";
  return {
    ...tip,
    outcome,
    homeGoals: score.homeGoals,
    awayGoals: score.awayGoals,
    totalGoals: score.totalGoals,
    settledAt: new Date().toISOString(),
    resultNote: score.overLineHit
      ? `Rätt · ${score.homeGoals}–${score.awayGoals} (Över 1,5)`
      : `Fel · ${score.homeGoals}–${score.awayGoals} (Under 1,5)`,
  };
}

function applyCards(
  tip: OddsetTrackedTip,
  cards: NonNullable<Awaited<ReturnType<typeof lookupMatchCards>>>
): OddsetTrackedTip {
  if (tip.market === "red_card") {
    const hit = cards.redCards >= 1;
    if (cards.status === "live" && !hit) {
      return {
        ...tip,
        outcome: "live",
        yellowCards: cards.yellowCards,
        redCards: cards.redCards,
        settledAt: null,
        resultNote: `Live · ${cards.yellowCards} gula · ${cards.redCards} röda · väntar på rött`,
      };
    }
    return {
      ...tip,
      outcome: hit ? "won" : "lost",
      yellowCards: cards.yellowCards,
      redCards: cards.redCards,
      settledAt:
        cards.status === "final" || hit
          ? new Date().toISOString()
          : tip.settledAt,
      resultNote: hit
        ? `Rätt · ${cards.redCards} rött kort (${cards.yellowCards} gula)`
        : `Fel · inget rött kort (${cards.yellowCards} gula)`,
    };
  }

  // yellow_cards / antal kort Över linje
  const line = tip.line ?? 3.5;
  const points = cards.totalCardPoints;
  const hit = points > line;
  if (cards.status === "live" && !hit) {
    return {
      ...tip,
      outcome: "live",
      yellowCards: cards.yellowCards,
      redCards: cards.redCards,
      settledAt: null,
      resultNote: `Live · ${cards.yellowCards} gula · ${cards.redCards} röda (${points} kortpoäng) · Över ${String(line).replace(".", ",")}`,
    };
  }
  return {
    ...tip,
    outcome: hit ? "won" : "lost",
    yellowCards: cards.yellowCards,
    redCards: cards.redCards,
    settledAt:
      cards.status === "final" || hit
        ? new Date().toISOString()
        : tip.settledAt,
    resultNote: hit
      ? `Rätt · ${cards.yellowCards} gula · ${cards.redCards} röda (${points} > ${String(line).replace(".", ",")})`
      : `Fel · ${cards.yellowCards} gula · ${cards.redCards} röda (${points} ≤ ${String(line).replace(".", ",")})`,
  };
}

function applyCorners(
  tip: OddsetTrackedTip,
  corners: NonNullable<Awaited<ReturnType<typeof lookupMatchCorners>>>
): OddsetTrackedTip {
  const line = tip.line ?? 9.5;
  const total = corners.corners;
  const hit = total > line;
  if (corners.status === "live" && !hit) {
    return {
      ...tip,
      outcome: "live",
      corners: total,
      settledAt: null,
      resultNote: `Live · ${total} hörnor · Över ${String(line).replace(".", ",")}`,
    };
  }
  return {
    ...tip,
    outcome: hit ? "won" : "lost",
    corners: total,
    settledAt:
      corners.status === "final" || hit
        ? new Date().toISOString()
        : tip.settledAt,
    resultNote: hit
      ? `Rätt · ${total} hörnor (> ${String(line).replace(".", ",")})`
      : `Fel · ${total} hörnor (≤ ${String(line).replace(".", ",")})`,
  };
}

function applyFirstHalf(
  tip: OddsetTrackedTip,
  fh: NonNullable<Awaited<ReturnType<typeof lookupFirstHalfStats>>>
): OddsetTrackedTip {
  const canSettle = fh.halfComplete || fh.status === "final";
  const liveBase = {
    homeGoals: fh.homeGoals,
    awayGoals: fh.awayGoals,
    totalGoals: fh.totalGoals,
    yellowCards: fh.yellowCards,
    redCards: fh.redCards,
    corners: fh.corners,
  };

  if (tip.market === "fh_red_card") {
    const hit = fh.redCards >= 1;
    if (!canSettle && !hit) {
      return {
        ...tip,
        ...liveBase,
        outcome: "live",
        settledAt: null,
        resultNote: `1H live · ${fh.redCards} rött · väntar på halvtid`,
      };
    }
    return {
      ...tip,
      ...liveBase,
      outcome: hit ? "won" : "lost",
      settledAt: new Date().toISOString(),
      resultNote: hit
        ? `Rätt · rött i 1H (${fh.homeGoals}–${fh.awayGoals} HT)`
        : `Fel · inget rött i 1H (${fh.homeGoals}–${fh.awayGoals} HT)`,
    };
  }

  if (tip.market === "fh_goals") {
    const line = tip.line ?? 0.5;
    const hit = fh.totalGoals > line;
    if (!canSettle && !hit) {
      return {
        ...tip,
        ...liveBase,
        outcome: "live",
        settledAt: null,
        resultNote: `1H live · ${fh.homeGoals}–${fh.awayGoals} · Över ${String(line).replace(".", ",")}`,
      };
    }
    return {
      ...tip,
      ...liveBase,
      outcome: hit ? "won" : "lost",
      settledAt: new Date().toISOString(),
      resultNote: hit
        ? `Rätt · 1H ${fh.homeGoals}–${fh.awayGoals} (Över ${String(line).replace(".", ",")})`
        : `Fel · 1H ${fh.homeGoals}–${fh.awayGoals} (Under ${String(line).replace(".", ",")})`,
    };
  }

  if (tip.market === "fh_yellow_cards") {
    const line = tip.line ?? 1.5;
    const points = fh.totalCardPoints;
    const hit = points > line;
    if (!canSettle && !hit) {
      return {
        ...tip,
        ...liveBase,
        outcome: "live",
        settledAt: null,
        resultNote: `1H live · ${fh.yellowCards} gula · ${fh.redCards} röda (${points}) · Över ${String(line).replace(".", ",")}`,
      };
    }
    return {
      ...tip,
      ...liveBase,
      outcome: hit ? "won" : "lost",
      settledAt: new Date().toISOString(),
      resultNote: hit
        ? `Rätt · 1H kort ${points} (> ${String(line).replace(".", ",")})`
        : `Fel · 1H kort ${points} (≤ ${String(line).replace(".", ",")})`,
    };
  }

  // fh_corners
  const line = tip.line ?? 4.5;
  const hit = fh.corners > line;
  if (!canSettle && !hit) {
    return {
      ...tip,
      ...liveBase,
      outcome: "live",
      settledAt: null,
      resultNote: `1H live · ${fh.corners} hörnor · Över ${String(line).replace(".", ",")}`,
    };
  }
  return {
    ...tip,
    ...liveBase,
    outcome: hit ? "won" : "lost",
    settledAt: new Date().toISOString(),
    resultNote: hit
      ? `Rätt · 1H ${fh.corners} hörnor (> ${String(line).replace(".", ",")})`
      : `Fel · 1H ${fh.corners} hörnor (≤ ${String(line).replace(".", ",")})`,
  };
}

function isFirstHalfMarket(market: string | undefined): boolean {
  return (
    market === "fh_goals" ||
    market === "fh_red_card" ||
    market === "fh_yellow_cards" ||
    market === "fh_corners"
  );
}

/** Uppdatera resultat för alla tips inom 8 h. */
export async function settleOddsetTips(): Promise<OddsetTrackedTip[]> {
  await ensureLoaded();
  const s = store();
  s.tips = prune(s.tips);
  const updated: OddsetTrackedTip[] = [];

  for (const tip of s.tips) {
    if (tip.outcome === "won" || tip.outcome === "lost") {
      updated.push(tip);
      continue;
    }
    const kick = Date.parse(tip.kickoff);
    if (Number.isFinite(kick) && Date.now() < kick + 5 * 60 * 1000) {
      updated.push(tip);
      continue;
    }
    try {
      if (isFirstHalfMarket(tip.market)) {
        const fh = await lookupFirstHalfStats({
          home: tip.home,
          away: tip.away,
          kickoff: tip.kickoff,
        });
        if (!fh) {
          updated.push({
            ...tip,
            outcome: "live",
            settledAt: null,
            resultNote: tip.resultNote || "1H · väntar på halvleksstatistik…",
          });
          continue;
        }
        updated.push(applyFirstHalf(tip, fh));
        continue;
      }

      if (tip.market === "red_card" || tip.market === "yellow_cards") {
        const cards = await lookupMatchCards({
          home: tip.home,
          away: tip.away,
          kickoff: tip.kickoff,
        });
        if (!cards) {
          // Matchen har startat men statistik saknas ännu → orange live
          updated.push({
            ...tip,
            outcome: "live",
            settledAt: null,
            resultNote: tip.resultNote || "Pågår · väntar på kortstatistik…",
          });
          continue;
        }
        updated.push(applyCards(tip, cards));
        continue;
      }

      if (tip.market === "corners") {
        const cornerStats = await lookupMatchCorners({
          home: tip.home,
          away: tip.away,
          kickoff: tip.kickoff,
        });
        if (!cornerStats) {
          updated.push({
            ...tip,
            outcome: "live",
            settledAt: null,
            resultNote: tip.resultNote || "Pågår · väntar på hörnor…",
          });
          continue;
        }
        updated.push(applyCorners(tip, cornerStats));
        continue;
      }

      const score = await lookupMatchScore({
        home: tip.home,
        away: tip.away,
        kickoff: tip.kickoff,
      });
      if (!score) {
        // Startad match utan källa ännu → orange tills slutsignal
        updated.push({
          ...tip,
          outcome: "live",
          settledAt: null,
          resultNote: tip.resultNote || "Pågår · väntar på resultat…",
        });
        continue;
      }
      updated.push(applyScore(tip, score));
    } catch {
      updated.push(tip);
    }
  }

  s.tips = updated;
  await persist();
  await learnFromSettledTips(updated);
  return listTrackedOddsetTips();
}

export async function listTrackedOddsetTips(): Promise<OddsetTrackedTip[]> {
  await ensureLoaded();
  const tips = prune(store().tips);
  return [...tips].sort(
    (a, b) =>
      Date.parse(b.tippedAt) - Date.parse(a.tippedAt) ||
      Date.parse(a.kickoff) - Date.parse(b.kickoff)
  );
}

/** UI: pågående tips 24 h (avgjorda sparas 14 dagar i resultat). */
export const ODDSET_TIP_RETENTION_HOURS = 24;

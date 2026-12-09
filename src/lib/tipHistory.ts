import { upstreamFetchInit } from "./fetch-mode";
import { lookupMatchScore } from "./oddsetSettle";
import type { Outcome } from "./types";
import {
  TIP_HISTORY_RETENTION_HOURS,
  TIP_HISTORY_RETENTION_MS,
  TIP_HISTORY_SETTLED_DAYS,
  historyRetentionAnchorMs,
  isFutureHistoryPick,
  isWithinHistoryRetention,
  productHistoryLabel,
  systemWinThreshold,
  type HistoryGameSummary,
  type HistoryPick,
  type HistoryPickStatus,
  type HistoryProduct,
  type TipHistoryResponse,
} from "./tipHistoryShared";

export type {
  HistoryGameSummary,
  HistoryPick,
  HistoryPickStatus,
  HistoryProduct,
  TipHistoryResponse,
};
export {
  TIP_HISTORY_RETENTION_HOURS,
  TIP_HISTORY_RETENTION_MS,
  TIP_HISTORY_SETTLED_DAYS,
  historyRetentionAnchorMs,
  isFutureHistoryPick,
  isWithinHistoryRetention,
  productHistoryLabel,
  systemWinThreshold,
};

type SvenskaSpelHistoryProduct = Exclude<
  HistoryProduct,
  "oddset" | "hockey_1x2" | "v75" | "v64" | "tvilling"
>;

const PRODUCT_SLUG: Record<SvenskaSpelHistoryProduct, string> = {
  powerplay: "powerplay",
  topptipset: "topptipset",
  stryktipset: "stryktipset",
  europatipset: "europatipset",
  maltipset: "maltipset",
};

function prune(picks: HistoryPick[], now = Date.now()): HistoryPick[] {
  return picks.filter((p) => isWithinHistoryRetention(p, now));
}

/** Tolka 1X2 från "2" eller "1-2". */
function outcomeFromActual(actual: string | null | undefined): Outcome | null {
  if (!actual) return null;
  const s = String(actual).trim().toUpperCase();
  if (s === "1" || s === "X" || s === "2") return s as Outcome;
  const m = s.match(/^(\d+)\s*[-–]\s*(\d+)/);
  if (!m) return null;
  const h = Number(m[1]);
  const a = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(a)) return null;
  if (h > a) return "1";
  if (h < a) return "2";
  return "X";
}

/** 1X mot slutsignal 2 ska alltid bli fel – rätta motstridig status. */
function correctOneXTwoStatus(p: HistoryPick): HistoryPick {
  if (p.market !== "1x2") return p;
  const result = outcomeFromActual(p.actual);
  if (!result) return p;
  const hit = p.pick.includes(result);
  const status: HistoryPickStatus = hit ? "won" : "lost";
  if (status === p.status) return p;
  return {
    ...p,
    status,
    settledAt: p.settledAt || new Date().toISOString(),
    resultNote: hit
      ? `Rätt · ${p.actual} (tipset ${p.pick.join("")} → ${result})`
      : `Fel · ${p.actual} (tipset ${p.pick.join("")}, blev ${result})`,
  };
}

function normalizeHistoryPick(p: HistoryPick): HistoryPick {
  if (
    p.product === "oddset" &&
    (p.gameKey?.startsWith("oddset:hockey1x2:") ||
      p.gameKey?.startsWith("hockey_1x2:") ||
      /hockey\s*1x2/i.test(p.gameLabel || ""))
  ) {
    const dayKey =
      p.gameKey?.replace(/^oddset:hockey1x2:/, "").replace(/^hockey_1x2:/, "") ||
      (p.kickoff || p.tippedAt || "").slice(0, 10);
    return {
      ...p,
      product: "hockey_1x2",
      gameKey: `hockey_1x2:${dayKey}`,
      gameLabel:
        p.gameLabel
          ?.replace(/^Oddset · Hockey 1X2/, "Hockey 9")
          ?.replace(/^Hockey 1X2/, "Hockey 9") ||
        `Hockey 9 · ${dayKey}`,
    };
  }
  return p;
}

function mergePicks(groups: HistoryPick[][]): HistoryPick[] {
  const byId = new Map<string, HistoryPick>();
  for (const group of groups) {
    for (const raw of group) {
      const p = normalizeHistoryPick(raw);
      if (!p?.id) continue;
      const prev = byId.get(p.id);
      if (!prev) {
        byId.set(p.id, p);
        continue;
      }
      const rank = (s: HistoryPickStatus) =>
        s === "won" || s === "lost" ? 3 : s === "live" ? 2 : 1;
      const preferNew = rank(p.status) >= rank(prev.status);
      const base = preferNew ? p : prev;
      const other = preferNew ? prev : p;
      byId.set(p.id, {
        ...base,
        tippedAt:
          Date.parse(prev.tippedAt) <= Date.parse(p.tippedAt)
            ? prev.tippedAt
            : p.tippedAt,
        actual: base.actual ?? other.actual,
        resultNote: base.resultNote ?? other.resultNote,
        settledAt: base.settledAt ?? other.settledAt ?? null,
        costKr: base.costKr ?? other.costKr ?? null,
        apiSlug: base.apiSlug ?? other.apiSlug ?? null,
      });
    }
  }
  return prune([...byId.values()]).sort(
    (a, b) =>
      Date.parse(b.tippedAt) - Date.parse(a.tippedAt) ||
      a.product.localeCompare(b.product) ||
      (a.eventNumber ?? 0) - (b.eventNumber ?? 0)
  );
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(
    url,
    upstreamFetchInit({
      headers: {
        Accept: "application/json",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
      cache: "no-store",
    })
  );
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return res.json();
}

type DrawEventResult = {
  outcome: Outcome | null;
  homeGoals: number | null;
  awayGoals: number | null;
  /** ft / lottery = klart, live = Current utan slutsignal */
  status: "ft" | "live" | "lottery";
};

async function fetchDrawResults(
  product: SvenskaSpelHistoryProduct,
  drawNumber: number,
  apiSlug?: string | null
): Promise<Map<number, DrawEventResult>> {
  // Rätt kupong-slug (Stryk/Extra ≠ daglig Topptipset)
  const slug =
    (apiSlug && String(apiSlug).trim()) || PRODUCT_SLUG[product];
  const map = new Map<number, DrawEventResult>();
  try {
    const [drawWrap, resWrap] = await Promise.all([
      fetchJson(
        `https://api.www.svenskaspel.se/draw/1/${slug}/draws/${drawNumber}`
      ) as Promise<{
        draw?: {
          drawState?: string;
          drawEvents?: Array<{
            eventNumber: number;
            eventComment?: string | null;
            match?: {
              result?: Array<{
                home?: string;
                away?: string;
                sportEventResultType?: string;
              }>;
            };
          }>;
        };
      }>,
      fetchJson(
        `https://api.www.svenskaspel.se/draw/1/${slug}/draws/${drawNumber}/result`
      ).catch(() => null) as Promise<{
        result?: {
          events?: Array<{
            eventNumber: number;
            outcome?: string;
            participantType?: string;
            outcomeScore?: { home?: number; away?: number };
          }>;
        };
      } | null>,
    ]);

    const draw = drawWrap.draw;
    if (!draw) return map;

    // Result-API: officiellt utfall + mål (gäller även spelarspecialer)
    const playerEvents = new Set<number>();
    for (const e of resWrap?.result?.events || []) {
      const o = String(e.outcome || "").toUpperCase();
      if (o !== "1" && o !== "X" && o !== "2") continue;
      const hs = e.outcomeScore?.home;
      const as = e.outcomeScore?.away;
      const homeGoals =
        hs != null && Number.isFinite(Number(hs)) ? Number(hs) : null;
      const awayGoals =
        as != null && Number.isFinite(Number(as)) ? Number(as) : null;
      if (String(e.participantType || "").toLowerCase() === "player") {
        playerEvents.add(e.eventNumber);
      }
      map.set(e.eventNumber, {
        outcome: o as Outcome,
        homeGoals,
        awayGoals,
        status: "ft",
      });
    }

    // Draw-events: Fulltime = facit. Current utan FT = live. Lottad = fast målantal.
    for (const ev of draw.drawEvents || []) {
      if (playerEvents.has(ev.eventNumber)) continue;
      const comment = String(ev.eventComment || "");
      const lotto = comment.match(/lottad\s+till\s+(\d+)\s*mål/i);
      if (lotto) {
        const total = Number(lotto[1]);
        if (Number.isFinite(total)) {
          map.set(ev.eventNumber, {
            outcome: null,
            homeGoals: total,
            awayGoals: 0,
            status: "lottery",
          });
          continue;
        }
      }
      const rows = ev.match?.result || [];
      const ft = rows.find((r) => r.sportEventResultType === "Fulltime");
      const cur = rows.find((r) => r.sportEventResultType === "Current");
      const row = ft || cur;
      if (!row) continue;
      const h = Number(row.home);
      const a = Number(row.away);
      if (!Number.isFinite(h) || !Number.isFinite(a)) continue;
      const outcome: Outcome = h > a ? "1" : h < a ? "2" : "X";
      const prev = map.get(ev.eventNumber);
      if (prev?.status === "ft" || prev?.status === "lottery") {
        map.set(ev.eventNumber, {
          outcome: prev.outcome ?? outcome,
          homeGoals: prev.homeGoals ?? h,
          awayGoals: prev.awayGoals ?? a,
          status: prev.status,
        });
        continue;
      }
      map.set(ev.eventNumber, {
        outcome: prev?.outcome || outcome,
        homeGoals: prev?.homeGoals ?? h,
        awayGoals: prev?.awayGoals ?? a,
        status: ft ? "ft" : "live",
      });
    }

    // Om omgången inte är Finalized och vi saknar resultat: tomt är ok
    if (draw.drawState && draw.drawState !== "Finalized" && !map.size) {
      return map;
    }
  } catch {
    // ignore
  }
  return map;
}

/** Måltipset: de 8 målrikaste (bortamål, sedan lägst nr vid lika). */
function maltipsetTop8FromResults(
  results: Map<number, DrawEventResult>
): { top8: Set<number>; allFinal: boolean; anyLive: boolean } {
  const rows: Array<{ n: number; total: number; away: number; final: boolean }> =
    [];
  let anyLive = false;
  for (const [n, res] of results) {
    if (res.homeGoals == null || res.awayGoals == null) continue;
    if (res.status === "live") anyLive = true;
    rows.push({
      n,
      total: res.homeGoals + res.awayGoals,
      away: res.awayGoals,
      final: res.status === "ft" || res.status === "lottery",
    });
  }
  rows.sort((a, b) => b.total - a.total || b.away - a.away || a.n - b.n);
  return {
    top8: new Set(rows.slice(0, 8).map((r) => r.n)),
    allFinal: rows.length > 0 && rows.every((r) => r.final) && !anyLive,
    anyLive,
  };
}

/** Spelarspecial (t.ex. Stenberg–Kaprizov) finns inte på Flashscore. */
function looksLikePlayerSpecial(pick: HistoryPick): boolean {
  const blob = `${pick.home} ${pick.away} ${pick.description}`.toLowerCase();
  // Lagmarkörer som NHL/SHL-lag brukar ha – saknas ofta på personnamn
  if (
    /\b(fc|if|bk|sk|hc|hk|ik|aik|ifk|jets|ducks|devils|kings|flames|leafs|kraken|sharks|wild|oilers|bruins|sabres|rangers|senators|canadiens|mammoth)\b/i.test(
      blob
    )
  ) {
    return false;
  }
  // Två personnamn utan lag-suffix
  const homeParts = pick.home.trim().split(/\s+/);
  const awayParts = pick.away.trim().split(/\s+/);
  return homeParts.length >= 2 && awayParts.length >= 2;
}

/** Settla ett tips via Flashscore (mål + 1X2 / över / måltips). */
async function settlePickViaFlashscore(
  pick: HistoryPick
): Promise<HistoryPick | null> {
  if (!pick.home || !pick.away || !pick.kickoff) return null;
  if (looksLikePlayerSpecial(pick)) return null;
  const kick = Date.parse(pick.kickoff);
  if (Number.isFinite(kick) && Date.now() < kick + 5 * 60 * 1000) return null;

  try {
    const score = await lookupMatchScore({
      home: pick.home,
      away: pick.away,
      kickoff: pick.kickoff,
    });
    if (!score) return null;

    const via =
      score.sourceName?.startsWith("Flashscore") ? "Flashscore" : "resultat";

    if (score.status === "live") {
      return {
        ...pick,
        status: "live",
        actual: `${score.homeGoals}-${score.awayGoals}`,
        resultNote: `Live ${score.homeGoals}–${score.awayGoals} · ${via}`,
      };
    }

    if (pick.market === "1x2") {
      const actual =
        score.homeGoals > score.awayGoals
          ? "1"
          : score.homeGoals < score.awayGoals
            ? "2"
            : "X";
      const hit = pick.pick.includes(actual);
      return {
        ...pick,
        status: hit ? "won" : "lost",
        actual: `${score.homeGoals}-${score.awayGoals}`,
        settledAt: pick.settledAt || new Date().toISOString(),
        resultNote: hit
          ? `Rätt · ${score.homeGoals}–${score.awayGoals} (1X2 ${pick.pick.join("")}) · ${via}`
          : `Fel · ${score.homeGoals}–${score.awayGoals} (tippat ${pick.pick.join("")}, blev ${actual}) · ${via}`,
      };
    }

    if (pick.market === "mal") {
      const hit = score.totalGoals >= 3;
      return {
        ...pick,
        status: hit ? "won" : "lost",
        actual: `${score.homeGoals}-${score.awayGoals}`,
        settledAt: pick.settledAt || new Date().toISOString(),
        resultNote: hit
          ? `Rätt · ${score.homeGoals}–${score.awayGoals} (≥3 mål) · ${via}`
          : `Fel · ${score.homeGoals}–${score.awayGoals} (<3 mål) · ${via}`,
      };
    }

    const line = pick.market === "over_2_5" ? 2.5 : 1.5;
    const minGoals = line === 2.5 ? 3 : 2;
    const won = score.totalGoals >= minGoals;
    const label = line === 2.5 ? "2,5" : "1,5";
    return {
      ...pick,
      status: won ? "won" : "lost",
      actual: `${score.homeGoals}-${score.awayGoals}`,
      settledAt: pick.settledAt || new Date().toISOString(),
      resultNote: won
        ? `Rätt · ${score.homeGoals}–${score.awayGoals} (Över ${label}) · ${via}`
        : `Fel · ${score.homeGoals}–${score.awayGoals} (Under ${label}) · ${via}`,
    };
  } catch {
    return null;
  }
}

async function settleOddsetPick(pick: HistoryPick): Promise<HistoryPick> {
  if (pick.status === "won" || pick.status === "lost") return pick;
  if (!pick.home || !pick.away || !pick.kickoff) return pick;
  const kick = Date.parse(pick.kickoff);
  if (Number.isFinite(kick) && Date.now() < kick + 5 * 60 * 1000) {
    return pick;
  }

  if (
    pick.market === "fh_goals" ||
    pick.market === "fh_red_card" ||
    pick.market === "fh_yellow_cards" ||
    pick.market === "fh_corners"
  ) {
    try {
      const { lookupFirstHalfStats } = await import("./oddsetSettle");
      const fh = await lookupFirstHalfStats({
        home: pick.home,
        away: pick.away,
        kickoff: pick.kickoff,
      });
      if (!fh) {
        if (Number.isFinite(kick) && Date.now() >= kick + 60 * 1000) {
          return {
            ...pick,
            status: "live",
            resultNote: pick.resultNote || "1H · väntar på halvleksstatistik…",
          };
        }
        return {
          ...pick,
          resultNote: pick.resultNote || "Väntar på 1H-statistik…",
        };
      }
      const canSettle = fh.halfComplete || fh.status === "final";
      if (pick.market === "fh_red_card") {
        const hit = fh.redCards >= 1;
        if (!canSettle && !hit) {
          return {
            ...pick,
            status: "live",
            actual: `${fh.redCards} rött 1H`,
            resultNote: `1H live · ${fh.redCards} rött · väntar på halvtid`,
          };
        }
        return {
          ...pick,
          status: hit ? "won" : "lost",
          actual: `${fh.redCards} rött 1H`,
          settledAt: pick.settledAt || new Date().toISOString(),
          resultNote: hit
            ? `Rätt · rött i 1H (${fh.homeGoals}–${fh.awayGoals} HT)`
            : `Fel · inget rött i 1H (${fh.homeGoals}–${fh.awayGoals} HT)`,
        };
      }
      if (pick.market === "fh_goals") {
        const line = Number(
          (pick.pick[0] || "over_0_5").replace(/^over_/, "").replace("_", ".")
        );
        const threshold = Number.isFinite(line) ? line : 0.5;
        const hit = fh.totalGoals > threshold;
        if (!canSettle && !hit) {
          return {
            ...pick,
            status: "live",
            actual: `${fh.homeGoals}-${fh.awayGoals}`,
            resultNote: `1H live · ${fh.homeGoals}–${fh.awayGoals} · Över ${String(threshold).replace(".", ",")}`,
          };
        }
        return {
          ...pick,
          status: hit ? "won" : "lost",
          actual: `${fh.homeGoals}-${fh.awayGoals}`,
          settledAt: pick.settledAt || new Date().toISOString(),
          resultNote: hit
            ? `Rätt · 1H ${fh.homeGoals}–${fh.awayGoals} (Över ${String(threshold).replace(".", ",")})`
            : `Fel · 1H ${fh.homeGoals}–${fh.awayGoals} (Under ${String(threshold).replace(".", ",")})`,
        };
      }
      if (pick.market === "fh_yellow_cards") {
        const line = Number(
          (pick.pick[0] || "over_1_5").replace(/^over_/, "").replace("_", ".")
        );
        const threshold = Number.isFinite(line) ? line : 1.5;
        const points = fh.totalCardPoints;
        const hit = points > threshold;
        if (!canSettle && !hit) {
          return {
            ...pick,
            status: "live",
            actual: `${fh.yellowCards} gula 1H`,
            resultNote: `1H live · ${points} kortpoäng · Över ${String(threshold).replace(".", ",")}`,
          };
        }
        return {
          ...pick,
          status: hit ? "won" : "lost",
          actual: `${fh.yellowCards} gula 1H`,
          settledAt: pick.settledAt || new Date().toISOString(),
          resultNote: hit
            ? `Rätt · 1H kort ${points} (> ${String(threshold).replace(".", ",")})`
            : `Fel · 1H kort ${points} (≤ ${String(threshold).replace(".", ",")})`,
        };
      }
      const line = Number(
        (pick.pick[0] || "over_4_5").replace(/^over_/, "").replace("_", ".")
      );
      const threshold = Number.isFinite(line) ? line : 4.5;
      const hit = fh.corners > threshold;
      if (!canSettle && !hit) {
        return {
          ...pick,
          status: "live",
          actual: `${fh.corners} hörnor 1H`,
          resultNote: `1H live · ${fh.corners} hörnor · Över ${String(threshold).replace(".", ",")}`,
        };
      }
      return {
        ...pick,
        status: hit ? "won" : "lost",
        actual: `${fh.corners} hörnor 1H`,
        settledAt: pick.settledAt || new Date().toISOString(),
        resultNote: hit
          ? `Rätt · 1H ${fh.corners} hörnor (> ${String(threshold).replace(".", ",")})`
          : `Fel · 1H ${fh.corners} hörnor (≤ ${String(threshold).replace(".", ",")})`,
      };
    } catch {
      return {
        ...pick,
        status:
          Number.isFinite(kick) && Date.now() >= kick + 60 * 1000
            ? "live"
            : pick.status,
        resultNote: pick.resultNote || "1H · väntar på statistik…",
      };
    }
  }

  if (
    pick.market === "red_card" ||
    pick.market === "yellow_cards" ||
    pick.market === "corners"
  ) {
    try {
      if (pick.market === "corners") {
        const { lookupMatchCorners } = await import("./oddsetSettle");
        const corners = await lookupMatchCorners({
          home: pick.home,
          away: pick.away,
          kickoff: pick.kickoff,
        });
        if (!corners) {
          if (Number.isFinite(kick) && Date.now() >= kick + 60 * 1000) {
            return {
              ...pick,
              status: "live",
              resultNote: pick.resultNote || "Pågår · väntar på hörnor…",
            };
          }
          return {
            ...pick,
            resultNote: pick.resultNote || "Väntar på hörnor…",
          };
        }
        const line = Number(
          (pick.pick[0] || "over_9_5").replace(/^over_/, "").replace("_", ".")
        );
        const threshold = Number.isFinite(line) ? line : 9.5;
        const hit = corners.corners > threshold;
        if (corners.status === "live" && !hit) {
          return {
            ...pick,
            status: "live",
            actual: `${corners.corners} hörnor`,
            resultNote: `Live · ${corners.corners} hörnor · Över ${String(threshold).replace(".", ",")}`,
          };
        }
        return {
          ...pick,
          status: hit ? "won" : "lost",
          actual: `${corners.corners} hörnor`,
          settledAt: pick.settledAt || new Date().toISOString(),
          resultNote: hit
            ? `Rätt · ${corners.corners} hörnor (> ${String(threshold).replace(".", ",")})`
            : `Fel · ${corners.corners} hörnor (≤ ${String(threshold).replace(".", ",")})`,
        };
      }

      const { lookupMatchCards } = await import("./oddsetSettle");
      const cards = await lookupMatchCards({
        home: pick.home,
        away: pick.away,
        kickoff: pick.kickoff,
      });
      if (!cards) {
        if (Number.isFinite(kick) && Date.now() >= kick + 60 * 1000) {
          return {
            ...pick,
            status: "live",
            resultNote: pick.resultNote || "Pågår · väntar på kortstatistik…",
          };
        }
        return {
          ...pick,
          resultNote: pick.resultNote || "Väntar på kortstatistik…",
        };
      }
      if (pick.market === "red_card") {
        const hit = cards.redCards >= 1;
        if (cards.status === "live" && !hit) {
          return {
            ...pick,
            status: "live",
            actual: `${cards.redCards} rött`,
            resultNote: `Live · ${cards.yellowCards} gula · ${cards.redCards} röda · väntar på rött`,
          };
        }
        return {
          ...pick,
          status: hit ? "won" : "lost",
          actual: `${cards.redCards} rött`,
          settledAt: pick.settledAt || new Date().toISOString(),
          resultNote: hit
            ? `Rätt · ${cards.redCards} rött kort (${cards.yellowCards} gula)`
            : `Fel · inget rött kort (${cards.yellowCards} gula)`,
        };
      }
      const line = Number(
        (pick.pick[0] || "over_4_5").replace(/^over_/, "").replace("_", ".")
      );
      const threshold = Number.isFinite(line) ? line : 3.5;
      const points = cards.totalCardPoints;
      const hit = points > threshold;
      if (cards.status === "live" && !hit) {
        return {
          ...pick,
          status: "live",
          actual: `${cards.yellowCards} gula`,
          resultNote: `Live · ${cards.yellowCards} gula · ${cards.redCards} röda (${points} kortpoäng) · Över ${String(threshold).replace(".", ",")}`,
        };
      }
      return {
        ...pick,
        status: hit ? "won" : "lost",
        actual: `${cards.yellowCards} gula`,
        settledAt: pick.settledAt || new Date().toISOString(),
        resultNote: hit
          ? `Rätt · ${cards.yellowCards} gula · ${cards.redCards} röda (${points} > ${String(threshold).replace(".", ",")})`
          : `Fel · ${cards.yellowCards} gula · ${cards.redCards} röda (${points} ≤ ${String(threshold).replace(".", ",")})`,
      };
    } catch {
      return {
        ...pick,
        status:
          Number.isFinite(kick) && Date.now() >= kick + 60 * 1000
            ? "live"
            : pick.status,
        resultNote: pick.resultNote || "Pågår · väntar på statistik…",
      };
    }
  }

  const settled = await settlePickViaFlashscore(pick);
  if (settled) return settled;
  // Startad match utan källa ännu → orange live tills slutsignal
  if (Number.isFinite(kick) && Date.now() >= kick + 60 * 1000) {
    return {
      ...pick,
      status: "live",
      resultNote: pick.resultNote || "Pågår · väntar på resultat…",
    };
  }
  return {
    ...pick,
    resultNote: pick.resultNote || "Väntar på Flashscore…",
  };
}


async function settleTvillingHistoryPick(p: HistoryPick): Promise<HistoryPick> {
  if (p.status === "won" || p.status === "lost") {
    return {
      ...p,
      settledAt: p.settledAt || p.kickoff || p.tippedAt || new Date().toISOString(),
    };
  }
  if (!p.raceId) {
    return { ...p, resultNote: p.resultNote || "Väntar på ATG-resultat…" };
  }
  try {
    const { settleTvillingRacePick } = await import("./tvilling");
    const pickNumbers = p.pick
      .map((x) => Number(x))
      .filter((n) => Number.isFinite(n));
    const res = await settleTvillingRacePick({
      raceId: p.raceId,
      pickNumbers,
    });
    if (res.status === "won" || res.status === "lost") {
      return {
        ...p,
        status: res.status,
        actual: res.actual,
        settledAt: new Date().toISOString(),
        resultNote: res.note,
      };
    }
    return {
      ...p,
      status: res.status === "live" ? "live" : "pending",
      resultNote: res.note,
    };
  } catch {
    return { ...p, resultNote: p.resultNote || "Väntar på ATG-resultat…" };
  }
}

async function settleAtgLegPick(p: HistoryPick): Promise<HistoryPick> {
  if (p.status === "won" || p.status === "lost") {
    return {
      ...p,
      settledAt: p.settledAt || p.kickoff || p.tippedAt || new Date().toISOString(),
    };
  }
  if (!p.raceId) {
    return { ...p, resultNote: p.resultNote || "Väntar på ATG-resultat…" };
  }
  try {
    const { fetchRace, isAtgRaceFinished } = await import("./atg");
    const race = await fetchRace(p.raceId);
    if (!race) {
      return { ...p, resultNote: p.resultNote || "Väntar på ATG-resultat…" };
    }
    const finished = isAtgRaceFinished(race.status);
    const starts = race.starts || [];
    let winnerNum: number | null = null;
    let winnerName = "";
    for (const s of starts) {
      if (s.scratched) continue;
      const placeRaw = s.result?.place;
      const place =
        typeof placeRaw === "number"
          ? placeRaw
          : placeRaw != null
            ? Number(placeRaw)
            : null;
      if (place === 1) {
        winnerNum = s.number;
        winnerName = s.horse?.name || `#${s.number}`;
        break;
      }
    }
    if (!finished || winnerNum == null) {
      const kick = p.kickoff ? Date.parse(p.kickoff) : NaN;
      const live =
        Number.isFinite(kick) && kick <= Date.now() ? "live" : "pending";
      return {
        ...p,
        status: live,
        resultNote:
          live === "live"
            ? "Spelas / väntar på ATG-resultat…"
            : "Väntar på ATG-resultat…",
      };
    }
    const hit = p.pick.includes(String(winnerNum));
    const settledAt = new Date().toISOString();
    return {
      ...p,
      status: hit ? "won" : "lost",
      actual: `#${winnerNum} ${winnerName}`,
      settledAt,
      resultNote: hit
        ? `Rätt · vinnare #${winnerNum} ${winnerName} (i tippet)`
        : `Fel · vinnare #${winnerNum} ${winnerName} (tipset ${p.pick.join(",")})`,
    };
  } catch {
    return { ...p, resultNote: p.resultNote || "Väntar på ATG-resultat…" };
  }
}

async function settleDrawPicks(picks: HistoryPick[]): Promise<HistoryPick[]> {
  const resultsCache = new Map<string, Map<number, DrawEventResult>>();

  const out: HistoryPick[] = [];
  for (const p of picks) {
    if (p.product === "oddset" || p.product === "hockey_1x2") {
      out.push(p);
      continue;
    }
    if (p.product === "v75" || p.product === "v64") {
      out.push(await settleAtgLegPick(p));
      continue;
    }
    if (p.product === "tvilling") {
      out.push(await settleTvillingHistoryPick(p));
      continue;
    }
    const alreadySettled = p.status === "won" || p.status === "lost";
    // Spelarspecialer: tillåt rättning av fel måltal även om redan settlat
    const needsPlayerScoreFix =
      alreadySettled && looksLikePlayerSpecial(p);

    if (alreadySettled && !needsPlayerScoreFix) {
      out.push({
        ...p,
        settledAt:
          p.settledAt ||
          p.kickoff ||
          p.tippedAt ||
          new Date().toISOString(),
      });
      continue;
    }

    const isPoolProduct =
      p.product === "powerplay" ||
      p.product === "topptipset" ||
      p.product === "stryktipset" ||
      p.product === "europatipset" ||
      p.product === "maltipset";

    async function loadPoolMap(
      pick: HistoryPick
    ): Promise<Map<number, DrawEventResult> | null> {
      if (pick.drawNumber == null) return null;
      const cacheKey = `${pick.apiSlug || pick.product}:${pick.drawNumber}`;
      if (!resultsCache.has(cacheKey)) {
        resultsCache.set(
          cacheKey,
          await fetchDrawResults(
            pick.product as SvenskaSpelHistoryProduct,
            pick.drawNumber,
            pick.apiSlug
          )
        );
      }
      return resultsCache.get(cacheKey)!;
    }

    async function loadPoolResult(
      pick: HistoryPick
    ): Promise<DrawEventResult | undefined> {
      if (pick.eventNumber == null) return undefined;
      const map = await loadPoolMap(pick);
      return map?.get(pick.eventNumber);
    }

    // Pool: Svenska Spel först (rätt kupong-slug) – undvik fel land via Flashscore
    if (!alreadySettled && isPoolProduct) {
      const poolRes = await loadPoolResult(p);
      if (poolRes) {
        const actual =
          poolRes.homeGoals != null && poolRes.awayGoals != null
            ? `${poolRes.homeGoals}-${poolRes.awayGoals}`
            : poolRes.outcome;
        if (poolRes.status === "live") {
          out.push({
            ...p,
            status: "live",
            actual,
            resultNote: `Live ${String(actual).replace("-", "–")} · Svenska Spel`,
          });
          continue;
        }
        if (p.market === "1x2" && poolRes.outcome) {
          const hit = p.pick.includes(poolRes.outcome);
          const settledAt = p.settledAt || new Date().toISOString();
          out.push({
            ...p,
            status: hit ? "won" : "lost",
            actual,
            settledAt,
            resultNote: hit
              ? `Rätt · ${actual} (tipset ${p.pick.join("")} → ${poolRes.outcome}) · Svenska Spel`
              : `Fel · ${actual} (tipset ${p.pick.join("")}, blev ${poolRes.outcome}) · Svenska Spel`,
          });
          continue;
        }
        if (p.market === "mal" && p.product === "maltipset") {
          // Rätt = bland de 8 målrikaste (inte ≥3 mål)
          const map = await loadPoolMap(p);
          if (!map || p.eventNumber == null) {
            out.push({
              ...p,
              resultNote: p.resultNote || "Väntar på Svenska Spel…",
            });
            continue;
          }
          const { top8, anyLive } = maltipsetTop8FromResults(map);
          const total =
            (poolRes.homeGoals ?? 0) + (poolRes.awayGoals ?? 0);
          const scoreLabel =
            poolRes.status === "lottery"
              ? `lottad ${total} mål`
              : `${poolRes.homeGoals}–${poolRes.awayGoals}`;
          if (anyLive) {
            const provisional = top8.has(p.eventNumber);
            out.push({
              ...p,
              status: "live",
              actual: scoreLabel,
              resultNote: provisional
                ? `Provisionellt bland topp 8 · ${scoreLabel} (${total} mål)`
                : `Provisionellt utanför topp 8 · ${scoreLabel} (${total} mål)`,
            });
            continue;
          }
          const hit = top8.has(p.eventNumber);
          out.push({
            ...p,
            status: hit ? "won" : "lost",
            actual: scoreLabel,
            settledAt: p.settledAt || new Date().toISOString(),
            resultNote: hit
              ? `Rätt · ${scoreLabel} (${total} mål) · bland de 8 målrikaste`
              : `Fel · ${scoreLabel} (${total} mål) · inte bland topp 8`,
          });
          continue;
        }
      }
    }

    // Flashscore bara utanför pool 1X2/Måltipset – lagnamn kan träffa fel land
    if (
      !alreadySettled &&
      !(isPoolProduct && (p.market === "1x2" || p.product === "maltipset"))
    ) {
      const viaFs = await settlePickViaFlashscore(p);
      if (viaFs) {
        out.push(viaFs);
        continue;
      }
    }

    // Backup: Svenska Spels omgångsresultat
    if (p.drawNumber == null || p.eventNumber == null) {
      out.push({
        ...p,
        resultNote:
          p.resultNote ||
          (isPoolProduct ? "Väntar på Svenska Spel…" : "Väntar på Flashscore…"),
      });
      continue;
    }

    const res = await loadPoolResult(p);
    if (!res || res.status === "live") {
      out.push({
        ...p,
        status: res?.status === "live" ? "live" : p.status,
        actual:
          res?.homeGoals != null && res?.awayGoals != null
            ? `${res.homeGoals}-${res.awayGoals}`
            : p.actual,
        resultNote:
          res?.status === "live"
            ? `Live ${res.homeGoals}–${res.awayGoals} · Svenska Spel`
            : p.resultNote ||
              (isPoolProduct
                ? "Väntar på Svenska Spel…"
                : "Väntar på Flashscore…"),
      });
      continue;
    }

    const settledAt = p.settledAt || new Date().toISOString();
    if (p.market === "1x2" && res.outcome) {
      const hit = p.pick.includes(res.outcome);
      const actual =
        res.homeGoals != null && res.awayGoals != null
          ? `${res.homeGoals}-${res.awayGoals}`
          : res.outcome;
      out.push({
        ...p,
        status: hit ? "won" : "lost",
        actual,
        settledAt,
        resultNote: hit
          ? `Rätt · ${actual} (tipset ${p.pick.join("")} → ${res.outcome}) · Svenska Spel`
          : `Fel · ${actual} (tipset ${p.pick.join("")}, blev ${res.outcome}) · Svenska Spel`,
      });
      continue;
    }

    if (p.market === "mal" && p.product === "maltipset") {
      const map = await loadPoolMap(p);
      if (!map || p.eventNumber == null || res.homeGoals == null || res.awayGoals == null) {
        out.push({
          ...p,
          status: "pending",
          actual: res.outcome,
          resultNote: "Väntar på målantal (Svenska Spel)",
        });
        continue;
      }
      const { top8, anyLive } = maltipsetTop8FromResults(map);
      const total = res.homeGoals + res.awayGoals;
      const scoreLabel =
        res.status === "lottery"
          ? `lottad ${total} mål`
          : `${res.homeGoals}–${res.awayGoals}`;
      if (anyLive) {
        out.push({
          ...p,
          status: "live",
          actual: scoreLabel,
          resultNote: top8.has(p.eventNumber)
            ? `Provisionellt bland topp 8 · ${scoreLabel}`
            : `Provisionellt utanför topp 8 · ${scoreLabel}`,
        });
        continue;
      }
      const hit = top8.has(p.eventNumber);
      out.push({
        ...p,
        status: hit ? "won" : "lost",
        actual: scoreLabel,
        settledAt,
        resultNote: hit
          ? `Rätt · ${scoreLabel} (${total} mål) · bland de 8 målrikaste`
          : `Fel · ${scoreLabel} (${total} mål) · inte bland topp 8`,
      });
      continue;
    }

    out.push(p);
  }
  return out;
}

type PayoutTier = Array<{
  name: string;
  amount?: string | null;
  odds?: string | null;
  winners?: number;
}>;

const payoutCache = new Map<string, { at: number; tiers: PayoutTier }>();

async function fetchDrawPayoutTiers(
  product: SvenskaSpelHistoryProduct,
  drawNumber: number,
  apiSlug?: string | null
): Promise<PayoutTier> {
  const slug =
    (apiSlug && String(apiSlug).trim()) || PRODUCT_SLUG[product];
  const key = `${slug}:${drawNumber}`;
  const cached = payoutCache.get(key);
  if (cached && Date.now() - cached.at < 120_000) return cached.tiers;
  try {
    const wrap = (await fetchJson(
      `https://api.www.svenskaspel.se/draw/1/${slug}/draws/${drawNumber}/result`
    )) as {
      result?: {
        distribution?: Array<{
          name?: string;
          amount?: string;
          odds?: string;
          winners?: number;
        }>;
      };
    };
    const tiers = (wrap.result?.distribution || [])
      .filter((d) => d?.name)
      .map((d) => ({
        name: String(d.name),
        amount: d.amount ?? null,
        odds: d.odds ?? null,
        winners: d.winners,
      }));
    payoutCache.set(key, { at: Date.now(), tiers });
    return tiers;
  } catch {
    payoutCache.set(key, { at: Date.now(), tiers: [] });
    return [];
  }
}

function formatPayoutLabel(
  tiers: PayoutTier,
  correctCount: number
): string | null {
  if (!tiers.length) return null;
  const exact =
    tiers.find((t) => {
      const m = t.name.match(/(\d+)\s*rätt/i);
      return m && Number(m[1]) === correctCount;
    }) || null;
  // Bara visa utdelning för exakt rätt nivå (PP/Topp = 8 rätt)
  if (!exact) return null;
  const value = exact.amount || exact.odds;
  if (!value || value === "0" || value === "0,00") return null;
  const suffix = exact.amount ? " kr" : "";
  return `${exact.name} · ${value}${suffix}`;
}

function summarize(picks: HistoryPick[]): {
  games: HistoryGameSummary[];
  totals: TipHistoryResponse["totals"];
} {
  const byGame = new Map<string, HistoryPick[]>();
  for (const p of picks) {
    const list = byGame.get(p.gameKey) || [];
    list.push(p);
    byGame.set(p.gameKey, list);
  }

  const games: HistoryGameSummary[] = [...byGame.entries()]
    .map(([gameKey, list]) => {
      const won = list.filter((x) => x.status === "won").length;
      const lost = list.filter((x) => x.status === "lost").length;
      const live = list.filter((x) => x.status === "live").length;
      const pending = list.filter((x) => x.status === "pending").length;
      const tippedAt = list
        .map((x) => x.tippedAt)
        .sort()[0] || new Date().toISOString();
      const costKr =
        list.find((x) => x.costKr != null)?.costKr ?? null;
      const drawNumber =
        list.find((x) => x.drawNumber != null)?.drawNumber ?? null;
      const apiSlug =
        list.find((x) => x.apiSlug)?.apiSlug ?? null;
      const settled = won + lost;
      const winThreshold = systemWinThreshold(list[0].product, list.length);
      let systemResult: "won" | "lost" | "pending" = "pending";
      if (settled === list.length && list.length > 0) {
        systemResult = won >= winThreshold ? "won" : "lost";
      }
      return {
        gameKey,
        product: list[0].product,
        label: list[0].gameLabel,
        tippedAt,
        total: list.length,
        settled,
        won,
        lost,
        pending,
        live,
        costKr,
        systemResult,
        payoutLabel: null,
        drawNumber,
        apiSlug,
      };
    })
    .sort((a, b) => {
      const dt = Date.parse(b.tippedAt) - Date.parse(a.tippedAt);
      if (dt !== 0) return dt;
      return (a.costKr ?? 0) - (b.costKr ?? 0);
    });

  const won = picks.filter((x) => x.status === "won").length;
  const lost = picks.filter((x) => x.status === "lost").length;
  const live = picks.filter((x) => x.status === "live").length;
  const pending = picks.filter((x) => x.status === "pending").length;

  return {
    games,
    totals: {
      total: picks.length,
      settled: won + lost,
      won,
      lost,
      pending,
      live,
    },
  };
}

async function attachPayouts(
  games: HistoryGameSummary[]
): Promise<HistoryGameSummary[]> {
  return Promise.all(
    games.map(async (g) => {
      if (g.systemResult !== "won") return g;
      if (
        g.product === "oddset" ||
        g.product === "hockey_1x2" ||
        g.product === "v75" ||
        g.product === "v64" ||
        g.product === "tvilling"
      ) {
        return g;
      }
      if (g.drawNumber == null) return g;
      try {
        const tiers = await fetchDrawPayoutTiers(
          g.product as SvenskaSpelHistoryProduct,
          g.drawNumber,
          g.apiSlug
        );
        const payoutLabel = formatPayoutLabel(tiers, g.won);
        return { ...g, payoutLabel };
      } catch {
        return g;
      }
    })
  );
}

/** Settla och summera klientens sparade tips (8 h). */
export async function buildTipHistory(
  clientPicks: HistoryPick[]
): Promise<TipHistoryResponse> {
  // Dagligt Powerplay/Topptipset 192 kr från servern (sparat vid draws-build).
  // Klienten skickar tippvyns omgångar (t.ex. #4826) i POST-bodyn – ingen
  // tung warm här (timeout på Vercel tömde annars resultatbiblioteket).
  let serverDaily192: HistoryPick[] = [];
  try {
    const { listDaily192Picks } = await import("./pp192History");
    serverDaily192 = await listDaily192Picks();
  } catch {
    serverDaily192 = [];
  }

  let picks = mergePicks([clientPicks, serverDaily192]);

  // Oddset + omgångsspel: Flashscore först (ESPN/SVS som backup)
  const settledOddset: HistoryPick[] = [];
  for (const p of picks) {
    if (p.product === "oddset" || p.product === "hockey_1x2") {
      settledOddset.push(await settleOddsetPick(p));
    } else {
      settledOddset.push(p);
    }
  }
  picks = await settleDrawPicks(settledOddset);
  picks = prune(picks).map(correctOneXTwoStatus);

  // Skriv tillbaka settlade 192 kr till servern så resultat syns 24 h
  try {
    const { rememberDaily192Settled } = await import("./pp192History");
    await rememberDaily192Settled(
      picks.filter(
        (p) =>
          (p.product === "powerplay" || p.product === "topptipset") &&
          p.costKr === 192
      )
    );
  } catch {
    /* ignore */
  }

  const { games, totals } = summarize(picks);
  const gamesWithPayout = await attachPayouts(games);
  return {
    generatedAt: new Date().toISOString(),
    retentionHours: TIP_HISTORY_RETENTION_HOURS,
    picks,
    games: gamesWithPayout,
    totals,
  };
}


"use client";

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import BackgroundMusic from "./BackgroundMusic";
import type {
  OddsetCandidate,
  OddsetDayTip,
  OddsetLesson,
  OddsetMatchAssessment,
  OddsetMixedLeg,
  OddsetMixedSystem,
  OddsetTrackedTip,
} from "../lib/oddset";
import type {
  HistoryPick,
  HistoryProduct,
  TipHistoryResponse,
} from "../lib/tipHistoryShared";
import {
  isFutureHistoryPick,
  isWithinHistoryRetention,
  systemWinThreshold,
  TIP_HISTORY_PENDING_HOURS,
  TIP_HISTORY_SETTLED_DAYS,
  TIP_HISTORY_RETENTION_HOURS,
  TIP_HISTORY_RETENTION_MS,
  TIP_HISTORY_PENDING_RETENTION_MS,
  TIP_HISTORY_SETTLED_RETENTION_MS,
} from "../lib/tipHistoryShared";
import {
  emptyResultStats,
  ingestSettledIntoStats,
  totalsFromStats,
  type ResultStatsStore,
} from "../lib/resultStats";
import {
  coverFromOutcomes,
  estimatePayoutForFixedOutcomes,
  estimatePayoutRange,
  estimatePayoutRangeWithFixed,
  systemRowCount,
} from "../lib/poolPayout";
import type {
  DrawBundle,
  GeneratedSystem,
  MatchAnalysis,
  Outcome,
  SystemPick,
} from "../lib/types";
import type {
  V75DayTip,
  V75HorseTip,
  V75LegAnalysis,
} from "../lib/v75";
import type {
  TvillingDayTip,
  TvillingRaceTip,
} from "../lib/tvilling";
import type { IceFishingSnapshot } from "../lib/iceFishing";
import { iceFishingSectorLabel } from "../lib/iceFishing";

function productHistoryLabel(p: HistoryProduct): string {
  switch (p) {
    case "powerplay":
      return "Powerplay";
    case "topptipset":
      return "Topptipset";
    case "stryktipset":
      return "Stryktipset";
    case "europatipset":
      return "Europatipset";
    case "maltipset":
      return "Måltipset";
    case "oddset":
      return "Oddset";
    case "v75":
      return "V75";
    case "v64":
      return "V64";
    case "tvilling":
      return "Tvilling";
    case "hockey_1x2":
      return "Hockey 9";
  }
}

/** Stryk + Europa: samma system (R 4-4-144) och sen laganalys. */
function isStrykFamily(p: string): boolean {
  return p === "stryktipset" || p === "europatipset";
}

/**
 * Rättningsmallar finns bara under fliken Mallar (inte per spelknapp).
 * Gäller spel där minst 8 rätt krävs.
 */
function supportsCorrectionTemplate(p: string): boolean {
  return (
    p === "powerplay" ||
    p === "topptipset" ||
    p === "stryktipset" ||
    p === "europatipset" ||
    p === "hockey9" ||
    p === "mallar"
  );
}

function defaultSystemIndex(_p: string): number {
  // Analyssystem först – rättningsmall öppnas bara via Mallar
  return 0;
}

type MallarDrawProduct = "powerplay" | "topptipset" | "stryktipset" | "europatipset";

function stockholmDayKey(ms: number): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Stockholm",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

/**
 * Pågående omgång för rättningsmall (som Svenska Spel Mina spel):
 * – dagens kupong (stänger/sparkar i dag) eller tippstängd (Closed)
 * – inte helt avgjord
 * – inte morgondagens/framtida Open-kuponger
 */
function isDrawOngoingForMall(draw: DrawBundle, now = Date.now()): boolean {
  const matches = draw.matches || [];
  if (!matches.length) return false;

  let finished = 0;
  let started = 0;
  let firstKick = Number.POSITIVE_INFINITY;
  for (const m of matches) {
    const start = Date.parse(m.matchStart);
    // Räkna alltid tidigaste avspark (t.ex. 15:05), även om matchen redan är FT
    if (Number.isFinite(start) && start < firstKick) firstKick = start;

    if (m.facit?.status === "ft" || m.facit?.status === "lottery") {
      finished += 1;
      started += 1;
      continue;
    }
    if (m.facit?.status === "live") {
      started += 1;
      continue;
    }
    if (Number.isFinite(start) && start <= now) started += 1;
  }
  if (finished >= matches.length) return false;

  const state = String(draw.drawState || "");
  const closeMs = Date.parse(draw.closeTime);
  const today = stockholmDayKey(now);
  const closeDay = Number.isFinite(closeMs) ? stockholmDayKey(closeMs) : null;
  const kickDay = Number.isFinite(firstKick)
    ? stockholmDayKey(firstKick)
    : null;

  // Tippstängd / Spelas nu (matcher har startat, t.ex. 15:05)
  if (state === "Closed") return true;
  if (Number.isFinite(closeMs) && closeMs <= now) return true;
  if (started > 0) return true;

  // Dagens öppna kupong (t.ex. kvällens Topptipset) – inte morgondagens
  if (state !== "Finalized" && (closeDay === today || kickDay === today)) {
    return true;
  }
  return false;
}

/** Tidigaste avspark på kupongen (Stockholm), t.ex. "15:05". */
function firstKickoffClock(draw: DrawBundle): string | null {
  let first = Number.POSITIVE_INFINITY;
  for (const m of draw.matches || []) {
    const start = Date.parse(m.matchStart);
    if (Number.isFinite(start) && start < first) first = start;
  }
  if (!Number.isFinite(first)) return null;
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Stockholm",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(first));
}

function isHockeyTipOngoingForMall(
  tip: OddsetDayTip,
  now = Date.now()
): boolean {
  const matches = tip.hockey9Bundle?.matches || [];
  const coupon = tip.hockey9Coupon;
  if (matches.length < 7 && !coupon) return false;

  const trackedByNum = hockey9TrackedByEventNumber(tip);
  let started = 0;
  let finished = 0;
  let firstKick = Number.POSITIVE_INFINITY;
  const rows = matches.length
    ? matches
    : (coupon?.fixtures || []).map((f) => ({
        eventNumber: f.eventNumber,
        matchStart: f.kickoff,
        facit: null as MatchAnalysis["facit"],
      }));

  for (const m of rows) {
    const start = Date.parse(m.matchStart);
    if (Number.isFinite(start) && start < firstKick) firstKick = start;
    if (m.facit?.status === "ft" || m.facit?.status === "lottery") {
      finished += 1;
      started += 1;
      continue;
    }
    if (m.facit?.status === "live") {
      started += 1;
      continue;
    }
    const off = hockeyTrackedOutcome1x2(trackedByNum.get(m.eventNumber));
    if (off.finished) {
      finished += 1;
      started += 1;
      continue;
    }
    if (off.live) {
      started += 1;
      continue;
    }
    if (Number.isFinite(start) && start <= now) started += 1;
  }
  if (rows.length && finished >= rows.length) return false;

  const openTo = coupon?.openTo ? Date.parse(coupon.openTo) : NaN;
  const today = stockholmDayKey(now);
  const closeDay = Number.isFinite(openTo) ? stockholmDayKey(openTo) : null;
  const kickDay = Number.isFinite(firstKick)
    ? stockholmDayKey(firstKick)
    : null;

  if (Number.isFinite(openTo) && openTo <= now) return true;
  if (started > 0) return true;
  if (closeDay === today || kickDay === today) return true;
  // Snart: t.ex. fredag 01:00 när klockan är torsdag kväll
  const soonMs = 12 * 60 * 60 * 1000;
  if (Number.isFinite(openTo) && openTo > now && openTo - now <= soonMs) {
    return true;
  }
  if (
    Number.isFinite(firstKick) &&
    firstKick > now &&
    firstKick - now <= soonMs
  ) {
    return true;
  }
  return false;
}

const ODDSET_LS_KEY = "mikaels-oddset-tips-8h";
const ODDSET_LEARN_LS_KEY = "mikaels-oddset-lessons";
const HISTORY_LS_KEY = "mikaels-tips-history-8h";
const RESULT_STATS_LS_KEY = "mikaels-result-stats-v1";
const ODDSET_LEARN_RETENTION_MS = 21 * 24 * 60 * 60 * 1000;

function oddsetTipWithinRetention(t: OddsetTrackedTip, now = Date.now()): boolean {
  const kick = Date.parse(t.kickoff);
  // Avspark senaste 24 h (inkl. igår) → alltid behåll i Resultat
  if (
    Number.isFinite(kick) &&
    kick <= now &&
    now - kick <= TIP_HISTORY_PENDING_RETENTION_MS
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
    return Number.isFinite(at) && now - at <= TIP_HISTORY_SETTLED_RETENTION_MS;
  }
  const tipped = Date.parse(t.tippedAt);
  const at =
    Number.isFinite(kick) && Number.isFinite(tipped)
      ? Math.max(kick, tipped)
      : Number.isFinite(kick)
        ? kick
        : tipped;
  return Number.isFinite(at) && now - at <= TIP_HISTORY_PENDING_RETENTION_MS;
}

function loadOddsetLocalTips(): OddsetTrackedTip[] {
  if (typeof window === "undefined") return [];
  try {
    const raw =
      window.localStorage.getItem(ODDSET_LS_KEY) ||
      window.localStorage.getItem("mikaels-oddset-tips-24h");
    if (!raw) return [];
    const parsed = JSON.parse(raw) as OddsetTrackedTip[];
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter((t) => oddsetTipWithinRetention(t, now));
  } catch {
    return [];
  }
}

function saveOddsetLocalTips(tips: OddsetTrackedTip[]): void {
  if (typeof window === "undefined") return;
  try {
    const now = Date.now();
    const pruned = tips.filter((t) => oddsetTipWithinRetention(t, now));
    window.localStorage.setItem(ODDSET_LS_KEY, JSON.stringify(pruned));
  } catch {
    // private mode / quota
  }
}

/** Kort cache så Resultat-kolumner inte JSON-parsar localStorage varje render. */
let resultStatsCache: { at: number; store: ResultStatsStore } | null = null;
const RESULT_STATS_CACHE_MS = 5_000;

function loadResultStats(): ResultStatsStore {
  if (typeof window === "undefined") return emptyResultStats();
  const now = Date.now();
  if (
    resultStatsCache &&
    now - resultStatsCache.at < RESULT_STATS_CACHE_MS
  ) {
    return resultStatsCache.store;
  }
  try {
    const raw = window.localStorage.getItem(RESULT_STATS_LS_KEY);
    if (!raw) {
      const empty = emptyResultStats();
      resultStatsCache = { at: now, store: empty };
      return empty;
    }
    const parsed = JSON.parse(raw) as ResultStatsStore;
    if (!parsed?.byProduct) {
      const empty = emptyResultStats();
      resultStatsCache = { at: now, store: empty };
      return empty;
    }
    const store = {
      updatedAt: parsed.updatedAt || new Date().toISOString(),
      counted: parsed.counted || {},
      countedGames: parsed.countedGames || {},
      byProduct: parsed.byProduct || {},
    };
    resultStatsCache = { at: now, store };
    return store;
  } catch {
    return emptyResultStats();
  }
}

function saveResultStats(store: ResultStatsStore): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(RESULT_STATS_LS_KEY, JSON.stringify(store));
    resultStatsCache = { at: Date.now(), store };
  } catch {
    /* private mode */
  }
}

function recordHistoryIntoStats(
  picks: HistoryPick[],
  games?: TipHistoryResponse["games"]
): ResultStatsStore {
  const next = ingestSettledIntoStats(loadResultStats(), picks, games);
  saveResultStats(next);
  return next;
}

function loadOddsetLocalLessons(): OddsetLesson[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(ODDSET_LEARN_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as OddsetLesson[];
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter((l) => {
      const at = Date.parse(l.settledAt || l.tippedAt);
      return Number.isFinite(at) && now - at <= ODDSET_LEARN_RETENTION_MS;
    });
  } catch {
    return [];
  }
}

function saveOddsetLocalLessons(lessons: OddsetLesson[]): void {
  if (typeof window === "undefined") return;
  try {
    const now = Date.now();
    const byId = new Map<number, OddsetLesson>();
    for (const l of lessons) {
      if (!l?.eventId) continue;
      const at = Date.parse(l.settledAt || l.tippedAt);
      if (!Number.isFinite(at) || now - at > ODDSET_LEARN_RETENTION_MS) continue;
      byId.set(l.eventId, l);
    }
    window.localStorage.setItem(
      ODDSET_LEARN_LS_KEY,
      JSON.stringify([...byId.values()].slice(0, 80))
    );
  } catch {
    // private mode / quota
  }
}

function historyKeepUntilMs(p: HistoryPick): number {
  if (p.status === "won" || p.status === "lost") {
    const settled = p.settledAt ? Date.parse(p.settledAt) : NaN;
    if (Number.isFinite(settled)) return settled;
    const kick = p.kickoff ? Date.parse(p.kickoff) : NaN;
    if (Number.isFinite(kick)) return kick;
  }
  const kick = p.kickoff ? Date.parse(p.kickoff) : NaN;
  const tipped = Date.parse(p.tippedAt);
  if (Number.isFinite(kick) && Number.isFinite(tipped)) {
    return Math.max(kick, tipped);
  }
  return Number.isFinite(kick) ? kick : tipped;
}

/** Flytta gamla Oddset-hockeyrader till egen kolumn. */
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
      gameLabel: p.gameLabel
        ?.replace(/^Oddset · Hockey 1X2/, "Hockey 9")
        ?.replace(/^Hockey 1X2/, "Hockey 9")
        || `Hockey 9 · ${dayKey}`,
    };
  }
  return p;
}

function loadLocalHistoryPicks(): HistoryPick[] {
  if (typeof window === "undefined") return [];
  try {
    const raw =
      window.localStorage.getItem(HISTORY_LS_KEY) ||
      window.localStorage.getItem("mikaels-tips-history-24h");
    if (!raw) return [];
    const parsed = JSON.parse(raw) as HistoryPick[];
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed
      .map(normalizeHistoryPick)
      .filter((p) => isWithinHistoryRetention(p, now));
  } catch {
    return [];
  }
}

function historyStatusRank(s: HistoryPick["status"]): number {
  if (s === "won" || s === "lost") return 3;
  if (s === "live") return 2;
  return 1;
}

/** Slå ihop tipprader utan att tappa t.ex. #4826.
 *  Väntande tips: senaste omställda tipset (sista kollen) vinner pick. */
function mergeHistoryPickLists(...groups: HistoryPick[][]): HistoryPick[] {
  const byId = new Map<string, HistoryPick>();
  const now = Date.now();
  for (const group of groups) {
    for (const raw of group) {
      const p = normalizeHistoryPick(raw);
      if (!p?.id) continue;
      if (!isWithinHistoryRetention(p, now)) continue;
      const prev = byId.get(p.id);
      if (!prev) {
        byId.set(p.id, p);
        continue;
      }
      const prevSettled = prev.status === "won" || prev.status === "lost";
      const pSettled = p.status === "won" || p.status === "lost";
      // Avgjorda tips låses; annars ta senaste tipp
      let base: HistoryPick;
      let other: HistoryPick;
      if (prevSettled && !pSettled) {
        base = prev;
        other = p;
      } else if (pSettled && !prevSettled) {
        base = p;
        other = prev;
      } else if (
        historyStatusRank(p.status) !== historyStatusRank(prev.status)
      ) {
        const preferNew =
          historyStatusRank(p.status) > historyStatusRank(prev.status);
        base = preferNew ? p : prev;
        other = preferNew ? prev : p;
      } else {
        const pAt = Date.parse(p.tippedAt);
        const prevAt = Date.parse(prev.tippedAt);
        const preferP =
          Number.isFinite(pAt) && Number.isFinite(prevAt)
            ? pAt >= prevAt
            : true;
        base = preferP ? p : prev;
        other = preferP ? prev : p;
      }
      byId.set(p.id, {
        ...base,
        tippedAt:
          Date.parse(prev.tippedAt) <= Date.parse(p.tippedAt)
            ? prev.tippedAt
            : p.tippedAt,
        pick: base.pick,
        actual: base.actual ?? other.actual,
        resultNote: base.resultNote ?? other.resultNote,
        settledAt: base.settledAt ?? other.settledAt ?? null,
        costKr: base.costKr ?? other.costKr ?? null,
        apiSlug: base.apiSlug ?? other.apiSlug ?? null,
        gameLabel:
          (base.gameLabel || "").length >= (other.gameLabel || "").length
            ? base.gameLabel
            : other.gameLabel,
      });
    }
  }
  return [...byId.values()];
}

function saveLocalHistoryPicks(picks: HistoryPick[]): void {
  if (typeof window === "undefined") return;
  try {
    const merged = mergeHistoryPickLists(picks);
    window.localStorage.setItem(HISTORY_LS_KEY, JSON.stringify(merged));
  } catch {
    // private mode / quota
  }
}

/** Tolka 1X2 från "2" eller målstringen "1-2". */
function outcomeFromActual(actual: string | null | undefined): "1" | "X" | "2" | null {
  if (!actual) return null;
  const s = String(actual).trim().toUpperCase();
  if (s === "1" || s === "X" || s === "2") return s;
  const m = s.match(/^(\d+)\s*[-–]\s*(\d+)/);
  if (!m) return null;
  const h = Number(m[1]);
  const a = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(a)) return null;
  if (h > a) return "1";
  if (h < a) return "2";
  return "X";
}

/** Rätta 1X2-status mot målresultat (1X mot 2 = fel). */
function correctHistoryPickStatus(p: HistoryPick): HistoryPick {
  if (p.market !== "1x2") return p;
  const result1x2 = outcomeFromActual(p.actual);
  if (!result1x2) return p;
  const hit = p.pick.includes(result1x2);
  const status: HistoryPick["status"] = hit ? "won" : "lost";
  if (status === p.status) return p;
  return {
    ...p,
    status,
    resultNote: hit
      ? `Rätt · ${p.actual} (tipset ${p.pick.join("")} → ${result1x2})`
      : `Fel · ${p.actual} (tipset ${p.pick.join("")}, blev ${result1x2})`,
  };
}

function buildHistoryViewModel(
  picks: HistoryPick[],
  prevGames?: TipHistoryResponse["games"]
): TipHistoryResponse {
  const now = Date.now();
  const corrected = picks
    .filter((p) => isWithinHistoryRetention(p, now))
    .map(correctHistoryPickStatus);
  const won = corrected.filter((p) => p.status === "won").length;
  const lost = corrected.filter((p) => p.status === "lost").length;
  const live = corrected.filter((p) => p.status === "live").length;
  const pending = corrected.filter((p) => p.status === "pending").length;
  const payoutByKey = new Map(
    (prevGames || [])
      .filter((g) => g.payoutLabel)
      .map((g) => [g.gameKey, g.payoutLabel as string])
  );
  const byGame = new Map<string, HistoryPick[]>();
  for (const p of corrected) {
    const list = byGame.get(p.gameKey) || [];
    list.push(p);
    byGame.set(p.gameKey, list);
  }
  const games = [...byGame.entries()].map(([gameKey, list]) => {
    const w = list.filter((x) => x.status === "won").length;
    const l = list.filter((x) => x.status === "lost").length;
    const settled = w + l;
    const product = list[0].product;
    // PP/Topp: 8 rätt. V75≈5/7, V64≈4/6. Övriga: en miss ok på 8.
    const winThreshold =
      product === "powerplay" || product === "topptipset"
        ? list.length
        : product === "v75" || product === "v64"
          ? Math.max(1, list.length - 2)
          : product === "tvilling"
            ? Math.max(1, Math.ceil(list.length * 0.6))
          : product === "hockey_1x2"
            ? Math.max(1, list.length - 1)
          : list.length >= 7 && list.length <= 9
            ? Math.max(1, list.length - 1)
            : list.length;
    const systemResult: "won" | "lost" | "pending" =
      settled === list.length && list.length > 0
        ? w >= winThreshold
          ? "won"
          : "lost"
        : "pending";
    return {
      gameKey,
      product: list[0].product,
      label: list[0].gameLabel,
      tippedAt: list[0].tippedAt,
      total: list.length,
      settled,
      won: w,
      lost: l,
      pending: list.filter((x) => x.status === "pending").length,
      live: list.filter((x) => x.status === "live").length,
      costKr: list.find((x) => x.costKr != null)?.costKr ?? null,
      systemResult,
      drawNumber: list.find((x) => x.drawNumber != null)?.drawNumber ?? null,
      payoutLabel:
        systemResult === "won" ? payoutByKey.get(gameKey) || null : null,
    };
  });
  return {
    generatedAt: new Date().toISOString(),
    retentionHours: TIP_HISTORY_SETTLED_DAYS * 24,
    picks: corrected,
    games,
    totals: {
      total: corrected.length,
      settled: won + lost,
      won,
      lost,
      pending,
      live,
    },
  };
}

function oddsetToHistoryPicks(
  tips: OddsetTrackedTip[],
  tippedAtFallback: string
): HistoryPick[] {
  const now = Date.now();
  return tips.flatMap((t) => {
    const tippedAt = t.tippedAt || tippedAtFallback;
    const kickMs = t.kickoff ? Date.parse(t.kickoff) : NaN;
    // Resultat: inga framtida matcher som “väntar”
    if (Number.isFinite(kickMs) && kickMs > now) return [];
    const status =
      t.outcome === "won" || t.outcome === "lost" || t.outcome === "live"
        ? t.outcome
        : "pending";
    const is1x2 = t.market === "1x2";
    const isRedCard = t.market === "red_card";
    const isYellowCards = t.market === "yellow_cards";
    const isCorners = t.market === "corners";
    const isFhGoals = t.market === "fh_goals";
    const isFhRed = t.market === "fh_red_card";
    const isFhYellow = t.market === "fh_yellow_cards";
    const isFhCorners = t.market === "fh_corners";
    const isHockey1x2 = is1x2 && t.sport === "hockey";
    const pick1 = t.pick1x2 || "1";
    const kickIso = t.kickoff || tippedAt;
    let dayKey = tippedAt.slice(0, 10);
    try {
      dayKey = stockholmYmd(new Date(kickIso));
    } catch {
      /* keep tippedAt */
    }
    const dayLabel = fmtHistoryDate(kickIso);
    const marketKey = isHockey1x2
      ? "hockey_1x2"
      : is1x2
        ? "1x2"
        : isRedCard
          ? "red_card"
          : isYellowCards
            ? "yellow_cards"
            : isCorners
              ? "corners"
              : isFhGoals
                ? "fh_goals"
                : isFhRed
                  ? "fh_red_card"
                  : isFhYellow
                    ? "fh_yellow_cards"
                    : isFhCorners
                      ? "fh_corners"
                      : "over";
    const marketLabel = isHockey1x2
      ? `Hockey 9 · ${dayLabel}`
      : is1x2
        ? `Oddset · 1X2 · ${dayLabel}`
        : isRedCard
          ? `Oddset · Rött kort · ${dayLabel}`
          : isYellowCards
            ? `Oddset · Antal gula kort · ${dayLabel}`
            : isCorners
              ? `Oddset · Antal hörnor · ${dayLabel}`
              : isFhGoals
                ? `Oddset · 1H mål · ${dayLabel}`
                : isFhRed
                  ? `Oddset · 1H rött kort · ${dayLabel}`
                  : isFhYellow
                    ? `Oddset · 1H antal kort · ${dayLabel}`
                    : isFhCorners
                      ? `Oddset · 1H hörnor · ${dayLabel}`
                      : `Oddset · Över 1,5 · ${dayLabel}`;
    const market =
      is1x2
        ? ("1x2" as const)
        : isRedCard
          ? ("red_card" as const)
          : isYellowCards
            ? ("yellow_cards" as const)
            : isCorners
              ? ("corners" as const)
              : isFhGoals
                ? ("fh_goals" as const)
                : isFhRed
                  ? ("fh_red_card" as const)
                  : isFhYellow
                    ? ("fh_yellow_cards" as const)
                    : isFhCorners
                      ? ("fh_corners" as const)
                      : ("over_1_5" as const);
    const pick = is1x2
      ? [pick1]
      : isRedCard || isFhRed
        ? [isFhRed ? "fh_red_card" : "red_card"]
        : isYellowCards || isCorners || isFhGoals || isFhYellow || isFhCorners
          ? [
              `over_${String(
                t.line ??
                  (isCorners
                    ? "9.5"
                    : isFhCorners
                      ? "4.5"
                      : isFhGoals
                        ? "0.5"
                        : isFhYellow
                          ? "1.5"
                          : "4.5")
              ).replace(".", "_")}`,
            ]
          : ["over_1_5"];
    return [{
      id: is1x2
        ? `oddset:${t.eventId}:1x2:${pick1}`
        : isRedCard
          ? `oddset:${t.eventId}:red_card`
          : isYellowCards
            ? `oddset:${t.eventId}:yellow_cards:${t.line ?? "?"}`
            : isCorners
              ? `oddset:${t.eventId}:corners:${t.line ?? "?"}`
              : isFhGoals
                ? `oddset:${t.eventId}:fh_goals:${t.line ?? "?"}`
                : isFhRed
                  ? `oddset:${t.eventId}:fh_red_card`
                  : isFhYellow
                    ? `oddset:${t.eventId}:fh_yellow_cards:${t.line ?? "?"}`
                    : isFhCorners
                      ? `oddset:${t.eventId}:fh_corners:${t.line ?? "?"}`
                      : `oddset:${t.eventId}:over`,
      product: (isHockey1x2 ? "hockey_1x2" : "oddset") as HistoryProduct,
      // Gruppera per speldatum (Stockholm) + marknad
      gameKey: isHockey1x2
        ? `hockey_1x2:${dayKey}`
        : `oddset:${marketKey}:${dayKey}`,
      gameLabel: marketLabel,
      tippedAt,
      description: `${t.home} – ${t.away}`,
      home: t.home,
      away: t.away,
      market,
      pick,
      kickoff: t.kickoff || null,
      drawNumber: null,
      eventNumber: null,
      eventId: t.eventId,
      status,
      actual:
        t.homeGoals != null && t.awayGoals != null
          ? `${t.homeGoals}-${t.awayGoals}`
          : (isRedCard || isFhRed) && t.redCards != null
            ? `${t.redCards} rött`
            : (isYellowCards || isFhYellow) && t.yellowCards != null
              ? `${t.yellowCards} gula`
              : (isCorners || isFhCorners) && t.corners != null
                ? `${t.corners} hörnor`
                : null,
      resultNote: t.resultNote,
      settledAt:
        status === "won" || status === "lost"
          ? t.settledAt || tippedAt
          : t.settledAt || null,
    }];
  });
}

function drawToHistoryPicks(
  draw: DrawBundle,
  tippedAt: string
): HistoryPick[] {
  const product = draw.productKind as HistoryProduct;
  if (
    product !== "powerplay" &&
    product !== "topptipset" &&
    product !== "stryktipset" &&
    product !== "europatipset" &&
    product !== "maltipset"
  ) {
    return [];
  }

  // Resultat: bara omgångar som stängt / spelas nu – inte framtida tipp
  const state = String(draw.drawState || "");
  const closeMs = Date.parse(draw.closeTime);
  const started =
    state === "Closed" ||
    state === "Finalized" ||
    (Number.isFinite(closeMs) && closeMs <= Date.now());
  if (!started) return [];

  let systems = (draw.systems || []).filter(
    (s) => s.costKr >= 108 && s.costKr <= 720
  );
  // Powerplay + Topptipset: se till att 192 kr alltid sparas i resultat 8 h
  if (product === "powerplay" || product === "topptipset") {
    const has192 = systems.some((s) => s.costKr === 192);
    if (!has192) {
      const forced = (draw.systems || []).find((s) => s.costKr === 192);
      if (forced) systems = [...systems, forced];
    }
    // I resultat: visa främst 192 kr (dagligt) + ev. 108 kr – inte alla system
    systems = systems.filter(
      (s) => s.costKr === 192 || s.costKr === 108
    );
  }
  if (!systems.length) return [];

  const first = draw.matches[0];
  const firstLabel = first
    ? `${first.home.name}–${first.away.name}`
    : null;
  const playing =
    state === "Closed" ||
    (state !== "Finalized" &&
      Number.isFinite(closeMs) &&
      closeMs <= Date.now());
  const baseLabel = [
    `${productHistoryLabel(product)} #${draw.drawNumber}`,
    playing ? "Spelas nu" : null,
    firstLabel,
  ]
    .filter(Boolean)
    .join(" · ");
  const out: HistoryPick[] = [];
  const now = Date.now();

  for (const system of systems) {
    const costKr = system.costKr;
    const gameKey = `${product}:${draw.drawNumber}:${costKr}`;
    const gameLabel = `${baseLabel} · ${costKr} kr`;

    if (system.kind === "mal" || product === "maltipset") {
      const malNums = new Set(
        system.malEventNumbers?.length
          ? system.malEventNumbers
          : draw.malTip || []
      );
      for (const m of draw.matches) {
        if (!malNums.has(m.eventNumber) && !m.malSelected) continue;
        const kick = m.matchStart ? Date.parse(m.matchStart) : NaN;
        if (Number.isFinite(kick) && kick > now) continue;
        out.push({
          id: `${product}:${draw.drawNumber}:${costKr}:${m.eventNumber}`,
          product,
          gameKey,
          gameLabel: `${gameLabel} · Mål`,
          tippedAt,
          description: m.description,
          home: m.home.name,
          away: m.away.name,
          market: "mal",
          pick: ["mal"],
          kickoff: m.matchStart || null,
          drawNumber: draw.drawNumber,
          eventNumber: m.eventNumber,
          eventId: null,
          apiSlug: draw.apiSlug || null,
          status: "pending",
          actual: null,
          resultNote: null,
          costKr,
        });
      }
      continue;
    }

    for (const p of system.picks) {
      const match = draw.matches.find((m) => m.eventNumber === p.eventNumber);
      const kick = match?.matchStart ? Date.parse(match.matchStart) : NaN;
      if (Number.isFinite(kick) && kick > now) continue;
      out.push({
        id: `${product}:${draw.drawNumber}:${costKr}:${p.eventNumber}`,
        product,
        gameKey,
        gameLabel,
        tippedAt,
        description:
          p.description || match?.description || `Match ${p.eventNumber}`,
        home: match?.home.name || "",
        away: match?.away.name || "",
        market: "1x2",
        pick: p.outcomes,
        kickoff: match?.matchStart || null,
        drawNumber: draw.drawNumber,
        eventNumber: p.eventNumber,
        eventId: null,
        apiSlug: draw.apiSlug || null,
        status: "pending",
        actual: null,
        resultNote: null,
        costKr,
      });
    }
  }

  return out;
}

/** V75/V64 tipprad → resultatbibliotek (en rad per avdelning). */
function atgTipToHistoryPicks(tip: V75DayTip): HistoryPick[] {
  const product = tip.product === "V64" ? "v64" : "v75";
  const label = product === "v64" ? "V64" : "V75";
  // Endast när omgången startat / tips aktiverats – inga framtida förhands
  const firstStart = tip.legs
    .map((l) => (l.startTime ? Date.parse(l.startTime) : NaN))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b)[0];
  const started =
    tip.tipsActivated === true ||
    (firstStart != null && firstStart <= Date.now());
  if (!started) return [];
  if (!tip.legs?.length) return [];

  const tippedAt = tip.generatedAt || new Date().toISOString();
  const costKr = tip.tipCostKr ?? null;
  const tracks = tip.trackNames?.length
    ? tip.trackNames.join("/")
    : "";
  const gameKey = `${product}:${tip.playDate}:${tip.gameId || "tip"}`;
  const gameLabel = [
    `${label} · ${tip.playDateLabel || tip.playDate}`,
    tracks || null,
    tip.tipsStreckLabel || null,
    costKr != null ? `${Math.round(costKr)} kr` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const out: HistoryPick[] = [];
  for (const leg of tip.legs) {
    const nums = (leg.pickNumbers || []).filter((n) => Number.isFinite(n));
    if (!nums.length) continue;
    const kick = leg.startTime ? Date.parse(leg.startTime) : NaN;
    if (Number.isFinite(kick) && kick > Date.now()) continue;
    out.push({
      id: `${product}:${tip.gameId || tip.playDate}:leg:${leg.leg}`,
      product,
      gameKey,
      gameLabel,
      tippedAt,
      description:
        leg.raceName ||
        `${label}-${leg.leg}${leg.trackName ? ` · ${leg.trackName}` : ""}`,
      home: leg.trackName || label,
      away: leg.pickLabel || nums.join(","),
      market: "atg_win",
      pick: nums.map(String),
      kickoff: leg.startTime || tip.startTime || null,
      drawNumber: null,
      eventNumber: leg.leg,
      eventId: null,
      raceId: leg.raceId || null,
      status: "pending",
      actual: null,
      resultNote: null,
      costKr,
    });
  }
  return out;
}


/** Tvilling tipprad → resultatbibliotek (en rad per lopp). */
function tvillingTipToHistoryPicks(tip: TvillingDayTip): HistoryPick[] {
  if (!tip.races?.length) return [];
  const firstStart = tip.races
    .map((r) => (r.startTime ? Date.parse(r.startTime) : NaN))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b)[0];
  const started =
    tip.tipsActivated === true ||
    (firstStart != null && firstStart <= Date.now());
  if (!started) return [];

  const tippedAt = tip.generatedAt || new Date().toISOString();
  const costKr = tip.tipCostKr ?? null;
  const tracks = tip.trackNames?.length ? tip.trackNames.join("/") : "";
  const gameKey = `tvilling:${tip.playDate}:tip`;
  const gameLabel = [
    `Tvilling · ${tip.playDateLabel || tip.playDate}`,
    tracks || null,
    tip.tipsStreckLabel || null,
    costKr != null ? `${Math.round(costKr)} kr` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const out: HistoryPick[] = [];
  for (const race of tip.races) {
    const nums = (race.pickNumbers || []).filter((n) => Number.isFinite(n));
    if (!nums.length) continue;
    const kick = race.startTime ? Date.parse(race.startTime) : NaN;
    if (Number.isFinite(kick) && kick > Date.now()) continue;
    out.push({
      id: `tvilling:${tip.playDate}:race:${race.raceId}`,
      product: "tvilling",
      gameKey,
      gameLabel,
      tippedAt,
      description:
        race.raceName ||
        `L${race.raceNumber}${race.trackName ? ` · ${race.trackName}` : ""}`,
      home: race.trackName || "Tvilling",
      away: race.pickLabel || nums.join(","),
      market: "atg_twin",
      pick: nums.map(String),
      kickoff: race.startTime || tip.startTime || null,
      drawNumber: null,
      eventNumber: race.raceNumber,
      eventId: null,
      raceId: race.raceId || null,
      status: "pending",
      actual: null,
      resultNote: null,
      costKr,
    });
  }
  return out;
}

function TvillingRaceCard({
  race,
  open,
  onToggle,
}: {
  race: TvillingRaceTip;
  open: boolean;
  onToggle: () => void;
}) {
  const shown = race.horses.filter(
    (h) =>
      h.inTip ||
      h.inBestPair ||
      h.misleading ||
      h.classDrop?.dropped ||
      h.highWinRate ||
      h.lowOddsReview?.isLowOdds ||
      h.dualDriverLongshot ||
      (h.valueEdgePct != null && h.valueEdgePct >= 6) ||
      (h.tipMentions.length > 0 && h.tipConsensus !== "none")
  );
  const list = (shown.length ? shown : race.horses.slice(0, 4)).sort(
    (a, b) => a.startNumber - b.startNumber
  );
  const shortName =
    race.raceName.length > 48
      ? `${race.raceName.slice(0, 46)}…`
      : race.raceName;

  return (
    <article
      className={`match-card v75-leg-card history-game-collapsible${
        open ? " is-open" : " is-collapsed"
      }`}
    >
      <button
        type="button"
        className="history-game-toggle v75-leg-toggle"
        aria-expanded={open}
        onClick={onToggle}
      >
        <span className="history-game-toggle-main">
          <span className="history-game-toggle-title">
            <span className="match-num v75-toggle-num">L{race.raceNumber}</span>{" "}
            {shortName}
          </span>
          <span className="reason">
            {race.trackName}
            {race.distance != null ? ` · ${race.distance} m` : ""}
            {race.startTime ? ` · ${fmtTime(race.startTime)}` : ""}
            {` · ${race.summary}`}
          </span>
        </span>
        <span className="history-game-toggle-meta">
          <span className="pick-cell on">{race.pickLabel || "–"}</span>
          <span className="history-game-chevron" aria-hidden="true">
            {open ? "▾" : "▸"}
          </span>
        </span>
      </button>

      {open && (
        <div className="v75-leg-body">
          <div className="v75-horse-list">
            {list.map((h) => (
              <div key={h.startNumber}>
                <V75HorseRow h={h} />
                {(h.inBestPair || h.inTip) && (
                  <div className="reason" style={{ marginLeft: "2.5rem" }}>
                    {h.inBestPair ? "★ bästa tvillingpar" : "i tipset"}
                  </div>
                )}
              </div>
            ))}
          </div>
          <p className="panel-lead" style={{ marginTop: "0.6rem" }}>
            Bästa par {race.bestPairLabel}
            {race.bestPairOdds != null
              ? ` · odds ca ${String(race.bestPairOdds).replace(".", ",")}`
              : ""}
            {" · "}
            {race.tipCombinations} komb · {fmtKr(race.tipCostKr)} kr
          </p>
          {race.alerts.length > 0 && (
            <ul
              className="alert-list table-alerts"
              style={{ marginTop: "0.6rem" }}
            >
              {race.alerts.slice(0, 4).map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}

function TvillingView({ tip }: { tip: TvillingDayTip }) {
  const product = "Tvilling";
  const [openRaces, setOpenRaces] = useState<Record<string, boolean>>({});
  const isOpen = (id: string) => openRaces[id] === true;
  const toggleRace = (id: string) =>
    setOpenRaces((prev) => ({ ...prev, [id]: !prev[id] }));
  const expandAll = () =>
    setOpenRaces(
      Object.fromEntries(tip.races.map((r) => [r.raceId, true])) as Record<
        string,
        boolean
      >
    );
  const collapseAll = () => setOpenRaces({});
  const tipsActive = tip.tipsActivated !== false;
  const strategies = tip.driverStrategies || [];
  const preRaces = tip.preRaces || [];

  return (
    <div className="rise">
      <section className="panel">
        <h2>
          {product} · {tip.playDateLabel}
          {tip.trackNames.length ? ` · ${tip.trackNames.join("/")}` : ""}
        </h2>
        <p className="panel-lead">
          ATG {tip.status}
          {tip.startTime ? ` · start ${fmtTime(tip.startTime)}` : ""}
          {" · "}
          radpris {String(tip.rowPriceKr).replace(".", ",")} kr
        </p>
        <p className="panel-lead">
          <a
            href={tip.atgUrl}
            target="_blank"
            rel="noreferrer"
            className="oddset-link"
          >
            Öppna Tvilling på ATG
          </a>
        </p>
      </section>

      {(strategies.length > 0 ||
        tip.dualDriverSignals.length > 0 ||
        preRaces.length > 0) && (
        <section className="panel">
          <h2>Kuskanalys · före tippraden</h2>
          <p className="panel-lead">
            Samma kusklogik som V75/V64: lågodds först, högodds om den missar.
          </p>
          {preRaces.length > 0 && (
            <>
              <h3>Förelopp</h3>
              <p className="panel-lead">
                {tip.tipsPhaseNote ||
                  (tipsActive
                    ? "Förelopp klara – riktiga tips aktiva."
                    : "Väntar på förelopp innan riktiga tips aktiveras.")}
              </p>
              <ul className="alert-list table-alerts">
                {preRaces.map((r) => (
                  <li key={r.raceId}>
                    {r.trackName} lopp {r.raceNumber}
                    {r.startTime ? ` · ${fmtTime(r.startTime)}` : ""}
                    {" · "}
                    {r.finished ? "klart" : r.status || "väntar"}
                  </li>
                ))}
              </ul>
            </>
          )}
          {strategies.length > 0 && (
            <>
              <h3>Lågodds → högodds</h3>
              <ul className="alert-list learning-alerts">
                {strategies.map((s) => (
                  <li key={`${s.driver}-${s.lowMount?.leg}-${s.highMount?.leg}`}>
                    <strong>{s.driver}</strong>
                    {s.lowBeforeHigh ? " · klassiskt mönster" : " · omvänt"}
                    <div className="reason" style={{ marginTop: "0.2rem" }}>
                      {s.strategy}
                    </div>
                    {s.focusIfLowMisses && (
                      <div className="reason" style={{ marginTop: "0.15rem" }}>
                        Om lågodds missar → L{s.focusIfLowMisses.leg} #
                        {s.focusIfLowMisses.startNumber}{" "}
                        {s.focusIfLowMisses.horseName}
                        {s.focusIfLowMisses.winOdds != null
                          ? ` @ ${String(s.focusIfLowMisses.winOdds).replace(".", ",")}`
                          : ""}
                      </div>
                    )}
                    {s.preRaceNote && (
                      <div className="reason" style={{ marginTop: "0.15rem" }}>
                        {s.preRaceNote}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          {tip.dualDriverSignals.length > 0 && (
            <>
              <h3>Dubbelkuskar (2 lopp) · högst odds</h3>
              <ul className="alert-list table-alerts">
                {tip.dualDriverSignals.map((s) => (
                  <li key={`${s.driver}-${s.focusLeg}-${s.focusStartNumber}`}>
                    <strong>{s.driver}</strong>: fokusera L{s.focusLeg} #
                    {s.focusStartNumber} {s.focusHorse}
                    {s.focusOdds != null
                      ? ` @ ${String(s.focusOdds).replace(".", ",")}`
                      : ""}{" "}
                    (högst odds av två)
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      <section className="panel">
        <h2>
          Tvilling tipprad · {tip.tipsStreckLabel}
          {!tipsActive ? " · förhands" : ""}
        </h2>
        {!tipsActive && (
          <p className="panel-lead">
            {tip.tipsPhaseNote ||
              "Riktiga tippboostar aktiveras när föreloppen är klara."}
          </p>
        )}
        <div className="tip-strip" aria-label="Tvilling tipsstreck">
          <strong>
            {tip.tipsStreckLabel}
            {" · "}
            {fmtKr(tip.tipCostKr)} kr
            <span style={{ fontWeight: 500, opacity: 0.85 }}>
              {" "}
              ({tip.tipRows} komb ×{" "}
              {String(tip.rowPriceKr).replace(".", ",")} kr)
              {!tipsActive ? " · förhandstips" : ""}
            </span>
          </strong>
          <div className="tip-strip-picks">
            {tip.races.map((r) => (
              <span key={r.raceId} className="tip-strip-pick">
                <em>L{r.raceNumber}</em>
                {r.pickLabel || "–"}
                <span style={{ opacity: 0.65, marginLeft: "0.25rem" }}>
                  (par {r.bestPair[0]}-{r.bestPair[1]})
                </span>
              </span>
            ))}
          </div>
        </div>
        <p className="panel-lead" style={{ marginTop: "0.75rem" }}>
          <strong style={{ fontWeight: 650 }}>{tip.tipsStreckLabel}</strong>
          {" · "}
          {tip.couponLine}
        </p>
        <ul className="alert-list table-alerts">
          {tip.rules.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </section>

      {(tip.misleadingFavorites.length > 0 ||
        tip.valueHorses.length > 0 ||
        tip.homeTrackHorses.length > 0 ||
        tip.classDropHorses.length > 0 ||
        tip.highWinRateHorses.length > 0 ||
        tip.lowOddsReviews.length > 0) && (
        <section className="panel">
          <h2>Signaler · klass, seger%, lågodds &amp; värde</h2>
          <div className="grid-2 mobile-stack">
            {tip.classDropHorses.length > 0 && (
              <div>
                <h3>Nergraderade</h3>
                <ul className="alert-list table-alerts">
                  {tip.classDropHorses.map((m) => (
                    <li key={`cd-${m.leg}-${m.startNumber}`}>
                      L{m.leg} #{m.startNumber} {m.name}: {m.note}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {tip.highWinRateHorses.length > 0 && (
              <div>
                <h3>Högre seger% än fältet</h3>
                <ul className="alert-list table-alerts">
                  {tip.highWinRateHorses.map((m) => (
                    <li key={`wr-${m.leg}-${m.startNumber}`}>
                      L{m.leg} #{m.startNumber} {m.name}:{" "}
                      {String(m.winRatePct).replace(".", ",")}% (+
                      {String(m.edgePct).replace(".", ",")}%-enh.)
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {tip.lowOddsReviews.length > 0 && (
            <>
              <h3>Lågoddsare granskade</h3>
              <ul className="alert-list table-alerts">
                {tip.lowOddsReviews.map((m) => (
                  <li key={`lo-${m.leg}-${m.startNumber}`}>
                    L{m.leg} #{m.startNumber} {m.name} @{" "}
                    {String(m.winOdds).replace(".", ",")}
                    {m.supported === true
                      ? " · stödd"
                      : m.supported === false
                        ? " · svag"
                        : ""}
                    {m.note ? ` – ${m.note}` : ""}
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="grid-2 mobile-stack">
            {tip.misleadingFavorites.length > 0 && (
              <div>
                <h3>Missvisande favoriter</h3>
                <ul className="alert-list table-alerts">
                  {tip.misleadingFavorites.map((m) => (
                    <li key={`${m.leg}-${m.startNumber}`}>
                      L{m.leg} #{m.startNumber} {m.name}: {m.note}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {tip.valueHorses.length > 0 && (
              <div>
                <h3>Överodds / värde</h3>
                <ul className="alert-list table-alerts">
                  {tip.valueHorses.map((v) => (
                    <li key={`${v.leg}-${v.startNumber}`}>
                      L{v.leg} #{v.startNumber} {v.name} (+
                      {String(v.edgePct).replace(".", ",")}%)
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {tip.homeTrackHorses.length > 0 && (
            <>
              <h3>Hästar som trivs hemma</h3>
              <p className="panel-lead">
                {tip.homeTrackHorses
                  .slice(0, 10)
                  .map((h) => `L${h.leg} #${h.startNumber} ${h.name}`)
                  .join(" · ")}
              </p>
            </>
          )}
        </section>
      )}

      <section className="panel panel-systems">
        <h2>Lopp</h2>
        <p className="panel-lead">
          Samma analys som V75/V64. Tippa 2–3 hästar – rätt om 1:a och 2:a ingår
          (valfri ordning).
        </p>
        <div className="v75-leg-toolbar">
          <button type="button" className="system-btn" onClick={expandAll}>
            Öppna alla
          </button>
          <button type="button" className="system-btn" onClick={collapseAll}>
            Stäng alla
          </button>
        </div>
        <div className="match-cards v75-leg-list">
          {tip.races.map((race) => (
            <TvillingRaceCard
              key={race.raceId}
              race={race}
              open={isOpen(race.raceId)}
              onToggle={() => toggleRace(race.raceId)}
            />
          ))}
        </div>
      </section>

      <section className="panel panel-articles">
        <h2>Tips från webben</h2>
        <p className="panel-lead">
          Källor som lästs in nu
          {tip.externalSources.filter((s) => s.ok).length
            ? ` (${tip.externalSources.filter((s) => s.ok).length} ok)`
            : ""}
          .
        </p>
        <ul className="alert-list table-alerts">
          {tip.externalSources.map((s) => (
            <li key={s.source}>
              {s.ok ? "✓" : "✗"}{" "}
              {s.url ? (
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.source}
                </a>
              ) : (
                s.source
              )}
              {s.note ? ` – ${s.note}` : ""}
            </li>
          ))}
        </ul>
        {tip.headlineSignals.length > 0 && (
          <>
            <h3>Rubriker / signaler</h3>
            <ul className="alert-list learning-alerts">
              {tip.headlineSignals.slice(0, 8).map((h, i) => (
                <li key={`${h.source}-${i}`}>
                  <strong>{h.source}</strong>: {h.snippet || h.title}
                  {h.sentiment !== "mention" ? ` · ${h.sentiment}` : ""}
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="panel-lead">{tip.disclaimer}</p>
      </section>
    </div>
  );
}

function outcomeRank(o: OddsetTrackedTip["outcome"] | undefined): number {
  if (o === "won" || o === "lost") return 3;
  if (o === "live") return 2;
  return 1;
}

function oddsetTrackKey(t: OddsetTrackedTip | OddsetCandidate): string {
  if (t.market === "1x2") return `${t.eventId}:1x2:${t.pick1x2 || "?"}`;
  if (t.market === "yellow_cards")
    return `${t.eventId}:yellow_cards:${t.line ?? "?"}`;
  if (t.market === "corners") return `${t.eventId}:corners:${t.line ?? "?"}`;
  if (t.market === "red_card") return `${t.eventId}:red_card`;
  if (t.market === "fh_goals")
    return `${t.eventId}:fh_goals:${t.line ?? "?"}`;
  if (t.market === "fh_yellow_cards")
    return `${t.eventId}:fh_yellow_cards:${t.line ?? "?"}`;
  if (t.market === "fh_corners")
    return `${t.eventId}:fh_corners:${t.line ?? "?"}`;
  if (t.market === "fh_red_card") return `${t.eventId}:fh_red_card`;
  return `${t.eventId}:${t.market || "over_1_5"}`;
}

function mergeOddsetTracked(
  ...groups: Array<OddsetTrackedTip[] | undefined>
): OddsetTrackedTip[] {
  const byId = new Map<string, OddsetTrackedTip>();
  for (const group of groups) {
    for (const t of group || []) {
      if (!t?.eventId) continue;
      const key = oddsetTrackKey(t);
      const prev = byId.get(key);
      if (!prev) {
        byId.set(key, t);
        continue;
      }
      const tippedAt =
        Date.parse(prev.tippedAt) <= Date.parse(t.tippedAt)
          ? prev.tippedAt
          : t.tippedAt;
      const preferNew = outcomeRank(t.outcome) >= outcomeRank(prev.outcome);
      const base = preferNew ? t : prev;
      const other = preferNew ? prev : t;
      byId.set(key, {
        ...base,
        tippedAt,
        homeGoals: base.homeGoals ?? other.homeGoals,
        awayGoals: base.awayGoals ?? other.awayGoals,
        totalGoals: base.totalGoals ?? other.totalGoals,
        settledAt: base.settledAt ?? other.settledAt,
        resultNote: base.resultNote ?? other.resultNote,
      });
    }
  }
  return [...byId.values()].sort(
    (a, b) =>
      Date.parse(b.tippedAt) - Date.parse(a.tippedAt) ||
      Date.parse(a.kickoff) - Date.parse(b.kickoff)
  );
}

type ProductKind =
  | "powerplay"
  | "topptipset"
  | "stryktipset"
  | "europatipset"
  | "maltipset"
  | "oddset"
  | "hockey9"
  | "v75"
  | "v64"
  | "tvilling"
  | "icefishing"
  | "mallar";

const DRAW_PRODUCTS: Array<
  Exclude<
    ProductKind,
    | "oddset"
    | "hockey9"
    | "v75"
    | "v64"
    | "tvilling"
    | "icefishing"
    | "mallar"
  >
> = [
  "topptipset",
  "powerplay",
  "stryktipset",
  "europatipset",
  "maltipset",
];

const MALLAR_DRAW_PRODUCTS: Array<{
  id: MallarDrawProduct;
  label: string;
  need: string;
}> = [
  { id: "topptipset", label: "Topptipset", need: "8/8" },
  { id: "powerplay", label: "Powerplay", need: "8/8" },
  { id: "stryktipset", label: "Stryktipset", need: "≈10/13" },
  { id: "europatipset", label: "Europatipset", need: "≈10/13" },
];

const HISTORY_PRODUCT_COLUMNS: Array<{
  id: HistoryProduct;
  label: string;
}> = [
  { id: "powerplay", label: "Powerplay" },
  { id: "topptipset", label: "Topptipset" },
  { id: "stryktipset", label: "Stryktipset" },
  { id: "europatipset", label: "Europatipset" },
  { id: "maltipset", label: "Måltipset" },
  { id: "v75", label: "V75" },
  { id: "v64", label: "V64" },
  { id: "tvilling", label: "Tvilling" },
  { id: "oddset", label: "Oddset" },
  { id: "hockey_1x2", label: "Hockey 9" },
];

function productLabel(p: ProductKind): string {
  switch (p) {
    case "stryktipset":
      return "Stryktipset";
    case "europatipset":
      return "Europatipset";
    case "maltipset":
      return "Måltipset";
    case "topptipset":
      return "Topptipset";
    case "powerplay":
      return "Powerplay";
    case "oddset":
      return "Oddset";
    case "hockey9":
      return "Hockey 9";
    case "v75":
      return "V75";
    case "v64":
      return "V64";
    case "tvilling":
      return "Tvilling";
    case "icefishing":
      return "Ice Fishing";
    case "mallar":
      return "Mallar";
  }
}

type MallarOngoingItem =
  | {
      kind: "draw";
      key: string;
      product: MallarDrawProduct;
      label: string;
      need: string;
      draw: DrawBundle;
      started: number;
      finished: number;
      total: number;
    }
  | {
      kind: "hockey9";
      key: string;
      label: string;
      need: string;
      tip: OddsetDayTip;
      started: number;
      finished: number;
      total: number;
    };

function countDrawProgress(draw: DrawBundle, now = Date.now()) {
  let started = 0;
  let finished = 0;
  for (const m of draw.matches || []) {
    if (m.facit?.status === "ft" || m.facit?.status === "lottery") {
      started += 1;
      finished += 1;
    } else if (m.facit?.status === "live") {
      started += 1;
    } else {
      const start = Date.parse(m.matchStart);
      if (Number.isFinite(start) && start <= now) started += 1;
    }
  }
  return { started, finished, total: draw.matches?.length || 0 };
}

function countHockeyProgress(tip: OddsetDayTip, now = Date.now()) {
  const matches = tip.hockey9Bundle?.matches || [];
  const trackedByNum = hockey9TrackedByEventNumber(tip);
  let started = 0;
  let finished = 0;
  for (const m of matches) {
    if (m.facit?.status === "ft" || m.facit?.status === "lottery") {
      started += 1;
      finished += 1;
      continue;
    }
    if (m.facit?.status === "live") {
      started += 1;
      continue;
    }
    const off = hockeyTrackedOutcome1x2(trackedByNum.get(m.eventNumber));
    if (off.finished) {
      started += 1;
      finished += 1;
    } else if (off.live) {
      started += 1;
    } else {
      const kick = Date.parse(m.matchStart);
      if (Number.isFinite(kick) && kick <= now) started += 1;
    }
  }
  return {
    started,
    finished,
    total: matches.length || tip.hockey9Coupon?.fixtures.length || 0,
  };
}

/** Oddset-tracking endast för facit/live – inte för tipp/odds. */
function hockey9TrackedByEventNumber(
  tip: OddsetDayTip
): Map<number, OddsetTrackedTip> {
  const byEventId = new Map<number, OddsetTrackedTip>();
  for (const t of tip.tracked || []) {
    if (t.market === "1x2" || t.sport === "hockey") {
      const prev = byEventId.get(t.eventId);
      if (!prev || outcomeRank(t.outcome) >= outcomeRank(prev.outcome)) {
        byEventId.set(t.eventId, t);
      }
    }
  }
  const map = new Map<number, OddsetTrackedTip>();
  for (const c of [
    ...(tip.selectedHockey1x2 || []),
    ...(tip.candidatesHockey1x2 || []),
  ]) {
    const num = c.couponEventNumber;
    if (!num || map.has(num)) continue;
    const tr = byEventId.get(c.eventId);
    if (tr) map.set(num, tr);
  }
  return map;
}

function MallarHubView() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<MallarOngoingItem[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        // Första laddning: cache OK. Uppdatera-knappen (reloadToken>0): fresh.
        const freshQ = reloadToken > 0 ? "&fresh=1" : "";
        const drawFetches = MALLAR_DRAW_PRODUCTS.map(async (meta) => {
          try {
            const res = await fetch(
              `/api/draws?product=${meta.id}&light=1${freshQ}`,
              { cache: "no-store" }
            );
            const json = (await res.json()) as ApiResponse;
            if (!res.ok) {
              console.warn(`Mallar: ${meta.label} misslyckades`, json.error);
              return { meta, draws: [] as DrawBundle[] };
            }
            return { meta, draws: json.draws || [] };
          } catch (e) {
            console.warn(`Mallar: ${meta.label} fel`, e);
            return { meta, draws: [] as DrawBundle[] };
          }
        });
        const oddsetRes = fetch("/api/oddset", {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            clientTips: loadOddsetLocalTips(),
            clientLessons: loadOddsetLocalLessons(),
          }),
        }).then(async (res) => {
          const json = (await res.json()) as OddsetDayTip & { error?: string };
          if (!res.ok) throw new Error(json.error || "Kunde inte hämta Hockey 9");
          return json;
        });

        const [drawBundles, oddsetTip] = await Promise.all([
          Promise.all(drawFetches),
          oddsetRes.catch(() => null),
        ]);
        if (cancelled) return;

        const now = Date.now();
        const next: MallarOngoingItem[] = [];
        for (const { meta, draws } of drawBundles) {
          for (const draw of draws) {
            if (!isDrawOngoingForMall(draw, now)) continue;
            const prog = countDrawProgress(draw, now);
            const sale = draw.netSale
              ? ` · oms ${String(draw.netSale).replace(",00", "")} kr`
              : "";
            // Daglig / Extra (Europa) / Stryk – samma produktfamilj, olika kuponger
            const slug = draw.apiSlug || "";
            const name =
              meta.id === "topptipset"
                ? slug === "topptipsetextra" ||
                  /extra|europa/i.test(draw.productName || "")
                  ? "Topptipset Europa"
                  : slug === "topptipsetstryk" ||
                      /stryk/i.test(draw.productName || "")
                    ? "Topptipset Stryk"
                    : "Topptipset"
                : draw.productName && draw.productName !== meta.label
                  ? draw.productName
                  : meta.label;
            const kick = firstKickoffClock(draw);
            const kickNote = kick ? ` · avspark från ${kick}` : "";
            next.push({
              kind: "draw",
              key: `${meta.id}:${draw.apiSlug || meta.id}:${draw.drawNumber}`,
              product: meta.id,
              label: `${name} · #${draw.drawNumber}${sale}${kickNote}`,
              need: meta.need,
              draw,
              ...prog,
            });
          }
        }
        if (oddsetTip && isHockeyTipOngoingForMall(oddsetTip, now)) {
          const prog = countHockeyProgress(oddsetTip, now);
          const roundId =
            oddsetTip.hockey9Coupon?.roundId ||
            oddsetTip.hockey9Bundle?.roundId;
          const pot = oddsetTip.hockey9Coupon?.estimatedJackpotKr;
          const potNote =
            pot != null
              ? ` · pott ${Math.round(pot).toLocaleString("sv-SE")} kr`
              : "";
          next.push({
            kind: "hockey9",
            key: `hockey9:${roundId || oddsetTip.playDate || "today"}`,
            label: `Hockey 9 · 1X2-Tipset${
              roundId ? ` #${roundId}` : ""
            }${potNote}`,
            need: "9/9",
            tip: oddsetTip,
            ...prog,
          });
        }
        // Spelas nu med flest klara matcher först (t.ex. Topptipset 4/8 klara)
        next.sort(
          (a, b) =>
            b.finished - a.finished ||
            b.started - a.started ||
            a.label.localeCompare(b.label, "sv")
        );
        setItems(next);
        setActiveKey((prev) =>
          prev && next.some((x) => x.key === prev) ? prev : null
        );
        if (!next.length) {
          setError(null);
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Kunde inte ladda mallar");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const active = items.find((x) => x.key === activeKey) || null;

  return (
    <div className="rise">
      <section className="panel">
        <div className="mallar-hub-head">
          <div>
            <h2>Rättningsmallar</h2>
            <p className="panel-lead" style={{ margin: 0 }}>
              Dagens / tippstängda omgångar (t.ex. Topptipset som körs nu) –
              inte morgondagens kuponger. Fyll tippet, lås, tryck 1X2 så
              uppdateras utdelningen. Mallarna finns bara här.
            </p>
          </div>
          <button
            type="button"
            className="system-btn"
            onClick={() => setReloadToken((n) => n + 1)}
            disabled={loading}
          >
            Uppdatera
          </button>
        </div>

        {loading && <p className="panel-lead">Hämtar pågående omgångar…</p>}
        {error && <div className="status-banner error">{error}</div>}

        {!loading && !error && items.length === 0 && (
          <p className="panel-lead">
            Inga pågående omgångar just nu. När en kupong har startat (men inte
            är helt klar) dyker den upp här.
          </p>
        )}

        {!loading && items.length > 0 && !active && (
          <div className="mallar-hub-grid" role="list">
            {items.map((item) => (
              <button
                key={item.key}
                type="button"
                role="listitem"
                className="mallar-hub-card"
                onClick={() => setActiveKey(item.key)}
              >
                <span className="mallar-hub-name">{item.label}</span>
                <span className="mallar-hub-need">
                  Behöver {item.need} · {item.finished}/{item.total} klara ·{" "}
                  {item.started} startade
                </span>
                <span className="mallar-hub-blurb">
                  Pågående rättning – lås tipprad och sätt utfall på kvarvarande
                  matcher.
                </span>
                <span className="mallar-hub-open">Öppna rättningsmall →</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {active && (
        <section className="panel panel-systems">
          <div className="mallar-hub-head">
            <div>
              <h2>{active.label}</h2>
              <p className="panel-lead" style={{ margin: 0 }}>
                Rättningsmall · {active.finished} klara ·{" "}
                {active.total - active.finished} kvar
              </p>
            </div>
            <button
              type="button"
              className="system-btn"
              onClick={() => setActiveKey(null)}
            >
              ← Alla pågående
            </button>
          </div>
          {active.kind === "draw" ? (
            <MyCouponView
              draw={active.draw}
              product={active.product}
              seedSystem={active.draw.systems[0] ?? null}
            />
          ) : (
            <Hockey9MyCouponView tip={active.tip} />
          )}
        </section>
      )}
    </div>
  );
}

function fmtKr(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "–";
  return Math.round(n).toLocaleString("sv-SE");
}

function V75HorseRow({ h }: { h: V75HorseTip }) {
  const roleClass =
    h.role === "spik"
      ? "v75-role-spik"
      : h.role === "skräll"
        ? "v75-role-skrall"
        : h.role === "gardering"
          ? "v75-role-gard"
          : "";
  return (
    <div className={`v75-horse ${roleClass}${h.misleading ? " v75-warn" : ""}`}>
      <div className="v75-horse-num">
        <strong>{h.startNumber}</strong>
        {h.postPosition != null && h.postPosition !== h.startNumber ? (
          <span className="v75-post">spår {h.postPosition}</span>
        ) : null}
      </div>
      <div className="v75-horse-main">
        <div className="v75-horse-name">
          {h.name}
          {h.role !== "skip" && (
            <span className={`v75-role-tag ${roleClass}`}>{h.role}</span>
          )}
          {h.isHomeTrack && <span className="v75-home-tag">hemma</span>}
          {h.classDrop?.dropped && (
            <span className="v75-home-tag">nergraderad</span>
          )}
          {h.highWinRate && (
            <span className="v75-home-tag">hög seger%</span>
          )}
          {h.lowOddsReview?.isLowOdds && (
            <span
              className={`v75-home-tag${
                h.lowOddsReview.supported === false ? " v75-tag-warn" : ""
              }`}
            >
              lågodds
              {h.lowOddsReview.supported === true
                ? " ✓"
                : h.lowOddsReview.supported === false
                  ? " !"
                  : ""}
            </span>
          )}
          {h.dualDriverLongshot && (
            <span className="v75-home-tag">dubbelkusk</span>
          )}
        </div>
        <div className="reason">
          {h.driver ? `kusk ${h.driver}` : ""}
          {h.trainer ? `${h.driver ? " · " : ""}tr ${h.trainer}` : ""}
          {h.winOdds != null
            ? ` · vinnare ${String(h.winOdds).replace(".", ",")}`
            : ""}
          {h.v75Pct != null
            ? ` · streck ${String(h.v75Pct).replace(".", ",")}%`
            : ""}
          {h.winRatePct != null
            ? ` · seger% ${String(h.winRatePct).replace(".", ",")}`
            : ""}
          {h.valueEdgePct != null && h.valueEdgePct >= 2
            ? ` · värde +${String(h.valueEdgePct).replace(".", ",")}%`
            : ""}
        </div>
        <div className="reason">{h.reason}</div>
        {h.misleading && (
          <div className="v75-misleading">{h.misleading}</div>
        )}
        {h.tipMentions.length > 0 && (
          <div className="v75-tip-mentions">
            {h.tipMentions.slice(0, 2).map((m, i) => (
              <a
                key={`${m.source}-${i}`}
                href={m.url}
                target="_blank"
                rel="noreferrer"
                className="v75-tip-link"
              >
                {m.source}: {m.snippet.slice(0, 110)}
                {m.snippet.length > 110 ? "…" : ""}
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function V75LegCard({
  leg,
  open,
  onToggle,
  productLabel = "V75",
}: {
  leg: V75LegAnalysis;
  open: boolean;
  onToggle: () => void;
  productLabel?: string;
}) {
  const shown = leg.horses.filter(
    (h) =>
      leg.pickNumbers.includes(h.startNumber) ||
      h.misleading ||
      h.classDrop?.dropped ||
      h.highWinRate ||
      h.lowOddsReview?.isLowOdds ||
      h.dualDriverLongshot ||
      (h.valueEdgePct != null && h.valueEdgePct >= 6) ||
      (h.tipMentions.length > 0 && h.tipConsensus !== "none")
  );
  const list = (shown.length ? shown : leg.horses.slice(0, 4)).sort(
    (a, b) => a.startNumber - b.startNumber
  );
  const shortName =
    leg.raceName.length > 48
      ? `${leg.raceName.slice(0, 46)}…`
      : leg.raceName;

  return (
    <article
      className={`match-card v75-leg-card history-game-collapsible${
        open ? " is-open" : " is-collapsed"
      }`}
    >
      <button
        type="button"
        className="history-game-toggle v75-leg-toggle"
        aria-expanded={open}
        onClick={onToggle}
      >
        <span className="history-game-toggle-main">
          <span className="history-game-toggle-title">
            <span className="match-num v75-toggle-num">
              {productLabel}-{leg.leg}
            </span>{" "}
            {shortName}
          </span>
          <span className="reason">
            {leg.trackName}
            {leg.distance != null ? ` · ${leg.distance} m` : ""}
            {leg.startTime ? ` · ${fmtTime(leg.startTime)}` : ""}
            {` · ${leg.summary}`}
          </span>
        </span>
        <span className="history-game-toggle-meta">
          <span className="pick-cell on">{leg.pickLabel || "–"}</span>
          <span className="history-game-chevron" aria-hidden="true">
            {open ? "▾" : "▸"}
          </span>
        </span>
      </button>

      {open && (
        <div className="v75-leg-body">
          <div className="v75-horse-list">
            {list.map((h) => (
              <V75HorseRow key={h.startNumber} h={h} />
            ))}
          </div>
          {leg.alerts.length > 0 && (
            <ul
              className="alert-list table-alerts"
              style={{ marginTop: "0.6rem" }}
            >
              {leg.alerts.slice(0, 4).map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}

function V75View({ tip }: { tip: V75DayTip }) {
  const product = tip.product || "V75";
  const [openLegs, setOpenLegs] = useState<Record<number, boolean>>({});
  const isOpen = (leg: number) => openLegs[leg] === true;
  const toggleLeg = (leg: number) =>
    setOpenLegs((prev) => ({ ...prev, [leg]: !prev[leg] }));
  const expandAll = () =>
    setOpenLegs(
      Object.fromEntries(tip.legs.map((l) => [l.leg, true])) as Record<
        number,
        boolean
      >
    );
  const collapseAll = () => setOpenLegs({});
  const tipsActive = tip.tipsActivated !== false;
  const strategies = tip.driverStrategies || [];
  const preRaces = tip.preRaces || [];

  return (
    <div className="rise">
      <section className="panel">
        <h2>
          {product} · {tip.playDateLabel}
          {tip.trackNames.length ? ` · ${tip.trackNames.join("/")}` : ""}
        </h2>
        <p className="panel-lead">
          ATG {tip.status}
          {tip.startTime ? ` · start ${fmtTime(tip.startTime)}` : ""}
          {tip.jackpotKr != null
            ? ` · jackpot ${fmtKr(tip.jackpotKr)} kr`
            : tip.estimatedJackpotKr != null
              ? ` · ber. jackpot ${fmtKr(tip.estimatedJackpotKr)} kr`
              : ""}
          {tip.turnoverKr != null
            ? ` · omsättning ${fmtKr(tip.turnoverKr)} kr`
            : ""}
          {" · "}
          radpris {String(tip.rowPriceKr).replace(".", ",")} kr
        </p>
        <p className="panel-lead">
          <a href={tip.atgUrl} target="_blank" rel="noreferrer" className="oddset-link">
            Öppna {product} på ATG
          </a>
        </p>
      </section>

      {(strategies.length > 0 ||
        tip.dualDriverSignals.length > 0 ||
        preRaces.length > 0) && (
        <section className="panel">
          <h2>Kuskanalys · före tippraden</h2>
          <p className="panel-lead">
            Tänker kusken vinna med högoddsaren om lågoddsaren missar? Analysen
            ligger före spelformeln.
          </p>
          {preRaces.length > 0 && (
            <>
              <h3>Förelopp</h3>
              <p className="panel-lead">
                {tip.tipsPhaseNote ||
                  (tipsActive
                    ? "Förelopp klara – riktiga tips aktiva."
                    : "Väntar på förelopp innan riktiga tips aktiveras.")}
              </p>
              <ul className="alert-list table-alerts">
                {preRaces.map((r) => (
                  <li key={r.raceId}>
                    {r.trackName} lopp {r.raceNumber}
                    {r.startTime ? ` · ${fmtTime(r.startTime)}` : ""}
                    {" · "}
                    {r.finished ? "klart" : r.status || "väntar"}
                  </li>
                ))}
              </ul>
            </>
          )}
          {strategies.length > 0 && (
            <>
              <h3>Lågodds → högodds</h3>
              <ul className="alert-list learning-alerts">
                {strategies.map((s) => (
                  <li key={`${s.driver}-${s.lowMount?.leg}-${s.highMount?.leg}`}>
                    <strong>{s.driver}</strong>
                    {s.lowBeforeHigh ? " · klassiskt mönster" : " · omvänt"}
                    <div className="reason" style={{ marginTop: "0.2rem" }}>
                      {s.strategy}
                    </div>
                    {s.focusIfLowMisses && (
                      <div className="reason" style={{ marginTop: "0.15rem" }}>
                        Om lågodds missar → {product}-
                        {s.focusIfLowMisses.leg} #
                        {s.focusIfLowMisses.startNumber}{" "}
                        {s.focusIfLowMisses.horseName}
                        {s.focusIfLowMisses.winOdds != null
                          ? ` @ ${String(s.focusIfLowMisses.winOdds).replace(".", ",")}`
                          : ""}
                      </div>
                    )}
                    {s.preRaceNote && (
                      <div className="reason" style={{ marginTop: "0.15rem" }}>
                        {s.preRaceNote}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          {tip.dualDriverSignals.length > 0 && (
            <>
              <h3>Dubbelkuskar (2 lopp) · högst odds</h3>
              <p className="panel-lead">
                Kuskar i exakt två {product}-avdelningar brukar ofta vinna ett
                lopp – ofta med den dyraste hästen.
              </p>
              <ul className="alert-list table-alerts">
                {tip.dualDriverSignals.map((s) => (
                  <li key={`${s.driver}-${s.focusLeg}-${s.focusStartNumber}`}>
                    <strong>{s.driver}</strong>: fokusera {product}-
                    {s.focusLeg} #{s.focusStartNumber} {s.focusHorse}
                    {s.focusOdds != null
                      ? ` @ ${String(s.focusOdds).replace(".", ",")}`
                      : ""}{" "}
                    (högst odds av två)
                    <div className="reason" style={{ marginTop: "0.2rem" }}>
                      {s.mounts
                        .map(
                          (m) =>
                            `${product}-${m.leg} #${m.startNumber} ${m.horseName}${
                              m.winOdds != null
                                ? ` @ ${String(m.winOdds).replace(".", ",")}`
                                : ""
                            }${m.isHighestOdds ? " ★" : ""}`
                        )
                        .join(" · ")}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      <section className="panel">
        <h2>
          {product} tipprad ·{" "}
          {tip.tipsStreckLabel ||
            `TS ${tip.legs.map((l) => l.pickNumbers?.length || 0).join("-")}`}
          {!tipsActive ? " · förhands" : ""}
        </h2>
        {!tipsActive && (
          <p className="panel-lead">
            {tip.tipsPhaseNote ||
              "Riktiga tippboostar aktiveras när föreloppen före omgången är klara – TS/tipprad visas redan nu."}
          </p>
        )}
        <div className="tip-strip" aria-label={`${product} tipsstreck`}>
          <strong>
            {tip.tipsStreckLabel ||
              `TS ${tip.legs.map((l) => l.pickNumbers?.length || 0).join("-")}`}
            {" · "}
            {fmtKr(tip.tipCostKr)} kr
            <span style={{ fontWeight: 500, opacity: 0.85 }}>
              {" "}
              ({tip.tipRows} rader ×{" "}
              {String(tip.rowPriceKr).replace(".", ",")} kr · budget{" "}
              {tip.tipBudgetMinKr}–{tip.tipBudgetMaxKr} kr)
              {!tipsActive ? " · förhandstips" : ""}
            </span>
          </strong>
          <div className="tip-strip-picks">
            {tip.legs.map((l) => (
              <span key={l.leg} className="tip-strip-pick">
                <em>
                  {product === "V64" ? "V64-" : "V75-"}
                  {l.leg}
                </em>
                {l.pickLabel || "–"}
                <span style={{ opacity: 0.65, marginLeft: "0.25rem" }}>
                  ({l.pickNumbers?.length || 0})
                </span>
              </span>
            ))}
          </div>
        </div>
        <p className="panel-lead" style={{ marginTop: "0.75rem" }}>
          <strong style={{ fontWeight: 650 }}>
            {tip.tipsStreckLabel || "TS"}
          </strong>
          {" · "}
          {tip.couponLine}
        </p>
        <ul className="alert-list table-alerts">
          {tip.rules.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </section>

      {(tip.misleadingFavorites.length > 0 ||
        tip.valueHorses.length > 0 ||
        tip.homeTrackHorses.length > 0 ||
        tip.classDropHorses.length > 0 ||
        tip.highWinRateHorses.length > 0 ||
        tip.lowOddsReviews.length > 0) && (
        <section className="panel">
          <h2>Signaler · klass, seger%, lågodds &amp; värde</h2>
          <div className="grid-2 mobile-stack">
            {tip.classDropHorses.length > 0 && (
              <div>
                <h3>Nergraderade (bättre liga → hit)</h3>
                <ul className="alert-list table-alerts">
                  {tip.classDropHorses.map((m) => (
                    <li key={`cd-${m.leg}-${m.startNumber}`}>
                      {product}-{m.leg} #{m.startNumber} {m.name}: {m.note}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {tip.highWinRateHorses.length > 0 && (
              <div>
                <h3>Högre seger% än fältet</h3>
                <ul className="alert-list table-alerts">
                  {tip.highWinRateHorses.map((m) => (
                    <li key={`wr-${m.leg}-${m.startNumber}`}>
                      {product}-{m.leg} #{m.startNumber} {m.name}:{" "}
                      {String(m.winRatePct).replace(".", ",")}% (+
                      {String(m.edgePct).replace(".", ",")}%-enh.)
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {tip.lowOddsReviews.length > 0 && (
            <>
              <h3>Lågoddsare – grundlig koll</h3>
              <ul className="alert-list learning-alerts">
                {tip.lowOddsReviews.map((m) => (
                  <li key={`lo-${m.leg}-${m.startNumber}`}>
                    {product}-{m.leg} #{m.startNumber} {m.name} @{" "}
                    {String(m.winOdds).replace(".", ",")}
                    {m.supported === true
                      ? " · stödd"
                      : m.supported === false
                        ? " · svag / ifrågasatt"
                        : ""}
                    : {m.note}
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="grid-2 mobile-stack">
            {tip.misleadingFavorites.length > 0 && (
              <div>
                <h3>Missvisande favoriter</h3>
                <ul className="alert-list learning-alerts">
                  {tip.misleadingFavorites.map((m) => (
                    <li key={`${m.leg}-${m.startNumber}`}>
                      {product}-{m.leg} #{m.startNumber} {m.name}: {m.note}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {tip.valueHorses.length > 0 && (
              <div>
                <h3>Överodds / värde</h3>
                <ul className="alert-list table-alerts">
                  {tip.valueHorses.map((v) => (
                    <li key={`${v.leg}-${v.startNumber}`}>
                      {product}-{v.leg} #{v.startNumber} {v.name} (+
                      {String(v.edgePct).replace(".", ",")}%)
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {tip.homeTrackHorses.length > 0 && (
            <>
              <h3>Hästar som trivs hemma</h3>
              <p className="panel-lead">
                {tip.homeTrackHorses
                  .slice(0, 10)
                  .map(
                    (h) =>
                      `${product}-${h.leg} #${h.startNumber} ${h.name}`
                  )
                  .join(" · ")}
              </p>
            </>
          )}
        </section>
      )}

      <section className="panel panel-systems">
        <h2>Avdelningar</h2>
        <p className="panel-lead">
          Jämför ATG-odds med {product}-streck och tips från flera sajter.
          Klicka på ett lopp för att öppna/stänga – samma som i resultat.
        </p>
        <div className="v75-leg-toolbar">
          <button type="button" className="system-btn" onClick={expandAll}>
            Öppna alla
          </button>
          <button type="button" className="system-btn" onClick={collapseAll}>
            Stäng alla
          </button>
        </div>
        <div className="match-cards v75-leg-list">
          {tip.legs.map((leg) => (
            <V75LegCard
              key={leg.leg}
              leg={leg}
              open={isOpen(leg.leg)}
              onToggle={() => toggleLeg(leg.leg)}
              productLabel={product}
            />
          ))}
        </div>
      </section>

      <section className="panel panel-articles">
        <h2>Tips från webben</h2>
        <p className="panel-lead">
          Källor som lästs in nu
          {tip.externalSources.filter((s) => s.ok).length
            ? ` (${tip.externalSources.filter((s) => s.ok).length} ok)`
            : ""}
          . Premium/paywall ger ofta bara rubriker.
        </p>
        <ul className="alert-list table-alerts">
          {tip.externalSources.map((s) => (
            <li key={s.source}>
              {s.ok ? "✓" : "✗"}{" "}
              {s.url ? (
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.source}
                </a>
              ) : (
                s.source
              )}
              {s.note ? ` – ${s.note}` : ""}
            </li>
          ))}
        </ul>
        {tip.headlineSignals.length > 0 && (
          <>
            <h3>Rubriker / signaler</h3>
            <ul className="alert-list learning-alerts">
              {tip.headlineSignals.slice(0, 8).map((h, i) => (
                <li key={`${h.source}-${i}`}>
                  <strong>{h.source}</strong>: {h.snippet || h.title}
                  {h.sentiment !== "mention" ? ` · ${h.sentiment}` : ""}
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="panel-lead">{tip.disclaimer}</p>
      </section>
    </div>
  );
}

type ApiResponse = {
  generatedAt: string;
  product?: ProductKind;
  draws: DrawBundle[];
  disclaimer: string;
  error?: string;
  preCloseRefreshMinutes?: number;
  fresh?: boolean;
};

function fmtTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Stockholm",
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/** Datum utan klockslag, t.ex. "tis 24 nov" (Stockholm). */
function fmtHistoryDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Stockholm",
      weekday: "short",
      day: "numeric",
      month: "short",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

/** Bara klockslag, t.ex. "19:00". */
function fmtClock(iso: string): string {
  try {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Stockholm",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

function stockholmYmd(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Stockholm",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/** T.ex. "Imorgon 00:59" / "Idag 20:29" för tydliga omgångsflikar. */
function fmtCloseLabel(iso: string): string {
  try {
    const target = new Date(iso);
    const now = new Date();
    const today = stockholmYmd(now);
    // mer exakt morgondag: stega tills datum byts
    let probe = new Date(now.getTime());
    let tomorrowIso = today;
    for (let i = 0; i < 48; i++) {
      probe = new Date(probe.getTime() + 60 * 60 * 1000);
      const ymd = stockholmYmd(probe);
      if (ymd !== today) {
        tomorrowIso = ymd;
        break;
      }
    }
    const ymd = stockholmYmd(target);
    const clock = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Stockholm",
      hour: "2-digit",
      minute: "2-digit",
    }).format(target);
    if (ymd === today) return `Idag ${clock}`;
    if (ymd === tomorrowIso) return `Imorgon ${clock}`;
    return fmtTime(iso);
  } catch {
    return fmtTime(iso);
  }
}

function fmtOdds(n: number | null): string {
  if (n == null) return "–";
  return n.toFixed(2).replace(".", ",");
}

function Fatigue({
  level,
  label,
}: {
  level: "low" | "medium" | "high";
  label: string;
}) {
  if (level === "low") return null;
  return (
    <span className={`fat-pill ${level}`} title={label}>
      {level === "high" ? "tufft schema" : "belastning"} · {label}
    </span>
  );
}

function TablePill({
  comfort,
  note,
  label,
}: {
  comfort: "fighting" | "mid" | "comfortable" | "unknown";
  note: string;
  label: string;
}) {
  if (comfort === "unknown" || comfort === "mid") return null;
  return (
    <span className={`ctx-pill table-${comfort}`} title={note}>
      {comfort === "comfortable" ? "trygg tabell" : "poängjakt"} · {label}
    </span>
  );
}

function RestPill({
  level,
  note,
  label,
}: {
  level: "none" | "possible" | "likely";
  note: string;
  label: string;
}) {
  if (level === "none") return null;
  return (
    <span className={`ctx-pill rest-${level}`} title={note}>
      {level === "likely" ? "vila trolig" : "vila möjlig"} · {label}
    </span>
  );
}

function GoalNeedPill({
  need,
  note,
  label,
}: {
  need: "low" | "medium" | "high";
  note: string;
  label: string;
}) {
  if (need === "medium") return null;
  return (
    <span className={`ctx-pill goal-${need}`} title={note}>
      {need === "high" ? "jagar mål" : "mindre målhunger"} · {label}
    </span>
  );
}

type AnalysisTipRow = {
  eventNumber: number;
  description: string;
  outcomes: Outcome[];
  oddsLabel: string;
  kind: "safe" | "over" | "admin" | "trap";
  kindLabel: string;
  note: string;
};

function buildAnalysisTips(
  matches: DrawBundle["matches"]
): AnalysisTipRow[] {
  const rows: AnalysisTipRow[] = [];
  for (const m of matches) {
    const v = m.valueOdds;
    if (!v) continue;
    const admin = v.admin;
    const safe = admin?.safeWinner;
    if (safe) {
      rows.push({
        eventNumber: m.eventNumber,
        description: m.description,
        outcomes: ["2"],
        oddsLabel: `2 @ ${fmtOdds(safe.odds)}`,
        kind: "safe",
        kindLabel: "Säker vinnare",
        note: safe.note,
      });
      continue;
    }
    const traps = v.trapOverOddsOutcomes || [];
    const overs = v.overOddsOutcomes || [];
    const rec = admin?.recommended;
    if (rec && admin && admin.confidence !== "low") {
      const ov = v.outcomes.find((x) => x.outcome === rec);
      const coverFav =
        /Gardera gärna favoriten|mittfält-underdog/i.test(admin.verdict || "") &&
        m.favourite &&
        m.favourite !== rec;
      const outcomes: Outcome[] = coverFav
        ? (["1", "X", "2"] as Outcome[]).filter(
            (o) => o === rec || o === m.favourite
          )
        : [rec];
      rows.push({
        eventNumber: m.eventNumber,
        description: m.description,
        outcomes,
        oddsLabel: `${outcomes.join("")}${ov?.odds != null ? ` · ${rec} @ ${fmtOdds(ov.odds)}` : ""}`,
        kind: overs.includes(rec) ? "over" : "admin",
        kindLabel: overs.includes(rec) ? "Överodds-tips" : "1X2-tips",
        note: admin.verdict,
      });
      continue;
    }
    if (overs.length) {
      const outcomes = overs.filter((o) => !traps.includes(o));
      if (!outcomes.length) continue;
      const labels = outcomes
        .map((o) => {
          const ov = v.outcomes.find((x) => x.outcome === o);
          return `${o} @ ${fmtOdds(ov?.odds ?? null)}`;
        })
        .join(" · ");
      rows.push({
        eventNumber: m.eventNumber,
        description: m.description,
        outcomes,
        oddsLabel: labels,
        kind: "over",
        kindLabel: "Överodds-tips",
        note: v.explanations?.[0] || v.note,
      });
    }
  }
  return rows.sort((a, b) => a.eventNumber - b.eventNumber);
}

function AnalysisTipsCoupon({
  matches,
  product,
}: {
  matches: DrawBundle["matches"];
  product: Exclude<ProductKind, "oddset" | "hockey9">;
}) {
  const tips = buildAnalysisTips(matches);
  if (!tips.length) return null;
  const safeCount = tips.filter((t) => t.kind === "safe").length;
  return (
    <div className="coupon analysis-tips-coupon rise">
      <div className="coupon-head">
        <div>
          <h3>1X2-tips från analys</h3>
          <div style={{ color: "rgba(223,247,234,0.75)", fontSize: "0.85rem" }}>
            Säker vinnare, överodds och administrerad 1X2 – som tipprad
            {safeCount > 0 ? ` · ${safeCount} säker vinnare (2)` : ""}
          </div>
        </div>
        <div className="coupon-cost">{tips.length}</div>
      </div>
      {tips.map((t) => (
        <div
          className={`coupon-row tip-kind-${t.kind}`}
          key={`atip-${t.eventNumber}-${t.kind}`}
        >
          <strong>{t.eventNumber}</strong>
          <div>
            <div className="tip-row-title">
              <span className={`tip-kind-tag ${t.kind}`}>{t.kindLabel}</span>{" "}
              {t.description}
            </div>
            <div className="tip-row-odds">{t.oddsLabel}</div>
            <div style={{ fontSize: "0.75rem", opacity: 0.75 }}>{t.note}</div>
          </div>
          <div className="coupon-marks">
            {(["1", "X", "2"] as Outcome[]).map((o) => (
              <span
                key={o}
                className={`mark ${t.outcomes.includes(o) ? "filled" : ""}`}
              >
                {o}
              </span>
            ))}
          </div>
        </div>
      ))}
      <div
        style={{
          marginTop: "0.85rem",
          display: "flex",
          justifyContent: "space-between",
          fontSize: "0.85rem",
          color: "rgba(223,247,234,0.8)",
        }}
      >
        <span>{tips.length} tips</span>
        <span>{productLabel(product)} · analyskupong</span>
      </div>
    </div>
  );
}

function payoutSpanLabel(system: {
  estimatedLowPayoutKr?: number | null;
  estimatedMaxPayoutKr?: number | null;
  payoutMinKr?: number | null;
}): string | null {
  if (system.estimatedMaxPayoutKr == null) return null;
  const high = Math.round(system.estimatedMaxPayoutKr).toLocaleString("sv-SE");
  const low =
    system.estimatedLowPayoutKr != null
      ? Math.round(system.estimatedLowPayoutKr).toLocaleString("sv-SE")
      : null;
  const floor =
    system.payoutMinKr != null
      ? `golv ${Math.round(system.payoutMinKr).toLocaleString("sv-SE")} · `
      : "";
  if (low && low !== high) return `${floor}spann ~${low}–${high} kr`;
  return `${floor}högsta ~${high} kr`;
}

const MY_ROW_STORAGE_PREFIX = "mikaels-my-row-v1:";
const MY_ROW_STORAGE_V2_PREFIX = "mikaels-my-row-v2:";

type MyRowPersisted = {
  outcomes: Record<number, Outcome[]>;
  locked: boolean;
  /** Användarens facit per match (simulerat eller ifyllt). */
  facit: Record<number, Outcome | "">;
  /** Manuell utdelning (kr) för fullträff – tom = använd estimat. */
  payoutOverrideKr: number | null;
};

function myRowStorageKey(product: string, drawNumber: number): string {
  return `${MY_ROW_STORAGE_PREFIX}${product}:${drawNumber}`;
}

function myRowStorageKeyV2(product: string, drawNumber: number): string {
  return `${MY_ROW_STORAGE_V2_PREFIX}${product}:${drawNumber}`;
}

function parseOutcomeList(v: unknown): Outcome[] {
  if (!Array.isArray(v)) return [];
  return v.filter((o): o is Outcome => o === "1" || o === "X" || o === "2");
}

function loadMyRowState(
  product: string,
  drawNumber: number
): MyRowPersisted | null {
  if (typeof window === "undefined") return null;
  try {
    const rawV2 = window.localStorage.getItem(
      myRowStorageKeyV2(product, drawNumber)
    );
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Partial<MyRowPersisted>;
      const outcomes: Record<number, Outcome[]> = {};
      for (const [k, v] of Object.entries(parsed.outcomes || {})) {
        const n = Number(k);
        const outs = parseOutcomeList(v);
        if (Number.isFinite(n) && outs.length) outcomes[n] = outs;
      }
      const facit: Record<number, Outcome | ""> = {};
      for (const [k, v] of Object.entries(parsed.facit || {})) {
        const n = Number(k);
        if (!Number.isFinite(n)) continue;
        facit[n] = v === "1" || v === "X" || v === "2" ? v : "";
      }
      return {
        outcomes,
        locked: Boolean(parsed.locked),
        facit,
        payoutOverrideKr:
          typeof parsed.payoutOverrideKr === "number" &&
          Number.isFinite(parsed.payoutOverrideKr)
            ? parsed.payoutOverrideKr
            : null,
      };
    }
    // Legacy v1: bara outcomes
    const raw = window.localStorage.getItem(myRowStorageKey(product, drawNumber));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, Outcome[]>;
    if (!parsed || typeof parsed !== "object") return null;
    const outcomes: Record<number, Outcome[]> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(k);
      const outs = parseOutcomeList(v);
      if (Number.isFinite(n) && outs.length) outcomes[n] = outs;
    }
    if (!Object.keys(outcomes).length) return null;
    return {
      outcomes,
      locked: false,
      facit: {},
      payoutOverrideKr: null,
    };
  } catch {
    return null;
  }
}

function loadMyRowOutcomes(
  product: string,
  drawNumber: number
): Record<number, Outcome[]> | null {
  const state = loadMyRowState(product, drawNumber);
  return state?.outcomes && Object.keys(state.outcomes).length
    ? state.outcomes
    : null;
}

function saveMyRowStateNow(
  product: string,
  drawNumber: number,
  state: MyRowPersisted
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      myRowStorageKeyV2(product, drawNumber),
      JSON.stringify(state)
    );
    // Behåll v1 i sync så äldre kod/Hockey inte tappas
    window.localStorage.setItem(
      myRowStorageKey(product, drawNumber),
      JSON.stringify(state.outcomes)
    );
  } catch {
    // private mode / quota
  }
}

const myRowSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Debouncad sparning – undvik localStorage-spam vid snabba 1X2-klick. */
function saveMyRowState(
  product: string,
  drawNumber: number,
  state: MyRowPersisted
): void {
  if (typeof window === "undefined") return;
  const key = `${product}:${drawNumber}`;
  const prev = myRowSaveTimers.get(key);
  if (prev) clearTimeout(prev);
  myRowSaveTimers.set(
    key,
    setTimeout(() => {
      myRowSaveTimers.delete(key);
      saveMyRowStateNow(product, drawNumber, state);
    }, 280)
  );
}

function saveMyRowOutcomes(
  product: string,
  drawNumber: number,
  byEvent: Record<number, Outcome[]>
): void {
  const prev = loadMyRowState(product, drawNumber);
  saveMyRowState(product, drawNumber, {
    outcomes: byEvent,
    locked: prev?.locked ?? false,
    facit: prev?.facit ?? {},
    payoutOverrideKr: prev?.payoutOverrideKr ?? null,
  });
}

function seedMyRowFromMatches(
  matches: MatchAnalysis[],
  seed?: GeneratedSystem | null
): Record<number, Outcome[]> {
  const out: Record<number, Outcome[]> = {};
  if (seed?.picks?.length) {
    for (const p of seed.picks) {
      if (p.outcomes?.length) out[p.eventNumber] = [...p.outcomes];
    }
    if (Object.keys(out).length) return out;
  }
  for (const m of matches) {
    const pick = (m.pick?.length ? m.pick : ["1"]) as Outcome[];
    out[m.eventNumber] = [...pick];
  }
  return out;
}

function hockeyTrackedOutcome1x2(
  t: OddsetTrackedTip | undefined
): { outcome: Outcome | null; finished: boolean; live: boolean; label: string } {
  if (!t) return { outcome: null, finished: false, live: false, label: "Ej klar" };
  const eff = effectiveOddsetOutcome(t, t.kickoff);
  const hg = t.homeGoals;
  const ag = t.awayGoals;
  let fromScore: Outcome | null = null;
  if (hg != null && ag != null && Number.isFinite(hg) && Number.isFinite(ag)) {
    fromScore = hg > ag ? "1" : hg < ag ? "2" : "X";
  }
  if (eff === "won" || eff === "lost") {
    const inferred =
      fromScore ||
      (eff === "won" && (t.pick1x2 === "1" || t.pick1x2 === "X" || t.pick1x2 === "2")
        ? (t.pick1x2 as Outcome)
        : null);
    return {
      outcome: inferred,
      finished: true,
      live: false,
      label:
        hg != null && ag != null
          ? `FT ${hg}–${ag}`
          : eff === "won"
            ? "FT · rätt"
            : "FT · fel",
    };
  }
  if (eff === "live") {
    return {
      outcome: fromScore,
      finished: false,
      live: true,
      label:
        hg != null && ag != null
          ? `Live ${hg}–${ag}`
          : "Live · pågår",
    };
  }
  return { outcome: null, finished: false, live: false, label: "Ej klar" };
}

function Hockey9MyCouponView({ tip }: { tip: OddsetDayTip }) {
  /**
   * Rättningsmall för officiell 1X2-Tipset Hockey 9-kupong.
   * Fast 9 matcher + radfördelning/omsättning från PoolX – inte Oddset-pool
   * och inte Powerplay/Topptipset-statistik.
   */
  const coupon = tip.hockey9Coupon;
  const bundle = tip.hockey9Bundle;
  const matches = bundle?.matches || [];
  const drawKey = Number(
    coupon?.roundId || bundle?.roundId || 0
  );
  const rowPrice = bundle?.rowPrice ?? coupon?.stakePerRowKr ?? 1;
  const netSale =
    bundle?.netSale ??
    (coupon?.turnoverKr != null ? String(Math.round(coupon.turnoverKr)) : null);
  const seedSystem =
    bundle?.systems?.find((s) => s.costKr === 108) ||
    bundle?.systems?.[0] ||
    null;
  const trackedByNum = useMemo(
    () => hockey9TrackedByEventNumber(tip),
    [tip.tracked, tip.selectedHockey1x2, tip.candidatesHockey1x2]
  );

  const loadBoot = () => {
    const saved = loadMyRowState("hockey9", drawKey);
    const seeded = seedMyRowFromMatches(matches, seedSystem);
    const outcomes: Record<number, Outcome[]> = {};
    for (const m of matches) {
      outcomes[m.eventNumber] = saved?.outcomes[m.eventNumber]?.length
        ? [...saved.outcomes[m.eventNumber]!]
        : seeded[m.eventNumber]?.length
          ? [...seeded[m.eventNumber]!]
          : ((m.pick?.length ? m.pick : ["1"]) as Outcome[]);
    }
    return {
      outcomes,
      locked: saved?.locked ?? false,
      facit: { ...(saved?.facit || {}) } as Record<number, Outcome | "">,
      payoutOverrideKr: saved?.payoutOverrideKr ?? null,
    };
  };

  const [boot] = useState(() => loadBoot());
  const [byEvent, setByEvent] = useState<Record<number, Outcome[]>>(
    () => boot.outcomes
  );
  const [locked, setLocked] = useState(() => boot.locked);
  const [facitByEvent, setFacitByEvent] = useState<
    Record<number, Outcome | "">
  >(() => boot.facit);
  const [payoutOverrideKr, setPayoutOverrideKr] = useState<number | null>(
    () => boot.payoutOverrideKr
  );
  const [payoutInput, setPayoutInput] = useState(() =>
    boot.payoutOverrideKr != null ? String(boot.payoutOverrideKr) : ""
  );

  useEffect(() => {
    const b = loadBoot();
    setByEvent(b.outcomes);
    setLocked(b.locked);
    setFacitByEvent(b.facit);
    setPayoutOverrideKr(b.payoutOverrideKr);
    setPayoutInput(b.payoutOverrideKr != null ? String(b.payoutOverrideKr) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset on kupongbyte
  }, [drawKey, tip.generatedAt, matches.length]);

  useEffect(() => {
    if (!drawKey || !matches.length) return;
    saveMyRowState("hockey9", drawKey, {
      outcomes: byEvent,
      locked,
      facit: facitByEvent,
      payoutOverrideKr,
    });
  }, [drawKey, matches.length, byEvent, locked, facitByEvent, payoutOverrideKr]);

  const picks: SystemPick[] = useMemo(
    () =>
      matches.map((m) => {
        const outcomes = byEvent[m.eventNumber]?.length
          ? byEvent[m.eventNumber]!
          : (["1"] as Outcome[]);
        const cover = coverFromOutcomes(outcomes);
        return {
          eventNumber: m.eventNumber,
          description: m.description,
          outcomes,
          cover,
          reason:
            cover === "hel"
              ? "helgardering (din rad)"
              : cover === "halv"
                ? `halv ${outcomes.join("")} (din rad)`
                : `enkel ${outcomes[0]} (din rad)`,
        };
      }),
    [matches, byEvent]
  );

  const rows = systemRowCount(picks);
  const costKr = Math.round(rows * rowPrice * 100) / 100;

  const resolveFacit = (
    m: MatchAnalysis
  ): {
    outcome: Outcome | null;
    source: "ft" | "user" | "live" | "none";
    label: string;
    finished: boolean;
  } => {
    if (m.facit?.status === "ft" && m.facit.outcome) {
      return {
        outcome: m.facit.outcome,
        source: "ft",
        label: `FT ${m.facit.homeGoals}–${m.facit.awayGoals}`,
        finished: true,
      };
    }
    const tracked = hockeyTrackedOutcome1x2(trackedByNum.get(m.eventNumber));
    if (tracked.finished && tracked.outcome) {
      return {
        outcome: tracked.outcome,
        source: "ft",
        label: tracked.label,
        finished: true,
      };
    }
    if (tracked.finished) {
      return {
        outcome: null,
        source: "ft",
        label: tracked.label,
        finished: true,
      };
    }
    const user = facitByEvent[m.eventNumber];
    if (user === "1" || user === "X" || user === "2") {
      return {
        outcome: user,
        source: "user",
        label: "Simulerat utfall",
        finished: false,
      };
    }
    if (m.facit?.status === "live" && m.facit.outcome) {
      return {
        outcome: m.facit.outcome,
        source: "live",
        label: `Live ${m.facit.homeGoals}–${m.facit.awayGoals}`,
        finished: false,
      };
    }
    if (tracked.live) {
      return {
        outcome: tracked.outcome,
        source: "live",
        label: tracked.label,
        finished: false,
      };
    }
    return {
      outcome: null,
      source: "none",
      label: "Ej klar",
      finished: false,
    };
  };

  const pathOutcomes = useMemo(() => {
    const out: Record<number, Outcome> = {};
    for (const m of matches) {
      const resolved = resolveFacit(m);
      if (resolved.outcome) {
        out[m.eventNumber] = resolved.outcome;
        continue;
      }
      const tipPick = byEvent[m.eventNumber];
      out[m.eventNumber] = tipPick?.[0] || "1";
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matches, byEvent, facitByEvent, trackedByNum]);

  const pathPayout = useMemo(
    () =>
      estimatePayoutForFixedOutcomes({
        product: "hockey9",
        matches,
        outcomesByEvent: pathOutcomes,
        netSale,
        rowPrice,
      }),
    [matches, netSale, rowPrice, pathOutcomes]
  );

  const payoutSpan = useMemo(() => {
    const fixedByEvent: Record<number, Outcome | ""> = {};
    for (const m of matches) {
      const resolved = resolveFacit(m);
      if (resolved.source === "ft" && resolved.outcome) {
        fixedByEvent[m.eventNumber] = resolved.outcome;
        continue;
      }
      if (locked) {
        const user = facitByEvent[m.eventNumber];
        if (user === "1" || user === "X" || user === "2") {
          fixedByEvent[m.eventNumber] = user;
        }
      }
    }
    return estimatePayoutRangeWithFixed({
      product: "hockey9",
      matches,
      tipPicks: picks,
      fixedByEvent,
      netSale,
      rowPrice,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matches, picks, locked, facitByEvent, trackedByNum, netSale, rowPrice]);

  const realisticPayoutKr = locked
    ? pathPayout.estimatedKr || pathPayout.folkBasedKr || pathPayout.highKr
    : payoutSpan.estimatedKr || payoutSpan.folkBasedKr || payoutSpan.highKr;
  const effectivePayoutKr = payoutOverrideKr ?? realisticPayoutKr;
  const spanLowKr = Math.min(payoutSpan.lowKr, payoutSpan.highKr);
  const spanHighKr = Math.max(payoutSpan.lowKr, payoutSpan.highKr);

  const correction = useMemo(() => {
    let won = 0;
    let lost = 0;
    let live = 0;
    let pending = 0;
    for (const m of matches) {
      const tipOut = byEvent[m.eventNumber] || [];
      const { outcome, source } = resolveFacit(m);
      if (source === "live") {
        live += 1;
        continue;
      }
      if (!outcome) {
        pending += 1;
        continue;
      }
      if (tipOut.includes(outcome)) won += 1;
      else lost += 1;
    }
    const total = matches.length;
    const winNeed = total; // 9 rätt = 1X2-Tipset-pott
    const stillPossible =
      total > 0 &&
      won + pending + live >= winNeed &&
      lost <= total - winNeed;
    const systemDone = total > 0 && pending + live === 0;
    const systemWon = systemDone && won >= winNeed;
    const systemLost =
      total > 0 && (!stillPossible || (systemDone && won < winNeed));
    return {
      won,
      lost,
      live,
      pending,
      total,
      winNeed,
      stillPossible,
      systemWon,
      systemLost,
      currentWinKr: systemWon ? effectivePayoutKr : systemLost ? 0 : null,
      potentialKr: stillPossible ? effectivePayoutKr : 0,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matches, byEvent, facitByEvent, trackedByNum, effectivePayoutKr]);

  const onMarkClick = (eventNumber: number, outcome: Outcome) => {
    const match = matches.find((m) => m.eventNumber === eventNumber);
    if (!match) return;
    if (locked) {
      if (resolveFacit(match).finished) return;
      setFacitByEvent((prev) => {
        const cur = prev[eventNumber] || "";
        if (cur === outcome) return { ...prev, [eventNumber]: "" };
        return { ...prev, [eventNumber]: outcome };
      });
      return;
    }
    setByEvent((prev) => {
      const cur = prev[eventNumber] || [];
      const has = cur.includes(outcome);
      let next: Outcome[];
      if (has) {
        next = cur.filter((o) => o !== outcome);
        if (!next.length) next = [outcome];
      } else {
        next = (["1", "X", "2"] as Outcome[]).filter(
          (o) => o === outcome || cur.includes(o)
        );
      }
      return { ...prev, [eventNumber]: next };
    });
  };

  const resetToSeed = () => {
    if (locked) return;
    setByEvent(seedMyRowFromMatches(matches, seedSystem));
  };

  const clearToSingles = () => {
    if (locked) return;
    const next: Record<number, Outcome[]> = {};
    for (const m of matches) {
      const pick = (m.pick?.length ? m.pick[0] : "1") as Outcome;
      next[m.eventNumber] = [pick];
    }
    setByEvent(next);
  };

  const clearUserFacit = () => setFacitByEvent({});

  if (!coupon || matches.length < 7) {
    return (
      <div className="coupon rise my-coupon">
        <div className="coupon-head">
          <div>
            <h3>Min rad · rättningsmall · Hockey 9</h3>
            <p className="panel-lead" style={{ margin: 0 }}>
              Ingen officiell 1X2-Tipset-kupong just nu.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const potLabel =
    coupon.estimatedJackpotKr != null
      ? `${Math.round(coupon.estimatedJackpotKr).toLocaleString("sv-SE")} kr`
      : "–";
  const omsLabel = netSale
    ? `${Number(netSale).toLocaleString("sv-SE")} kr`
    : "–";

  return (
    <div className="coupon rise my-coupon h9-mall">
      <div className="coupon-head">
        <div>
          <h3>1X2-Tipset · Hockey 9 · rättningsmall</h3>
          <div style={{ color: "rgba(223,247,234,0.75)", fontSize: "0.85rem" }}>
            Omgång #{coupon.roundId} · pott {potLabel} · oms {omsLabel}. 1)
            Fyll tippet. 2) Lås. 3) Tryck 1/X/2 – tippet stannar, utfallet byts.
            Behöver {matches.length}/{matches.length} rätt.
          </div>
        </div>
        <div className="coupon-cost">
          {String(costKr).replace(".", ",")} kr
          <div
            className="coupon-hit"
            style={{
              color: payoutSpan.meetsMin
                ? "rgba(120, 220, 160, 0.95)"
                : "rgba(240, 180, 100, 0.95)",
            }}
            title={payoutSpan.note}
          >
            utdelning ~
            {Math.round(effectivePayoutKr).toLocaleString("sv-SE")} kr
          </div>
        </div>
      </div>

      <div className="my-coupon-payout-span" title={payoutSpan.note}>
        <div className="my-coupon-payout-span-label">
          Utdelning vid {matches.length} rätt (estimat · PoolX)
        </div>
        <div className="my-coupon-payout-span-row">
          <div className="my-coupon-payout-span-side">
            <span className="my-coupon-payout-span-tag">Från</span>
            <span className="my-coupon-payout-span-sum">
              {Math.round(spanLowKr).toLocaleString("sv-SE")} kr
            </span>
            <span className="my-coupon-payout-span-hint">lägsta</span>
          </div>
          <div className="my-coupon-payout-span-sep" aria-hidden>
            →
          </div>
          <div className="my-coupon-payout-span-side">
            <span className="my-coupon-payout-span-tag">Till</span>
            <span className="my-coupon-payout-span-sum">
              {Math.round(spanHighKr).toLocaleString("sv-SE")} kr
            </span>
            <span className="my-coupon-payout-span-hint">högsta</span>
          </div>
        </div>
        <p className="my-coupon-payout-span-note">
          {netSale
            ? `Oms ${Number(netSale).toLocaleString("sv-SE")} kr · ~80 % till ${matches.length}-rätt. `
            : ""}
          Spannet följer tippets gardering och radfördelning
          {locked ? " + dina 1X2 på kvarvarande" : ""}.
        </p>
      </div>

      <div className="my-coupon-winbox">
        <div className="my-coupon-winbox-label">Din totala vinst just nu</div>
        <div
          className={`my-coupon-winbox-value${
            correction.currentWinKr != null && correction.currentWinKr > 0
              ? " won"
              : correction.systemLost
                ? " lost"
                : " live"
          }`}
        >
          {correction.currentWinKr != null
            ? `${Math.round(correction.currentWinKr).toLocaleString("sv-SE")} kr`
            : correction.stillPossible
              ? `Pågår · ${Math.round(spanLowKr).toLocaleString("sv-SE")}–${Math.round(
                  spanHighKr
                ).toLocaleString("sv-SE")} kr`
              : "0 kr"}
        </div>
        <div className="my-coupon-winbox-meta">
          {correction.won} rätt · {correction.lost} fel
          {correction.live > 0 ? ` · ${correction.live} live` : ""}
          {correction.pending > 0 ? ` · ${correction.pending} kvar` : ""}
          {" · "}behöver {correction.winNeed}/{correction.total}
          {` · spann ${Math.round(spanLowKr).toLocaleString("sv-SE")}–${Math.round(
            spanHighKr
          ).toLocaleString("sv-SE")} kr`}
        </div>
      </div>

      <div className="my-coupon-payout-edit">
        <label htmlFor={`payout-hockey9-${drawKey}`}>
          Utdelning (kr){locked ? " – uppdateras när du trycker 1X2" : ""}
        </label>
        <div className="my-coupon-payout-row">
          <input
            id={`payout-hockey9-${drawKey}`}
            type="text"
            inputMode="decimal"
            placeholder={`Estimat ${Math.round(realisticPayoutKr).toLocaleString(
              "sv-SE"
            )}`}
            value={
              payoutOverrideKr != null
                ? payoutInput
                : locked
                  ? String(Math.round(realisticPayoutKr))
                  : payoutInput
            }
            onChange={(e) => {
              const raw = e.target.value;
              setPayoutInput(raw);
              const n = Number(
                String(raw).replace(/\s/g, "").replace(",", ".")
              );
              setPayoutOverrideKr(Number.isFinite(n) && n >= 0 ? n : null);
            }}
          />
          <button
            type="button"
            className="system-btn"
            onClick={() => {
              setPayoutInput(String(Math.round(realisticPayoutKr)));
              setPayoutOverrideKr(null);
            }}
          >
            Följ estimat
          </button>
        </div>
      </div>

      <div className="my-coupon-actions">
        <button
          type="button"
          className={`system-btn${locked ? " my-row-locked-btn" : ""}`}
          onClick={() => setLocked((v) => !v)}
        >
          {locked ? "Lås upp tipprad" : "Lås tipprad"}
        </button>
        <button
          type="button"
          className="system-btn"
          onClick={resetToSeed}
          disabled={locked}
        >
          Utgå från system 108 kr
        </button>
        <button
          type="button"
          className="system-btn"
          onClick={clearToSingles}
          disabled={locked}
        >
          Rak tipprad
        </button>
        <button
          type="button"
          className="system-btn"
          onClick={clearUserFacit}
          disabled={!locked}
        >
          Rensa utfall
        </button>
      </div>

      {locked ? (
        <p className="my-row-lock-note">
          Tippraden är låst. Tryck 1/X/2 på kvarvarande – tippet stannar,
          utfallet byts och utdelningen uppdateras.
        </p>
      ) : (
        <p className="my-row-lock-note" style={{ color: "rgba(223,247,234,0.65)" }}>
          Tippa och gardera på den fasta 1X2-Tipset-kupongen. När raden är klar:
          lås tipprad.
        </p>
      )}

      {matches.map((m) => {
        const outcomes = byEvent[m.eventNumber] || ["1"];
        const cover = coverFromOutcomes(outcomes);
        const resolved = resolveFacit(m);
        const tipHit =
          resolved.outcome != null && outcomes.includes(resolved.outcome);
        const tipMiss =
          resolved.source !== "live" &&
          resolved.outcome != null &&
          !outcomes.includes(resolved.outcome);
        const folkPct = (o: Outcome) =>
          o === "1"
            ? m.svenskaFolket.one
            : o === "X"
              ? m.svenskaFolket.x
              : m.svenskaFolket.two;
        const rowClass = [
          "coupon-row",
          "my-coupon-correct-row",
          "h9-mall-row",
          resolved.finished ? "facit-finished" : "",
          resolved.source === "live" ? "facit-live" : "",
          tipHit && resolved.source !== "live" ? "facit-hit" : "",
          tipMiss ? "facit-miss" : "",
          locked ? "is-locked" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <div className={rowClass} key={m.eventNumber}>
            <strong>{m.eventNumber}</strong>
            <div>
              <div>
                {m.home.name}–{m.away.name}
              </div>
              <div style={{ fontSize: "0.75rem", opacity: 0.7 }}>
                {fmtTime(m.matchStart)} ·{" "}
                {locked ? "Tipp " : ""}
                {cover === "hel"
                  ? "Helgardering"
                  : cover === "halv"
                    ? `Halv ${outcomes.join("")}`
                    : `Enkel ${outcomes[0]}`}
                {resolved.label ? ` · ${resolved.label}` : ""}
                {resolved.outcome && resolved.source !== "none"
                  ? tipHit
                    ? " · rätt"
                    : tipMiss
                      ? " · fel"
                      : ""
                  : ""}
                {resolved.finished
                  ? " · klar"
                  : locked
                    ? " · tryck 1X2 = utfall"
                    : ""}
              </div>
            </div>
            <div className="h9-mall-marks">
              <div
                className="coupon-marks"
                title={
                  resolved.finished
                    ? "Match klar"
                    : locked
                      ? "1X2 sätter utfall / utdelning"
                      : "Tippa / gardera"
                }
              >
                {(["1", "X", "2"] as Outcome[]).map((o) => {
                  const tipped = outcomes.includes(o);
                  const isOutcome = resolved.outcome === o;
                  return (
                    <button
                      key={o}
                      type="button"
                      className={`mark mark-btn ${tipped ? "filled" : ""}${
                        locked && isOutcome ? " outcome-on" : ""
                      }${resolved.finished && isOutcome ? " ft" : ""}${
                        locked && resolved.source === "live" && isOutcome
                          ? " live"
                          : ""
                      }`}
                      aria-pressed={locked ? isOutcome : tipped}
                      disabled={resolved.finished}
                      onClick={() => onMarkClick(m.eventNumber, o)}
                    >
                      {o}
                    </button>
                  );
                })}
              </div>
              <div className="h9-mall-folk" aria-label="Radfördelning">
                {(["1", "X", "2"] as Outcome[]).map((o) => (
                  <span key={o}>{folkPct(o)}%</span>
                ))}
              </div>
            </div>
          </div>
        );
      })}

      <div
        style={{
          marginTop: "0.85rem",
          display: "flex",
          justifyContent: "space-between",
          gap: "0.75rem",
          flexWrap: "wrap",
          fontSize: "0.85rem",
          color: "rgba(223,247,234,0.8)",
        }}
      >
        <span>
          {rows} komb. × {String(rowPrice).replace(".", ",")} kr
          {" · "}
          {picks.filter((p) => p.outcomes.length >= 3).length} hel ·{" "}
          {picks.filter((p) => p.outcomes.length === 2).length} halv ·{" "}
          {picks.filter((p) => p.outcomes.length === 1).length} enkel
          {locked ? " · tipprad låst" : ""}
        </span>
        <span>
          Utdelning {Math.round(effectivePayoutKr).toLocaleString("sv-SE")} kr
          {payoutOverrideKr != null ? " (manuell)" : " (estimat)"}
        </span>
      </div>
    </div>
  );
}

function MyCouponView({
  draw,
  product,
  seedSystem,
}: {
  draw: DrawBundle;
  product: Exclude<ProductKind, "oddset" | "hockey9">;
  seedSystem?: GeneratedSystem | null;
}) {
  const loadBoot = () => {
    const saved = loadMyRowState(product, draw.drawNumber);
    const seeded = seedMyRowFromMatches(draw.matches, seedSystem);
    const outcomes: Record<number, Outcome[]> = {};
    for (const m of draw.matches) {
      outcomes[m.eventNumber] = saved?.outcomes[m.eventNumber]?.length
        ? [...saved.outcomes[m.eventNumber]!]
        : seeded[m.eventNumber]?.length
          ? [...seeded[m.eventNumber]!]
          : ((m.pick?.length ? m.pick : ["1"]) as Outcome[]);
    }
    return {
      outcomes,
      locked: saved?.locked ?? false,
      facit: { ...(saved?.facit || {}) } as Record<number, Outcome | "">,
      payoutOverrideKr: saved?.payoutOverrideKr ?? null,
    };
  };

  const [boot] = useState(() => loadBoot());
  const [byEvent, setByEvent] = useState<Record<number, Outcome[]>>(
    () => boot.outcomes
  );
  const [locked, setLocked] = useState(() => boot.locked);
  const [facitByEvent, setFacitByEvent] = useState<
    Record<number, Outcome | "">
  >(() => boot.facit);
  const [payoutOverrideKr, setPayoutOverrideKr] = useState<number | null>(
    () => boot.payoutOverrideKr
  );
  const [payoutInput, setPayoutInput] = useState(() =>
    boot.payoutOverrideKr != null ? String(boot.payoutOverrideKr) : ""
  );

  useEffect(() => {
    const b = loadBoot();
    setByEvent(b.outcomes);
    setLocked(b.locked);
    setFacitByEvent(b.facit);
    setPayoutOverrideKr(b.payoutOverrideKr);
    setPayoutInput(b.payoutOverrideKr != null ? String(b.payoutOverrideKr) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seed only on draw change
  }, [product, draw.drawNumber]);

  useEffect(() => {
    saveMyRowState(product, draw.drawNumber, {
      outcomes: byEvent,
      locked,
      facit: facitByEvent,
      payoutOverrideKr,
    });
  }, [product, draw.drawNumber, byEvent, locked, facitByEvent, payoutOverrideKr]);

  const picks: SystemPick[] = useMemo(
    () =>
      draw.matches.map((m) => {
        const outcomes = byEvent[m.eventNumber]?.length
          ? byEvent[m.eventNumber]!
          : (["1"] as Outcome[]);
        const cover = coverFromOutcomes(outcomes);
        return {
          eventNumber: m.eventNumber,
          description: m.description,
          outcomes,
          cover,
          reason:
            cover === "hel"
              ? "helgardering (din rad)"
              : cover === "halv"
                ? `halv ${outcomes.join("")} (din rad)`
                : `enkel ${outcomes[0]} (din rad)`,
        };
      }),
    [draw.matches, byEvent]
  );

  const rows = systemRowCount(picks);
  const costKr = Math.round(rows * draw.rowPrice * 100) / 100;
  const payout = useMemo(
    () =>
      estimatePayoutRange({
        product,
        matches: draw.matches,
        picks,
        netSale: draw.netSale,
        rowPrice: draw.rowPrice,
      }),
    [product, draw.matches, draw.netSale, draw.rowPrice, picks]
  );

  const isMatchFinished = (m: MatchAnalysis | undefined): boolean =>
    Boolean(m?.facit?.status === "ft" && m.facit.outcome);

  const resolveFacit = (
    m: MatchAnalysis
  ): {
    outcome: Outcome | null;
    source: "ft" | "user" | "live" | "none";
    label: string;
  } => {
    // Klara matcher (t.ex. 2–5) låses alltid till officiellt FT-facit
    if (m.facit?.status === "ft" && m.facit.outcome) {
      return {
        outcome: m.facit.outcome,
        source: "ft",
        label: `FT ${m.facit.homeGoals}–${m.facit.awayGoals}`,
      };
    }
    const user = facitByEvent[m.eventNumber];
    if (user === "1" || user === "X" || user === "2") {
      return { outcome: user, source: "user", label: "Simulerat utfall" };
    }
    if (m.facit?.status === "live" && m.facit.outcome) {
      return {
        outcome: m.facit.outcome,
        source: "live",
        label: `Live ${m.facit.homeGoals}–${m.facit.awayGoals}`,
      };
    }
    return { outcome: null, source: "none", label: "Ej klar" };
  };

  /** Fast 1X2-rad för utdelning: FT + simulerat + tippets tecken som provisorium. */
  const pathOutcomes = useMemo(() => {
    const out: Record<number, Outcome> = {};
    for (const m of draw.matches) {
      const resolved = resolveFacit(m);
      if (resolved.outcome) {
        out[m.eventNumber] = resolved.outcome;
        continue;
      }
      const tip = byEvent[m.eventNumber];
      if (tip?.length === 1) out[m.eventNumber] = tip[0]!;
      else if (tip?.length) out[m.eventNumber] = tip[0]!;
      else out[m.eventNumber] = "1";
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draw.matches, byEvent, facitByEvent]);

  const pathPayout = useMemo(
    () =>
      estimatePayoutForFixedOutcomes({
        product,
        matches: draw.matches,
        outcomesByEvent: pathOutcomes,
        netSale: draw.netSale,
        rowPrice: draw.rowPrice,
      }),
    [product, draw.matches, draw.netSale, draw.rowPrice, pathOutcomes]
  );

  /** Lägsta–högsta utdelning: FT/låsta utfall + tippets gardering på resten. */
  const payoutSpan = useMemo(() => {
    const fixedByEvent: Record<number, Outcome | ""> = {};
    for (const m of draw.matches) {
      if (m.facit?.status === "ft" && m.facit.outcome) {
        fixedByEvent[m.eventNumber] = m.facit.outcome;
        continue;
      }
      if (locked) {
        const user = facitByEvent[m.eventNumber];
        if (user === "1" || user === "X" || user === "2") {
          fixedByEvent[m.eventNumber] = user;
        }
      }
    }
    return estimatePayoutRangeWithFixed({
      product,
      matches: draw.matches,
      tipPicks: picks,
      fixedByEvent,
      netSale: draw.netSale,
      rowPrice: draw.rowPrice,
    });
  }, [
    product,
    draw.matches,
    draw.netSale,
    draw.rowPrice,
    picks,
    locked,
    facitByEvent,
  ]);

  // Efter lås: mittvärde av aktuell väg; alltid visa spann separat.
  const realisticPayoutKr = locked
    ? pathPayout.estimatedKr || pathPayout.folkBasedKr || pathPayout.highKr
    : product === "topptipset" || product === "powerplay"
      ? payoutSpan.estimatedKr || payoutSpan.folkBasedKr || payoutSpan.highKr
      : payoutSpan.highKr;
  const effectivePayoutKr = payoutOverrideKr ?? realisticPayoutKr;
  const spanLowKr = Math.min(payoutSpan.lowKr, payoutSpan.highKr);
  const spanHighKr = Math.max(payoutSpan.lowKr, payoutSpan.highKr);

  const correction = useMemo(() => {
    let won = 0;
    let lost = 0;
    let live = 0;
    let pending = 0;
    for (const m of draw.matches) {
      const tip = byEvent[m.eventNumber] || [];
      const { outcome, source } = resolveFacit(m);
      if (source === "live") {
        live += 1;
        continue;
      }
      if (!outcome) {
        pending += 1;
        continue;
      }
      if (tip.includes(outcome)) won += 1;
      else lost += 1;
    }
    const total = draw.matches.length;
    const need = systemWinThreshold(product as HistoryProduct, total);
    const winNeed =
      (product === "stryktipset" || product === "europatipset") && total >= 12
        ? Math.max(1, total - 3)
        : need;
    const stillPossible =
      won + pending + live >= winNeed && lost <= total - winNeed;
    const systemDone = pending + live === 0;
    const systemWon = systemDone && won >= winNeed;
    const systemLost = !stillPossible || (systemDone && won < winNeed);
    const currentWinKr = systemWon
      ? effectivePayoutKr
      : systemLost
        ? 0
        : null;
    return {
      won,
      lost,
      live,
      pending,
      total,
      winNeed,
      stillPossible,
      systemWon,
      systemLost,
      currentWinKr,
      potentialKr: stillPossible ? effectivePayoutKr : 0,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draw.matches, byEvent, facitByEvent, product, effectivePayoutKr]);

  /** Olåst: tippa/gardera. Låst: 1X2 sätter utfall → utdelning uppdateras. */
  const onMarkClick = (eventNumber: number, outcome: Outcome) => {
    const match = draw.matches.find((m) => m.eventNumber === eventNumber);
    if (locked) {
      if (isMatchFinished(match)) return;
      setFacitByEvent((prev) => {
        const cur = prev[eventNumber] || "";
        if (cur === outcome) return { ...prev, [eventNumber]: "" };
        return { ...prev, [eventNumber]: outcome };
      });
      return;
    }
    setByEvent((prev) => {
      const cur = prev[eventNumber] || [];
      const has = cur.includes(outcome);
      let next: Outcome[];
      if (has) {
        next = cur.filter((o) => o !== outcome);
        if (!next.length) next = [outcome];
      } else {
        next = (["1", "X", "2"] as Outcome[]).filter(
          (o) => o === outcome || cur.includes(o)
        );
      }
      return { ...prev, [eventNumber]: next };
    });
  };

  const resetToSeed = () => {
    if (locked) return;
    setByEvent(seedMyRowFromMatches(draw.matches, seedSystem));
  };

  const clearToSingles = () => {
    if (locked) return;
    const next: Record<number, Outcome[]> = {};
    for (const m of draw.matches) {
      const pick = (m.pick?.length ? m.pick[0] : "1") as Outcome;
      next[m.eventNumber] = [pick];
    }
    setByEvent(next);
  };

  const clearUserFacit = () => setFacitByEvent({});

  return (
    <div className="coupon rise my-coupon">
      <div className="coupon-head">
        <div>
          <h3>Min rad · rättningsmall</h3>
          <div style={{ color: "rgba(223,247,234,0.75)", fontSize: "0.85rem" }}>
            1) Fyll tippet med 1X2. 2) Lås tippraden. 3) Tryck 1/X/2 på
            kvarvarande matcher – tippet stannar, utfallet byts och utdelningen
            uppdateras.
          </div>
        </div>
        <div className="coupon-cost">
          {String(costKr).replace(".", ",")} kr
          <div
            className="coupon-hit"
            style={{
              color: payoutSpan.meetsMin
                ? "rgba(120, 220, 160, 0.95)"
                : "rgba(240, 180, 100, 0.95)",
            }}
            title={payoutSpan.note}
          >
            utdelning ~
            {Math.round(effectivePayoutKr).toLocaleString("sv-SE")} kr
          </div>
        </div>
      </div>

      <div className="my-coupon-payout-span" title={payoutSpan.note}>
        <div className="my-coupon-payout-span-label">
          Utdelning vid 8 rätt (estimat)
        </div>
        <div className="my-coupon-payout-span-row">
          <div className="my-coupon-payout-span-side">
            <span className="my-coupon-payout-span-tag">Från</span>
            <span className="my-coupon-payout-span-sum">
              {Math.round(spanLowKr).toLocaleString("sv-SE")} kr
            </span>
            <span className="my-coupon-payout-span-hint">lägsta</span>
          </div>
          <div className="my-coupon-payout-span-sep" aria-hidden>
            →
          </div>
          <div className="my-coupon-payout-span-side">
            <span className="my-coupon-payout-span-tag">Till</span>
            <span className="my-coupon-payout-span-sum">
              {Math.round(spanHighKr).toLocaleString("sv-SE")} kr
            </span>
            <span className="my-coupon-payout-span-hint">högsta</span>
          </div>
        </div>
        <p className="my-coupon-payout-span-note">
          {draw.netSale
            ? `Oms ${String(draw.netSale).replace(",00", "")} kr · 70 % till 8-rätt. `
            : ""}
          Spannet följer tippets gardering
          {locked ? " + dina 1X2 på kvarvarande" : ""}
          {" "}(klara matcher är låsta).
        </p>
      </div>

      <div className="my-coupon-winbox">
        <div className="my-coupon-winbox-label">Din totala vinst just nu</div>
        <div
          className={`my-coupon-winbox-value${
            correction.currentWinKr != null && correction.currentWinKr > 0
              ? " won"
              : correction.systemLost
                ? " lost"
                : " live"
          }`}
        >
          {correction.currentWinKr != null
            ? `${Math.round(correction.currentWinKr).toLocaleString("sv-SE")} kr`
            : correction.stillPossible
              ? `Pågår · ${Math.round(spanLowKr).toLocaleString("sv-SE")}–${Math.round(
                  spanHighKr
                ).toLocaleString("sv-SE")} kr`
              : "0 kr"}
        </div>
        <div className="my-coupon-winbox-meta">
          {correction.won} rätt · {correction.lost} fel
          {correction.live > 0 ? ` · ${correction.live} live` : ""}
          {correction.pending > 0 ? ` · ${correction.pending} kvar` : ""}
          {" · "}behöver {correction.winNeed}/{correction.total}
          {` · spann ${Math.round(spanLowKr).toLocaleString("sv-SE")}–${Math.round(
            spanHighKr
          ).toLocaleString("sv-SE")} kr`}
        </div>
      </div>

      <div className="my-coupon-payout-edit">
        <label htmlFor={`payout-${product}-${draw.drawNumber}`}>
          Egen utdelning (kr)
          {locked ? " – annars används spannet/estimatet" : ""}
        </label>
        <div className="my-coupon-payout-row">
          <input
            id={`payout-${product}-${draw.drawNumber}`}
            type="text"
            inputMode="decimal"
            placeholder={`Estimat ${Math.round(realisticPayoutKr).toLocaleString(
              "sv-SE"
            )}`}
            value={
              payoutOverrideKr != null
                ? payoutInput
                : locked
                  ? String(Math.round(realisticPayoutKr))
                  : payoutInput
            }
            onChange={(e) => {
              const raw = e.target.value;
              setPayoutInput(raw);
              const n = Number(
                String(raw).replace(/\s/g, "").replace(",", ".")
              );
              setPayoutOverrideKr(Number.isFinite(n) && n >= 0 ? n : null);
            }}
          />
          <button
            type="button"
            className="system-btn"
            onClick={() => {
              setPayoutInput(String(Math.round(realisticPayoutKr)));
              setPayoutOverrideKr(null);
            }}
          >
            Följ estimat
          </button>
        </div>
        <p className="panel-lead" style={{ margin: "0.35rem 0 0" }}>
          {locked
            ? "Utdelningen räknas om utifrån klara matcher + dina 1X2-tryck (omsättning/streck för Topp/PP)."
            : "Lås tippraden först. Därefter byter 1X2 utfall – inte tippet – och utdelningen ändras."}
        </p>
      </div>

      <div className="my-coupon-actions">
        <button
          type="button"
          className={`system-btn${locked ? " my-row-locked-btn" : ""}`}
          onClick={() => setLocked((v) => !v)}
        >
          {locked ? "Lås upp tipprad" : "Lås tipprad"}
        </button>
        <button
          type="button"
          className="system-btn"
          onClick={resetToSeed}
          disabled={locked}
        >
          Utgå från tips
        </button>
        <button
          type="button"
          className="system-btn"
          onClick={clearToSingles}
          disabled={locked}
        >
          Bara enklar
        </button>
        <button
          type="button"
          className="system-btn"
          onClick={clearUserFacit}
          disabled={!locked}
        >
          Rensa utfall
        </button>
      </div>

      {locked ? (
        <p className="my-row-lock-note">
          Tippraden är låst. Tryck 1/X/2 på kvarvarande matcher – tippet stannar,
          utfallet byts och utdelningen uppdateras. Klara matcher går inte att
          ändra.
        </p>
      ) : (
        <p className="my-row-lock-note" style={{ color: "rgba(223,247,234,0.65)" }}>
          Tippa och gardera fritt. När raden är klar: tryck Lås tipprad.
        </p>
      )}

      {picks.map((p) => {
        const m = draw.matches.find((x) => x.eventNumber === p.eventNumber);
        const finished = isMatchFinished(m);
        const resolved = m
          ? resolveFacit(m)
          : { outcome: null, source: "none" as const, label: "" };
        const tipHit =
          resolved.outcome != null && p.outcomes.includes(resolved.outcome);
        const tipMiss =
          resolved.source !== "live" &&
          resolved.outcome != null &&
          !p.outcomes.includes(resolved.outcome);
        const rowClass = [
          "coupon-row",
          "my-coupon-correct-row",
          finished ? "facit-finished" : "",
          resolved.source === "live" ? "facit-live" : "",
          tipHit && resolved.source !== "live" ? "facit-hit" : "",
          tipMiss ? "facit-miss" : "",
          locked ? "is-locked" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <div className={rowClass} key={p.eventNumber}>
            <strong>{p.eventNumber}</strong>
            <div>
              <div>{p.description}</div>
              <div style={{ fontSize: "0.75rem", opacity: 0.7 }}>
                {m?.matchStart ? `${fmtCloseLabel(m.matchStart)} · ` : ""}
                {locked ? "Tipp " : ""}
                {p.cover === "hel"
                  ? "Helgardering"
                  : p.cover === "halv"
                    ? `Halv ${p.outcomes.join("")}`
                    : `Enkel ${p.outcomes[0]}`}
                {m?.odds
                  ? ` · odds ${[
                      m.odds.one != null
                        ? `1 ${String(m.odds.one).replace(".", ",")}`
                        : null,
                      m.odds.x != null
                        ? `X ${String(m.odds.x).replace(".", ",")}`
                        : null,
                      m.odds.two != null
                        ? `2 ${String(m.odds.two).replace(".", ",")}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}`
                  : ""}
                {resolved.label ? ` · ${resolved.label}` : ""}
                {resolved.outcome && resolved.source !== "none"
                  ? tipHit
                    ? " · rätt"
                    : tipMiss
                      ? " · fel"
                      : ""
                  : ""}
                {finished ? " · klar" : locked ? " · tryck 1X2 = utfall" : ""}
              </div>
            </div>
            <div
              className="coupon-marks"
              title={
                finished
                  ? "Match klar – utfall låst"
                  : locked
                    ? "Låst tipp – 1X2 sätter utfall / utdelning"
                    : "Tippa / gardera"
              }
            >
              {(["1", "X", "2"] as Outcome[]).map((o) => {
                const tipped = p.outcomes.includes(o);
                const isOutcome = resolved.outcome === o;
                // Olåst: tippa även på klara matcher (2–5). Låst: FT-utfall går inte att ändra.
                const markDisabled = locked && finished;
                return (
                  <button
                    key={o}
                    type="button"
                    className={`mark mark-btn ${tipped ? "filled" : ""}${
                      locked && isOutcome ? " outcome-on" : ""
                    }${finished && isOutcome ? " ft" : ""}${
                      locked && resolved.source === "live" && isOutcome
                        ? " live"
                        : ""
                    }`}
                    aria-pressed={locked ? isOutcome : tipped}
                    aria-label={
                      locked
                        ? `Utfall match ${p.eventNumber} ${o}`
                        : `Tipp match ${p.eventNumber} ${o}`
                    }
                    disabled={markDisabled}
                    onClick={() => onMarkClick(p.eventNumber, o)}
                  >
                    {o}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}

      <div
        style={{
          marginTop: "0.85rem",
          display: "flex",
          justifyContent: "space-between",
          gap: "0.75rem",
          flexWrap: "wrap",
          fontSize: "0.85rem",
          color: "rgba(223,247,234,0.8)",
        }}
      >
        <span>
          {rows} rader × {String(draw.rowPrice).replace(".", ",")} kr
          {" · "}
          {picks.filter((p) => p.cover === "hel").length} hel ·{" "}
          {picks.filter((p) => p.cover === "halv").length} halv ·{" "}
          {picks.filter((p) => p.cover === "enkel").length} enkel
          {locked ? " · tipprad låst" : ""}
        </span>
        <span>
          Utdelning {Math.round(effectivePayoutKr).toLocaleString("sv-SE")} kr
          {payoutOverrideKr != null
            ? " (manuell)"
            : locked
              ? " (efter 1X2)"
              : " (estimat)"}
        </span>
      </div>
    </div>
  );
}

function CouponView({
  system,
  product,
  rowPrice = 1,
}: {
  system: GeneratedSystem;
  product: Exclude<ProductKind, "oddset">;
  rowPrice?: number;
}) {
  const isMal = system.kind === "mal" || product === "maltipset";
  const span = payoutSpanLabel(system);
  return (
    <div className="coupon rise">
      <div className="coupon-head">
        <div>
          <h3>{system.name}</h3>
          <div style={{ color: "rgba(223,247,234,0.75)", fontSize: "0.85rem" }}>
            {system.summary} · risk {system.risk}
            {system.estimatedWinPct != null
              ? ` · vinstnivå ~${String(system.estimatedWinPct).replace(".", ",")}%`
              : system.estimatedHitPct != null
                ? ` · modell ~${String(system.estimatedHitPct).replace(".", ",")}%`
                : ""}
          </div>
        </div>
        <div className="coupon-cost">
          {String(system.costKr).replace(".", ",")} kr
          {(system.estimatedWinPct ?? system.estimatedHitPct) != null && (
            <div className="coupon-hit">
              ~{String(system.estimatedWinPct ?? system.estimatedHitPct).replace(".", ",")}%
            </div>
          )}
          {span && (
            <div
              className="coupon-hit"
              style={{
                color: system.payoutMeetsMin
                  ? "rgba(120, 220, 160, 0.95)"
                  : "rgba(240, 180, 100, 0.95)",
              }}
              title={system.payoutNote || undefined}
            >
              {span}
            </div>
          )}
        </div>
      </div>
      {!isMal &&
        (system.undecidedEventNumbers?.length ?? 0) > 0 && (
          <div className="undecided-banner" role="status">
            Kan inte avgöras:{" "}
            {system.picks
              .filter((p) => p.undecided)
              .map((p) => `match ${p.eventNumber} (${p.description})`)
              .join(" · ")}
            . Helgarderas (1/X/2).
          </div>
        )}
      {system.picks.map((p) => {
        const malOn =
          isMal &&
          (system.malEventNumbers?.includes(p.eventNumber) ||
            p.outcomes.length > 0);
        return (
          <div
            className={`coupon-row ${p.undecided ? "undecided" : ""}`}
            key={p.eventNumber}
          >
            <strong>{p.eventNumber}</strong>
            <div>
              <div>
                {p.description}
                {p.undecided && (
                  <span className="undecided-tag"> Kan inte avgöras</span>
                )}
              </div>
              <div style={{ fontSize: "0.75rem", opacity: 0.7 }}>
                {p.undecidedNote || p.reason}
              </div>
            </div>
            {isMal ? (
              <div className="coupon-marks">
                <span className={`mark ${malOn ? "filled" : ""}`}>
                  {malOn ? "M" : "·"}
                </span>
              </div>
            ) : (
              <div className="coupon-marks">
                {(["1", "X", "2"] as Outcome[]).map((o) => (
                  <span
                    key={o}
                    className={`mark ${p.outcomes.includes(o) ? "filled" : ""}`}
                  >
                    {o}
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <div
        style={{
          marginTop: "0.85rem",
          display: "flex",
          justifyContent: "space-between",
          fontSize: "0.85rem",
          color: "rgba(223,247,234,0.8)",
        }}
      >
        <span>
          {system.kind === "r" && system.rSystem
            ? `${system.rSystem}: ${system.rows} rader × ${String(rowPrice).replace(".", ",")} kr`
            : `${system.rows} rader × ${String(rowPrice).replace(".", ",")} kr`}
          {system.kind === "r" && system.guaranteeRights != null
            ? ` · garanti ${system.guaranteeRights} rätt`
            : ""}
        </span>
        <span>{productLabel(product)}-kupong</span>
      </div>
    </div>
  );
}

function LineupPill({
  impact,
  label,
  note,
}: {
  impact: "better" | "worse" | "neutral" | "unknown";
  label: string;
  note: string;
}) {
  if (impact === "unknown" || impact === "neutral") return null;
  return (
    <span className={`ctx-pill lineup-${impact}`} title={note}>
      {impact === "worse" ? "sämre (borta)" : "bättre (lag)"} · {label}
    </span>
  );
}

function oddsForOutcome(
  valueOdds: DrawBundle["matches"][number]["valueOdds"] | null | undefined,
  o: Outcome
): string {
  const hit = valueOdds?.outcomes?.find((x) => x.outcome === o);
  return hit?.odds != null ? fmtOdds(hit.odds) : "";
}

function ValueOddsPill({
  valueOdds,
}: {
  valueOdds?: DrawBundle["matches"][number]["valueOdds"] | null;
}) {
  if (!valueOdds) return null;
  const traps = valueOdds.trapOverOddsOutcomes || [];
  const overs = valueOdds.overOddsOutcomes || [];
  const admin = valueOdds.admin;
  const safePill = admin?.safeWinner ? (
    <span
      className="ctx-pill value-safe"
      title={admin.safeWinner.note}
    >
      säker vinnare 2 @ {fmtOdds(admin.safeWinner.odds)}
    </span>
  ) : null;
  const adminPill =
    admin?.recommended && admin.confidence !== "low" && !admin.safeWinner ? (
      <span
        className={`ctx-pill value-admin${
          admin.confidence === "high" ? " high" : ""
        }`}
        title={admin.verdict}
      >
        rätt: {admin.recommended}
      </span>
    ) : null;
  const ryckPill = valueOdds.ryck?.toward ? (
    <span
      className="ctx-pill value-admin high"
      title={valueOdds.ryck.note}
    >
      oddsryck {valueOdds.ryck.toward}
      {valueOdds.ryck.allProvidersSync ? " · synk" : ""}
    </span>
  ) : null;
  if (traps.length || overs.length || adminPill || safePill || ryckPill) {
    return (
      <>
        {ryckPill}
        {safePill}
        {adminPill}
        {traps.map((o) => (
          <span
            key={`trap-${o}`}
            className="ctx-pill value-trap"
            title={
              valueOdds.outcomes.find((x) => x.outcome === o)?.explain ||
              valueOdds.note
            }
          >
            överodds-fälla {o}
            {oddsForOutcome(valueOdds, o)
              ? ` @ ${oddsForOutcome(valueOdds, o)}`
              : ""}
          </span>
        ))}
        {overs.map((o) => (
          <span
            key={`over-${o}`}
            className="ctx-pill value-over"
            title={
              valueOdds.outcomes.find((x) => x.outcome === o)?.explain ||
              valueOdds.note
            }
          >
            överodds {o}
            {oddsForOutcome(valueOdds, o)
              ? ` @ ${oddsForOutcome(valueOdds, o)}`
              : ""}
          </span>
        ))}
      </>
    );
  }
  if (valueOdds.folkOddsDisagree) {
    return (
      <span className="ctx-pill value-disagree" title={valueOdds.note}>
        folk ≠ odds
      </span>
    );
  }
  if (valueOdds.bestValue) {
    return (
      <span className="ctx-pill value-over" title={valueOdds.note}>
        värde {valueOdds.bestValue}
        {oddsForOutcome(valueOdds, valueOdds.bestValue)
          ? ` @ ${oddsForOutcome(valueOdds, valueOdds.bestValue)}`
          : ""}
      </span>
    );
  }
  return null;
}

function OverOddsExplain({
  valueOdds,
}: {
  valueOdds?: DrawBundle["matches"][number]["valueOdds"] | null;
}) {
  const safe = valueOdds?.admin?.safeWinner || null;
  const verdict = valueOdds?.admin?.verdict || null;
  const conf = valueOdds?.admin?.confidence;
  const recommended = valueOdds?.admin?.recommended;
  const ryckLine = valueOdds?.ryck?.note || null;
  const lines = [
    ...(ryckLine ? [ryckLine] : []),
    ...(valueOdds?.explanations?.filter(Boolean) ?? []),
  ];
  if (!safe && !verdict && !lines.length) return null;
  return (
    <div className="overodds-explain">
      {safe && (
        <div className="overodds-safe">
          <span className="overodds-admin-pick">2</span> {safe.note}
        </div>
      )}
      {verdict && (
        <div
          className={`overodds-admin${
            conf === "high" ? " high" : conf === "medium" ? " medium" : ""
          }`}
        >
          {recommended ? (
            <span className="overodds-admin-pick">{recommended}</span>
          ) : null}{" "}
          {verdict}
        </div>
      )}
      {lines.map((line) => (
        <div key={line} className="overodds-explain-line">
          {line}
        </div>
      ))}
    </div>
  );
}

function Odds1x2Marked({
  odds,
  valueOdds,
}: {
  odds: DrawBundle["matches"][number]["odds"];
  valueOdds?: DrawBundle["matches"][number]["valueOdds"] | null;
}) {
  const marked = new Set([
    ...(valueOdds?.overOddsOutcomes || []),
    ...(valueOdds?.trapOverOddsOutcomes || []),
  ]);
  const trap = new Set(valueOdds?.trapOverOddsOutcomes || []);
  const parts: Array<{ o: Outcome; v: number | null }> = [
    { o: "1", v: odds.one },
    { o: "X", v: odds.x },
    { o: "2", v: odds.two },
  ];
  return (
    <span className="odds odds-1x2">
      {parts.map((p, i) => (
        <span key={p.o}>
          {i > 0 ? " / " : null}
          <span
            className={
              marked.has(p.o)
                ? trap.has(p.o)
                  ? "odds-mark trap"
                  : "odds-mark over"
                : undefined
            }
            title={
              valueOdds?.outcomes.find((x) => x.outcome === p.o)?.explain ||
              undefined
            }
          >
            <span className="odds-side">{p.o}</span> {fmtOdds(p.v)}
          </span>
        </span>
      ))}
    </span>
  );
}

function EqualizerBlock({
  equalizer,
}: {
  equalizer: NonNullable<
    DrawBundle["matches"][number]["goals"]
  >["equalizer"];
}) {
  return (
    <div className={`equalizer-block eq-${equalizer.level}`}>
      <div className="equalizer-line">
        <strong>
          Utjämnarpress
          {equalizer.level === "strong"
            ? " · stark"
            : equalizer.level === "medium"
              ? " · medel"
              : " · svag"}
        </strong>
        <span>{equalizer.headline}</span>
      </div>
      {equalizer.points.length > 0 && (
        <div className="equalizer-points">
          {equalizer.points.map((p) => (
            <div key={p} className="equalizer-point">
              {p}
            </div>
          ))}
        </div>
      )}
      {equalizer.warnings.length > 0 && (
        <div className="equalizer-warnings">
          {equalizer.warnings.map((w) => (
            <div key={w} className="equalizer-warn">
              {w}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function GoalBlock({
  goals,
  malSelected,
  goalRank,
}: {
  goals: NonNullable<DrawBundle["matches"][number]["goals"]>;
  malSelected?: boolean;
  goalRank?: number | null;
}) {
  const football = goals.sport === "football";
  return (
    <div className={`goal-block ${malSelected ? "mal-on" : ""}`}>
      {goals.equalizer && <EqualizerBlock equalizer={goals.equalizer} />}
      <div className="goal-line">
        <strong>
          Mål
          {goalRank != null ? ` · #${goalRank}` : ""}
          {malSelected ? " · tippas" : ""}
        </strong>
        {goals.expectedGoals != null ? (
          <span>
            ca {goals.expectedGoals.toFixed(1).replace(".", ",")} totalt ·{" "}
            {goals.likelyRange}
            {football && goals.over25ProbPct != null
              ? ` · Ö2,5 ${String(goals.over25ProbPct).replace(".", ",")}%`
              : ""}
            {football && goals.over35ProbPct != null
              ? ` · Ö3,5 ${String(goals.over35ProbPct).replace(".", ",")}%`
              : ""}
            {!football && goals.over45ProbPct != null
              ? ` · Ö4,5 ${String(goals.over45ProbPct).replace(".", ",")}%`
              : ""}
            {!football && goals.over55ProbPct != null
              ? ` · Ö5,5 ${String(goals.over55ProbPct).replace(".", ",")}%`
              : ""}
          </span>
        ) : (
          <span>{goals.note || "målanalys saknas"}</span>
        )}
      </div>
      {(goals.homeNeedNote || goals.awayNeedNote) && (
        <div className="goal-need">
          {[goals.homeNeedNote, goals.awayNeedNote]
            .filter(Boolean)
            .join(" · ")}
        </div>
      )}
    </div>
  );
}

function RivalryPill({ level, note }: { level: string; note: string }) {
  if (level === "none") return null;
  return (
    <span
      className={`ctx-pill ${level === "likely" ? "rest-likely" : "rest-possible"}`}
      title={note}
    >
      {level === "likely" ? "derby/bråk" : "möjlig rivalitet"}
    </span>
  );
}

function RedCardPill({
  level,
  note,
  probabilityPct,
}: {
  level: string;
  note: string;
  probabilityPct: number | null;
}) {
  if (level === "low") return null;
  return (
    <span
      className={`ctx-pill ${level === "high" ? "rest-likely" : "rest-possible"}`}
      title={note}
    >
      rött kort {level === "high" ? "hög" : "medel"}
      {probabilityPct != null ? ` · ${probabilityPct}%` : ""}
    </span>
  );
}

function outcomeClass(outcome?: OddsetTrackedTip["outcome"]): string {
  if (outcome === "won") return "oddset-card oddset-won";
  if (outcome === "lost") return "oddset-card oddset-lost";
  if (outcome === "live") return "oddset-card oddset-live";
  return "oddset-card";
}

/** Startad men ej avgjord → live (orange) tills grönt/rött. */
function effectiveOddsetOutcome(
  tip: Pick<OddsetTrackedTip, "outcome" | "kickoff"> | null | undefined,
  kickoffFallback?: string
): OddsetTrackedTip["outcome"] | undefined {
  if (!tip && !kickoffFallback) return undefined;
  const outcome = tip?.outcome;
  if (outcome === "won" || outcome === "lost" || outcome === "live") {
    return outcome;
  }
  const kick = Date.parse(tip?.kickoff || kickoffFallback || "");
  if (Number.isFinite(kick) && Date.now() >= kick + 60 * 1000) {
    return "live";
  }
  return outcome || "pending";
}

/** Avgjord tipp ska bara synas under Resultat, inte bland öppna Oddset-tips. */
function isOddsetTipSettled(
  c: { kickoff: string },
  tracked?: OddsetTrackedTip | null
): boolean {
  const o = effectiveOddsetOutcome(tracked, c.kickoff);
  return o === "won" || o === "lost";
}

function filterOpenOddsetTips(
  list: OddsetCandidate[],
  trackedByKey: Map<string, OddsetTrackedTip>
): OddsetCandidate[] {
  return list.filter(
    (c) => !isOddsetTipSettled(c, trackedByKey.get(oddsetTrackKey(c)))
  );
}

function OddsetPickCard({
  c,
  index,
  tracked,
}: {
  c: OddsetCandidate | OddsetTrackedTip;
  index: number;
  tracked?: OddsetTrackedTip;
}) {
  const outcome = effectiveOddsetOutcome(tracked, c.kickoff);
  const resultNote =
    tracked?.resultNote ||
    (outcome === "live" ? "Pågår · väntar på slutsignal…" : undefined);
  const is1x2 = c.market === "1x2";
  const isRedCard = c.market === "red_card";
  const isYellowCards = c.market === "yellow_cards";
  const isCorners = c.market === "corners";
  const isFhGoals = c.market === "fh_goals";
  const isFhRed = c.market === "fh_red_card";
  const isFhYellow = c.market === "fh_yellow_cards";
  const isFhCorners = c.market === "fh_corners";
  const isCards =
    isRedCard ||
    isYellowCards ||
    isCorners ||
    isFhGoals ||
    isFhRed ||
    isFhYellow ||
    isFhCorners;
  const isHockey = c.sport === "hockey";
  const cover = c.pickCover?.length
    ? c.pickCover
    : is1x2 && c.pick1x2
      ? [c.pick1x2]
      : [];
  const pickLabel = is1x2
    ? `${isHockey ? "Hockey · " : ""}1X2 · ${
        cover.length ? cover.join("") : c.pick1x2 || "?"
      }`
    : isRedCard
      ? "Rött kort · Ja"
      : isYellowCards
        ? `Antal kort · Över ${String(c.line ?? "?").replace(".", ",")}`
        : isCorners
          ? `Antal hörnor · Över ${String(c.line ?? "?").replace(".", ",")}`
          : isFhGoals
            ? `1H mål · Över ${String(c.line ?? "?").replace(".", ",")}`
            : isFhRed
              ? "1H rött kort · Ja"
              : isFhYellow
                ? `1H antal kort · Över ${String(c.line ?? "?").replace(".", ",")}`
                : isFhCorners
                  ? `1H hörnor · Över ${String(c.line ?? "?").replace(".", ",")}`
                  : "Över 1,5 mål";
  const oddsObj = {
    one: c.homeOdds ?? null,
    x: c.drawOdds ?? null,
    two: c.awayOdds ?? null,
  };
  return (
    <article className={`match-card ${outcomeClass(outcome)}`}>
      <div className="match-card-top">
        <span className="match-num">{index}</span>
        <div>
          <strong>
            {c.home} – {c.away}
          </strong>
          <div className="reason">
            {fmtTime(c.kickoff)} · {c.league}
            {c.country ? ` · ${c.country}` : ""}
            {isHockey
              ? c.poolShare
                ? " · Hockey 9 · 1X2-Tipset"
                : " · ishockey · Powerplay-analys"
              : ""}
          </div>
        </div>
        <div className="pick-cells">
          {outcome === "won" || outcome === "lost" ? (
            <span
              className={`oddset-result-badge ${
                outcome === "won" ? "won" : "lost"
              }`}
            >
              {outcome === "won" ? "Rätt" : "Fel"}
            </span>
          ) : outcome === "live" ? (
            <span className="oddset-result-badge live">Live</span>
          ) : is1x2 ? (
            cover.length > 0 ? (
              (["1", "X", "2"] as const).map((o) => (
                <span
                  key={o}
                  className={`pick-cell${cover.includes(o) ? " on" : ""}`}
                >
                  {o}
                </span>
              ))
            ) : (
              <span className="pick-cell on">{c.pick1x2}</span>
            )
          ) : isRedCard || isFhRed ? (
            <span className="pick-cell on">Ja</span>
          ) : isYellowCards ||
            isCorners ||
            isFhGoals ||
            isFhYellow ||
            isFhCorners ? (
            <span className="pick-cell on">
              Ö{String(c.line ?? "").replace(".", ",")}
            </span>
          ) : (
            <span className="pick-cell on">{c.over25ProbPct.toFixed(0)}%</span>
          )}
        </div>
      </div>
      {resultNote && (
        <div className="oddset-result-note">{resultNote}</div>
      )}
      {isHockey && c.poolShare ? (
        <div className="reason" style={{ marginTop: "0.25rem" }}>
          Folk {c.poolShare.one}-{c.poolShare.x}-{c.poolShare.two}
        </div>
      ) : null}
      <div className="oddset-pick-line">
        <span
          className={`ctx-pill ${
            is1x2
              ? "value-admin high"
              : isCards
                ? "rest-likely"
                : "table-comfortable"
          }`}
        >
          {pickLabel}
        </span>
        <span className="odds">
          Odds {fmtOdds(c.odds)}
          {!is1x2 && !isCards && (
            <>
              {" "}
              · xG≈
              {c.expectedGoals != null
                ? c.expectedGoals.toFixed(2).replace(".", ",")
                : "–"}
            </>
          )}
          {(is1x2 || isCards) && <> · konf. {c.over25ProbPct.toFixed(0)}%</>}
        </span>
      </div>
      {isHockey && c.valueOdds ? (
        <Odds1x2Marked odds={oddsObj} valueOdds={c.valueOdds} />
      ) : null}
      {isHockey && c.goals ? (
        <GoalBlock goals={c.goals} />
      ) : c.equalizer ? (
        <EqualizerBlock equalizer={c.equalizer} />
      ) : null}
      {isHockey && (
        <div className="match-card-meta">
          {c.homeFatigue && (
            <Fatigue level={c.homeFatigue.level} label={c.home} />
          )}
          {c.awayFatigue && (
            <Fatigue level={c.awayFatigue.level} label={c.away} />
          )}
          {c.homeTable && (
            <TablePill
              comfort={c.homeTable.comfort}
              note={c.homeTable.note}
              label={c.home}
            />
          )}
          {c.awayTable && (
            <TablePill
              comfort={c.awayTable.comfort}
              note={c.awayTable.note}
              label={c.away}
            />
          )}
          {c.homeRest && (
            <RestPill
              level={c.homeRest.level}
              note={c.homeRest.note}
              label={c.home}
            />
          )}
          {c.awayRest && (
            <RestPill
              level={c.awayRest.level}
              note={c.awayRest.note}
              label={c.away}
            />
          )}
          <ValueOddsPill valueOdds={c.valueOdds} />
        </div>
      )}
      {isHockey && c.valueOdds ? <OverOddsExplain valueOdds={c.valueOdds} /> : null}
      <div className="match-card-meta">
        {is1x2 ? (
          <>
            <span className="odds">1 {fmtOdds(c.homeOdds ?? null)}</span>
            <span className="odds">X {fmtOdds(c.drawOdds ?? null)}</span>
            <span className="odds">2 {fmtOdds(c.awayOdds ?? null)}</span>
          </>
        ) : isRedCard ? (
          <>
            <span className="odds">Ja {fmtOdds(c.odds)}</span>
            <span className="odds">
              Linje kort{" "}
              {c.redCard.totalCardsLine != null
                ? String(c.redCard.totalCardsLine).replace(".", ",")
                : "–"}
            </span>
          </>
        ) : isYellowCards ? (
          <>
            <span className="odds">
              Ö{String(c.line ?? "").replace(".", ",")} {fmtOdds(c.odds)}
            </span>
            <span className="odds">
              Rött{" "}
              {c.redCard.probabilityPct != null
                ? `${c.redCard.probabilityPct}%`
                : "–"}
            </span>
          </>
        ) : (
          <>
            <span className="odds">Ö2,5 {fmtOdds(c.odds25)}</span>
            <span className="odds">Ö3,5 {fmtOdds(c.odds35)}</span>
          </>
        )}
      </div>
      <div className="match-card-flags">
        <RivalryPill level={c.rivalry.level} note={c.rivalry.note} />
        <RedCardPill
          level={c.redCard.level}
          note={c.redCard.note}
          probabilityPct={c.redCard.probabilityPct}
        />
        {c.equalizer && (
          <span
            className={`ctx-pill eq-pill eq-${c.equalizer.level}`}
            title={c.equalizer.headline}
          >
            utjämnarpress{" "}
            {c.equalizer.level === "strong"
              ? "stark"
              : c.equalizer.level === "medium"
                ? "medel"
                : "svag"}
          </span>
        )}
      </div>
      <div className="reason">{c.reason}</div>
      {"learningNotes" in c &&
        Array.isArray(c.learningNotes) &&
        c.learningNotes.length > 0 && (
          <div className="learning-note">{c.learningNotes.join(" · ")}</div>
        )}
      <a
        className="oddset-link"
        href={c.url}
        target="_blank"
        rel="noreferrer"
      >
        Öppna på Oddset
      </a>
    </article>
  );
}

function HistoryGameCard({
  game,
  picks,
  collapsible = false,
}: {
  game: TipHistoryResponse["games"][number];
  picks: TipHistoryResponse["picks"];
  /** Powerplay/Topptipset: hopfälld ruta som öppnas vid klick. */
  collapsible?: boolean;
}) {
  const [open, setOpen] = useState(!collapsible);
  const systemResult = game.systemResult || "pending";
  const waiting = game.pending + game.live;
  const scoreLabel = `${game.won} rätt / ${game.lost} fel${
    waiting > 0 ? ` · ${waiting} väntar` : ""
  }`;

  return (
    <section
      className={`panel history-game system-${systemResult}${
        collapsible ? " history-game-collapsible" : ""
      }${collapsible && open ? " is-open" : ""}${
        collapsible && !open ? " is-collapsed" : ""
      }`}
    >
      {collapsible ? (
        <button
          type="button"
          className="history-game-toggle"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="history-game-toggle-main">
            <span className="history-game-toggle-title">{game.label}</span>
            <span className="history-score">{scoreLabel}</span>
          </span>
          <span className="history-game-toggle-meta">
            {game.costKr != null && (
              <span className="history-cost-pill">{game.costKr} kr</span>
            )}
            {systemResult === "won" && (
              <span className="oddset-result-badge won">System grönt</span>
            )}
            {systemResult === "won" && game.payoutLabel && (
              <span className="history-payout-pill" title="Officiell utdelning">
                Utdelning {game.payoutLabel}
              </span>
            )}
            {systemResult === "lost" && (
              <span className="oddset-result-badge lost">System rött</span>
            )}
            {systemResult === "pending" && waiting > 0 && (
              <span className="oddset-result-badge live">Pågår</span>
            )}
            <span className="history-game-chevron" aria-hidden="true">
              {open ? "▾" : "▸"}
            </span>
          </span>
        </button>
      ) : (
        <h3>
          {game.label}{" "}
          <span className="history-score">{scoreLabel}</span>
          {game.costKr != null && (
            <span className="history-cost-pill">{game.costKr} kr</span>
          )}
          {systemResult === "won" && (
            <span className="oddset-result-badge won">System grönt</span>
          )}
          {systemResult === "won" && game.payoutLabel && (
            <span className="history-payout-pill" title="Officiell utdelning">
              Utdelning {game.payoutLabel}
            </span>
          )}
          {systemResult === "lost" && (
            <span className="oddset-result-badge lost">System rött</span>
          )}
        </h3>
      )}

      {open && (
      <ul className="history-pick-list">
        {[...picks]
          .sort((a, b) => {
            const ak = a.kickoff ? Date.parse(a.kickoff) : 0;
            const bk = b.kickoff ? Date.parse(b.kickoff) : 0;
            return ak - bk || (a.eventNumber ?? 0) - (b.eventNumber ?? 0);
          })
          .map((p) => {
            const result1x2 =
              p.market === "1x2" ? outcomeFromActual(p.actual) : null;
            // Rätt/fel utifrån tipset mot slutsignal – inte bara sparad status
            // (1X mot 2 ska alltid bli Fel även om status felaktigt sagt Rätt).
            let displayStatus: HistoryPick["status"] =
              p.market === "1x2" && result1x2
                ? p.pick.includes(result1x2)
                  ? "won"
                  : "lost"
                : p.status;
            // Startad men ej avgjord → orange live
            if (
              displayStatus === "pending" &&
              p.kickoff &&
              Date.now() >= Date.parse(p.kickoff) + 60 * 1000
            ) {
              displayStatus = "live";
            }
            return (
          <li key={p.id} className={`history-pick ${displayStatus}`}>
            <div>
              <strong>
                {p.eventNumber != null ? `${p.eventNumber}. ` : ""}
                {p.description}
              </strong>
              {p.kickoff && (
                <div className="history-pick-date">
                  {p.product === "oddset" || p.product === "hockey_1x2"
                    ? `${fmtHistoryDate(p.kickoff)} · ${fmtClock(p.kickoff)}`
                    : fmtTime(p.kickoff)}
                </div>
              )}
              <div className="history-1x2-marks" aria-label="Tips">
                {p.market === "1x2"
                  ? (["1", "X", "2"] as const).map((o) => (
                      <span
                        key={o}
                        className={`history-mark ${
                          p.pick.includes(o) || result1x2 === o ? "on" : ""
                        } ${
                          result1x2 === o
                            ? p.pick.includes(o)
                              ? "hit"
                              : "miss"
                            : displayStatus === "lost" && p.pick.includes(o)
                              ? "miss"
                              : ""
                        }`}
                      >
                        {o}
                      </span>
                    ))
                  : null}
                {(p.market === "over_1_5" || p.market === "over_2_5") && (
                  <span
                    className={`history-mark on ${
                      displayStatus === "won"
                        ? "hit"
                        : displayStatus === "lost"
                          ? "miss"
                          : ""
                    }`}
                  >
                    {p.market === "over_2_5" ? "Ö2,5" : "Ö1,5"}
                  </span>
                )}
                {p.market === "red_card" && (
                  <span
                    className={`history-mark on ${
                      displayStatus === "won"
                        ? "hit"
                        : displayStatus === "lost"
                          ? "miss"
                          : ""
                    }`}
                  >
                    Rött Ja
                  </span>
                )}
                {p.market === "yellow_cards" && (
                  <span
                    className={`history-mark on ${
                      displayStatus === "won"
                        ? "hit"
                        : displayStatus === "lost"
                          ? "miss"
                          : ""
                    }`}
                  >
                    Kort Ö
                  </span>
                )}
                {p.market === "corners" && (
                  <span
                    className={`history-mark on ${
                      displayStatus === "won"
                        ? "hit"
                        : displayStatus === "lost"
                          ? "miss"
                          : ""
                    }`}
                  >
                    Hörnor Ö
                  </span>
                )}
                {p.market === "fh_goals" && (
                  <span
                    className={`history-mark on ${
                      displayStatus === "won"
                        ? "hit"
                        : displayStatus === "lost"
                          ? "miss"
                          : ""
                    }`}
                  >
                    1H mål
                  </span>
                )}
                {p.market === "fh_red_card" && (
                  <span
                    className={`history-mark on ${
                      displayStatus === "won"
                        ? "hit"
                        : displayStatus === "lost"
                          ? "miss"
                          : ""
                    }`}
                  >
                    1H rött
                  </span>
                )}
                {p.market === "fh_yellow_cards" && (
                  <span
                    className={`history-mark on ${
                      displayStatus === "won"
                        ? "hit"
                        : displayStatus === "lost"
                          ? "miss"
                          : ""
                    }`}
                  >
                    1H kort
                  </span>
                )}
                {p.market === "fh_corners" && (
                  <span
                    className={`history-mark on ${
                      displayStatus === "won"
                        ? "hit"
                        : displayStatus === "lost"
                          ? "miss"
                          : ""
                    }`}
                  >
                    1H hörnor
                  </span>
                )}
                {p.market === "mal" && (
                  <span
                    className={`history-mark on ${
                      displayStatus === "won"
                        ? "hit"
                        : displayStatus === "lost"
                          ? "miss"
                          : ""
                    }`}
                  >
                    M
                  </span>
                )}
                {(p.market === "atg_win" || p.market === "atg_twin") &&
                  p.pick.map((n) => (
                    <span
                      key={n}
                      className={`history-mark on ${
                        displayStatus === "won"
                          ? "hit"
                          : displayStatus === "lost"
                            ? "miss"
                            : ""
                      }`}
                    >
                      #{n}
                    </span>
                  ))}
              </div>
              <div className="reason">
                Tipset:{" "}
                {p.market === "over_1_5" || p.market === "over_2_5"
                  ? p.market === "over_2_5"
                    ? "Över 2,5"
                    : "Över 1,5"
                  : p.market === "red_card"
                    ? "Rött kort Ja"
                    : p.market === "yellow_cards"
                      ? "Antal gula kort Över"
                      : p.market === "corners"
                        ? "Antal hörnor Över"
                        : p.market === "fh_goals"
                          ? "1H mål Över"
                          : p.market === "fh_red_card"
                            ? "1H rött kort Ja"
                            : p.market === "fh_yellow_cards"
                              ? "1H antal kort Över"
                              : p.market === "fh_corners"
                                ? "1H hörnor Över"
                      : p.market === "mal"
                    ? "Målmatch"
                    : p.market === "atg_win"
                      ? `${p.product === "v64" ? "V64" : "V75"}-${p.eventNumber}: ${p.pick.join(",")}`
                      : p.market === "atg_twin"
                        ? `Tvilling L${p.eventNumber}: ${p.pick.join(",")}`
                      : p.pick.join("")}
                {p.actual
                  ? ` · resultat ${p.actual}${
                      result1x2 ? ` (1X2 ${result1x2})` : ""
                    }`
                  : ""}
              </div>
              {p.resultNote && (
                <div className="oddset-result-note">{p.resultNote}</div>
              )}
            </div>
            <span
              className={`oddset-result-badge ${
                displayStatus === "won"
                  ? "won"
                  : displayStatus === "lost"
                    ? "lost"
                    : displayStatus === "live"
                      ? "live"
                      : ""
              }`}
            >
              {displayStatus === "won"
                ? "Rätt"
                : displayStatus === "lost"
                  ? "Fel"
                  : displayStatus === "live"
                    ? "Live"
                    : "Väntar"}
            </span>
          </li>
            );
          })}
      </ul>
      )}
    </section>
  );
}

function HistoryView({
  history,
  seedPicks,
  initialLibrary,
  loading,
  onClose,
  onRefresh,
  onOpenProduct,
}: {
  history: TipHistoryResponse | null;
  /** Tips från aktuell tippvy (t.ex. Powerplay #4826) – alltid med i biblioteket. */
  seedPicks?: HistoryPick[];
  initialLibrary?: HistoryProduct | null;
  loading: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onOpenProduct?: (product: ProductKind) => void;
}) {
  const [library, setLibrary] = useState<HistoryProduct | null>(
    initialLibrary ?? null
  );

  const displayHistory = useMemo(() => {
    const seeded = seedPicks || [];
    if (!history && !seeded.length) return null;
    if (!seeded.length) return history;
    const merged = mergeHistoryPickLists(history?.picks || [], seeded);
    return buildHistoryViewModel(merged, history?.games);
  }, [history, seedPicks]);

  const libraryMeta = HISTORY_PRODUCT_COLUMNS.find((c) => c.id === library);
  const libraryGames = useMemo(() => {
    if (!displayHistory || !library) return [];
    return displayHistory.games
      .filter((g) => g.product === library)
      .sort((a, b) => {
        if (library === "powerplay" || library === "topptipset") {
          // Spelas-nu / ofärdiga 192 kr-omgångar först (t.ex. #4826)
          const aLive = a.pending + a.live > 0 ? 1 : 0;
          const bLive = b.pending + b.live > 0 ? 1 : 0;
          if (aLive !== bLive) return bLive - aLive;
          if (a.costKr === 192 && b.costKr !== 192) return -1;
          if (b.costKr === 192 && a.costKr !== 192) return 1;
          // Högre omgångsnummer (= nyare) först bland 192
          const aNum = Number(String(a.gameKey).split(":")[1] || 0);
          const bNum = Number(String(b.gameKey).split(":")[1] || 0);
          if (aNum !== bNum) return bNum - aNum;
        }
        return Date.parse(b.tippedAt) - Date.parse(a.tippedAt);
      });
  }, [displayHistory, library]);

  const libraryStats = useMemo(() => {
    if (!displayHistory || !library) return null;
    const picks = displayHistory.picks.filter((p) => p.product === library);
    const won = picks.filter((p) => p.status === "won").length;
    const lost = picks.filter((p) => p.status === "lost").length;
    const pending = picks.filter(
      (p) => p.status === "pending" || p.status === "live"
    ).length;
    return { won, lost, pending, games: libraryGames.length };
  }, [displayHistory, library, libraryGames.length]);

  return (
    <div className="history-overlay" role="dialog" aria-modal="true">
      <div className="history-panel history-panel-wide rise">
        <div className="history-panel-top">
          <h2>
            {libraryMeta
              ? `${libraryMeta.label} · resultat`
              : "Resultat · bibliotek"}
          </h2>
          <div className="history-actions">
            {library && (
              <button
                type="button"
                className="history-btn ghost"
                onClick={() => setLibrary(null)}
              >
                Alla bibliotek
              </button>
            )}
            <button
              type="button"
              className="history-btn ghost"
              onClick={onRefresh}
            >
              Uppdatera
            </button>
            <button type="button" className="history-btn" onClick={onClose}>
              Stäng
            </button>
          </div>
        </div>

        {!library && (
          <p className="panel-lead">
            Välj bibliotek per spelform. Resultat visar matcher{" "}
            <strong>{TIP_HISTORY_PENDING_HOURS} h bakåt</strong> (inkl. igår).
            Avgjorda tips sparas {TIP_HISTORY_SETTLED_DAYS} dagar. Kumulativ
            statistik försvinner inte. Inga framtida matcher.
          </p>
        )}

        {loading && <div className="loading">Hämtar resultat…</div>}

        {displayHistory && !loading && !library && (
          <>
            {(() => {
              const cum = totalsFromStats(loadResultStats());
              return (
                <div className="history-stats-block">
                  <h3 className="history-stats-heading">
                    Statistik totalt (sparad)
                  </h3>
                  <div className="history-totals history-totals-cumulative">
                    <div>
                      <strong>{cum.won}</strong>
                      <span>rätt</span>
                    </div>
                    <div>
                      <strong>{cum.lost}</strong>
                      <span>fel</span>
                    </div>
                    <div>
                      <strong>
                        {cum.hitPct != null ? `${cum.hitPct}%` : "–"}
                      </strong>
                      <span>träffsäkerhet</span>
                    </div>
                    <div>
                      <strong>
                        {cum.systemsWon}G/{cum.systemsLost}R
                      </strong>
                      <span>system</span>
                    </div>
                  </div>
                  <h3 className="history-stats-heading">
                    Senaste perioden ({TIP_HISTORY_SETTLED_DAYS} dagar)
                  </h3>
                </div>
              );
            })()}
            <div className="history-totals">
              <div>
                <strong>{displayHistory.totals.won}</strong>
                <span>rätt</span>
              </div>
              <div>
                <strong>{displayHistory.totals.lost}</strong>
                <span>fel</span>
              </div>
              <div>
                <strong>
                  {displayHistory.totals.pending + displayHistory.totals.live}
                </strong>
                <span>väntar</span>
              </div>
              <div>
                <strong>
                  {displayHistory.totals.settled > 0
                    ? `${Math.round(
                        (100 * displayHistory.totals.won) /
                          displayHistory.totals.settled
                      )}%`
                    : "–"}
                </strong>
                <span>träffsäkerhet</span>
              </div>
            </div>

            <div className="history-libraries" role="list">
              {HISTORY_PRODUCT_COLUMNS.map((col) => {
                const games = displayHistory.games.filter(
                  (g) => g.product === col.id
                );
                const picks = displayHistory.picks.filter(
                  (p) => p.product === col.id
                );
                const won = picks.filter((p) => p.status === "won").length;
                const lost = picks.filter((p) => p.status === "lost").length;
                const pending = picks.filter(
                  (p) => p.status === "pending" || p.status === "live"
                ).length;
                return (
                  <button
                    key={col.id}
                    type="button"
                    role="listitem"
                    className="history-library-card"
                    onClick={() => setLibrary(col.id)}
                  >
                    <span className="history-library-name">{col.label}</span>
                    <span className="history-library-meta">
                      {(() => {
                        const cumP =
                          loadResultStats().byProduct[col.id] || null;
                        const cumLabel =
                          cumP && cumP.won + cumP.lost > 0
                            ? ` · totalt ${cumP.won}R/${cumP.lost}F${
                                cumP.systemsWon + cumP.systemsLost > 0
                                  ? ` · system ${cumP.systemsWon}G/${cumP.systemsLost}R`
                                  : ""
                              }`
                            : "";
                        return `${games.length} tipp${
                          games.length === 1 ? "" : "ar"
                        }${
                          picks.length > 0
                            ? ` · ${won} rätt · ${lost} fel${
                                pending > 0 ? ` · ${pending} väntar` : ""
                              }`
                            : " · tomt"
                        }${cumLabel}`;
                      })()}
                    </span>
                    <span className="history-library-open">Öppna bibliotek →</span>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {displayHistory && !loading && library && libraryMeta && (
          <div className="history-library-view">
            <div className="history-library-toolbar">
              <p className="panel-lead">
                Bibliotek: <strong>{libraryMeta.label}</strong>
                {libraryStats
                  ? ` · ${libraryStats.games} tipp${
                      libraryStats.games === 1 ? "" : "ar"
                    } · ${libraryStats.won} rätt · ${libraryStats.lost} fel`
                  : ""}
                . Grönt = rätt, rött = fel
                {library === "powerplay" || library === "topptipset"
                  ? " · tryck på en ruta för att öppna/stänga"
                  : ""}
                .
              </p>
              {onOpenProduct && (
                <button
                  type="button"
                  className="history-btn"
                  onClick={() => {
                    onOpenProduct(
                      library === "hockey_1x2"
                        ? "hockey9"
                        : (library as ProductKind)
                    );
                    onClose();
                  }}
                >
                  Till {libraryMeta.label}
                </button>
              )}
            </div>

            {libraryGames.length === 0 ? (
              <p className="history-col-empty">
                Inga resultat i {libraryMeta.label} ännu.
                {library === "powerplay"
                  ? " Öppna Powerplay i menyn – tipset sparas automatiskt (192 kr)."
                  : library === "topptipset"
                    ? " Öppna Topptipset – 192 kr sparas i det här biblioteket."
                    : library === "hockey_1x2"
                      ? " Öppna Hockey 9 i menyn – tipset sparas här automatiskt."
                      : ""}
              </p>
            ) : (
              <div
                className={`history-library-list${
                  library === "powerplay" || library === "topptipset"
                    ? " history-library-list-compact"
                    : ""
                }`}
              >
                {libraryGames.map((g) => (
                  <HistoryGameCard
                    key={g.gameKey}
                    game={g}
                    collapsible={
                      library === "powerplay" || library === "topptipset"
                    }
                    picks={displayHistory.picks.filter(
                      (p) => p.gameKey === g.gameKey
                    )}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Hockey9View({ tip }: { tip: OddsetDayTip }) {
  /**
   * Egen 1X2-Tipset-kupongsida – likvärdig idé som Powerplay (9 matcher,
   * tipprad, folk, system) men helt annan sidlayout än PP/Oddset.
   */
  const coupon = tip.hockey9Coupon;
  const bundle = tip.hockey9Bundle;
  const matches = bundle?.matches || [];
  const systems = bundle?.systems || [];
  const [selectedSystem, setSelectedSystem] = useState(0);
  const [showSystems, setShowSystems] = useState(false);
  const system =
    systems[Math.min(selectedSystem, Math.max(0, systems.length - 1))] || null;
  const rowPrice = bundle?.rowPrice ?? coupon?.stakePerRowKr ?? 1;
  const playing =
    !!coupon &&
    Number.isFinite(Date.parse(coupon.openTo)) &&
    Date.parse(coupon.openTo) <= Date.now();
  // Tippraden är raka singlar – summeringen speglar den, inte system.
  const tipHel = matches.filter((m) => m.pick.length >= 3).length;
  const tipHalv = matches.filter((m) => m.pick.length === 2).length;

  if (!coupon || matches.length < 7) {
    return (
      <div className="rise">
        <section className="panel">
          <h2>1X2-Tipset · Hockey 9</h2>
          <p className="panel-lead">
            Ingen officiell Hockey 9-kupong just nu. Kom tillbaka när nästa
            omgång öppnat.
          </p>
        </section>
      </div>
    );
  }

  const stopClock = new Date(coupon.openTo).toLocaleString("sv-SE", {
    timeZone: "Europe/Stockholm",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div className="rise h9-page">
      <section className="h9-coupon" aria-label="1X2-Tipset Hockey 9">
        <header className="h9-coupon-head">
          <p className="h9-eyebrow">1X2-Tipset</p>
          <h2>
            Hockey <em>9</em>
          </h2>
          <div className="h9-coupon-stats">
            <div>
              <span>Uppskattad 9-rättspott</span>
              <strong>
                {coupon.estimatedJackpotKr != null
                  ? `${Math.round(coupon.estimatedJackpotKr).toLocaleString("sv-SE")} kr`
                  : "–"}
              </strong>
            </div>
            <div>
              <span>Omsättning</span>
              <strong>
                {coupon.turnoverKr != null
                  ? `${Math.round(coupon.turnoverKr).toLocaleString("sv-SE")} kr`
                  : "–"}
              </strong>
            </div>
            <div>
              <span>Spelstopp</span>
              <strong>{playing ? `Stängd · ${stopClock}` : stopClock}</strong>
            </div>
          </div>
          <p className="h9-round">
            Omgång #{coupon.roundId}
            {playing ? " · spelas nu" : " · öppen"}
          </p>
        </header>

        <div className="h9-tiprad" aria-label="Rak tipprad">
          <strong>Tipprad</strong>
          <ol>
            {matches.map((m) => (
              <li key={m.eventNumber}>
                <span>{m.eventNumber}</span>
                <b>{m.pick[0] || "–"}</b>
              </li>
            ))}
          </ol>
        </div>

        <ol className="h9-matches">
          {matches.map((m) => {
            const folkPct = (o: Outcome) =>
              o === "1"
                ? m.svenskaFolket.one
                : o === "X"
                  ? m.svenskaFolket.x
                  : m.svenskaFolket.two;
            return (
              <li key={m.eventNumber} className="h9-match">
                <em className="h9-num">{m.eventNumber}</em>
                <div className="h9-teams">
                  <strong>
                    {m.home.name} – {m.away.name}
                  </strong>
                  <time dateTime={m.matchStart}>{fmtTime(m.matchStart)}</time>
                </div>
                <div className="h9-1x2" aria-label="1 X 2 med radfördelning">
                  {(["1", "X", "2"] as Outcome[]).map((o) => (
                    <div key={o} className="h9-1x2-col">
                      <div
                        className={`h9-sign ${m.pick.includes(o) ? "on" : ""}`}
                      >
                        {o}
                      </div>
                      <em>{folkPct(o)}%</em>
                    </div>
                  ))}
                </div>
              </li>
            );
          })}
        </ol>

        <footer className="h9-summering">
          <div>
            <span>Helgarderingar</span>
            <strong>{tipHel}</strong>
          </div>
          <div>
            <span>Halvgarderingar</span>
            <strong>{tipHalv}</strong>
          </div>
          <div>
            <span>Radpris</span>
            <strong>{String(rowPrice).replace(".", ",")} kr</strong>
          </div>
        </footer>
      </section>

      <section className="panel">
        <h3 style={{ marginTop: 0 }}>Matchanalys · samma lager som Powerplay</h3>
        <p className="panel-lead">
          Tabell, belastning, vila, multi-book/överodds och målanalys per
          kupongmatch. Folkstreck kommer från 1X2-Tipset.
        </p>
        <div className="match-grid">
          {matches.map((m) => (
            <article className="match-card" key={`h9-a-${m.eventNumber}`}>
              <div className="match-card-top">
                <strong>
                  {m.eventNumber}. {m.home.name} – {m.away.name}
                </strong>
                <div className="pick-row" aria-label="Tipp">
                  {(["1", "X", "2"] as Outcome[]).map((o) => (
                    <span
                      key={o}
                      className={`pick-cell ${m.pick.includes(o) ? "on" : ""}`}
                    >
                      {o}
                    </span>
                  ))}
                </div>
              </div>
              <div className="match-card-meta">
                <span className="odds">
                  Odds{" "}
                  <Odds1x2Marked odds={m.odds} valueOdds={m.valueOdds} />
                </span>
                <span className="odds">
                  Folk {m.svenskaFolket.one}-{m.svenskaFolket.x}-
                  {m.svenskaFolket.two}
                </span>
                <span className="odds">
                  {fmtTime(m.matchStart)} · {m.league}
                </span>
              </div>
              {m.goals && <GoalBlock goals={m.goals} />}
              <div className="match-card-flags">
                <Fatigue level={m.homeFatigue.level} label={m.home.name} />
                <Fatigue level={m.awayFatigue.level} label={m.away.name} />
                <TablePill
                  comfort={m.homeTable.comfort}
                  note={m.homeTable.note}
                  label={m.home.name}
                />
                <TablePill
                  comfort={m.awayTable.comfort}
                  note={m.awayTable.note}
                  label={m.away.name}
                />
                <RestPill
                  level={m.homeRest.level}
                  note={m.homeRest.note}
                  label={m.home.name}
                />
                <RestPill
                  level={m.awayRest.level}
                  note={m.awayRest.note}
                  label={m.away.name}
                />
                <ValueOddsPill valueOdds={m.valueOdds} />
                {m.goals?.equalizer && (
                  <span
                    className={`ctx-pill eq-pill eq-${m.goals.equalizer.level}`}
                    title={m.goals.equalizer.headline}
                  >
                    utjämnarpress{" "}
                    {m.goals.equalizer.level === "strong"
                      ? "stark"
                      : m.goals.equalizer.level === "medium"
                        ? "medel"
                        : "svag"}
                  </span>
                )}
                {m.goals && (
                  <>
                    <GoalNeedPill
                      need={m.goals.homeAttackNeed}
                      note={m.goals.homeNeedNote}
                      label={m.home.name}
                    />
                    <GoalNeedPill
                      need={m.goals.awayAttackNeed}
                      note={m.goals.awayNeedNote}
                      label={m.away.name}
                    />
                  </>
                )}
              </div>
              <OverOddsExplain valueOdds={m.valueOdds} />
              <div className="reason">{m.pickReason}</div>
            </article>
          ))}
        </div>
        {(bundle?.expertTips?.length || bundle?.expertTipAlerts?.length) ? (
          <div className="h9-expert-tips" style={{ marginTop: "0.85rem" }}>
            <h3 style={{ fontSize: "1.02rem", margin: "0 0 0.35rem" }}>
              Öppna tippsajter · konsensus
            </h3>
            <p className="panel-lead" style={{ marginTop: 0 }}>
              Samma hockeykällor som Powerplay (Hurbra, RekatOchKlart, Expressen,
              Betii, Speltipssidan, HockeyNews). När minst två källor pekar samma
              tecken vägs det in som starkare enkel.
            </p>
            {(bundle?.expertTips?.length ?? 0) > 0 ? (
              <ul className="alert-list expert-tips">
                {bundle!.expertTips!.map((t) => (
                  <li key={`${t.eventNumber}-${t.kind}-${t.outcome}`}>
                    <strong>
                      {t.kind === "spik"
                        ? "Spik"
                        : t.kind === "fade"
                          ? "Varning"
                          : t.kind === "open"
                            ? "Öppet kort"
                            : "Gardering"}
                      {t.kind !== "open" ? ` ${t.outcome}` : ""}
                    </strong>{" "}
                    · match {t.eventNumber} {t.description}
                    {t.voteCount > 1
                      ? ` · ${t.voteCount} källor (${t.sources.join(", ")})`
                      : ` · ${t.sources.join(", ")}`}
                    {t.kind === "open" ? ` · ${t.note}` : ""}
                  </li>
                ))}
              </ul>
            ) : (
              <ul className="alert-list expert-tips">
                {(bundle?.expertTipAlerts || []).slice(0, 4).map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
        <ul className="alert-list table-alerts" style={{ marginTop: "0.75rem" }}>
          {(tip.hockeyAlerts?.fatigueAlerts || []).slice(0, 6).map((a) => (
            <li key={a}>{a}</li>
          ))}
          {(tip.hockeyAlerts?.tableAlerts || []).slice(0, 4).map((a) => (
            <li key={`t-${a}`}>{a}</li>
          ))}
          {(tip.hockeyAlerts?.valueAlerts || []).slice(0, 6).map((a) => (
            <li key={`v-${a}`}>{a}</li>
          ))}
          {(tip.hockeyAlerts?.goalAlerts || []).slice(0, 4).map((a) => (
            <li key={`g-${a}`}>{a}</li>
          ))}
        </ul>
      </section>

      <section className="panel">
        <button
          type="button"
          className="h9-systems-toggle"
          onClick={() => setShowSystems((v) => !v)}
        >
          {showSystems ? "Dölj" : "Visa"} system 108–720 kr
        </button>
        {showSystems && (
          <>
            <p className="panel-lead">
              System på samma Hockey 9-kupong. 108 kr = säkerhetssystem.
            </p>
            {systems.length > 0 ? (
              <>
                <div className="system-switch">
                  {systems.map((s, i) => (
                    <button
                      key={s.name}
                      type="button"
                      className={`system-btn ${selectedSystem === i ? "active" : ""}`}
                      onClick={() => setSelectedSystem(i)}
                    >
                      {String(s.costKr).replace(".", ",")} kr
                      {s.estimatedWinPct != null
                        ? ` · ~${String(s.estimatedWinPct).replace(".", ",")}%`
                        : ""}
                    </button>
                  ))}
                </div>
                {system && (
                  <CouponView
                    system={system}
                    product="hockey9"
                    rowPrice={rowPrice}
                  />
                )}
              </>
            ) : (
              <p className="panel-lead">Inga system just nu.</p>
            )}
          </>
        )}
      </section>
    </div>
  );
}

/** Oddset-tips i avsparksordning (tidigast först). */
function sortOddsetByKickoff<T extends { kickoff: string; score?: number }>(
  list: T[]
): T[] {
  return [...list].sort(
    (a, b) =>
      Date.parse(a.kickoff) - Date.parse(b.kickoff) ||
      (b.score ?? 0) - (a.score ?? 0)
  );
}

type OddsetTipMatchRow = {
  eventId: number;
  home: string;
  away: string;
  league: string;
  country: string;
  kickoff: string;
  url: string;
  tips: OddsetCandidate[];
  assessment: OddsetMatchAssessment | null;
};

function normalizeOddsetTeam(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(fc|cf|ac|as|ssc|ud|cd|afc|sc)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function oddsetSameFixture(
  aHome: string,
  aAway: string,
  bHome: string,
  bAway: string
): boolean {
  const ah = normalizeOddsetTeam(aHome);
  const aa = normalizeOddsetTeam(aAway);
  const bh = normalizeOddsetTeam(bHome);
  const ba = normalizeOddsetTeam(bAway);
  if (!ah || !aa || !bh || !ba) return false;
  const homeHit =
    ah === bh || ah.includes(bh) || bh.includes(ah) || ah.split(" ")[0] === bh.split(" ")[0];
  const awayHit =
    aa === ba || aa.includes(ba) || ba.includes(aa) || aa.split(" ")[0] === ba.split(" ")[0];
  return homeHit && awayHit;
}

function oddsetTipMarketLabel(c: OddsetCandidate | OddsetTrackedTip): string {
  if (c.market === "over_1_5" || c.market === "over_2_5") return "Över 1,5 mål";
  if (c.market === "1x2") return `1X2 · ${c.pick1x2 || "?"}`;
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

function oddsetFootballTipCandidates(tip: OddsetDayTip): {
  tips: OddsetCandidate[];
  trackedByKey: Map<string, OddsetTrackedTip>;
} {
  const tracked = (tip.tracked || []).filter((t) => t.sport !== "hockey");
  const trackedByKey = new Map(tracked.map((x) => [oddsetTrackKey(x), x]));
  // Tipplistor + kandidater + sparade tips – så sök kan informera om
  // Ö1,5 / rött / gula / hörnor / 1H som redan tippats på matchen.
  const tips = sortOddsetByKickoff([
    ...(tip.selected || []),
    ...(tip.selected1x2 || []),
    ...(tip.selectedRedCard || []),
    ...(tip.selectedYellowCards || []),
    ...(tip.selectedCorners || []),
    ...(tip.selectedFhGoals || []),
    ...(tip.selectedFhRedCard || []),
    ...(tip.selectedFhYellowCards || []),
    ...(tip.selectedFhCorners || []),
    ...(tip.candidates || []),
    ...(tip.candidates1x2 || []),
    ...(tip.candidatesRedCard || []),
    ...(tip.candidatesYellowCards || []),
    ...(tip.candidatesCorners || []),
    ...(tip.candidatesFhGoals || []),
    ...(tip.candidatesFhRedCard || []),
    ...(tip.candidatesFhYellowCards || []),
    ...(tip.candidatesFhCorners || []),
    ...tracked,
  ]);
  const seen = new Set<string>();
  const deduped: OddsetCandidate[] = [];
  for (const c of tips) {
    if (c.sport === "hockey") continue;
    const key = oddsetTrackKey(c);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(c);
  }
  return { tips: deduped, trackedByKey };
}

function collectTipsForOddsetMatch(
  eventId: number,
  home: string,
  away: string,
  tipCandidates: OddsetCandidate[]
): OddsetCandidate[] {
  const byId = tipCandidates.filter((c) => c.eventId === eventId);
  const byName = tipCandidates.filter(
    (c) =>
      c.eventId !== eventId &&
      oddsetSameFixture(c.home, c.away, home, away)
  );
  const merged = [...byId, ...byName];
  const seen = new Set<string>();
  const out: OddsetCandidate[] = [];
  for (const c of merged) {
    const key = `${c.market}:${c.line ?? ""}:${c.pick1x2 ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}

function OddsetTopSearch({ tip }: { tip: OddsetDayTip }) {
  const { tips, trackedByKey } = useMemo(
    () => oddsetFootballTipCandidates(tip),
    [tip]
  );
  return (
    <OddsetMatchSearch
      tip={tip}
      tipCandidates={tips}
      trackedByKey={trackedByKey}
    />
  );
}

function OddsetMatchSearch({
  tip,
  tipCandidates,
  trackedByKey,
}: {
  tip: OddsetDayTip;
  tipCandidates: OddsetCandidate[];
  trackedByKey: Map<string, OddsetTrackedTip>;
}) {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [liveAssessments, setLiveAssessments] = useState<
    OddsetMatchAssessment[]
  >([]);
  const [liveNote, setLiveNote] = useState<string | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const deferredQuery = useDeferredValue(query.trim().toLowerCase());
  const liveReq = useRef(0);

  const tipMatches = useMemo(() => {
    const byEvent = new Map<number, OddsetTipMatchRow>();
    for (const o of tip.openMatches || []) {
      byEvent.set(o.eventId, {
        eventId: o.eventId,
        home: o.home,
        away: o.away,
        league: o.league,
        country: o.country,
        kickoff: o.kickoff,
        url: o.url,
        tips: [],
        assessment: null,
      });
    }
    for (const a of tip.matchAssessments || []) {
      const cur = byEvent.get(a.eventId);
      if (cur) {
        cur.assessment = a;
        cur.home = a.home;
        cur.away = a.away;
        cur.league = a.league;
        cur.country = a.country;
        cur.kickoff = a.kickoff;
        cur.url = a.url;
      } else {
        byEvent.set(a.eventId, {
          eventId: a.eventId,
          home: a.home,
          away: a.away,
          league: a.league,
          country: a.country,
          kickoff: a.kickoff,
          url: a.url,
          tips: [],
          assessment: a,
        });
      }
    }
    for (const a of liveAssessments) {
      const cur = byEvent.get(a.eventId);
      if (cur) {
        cur.assessment = a;
        cur.home = a.home;
        cur.away = a.away;
        cur.league = a.league;
        cur.country = a.country;
        cur.kickoff = a.kickoff;
        cur.url = a.url;
      } else {
        byEvent.set(a.eventId, {
          eventId: a.eventId,
          home: a.home,
          away: a.away,
          league: a.league,
          country: a.country,
          kickoff: a.kickoff,
          url: a.url,
          tips: [],
          assessment: a,
        });
      }
    }
    // Koppla befintliga tips (Ö1,5 / rött / gula / hörnor / 1X2) via id eller lagnamn
    for (const row of byEvent.values()) {
      row.tips = collectTipsForOddsetMatch(
        row.eventId,
        row.home,
        row.away,
        tipCandidates
      );
    }
    for (const c of tipCandidates) {
      if (c.sport === "hockey") continue;
      const already = [...byEvent.values()].some(
        (row) =>
          row.eventId === c.eventId ||
          oddsetSameFixture(row.home, row.away, c.home, c.away)
      );
      if (already) continue;
      byEvent.set(c.eventId, {
        eventId: c.eventId,
        home: c.home,
        away: c.away,
        league: c.league,
        country: c.country,
        kickoff: c.kickoff,
        url: c.url,
        tips: collectTipsForOddsetMatch(
          c.eventId,
          c.home,
          c.away,
          tipCandidates
        ),
        assessment: null,
      });
    }
    const openIds = new Set((tip.openMatches || []).map((o) => o.eventId));
    const assessedIds = new Set(
      (tip.matchAssessments || []).map((a) => a.eventId)
    );
    const now = Date.now();
    return [...byEvent.values()]
      .filter(
        (m) =>
          openIds.has(m.eventId) ||
          assessedIds.has(m.eventId) ||
          Date.parse(m.kickoff) > now
      )
      .sort(
        (a, b) =>
          Date.parse(a.kickoff) - Date.parse(b.kickoff) ||
          a.home.localeCompare(b.home, "sv")
      );
  }, [tip.matchAssessments, tip.openMatches, tipCandidates, liveAssessments]);

  const filtered = useMemo(() => {
    if (!tipMatches.length || !deferredQuery) return [];
    const tokens = deferredQuery.split(/\s+/).filter(Boolean);
    return tipMatches.filter((m) => {
      const markets = m.tips
        .map((t) =>
          t.market === "over_1_5" || t.market === "over_2_5"
            ? "över 1,5 mål"
            : t.market === "1x2"
              ? "1x2"
              : t.market === "red_card"
                ? "rött kort"
                : t.market === "corners"
                  ? "hörnor antal hörnor"
                  : t.market === "fh_goals"
                    ? "1h mål första halvlek"
                    : t.market === "fh_red_card"
                      ? "1h rött kort första halvlek"
                      : t.market === "fh_yellow_cards"
                        ? "1h gula kort första halvlek"
                        : t.market === "fh_corners"
                          ? "1h hörnor första halvlek"
                          : "gula kort"
        )
        .join(" ");
      const a = m.assessment;
      const assessHay = a
        ? [
            a.goals.note,
            a.cards.note,
            a.corners.note,
            a.redCard.note,
            a.firstHalf?.note || "",
            ...(a.highlights || []),
            ...(a.tipMarkets || []),
            "mål",
            "hörnor",
            "gula",
            "rött",
            "första halvlek",
            "1h",
          ].join(" ")
        : "";
      const hay =
        `${m.home} ${m.away} ${m.league} ${m.country} ${markets} ${assessHay}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [tipMatches, deferredQuery]);

  // Live-sök mot Oddset när lokal katalog saknar träffar / för mer info
  useEffect(() => {
    const q = deferredQuery.trim();
    if (q.length < 2) {
      setLiveAssessments([]);
      setLiveNote(null);
      setLiveLoading(false);
      return;
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    const localCatalog = [
      ...(tip.openMatches || []),
      ...(tip.matchAssessments || []).map((a) => ({
        home: a.home,
        away: a.away,
        league: a.league,
        country: a.country,
        hasAssessment: true as const,
      })),
    ];
    const localHits = localCatalog.filter((m) => {
      const hay = `${m.home} ${m.away} ${m.league} ${m.country}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
    const hasAssessedLocal = (tip.matchAssessments || []).some((a) => {
      const hay =
        `${a.home} ${a.away} ${a.league} ${a.country}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
    // Alltid live-sök så Fiorentina m.fl. får färsk marknadinfo
    const id = ++liveReq.current;
    setLiveLoading(true);
    const t = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch(
            `/api/oddset/search?q=${encodeURIComponent(q)}`,
            { cache: "no-store" }
          );
          const json = (await res.json()) as {
            assessments?: OddsetMatchAssessment[];
            note?: string | null;
            error?: string;
          };
          if (liveReq.current !== id) return;
          setLiveAssessments(json.assessments || []);
          setLiveNote(
            json.assessments?.length
              ? null
              : json.note ||
                  json.error ||
                  (localHits.length
                    ? null
                    : "Ingen öppet Oddset-match hittades.")
          );
          if (!json.assessments?.length && hasAssessedLocal) {
            setLiveNote(null);
          }
        } catch {
          if (liveReq.current !== id) return;
          setLiveNote("Kunde inte hämta live-info just nu.");
        } finally {
          if (liveReq.current === id) setLiveLoading(false);
        }
      })();
    }, 350);
    return () => window.clearTimeout(t);
  }, [deferredQuery, tip.openMatches, tip.matchAssessments]);

  const selected =
    tipMatches.find((m) => m.eventId === selectedId) ||
    (filtered.length === 1 ? filtered[0] : null);

  // Hämta detaljer vid val om bedömning saknas
  useEffect(() => {
    if (!selectedId) return;
    const row = tipMatches.find((m) => m.eventId === selectedId);
    if (!row || row.assessment) return;
    let cancelled = false;
    setDetailLoading(true);
    void (async () => {
      try {
        const res = await fetch(
          `/api/oddset/search?eventId=${selectedId}`,
          { cache: "no-store" }
        );
        const json = (await res.json()) as {
          assessment?: OddsetMatchAssessment;
        };
        if (cancelled || !json.assessment) return;
        setLiveAssessments((prev) => {
          const rest = prev.filter((a) => a.eventId !== json.assessment!.eventId);
          return [...rest, json.assessment!];
        });
      } catch {
        /* behåll katalograden */
      } finally {
        if (!cancelled) setDetailLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedId, tipMatches]);

  const a = selected?.assessment;
  const catalogCount = tip.openMatches?.length || tipMatches.length;

  const has1x2 =
    a &&
    (a.matchOdds.one != null ||
      a.matchOdds.x != null ||
      a.matchOdds.two != null);
  const hasGoals =
    a &&
    (a.goals.odds15 != null ||
      a.goals.odds25 != null ||
      a.goals.odds35 != null ||
      a.goals.under15 != null ||
      a.goals.under25 != null ||
      a.goals.bttsYes != null ||
      a.goals.expectedGoals != null);
  const hasCards = a && a.cards.overLine != null;
  const hasRed = a && a.redCard.oddsYes != null;
  const hasCorners =
    a &&
    (a.corners.overLine != null ||
      a.corners.mostHome != null ||
      a.corners.mostAway != null);
  const hasFirstHalf =
    a &&
    a.firstHalf &&
    (a.firstHalf.goalsOverLine != null ||
      a.firstHalf.cardsOverLine != null ||
      a.firstHalf.cornersOverLine != null ||
      a.firstHalf.redCardOddsYes != null);

  return (
    <>
      <div className="oddset-search-sticky" role="search">
        <div className="oddset-search-sticky-inner">
          <label className="oddset-search-sticky-title" htmlFor="oddset-match-q">
            Sök matcher · bara tillgänglig info
          </label>
          <input
            id="oddset-match-q"
            type="search"
            className="oddset-search-input"
            placeholder={`Sök lag/liga bland ${catalogCount} öppna matcher – t.ex. Fiorentina…`}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedId(null);
            }}
            autoComplete="off"
          />
          {query.trim() ? (
          <ul className="oddset-search-results" role="listbox">
            {liveLoading && deferredQuery.length >= 2 ? (
              <li className="oddset-search-empty">Söker Oddset…</li>
            ) : null}
            {!liveLoading && filtered.length === 0 ? (
              <li className="oddset-search-empty">
                {deferredQuery.length >= 2
                  ? liveNote ||
                    "Ingen öppet Oddset-match hittades – prova annat lagnamn."
                  : "Skriv minst två tecken för att söka (t.ex. Fiorentina)."}
              </li>
            ) : (
              filtered.map((m) => {
                const active = selected?.eventId === m.eventId;
                const tipLabels = m.tips.length
                  ? m.tips
                      .map((t) =>
                        t.market === "over_1_5" || t.market === "over_2_5"
                          ? "Ö1,5"
                          : t.market === "1x2"
                            ? `1X2 ${t.pick1x2 || ""}`
                            : t.market === "red_card"
                              ? "Rött"
                              : t.market === "corners"
                                ? `Hörnor Ö${String(t.line ?? "?").replace(".", ",")}`
                                : `Gula Ö${String(t.line ?? "?").replace(".", ",")}`
                      )
                      .join(" · ")
                  : m.assessment
                    ? m.assessment.highlights?.[0] || "Info"
                    : "Öppen match";
                return (
                  <li key={m.eventId}>
                    <button
                      type="button"
                      className={`oddset-search-row${active ? " active" : ""}`}
                      onClick={() => setSelectedId(m.eventId)}
                    >
                      <span className="oddset-search-match">
                        {m.home} – {m.away}
                      </span>
                      <span className="oddset-search-meta">
                        {fmtTime(m.kickoff)} · {m.league || "Oddset"} ·{" "}
                        {tipLabels}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
          ) : null}
        </div>
      </div>

      {selected && (
        <article className="oddset-assessment-card panel">
          <header className="oddset-assessment-head">
            <div>
              <strong>
                {selected.home} – {selected.away}
              </strong>
              <div className="reason">
                {fmtTime(selected.kickoff)} · {selected.league}
                {selected.country ? ` · ${selected.country}` : ""}
              </div>
            </div>
            <a
              className="oddset-link"
              href={selected.url}
              target="_blank"
              rel="noreferrer"
            >
              Öppna Oddset
            </a>
          </header>

          <h3 className="oddset-search-detail-title">
            Tips på matchen (från appen)
          </h3>
          {selected.tips.length > 0 ? (
            <>
              <div className="match-card-flags" style={{ marginBottom: "0.55rem" }}>
                {selected.tips.map((c) => (
                  <span
                    key={oddsetTrackKey(c)}
                    className="ctx-pill value-admin high"
                  >
                    {oddsetTipMarketLabel(c)}
                    {c.odds > 1 ? ` @ ${fmtOdds(c.odds)}` : ""}
                  </span>
                ))}
              </div>
              <p className="panel-lead">
                Det finns redan tipp
                {selected.tips.length === 1 ? "" : "ar"} på den här matchen:
                {" "}
                {selected.tips.map(oddsetTipMarketLabel).join(" · ")}.
              </p>
              <div className="match-cards">
                {selected.tips.map((c, i) => (
                  <OddsetPickCard
                    key={oddsetTrackKey(c)}
                    c={c}
                    index={i + 1}
                    tracked={trackedByKey.get(oddsetTrackKey(c))}
                  />
                ))}
              </div>
            </>
          ) : (
            <p className="panel-lead">
              Inget tipp sparat på den här matchen just nu (Ö1,5 / rött / gula /
              hörnor / 1H / 1X2). Nedan visas bara den marknadinfo Oddset har.
            </p>
          )}

          {detailLoading && !a ? (
            <p className="panel-lead">Hämtar tillgänglig matchinfo…</p>
          ) : null}

          {a ? (
            <>
              <h3 className="oddset-search-detail-title">
                Tillgänglig info · odds &amp; marknader
              </h3>
              <p className="panel-lead">
                Visar bara marknader Oddset har just nu – saknas hörnor/kort
                visas de inte.
              </p>
              {a.highlights.length > 0 && (
                <div className="match-card-flags">
                  {a.highlights.slice(0, 6).map((h) => (
                    <span key={h} className="ctx-pill value-admin high">
                      {h}
                    </span>
                  ))}
                </div>
              )}
              <div className="oddset-assessment-grid">
                {(hasGoals ||
                  selected.tips.some(
                    (t) => t.market === "over_1_5" || t.market === "over_2_5"
                  )) && (
                  <div className="oddset-assessment-block">
                    <h3>Fler än 1,5 mål?</h3>
                    {(() => {
                      const overTip = selected.tips.find(
                        (t) =>
                          t.market === "over_1_5" || t.market === "over_2_5"
                      );
                      const pct = a.goals.over15ProbPct;
                      const lean =
                        pct == null
                          ? null
                          : pct >= 68
                            ? "Ja – stark bild för minst 2 mål"
                            : pct >= 55
                              ? "Lutning mot fler än 1,5 mål"
                              : pct >= 45
                                ? "Osäkert – kan bli 0–1 eller 2+"
                                : "Svagt stöd för Över 1,5";
                      return (
                        <>
                          {overTip ? (
                            <p className="reason">
                              <strong>Appen tippar Över 1,5</strong>
                              {overTip.odds > 1
                                ? ` @ ${fmtOdds(overTip.odds)}`
                                : ""}
                              {overTip.over25ProbPct
                                ? ` · konf. ~${overTip.over25ProbPct.toFixed(0)}%`
                                : ""}
                              {overTip.reason ? ` · ${overTip.reason}` : ""}
                            </p>
                          ) : null}
                          {lean ? (
                            <p className="reason">
                              {lean}
                              {pct != null
                                ? ` (P(≥2 mål) ≈ ${String(pct).replace(".", ",")}%)`
                                : ""}
                            </p>
                          ) : (
                            <p className="reason">
                              Bedömning utifrån odds/xG när det finns.
                            </p>
                          )}
                          {a.goals.note &&
                          a.goals.note !== "Ingen tydlig målmarknad" ? (
                            <p className="reason">{a.goals.note}</p>
                          ) : null}
                          <div className="match-card-meta">
                            {a.goals.odds15 != null && (
                              <span className="odds">
                                Ö1,5 {fmtOdds(a.goals.odds15)}
                              </span>
                            )}
                            {a.goals.under15 != null && (
                              <span className="odds">
                                U1,5 {fmtOdds(a.goals.under15)}
                              </span>
                            )}
                            {a.goals.odds25 != null && (
                              <span className="odds">
                                Ö2,5 {fmtOdds(a.goals.odds25)}
                              </span>
                            )}
                            {a.goals.under25 != null && (
                              <span className="odds">
                                U2,5 {fmtOdds(a.goals.under25)}
                              </span>
                            )}
                            {a.goals.expectedGoals != null && (
                              <span className="odds">
                                xG{" "}
                                {a.goals.expectedGoals
                                  .toFixed(2)
                                  .replace(".", ",")}
                              </span>
                            )}
                          </div>
                        </>
                      );
                    })()}
                  </div>
                )}
                {has1x2 && (
                  <div className="oddset-assessment-block">
                    <h3>1X2</h3>
                    {selected.tips.some((t) => t.market === "1x2") ? (
                      <p className="reason">
                        <strong>Appen tippar</strong>{" "}
                        {selected.tips
                          .filter((t) => t.market === "1x2")
                          .map((t) => t.pick1x2 || "?")
                          .join("/")}
                      </p>
                    ) : null}
                    <p className="reason">
                      1 {fmtOdds(a.matchOdds.one)} · X{" "}
                      {fmtOdds(a.matchOdds.x)} · 2 {fmtOdds(a.matchOdds.two)}
                    </p>
                  </div>
                )}
                {hasGoals && (
                  <div className="oddset-assessment-block">
                    <h3>Övriga målmarknader</h3>
                    <div className="match-card-meta">
                      {a.goals.odds35 != null && (
                        <span className="odds">
                          Ö3,5 {fmtOdds(a.goals.odds35)}
                        </span>
                      )}
                      {a.goals.bttsYes != null && (
                        <span className="odds">
                          BTTS Ja {fmtOdds(a.goals.bttsYes)}
                        </span>
                      )}
                      {a.goals.bttsNo != null && (
                        <span className="odds">
                          BTTS Nej {fmtOdds(a.goals.bttsNo)}
                        </span>
                      )}
                    </div>
                  </div>
                )}
                {(hasCards ||
                  selected.tips.some((t) => t.market === "yellow_cards")) && (
                  <div className="oddset-assessment-block">
                    <h3>Antal gula kort</h3>
                    {selected.tips.some((t) => t.market === "yellow_cards") ? (
                      <p className="reason">
                        <strong>Appen tippar gula kort Över</strong>
                        {selected.tips
                          .filter((t) => t.market === "yellow_cards")
                          .map(
                            (t) =>
                              ` ${String(t.line ?? "?").replace(".", ",")} @ ${fmtOdds(t.odds)}`
                          )
                          .join("")}
                      </p>
                    ) : null}
                    {hasCards ? (
                      <>
                        <p className="reason">
                          Linje {String(a.cards.overLine).replace(".", ",")}{" "}
                          gula/kort
                          {a.cards.overProbPct != null
                            ? ` · ~${a.cards.overProbPct}% chans över`
                            : ""}
                        </p>
                        {a.cards.note ? (
                          <p className="reason">{a.cards.note}</p>
                        ) : null}
                        <div className="match-card-meta">
                          <span className="odds">
                            Ö {String(a.cards.overLine).replace(".", ",")}{" "}
                            {fmtOdds(a.cards.overOdds)}
                          </span>
                          {a.cards.underOdds != null && (
                            <span className="odds">
                              U {fmtOdds(a.cards.underOdds)}
                            </span>
                          )}
                        </div>
                      </>
                    ) : null}
                  </div>
                )}
                {(hasRed ||
                  selected.tips.some((t) => t.market === "red_card")) && (
                  <div className="oddset-assessment-block">
                    <h3>Rött kort</h3>
                    {selected.tips.some((t) => t.market === "red_card") ? (
                      <p className="reason">
                        <strong>Appen tippar Rött kort · Ja</strong>
                        {selected.tips
                          .filter((t) => t.market === "red_card")
                          .map((t) => (t.odds > 1 ? ` @ ${fmtOdds(t.odds)}` : ""))
                          .join("")}
                      </p>
                    ) : null}
                    {hasRed ? (
                      <>
                        {a.redCard.note ? (
                          <p className="reason">{a.redCard.note}</p>
                        ) : null}
                        <div className="match-card-meta">
                          <span className="odds">
                            Ja {fmtOdds(a.redCard.oddsYes)}
                          </span>
                          {a.redCard.probabilityPct != null && (
                            <span className="odds">
                              Risk {a.redCard.probabilityPct}%
                            </span>
                          )}
                        </div>
                        <div className="match-card-flags">
                          <RivalryPill
                            level={a.rivalry.level}
                            note={a.rivalry.note}
                          />
                          <RedCardPill
                            level={a.redCard.level}
                            note={a.redCard.note}
                            probabilityPct={a.redCard.probabilityPct}
                          />
                        </div>
                      </>
                    ) : null}
                  </div>
                )}
                {(hasCorners ||
                  selected.tips.some((t) => t.market === "corners")) && (
                  <div className="oddset-assessment-block">
                    <h3>Antal hörnor</h3>
                    {selected.tips.some((t) => t.market === "corners") ? (
                      <p className="reason">
                        <strong>Appen tippar hörnor Över</strong>
                        {selected.tips
                          .filter((t) => t.market === "corners")
                          .map(
                            (t) =>
                              ` ${String(t.line ?? "?").replace(".", ",")} @ ${fmtOdds(t.odds)}`
                          )
                          .join("")}
                      </p>
                    ) : null}
                    {a.corners.overLine != null ? (
                      <p className="reason">
                        Linje {String(a.corners.overLine).replace(".", ",")}{" "}
                        hörnor
                        {a.corners.overProbPct != null
                          ? ` · ~${a.corners.overProbPct}% chans över`
                          : ""}
                      </p>
                    ) : null}
                    {a.corners.note && a.corners.note !== "Ingen hörnmarknad" ? (
                      <p className="reason">{a.corners.note}</p>
                    ) : null}
                    <div className="match-card-meta">
                      {a.corners.overLine != null && (
                        <span className="odds">
                          Ö {String(a.corners.overLine).replace(".", ",")}{" "}
                          {fmtOdds(a.corners.overOdds)}
                        </span>
                      )}
                      {a.corners.underOdds != null && (
                        <span className="odds">
                          U {fmtOdds(a.corners.underOdds)}
                        </span>
                      )}
                      {a.corners.mostHome != null && (
                        <span className="odds">
                          Flest 1 {fmtOdds(a.corners.mostHome)}
                        </span>
                      )}
                      {a.corners.mostDraw != null && (
                        <span className="odds">
                          X {fmtOdds(a.corners.mostDraw)}
                        </span>
                      )}
                      {a.corners.mostAway != null && (
                        <span className="odds">
                          2 {fmtOdds(a.corners.mostAway)}
                        </span>
                      )}
                    </div>
                  </div>
                )}
                {(hasFirstHalf ||
                  selected.tips.some(
                    (t) =>
                      t.market === "fh_goals" ||
                      t.market === "fh_red_card" ||
                      t.market === "fh_yellow_cards" ||
                      t.market === "fh_corners"
                  )) &&
                  a.firstHalf && (
                  <div className="oddset-assessment-block">
                    <h3>Första 45 min</h3>
                    {selected.tips
                      .filter((t) =>
                        [
                          "fh_goals",
                          "fh_red_card",
                          "fh_yellow_cards",
                          "fh_corners",
                        ].includes(t.market)
                      )
                      .map((t) => (
                        <p key={oddsetTrackKey(t)} className="reason">
                          <strong>Appen tippar {oddsetTipMarketLabel(t)}</strong>
                          {t.odds > 1 ? ` @ ${fmtOdds(t.odds)}` : ""}
                        </p>
                      ))}
                    {a.firstHalf.note &&
                    a.firstHalf.note !== "Ingen 1H-marknad just nu" ? (
                      <p className="reason">{a.firstHalf.note}</p>
                    ) : null}
                    <div className="match-card-meta">
                      {a.firstHalf.goalsOverLine != null && (
                        <span className="odds">
                          Mål Ö{" "}
                          {String(a.firstHalf.goalsOverLine).replace(".", ",")}{" "}
                          {fmtOdds(a.firstHalf.goalsOverOdds)}
                        </span>
                      )}
                      {a.firstHalf.cardsOverLine != null && (
                        <span className="odds">
                          Kort Ö{" "}
                          {String(a.firstHalf.cardsOverLine).replace(".", ",")}{" "}
                          {fmtOdds(a.firstHalf.cardsOverOdds)}
                        </span>
                      )}
                      {a.firstHalf.cornersOverLine != null && (
                        <span className="odds">
                          Hörnor Ö{" "}
                          {String(a.firstHalf.cornersOverLine).replace(
                            ".",
                            ","
                          )}{" "}
                          {fmtOdds(a.firstHalf.cornersOverOdds)}
                        </span>
                      )}
                      {a.firstHalf.redCardOddsYes != null && (
                        <span className="odds">
                          Rött Ja {fmtOdds(a.firstHalf.redCardOddsYes)}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
              {!has1x2 &&
              !hasGoals &&
              !hasCards &&
              !hasRed &&
              !hasCorners &&
              !hasFirstHalf ? (
                <p className="panel-lead">
                  Oddset har ingen spelbar marknad för den här matchen just nu.
                </p>
              ) : null}
            </>
          ) : !detailLoading ? (
            <p className="panel-lead">
              Ingen detaljinfo hämtad ännu – klicka igen eller sök på lagnamnet.
            </p>
          ) : null}
        </article>
      )}
    </>
  );
}

function oddsetMixedBandLabel(band: OddsetMixedLeg["band"]): string {
  if (band === "safe") return "Säker";
  if (band === "medium") return "Hyfsat säker";
  return "Högt odds · imorgon";
}

function OddsetMixedSystemPanel({ system }: { system: OddsetMixedSystem }) {
  const groups: Array<{ title: string; legs: OddsetMixedLeg[] }> = [
    { title: `Idag · ${system.todayLabel}`, legs: system.todayLegs },
    { title: `Imorgon · ${system.tomorrowLabel}`, legs: system.tomorrowLegs },
  ];
  return (
    <section className="panel panel-systems oddset-mixed-system">
      <h2>Oddset-system · säker bas + högre odds imorgon</h2>
      <p className="panel-lead">{system.note}</p>
      <div className="oddset-mixed-summary">
        <div>
          <strong>{system.legs.length}</strong>
          <span>spel</span>
        </div>
        <div>
          <strong>{system.safeCount}</strong>
          <span>säkra 1,30–2,50</span>
        </div>
        <div>
          <strong>
            {system.combinedOdds != null
              ? fmtOdds(system.combinedOdds)
              : "–"}
          </strong>
          <span>kombiodds</span>
        </div>
        <div>
          <strong>
            {system.examplePayoutKr != null
              ? `${system.examplePayoutKr.toLocaleString("sv-SE")} kr`
              : "–"}
          </strong>
          <span>vid {system.exampleStakeKr} kr</span>
        </div>
      </div>
      {system.legs.length === 0 ? (
        <p className="panel-lead">Inga öppna spel som passar systemet just nu.</p>
      ) : (
        groups.map((group) =>
          group.legs.length === 0 ? null : (
            <div key={group.title} className="oddset-mixed-day">
              <h3>{group.title}</h3>
              <ol className="oddset-cards-list">
                {group.legs.map((leg) => (
                  <li key={`${leg.eventId}-${leg.marketLabel}`}>
                    <span className="oddset-cards-match">
                      {fmtTime(leg.kickoff)} · {leg.home} – {leg.away}
                      <span className="oddset-mixed-market">
                        {leg.marketLabel}
                      </span>
                    </span>
                    <span className="oddset-cards-meta">
                      <span className={`oddset-mixed-band ${leg.band}`}>
                        {oddsetMixedBandLabel(leg.band)}
                      </span>
                      {fmtOdds(leg.odds)} · ca{" "}
                      {String(leg.probabilityPct).replace(".", ",")} %
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )
        )
      )}
      <p className="reason">
        En match används en gång. Höga odds 6,00–10,00 tas bara från
        morgondagens matcher.
      </p>
    </section>
  );
}

function OddsetView({ tip }: { tip: OddsetDayTip }) {
  const picksPerDay = tip.picksPerDay ?? 5;
  const picksCards = tip.picksCards ?? 5;
  const picksCornersCount = tip.picksCorners ?? picksCards;
  const picksFirstHalf = tip.picksFirstHalf ?? 5;
  const tracked = (tip.tracked || []).filter((t) => t.sport !== "hockey");
  const trackedByKey = new Map(tracked.map((x) => [oddsetTrackKey(x), x]));
  const picks = filterOpenOddsetTips(
    sortOddsetByKickoff(tip.selected || []),
    trackedByKey
  );
  const picks1x2 = filterOpenOddsetTips(
    sortOddsetByKickoff(tip.selected1x2 || []),
    trackedByKey
  );
  const picksRed = filterOpenOddsetTips(
    sortOddsetByKickoff(tip.selectedRedCard || []),
    trackedByKey
  );
  const picksYellow = filterOpenOddsetTips(
    sortOddsetByKickoff(tip.selectedYellowCards || []),
    trackedByKey
  );
  const picksCorners = filterOpenOddsetTips(
    sortOddsetByKickoff(tip.selectedCorners || []),
    trackedByKey
  );
  const picksFhGoals = filterOpenOddsetTips(
    sortOddsetByKickoff(tip.selectedFhGoals || []),
    trackedByKey
  );
  const picksFhRed = filterOpenOddsetTips(
    sortOddsetByKickoff(tip.selectedFhRedCard || []),
    trackedByKey
  );
  const picksFhYellow = filterOpenOddsetTips(
    sortOddsetByKickoff(tip.selectedFhYellowCards || []),
    trackedByKey
  );
  const picksFhCorners = filterOpenOddsetTips(
    sortOddsetByKickoff(tip.selectedFhCorners || []),
    trackedByKey
  );
  const settledCount = tracked.filter(
    (x) => x.outcome === "won" || x.outcome === "lost"
  ).length;
  const won = tracked.filter((x) => x.outcome === "won").length;
  const lost = tracked.filter((x) => x.outcome === "lost").length;
  const learning = tip.learning;
  const missLessons = (learning?.lessons || []).filter((l) => !l.hit).slice(0, 6);
  const hitLessons = (learning?.lessons || []).filter((l) => l.hit).slice(0, 3);
  const extraOver = filterOpenOddsetTips(
    sortOddsetByKickoff(
      (tip.candidates || []).filter(
        (c) => !picks.some((p) => p.eventId === c.eventId)
      )
    ),
    trackedByKey
  );
  const extra1x2 = filterOpenOddsetTips(
    sortOddsetByKickoff(
      (tip.candidates1x2 || []).filter(
        (c) => !picks1x2.some((p) => p.eventId === c.eventId)
      )
    ),
    trackedByKey
  );
  const extraRed = filterOpenOddsetTips(
    sortOddsetByKickoff(
      (tip.candidatesRedCard || []).filter(
        (c) => !picksRed.some((p) => p.eventId === c.eventId)
      )
    ),
    trackedByKey
  );
  const extraYellow = filterOpenOddsetTips(
    sortOddsetByKickoff(
      (tip.candidatesYellowCards || []).filter(
        (c) => !picksYellow.some((p) => p.eventId === c.eventId)
      )
    ),
    trackedByKey
  );
  const extraCorners = filterOpenOddsetTips(
    sortOddsetByKickoff(
      (tip.candidatesCorners || []).filter(
        (c) => !picksCorners.some((p) => p.eventId === c.eventId)
      )
    ),
    trackedByKey
  );
  const extraFhGoals = filterOpenOddsetTips(
    sortOddsetByKickoff(
      (tip.candidatesFhGoals || []).filter(
        (c) => !picksFhGoals.some((p) => p.eventId === c.eventId)
      )
    ),
    trackedByKey
  );
  const extraFhRed = filterOpenOddsetTips(
    sortOddsetByKickoff(
      (tip.candidatesFhRedCard || []).filter(
        (c) => !picksFhRed.some((p) => p.eventId === c.eventId)
      )
    ),
    trackedByKey
  );
  const extraFhYellow = filterOpenOddsetTips(
    sortOddsetByKickoff(
      (tip.candidatesFhYellowCards || []).filter(
        (c) => !picksFhYellow.some((p) => p.eventId === c.eventId)
      )
    ),
    trackedByKey
  );
  const extraFhCorners = filterOpenOddsetTips(
    sortOddsetByKickoff(
      (tip.candidatesFhCorners || []).filter(
        (c) => !picksFhCorners.some((p) => p.eventId === c.eventId)
      )
    ),
    trackedByKey
  );

  return (
    <div className="rise">
      {tip.mixedSystem ? <OddsetMixedSystemPanel system={tip.mixedSystem} /> : null}
      <section className="panel panel-systems oddset-cards-top">
        <h2>Kort &amp; hörnor · snabblista</h2>
        <p className="panel-lead">
          Snabb lista att spela på Oddset – detaljer längre ner.
        </p>
        <div className="oddset-cards-columns">
          <div className="oddset-cards-col">
            <h3>Rött kort · Ja ({picksRed.length})</h3>
            {picksRed.length === 0 ? (
              <p className="panel-lead">Inga tips just nu.</p>
            ) : (
              <ol className="oddset-cards-list">
                {picksRed.map((c) => {
                  const tr = trackedByKey.get(oddsetTrackKey(c));
                  const outcome = effectiveOddsetOutcome(tr, c.kickoff);
                  return (
                    <li
                      key={oddsetTrackKey(c)}
                      className={
                        outcome === "won" ||
                        outcome === "lost" ||
                        outcome === "live"
                          ? `oddset-cards-row ${outcome}`
                          : undefined
                      }
                    >
                      <span className="oddset-cards-match">
                        {c.home} – {c.away}
                      </span>
                      <span className="oddset-cards-meta">
                        Ja @ {fmtOdds(c.odds)}
                        {outcome === "won" || outcome === "lost" ? (
                          <span
                            className={`oddset-result-badge ${
                              outcome === "won" ? "won" : "lost"
                            }`}
                          >
                            {outcome === "won" ? "Rätt" : "Fel"}
                          </span>
                        ) : outcome === "live" ? (
                          <span className="oddset-result-badge live">
                            Live
                          </span>
                        ) : null}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
          <div className="oddset-cards-col">
            <h3>Antal gula kort · Över ({picksYellow.length})</h3>
            {picksYellow.length === 0 ? (
              <p className="panel-lead">Inga tips just nu.</p>
            ) : (
              <ol className="oddset-cards-list">
                {picksYellow.map((c) => {
                  const tr = trackedByKey.get(oddsetTrackKey(c));
                  const outcome = effectiveOddsetOutcome(tr, c.kickoff);
                  return (
                    <li
                      key={oddsetTrackKey(c)}
                      className={
                        outcome === "won" ||
                        outcome === "lost" ||
                        outcome === "live"
                          ? `oddset-cards-row ${outcome}`
                          : undefined
                      }
                    >
                      <span className="oddset-cards-match">
                        {c.home} – {c.away}
                      </span>
                      <span className="oddset-cards-meta">
                        Ö{String(c.line ?? "?").replace(".", ",")} @{" "}
                        {fmtOdds(c.odds)}
                        {outcome === "won" || outcome === "lost" ? (
                          <span
                            className={`oddset-result-badge ${
                              outcome === "won" ? "won" : "lost"
                            }`}
                          >
                            {outcome === "won" ? "Rätt" : "Fel"}
                          </span>
                        ) : outcome === "live" ? (
                          <span className="oddset-result-badge live">
                            Live
                          </span>
                        ) : null}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
          <div className="oddset-cards-col">
            <h3>Antal hörnor · Över ({picksCorners.length})</h3>
            {picksCorners.length === 0 ? (
              <p className="panel-lead">Inga tips just nu.</p>
            ) : (
              <ol className="oddset-cards-list">
                {picksCorners.map((c) => {
                  const tr = trackedByKey.get(oddsetTrackKey(c));
                  const outcome = effectiveOddsetOutcome(tr, c.kickoff);
                  return (
                    <li
                      key={oddsetTrackKey(c)}
                      className={
                        outcome === "won" ||
                        outcome === "lost" ||
                        outcome === "live"
                          ? `oddset-cards-row ${outcome}`
                          : undefined
                      }
                    >
                      <span className="oddset-cards-match">
                        {c.home} – {c.away}
                      </span>
                      <span className="oddset-cards-meta">
                        Ö{String(c.line ?? "?").replace(".", ",")} @{" "}
                        {fmtOdds(c.odds)}
                        {outcome === "won" || outcome === "lost" ? (
                          <span
                            className={`oddset-result-badge ${
                              outcome === "won" ? "won" : "lost"
                            }`}
                          >
                            {outcome === "won" ? "Rätt" : "Fel"}
                          </span>
                        ) : outcome === "live" ? (
                          <span className="oddset-result-badge live">
                            Live
                          </span>
                        ) : null}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </div>
      </section>

      <section className="panel">
        <h2>Öppna Oddset nu · {tip.playDateLabel}</h2>
        <p className="panel-lead">
          {picksPerDay} Över 1,5 + {picksPerDay} fotboll-<strong>1X2</strong> +{" "}
          {picksCards} <strong>rött kort</strong> + {picksCards}{" "}
          <strong>antal gula kort</strong> + {picksCornersCount}{" "}
          <strong>antal hörnor</strong> + {picksFirstHalf} tips per{" "}
          <strong>1:a halvlek</strong> (mål/rött/gula/hörnor). Ishockey under{" "}
          <strong>Hockey 9</strong>. Pågående ~{TIP_HISTORY_PENDING_HOURS} h ·
          avgjorda {TIP_HISTORY_SETTLED_DAYS} dagar i Resultat. Analyserat{" "}
          {tip.analyzedCount} · Ö1,5 {tip.eligibleCount}
          {tip.eligible1x2Count != null
            ? ` · 1X2 ${tip.eligible1x2Count}`
            : ""}
          {tip.eligibleRedCardCount != null
            ? ` · rött ${tip.eligibleRedCardCount}`
            : ""}
          {tip.eligibleYellowCardsCount != null
            ? ` · kort ${tip.eligibleYellowCardsCount}`
            : ""}
          {tip.eligibleCornersCount != null
            ? ` · hörnor ${tip.eligibleCornersCount}`
            : ""}
          {tip.eligibleFhGoalsCount != null
            ? ` · 1H mål ${tip.eligibleFhGoalsCount}`
            : ""}
          {tip.eligibleFhCornersCount != null
            ? ` · 1H hörnor ${tip.eligibleFhCornersCount}`
            : ""}{" "}
          klarade filtret
          {tracked.length > 0
            ? ` · perioden: ${won} rätt / ${lost} fel`
            : ""}
          {(() => {
            const cum = loadResultStats().byProduct.oddset;
            if (!cum || cum.won + cum.lost === 0) return "";
            return ` · totalt ${cum.won}R/${cum.lost}F`;
          })()}
          .
        </p>
        <ul className="alert-list table-alerts">
          {tip.rules
            .filter((r) => !/hockey/i.test(r))
            .map((r) => (
              <li key={r}>{r}</li>
            ))}
        </ul>
      </section>

      {(tip.expertTips?.length || tip.expertTipAlerts?.length) ? (
        <section className="panel">
          <h2>Öppna tippsajter · gurus</h2>
          <p className="panel-lead">
            Samma fotbollskällor som Topptipset (Hurbra, Betii, RekatOchKlart,
            Tipshunter, KickOff, PredictZ, Forebet, SoccerTips ZA, TATASOCCER).
            Spikar vägs in i Oddset 1X2; när flera källor pekar samma tecken blir
            det starkare.
          </p>
          {(tip.expertTips?.length ?? 0) > 0 ? (
            <ul className="alert-list expert-tips">
              {tip.expertTips!.map((t) => (
                <li key={`${t.eventNumber}-${t.kind}-${t.outcome}-${t.sources.join(",")}`}>
                  <strong>
                    {t.kind === "spik"
                      ? "Spik"
                      : t.kind === "fade"
                        ? "Varning"
                        : t.kind === "open"
                          ? "Öppet kort"
                          : "Gardering"}
                    {t.kind !== "open" ? ` ${t.outcome}` : ""}
                  </strong>{" "}
                  · {t.description}
                  {t.voteCount > 1
                    ? ` · ${t.voteCount} källor (${t.sources.join(", ")})`
                    : ` · ${t.sources.join(", ")}`}
                  {t.kind === "open" ? ` · ${t.note}` : ""}
                </li>
              ))}
            </ul>
          ) : (
            <ul className="alert-list expert-tips">
              {(tip.expertTipAlerts || []).slice(0, 6).map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {learning && learning.summary.length > 0 && (
        <section className="panel">
          <h2>Lärdomar till nästa tips</h2>
          <p className="panel-lead">
            Uppdateras automatiskt när tips avgörs
            {learning.biasesNote ? ` · ${learning.biasesNote}` : ""}.
          </p>
          <ul className="alert-list learning-alerts">
            {learning.summary.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          {missLessons.length > 0 && (
            <div className="oddset-lesson-list">
              <h3>Varför det gick fel</h3>
              {missLessons.map((l) => (
                <div key={`miss-${l.eventId}`} className="oddset-lesson miss">
                  <strong>
                    {l.home}–{l.away} {l.homeGoals}–{l.awayGoals}
                  </strong>
                  <div className="reason">{l.whyWrong}</div>
                  <div className="oddset-next-aspect">→ {l.nextAspect}</div>
                </div>
              ))}
            </div>
          )}
          {hitLessons.length > 0 && (
            <div className="oddset-lesson-list">
              <h3>Vad som fungerade</h3>
              {hitLessons.map((l) => (
                <div key={`hit-${l.eventId}`} className="oddset-lesson hit">
                  <strong>
                    {l.home}–{l.away} {l.homeGoals}–{l.awayGoals}
                  </strong>
                  <div className="reason">
                    {l.whyRight || "Över 1,5 rätt"}
                  </div>
                  <div className="oddset-next-aspect">→ {l.nextAspect}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="panel panel-systems">
        <h2>Spela dessa · 1X2 fotboll ({picks1x2.length}/{picksPerDay})</h2>
        <p className="panel-lead">
          Samma analys som övriga tips: utjämnarpress, säker vinnare 2 @ ca
          2,00, mittfält-underdog och favorit med jakt på 1–1.
        </p>
        {picks1x2.length === 0 ? (
          <p className="panel-lead">
            Ingen match klarade 1X2-filtret just nu.
          </p>
        ) : (
          <div className="match-cards">
            {picks1x2.map((c, i) => (
              <OddsetPickCard
                key={oddsetTrackKey(c)}
                c={c}
                index={i + 1}
                tracked={trackedByKey.get(oddsetTrackKey(c))}
              />
            ))}
          </div>
        )}
      </section>

      <section className="panel panel-systems">
        <h2>Spela dessa · Över 1,5 ({picks.length}/{picksPerDay})</h2>
        {picks.length === 0 ? (
          <p className="panel-lead">
            Ingen match klarade lågmåls- och utjämnarkontrollen för Över
            1,5 just nu (0–0/1-mål eller svag jakt på 1–1).
          </p>
        ) : (
          <div className="match-cards">
            {picks.map((c, i) => (
              <OddsetPickCard
                key={oddsetTrackKey(c)}
                c={c}
                index={i + 1}
                tracked={trackedByKey.get(oddsetTrackKey(c))}
              />
            ))}
          </div>
        )}
      </section>

      <section className="panel panel-systems">
        <h2>
          Spela dessa · Rött kort Ja ({picksRed.length}/{picksCards})
        </h2>
        <p className="panel-lead">
          Tippar Oddset <strong>Rött kort utdelat · Ja</strong> när marknad +
          derby/hets ger värde.
        </p>
        {picksRed.length === 0 ? (
          <p className="panel-lead">
            Ingen match har just nu en spelbar rött-kort-marknad med tillräckligt
            värde.
          </p>
        ) : (
          <div className="match-cards">
            {picksRed.map((c, i) => (
              <OddsetPickCard
                key={oddsetTrackKey(c)}
                c={c}
                index={i + 1}
                tracked={trackedByKey.get(oddsetTrackKey(c))}
              />
            ))}
          </div>
        )}
      </section>

      <section className="panel panel-systems">
        <h2>
          Spela dessa · Antal gula kort ({picksYellow.length}/{picksCards})
        </h2>
        <p className="panel-lead">
          Tippar Oddset <strong>Antal kort Över</strong> (gula dominerar
          marknaden), oftast linje 3,5–5,5.
        </p>
        {picksYellow.length === 0 ? (
          <p className="panel-lead">
            Ingen match klarade filtret för antal kort just nu.
          </p>
        ) : (
          <div className="match-cards">
            {picksYellow.map((c, i) => (
              <OddsetPickCard
                key={oddsetTrackKey(c)}
                c={c}
                index={i + 1}
                tracked={trackedByKey.get(oddsetTrackKey(c))}
              />
            ))}
          </div>
        )}
      </section>

      <section className="panel panel-systems">
        <h2>
          Spela dessa · Antal hörnor ({picksCorners.length}/{picksCornersCount})
        </h2>
        <p className="panel-lead">
          Tippar Oddset <strong>Antal hörnor Över</strong>, oftast linje
          8,5–12,5.
        </p>
        {picksCorners.length === 0 ? (
          <p className="panel-lead">
            Ingen match klarade filtret för antal hörnor just nu.
          </p>
        ) : (
          <div className="match-cards">
            {picksCorners.map((c, i) => (
              <OddsetPickCard
                key={oddsetTrackKey(c)}
                c={c}
                index={i + 1}
                tracked={trackedByKey.get(oddsetTrackKey(c))}
              />
            ))}
          </div>
        )}
      </section>

      <section className="panel panel-systems oddset-cards-top">
        <h2>Första 45 min · snabblista</h2>
        <p className="panel-lead">
          Tips på vad som händer i 1:a halvlek – mål, hörnor, gula och röda
          kort.
        </p>
        <div className="oddset-cards-columns">
          {(
            [
              ["1H mål · Över", picksFhGoals, true],
              ["1H rött · Ja", picksFhRed, false],
              ["1H antal kort · Över", picksFhYellow, true],
              ["1H hörnor · Över", picksFhCorners, true],
            ] as const
          ).map(([title, list, showLine]) => (
            <div key={title} className="oddset-cards-col">
              <h3>
                {title} ({list.length})
              </h3>
              {list.length === 0 ? (
                <p className="panel-lead">Inga tips just nu.</p>
              ) : (
                <ol className="oddset-cards-list">
                  {list.map((c) => {
                    const tr = trackedByKey.get(oddsetTrackKey(c));
                    const outcome = effectiveOddsetOutcome(tr, c.kickoff);
                    return (
                      <li
                        key={oddsetTrackKey(c)}
                        className={
                          outcome === "won" ||
                          outcome === "lost" ||
                          outcome === "live"
                            ? `oddset-cards-row ${outcome}`
                            : undefined
                        }
                      >
                        <span className="oddset-cards-match">
                          {c.home} – {c.away}
                        </span>
                        <span className="oddset-cards-meta">
                          {showLine
                            ? `Ö${String(c.line ?? "?").replace(".", ",")} @ `
                            : "Ja @ "}
                          {fmtOdds(c.odds)}
                          {outcome === "won" || outcome === "lost" ? (
                            <span
                              className={`oddset-result-badge ${
                                outcome === "won" ? "won" : "lost"
                              }`}
                            >
                              {outcome === "won" ? "Rätt" : "Fel"}
                            </span>
                          ) : outcome === "live" ? (
                            <span className="oddset-result-badge live">
                              Live
                            </span>
                          ) : null}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="panel panel-systems">
        <h2>
          Spela dessa · 1H mål ({picksFhGoals.length}/{picksFirstHalf})
        </h2>
        <p className="panel-lead">
          Tippar Oddset <strong>mål i 1:a halvlek Över</strong> (oftast 0,5
          eller 1,5).
        </p>
        {picksFhGoals.length === 0 ? (
          <p className="panel-lead">
            Ingen match klarade filtret för 1H-mål just nu.
          </p>
        ) : (
          <div className="match-cards">
            {picksFhGoals.map((c, i) => (
              <OddsetPickCard
                key={oddsetTrackKey(c)}
                c={c}
                index={i + 1}
                tracked={trackedByKey.get(oddsetTrackKey(c))}
              />
            ))}
          </div>
        )}
      </section>

      <section className="panel panel-systems">
        <h2>
          Spela dessa · 1H rött kort ({picksFhRed.length}/{picksFirstHalf})
        </h2>
        <p className="panel-lead">
          Tippar <strong>rött kort i 1:a halvlek · Ja</strong> när derby/hets +
          odds ger värde.
        </p>
        {picksFhRed.length === 0 ? (
          <p className="panel-lead">
            Ingen spelbar 1H-rött-marknad just nu.
          </p>
        ) : (
          <div className="match-cards">
            {picksFhRed.map((c, i) => (
              <OddsetPickCard
                key={oddsetTrackKey(c)}
                c={c}
                index={i + 1}
                tracked={trackedByKey.get(oddsetTrackKey(c))}
              />
            ))}
          </div>
        )}
      </section>

      <section className="panel panel-systems">
        <h2>
          Spela dessa · 1H antal kort ({picksFhYellow.length}/{picksFirstHalf})
        </h2>
        <p className="panel-lead">
          Tippar <strong>antal kort i 1:a halvlek Över</strong> (gula
          dominerar).
        </p>
        {picksFhYellow.length === 0 ? (
          <p className="panel-lead">
            Ingen match klarade filtret för 1H-kort just nu.
          </p>
        ) : (
          <div className="match-cards">
            {picksFhYellow.map((c, i) => (
              <OddsetPickCard
                key={oddsetTrackKey(c)}
                c={c}
                index={i + 1}
                tracked={trackedByKey.get(oddsetTrackKey(c))}
              />
            ))}
          </div>
        )}
      </section>

      <section className="panel panel-systems">
        <h2>
          Spela dessa · 1H hörnor ({picksFhCorners.length}/{picksFirstHalf})
        </h2>
        <p className="panel-lead">
          Tippar <strong>antal hörnor i 1:a halvlek Över</strong>, oftast linje
          3,5–5,5.
        </p>
        {picksFhCorners.length === 0 ? (
          <p className="panel-lead">
            Ingen match klarade filtret för 1H-hörnor just nu.
          </p>
        ) : (
          <div className="match-cards">
            {picksFhCorners.map((c, i) => (
              <OddsetPickCard
                key={oddsetTrackKey(c)}
                c={c}
                index={i + 1}
                tracked={trackedByKey.get(oddsetTrackKey(c))}
              />
            ))}
          </div>
        )}
      </section>

      {settledCount > 0 && (
        <section className="panel">
          <p className="panel-lead" style={{ margin: 0 }}>
            {settledCount} avgjorda tipp
            {settledCount === 1 ? "" : "ar"} syns under{" "}
            <strong>Resultat → Oddset</strong>
            {won + lost > 0 ? ` (${won} rätt / ${lost} fel)` : ""}.
          </p>
        </section>
      )}

      {(extra1x2.length > 0 ||
        extraOver.length > 0 ||
        extraRed.length > 0 ||
        extraYellow.length > 0 ||
        extraCorners.length > 0 ||
        extraFhGoals.length > 0 ||
        extraFhRed.length > 0 ||
        extraFhYellow.length > 0 ||
        extraFhCorners.length > 0) && (
        <section className="panel">
          <h2>Fler godkända</h2>
          <p className="panel-lead">
            Extra kandidater utöver dagens tips per marknad.
          </p>
          {extra1x2.length > 0 && (
            <>
              <h3>1X2 fotboll</h3>
              <div className="match-cards">
                {extra1x2.map((c, i) => (
                  <OddsetPickCard
                    key={`x-${oddsetTrackKey(c)}`}
                    c={c}
                    index={picks1x2.length + i + 1}
                    tracked={trackedByKey.get(oddsetTrackKey(c))}
                  />
                ))}
              </div>
            </>
          )}
          {extraOver.length > 0 && (
            <>
              <h3>Över 1,5</h3>
              <div className="match-cards">
                {extraOver.map((c, i) => (
                  <OddsetPickCard
                    key={`o-${oddsetTrackKey(c)}`}
                    c={c}
                    index={picks.length + i + 1}
                    tracked={trackedByKey.get(oddsetTrackKey(c))}
                  />
                ))}
              </div>
            </>
          )}
          {extraRed.length > 0 && (
            <>
              <h3>Rött kort</h3>
              <div className="match-cards">
                {extraRed.map((c, i) => (
                  <OddsetPickCard
                    key={`r-${oddsetTrackKey(c)}`}
                    c={c}
                    index={picksRed.length + i + 1}
                    tracked={trackedByKey.get(oddsetTrackKey(c))}
                  />
                ))}
              </div>
            </>
          )}
          {extraYellow.length > 0 && (
            <>
              <h3>Antal gula kort</h3>
              <div className="match-cards">
                {extraYellow.map((c, i) => (
                  <OddsetPickCard
                    key={`y-${oddsetTrackKey(c)}`}
                    c={c}
                    index={picksYellow.length + i + 1}
                    tracked={trackedByKey.get(oddsetTrackKey(c))}
                  />
                ))}
              </div>
            </>
          )}
          {extraCorners.length > 0 && (
            <>
              <h3>Antal hörnor</h3>
              <div className="match-cards">
                {extraCorners.map((c, i) => (
                  <OddsetPickCard
                    key={`c-${oddsetTrackKey(c)}`}
                    c={c}
                    index={picksCorners.length + i + 1}
                    tracked={trackedByKey.get(oddsetTrackKey(c))}
                  />
                ))}
              </div>
            </>
          )}
          {extraFhGoals.length > 0 && (
            <>
              <h3>1H mål</h3>
              <div className="match-cards">
                {extraFhGoals.map((c, i) => (
                  <OddsetPickCard
                    key={`fhg-${oddsetTrackKey(c)}`}
                    c={c}
                    index={picksFhGoals.length + i + 1}
                    tracked={trackedByKey.get(oddsetTrackKey(c))}
                  />
                ))}
              </div>
            </>
          )}
          {extraFhRed.length > 0 && (
            <>
              <h3>1H rött kort</h3>
              <div className="match-cards">
                {extraFhRed.map((c, i) => (
                  <OddsetPickCard
                    key={`fhr-${oddsetTrackKey(c)}`}
                    c={c}
                    index={picksFhRed.length + i + 1}
                    tracked={trackedByKey.get(oddsetTrackKey(c))}
                  />
                ))}
              </div>
            </>
          )}
          {extraFhYellow.length > 0 && (
            <>
              <h3>1H antal kort</h3>
              <div className="match-cards">
                {extraFhYellow.map((c, i) => (
                  <OddsetPickCard
                    key={`fhy-${oddsetTrackKey(c)}`}
                    c={c}
                    index={picksFhYellow.length + i + 1}
                    tracked={trackedByKey.get(oddsetTrackKey(c))}
                  />
                ))}
              </div>
            </>
          )}
          {extraFhCorners.length > 0 && (
            <>
              <h3>1H hörnor</h3>
              <div className="match-cards">
                {extraFhCorners.map((c, i) => (
                  <OddsetPickCard
                    key={`fhc-${oddsetTrackKey(c)}`}
                    c={c}
                    index={picksFhCorners.length + i + 1}
                    tracked={trackedByKey.get(oddsetTrackKey(c))}
                  />
                ))}
              </div>
            </>
          )}
        </section>
      )}

      <p className="disclaimer">{tip.disclaimer}</p>
    </div>
  );
}


type AuthUser = {
  id: string;
  name: string;
  role: "admin" | "user";
  active: boolean;
  createdAt: string;
  isOwner?: boolean;
};

const STORE_TOKEN_KEY = "mikaels-tips-user-store-token";

function storeHeaders(): HeadersInit {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (typeof window !== "undefined") {
    const t = window.localStorage.getItem(STORE_TOKEN_KEY)?.trim();
    if (t) headers["x-user-store-token"] = t;
  }
  return headers;
}

type VisitRow = {
  id: string;
  at: string;
  ip: string;
  userName: string | null;
  path: string;
  kind: "login" | "view" | "login_fail";
};

function formatVisitTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("sv-SE", {
    timeZone: "Europe/Stockholm",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function visitKindLabel(kind: VisitRow["kind"]): string {
  if (kind === "login") return "inloggning";
  if (kind === "login_fail") return "fel lösenord";
  return "tittade";
}

function UsersAdminPanel({ onClose }: { onClose: () => void }) {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [visits, setVisits] = useState<VisitRow[]>([]);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [created, setCreated] = useState<{
    name: string;
    password: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [storeToken, setStoreToken] = useState("");
  const [showToken, setShowToken] = useState(false);

  useEffect(() => {
    const t = window.localStorage.getItem(STORE_TOKEN_KEY) || "";
    setStoreToken(t);
    if (!t) setShowToken(true);
  }, []);

  const load = useCallback(async () => {
    const [usersRes, visitsRes] = await Promise.all([
      fetch("/api/auth/users", { cache: "no-store", headers: storeHeaders() }),
      fetch("/api/auth/visits", { cache: "no-store", headers: storeHeaders() }),
    ]);
    const usersJson = (await usersRes.json()) as {
      users?: AuthUser[];
      error?: string;
    };
    if (!usersRes.ok) {
      throw new Error(usersJson.error || "Kunde inte hämta behöriga");
    }
    setUsers(usersJson.users || []);
    if (visitsRes.ok) {
      const visitsJson = (await visitsRes.json()) as { visits?: VisitRow[] };
      setVisits(visitsJson.visits || []);
    }
  }, []);

  useEffect(() => {
    void load().catch((e) =>
      setError(e instanceof Error ? e.message : "Fel")
    );
  }, [load]);

  function saveStoreToken() {
    const t = storeToken.trim();
    if (t) window.localStorage.setItem(STORE_TOKEN_KEY, t);
    else window.localStorage.removeItem(STORE_TOKEN_KEY);
    setInfo(
      t
        ? "Token sparad i din webbläsare – behöriga sparas permanent."
        : "Token borttagen."
    );
  }

  async function createUser() {
    setBusy(true);
    setError(null);
    setInfo(null);
    setCreated(null);
    try {
      const res = await fetch("/api/auth/users", {
        method: "POST",
        headers: storeHeaders(),
        body: JSON.stringify({ name, autoPassword: true }),
      });
      const json = (await res.json()) as {
        user?: AuthUser;
        password?: string;
        persisted?: boolean;
        persistError?: string | null;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Kunde inte ge access");
      setCreated({
        name: json.user?.name || name,
        password: json.password || "",
      });
      if (!json.persisted) {
        setInfo(
          "Access given nu, men spara en GitHub-token nedan så behörigheten ligger kvar permanent."
        );
        setShowToken(true);
      } else {
        setInfo("Personen har nu access och är sparad.");
      }
      setName("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Fel");
    } finally {
      setBusy(false);
    }
  }

  async function kickUser(u: AuthUser, ban: boolean) {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/auth/users", {
        method: "POST",
        headers: storeHeaders(),
        body: JSON.stringify({
          action: ban ? "kick_ban" : "kick",
          id: u.id,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Kunde inte sparka ut");
      setInfo(
        ban
          ? `${u.name} är utsparkad och avstängd.`
          : `${u.name} är utsparkad (måste logga in igen).`
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Fel");
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(u: AuthUser) {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/auth/users", {
        method: "PATCH",
        headers: storeHeaders(),
        body: JSON.stringify({ id: u.id, active: !u.active }),
      });
      const json = (await res.json()) as {
        error?: string;
        persisted?: boolean;
      };
      if (!res.ok) throw new Error(json.error || "Kunde inte uppdatera");
      setInfo(
        u.active
          ? `${u.name} har inte längre access.`
          : `${u.name} har access igen.`
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Fel");
    } finally {
      setBusy(false);
    }
  }

  async function removeAccess(u: AuthUser) {
    if (!window.confirm(`Ta bort ${u.name} helt? Personen kan då inte logga in.`)) {
      return;
    }
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/auth/users", {
        method: "DELETE",
        headers: storeHeaders(),
        body: JSON.stringify({ id: u.id }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Kunde inte ta bort");
      setInfo(`${u.name} är borttagen – ingen access.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Fel");
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword(u: AuthUser) {
    setBusy(true);
    setError(null);
    setInfo(null);
    setCreated(null);
    try {
      const res = await fetch("/api/auth/users", {
        method: "PATCH",
        headers: storeHeaders(),
        body: JSON.stringify({ id: u.id, resetPassword: true }),
      });
      const json = (await res.json()) as {
        user?: AuthUser;
        password?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Kunde inte återställa");
      setCreated({
        name: json.user?.name || u.name,
        password: json.password || "",
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Fel");
    } finally {
      setBusy(false);
    }
  }

  const allowed = users.filter((u) => u.active);
  const blocked = users.filter((u) => !u.active);

  return (
    <div className="history-overlay" role="dialog" aria-modal="true">
      <div className="history-panel rise">
        <div className="history-panel-top">
          <h2>Behörighet</h2>
          <div className="history-actions">
            <button type="button" className="history-btn" onClick={onClose}>
              Stäng
            </button>
          </div>
        </div>
        <p className="panel-lead">
          Bara du (Mikael) kan ändra Mikael’s tips. Inbjudna får endast spela –
          inte medlemmar, behörighet eller kontroll. De betalar per dag. Öppna{" "}
          <a href="/owner">Mikael’s kontroll</a>.
        </p>

        <div className="users-admin-form">
          <label>
            Namn på personen
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="t.ex. Anna"
              minLength={2}
            />
          </label>
          <button
            type="button"
            disabled={busy || name.trim().length < 2}
            onClick={() => void createUser()}
          >
            Ge access
          </button>
        </div>

        {error && <div className="status-banner error">{error}</div>}
        {info && <div className="status-banner ok">{info}</div>}
        {created && (
          <div className="created-creds">
            Skicka detta till <strong>{created.name}</strong>:
            <br />
            Namn: <code>{created.name}</code>
            <br />
            Lösenord: <code>{created.password}</code>
            <br />
            Länk: <code>https://tryckrad.vercel.app</code>
          </div>
        )}

        <h3 className="access-subhead">
          Har access ({allowed.length})
        </h3>
        <ul className="users-list">
          {allowed.map((u) => (
            <li key={u.id}>
              <div>
                <strong>{u.name}</strong>{" "}
                <span className="history-score">
                  {u.isOwner ? "huvudkonto" : "bara spel"}
                </span>
              </div>
              <div className="users-row-actions">
                <button
                  type="button"
                  disabled={busy || !!u.isOwner}
                  onClick={() => void kickUser(u, false)}
                >
                  Sparka ut
                </button>
                <button
                  type="button"
                  disabled={busy || !!u.isOwner}
                  onClick={() => void kickUser(u, true)}
                >
                  Sparka + stäng av
                </button>
                <button
                  type="button"
                  disabled={busy || !!u.isOwner}
                  onClick={() => void resetPassword(u)}
                >
                  Nytt lösenord
                </button>
                <button
                  type="button"
                  disabled={busy || !!u.isOwner}
                  onClick={() => void toggleActive(u)}
                >
                  Stäng av
                </button>
                <button
                  type="button"
                  disabled={busy || !!u.isOwner}
                  onClick={() => void removeAccess(u)}
                >
                  Ta bort
                </button>
              </div>
            </li>
          ))}
        </ul>

        {blocked.length > 0 && (
          <>
            <h3 className="access-subhead">
              Avstängda ({blocked.length})
            </h3>
            <ul className="users-list">
              {blocked.map((u) => (
                <li key={u.id} className="inactive">
                  <div>
                    <strong>{u.name}</strong>
                  </div>
                  <div className="users-row-actions">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void toggleActive(u)}
                    >
                      Ge access igen
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void removeAccess(u)}
                    >
                      Ta bort
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        <h3 className="access-subhead">
          IP på dem som tittar (bara du)
        </h3>
        <p className="panel-lead">
          Senaste inloggningar och besök. Syns bara för admin.
        </p>
        {visits.length === 0 ? (
          <p className="panel-lead">Inga besök loggade ännu.</p>
        ) : (
          <ul className="users-list visit-list">
            {visits.slice(0, 80).map((v) => (
              <li key={v.id}>
                <div>
                  <strong className="visit-ip">{v.ip}</strong>
                  <span className="history-score">
                    {" "}
                    · {v.userName || "okänd"} · {visitKindLabel(v.kind)}
                  </span>
                  <div className="reason">{formatVisitTime(v.at)}</div>
                </div>
              </li>
            ))}
          </ul>
        )}

        <div className="access-token-box">
          <button
            type="button"
            className="history-btn ghost"
            onClick={() => setShowToken((v) => !v)}
          >
            {showToken ? "Dölj" : "Visa"} permanent sparning
          </button>
          {showToken && (
            <div className="access-token-fields">
              <p className="panel-lead">
                En gång: skapa en GitHub-token med rättighet{" "}
                <strong>repo</strong> och klistra in den här. Då sparas vilka
                som får titta så det håller mellan uppdateringar.{" "}
                <a
                  href="https://github.com/settings/tokens/new?scopes=repo&description=tryckrad-behorighet"
                  target="_blank"
                  rel="noreferrer"
                >
                  Skapa token
                </a>
              </p>
              <label>
                GitHub-token
                <input
                  type="password"
                  value={storeToken}
                  onChange={(e) => setStoreToken(e.target.value)}
                  placeholder="ghp_…"
                  autoComplete="off"
                />
              </label>
              <button type="button" onClick={saveStoreToken}>
                Spara token i webbläsaren
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function fmtIceClock(iso: string): string {
  try {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Stockholm",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function IceFishingView({
  snap,
  onRefresh,
}: {
  snap: IceFishingSnapshot;
  onRefresh: () => void;
}) {
  const hour = snap.lastHour;
  const eight = snap.last8h;
  return (
    <div className="rise icefishing-view">
      <section className="panel">
        <h2>Ice Fishing · Svenska Spel</h2>
        <p className="panel-lead">
          Live casino på Svenska Spel (Evolution-bord {snap.tableId}). Status
          hämtas bara när den här vyn är öppen – ingen bakgrundsuppdatering.
        </p>
        <div className="icefishing-actions">
          <a
            className="product-btn"
            href={snap.playUrl}
            target="_blank"
            rel="noreferrer"
          >
            Öppna Ice Fishing
          </a>
          <button type="button" className="product-btn" onClick={onRefresh}>
            Uppdatera nu
          </button>
        </div>
        {snap.latest ? (
          <p className="reason">
            Senaste runda {fmtIceClock(snap.latest.settledAt)} ·{" "}
            {iceFishingSectorLabel(snap.latest.sector)} ·{" "}
            {String(snap.latest.multiplier).replace(".", ",")}x
          </p>
        ) : (
          <p className="panel-lead">Ingen avslutad runda hittades just nu.</p>
        )}
      </section>

      <section className="panel">
        <h2>Senaste timmen</h2>
        <p className="panel-lead">{hour.note}</p>
        <div className="icefishing-stats">
          <div>
            <strong>{hour.rounds}</strong>
            <span>rundor</span>
          </div>
          <div>
            <strong>{hour.bonuses}</strong>
            <span>bonus</span>
          </div>
          <div>
            <strong>
              {hour.peakMultiplier != null
                ? `${String(hour.peakMultiplier).replace(".", ",")}x`
                : "–"}
            </strong>
            <span>högsta</span>
          </div>
          <div>
            <strong>
              {hour.bonusPct != null
                ? `${String(hour.bonusPct).replace(".", ",")} %`
                : "–"}
            </strong>
            <span>bonusandel</span>
          </div>
        </div>
        <ul className="icefishing-split">
          <li>Löv 1 · {hour.leaf1}</li>
          <li>Löv 2 · {hour.leaf2}</li>
          <li>Lil&apos; Blues · {hour.lilBlues}</li>
          <li>Big Oranges · {hour.bigOranges}</li>
          <li>Huge Reds · {hour.hugeReds}</li>
        </ul>
        {hour.topRounds.length > 0 && (
          <>
            <h3>Högsta senaste timmen</h3>
            <ol className="oddset-cards-list">
              {hour.topRounds.map((r) => (
                <li key={`top-${r.id}`}>
                  <span className="oddset-cards-match">
                    {fmtIceClock(r.settledAt)} · {iceFishingSectorLabel(r.sector)}
                  </span>
                  <span className="oddset-cards-meta">
                    {String(r.multiplier).replace(".", ",")}x
                  </span>
                </li>
              ))}
            </ol>
          </>
        )}
        {hour.recentRounds.length > 0 && (
          <>
            <h3>Senaste rundorna</h3>
            <ol className="oddset-cards-list">
              {hour.recentRounds.map((r) => (
                <li key={`rec-${r.id}`}>
                  <span className="oddset-cards-match">
                    {fmtIceClock(r.settledAt)} · {iceFishingSectorLabel(r.sector)}
                  </span>
                  <span className="oddset-cards-meta">
                    {String(r.multiplier).replace(".", ",")}x
                  </span>
                </li>
              ))}
            </ol>
          </>
        )}
      </section>

      <section
        className={`panel icefishing-hit ${eight.hit100 ? "yes" : "no"}`}
      >
        <h2>Minst 100x senaste 8 timmarna</h2>
        <p className="icefishing-hit-answer">
          {eight.hit100 ? "Ja" : "Nej"}
        </p>
        <p className="panel-lead">{eight.note}</p>
        <p className="reason">
          {eight.rounds} rundor i fönstret
          {eight.peakMultiplier != null
            ? ` · högsta ${String(eight.peakMultiplier).replace(".", ",")}x`
            : ""}
        </p>
        {eight.hits.length > 0 && (
          <ol className="oddset-cards-list">
            {eight.hits.map((r) => (
              <li key={`hit-${r.id}`}>
                <span className="oddset-cards-match">
                  {fmtTime(r.settledAt)} · {iceFishingSectorLabel(r.sector)}
                </span>
                <span className="oddset-cards-meta">
                  {String(r.multiplier).replace(".", ",")}x
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {snap.dayparts && (
        <>
          <section className="panel">
            <h2>När fiskarna kommer</h2>
            <p className="panel-lead">{snap.dayparts.fishNote}</p>
            <p className="reason">
              Underlag: {snap.dayparts.sampleRounds} rundor
              {snap.dayparts.sampleDays != null
                ? ` · ${String(snap.dayparts.sampleDays).replace(".", ",")} dygn`
                : ""}
              {snap.dayparts.currentHour?.fishPct != null
                ? ` · nuvarande timme ${snap.dayparts.currentHour.label}: ${String(snap.dayparts.currentHour.fishPct).replace(".", ",")} % fisk`
                : ""}
            </p>
            {snap.dayparts.bestFishHours.length > 0 && (
              <ol className="oddset-cards-list">
                {snap.dayparts.bestFishHours.map((h, i) => (
                  <li key={`fish-${h.hour}`}>
                    <span className="oddset-cards-match">
                      {i + 1}. {h.label}
                    </span>
                    <span className="oddset-cards-meta">
                      {h.fishPct != null
                        ? `${String(h.fishPct).replace(".", ",")} %`
                        : "–"}{" "}
                      · {h.fish}/{h.rounds} fisk
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className="panel">
            <h2>När största utdelningen sker</h2>
            <p className="panel-lead">{snap.dayparts.payoutNote}</p>
            {snap.dayparts.bestPayoutHours.length > 0 && (
              <ol className="oddset-cards-list">
                {snap.dayparts.bestPayoutHours.map((h, i) => (
                  <li key={`pay-${h.hour}`}>
                    <span className="oddset-cards-match">
                      {i + 1}. {h.label}
                    </span>
                    <span className="oddset-cards-meta">
                      högsta{" "}
                      {h.peakMultiplier != null
                        ? `${String(h.peakMultiplier).replace(".", ",")}x`
                        : "–"}
                      {h.hit100 ? ` · ${h.hit100}×100x` : ""}
                      {h.avgMultiplier != null
                        ? ` · snitt ${String(h.avgMultiplier).replace(".", ",")}x`
                        : ""}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            <div className="icefishing-hour-table-wrap">
              <table className="icefishing-hour-table">
                <thead>
                  <tr>
                    <th>Tid</th>
                    <th>Fisk</th>
                    <th>Snitt</th>
                    <th>Högsta</th>
                    <th>100x</th>
                  </tr>
                </thead>
                <tbody>
                  {snap.dayparts.hours.map((h) => {
                    const fishTop = snap.dayparts.bestFishHours.some(
                      (x) => x.hour === h.hour
                    );
                    const payTop = snap.dayparts.bestPayoutHours.some(
                      (x) => x.hour === h.hour
                    );
                    return (
                      <tr
                        key={`hr-${h.hour}`}
                        className={
                          fishTop || payTop ? "icefishing-hour-hot" : undefined
                        }
                      >
                        <td>{h.label}</td>
                        <td>
                          {h.fishPct != null
                            ? `${String(h.fishPct).replace(".", ",")} %`
                            : "–"}
                        </td>
                        <td>
                          {h.avgMultiplier != null
                            ? `${String(h.avgMultiplier).replace(".", ",")}x`
                            : "–"}
                        </td>
                        <td>
                          {h.peakMultiplier != null
                            ? `${String(h.peakMultiplier).replace(".", ",")}x`
                            : "–"}
                        </td>
                        <td>{h.hit100}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="reason">{snap.dayparts.disclaimer}</p>
          </section>

          {snap.timeTheories && (
            <>
              <section className="panel">
                <h2>Dubbel över 100x</h2>
                <p className="panel-lead">{snap.timeTheories.uniqueDoubleNote}</p>
                <p className="reason">
                  Två 100x+ inom 15 min. Underlag{" "}
                  {snap.timeTheories.sampleRounds} rundor
                  {snap.timeTheories.sampleDays != null
                    ? ` · ${String(snap.timeTheories.sampleDays).replace(".", ",")} dygn`
                    : ""}
                  .
                </p>
                {snap.timeTheories.doubles.length > 0 ? (
                  <ol className="oddset-cards-list">
                    {snap.timeTheories.doubles.map((d) => (
                      <li
                        key={`${d.first.settledAt}-${d.second.settledAt}`}
                      >
                        <span className="oddset-cards-match">
                          {fmtTime(d.first.settledAt)} · {d.first.clock}{" "}
                          {iceFishingSectorLabel(d.first.sector)}{" "}
                          {String(d.first.multiplier).replace(".", ",")}x
                          {" → "}
                          {d.second.clock}{" "}
                          {iceFishingSectorLabel(d.second.sector)}{" "}
                          {String(d.second.multiplier).replace(".", ",")}x
                        </span>
                        <span className="oddset-cards-meta">
                          {String(d.gapMin).replace(".", ",")} min
                          {d.sameFish ? " · samma fisk" : ""}
                          {d.sameMultiplier ? " · samma x" : ""}
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="panel-lead">Ingen dubbel i urvalet just nu.</p>
                )}
              </section>

              <section className="panel">
                <h2>Teorier om tiden</h2>
                <p className="panel-lead">
                  Olika sätt att läsa klocka, veckodag och månad – och vad
                  historiken faktiskt visar.
                </p>
                <ul className="icefishing-theory-list">
                  {snap.timeTheories.theories.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
                {snap.timeTheories.weekdays.length > 0 && (
                  <>
                    <h3>Per veckodag</h3>
                    <div className="icefishing-hour-table-wrap">
                      <table className="icefishing-hour-table">
                        <thead>
                          <tr>
                            <th>Dag</th>
                            <th>Fisk</th>
                            <th>100x</th>
                            <th>Högsta</th>
                          </tr>
                        </thead>
                        <tbody>
                          {snap.timeTheories.weekdays.map((d) => (
                            <tr key={d.key}>
                              <td>{d.label}</td>
                              <td>
                                {d.fishPct != null
                                  ? `${String(d.fishPct).replace(".", ",")} %`
                                  : "–"}
                              </td>
                              <td>{d.hit100}</td>
                              <td>
                                {d.peakMultiplier != null
                                  ? `${String(d.peakMultiplier).replace(".", ",")}x`
                                  : "–"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
                {snap.timeTheories.months.length > 0 && (
                  <>
                    <h3>Per månad</h3>
                    <div className="icefishing-hour-table-wrap">
                      <table className="icefishing-hour-table">
                        <thead>
                          <tr>
                            <th>Månad</th>
                            <th>Fisk</th>
                            <th>100x</th>
                            <th>Högsta</th>
                          </tr>
                        </thead>
                        <tbody>
                          {snap.timeTheories.months.map((d) => (
                            <tr key={d.key}>
                              <td>{d.label}</td>
                              <td>
                                {d.fishPct != null
                                  ? `${String(d.fishPct).replace(".", ",")} %`
                                  : "–"}
                              </td>
                              <td>{d.hit100}</td>
                              <td>
                                {d.peakMultiplier != null
                                  ? `${String(d.peakMultiplier).replace(".", ",")}x`
                                  : "–"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
                <p className="reason">{snap.timeTheories.disclaimer}</p>
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}

export default function App() {
  const [product, setProduct] = useState<ProductKind>("topptipset");
  const [data, setData] = useState<ApiResponse | null>(null);
  const [oddset, setOddset] = useState<OddsetDayTip | null>(null);
  const [v75, setV75] = useState<V75DayTip | null>(null);
  const [tvilling, setTvilling] = useState<TvillingDayTip | null>(null);
  const [iceFishing, setIceFishing] = useState<IceFishingSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedDraw, setSelectedDraw] = useState<number | null>(null);
  const [selectedSystem, setSelectedSystem] = useState(() =>
    defaultSystemIndex("topptipset")
  );
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState<TipHistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [showUsers, setShowUsers] = useState(false);
  const selectedDrawRef = useRef<number | null>(null);
  /** Ökar vid produktbyte / ny hämtning – ogiltigförklarar in-flight svar. */
  const loadGenRef = useRef(0);
  selectedDrawRef.current = selectedDraw;

  const switchProduct = useCallback((next: ProductKind) => {
    if (next === product) return;
    loadGenRef.current += 1;
    setProduct(next);
    setLoading(true);
    setError(null);
    // Rensa fel produkt så tippet inte “försvinner” / visar fel omgång
    if (next === "oddset" || next === "hockey9") {
      setOddset(null);
      setData(null);
      setV75(null);
      setTvilling(null);
      setIceFishing(null);
    } else if (next === "v75" || next === "v64") {
      setV75(null);
      setData(null);
      setOddset(null);
      setTvilling(null);
      setIceFishing(null);
    } else if (next === "tvilling") {
      setTvilling(null);
      setData(null);
      setOddset(null);
      setV75(null);
      setIceFishing(null);
    } else if (next === "icefishing") {
      setIceFishing(null);
      setData(null);
      setOddset(null);
      setV75(null);
      setTvilling(null);
    } else if (next === "mallar") {
      setData(null);
      setOddset(null);
      setV75(null);
      setTvilling(null);
      setIceFishing(null);
    } else {
      setData(null);
      setOddset(null);
      setV75(null);
      setTvilling(null);
      setIceFishing(null);
    }
    setSelectedDraw(null);
    setSelectedSystem(defaultSystemIndex(next));
  }, [product]);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" });
        if (!res.ok) {
          if (res.status === 401) {
            const j = (await res.json().catch(() => null)) as {
              code?: string;
            } | null;
            if (j?.code === "kicked") {
              window.location.href = "/login";
            }
          }
          return;
        }
        const json = (await res.json()) as { user?: AuthUser | null };
        if (json.user) setAuthUser(json.user);
      } catch {
        /* ignore */
      }
    })();
  }, []);

  // Om ägaren sparkar ut dig → utloggning
  useEffect(() => {
    if (!authUser) return;
    const id = window.setInterval(() => {
      void fetch("/api/auth/me", { cache: "no-store" }).then(async (res) => {
        if (res.status === 401) {
          const j = (await res.json().catch(() => null)) as {
            code?: string;
          } | null;
          if (j?.code === "kicked") window.location.href = "/login";
        }
      });
    }, 45_000);
    return () => window.clearInterval(id);
  }, [authUser]);

  useEffect(() => {
    if (!authUser) return;
    void fetch("/api/auth/visits", {
      method: "POST",
      headers: storeHeaders(),
      body: JSON.stringify({ path: window.location.pathname || "/" }),
    }).catch(() => {
      /* ignore */
    });
  }, [authUser]);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  }

  const loadProduct = useCallback(
    async (opts: { silent?: boolean; resetSelection?: boolean }) => {
      const silent = opts.silent === true;
      const forProduct = product;
      const gen = ++loadGenRef.current;
      const isCurrent = () => gen === loadGenRef.current;

      try {
        if (!silent) {
          setLoading(true);
          setError(null);
          if (opts.resetSelection !== false) setSelectedDraw(null);
        } else {
          setRefreshing(true);
        }

        if (forProduct === "mallar") {
          // Hub-sida – ingen API-hämtning
          if (!isCurrent()) return;
        } else if (forProduct === "icefishing") {
          // Bara när Ice Fishing-vyn är öppen – ingen bakgrundspoll
          const res = await fetch("/api/ice-fishing", { cache: "no-store" });
          if (!isCurrent()) return;
          const json = (await res.json()) as IceFishingSnapshot & {
            error?: string;
          };
          if (!isCurrent()) return;
          if (!res.ok)
            throw new Error(json.error || "Kunde inte hämta Ice Fishing");
          setIceFishing(json);
        } else if (forProduct === "v75" || forProduct === "v64") {
          const label = forProduct === "v64" ? "V64" : "V75";
          const res = await fetch(`/api/${forProduct}`, {
            cache: "no-store",
          });
          if (!isCurrent()) return;
          const json = (await res.json()) as V75DayTip & {
            error?: string;
            fresh?: boolean;
          };
          if (!isCurrent()) return;
          if (!res.ok)
            throw new Error(json.error || `Kunde inte hämta ${label}`);
          const tip = { ...json, product: json.product || label };
          setV75(tip);
          const atgPicks = atgTipToHistoryPicks(tip);
          if (atgPicks.length) {
            saveLocalHistoryPicks([
              ...loadLocalHistoryPicks(),
              ...atgPicks,
            ]);
          }
        } else if (forProduct === "tvilling") {
          const res = await fetch("/api/tvilling", {
            cache: "no-store",
          });
          if (!isCurrent()) return;
          const json = (await res.json()) as TvillingDayTip & {
            error?: string;
            fresh?: boolean;
          };
          if (!isCurrent()) return;
          if (!res.ok)
            throw new Error(json.error || "Kunde inte hämta Tvilling");
          setTvilling(json);
          const twinPicks = tvillingTipToHistoryPicks(json);
          if (twinPicks.length) {
            saveLocalHistoryPicks([
              ...loadLocalHistoryPicks(),
              ...twinPicks,
            ]);
          }
        } else if (forProduct === "oddset" || forProduct === "hockey9") {
          const localTips = loadOddsetLocalTips();
          const localLessons = loadOddsetLocalLessons();
          const res = await fetch("/api/oddset", {
            method: "POST",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              clientTips: localTips.map((t) => ({
                ...t,
                tippedAt: t.tippedAt,
              })),
              clientLessons: localLessons,
            }),
          });
          if (!isCurrent()) return;
          const json = (await res.json()) as OddsetDayTip & {
            error?: string;
            fresh?: boolean;
          };
          if (!isCurrent()) return;
          if (!res.ok) throw new Error(json.error || "Kunde inte hämta Oddset");
          const tippedAt = json.generatedAt || new Date().toISOString();
          const fromSelected: OddsetTrackedTip[] = (json.selected || []).map(
            (c) => ({
              ...c,
              tippedAt,
              outcome: "pending" as const,
              homeGoals: null,
              awayGoals: null,
              totalGoals: null,
              settledAt: null,
              resultNote: null,
            })
          );
          const merged = mergeOddsetTracked(
            localTips,
            fromSelected,
            json.tracked
          );
          saveOddsetLocalTips(merged);
          saveOddsetLocalLessons([
            ...localLessons,
            ...(json.learning?.lessons || []),
          ]);
          saveLocalHistoryPicks([
            ...loadLocalHistoryPicks(),
            ...oddsetToHistoryPicks(merged, tippedAt),
          ]);
          if (!isCurrent()) return;
          setOddset({ ...json, tracked: merged });
        } else {
          const res = await fetch(`/api/draws?product=${forProduct}`, {
            cache: "no-store",
          });
          if (!isCurrent()) return;
          const json = (await res.json()) as ApiResponse;
          if (!isCurrent()) return;
          if (!res.ok) throw new Error(json.error || "Kunde inte hämta data");
          const keep = selectedDrawRef.current;
          setData({ ...json, product: forProduct });
          if (opts.resetSelection === false && keep != null) {
            const still =
              json.draws.some((d) => d.drawNumber === keep)
                ? keep
                : json.draws[0]?.drawNumber ?? null;
            setSelectedDraw(still);
          } else {
            setSelectedDraw(json.draws[0]?.drawNumber ?? null);
            setSelectedSystem(defaultSystemIndex(forProduct));
          }
          const tippedAt = json.generatedAt || new Date().toISOString();
          const drawPicks = (json.draws || []).flatMap((d) =>
            drawToHistoryPicks(d, tippedAt)
          );
          saveLocalHistoryPicks([
            ...loadLocalHistoryPicks(),
            ...drawPicks,
          ]);
        }
      } catch (e) {
        if (!isCurrent()) return;
        if (!silent) {
          setError(e instanceof Error ? e.message : "Nätverksfel");
        }
      } finally {
        if (!isCurrent()) return;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [product]
  );

  useEffect(() => {
    void loadProduct({ resetSelection: true });
    return () => {
      // Avbryt state-uppdateringar från föregående produkts hämtning
      loadGenRef.current += 1;
    };
  }, [loadProduct]);

  /** Tipprader från tippvyn – Powerplay #4826, Oddset, V75/V64 m.m. */
  const historySeedPicks = useMemo(() => {
    const out: HistoryPick[] = [];
    if (data?.draws?.length) {
      const at = data.generatedAt || new Date().toISOString();
      for (const d of data.draws) {
        out.push(...drawToHistoryPicks(d, at));
      }
    }
    const oddsetLocal = loadOddsetLocalTips();
    if (oddsetLocal.length) {
      out.push(
        ...oddsetToHistoryPicks(
          oddsetLocal,
          oddset?.generatedAt || new Date().toISOString()
        )
      );
    } else if (oddset?.tracked?.length) {
      out.push(
        ...oddsetToHistoryPicks(
          oddset.tracked,
          oddset.generatedAt || new Date().toISOString()
        )
      );
    }
    if (v75) {
      out.push(...atgTipToHistoryPicks(v75));
    }
    if (tvilling) {
      out.push(...tvillingTipToHistoryPicks(tvilling));
    }
    return out;
  }, [data, oddset, v75, tvilling]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      // Tippen som syns i tippvyn måste följa med till resultatbiblioteket
      const fromDraws =
        data?.draws?.length
          ? data.draws.flatMap((d) =>
              drawToHistoryPicks(d, data.generatedAt || new Date().toISOString())
            )
          : [];
      const fromOddset = oddsetToHistoryPicks(
        mergeOddsetTracked(loadOddsetLocalTips(), oddset?.tracked),
        oddset?.generatedAt || new Date().toISOString()
      );
      const fromAtg = v75 ? atgTipToHistoryPicks(v75) : [];
      const fromTvilling = tvilling ? tvillingTipToHistoryPicks(tvilling) : [];
      const local = mergeHistoryPickLists(
        loadLocalHistoryPicks(),
        fromDraws,
        fromOddset,
        fromAtg,
        fromTvilling,
        historySeedPicks
      );
      if (local.length) saveLocalHistoryPicks(local);

      const res = await fetch("/api/history", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ picks: local }),
      });
      const json = (await res.json()) as TipHistoryResponse & {
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "Kunde inte hämta historik");
      // Merga – skriv aldrig över lokala/tipp-rader (t.ex. #4826)
      const merged = mergeHistoryPickLists(
        local,
        json.picks || [],
        fromDraws,
        fromOddset,
        fromAtg,
        fromTvilling,
        historySeedPicks
      );
      saveLocalHistoryPicks(merged);

      const viewModel = buildHistoryViewModel(merged, json.games);
      recordHistoryIntoStats(viewModel.picks, viewModel.games);

      // Spegla settlade Oddset-rader tillbaka till Oddset-localStorage
      const settledOddset = merged.filter(
        (p) => p.product === "oddset" || p.product === "hockey_1x2"
      );
      if (settledOddset.length) {
        const byEvent = new Map(
          settledOddset.map((p) => [
            p.id,
            p,
          ])
        );
        const tips = loadOddsetLocalTips().map((t) => {
          const id =
            t.market === "1x2"
              ? `oddset:${t.eventId}:1x2:${t.pick1x2 || "1"}`
              : t.market === "red_card"
                ? `oddset:${t.eventId}:red_card`
                : t.market === "yellow_cards"
                  ? `oddset:${t.eventId}:yellow_cards:${t.line ?? "?"}`
                  : t.market === "corners"
                    ? `oddset:${t.eventId}:corners:${t.line ?? "?"}`
                    : t.market === "fh_goals"
                      ? `oddset:${t.eventId}:fh_goals:${t.line ?? "?"}`
                      : t.market === "fh_red_card"
                        ? `oddset:${t.eventId}:fh_red_card`
                        : t.market === "fh_yellow_cards"
                          ? `oddset:${t.eventId}:fh_yellow_cards:${t.line ?? "?"}`
                          : t.market === "fh_corners"
                            ? `oddset:${t.eventId}:fh_corners:${t.line ?? "?"}`
                            : `oddset:${t.eventId}:over`;
          const h = byEvent.get(id);
          if (!h) return t;
          if (h.status !== "won" && h.status !== "lost" && h.status !== "live") {
            return t;
          }
          const [hg, ag] = (h.actual || "").split("-").map(Number);
          return {
            ...t,
            outcome: h.status,
            homeGoals: Number.isFinite(hg) ? hg : t.homeGoals,
            awayGoals: Number.isFinite(ag) ? ag : t.awayGoals,
            totalGoals:
              Number.isFinite(hg) && Number.isFinite(ag)
                ? hg + ag
                : t.totalGoals,
            settledAt:
              h.status === "won" || h.status === "lost"
                ? h.settledAt || t.settledAt || new Date().toISOString()
                : null,
            resultNote: h.resultNote || t.resultNote,
          };
        });
        saveOddsetLocalTips(tips);
        if (oddset) {
          setOddset({
            ...oddset,
            tracked: mergeOddsetTracked(tips, oddset.tracked),
          });
        }
      }

      setHistory(viewModel);
    } catch {
      const picks = mergeHistoryPickLists(
        loadLocalHistoryPicks(),
        historySeedPicks
      );
      const fallback = buildHistoryViewModel(picks);
      recordHistoryIntoStats(fallback.picks, fallback.games);
      setHistory(fallback);
    } finally {
      setHistoryLoading(false);
    }
  }, [data, oddset, v75, tvilling, historySeedPicks]);

  const openHistory = useCallback(() => {
    setShowHistory(true);
    setHistoryLoading(true);
    // Värm PP/Topp + settla Oddset (färdigspelade via Flashscore)
    // innan resultatbiblioteket byggs.
    void (async () => {
      try {
        const tippedAt = new Date().toISOString();
        if (historySeedPicks.length) {
          saveLocalHistoryPicks([
            ...loadLocalHistoryPicks(),
            ...historySeedPicks,
          ]);
        }

        // Oddset/Hockey: settla utan full fresh-analys (snabbare Resultat)
        try {
          const localOddset = loadOddsetLocalTips();
          const oddRes = await fetch("/api/oddset", {
            method: "POST",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              clientTips: localOddset,
              clientLessons: loadOddsetLocalLessons(),
            }),
          });
          if (oddRes.ok) {
            const oddJson = (await oddRes.json()) as OddsetDayTip;
            const mergedTips = mergeOddsetTracked(
              localOddset,
              oddJson.tracked
            );
            saveOddsetLocalTips(mergedTips);
            saveLocalHistoryPicks([
              ...loadLocalHistoryPicks(),
              ...oddsetToHistoryPicks(
                mergedTips,
                oddJson.generatedAt || tippedAt
              ),
            ]);
            if (oddset || product === "oddset" || product === "hockey9") {
              setOddset({
                ...(oddJson as OddsetDayTip),
                tracked: mergedTips,
              });
            }
          }
        } catch {
          /* ignore */
        }

        // light=1 räcker för Resultat (facit/pick) – undvik tung fullanalys
        const [
          ppRes,
          toppRes,
          strykRes,
          euroRes,
          malRes,
          v75Res,
          v64Res,
          twinRes,
        ] = await Promise.all([
          fetch("/api/draws?product=powerplay&light=1", { cache: "no-store" }),
          fetch("/api/draws?product=topptipset&light=1", { cache: "no-store" }),
          fetch("/api/draws?product=stryktipset&light=1", {
            cache: "no-store",
          }),
          fetch("/api/draws?product=europatipset&light=1", {
            cache: "no-store",
          }),
          fetch("/api/draws?product=maltipset&light=1", { cache: "no-store" }),
          fetch("/api/v75", { cache: "no-store" }),
          fetch("/api/v64", { cache: "no-store" }),
          fetch("/api/tvilling", { cache: "no-store" }),
        ]);
        const extra: HistoryPick[] = [];
        for (const res of [ppRes, toppRes, strykRes, euroRes, malRes]) {
          if (!res.ok) continue;
          const json = (await res.json()) as {
            generatedAt?: string;
            draws?: DrawBundle[];
          };
          const at = json.generatedAt || tippedAt;
          for (const d of json.draws || []) {
            extra.push(...drawToHistoryPicks(d, at));
          }
        }
        for (const res of [v75Res, v64Res]) {
          if (!res.ok) continue;
          try {
            const json = (await res.json()) as V75DayTip;
            extra.push(...atgTipToHistoryPicks(json));
          } catch {
            /* ignore */
          }
        }
        if (twinRes.ok) {
          try {
            const json = (await twinRes.json()) as TvillingDayTip;
            extra.push(...tvillingTipToHistoryPicks(json));
          } catch {
            /* ignore */
          }
        }
        if (extra.length) {
          saveLocalHistoryPicks([...loadLocalHistoryPicks(), ...extra]);
        }
      } catch {
        /* ignore */
      }
      await loadHistory();
    })();
  }, [loadHistory, historySeedPicks, oddset, product]);

  const draw = useMemo(() => {
    if (!data || data.product !== product) return null;
    return (
      data.draws.find((d) => d.drawNumber === selectedDraw) ??
      data.draws[0] ??
      null
    );
  }, [data, selectedDraw, product]);

  const v75Matches =
    !!v75 &&
    (product === "v75" || product === "v64") &&
    (!v75.product || v75.product === (product === "v64" ? "V64" : "V75"));
  const tvillingMatches = !!tvilling && product === "tvilling";
  const iceFishingMatches = !!iceFishing && product === "icefishing";
  const drawsMatch = !!data && data.product === product;
  const contentPending =
    product !== "mallar" &&
    !error &&
    (loading ||
      ((product === "oddset" || product === "hockey9") && !oddset) ||
      ((product === "v75" || product === "v64") && !v75Matches) ||
      (product === "tvilling" && !tvillingMatches) ||
      (product === "icefishing" && !iceFishingMatches) ||
      (product !== "oddset" &&
        product !== "hockey9" &&
        product !== "v75" &&
        product !== "v64" &&
        product !== "tvilling" &&
        product !== "icefishing" &&
        !drawsMatch));

  useEffect(() => {
    setSelectedSystem(defaultSystemIndex(product));
  }, [selectedDraw, product]);

  useEffect(() => {
    const menu = document.querySelector(".top-menu-fixed");
    if (!(menu instanceof HTMLElement)) return;
    const apply = () => {
      document.documentElement.style.setProperty(
        "--top-menu-height",
        `${Math.ceil(menu.getBoundingClientRect().height)}px`
      );
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(menu);
    window.addEventListener("resize", apply);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", apply);
    };
  }, [product, authUser]);

  const scrollToAnalysisTips = () => {
    const el = document.getElementById("analysis-tips");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    // Tips visas per omgång – se till att draw-vyn är synlig
    document
      .querySelector(".analysis-tips-coupon")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="app-shell">
      <div className="top-menu-fixed" role="navigation" aria-label="Huvudmeny">
        <div className="product-switch top-menu-row" role="tablist" aria-label="Produkt">
          <button
            type="button"
            className="product-btn history-launch"
            onClick={openHistory}
            title="Gamla resultat – tips med rätt/fel i 8 timmar efter färdigt spel"
          >
            <span className="btn-label-full">Gamla resultat</span>
            <span className="btn-label-short">Resultat</span>
          </button>
          <button
            type="button"
            className="product-btn tips-launch"
            onClick={scrollToAnalysisTips}
            disabled={
              product === "oddset" ||
              product === "hockey9" ||
              product === "v75" ||
              product === "v64" ||
              product === "tvilling" ||
              product === "icefishing" ||
              product === "mallar"
            }
            title="Hoppa till 1X2-tips från analys"
          >
            1X2
          </button>
          {DRAW_PRODUCTS.map((p) => (
            <button
              key={p}
              type="button"
              className={`product-btn ${product === p ? "active" : ""}`}
              onClick={() => switchProduct(p)}
            >
              <span className="btn-label-full">{productLabel(p)}</span>
              <span className="btn-label-short">
                {p === "topptipset"
                  ? "Topp"
                  : p === "powerplay"
                    ? "PP"
                    : p === "stryktipset"
                      ? "Stryk"
                      : p === "europatipset"
                        ? "Europa"
                        : "Mål"}
              </span>
            </button>
          ))}
          <button
            type="button"
            className={`product-btn ${product === "oddset" ? "active" : ""}`}
            onClick={() => switchProduct("oddset")}
          >
            Oddset
          </button>
          <button
            type="button"
            className={`product-btn ${product === "hockey9" ? "active" : ""}`}
            onClick={() => switchProduct("hockey9")}
          >
            <span className="btn-label-full">Hockey 9</span>
            <span className="btn-label-short">H9</span>
          </button>
          <button
            type="button"
            className={`product-btn ${product === "v75" ? "active" : ""}`}
            onClick={() => switchProduct("v75")}
          >
            V75
          </button>
          <button
            type="button"
            className={`product-btn ${product === "v64" ? "active" : ""}`}
            onClick={() => switchProduct("v64")}
          >
            V64
          </button>
          <button
            type="button"
            className={`product-btn ${product === "tvilling" ? "active" : ""}`}
            onClick={() => switchProduct("tvilling")}
          >
            <span className="btn-label-full">Tvilling</span>
            <span className="btn-label-short">Tvil</span>
          </button>
          <button
            type="button"
            className={`product-btn ${product === "icefishing" ? "active" : ""}`}
            onClick={() => switchProduct("icefishing")}
            title="Ice Fishing · Svenska Spel Live Casino"
          >
            <span className="btn-label-full">Ice Fishing</span>
            <span className="btn-label-short">Ice</span>
          </button>
          <button
            type="button"
            className={`product-btn mallar-launch ${
              product === "mallar" ? "active" : ""
            }`}
            onClick={() => switchProduct("mallar")}
            title="Alla rättningsmallar (8+ rätt)"
          >
            <span className="btn-label-full">Mallar</span>
            <span className="btn-label-short">Mallar</span>
          </button>
          {authUser?.isOwner && (
            <a
              className="product-btn"
              href="/owner"
              title="Din kontrollsida – konton, kick & provision"
            >
              <span className="btn-label-full">Min kontroll</span>
              <span className="btn-label-short">Kontroll</span>
            </a>
          )}
          {authUser?.isOwner && (
            <button
              type="button"
              className="product-btn"
              onClick={() => setShowUsers(true)}
              title="Styr vilka som får öppna appen"
            >
              <span className="btn-label-full">Behörighet</span>
              <span className="btn-label-short">Access</span>
            </button>
          )}
          {authUser && (
            <button
              type="button"
              className="product-btn menu-logout"
              onClick={() => void logout()}
              title={`Inloggad som ${authUser.name}`}
            >
              <span className="btn-label-full">Logga ut</span>
              <span className="btn-label-short">Ut</span>
            </button>
          )}
        </div>
      </div>

      {product === "oddset" && oddset && !contentPending && !error && (
        <OddsetTopSearch tip={oddset} />
      )}

      <header className={`brand-bar${product === "oddset" ? " brand-bar-compact" : ""}`}>
        <div>
          <h1 className="brand-mark">
            Mikael’s <span>tips</span>
          </h1>
          {product === "icefishing" ? (
            <p className="brand-tag">
              Ice Fishing från Svenska Spel Live Casino. Senaste timmen och
              100x senaste 8 h hämtas bara när du öppnar den här vyn.
            </p>
          ) : product !== "oddset" ? (
            <p className="brand-tag">
              Tips uppdateras när du öppnar appen (PP/Topp golv 2 000 kr, övriga
              3 000 kr). Tryck på Gamla resultat för rätt/fel – syns 8 h efter
              start/klart. Powerplay/Topptipset lär av missar. Stryk/Mål:
              lagnyheter ca 15 min före avspark.
            </p>
          ) : null}
        </div>
        <div className="meta-chip">
          {authUser && (
            <span className="user-chip">
              Inloggad: <strong>{authUser.name}</strong>
              {authUser.isOwner ? " · huvudkonto" : ""}
            </span>
          )}{" "}
          {product === "mallar"
            ? "Rättningsmallar · Topp, PP, Hockey 9, Stryk, Europa"
            : product === "v75" || product === "v64"
              ? v75
                ? `Uppdaterad ${fmtTime(v75.generatedAt)} · ${
                    v75.product || (product === "v64" ? "V64" : "V75")
                  } ${v75.playDate}`
                : `Hämtar ${product === "v64" ? "V64" : "V75"}…`
                : product === "tvilling"
                ? tvilling
                  ? `Uppdaterad ${fmtTime(tvilling.generatedAt)} · Tvilling ${tvilling.playDate}`
                  : "Hämtar Tvilling…"
                : product === "icefishing"
                  ? iceFishing
                    ? `Uppdaterad ${fmtTime(iceFishing.generatedAt)} · Ice Fishing`
                    : "Hämtar Ice Fishing…"
                : product === "oddset" || product === "hockey9"
                  ? oddset
                    ? `Uppdaterad ${fmtTime(oddset.generatedAt)} · ${
                        product === "hockey9" ? "Hockey 9" : "Oddset"
                      } ${oddset.playDate}`
                    : product === "hockey9"
                      ? "Hämtar Hockey 9…"
                      : "Hämtar Oddset…"
                  : data
                    ? `Uppdaterad ${fmtTime(data.generatedAt)} · ${data.draws.length} omgångar`
                    : "Hämtar Svenska Spel…"}
          {refreshing ? " · uppdaterar…" : ""}
        </div>
      </header>

      {showHistory && (
        <HistoryView
          history={history}
          seedPicks={historySeedPicks}
          initialLibrary={
            product === "powerplay" ||
            product === "topptipset" ||
            product === "stryktipset" ||
            product === "europatipset" ||
            product === "maltipset" ||
            product === "oddset"
              ? product
              : product === "hockey9"
                ? "hockey_1x2"
                : null
          }
          loading={historyLoading}
          onClose={() => setShowHistory(false)}
          onRefresh={() => void loadHistory()}
          onOpenProduct={(p) => switchProduct(p)}
        />
      )}

      {showUsers && authUser?.isOwner && (
        <UsersAdminPanel onClose={() => setShowUsers(false)} />
      )}

      {contentPending && (
        <div className="loading">
          {product === "v75" || product === "v64"
            ? `Hämtar ${
                product === "v64" ? "V64" : "V75"
              } från ATG och jämför tips/odds…`
            : product === "tvilling"
              ? "Hämtar Tvilling från ATG…"
              : product === "icefishing"
                ? "Hämtar Ice Fishing-resultat…"
              : product === "oddset"
                ? "Analyserar öppna Oddset-matcher…"
                : product === "hockey9"
                  ? "Analyserar ishockey · Hockey 9…"
                  : `Läser in öppna ${productLabel(product)}-omgångar…`}
        </div>
      )}
      {error && <div className="status-banner error">{error}</div>}

      {product === "mallar" && <MallarHubView />}

      {!contentPending && !error && product === "icefishing" && iceFishing && (
        <IceFishingView
          snap={iceFishing}
          onRefresh={() => void loadProduct({ silent: true, resetSelection: false })}
        />
      )}

      {!contentPending && !error && product === "oddset" && oddset && (
        <OddsetView tip={oddset} />
      )}

      {!contentPending && !error && product === "hockey9" && oddset && (
        <Hockey9View tip={oddset} />
      )}

      {!contentPending &&
        !error &&
        (product === "v75" || product === "v64") &&
        v75Matches &&
        v75 && <V75View tip={v75} />}

      {!contentPending &&
        !error &&
        product === "tvilling" &&
        tvillingMatches &&
        tvilling && <TvillingView tip={tvilling} />}

      {!contentPending &&
        !error &&
        drawsMatch &&
        product !== "oddset" &&
        product !== "hockey9" &&
        product !== "v75" &&
        product !== "v64" &&
        product !== "tvilling" &&
        product !== "icefishing" &&
        product !== "mallar" && (
        <>
          <nav className="draw-tabs" aria-label="Speltillfällen">
            {data.draws.map((d, idx) => {
              const closeMs = Date.parse(d.closeTime);
              const hoursLeft =
                Number.isFinite(closeMs)
                  ? (closeMs - Date.now()) / (60 * 60 * 1000)
                  : Infinity;
              const state = String(d.drawState || "");
              const isPlaying =
                state === "Closed" ||
                (state !== "Finalized" && hoursLeft <= 0);
              const isOpenTip =
                state !== "Closed" && state !== "Finalized";
              const firstOpenIdx = data.draws.findIndex((x) => {
                const s = String(x.drawState || "");
                return s !== "Closed" && s !== "Finalized";
              });
              const isNextOpen = isOpenTip && idx === firstOpenIdx;
              const isNextUp =
                isPlaying || isNextOpen || (isOpenTip && hoursLeft <= 12);
              const firstMatch = d.matches?.[0];
              const firstLabel = firstMatch
                ? `${firstMatch.home.name}–${firstMatch.away.name}`
                : null;
              return (
                <button
                  key={d.drawNumber}
                  type="button"
                  className={`draw-tab ${
                    (selectedDraw ?? data.draws[0]?.drawNumber) === d.drawNumber
                      ? "active"
                      : ""
                  } ${isNextUp ? "draw-tab-now" : ""}`}
                  onClick={() => setSelectedDraw(d.drawNumber)}
                >
                  <span className="label">
                    {fmtCloseLabel(d.closeTime)}
                    {isPlaying ? (
                      <em className="draw-now-badge">Spelas nu</em>
                    ) : isNextOpen ? (
                      <em className="draw-now-badge">Nästa</em>
                    ) : null}
                  </span>
                  <span className="sub">
                    #{d.drawNumber} ·{" "}
                    {isPlaying
                      ? "stängd · pågår"
                      : `stänger ${fmtTime(d.closeTime)}`}
                    <br />
                    {firstLabel || d.leagueSummary || d.sport}
                    {product === "powerplay" &&
                      d.systems?.some((s) => s.costKr === 192) && (
                        <>
                          <br />
                          192 kr sparas i resultat
                        </>
                      )}
                  </span>
                </button>
              );
            })}
          </nav>

          {draw && (
            <div className="rise">
              <section className="panel">
                <h2>{draw.closeDescription || `Omgång #${draw.drawNumber}`}</h2>
                <p className="panel-lead">
                  {String(draw.drawState || "") === "Closed"
                    ? "Spelas nu"
                    : String(draw.drawState || "") === "Finalized"
                      ? "Färdigspelad"
                      : "Öppen omgång"}{" "}
                  · {fmtCloseLabel(draw.closeTime)} · #{draw.drawNumber} ·{" "}
                  {draw.matches.length} matcher · {draw.leagueSummary}
                  {String(draw.drawState || "") === "Closed" ||
                  String(draw.drawState || "") === "Finalized"
                    ? " · stängd"
                    : ` · stänger ${fmtTime(draw.closeTime)}`}
                  {draw.netSale ? ` · omsättning ${draw.netSale} kr` : ""}
                </p>

                <div className="tip-strip" aria-label="Tipprad">
                  <strong>
                    {product === "maltipset" ? "Måltips (8)" : "Tipprad"}
                  </strong>
                  <div className="tip-strip-picks">
                    {product === "maltipset"
                      ? (draw.malTip?.length
                          ? draw.malTip
                          : draw.matches
                              .filter((m) => m.malSelected)
                              .map((m) => m.eventNumber)
                        ).map((n) => (
                          <span key={n} className="tip-strip-pick">
                            <em>{n}</em>M
                          </span>
                        ))
                      : draw.matches.map((m) => (
                          <span key={m.eventNumber} className="tip-strip-pick">
                            <em>{m.eventNumber}</em>
                            {m.pick.join("")}
                          </span>
                        ))}
                  </div>
                </div>

                {(draw.fatigueAlerts?.length ?? 0) > 0 && (
                  <>
                    <h2 style={{ fontSize: "1.05rem" }}>Matchbelastning</h2>
                    <ul className="alert-list">
                      {draw.fatigueAlerts.map((a) => (
                        <li key={a}>{a}</li>
                      ))}
                    </ul>
                  </>
                )}
                {(draw.tableAlerts?.length ?? 0) > 0 && (
                  <>
                    <h2 style={{ fontSize: "1.05rem" }}>Tabell & poängställning</h2>
                    <ul className="alert-list table-alerts">
                      {draw.tableAlerts.map((a) => (
                        <li key={a}>{a}</li>
                      ))}
                    </ul>
                  </>
                )}
                {(draw.restAlerts?.length ?? 0) > 0 && (
                  <>
                    <h2 style={{ fontSize: "1.05rem" }}>Vila inför viktigare match</h2>
                    <ul className="alert-list rest-alerts">
                      {draw.restAlerts.map((a) => (
                        <li key={a}>{a}</li>
                      ))}
                    </ul>
                  </>
                )}
                {(product === "powerplay" || product === "maltipset") &&
                  (draw.goalAlerts?.length ?? 0) > 0 && (
                  <>
                    <h2 style={{ fontSize: "1.05rem" }}>
                      {product === "maltipset"
                        ? "Förväntat målantal (rangordning)"
                        : "Mål per match"}
                    </h2>
                    <ul className="alert-list goal-alerts">
                      {draw.goalAlerts.map((a) => (
                        <li key={a}>{a}</li>
                      ))}
                    </ul>
                  </>
                )}
                {(isStrykFamily(product) || product === "maltipset") &&
                  (draw.lineupAlerts?.length ?? 0) > 0 && (
                  <>
                    <h2 style={{ fontSize: "1.05rem" }}>
                      Laguppställning / sen analys
                    </h2>
                    <ul className="alert-list lineup-alerts">
                      {draw.lineupAlerts.map((a) => (
                        <li key={a}>{a}</li>
                      ))}
                    </ul>
                  </>
                )}
                {(isStrykFamily(product) || product === "maltipset") &&
                  (draw.lineupAlerts?.length ?? 0) === 0 && (
                  <p className="panel-lead" style={{ marginTop: "0.75rem" }}>
                    Sen analys aktiveras automatiskt ca 15 minuter före varje
                    matchstart: spelare borta och oddsrörelse vägs in som bättre
                    eller sämre för laget.
                  </p>
                )}
                {(buildAnalysisTips(draw.matches).length > 0 ||
                  (draw.safeWinners?.length ?? 0) > 0 ||
                  (draw.valueAlerts?.length ?? 0) > 0) && (
                  <div id="analysis-tips">
                    <h2 style={{ fontSize: "1.05rem" }}>
                      Överodds & 1X2-tips
                    </h2>
                    <p className="panel-lead">
                      Analysen läggs ut som tipprad med 1/X/2-markering.
                      Säker vinnare = enkel 2 @ ca 2,00. Överodds och
                      bedömningar visas som tips, inte bara text.
                    </p>
                    <AnalysisTipsCoupon
                      matches={draw.matches}
                      product={product}
                    />
                  </div>
                )}
                {(product === "powerplay" || product === "topptipset") &&
                  (draw.learningAlerts?.length ?? 0) > 0 && (
                  <>
                    <h2 style={{ fontSize: "1.05rem" }}>
                      Lärdomar från förra omgången
                    </h2>
                    <p className="panel-lead">
                      Efter varje avslutad omgång analyseras missar automatiskt
                      och vägs in i nästa tipprad (unikt per omgång).
                    </p>
                    <ul className="alert-list learning-alerts">
                      {draw.learningAlerts.map((a) => (
                        <li key={a}>{a}</li>
                      ))}
                    </ul>
                  </>
                )}
                {(draw.expertTips?.length ?? 0) > 0 ||
                (draw.expertTipAlerts?.length ?? 0) > 0 ? (
                  <>
                    <h2 style={{ fontSize: "1.05rem" }}>
                      Öppna tippsajter · konsensus
                    </h2>
                    <p className="panel-lead">
                      {product === "powerplay"
                        ? "Spikar och varningar från öppna hockeykällor (Hurbra, RekatOchKlart, Expressen, Betii, Speltipssidan, HockeyNews). När minst två källor pekar samma tecken vägs det in som starkare enkel. Nyckelspelare borta, tillbaka eller debut → öppet kort och gardering."
                        : "Spikar och varningar från Sverige, England, världen, Afrika och Kina (KickOff, PredictZ, Forebet, SoccerTips ZA, TATASOCCER m.fl.). TATASOCCER översätts till svenska och vägs in i tippraden; starka kinesiska spikar kan låsa enkel. När minst två källor pekar samma tecken vägs det in tyngre. Nyckelspelare borta, tillbaka eller debut → öppet kort och gardering."}
                    </p>
                    {(draw.expertTips?.length ?? 0) > 0 && (
                      <ul className="alert-list expert-tips">
                        {draw.expertTips!.map((t) => (
                          <li key={`${t.eventNumber}-${t.kind}-${t.outcome}`}>
                            <strong>
                              {t.kind === "spik"
                                ? "Spik"
                                : t.kind === "fade"
                                  ? "Varning"
                                  : t.kind === "open"
                                    ? "Öppet kort"
                                    : "Gardering"}
                              {t.kind !== "open" ? ` ${t.outcome}` : ""}
                            </strong>{" "}
                            · match {t.eventNumber} {t.description}
                            {t.voteCount > 1
                              ? ` · ${t.voteCount} källor (${t.sources.join(", ")})`
                              : ` · ${t.sources.join(", ")}`}
                            {t.kind === "open" ? ` · ${t.note}` : ""}
                          </li>
                        ))}
                      </ul>
                    )}
                    {(draw.expertTipAlerts?.length ?? 0) > 0 &&
                      !(draw.expertTips?.length ?? 0) && (
                        <ul className="alert-list expert-tips">
                          {draw.expertTipAlerts!.map((a) => (
                            <li key={a}>{a}</li>
                          ))}
                        </ul>
                      )}
                  </>
                ) : null}
              </section>

              <div className="grid-2 mobile-stack">
                <section className="panel panel-systems">
                  <h2>
                    {product === "maltipset"
                      ? "M-system + R14"
                      : isStrykFamily(product)
                        ? "Systemspel (6) · R 4-4-144"
                        : "System 108–720 kr"}
                  </h2>
                  <p className="panel-lead">
                    {product === "powerplay" || product === "topptipset"
                      ? "108 kr är ett säkerhetssystem: gardering där det skakar, enkel bara vid stark odds/folk-konsensus. Siffran ~% är uppskattad chans till 8 rätt – inte garanti. "
                      : isStrykFamily(product)
                        ? "Sex systemspel: matematiska kuponger plus reducerat R 4-4-144 (4 hel · 4 halv · 5 spik, garanti 12 rätt om tecknen sitter). "
                        : product === "maltipset"
                          ? "M8–M12 tippar de målrikaste. R14 markerar 14 matcher (som manuellt R-system) och byter ut favoritfällor mot lagre matcher med bortamålspotential. "
                          : ""}
                    Utdelning (odds × omsättning): golv minst{" "}
                    {product === "powerplay" || product === "topptipset"
                      ? "2 000"
                      : "3 000"}{" "}
                    kr. Rättningsmall för pågående omgångar finns under{" "}
                    <strong>Mallar</strong>. Kostnad = antal kombinationer ×{" "}
                    {String(draw.rowPrice).replace(".", ",")} kr
                    {product === "maltipset" ? " (M8–M12 · R14)" : ""}.
                  </p>
                  <div className="system-switch">
                    {draw.systems.map((s, i) => (
                      <button
                        key={s.name}
                        type="button"
                        className={`system-btn ${selectedSystem === i ? "active" : ""}`}
                        onClick={() => setSelectedSystem(i)}
                      >
                        {s.kind === "r" && s.rSystem
                          ? `${s.rSystem.replace(/\s+/g, "")} · ${String(s.costKr).replace(".", ",")} kr`
                          : `${String(s.costKr).replace(".", ",")} kr`}
                        {s.kind === "r" && s.guaranteeRights != null
                          ? ` · G${s.guaranteeRights}`
                          : s.estimatedWinPct != null
                            ? ` · ~${Math.round(s.estimatedWinPct)}%`
                            : s.estimatedHitPct != null
                              ? ` · ~${Math.round(s.estimatedHitPct)}%`
                              : ` · ${s.risk}`}
                        {s.estimatedMaxPayoutKr != null
                          ? s.estimatedLowPayoutKr != null &&
                            s.estimatedLowPayoutKr !== s.estimatedMaxPayoutKr
                            ? ` · ~${Math.round(s.estimatedLowPayoutKr / 1000)}–${Math.round(s.estimatedMaxPayoutKr / 1000)}k`
                            : ` · högsta ~${Math.round(s.estimatedMaxPayoutKr / 1000)}k`
                          : ""}
                      </button>
                    ))}
                  </div>
                  {draw.systems[selectedSystem] ? (
                    <CouponView
                      system={draw.systems[selectedSystem]}
                      product={product}
                      rowPrice={draw.rowPrice}
                    />
                  ) : null}
                </section>

                <section className="panel">
                  <h2>Matcher & tipsläge</h2>
                  <p className="panel-lead">
                    {product === "maltipset"
                      ? "Rangordnar de 30 matcherna efter förväntat målantal (Kambi + motivation/lagnyheter). Tippa de 8 målrikaste."
                      : `Baserat på odds, svenska folket, tabelläge, vilomotiv och schema${
                          product === "powerplay"
                            ? ", plus förväntat antal mål"
                            : isStrykFamily(product)
                              ? ", plus sen laganalys 15 min före avspark"
                              : ""
                        }. Garderingar läggs där osäkerhet, trygg tabell eller trötthet är högst.`}
                  </p>

                  <div className="match-cards">
                    {draw.matches.map((m) => {
                      const undecided =
                        draw.systems[selectedSystem]?.undecidedEventNumbers?.includes(
                          m.eventNumber
                        ) ||
                        draw.systems[selectedSystem]?.picks.find(
                          (p) => p.eventNumber === m.eventNumber
                        )?.undecided;
                      const undecidedNote = draw.systems[
                        selectedSystem
                      ]?.picks.find(
                        (p) => p.eventNumber === m.eventNumber
                      )?.undecidedNote;
                      const facit = m.facit;
                      const isMal = product === "maltipset";
                      const facitHit = isMal
                        ? Boolean(facit?.inTop8) &&
                          m.malSelected &&
                          facit?.status !== "live"
                        : Boolean(
                            facit &&
                              facit.status === "ft" &&
                              facit.outcome &&
                              m.pick.includes(facit.outcome)
                          );
                      const facitMiss = isMal
                        ? Boolean(facit) &&
                          m.malSelected &&
                          facit?.status !== "live" &&
                          !facit?.inTop8
                        : Boolean(
                            facit &&
                              facit.status === "ft" &&
                              facit.outcome &&
                              !m.pick.includes(facit.outcome)
                          );
                      const cardFacitClass = facit
                        ? facit.status === "live"
                          ? "facit-live"
                          : facitHit
                            ? "facit-hit"
                            : facitMiss
                              ? "facit-miss"
                              : facit.inTop8
                                ? "facit-hit"
                                : ""
                        : "";
                      const facitLabel = !facit
                        ? ""
                        : facit.status === "lottery"
                          ? ` · Lottad ${facit.totalGoals} mål`
                          : facit.status === "live"
                            ? ` · Live ${facit.homeGoals}–${facit.awayGoals} (${facit.totalGoals} mål)`
                            : isMal
                              ? ` · Facit ${facit.homeGoals}–${facit.awayGoals} (${facit.totalGoals} mål)${
                                  facit.inTop8
                                    ? ` · topp ${facit.goalRank}`
                                    : ` · rank ${facit.goalRank}`
                                }`
                              : ` · Facit ${facit.homeGoals}–${facit.awayGoals}${
                                  facit.outcome ? ` (${facit.outcome})` : ""
                                }`;
                      return (
                      <article
                        className={`match-card ${undecided ? "undecided-match" : ""} ${cardFacitClass}`}
                        key={m.eventNumber}
                      >
                        <div className="match-card-top">
                          <span className="match-num">{m.eventNumber}</span>
                          <div>
                            <strong>
                              {m.description}
                              {undecided && (
                                <span className="undecided-tag">
                                  {" "}
                                  Kan inte avgöras
                                </span>
                              )}
                            </strong>
                            <div className="reason">
                              {fmtTime(m.matchStart)} · {m.league}
                              {undecidedNote ? ` · ${undecidedNote}` : ""}
                              {facitLabel}
                            </div>
                          </div>
                          <div className="pick-cells">
                            {isMal ? (
                              <>
                                <span
                                  className={`pick-cell ${m.malSelected ? "on" : ""} ${
                                    facit?.inTop8 ? "facit-cell" : ""
                                  }`}
                                >
                                  {m.malSelected ? "M" : "·"}
                                </span>
                                {facit && (
                                  <span
                                    className={`oddset-result-badge ${
                                      facit.status === "live"
                                        ? "live"
                                        : facit.inTop8
                                          ? "won"
                                          : "lost"
                                    }`}
                                  >
                                    {facit.status === "live"
                                      ? `${facit.totalGoals}mål`
                                      : facit.inTop8
                                        ? `Topp${facit.goalRank}`
                                        : `${facit.totalGoals}mål`}
                                  </span>
                                )}
                              </>
                            ) : facit && facit.outcome ? (
                              <>
                                {(["1", "X", "2"] as Outcome[]).map((o) => (
                                  <span
                                    key={o}
                                    className={`pick-cell ${m.pick.includes(o) ? "on" : ""} ${
                                      facit.outcome === o
                                        ? facit.status === "live"
                                          ? "facit-live-cell"
                                          : "facit-cell"
                                        : ""
                                    }`}
                                  >
                                    {o}
                                  </span>
                                ))}
                                <span
                                  className={`oddset-result-badge ${
                                    facit.status === "live"
                                      ? "live"
                                      : facitHit
                                        ? "won"
                                        : "lost"
                                  }`}
                                >
                                  {facit.status === "live"
                                    ? "Live"
                                    : facitHit
                                      ? "Rätt"
                                      : "Fel"}
                                </span>
                              </>
                            ) : (
                              (["1", "X", "2"] as Outcome[]).map((o) => (
                                <span
                                  key={o}
                                  className={`pick-cell ${m.pick.includes(o) ? "on" : ""}`}
                                >
                                  {o}
                                </span>
                              ))
                            )}
                          </div>
                        </div>
                        <div className="match-card-meta">
                          <span className="odds">
                            Odds{" "}
                            <Odds1x2Marked
                              odds={m.odds}
                              valueOdds={m.valueOdds}
                            />
                          </span>
                          <span className="odds">
                            Folk {m.svenskaFolket.one}-{m.svenskaFolket.x}-
                            {m.svenskaFolket.two}
                          </span>
                          {facit && (
                            <span
                              className={`odds facit-score ${
                                facit.status === "live" ? "live" : ""
                              }`}
                            >
                              {facit.status === "lottery"
                                ? `Lottad ${facit.totalGoals} mål`
                                : facit.status === "live"
                                  ? `Live ${facit.homeGoals}–${facit.awayGoals}`
                                  : `Facit ${facit.homeGoals}–${facit.awayGoals}`}
                              {isMal && facit.inTop8
                                ? ` · topp ${facit.goalRank}`
                                : ""}
                            </span>
                          )}
                        </div>
                        {m.goals && (
                          <GoalBlock
                            goals={m.goals}
                            malSelected={m.malSelected}
                            goalRank={m.goalRank}
                          />
                        )}
                        {m.lineup?.windowActive && (
                          <div className="lineup-block late">
                            <strong>Sen analys</strong> {m.lineup.note}
                          </div>
                        )}
                        {!m.lineup?.windowActive &&
                          (isStrykFamily(product) ||
                            product === "maltipset") &&
                          (m.lineup?.items?.length ?? 0) > 0 && (
                          <div className="lineup-block">
                            <strong>Lag</strong> {m.lineup.note}
                          </div>
                        )}
                        <div className="match-card-flags">
                          <Fatigue
                            level={m.homeFatigue.level}
                            label={m.home.name}
                          />
                          <Fatigue
                            level={m.awayFatigue.level}
                            label={m.away.name}
                          />
                          <TablePill
                            comfort={m.homeTable.comfort}
                            note={m.homeTable.note}
                            label={m.home.name}
                          />
                          <TablePill
                            comfort={m.awayTable.comfort}
                            note={m.awayTable.note}
                            label={m.away.name}
                          />
                          <RestPill
                            level={m.homeRest.level}
                            note={m.homeRest.note}
                            label={m.home.name}
                          />
                          <RestPill
                            level={m.awayRest.level}
                            note={m.awayRest.note}
                            label={m.away.name}
                          />
                          <ValueOddsPill valueOdds={m.valueOdds} />
                          {m.goals && (
                            <>
                              {m.goals.equalizer && (
                                <span
                                  className={`ctx-pill eq-pill eq-${m.goals.equalizer.level}`}
                                  title={m.goals.equalizer.headline}
                                >
                                  utjämnarpress{" "}
                                  {m.goals.equalizer.level === "strong"
                                    ? "stark"
                                    : m.goals.equalizer.level === "medium"
                                      ? "medel"
                                      : "svag"}
                                </span>
                              )}
                              <GoalNeedPill
                                need={m.goals.homeAttackNeed}
                                note={m.goals.homeNeedNote}
                                label={m.home.name}
                              />
                              <GoalNeedPill
                                need={m.goals.awayAttackNeed}
                                note={m.goals.awayNeedNote}
                                label={m.away.name}
                              />
                            </>
                          )}
                          {(isStrykFamily(product) ||
                            product === "maltipset") &&
                            m.lineup && (
                            <>
                              <LineupPill
                                impact={m.lineup.homeImpact}
                                label={m.home.name}
                                note={m.lineup.note}
                              />
                              <LineupPill
                                impact={m.lineup.awayImpact}
                                label={m.away.name}
                                note={m.lineup.note}
                              />
                            </>
                          )}
                        </div>
                        <OverOddsExplain valueOdds={m.valueOdds} />
                        <div className="reason">{m.pickReason}</div>
                        {(m.learningNotes?.length ?? 0) > 0 && (
                          <div className="learning-note">
                            {m.learningNotes.join(" · ")}
                          </div>
                        )}
                      </article>
                      );
                    })}
                  </div>

                  <div className="match-table-wrap">
                    <table className="match-table">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Match</th>
                          <th>Odds 1/X/2</th>
                          <th>Folk</th>
                          <th>Pick</th>
                        </tr>
                      </thead>
                      <tbody>
                        {draw.matches.map((m) => (
                          <tr key={m.eventNumber}>
                            <td>{m.eventNumber}</td>
                            <td>
                              <strong>{m.description}</strong>
                              <div className="reason">
                                {fmtTime(m.matchStart)} · {m.league}
                              </div>
                              <div style={{ marginTop: "0.35rem" }}>
                                <Fatigue
                                  level={m.homeFatigue.level}
                                  label={m.home.name}
                                />
                                <Fatigue
                                  level={m.awayFatigue.level}
                                  label={m.away.name}
                                />
                                <TablePill
                                  comfort={m.homeTable.comfort}
                                  note={m.homeTable.note}
                                  label={m.home.name}
                                />
                                <TablePill
                                  comfort={m.awayTable.comfort}
                                  note={m.awayTable.note}
                                  label={m.away.name}
                                />
                                <RestPill
                                  level={m.homeRest.level}
                                  note={m.homeRest.note}
                                  label={m.home.name}
                                />
                                <RestPill
                                  level={m.awayRest.level}
                                  note={m.awayRest.note}
                                  label={m.away.name}
                                />
                                <ValueOddsPill valueOdds={m.valueOdds} />
                                <OverOddsExplain valueOdds={m.valueOdds} />
                                {m.goals && (
                                  <>
                                    {m.goals.equalizer && (
                                      <span
                                        className={`ctx-pill eq-pill eq-${m.goals.equalizer.level}`}
                                        title={m.goals.equalizer.headline}
                                      >
                                        utjämnarpress{" "}
                                        {m.goals.equalizer.level === "strong"
                                          ? "stark"
                                          : m.goals.equalizer.level === "medium"
                                            ? "medel"
                                            : "svag"}
                                      </span>
                                    )}
                                    <GoalNeedPill
                                      need={m.goals.homeAttackNeed}
                                      note={m.goals.homeNeedNote}
                                      label={m.home.name}
                                    />
                                    <GoalNeedPill
                                      need={m.goals.awayAttackNeed}
                                      note={m.goals.awayNeedNote}
                                      label={m.away.name}
                                    />
                                  </>
                                )}
                                {(isStrykFamily(product) ||
                                  product === "maltipset") &&
                                  m.lineup && (
                                  <>
                                    <LineupPill
                                      impact={m.lineup.homeImpact}
                                      label={m.home.name}
                                      note={m.lineup.note}
                                    />
                                    <LineupPill
                                      impact={m.lineup.awayImpact}
                                      label={m.away.name}
                                      note={m.lineup.note}
                                    />
                                  </>
                                )}
                              </div>
                              {m.goals && (
                                <GoalBlock
                                  goals={m.goals}
                                  malSelected={m.malSelected}
                                  goalRank={m.goalRank}
                                />
                              )}
                              {(isStrykFamily(product) ||
                                product === "maltipset") &&
                                m.lineup &&
                                (m.lineup.windowActive ||
                                  m.lineup.items.length > 0 ||
                                  m.lineup.oddsDriftNote) && (
                                <div
                                  className={`lineup-block ${m.lineup.windowActive ? "late" : ""}`}
                                >
                                  <strong>
                                    {m.lineup.windowActive
                                      ? "Sen analys"
                                      : "Lag"}
                                  </strong>{" "}
                                  {m.lineup.note}
                                </div>
                              )}
                              <div className="reason">{m.pickReason}</div>
                              {(m.learningNotes?.length ?? 0) > 0 && (
                                <div className="learning-note">
                                  {m.learningNotes.join(" · ")}
                                </div>
                              )}
                            </td>
                            <td className="odds">
                              <Odds1x2Marked
                                odds={m.odds}
                                valueOdds={m.valueOdds}
                              />
                            </td>
                            <td className="odds">
                              {m.svenskaFolket.one}-{m.svenskaFolket.x}-
                              {m.svenskaFolket.two}
                            </td>
                            <td>
                              <div className="pick-cells">
                                {product === "maltipset" ? (
                                  <span
                                    className={`pick-cell ${m.malSelected ? "on" : ""}`}
                                  >
                                    {m.malSelected ? "M" : "·"}
                                  </span>
                                ) : (
                                  (["1", "X", "2"] as Outcome[]).map((o) => (
                                    <span
                                      key={o}
                                      className={`pick-cell ${m.pick.includes(o) ? "on" : ""}`}
                                    >
                                      {o}
                                    </span>
                                  ))
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="panel panel-articles">
                  <h2>Artiklar & tips</h2>
                  <p className="panel-lead">
                    Nyheter kopplade till lagen i just det här speltillfället.
                  </p>
                  {draw.articles.length === 0 ? (
                    <p className="panel-lead">Inga träffar just nu.</p>
                  ) : (
                    <ul className="article-list">
                      {draw.articles.map((a) => (
                        <li key={a.url + a.title}>
                          <span className="source">
                            {a.source}
                            {a.publishedAt
                              ? ` · ${fmtTime(a.publishedAt)}`
                              : ""}
                          </span>
                          <a
                            className="title"
                            href={a.url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {a.title}
                          </a>
                          {a.snippet && (
                            <div className="snippet">{a.snippet}</div>
                          )}
                          {a.matchedTeams.length > 0 && (
                            <div className="tags">
                              {a.matchedTeams.map((t) => (
                                <span className="tag" key={t}>
                                  {t}
                                </span>
                              ))}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>

              <p className="disclaimer">{data.disclaimer}</p>
            </div>
          )}
        </>
      )}
      <BackgroundMusic />
    </div>
  );
}

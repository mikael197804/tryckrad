/**
 * Kumulativ vinst/förlust-statistik per produkt (browser localStorage).
 * Räknar varje tipp-id högst en gång – försvinner inte när tippet prunas.
 */
import type { HistoryPick, HistoryProduct } from "./tipHistoryShared";

export type ProductResultStats = {
  won: number;
  lost: number;
  systemsWon: number;
  systemsLost: number;
};

export type ResultStatsStore = {
  updatedAt: string;
  /** Tippid → "won" | "lost" så vi inte dubbelräknar. */
  counted: Record<string, "won" | "lost">;
  /** System-/omgångsnyckel → "won" | "lost". */
  countedGames: Record<string, "won" | "lost">;
  byProduct: Partial<Record<HistoryProduct, ProductResultStats>>;
};

const emptyProduct = (): ProductResultStats => ({
  won: 0,
  lost: 0,
  systemsWon: 0,
  systemsLost: 0,
});

export function emptyResultStats(): ResultStatsStore {
  return {
    updatedAt: new Date().toISOString(),
    counted: {},
    countedGames: {},
    byProduct: {},
  };
}

function ensureProduct(
  store: ResultStatsStore,
  product: HistoryProduct
): ProductResultStats {
  const cur = store.byProduct[product] || emptyProduct();
  store.byProduct[product] = cur;
  return cur;
}

/**
 * Inkrementera statistik från settlade tipprader + systemresultat.
 * Idempotent per pick.id / gameKey.
 */
export function ingestSettledIntoStats(
  store: ResultStatsStore,
  picks: HistoryPick[],
  games?: Array<{
    gameKey: string;
    product: HistoryProduct;
    systemResult: "won" | "lost" | "pending";
  }>
): ResultStatsStore {
  const next: ResultStatsStore = {
    updatedAt: new Date().toISOString(),
    counted: { ...store.counted },
    countedGames: { ...store.countedGames },
    byProduct: { ...store.byProduct },
  };

  for (const p of picks) {
    if (p.status !== "won" && p.status !== "lost") continue;
    if (next.counted[p.id] === p.status) continue;
    // Om status bytts (rättelse) – justera
    const prev = next.counted[p.id];
    const bucket = ensureProduct(next, p.product);
    if (prev === "won") bucket.won = Math.max(0, bucket.won - 1);
    if (prev === "lost") bucket.lost = Math.max(0, bucket.lost - 1);
    if (p.status === "won") bucket.won += 1;
    else bucket.lost += 1;
    next.counted[p.id] = p.status;
  }

  for (const g of games || []) {
    if (g.systemResult !== "won" && g.systemResult !== "lost") continue;
    if (next.countedGames[g.gameKey] === g.systemResult) continue;
    const prev = next.countedGames[g.gameKey];
    const bucket = ensureProduct(next, g.product);
    if (prev === "won") bucket.systemsWon = Math.max(0, bucket.systemsWon - 1);
    if (prev === "lost")
      bucket.systemsLost = Math.max(0, bucket.systemsLost - 1);
    if (g.systemResult === "won") bucket.systemsWon += 1;
    else bucket.systemsLost += 1;
    next.countedGames[g.gameKey] = g.systemResult;
  }

  // Begränsa counted-mapstorlek (behåll senaste ~2000)
  const ids = Object.keys(next.counted);
  if (ids.length > 2000) {
    for (const id of ids.slice(0, ids.length - 2000)) {
      delete next.counted[id];
    }
  }
  const gids = Object.keys(next.countedGames);
  if (gids.length > 500) {
    for (const id of gids.slice(0, gids.length - 500)) {
      delete next.countedGames[id];
    }
  }

  return next;
}

export function totalsFromStats(store: ResultStatsStore): {
  won: number;
  lost: number;
  systemsWon: number;
  systemsLost: number;
  hitPct: number | null;
} {
  let won = 0;
  let lost = 0;
  let systemsWon = 0;
  let systemsLost = 0;
  for (const b of Object.values(store.byProduct)) {
    if (!b) continue;
    won += b.won;
    lost += b.lost;
    systemsWon += b.systemsWon;
    systemsLost += b.systemsLost;
  }
  const settled = won + lost;
  return {
    won,
    lost,
    systemsWon,
    systemsLost,
    hitPct: settled > 0 ? Math.round((100 * won) / settled) : null,
  };
}

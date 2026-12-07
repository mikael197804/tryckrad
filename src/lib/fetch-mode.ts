import { AsyncLocalStorage } from "async_hooks";

type FetchMode = { fresh: boolean };

const store = new AsyncLocalStorage<FetchMode>();

/** Kör arbete med explicit fresh-flagga (ALS) – upstream är ändå alltid no-store. */
export function runWithFreshFetch<T>(fn: () => Promise<T>): Promise<T> {
  return store.run({ fresh: true }, fn);
}

export function isFreshFetch(): boolean {
  return store.getStore()?.fresh === true;
}

export function upstreamFetchInit(
  extra?: RequestInit & { next?: { revalidate?: number } }
): RequestInit {
  // Alltid no-store: undvik Vercel Runtime Cache Writes (fri tier 200k).
  // API-rutter är redan force-dynamic; Data Cache tillför mest kostnad, inte nytta.
  const { next: _n, ...rest } = extra || {};
  const headers = {
    Accept: "application/json",
    "User-Agent": "MikaelsTips/1.0",
    ...(rest.headers as Record<string, string> | undefined),
  };
  void isFreshFetch(); // behåll ALS-hook för framtida färskläge
  return { ...rest, headers, cache: "no-store" };
}

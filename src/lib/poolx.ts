/**
 * PoolX / 1X2-Tipset – officiell Hockey 9-kupong (samma pott hos ComeOn m.fl.).
 * Demo-OAuth utan inloggning räcker för öppna omgångar + radfördelning.
 */

const POOLX_API = "https://api.live.poolxbet.com";
/** ComeOn 1X2-Tipset – samma kupong/pott i hela PoolX-nätverket. */
const POOLX_OPERATOR = "COMEONSE";

export type PoolxPoolShare = {
  one: number;
  x: number;
  two: number;
};

export type PoolxHockey9Fixture = {
  fixtureId: string;
  eventNumber: number;
  home: string;
  away: string;
  kickoff: string;
  status: string;
  poolShare: PoolxPoolShare;
  /** PoolX draw-sannolikheter (0–1) om tillgängliga. */
  modelProb: PoolxPoolShare | null;
};

export type PoolxHockey9Round = {
  roundId: string;
  name: string;
  status: string;
  openTo: string;
  turnoverKr: number | null;
  /** Uppskattad 9-rättspott i SEK (jackpot-promo). */
  estimatedJackpotKr: number | null;
  stakePerRowKr: number | null;
  fixtures: PoolxHockey9Fixture[];
  source: "1x2-tipset";
};

type PoolxToken = {
  access_token: string;
  expires_at: number;
};

let cachedToken: PoolxToken | null = null;

function asNum(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v.replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function fracToPct(v: unknown): number {
  const n = asNum(v);
  if (n == null) return 0;
  const pct = n <= 1 ? n * 100 : n;
  return Math.round(pct);
}

function normalizeTeamKey(s: string): string {
  return s
    .toLowerCase()
    // Nordiska tecken som inte NFD-dekomponerar till ASCII (ø≠ö)
    .replace(/ø/g, "o")
    .replace(/æ/g, "ae")
    .replace(/å/g, "a")
    .replace(/ä/g, "a")
    .replace(/ö/g, "o")
    .replace(/ü/g, "u")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Exporterad för matchning mot Oddset/Kambi-lag. */
export function poolxTeamKey(s: string): string {
  return normalizeTeamKey(s);
}

/**
 * Lös matchning: gemensamma tokens eller substring.
 * Returnerar 0–1 likhet.
 */
export function poolxTeamSimilarity(a: string, b: string): number {
  const ka = normalizeTeamKey(a);
  const kb = normalizeTeamKey(b);
  if (!ka || !kb) return 0;
  if (ka === kb) return 1;
  if (ka.includes(kb) || kb.includes(ka)) return 0.92;
  const ta = new Set(ka.split(" ").filter((t) => t.length > 1));
  const tb = new Set(kb.split(" ").filter((t) => t.length > 1));
  if (!ta.size || !tb.size) return 0;
  let hit = 0;
  for (const t of ta) if (tb.has(t)) hit++;
  return hit / Math.max(ta.size, tb.size);
}

export function poolxFixturesMatch(
  fixture: { home: string; away: string },
  event: { home: string; away: string }
): number {
  const direct =
    (poolxTeamSimilarity(fixture.home, event.home) +
      poolxTeamSimilarity(fixture.away, event.away)) /
    2;
  const swapped =
    (poolxTeamSimilarity(fixture.home, event.away) +
      poolxTeamSimilarity(fixture.away, event.home)) /
    2;
  return Math.max(direct, swapped * 0.85);
}

async function fetchPoolxToken(): Promise<string> {
  const now = Date.now();
  if (cachedToken && cachedToken.expires_at > now + 60_000) {
    return cachedToken.access_token;
  }
  const q = new URLSearchParams({
    operatorId: POOLX_OPERATOR,
    operatorPlayerId: "0",
    operatorGameId: "poolx",
    operatorCurrency: "SEK",
    operatorLanguage: "sv",
    operatorJurisdiction: "SE",
  });
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    subject_token: "",
  });
  const res = await fetch(`${POOLX_API}/oauth/token?${q}`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: "https://live.poolxbet.com",
      Referer: "https://live.poolxbet.com/",
    },
    body,
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`PoolX OAuth ${res.status}`);
  }
  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!json.access_token) throw new Error("PoolX OAuth saknar access_token");
  const expiresIn = Math.max(60, Number(json.expires_in) || 86_400);
  cachedToken = {
    access_token: json.access_token,
    expires_at: now + expiresIn * 1000,
  };
  return json.access_token;
}

async function poolxGet<T>(path: string, token: string): Promise<T> {
  const url = path.startsWith("http")
    ? path
    : `${POOLX_API}${path.startsWith("/") ? "" : "/"}${path}`;
  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      Origin: "https://live.poolxbet.com",
      Referer: "https://live.poolxbet.com/",
      "User-Agent": "TryckRad/1.0",
    },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`PoolX ${res.status} ${path}`);
  }
  return (await res.json()) as T;
}

function parseJackpotKr(round: Record<string, unknown>): number | null {
  const promos = round.promotionalValues;
  if (!Array.isArray(promos)) return null;
  for (const p of promos) {
    if (!p || typeof p !== "object") continue;
    const row = p as { key?: string; value?: string };
    const key = (row.key || "").toLowerCase();
    const val = asNum(row.value);
    if (val == null || val <= 0) continue;
    if (key.includes("jackpot") && key.includes("eur")) {
      // Promo i EUR – SEK-visning hos SE-operatörer ≈ ×10 (15000 → 150000).
      return Math.round(val * 10);
    }
    if (key.includes("jackpot") && key.includes("sek")) {
      return Math.round(val);
    }
    if (key === "jackpot" || key.includes("jackpot")) {
      // Okänd valuta: belopp > 50k tolkas som SEK, annars EUR×10
      return Math.round(val >= 50_000 ? val : val * 10);
    }
  }
  return null;
}

function parseFixture(
  raw: Record<string, unknown>,
  eventNumber: number
): PoolxHockey9Fixture | null {
  const homeTeam = raw.homeTeam as { name?: string } | undefined;
  const awayTeam = raw.awayTeam as { name?: string } | undefined;
  const home = homeTeam?.name?.trim() || "";
  const away = awayTeam?.name?.trim() || "";
  if (!home || !away) return null;
  const signs = (raw.signs || {}) as Record<
    string,
    { rowsFraction?: string } | undefined
  >;
  const poolShare: PoolxPoolShare = {
    one: fracToPct(signs.ONE?.rowsFraction),
    x: fracToPct(signs.X?.rowsFraction),
    two: fracToPct(signs.TWO?.rowsFraction),
  };
  const draw = raw.draw as
    | { outcomes?: Array<{ sign?: string; probability?: string }> }
    | undefined;
  let modelProb: PoolxPoolShare | null = null;
  if (Array.isArray(draw?.outcomes) && draw!.outcomes!.length) {
    const m: PoolxPoolShare = { one: 0, x: 0, two: 0 };
    for (const o of draw!.outcomes!) {
      const p = asNum(o.probability);
      if (p == null) continue;
      const pct = Math.round((p <= 1 ? p : p / 100) * 100);
      if (o.sign === "ONE") m.one = pct;
      else if (o.sign === "X") m.x = pct;
      else if (o.sign === "TWO") m.two = pct;
    }
    if (m.one + m.x + m.two > 0) modelProb = m;
  }
  return {
    fixtureId: String(raw.id || eventNumber),
    eventNumber,
    home,
    away,
    kickoff: String(raw.startingAt || ""),
    status: String(raw.status || ""),
    poolShare,
    modelProb,
  };
}

function mapRound(raw: Record<string, unknown>): PoolxHockey9Round | null {
  const name = String(raw.name || "");
  if (!/hockey\s*9/i.test(name) && name !== "Hockey9") return null;
  const fixturesRaw = Array.isArray(raw.fixtures) ? raw.fixtures : [];
  const fixtures: PoolxHockey9Fixture[] = [];
  fixturesRaw.forEach((f, i) => {
    if (!f || typeof f !== "object") return;
    const parsed = parseFixture(f as Record<string, unknown>, i + 1);
    if (parsed) fixtures.push(parsed);
  });
  if (fixtures.length < 7) return null;
  const opTurnover = raw.operatorTurnover as
    | { amount?: string; currency?: string }
    | undefined;
  const stake = raw.operatorStakePerRow as
    | { amount?: string; currency?: string }
    | undefined;
  return {
    roundId: String(raw.id || ""),
    name: name === "Hockey9" ? "Hockey 9" : name,
    status: String(raw.status || ""),
    openTo: String(raw.openTo || ""),
    turnoverKr: asNum(opTurnover?.amount),
    estimatedJackpotKr: parseJackpotKr(raw),
    stakePerRowKr: asNum(stake?.amount),
    fixtures,
    source: "1x2-tipset",
  };
}

function stockholmHour(iso: string): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Stockholm",
      hour: "2-digit",
      hour12: false,
    }).formatToParts(new Date(iso));
    return Number(parts.find((p) => p.type === "hour")?.value || 12);
  } catch {
    return 12;
  }
}

/**
 * Föredra europeisk kvällskupong (som Powerplay) framför NHL-nattomgång.
 * Högre poäng = bättre default för tippraden.
 */
function fixtureStillLive(status: string): boolean {
  const s = status.toUpperCase();
  return !["FINISHED", "SETTLED", "CANCELLED", "CANCELED", "ABANDONED"].includes(
    s
  );
}

export function hockey9RoundPreference(r: PoolxHockey9Round): number {
  const euroRe =
    /fr[oö]lunda|skellefte|jukurit|hpk|esbjerg|aalborg|davos|fribourg|mannheim|herlev|odense|kitzb|zeller|asiago|s[oø]nderjysk|rungsted|gherd|aik|nybro|bj[oö]rkl[oö]ven|malm[oö]|lule[aå]|v[aä]xj[oö]|timr[aå]|link[oö]ping|f[aä]rjestad|[oö]rebro|hv\s*71|djurg|lausanne|bern|zug|geneva|tps|tappara|hifk|ilves|k[aä]rp[aä]t|kalpa|assat|saipa|pelicans|k[oö]lner|haie|r[oö]gle|lakers|scl|langnau|ambri|lugano|zurich|zsc|davos|biel|fribourg|gotteron|gotte|eisbaren|pardubice|herning|frederikshavn|visby|karlskoga|almtuna|oskarshamn|v[aä]ster[aå]s|s[oö]dert[aä]lje|[oö]stersund|kalmar|modo/i;
  const nhlRe =
    /detroit|calgary|boston|edmonton|anaheim|vegas|islanders|devils|capitals|bruins|oilers|kraken|ducks|kings|flames|panthers|canucks|sharks|avalanche|sabres|stars|wild|rangers|penguins|flyers|leafs|canadiens|senators|jets|blues|predators|blackhawks|coyotes|utah|columbus|hurricanes|lightning|red wings|golden knights|minnesota|buffalo|seattle|new jersey|washington|los angeles|ny islanders|florida/i;
  let score = 0;
  let unfinished = 0;
  let playing = 0;
  for (const f of r.fixtures) {
    const names = `${f.home} ${f.away}`;
    if (euroRe.test(names)) score += 4;
    if (nhlRe.test(names)) score -= 3;
    const h = stockholmHour(f.kickoff);
    if (h >= 16 && h <= 21) score += 2;
    if (h >= 0 && h <= 5) score -= 2;
    if (fixtureStillLive(f.status)) unfinished++;
    if (/PLAYING|LIVE|1P|2P|3P|OT|PERIOD/i.test(f.status)) playing++;
  }
  // Pågående omgång (spelas nu) slår framtida kuponger – som Powerplay
  if (playing > 0) score += 80;
  else if (unfinished > 0 && Date.parse(r.openTo) <= Date.now()) score += 40;
  return score;
}

/** Alla öppna Hockey 9-omgångar (PoolX), sorterade: EU-kväll först. */
export async function fetchHockey9Rounds(): Promise<PoolxHockey9Round[]> {
  try {
    const token = await fetchPoolxToken();
    const list = await poolxGet<{
      _embedded?: { rounds?: Array<Record<string, unknown>> };
    }>(
      `/rounds?shallow=true&showActive=true&showSettled=false&size=40&page=0`,
      token
    );
    const shallow = list._embedded?.rounds || [];
    const hockeyIds = shallow
      .filter((r) => {
        const n = String(r.name || "");
        return /hockey\s*9/i.test(n) || n === "Hockey9";
      })
      .map((r) => String(r.id || ""))
      .filter(Boolean);
    if (!hockeyIds.length) return [];

    const details = await Promise.all(
      hockeyIds.map(async (id) => {
        try {
          const detail = await poolxGet<{
            _embedded?: { round?: Record<string, unknown> };
          }>(`/rounds/${id}`, token);
          return mapRound(detail._embedded?.round || {});
        } catch {
          return null;
        }
      })
    );

    const now = Date.now();
    return details
      .filter((r): r is PoolxHockey9Round => !!r && r.fixtures.length >= 7)
      .filter((r) => {
        const st = (r.status || "").toUpperCase();
        if (st && st !== "ACTIVE" && st !== "CLOSED") return false;
        const unfinished = r.fixtures.some((f) => fixtureStillLive(f.status));
        const t = Date.parse(r.openTo);
        const stillOpenForBets =
          !Number.isFinite(t) || t > now - 5 * 60 * 1000;
        // Behåll kupongen medan matcher pågår (som Powerplay "spelas nu")
        return stillOpenForBets || unfinished;
      })
      .sort((a, b) => {
        const pref = hockey9RoundPreference(b) - hockey9RoundPreference(a);
        if (pref !== 0) return pref;
        return Date.parse(a.openTo) - Date.parse(b.openTo);
      });
  } catch (err) {
    console.warn("[poolx] Hockey 9 fetch failed", err);
    return [];
  }
}

/**
 * Hämtar aktiv Hockey 9-omgång från 1X2-Tipset (PoolX).
 * Spelas nu → EU/live före NHL. Annars → nästa kupong (tidigaste spelstopp),
 * t.ex. NHL 01:00 framför kvällens EU när ingen omgång pågår.
 */
export async function fetchActiveHockey9Round(): Promise<PoolxHockey9Round | null> {
  const open = await fetchHockey9Rounds();
  if (!open.length) return null;
  const now = Date.now();
  const liveOrClosed = open.filter((r) => {
    const t = Date.parse(r.openTo);
    if (Number.isFinite(t) && t <= now) return true;
    return r.fixtures.some((f) =>
      /PLAYING|LIVE|1P|2P|3P|OT|PERIOD/i.test(f.status || "")
    );
  });
  if (liveOrClosed.length) {
    // Redan sorterad: preference (EU/live) först
    return liveOrClosed[0] || open[0] || null;
  }
  // Nästa omgång att tippa – tidigaste openTo
  return (
    [...open].sort(
      (a, b) => Date.parse(a.openTo) - Date.parse(b.openTo)
    )[0] || null
  );
}

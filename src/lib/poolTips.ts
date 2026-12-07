/**
 * Hämtar öppna tippsajter från Sverige, England, världen, Afrika och Kina
 * (Hurbra, RoK, Expressen, Betii, Speltipssidan, HockeyNews, KickOff, PredictZ,
 * Forebet, SoccerTips ZA, TATASOCCER …) och matchar spikar/varningar mot
 * kupongens lag – samma idé som v75Tips. Powerplay och Hockey 9 delar hockeykällor.
 */

import type { MatchAnalysis, Outcome } from "./types";

export type ExpertTipMention = {
  source: string;
  url: string;
  title: string;
  team: string;
  eventNumber: number | null;
  outcome: Outcome | null;
  kind: "spik" | "fade" | "cover" | "mention" | "open";
  snippet: string;
  /** Om open: spelarnamn eller kort hint från snutten */
  playerHint?: string | null;
  /** Om open: frånvaro / tillbaka / ny spelare */
  openReason?: "absence" | "return" | "newcomer" | null;
};

export type ExpertTipSourceReport = {
  source: string;
  url: string;
  ok: boolean;
  title: string | null;
  note: string | null;
};

export type ExpertSpikeConsensus = {
  eventNumber: number;
  description: string;
  outcome: Outcome;
  sources: string[];
  voteCount: number;
  kind: "spik" | "fade" | "cover" | "open";
  note: string;
  playerHint?: string | null;
  openReason?: "absence" | "return" | "newcomer" | null;
};

export type PoolExpertTipsResult = {
  mentions: ExpertTipMention[];
  consensus: ExpertSpikeConsensus[];
  sources: ExpertTipSourceReport[];
  summary: string[];
};

const UA =
  "Mozilla/5.0 (compatible; MikaelsTips/1.0; +https://tryckrad.vercel.app)";

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#8230;/g, "…")
    .replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}

function titleFromHtml(html: string): string | null {
  const m = html.match(/<title[^>]*>([^<]+)/i);
  return m ? stripHtml(m[1]).slice(0, 160) : null;
}

async function fetchText(
  url: string,
  timeoutMs = 12000
): Promise<{ ok: boolean; status: number; text: string }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": UA,
        Accept: "text/html,application/xhtml+xml",
      },
      signal: ctrl.signal,
      cache: "no-store",
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch {
    return { ok: false, status: 0, text: "" };
  } finally {
    clearTimeout(t);
  }
}

async function fetchJson(
  url: string,
  timeoutMs = 15000
): Promise<{ ok: boolean; status: number; json: unknown }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": UA,
        Accept: "application/json",
      },
      signal: ctrl.signal,
      cache: "no-store",
    });
    const json = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, json };
  } catch {
    return { ok: false, status: 0, json: null };
  } finally {
    clearTimeout(t);
  }
}

function normalizeTeam(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const TEAM_ALIASES: Record<string, string[]> = {
  brynas: ["brynas", "bif"],
  orebro: ["orebro"],
  hv71: ["hv71", "hv 71", "hv"],
  bjorkloven: ["bjorkloven", "loven"],
  skelleftea: ["skelleftea", "saik"],
  farjestad: ["farjestad", "fbk"],
  malmo: ["malmo", "redhawks", "mif"],
  djurgarden: ["djurgarden", "dif"],
  timra: ["timra"],
  linkoping: ["linkoping", "lhc"],
  vaxjo: ["vaxjo", "lakers"],
  frolunda: ["frolunda"],
  lulea: ["lulea"],
  rogle: ["rogle"],
  mjolby: ["mjolby"],
  "vita hasten": ["vita hasten", "vh"],
  "aston villa": ["aston villa", "villa"],
  ipswich: ["ipswich", "ipswich town"],
  leeds: ["leeds", "leeds united"],
  coventry: ["coventry", "coventry city"],
  orebrosk: ["orebro", "enkoping"],
  "manchester united": ["manchester united", "man utd", "man united"],
  brentford: ["brentford"],
  birmingham: ["birmingham", "birmingham city"],
  bolton: ["bolton", "bolton wanderers"],
  derby: ["derby", "derby county"],
  watford: ["watford"],
  millwall: ["millwall"],
  burnley: ["burnley"],
  "west bromwich": ["west bromwich", "west brom", "wba"],
  "bristol city": ["bristol city"],
  "queens park rangers": ["queens park rangers", "qpr"],
  "sheffield united": ["sheffield united", "sheff utd", "blades"],
  blackburn: ["blackburn", "blackburn rovers"],
  charlton: ["charlton", "charlton athletic"],
  lincoln: ["lincoln", "lincoln city"],
  wolverhampton: ["wolverhampton", "wolves"],
  preston: ["preston", "preston north end"],
  norwich: ["norwich", "norwich city"],
  "real betis": ["real betis", "betis"],
  "rayo vallecano": ["rayo vallecano", "rayo"],
  frosinone: ["frosinone"],
  parma: ["parma"],
};

function teamNeedles(name: string): string[] {
  const n = normalizeTeam(name);
  const out = new Set<string>([n]);
  // Första ordet om det är ≥4 tecken (Brynäs, Malmö …)
  const first = n.split(" ")[0];
  if (first && first.length >= 4) out.add(first);
  for (const [key, aliases] of Object.entries(TEAM_ALIASES)) {
    if (n.includes(key) || aliases.some((a) => n.includes(a))) {
      out.add(key);
      for (const a of aliases) out.add(a);
    }
  }
  return [...out].filter((x) => x.length >= 3);
}

function dateSlugs(now = new Date()): {
  day: number;
  month: number;
  year: number;
  monthNameSv: string;
  ddmmyy: string;
  ddmm: string;
} {
  const day = now.getUTCDate();
  const month = now.getUTCMonth() + 1;
  const year = now.getUTCFullYear();
  const names = [
    "januari",
    "februari",
    "mars",
    "april",
    "maj",
    "juni",
    "juli",
    "augusti",
    "september",
    "oktober",
    "november",
    "december",
  ];
  const dd = String(day).padStart(2, "0");
  const mm = String(month).padStart(2, "0");
  return {
    day,
    month,
    year,
    monthNameSv: names[month - 1]!,
    ddmmyy: `${dd}/${mm}`,
    ddmm: `${dd}-${mm}`,
  };
}

type OpenRosterHit = {
  hit: boolean;
  playerHint: string | null;
  /** Varför matchen öppnas – styr UI-text */
  reasonKind: "absence" | "return" | "newcomer" | null;
};

function plausiblePlayerHint(name: string | null | undefined): string | null {
  if (!name) return null;
  const t = name.trim();
  if (t.length < 3 || t.length > 36) return null;
  if (!/^[A-ZÅÄÖ]/.test(t)) return null;
  if (
    /^(seger|slog|nyss|laget|match(?:en)?|tips|spel|utan|honom|henne|efter|skada|win|home|away|draw|today|preview)$/i.test(
      t
    )
  ) {
    return null;
  }
  return t;
}

function extractPlayerHint(
  snippet: string,
  verbs: RegExp
): string | null {
  return plausiblePlayerHint(
    snippet.match(
      new RegExp(
        `\\b([A-ZÅÄÖ][\\w'’-]+(?:\\s+[A-ZÅÄÖ][\\w'’-]+)?)\\b(?:\\s+(?:${verbs.source}))`,
        "i"
      )
    )?.[1] ?? null
  );
}

/** Negation: "inga nyckelspelare … borta", "inte skadad", "no one ruled out". */
function hasAbsenceNegation(snippet: string): boolean {
  const s = snippet.toLowerCase();
  return (
    /\binga?\b.{0,40}\b(nyckelspelare|spelare|avbräck).{0,40}\b(borta|skadad|saknas|missar)\b/.test(
      s
    ) ||
    /\b(inga?\s+bekräftade|ingen\s+bekräftad|inte\s+borta|ej\s+skadad|not\s+out|no\s+one\s+ruled\s+out|none\s+ruled\s+out)\b/.test(
      s
    ) ||
    /\b(utan\s+bekräftade\s+frånvaro|inga?\s+avstängningar)\b/.test(s)
  );
}

/**
 * Truppförändring som gör matchen svår att spika:
 * nyckelspelare borta, tillbaka efter skada, eller ny spelare/debut.
 */
function isRosterChangeOpenNarrative(snippet: string): OpenRosterHit {
  const s = snippet.toLowerCase();

  // Bara spelplats/underlag → inte öppet kort (Varberg-fallet)
  if (
    /\b(spelplats|underlag|arena|matta|flyttad|borås arena|påskbergsvall)\b/.test(
      s
    ) &&
    !/\b(missar|skadad|utesluten|avstängd|debuterar|nyförvärv|comeback)\b/.test(s)
  ) {
    return { hit: false, playerHint: null, reasonKind: null };
  }

  if (hasAbsenceNegation(snippet)) {
    return { hit: false, playerHint: null, reasonKind: null };
  }

  const absence =
    /\b(missar|borta|skadad|saknas|utesluten|avstängd|out|ruled out|sidelined|injured|unavailable|won't play|will miss)\b/.test(
      s
    );
  const returnVerb =
    /\b(tillbaka|åter(?:vänder|komst)?|comeback|åter\s+i\s+(?:laget|truppen|spel)|available again|returns?|fit again|cleared to play|makes? (?:his |her )?return|spelar\s+igen|är\s+tillbaka|med\s+igen|klart\s+för\s+spel)\b/.test(
      s
    );
  // Kräv spelarkontext – inte "laget är tillbaka i form"
  const returning =
    returnVerb &&
    (/\b(efter\s+skada|lång\s+frånvaro|månader?\s+(?:out|borta)|veckor?\s+(?:out|borta)|rehab|skadeuppeh[aå]ll)\b/.test(
      s
    ) ||
      /\b([a-zåäö]{3,})\s+(?:är\s+)?tillbaka\b/.test(s) ||
      /\b(?:spelaren|stjärnan|kaptenen|målvakten|centern|backen|forwarden|nyckelspelaren)\b.{0,30}\b(?:tillbaka|comeback|åter)/.test(
        s
      ) ||
      /\b(?:tillbaka|comeback|återvänder)\b.{0,40}\b(?:efter|från)\b/.test(s));
  const newcomer =
    /\b(nyförvärv|ny\s+spelare|debut(?:erar|en)?|första\s+match(?:en)?|gör\s+debut|makes?\s+(?:his\s+|her\s+)?debut|first\s+(?:shl|nhl|start|game)|nysign(?:erad|ing)|inkallad|kallats\s+in|lånas?\s+in|loan\s+(?:debut|spell))\b/.test(
      s
    );

  const doom =
    /\b(utan honom|utan henne|utan sin|kan inte vinna|svårt att vinna|omöjligt att vinna|beroende av|stjärnan|avgörande spelare|ryggraden|hjärtat i|saknar sin|tung frånvaro|kännbart|kännbar frånvaro|stor frånvaro|saknar .+ i truppen)\b/.test(
      s
    ) ||
    /\b(utan|without)\b.{0,40}\b(vinna|win|seger)\b/.test(s) ||
    /\b(can't|cannot|hard to)\b.{0,30}\bwin\b/.test(s);
  // "nyckelspelare" ensamt räknas bara med tydlig frånvaro (inte "inga nyckelspelare borta")
  const keyAbsenceDoom =
    /\bnyckelspelare\b/.test(s) &&
    /\b(missar|skadad|utesluten|avstängd|ruled out|sidelined)\b/.test(s) &&
    !hasAbsenceNegation(snippet);

  const uncertainty =
    /\b(hur som helst|öppet kort|svårbedömt|oförutsägbar|lotteri|allt kan hända|frågetecken|svårt att tippa|kan gå hur som)\b/.test(
      s
    );
  // "osäkert" ensamt är för svagt (spelplats/underlag) – kräver spelarkontext
  const softUncertain =
    /\bosäkert\b/.test(s) &&
    /\b(spelare|skad|status|trupp|elvan|start)\b/.test(s);

  const keyRole =
    /\b(stjärn|nyckel|första\s*center|första\s*back|målvakt|kapten|nyförvärv)\b/.test(
      s
    );

  // Tillbaka / ny spelare: tippare lyfter det → gardera
  if (returning) {
    const player =
      extractPlayerHint(
        snippet,
        /tillbaka|återvänder|comeback|spelar\s+igen|är\s+tillbaka|returns?/
      ) ??
      snippet.match(
        /\b([A-ZÅÄÖ][\w'’-]+(?:\s+[A-ZÅÄÖ][\w'’-]+)?)\b(?:\s+(?:är|kan vara|blir)\s+tillbaka)/i
      )?.[1] ??
      null;
    return {
      hit: true,
      playerHint: plausiblePlayerHint(player),
      reasonKind: "return",
    };
  }

  if (newcomer) {
    const player =
      extractPlayerHint(
        snippet,
        /debuterar|gör\s+debut|nyförvärv|nysign(?:erad)?|inkallad/
      ) ??
      plausiblePlayerHint(
        snippet.match(
          /\b(?:nyförvärvet|debutanten)\s+([A-ZÅÄÖ][\w'’-]+(?:\s+[A-ZÅÄÖ][\w'’-]+)?)/i
        )?.[1] ?? null
      );
    return { hit: true, playerHint: player, reasonKind: "newcomer" };
  }

  if (
    !(absence && (doom || keyAbsenceDoom)) &&
    !(absence && keyRole && /\b(tung|stor|kännbar|avgörande)\b/.test(s))
  ) {
    if (absence && (uncertainty || softUncertain)) {
      const player = extractPlayerHint(
        snippet,
        /missar|borta|skadad|saknas/
      );
      return { hit: true, playerHint: player, reasonKind: "absence" };
    }
    return { hit: false, playerHint: null, reasonKind: null };
  }

  const player =
    extractPlayerHint(snippet, /missar|borta|skadad|saknas|out|ruled/) ??
    plausiblePlayerHint(
      snippet.match(
        /(?:utan|without)\s+([A-ZÅÄÖ][\w'’-]+(?:\s+[A-ZÅÄÖ][\w'’-]+)?)/i
      )?.[1] ?? null
    );
  return { hit: true, playerHint: player, reasonKind: "absence" };
}

function classifySnippet(
  snippet: string
): { kind: ExpertTipMention["kind"]; outcome: Outcome | null } {
  if (isRosterChangeOpenNarrative(snippet).hit) {
    return { kind: "open", outcome: null };
  }
  const s = snippet.toLowerCase();
  let outcome: Outcome | null = null;
  // Tecken: SV + EN ("home win", "away win", "draw", "tips: 1")
  if (
    /\b(tips|spel|spik|tecken|pred(?:iction)?|pick)\s*[:\-]?\s*1\b/.test(s) ||
    /\bsingelet+a\b/.test(s) ||
    /\bettan\b/.test(s) ||
    /\bhemma(seger|laget)\b/.test(s) ||
    /\bhome\s+win\b/.test(s) ||
    /\bwin\s+prediction\b.{0,20}\bhome\b/.test(s) ||
    (/\bai\s+pick\b.{0,40}\bto\s+win\b/.test(s) && !/\baway\b/.test(s))
  ) {
    outcome = "1";
  } else if (
    /\b(tips|spel|spik|tecken|pred(?:iction)?|pick)\s*[:\-]?\s*2\b/.test(s) ||
    /\bsingeltv[aå]an\b/.test(s) ||
    /\btv[aå]an\b/.test(s) ||
    /\bborta(seger|laget)\b/.test(s) ||
    /\baway\s+win\b/.test(s) ||
    (/\bai\s+pick\b.{0,40}\bto\s+win\b/.test(s) && /\baway\b/.test(s))
  ) {
    outcome = "2";
  } else if (
    /\b(tips|spel|spik|tecken|pred(?:iction)?|pick)\s*[:\-]?\s*x\b/.test(s) ||
    /\bkryss(et)?\b/.test(s) ||
    /\bdraw\b/.test(s) ||
    /\bx\s*\d+%\b/.test(s)
  ) {
    outcome = "X";
  }

  if (
    /överstreck|varning|fälla|lämnar?\s+ettan|undvik|inte\s+spika|helgarder|1x2|x2\b|12\b|avoid|trap|overround/.test(
      s
    ) &&
    /överstreck|varning|fälla|lämnar?\s+ettan|undvik|helgarder|avoid|trap/.test(s)
  ) {
    return { kind: "fade", outcome };
  }
  if (
    /spik|dunderspik|kassask[aå]p|bankare|banker|best\s+bet|strong\s+(?:tip|pick)|klar\s+favorit|främsta\s+spik|dagens\s+bästa|omg[åa]ngens\s+bästa|veckans\s+spik|all\s+in|förtroendet\s+som\s+spik|singlad|spelvärd\s+singel|win\s+prediction|high\s+confidence|ai\s+pick/.test(
      s
    )
  ) {
    return { kind: "spik", outcome: outcome ?? null };
  }
  if (/halvgarder|helgarder|1x\b|x2\b|12\b|1x2/.test(s)) {
    return { kind: "cover", outcome };
  }
  return { kind: "mention", outcome };
}

/** Rubrik-mönster: "kassaskåp - Brynäs", "1. Skellefteå - Färjestad 1", m.m. */
function extractHeadlineSpikes(
  text: string,
  matches: MatchAnalysis[],
  source: string,
  url: string,
  title: string
): ExpertTipMention[] {
  const out: ExpertTipMention[] = [];
  const patterns = [
    /kassask[aå]p[^a-z0-9]{0,12}([a-zåäöéü0-9][a-zåäöéü0-9\s\/\-]{1,28})/gi,
    /bästa\s+spik[^a-z0-9]{0,20}([a-zåäöéü0-9][a-zåäöéü0-9\s\/\-]{1,28})/gi,
    /främsta\s+spik(?:bud)?[^a-z0-9]{0,20}([a-zåäöéü0-9][a-zåäöéü0-9\s\/\-]{1,28})/gi,
    /all\s+in[^a-z0-9]{0,8}([a-zåäöéü0-9][a-zåäöéü0-9\s\/\-]{1,28})/gi,
    /spikad\s+etta[^.]{0,40}/gi,
    /singelet+a[^.]{0,60}/gi,
    /dagens\s+bästa[^.!]{0,80}/gi,
  ];

  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      const snippet = m[0].replace(/\s+/g, " ").trim();
      for (const match of matches) {
        for (const side of [match.home.name, match.away.name] as const) {
          const needles = teamNeedles(side);
          if (!needles.some((n) => normalizeTeam(snippet).includes(n))) {
            continue;
          }
          const outcome = side === match.home.name ? "1" : "2";
          out.push({
            source,
            url,
            title,
            team: side,
            eventNumber: match.eventNumber,
            outcome,
            kind: "spik",
            snippet: snippet.slice(0, 180),
          });
        }
      }
    }
  }

  // "1. Skellefteå - Färjestad 1" / "3. Brynäs – Örebro 1" i tipptabeller
  for (const match of matches) {
    const homeN = teamNeedles(match.home.name)[0];
    const awayN = teamNeedles(match.away.name)[0];
    if (!homeN || !awayN) continue;
    const rowRe = new RegExp(
      `${homeN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^\\n]{0,40}${awayN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^\\n]{0,24}\\b(1|x|2|1x2|12|1x|x2)\\b`,
      "i"
    );
    const row = rowRe.exec(text);
    if (!row) continue;
    const mark = row[1]!.toUpperCase();
    const snippet = row[0].replace(/\s+/g, " ").trim().slice(0, 180);
    // Hoppa över live/facit-resultat ("Modo 7 – 1", "4-3 STR")
    if (
      /\d\s*[–\-]\s*\d/.test(snippet) &&
      !/\b(1x2|12|1x|x2)\b/i.test(snippet)
    ) {
      continue;
    }
    if (mark === "1" || mark === "2" || mark === "X") {
      out.push({
        source,
        url,
        title,
        team: mark === "2" ? match.away.name : match.home.name,
        eventNumber: match.eventNumber,
        outcome: mark as Outcome,
        kind: "spik",
        snippet,
      });
    } else {
      out.push({
        source,
        url,
        title,
        team: match.home.name,
        eventNumber: match.eventNumber,
        outcome: null,
        kind: "cover",
        snippet,
      });
    }
  }

  return out;
}

/**
 * Kval/retur: "vann första 2–0", "tvåmålsövertag", "måste vinna med minst två".
 * → spika laget med övertag (Varberg-fallet), inte helgardera.
 */
function extractTwoLegSpikes(
  text: string,
  matches: MatchAnalysis[],
  source: string,
  url: string,
  title: string
): ExpertTipMention[] {
  const out: ExpertTipMention[] = [];
  const lower = text.toLowerCase();
  if (
    !/\b(kval|retur|play-?off|agg(?:regate)?|övertag|försprång|första\s+möte|första\s+match)\b/i.test(
      lower
    )
  ) {
    return out;
  }

  for (const match of matches) {
    for (const side of [match.home.name, match.away.name] as const) {
      const needles = teamNeedles(side);
      const sideHit = needles.some((n) => lower.includes(n));
      if (!sideHit) continue;

      // Hitta snutt runt laget
      let snippet = "";
      for (const n of needles) {
        const idx = lower.indexOf(n);
        if (idx < 0) continue;
        snippet = text
          .slice(Math.max(0, idx - 120), Math.min(text.length, idx + n.length + 160))
          .replace(/\s+/g, " ")
          .trim();
        break;
      }
      if (!snippet) continue;
      const s = snippet.toLowerCase();

      const lead =
        /\b(tvåmålsövertag|tremålsövertag|övertag|försprång|vann\s+första|led(?:er|ning)|aggregate\s+lead|leads?\s+\d)/i.test(
          s
        ) ||
        /\bvann\b.{0,40}\b(2\s*[-–]\s*0|3\s*[-–]\s*0|2\s*[-–]\s*1|3\s*[-–]\s*1)\b/.test(
          s
        );
      const mustChase =
        /\b(måste\s+vinna|behöver\s+vinna|behöver\s+en\s+.*seger|must\s+win|needs?\s+to\s+win)\b/.test(
          s
        );

      // Om motståndaren måste jaga → side med övertag är den andra
      if (mustChase && !lead) {
        // This side must chase → opponent has lead; skip marking this side as spike
        continue;
      }
      if (!lead && !mustChase) continue;
      if (!lead) continue;

      out.push({
        source,
        url,
        title,
        team: side,
        eventNumber: match.eventNumber,
        outcome: side === match.home.name ? "1" : "2",
        kind: "spik",
        snippet: snippet.slice(0, 200),
      });
    }

    // "Östersund måste vinna" nära Varberg-match → spika hemma (Varberg)
    const homeN = teamNeedles(match.home.name);
    const awayN = teamNeedles(match.away.name);
    const blob = lower;
    const awayMust =
      awayN.some((n) => blob.includes(n)) &&
      /\b(måste\s+vinna|behöver\s+vinna|must\s+win)\b/.test(blob) &&
      homeN.some((n) => blob.includes(n));
    if (awayMust) {
      out.push({
        source,
        url,
        title,
        team: match.home.name,
        eventNumber: match.eventNumber,
        outcome: "1",
        kind: "spik",
        snippet: "Kvalretur: bortalaget måste jaga → hemmalag med övertag",
      });
    }
  }

  return out;
}

/** Extra sweep: truppförändring (borta / tillbaka / debut) nära lag i artikeln. */
function extractOpenFromAbsence(
  text: string,
  matches: MatchAnalysis[],
  source: string,
  url: string,
  title: string
): ExpertTipMention[] {
  const out: ExpertTipMention[] = [];
  const patterns = [
    /.{0,80}\b(?:missar|borta|skadad|saknas|utesluten|avstängd)\b.{0,100}\b(?:utan honom|utan henne|kan inte vinna|svårt att vinna|tung frånvaro|kännbar frånvaro|hur som helst|öppet kort)\b.{0,60}/gi,
    /.{0,80}\b(?:utan honom|utan henne|kan inte vinna|svårt att vinna|tung frånvaro|kännbar frånvaro)\b.{0,100}\b(?:missar|borta|skadad|saknas)\b.{0,60}/gi,
    /.{0,60}\b(?:stjärnan|nyckelspelaren|kaptenen|första\s*centern|målvakten)\b.{0,40}\b(?:missar|borta|skadad|saknas)\b.{0,80}/gi,
    /.{0,80}\b(?:tillbaka|comeback|återvänder|åter\s+i\s+(?:laget|truppen|spel)|spelar\s+igen)\b.{0,100}/gi,
    /.{0,80}\b(?:nyförvärv|debuterar|gör\s+debut|första\s+match(?:en)?|nysignerad|inkallad)\b.{0,100}/gi,
  ];
  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      const snippet = m[0].replace(/\s+/g, " ").trim();
      const open = isRosterChangeOpenNarrative(snippet);
      if (
        !open.hit &&
        !/\b(missar|borta|skadad|saknas|tillbaka|comeback|debut|nyförvärv)\b/i.test(
          snippet
        )
      ) {
        continue;
      }
      // Kräv att narrativet träffar (annars blir "tillbaka" för brusigt)
      if (!open.hit) continue;
      for (const match of matches) {
        for (const side of [match.home.name, match.away.name] as const) {
          const needles = teamNeedles(side);
          if (!needles.some((n) => normalizeTeam(snippet).includes(n))) {
            continue;
          }
          out.push({
            source,
            url,
            title,
            team: side,
            eventNumber: match.eventNumber,
            outcome: null,
            kind: "open",
            snippet: snippet.slice(0, 200),
            playerHint: open.playerHint,
            openReason: open.reasonKind,
          });
        }
      }
    }
  }
  return out;
}

function findTeamMentions(
  text: string,
  matches: MatchAnalysis[],
  source: string,
  url: string,
  title: string
): ExpertTipMention[] {
  const out: ExpertTipMention[] = [
    ...extractHeadlineSpikes(text, matches, source, url, title),
    ...extractSpeltipsColonSpikes(text, matches, source, url, title),
    ...extractOpenFromAbsence(text, matches, source, url, title),
    ...extractTwoLegSpikes(text, matches, source, url, title),
  ];
  const lower = text.toLowerCase();

  for (const m of matches) {
    for (const side of [m.home.name, m.away.name] as const) {
      const needles = teamNeedles(side);
      for (const needle of needles) {
        const re = new RegExp(
          `(^|[^a-z0-9])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`,
          "i"
        );
        let searchFrom = 0;
        let hit = 0;
        while (hit < 4) {
          const slice = lower.slice(searchFrom);
          const found = re.exec(slice);
          if (!found || found.index == null) break;
          const abs = searchFrom + found.index;
          const start = Math.max(0, abs - 160);
          const end = Math.min(text.length, abs + needle.length + 180);
          const snippet = text.slice(start, end).replace(/\s+/g, " ").trim();
          const openInfo = isRosterChangeOpenNarrative(snippet);
          const { kind, outcome } = openInfo.hit
            ? { kind: "open" as const, outcome: null }
            : classifySnippet(snippet);
          let resolved = outcome;
          if (kind === "spik" && !resolved) {
            resolved = side === m.home.name ? "1" : "2";
          } else if (kind === "spik" && resolved) {
            if (resolved === "1" && side === m.away.name) {
              searchFrom = abs + needle.length;
              hit++;
              continue;
            }
            if (resolved === "2" && side === m.home.name) {
              searchFrom = abs + needle.length;
              hit++;
              continue;
            }
          }
          // "Tips: 1" / "Spel: 1" nära laget → spik även utan spik-ord
          if (
            kind === "mention" &&
            /\b(?:tips|spel)\s*[:\-]?\s*[12x]\b/i.test(snippet)
          ) {
            const tipM = snippet.match(
              /\b(?:tips|spel)\s*[:\-]?\s*([12x])\b/i
            );
            const tipO = (tipM?.[1]?.toUpperCase() === "X"
              ? "X"
              : tipM?.[1]) as Outcome | undefined;
            if (tipO === "1" || tipO === "2" || tipO === "X") {
              const asHome = tipO === "1" && side === m.home.name;
              const asAway = tipO === "2" && side === m.away.name;
              if (asHome || asAway || tipO === "X") {
                out.push({
                  source,
                  url,
                  title,
                  team: side,
                  eventNumber: m.eventNumber,
                  outcome: tipO,
                  kind: "spik",
                  snippet: snippet.slice(0, 180),
                });
                searchFrom = abs + needle.length;
                hit++;
                continue;
              }
            }
          }
          out.push({
            source,
            url,
            title,
            team: side,
            eventNumber: m.eventNumber,
            outcome: resolved,
            kind,
            snippet: snippet.slice(0, 180),
            playerHint: kind === "open" ? openInfo.playerHint : null,
            openReason: kind === "open" ? openInfo.reasonKind : null,
          });
          searchFrom = abs + needle.length;
          hit++;
        }
      }
    }
  }

  const seen = new Set<string>();
  return out.filter((x) => {
    const k = `${x.source}|${x.eventNumber}|${x.kind}|${x.outcome}|${normalizeTeam(x.team)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

async function scrapeFirstOk(
  urls: string[],
  source: string,
  matches: MatchAnalysis[]
): Promise<{ mentions: ExpertTipMention[]; report: ExpertTipSourceReport }> {
  for (const url of urls) {
    const page = await fetchText(url);
    if (!page.ok || page.text.length < 400) continue;
    const title = titleFromHtml(page.text) || source;
    const text = stripHtml(page.text);
    const mentions = findTeamMentions(text, matches, source, url, title);
    return {
      mentions,
      report: {
        source,
        url,
        ok: true,
        title,
        note: `${mentions.length} lagträffar`,
      },
    };
  }
  return {
    mentions: [],
    report: {
      source,
      url: urls[0] || "",
      ok: false,
      title: null,
      note: "Ingen öppen sida hittades",
    },
  };
}

function powerplayUrls(d: ReturnType<typeof dateSlugs>): string[] {
  return [
    `https://hurbra.se/powerplay-${d.day}-${d.monthNameSv}-${d.year}/`,
    `https://www.rekatochklart.com/tips/powerplay/powerplay-tips-${String(d.day).padStart(2, "0")}-${String(d.month).padStart(2, "0")}/`,
    `https://www.expressen.se/sport/hockey/tips/`,
    "https://betii.se/powerplay-tips",
    "https://speltipssidan.se/shl/",
    "https://hockeynews.se/speltips",
  ];
}

/**
 * Speltipssidan: "👉 Spel: 1 – Frölunda vinner", "veckans spik", tabellrader.
 */
function extractSpeltipsColonSpikes(
  text: string,
  matches: MatchAnalysis[],
  source: string,
  url: string,
  title: string
): ExpertTipMention[] {
  const out: ExpertTipMention[] = [];
  const playRe =
    /(?:👉\s*)?Spel:\s*(1X2|X2|1X|12|[12Xx])\s*[–\-]\s*([A-Za-zÅÄÖåäöÉéÜü0-9][^.]{1,48}?)(?:\s+vinner|\s+eller|\s*$)/gi;
  for (const m of text.matchAll(playRe)) {
    const markRaw = m[1]!.toUpperCase();
    const teamBit = m[2]!.replace(/\s+/g, " ").trim();
    const snippet = m[0].replace(/\s+/g, " ").trim().slice(0, 180);
    for (const match of matches) {
      for (const side of [match.home.name, match.away.name] as const) {
        const needles = teamNeedles(side);
        if (!needles.some((n) => normalizeTeam(teamBit).includes(n))) {
          continue;
        }
        if (markRaw === "1" || markRaw === "2" || markRaw === "X") {
          const wantHome = markRaw === "1" && side === match.home.name;
          const wantAway = markRaw === "2" && side === match.away.name;
          if (!wantHome && !wantAway && markRaw !== "X") continue;
          out.push({
            source,
            url,
            title,
            team: side,
            eventNumber: match.eventNumber,
            outcome: markRaw as Outcome,
            kind: "spik",
            snippet,
          });
        } else {
          const outcome: Outcome | null =
            markRaw === "1X" || markRaw === "12"
              ? "1"
              : markRaw === "X2"
                ? "2"
                : null;
          out.push({
            source,
            url,
            title,
            team: side,
            eventNumber: match.eventNumber,
            outcome,
            kind: "cover",
            snippet,
          });
        }
      }
    }
  }

  // "⭐ Veckans spik Färjestad BK – 2" / "Omgångens bästa spel: Färjestad BK – 1"
  // Undvik facit/recaps: "veckans spik höll … 3–1"
  const headlineRe =
    /(?:veckans\s+spik|omg[åa]ngens\s+bästa\s+spel)\s*[:\-]?\s*([A-Za-zÅÄÖåäöÉéÜü][A-Za-zÅÄÖåäöÉéÜü0-9\s\.\/]{0,40}?)\s*[–\-]\s*([12Xx])(?!\d)/gi;
  for (const m of text.matchAll(headlineRe)) {
    const teamBit = m[1]!.replace(/\s+/g, " ").trim();
    const mark = m[2]!.toUpperCase() as Outcome;
    const snippet = m[0].replace(/\s+/g, " ").trim().slice(0, 180);
    if (
      /\b(höll|slog|gick\s+in|föll|missade|rätt|fel)\b/i.test(snippet) ||
      /\bhöll\b/i.test(teamBit)
    ) {
      continue;
    }
    for (const match of matches) {
      for (const side of [match.home.name, match.away.name] as const) {
        const needles = teamNeedles(side);
        if (!needles.some((n) => normalizeTeam(teamBit).includes(n))) {
          continue;
        }
        out.push({
          source,
          url,
          title,
          team: side,
          eventNumber: match.eventNumber,
          outcome: mark === "X" ? "X" : mark,
          kind: "spik",
          snippet,
        });
      }
    }
  }
  return out;
}

function topptipsetUrls(d: ReturnType<typeof dateSlugs>): string[] {
  return [
    `https://www.rekatochklart.com/tips/topptipset/topptipset-tips-${String(d.day).padStart(2, "0")}-${String(d.month).padStart(2, "0")}/`,
    `https://hurbra.se/topptipset-${d.day}-${d.monthNameSv}-${d.year}/`,
    "https://tipshunter.com/tag/topptipset/",
    "https://betii.se/topptipset-tips",
  ];
}

/** England / UK – öppna tippsidor. */
function englandTipUrls(): string[] {
  return [
    "https://www.kickoff.co.uk/english-premier-league-predictions-stats-odds/",
    "https://www.predictz.com/predictions/today/premier-league/",
    "https://www.predictz.com/predictions/today/",
    "https://www.forebet.com/en/football-tips-and-predictions-for-england/premier-league",
    "https://www.bbc.com/sport/football/premier-league",
  ];
}

/** Globala öppna predictions (EU + världen). */
function worldTipUrls(): string[] {
  return [
    "https://www.forebet.com/en/football-tips-and-predictions-for-today",
    "https://www.predictz.com/predictions/today/",
    "https://www.goal.com/en/news/betting",
    "https://www.espn.com/soccer/",
  ];
}

/** Afrika – öppna tippsidor (SA, Nigeria m.fl.). */
function africaTipUrls(): string[] {
  return [
    "https://soccertips.co.za/matches-today/",
    "https://nigerianmatchday.com/premier-league-predictions/",
    "https://www.kickoff.com/",
    "https://www.goal.com/en-ng/news/betting",
  ];
}

/**
 * Matcha engelska "Leeds win" / "Aston Villa to win" mot lag på kupongen.
 */
function extractEnglishTeamWinSpikes(
  text: string,
  matches: MatchAnalysis[],
  source: string,
  url: string,
  title: string
): ExpertTipMention[] {
  const out: ExpertTipMention[] = [];
  for (const match of matches) {
    for (const side of [match.home.name, match.away.name] as const) {
      const needles = teamNeedles(side);
      for (const needle of needles) {
        if (needle.length < 4) continue;
        const esc = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const winRe = new RegExp(
          `(${esc})\\s+(?:win(?:s)?\\s+prediction|to\\s+win|win\\s+prediction|win\\b)`,
          "i"
        );
        const pickRe = new RegExp(
          `(?:ai\\s+pick|prediction|tip|best\\s+bet)[^\\n.]{0,60}(${esc})`,
          "i"
        );
        const m1 = winRe.exec(text);
        const m2 = pickRe.exec(text);
        const hit = m1 || m2;
        if (!hit) continue;
        const snippet = hit[0].replace(/\s+/g, " ").trim().slice(0, 180);
        out.push({
          source,
          url,
          title,
          team: side,
          eventNumber: match.eventNumber,
          outcome: side === match.home.name ? "1" : "2",
          kind: "spik",
          snippet,
        });
      }
    }
  }
  return out;
}

/** TATASOCCER (tata.best) – kinesisk fotbollsguru med offentlig träffstatistik. */
const TATA_SOURCE = "TATASOCCER (Kina)";
const TATA_URL = "https://www.tata.best/";

type TataPredictionSummary = {
  predictedLabel?: string | null;
  predictedScore?: string | null;
  confidenceStars?: number | null;
  isUpsetAlert?: boolean | null;
};

type TataMatchRow = {
  fixture?: {
    id?: number;
    date?: string;
    status?: { short?: string | null } | null;
  } | null;
  teams?: {
    home?: { name?: string | null } | null;
    away?: { name?: string | null } | null;
  } | null;
  league?: { name?: string | null } | null;
  _prediction_summary?: {
    zh?: TataPredictionSummary | null;
    en?: TataPredictionSummary | null;
  } | null;
};

function teamNameHits(couponName: string, tataName: string): boolean {
  const target = normalizeTeam(tataName);
  if (!target) return false;
  return teamNeedles(couponName).some((n) => {
    if (n.length < 3) return false;
    if (target.includes(n)) return true;
    // Tillåt kort kupongnamn vs längre Tata-namn (t.ex. "hacken" vs "bk hacken")
    const t0 = target.split(" ")[0] || target;
    return n.length >= 5 && (n.includes(t0) || t0.includes(n));
  });
}

function sidesMatchTata(
  homeName: string,
  awayName: string,
  tataHome: string,
  tataAway: string
): boolean {
  const homeOk = teamNameHits(homeName, tataHome);
  const awayOk = teamNameHits(awayName, tataAway);
  if (homeOk && awayOk) return true;
  // Neutral plan / spegelvänd listing
  return teamNameHits(homeName, tataAway) && teamNameHits(awayName, tataHome);
}

/** Enkel fixtur-input så Oddset/pooler kan dela samma kinesiska tippkälla. */
export type TataFixtureInput = {
  eventNumber: number;
  home: string;
  away: string;
};

export type TataTipHit = {
  eventNumber: number;
  home: string;
  away: string;
  outcome: Outcome;
  kind: "spik" | "cover";
  snippet: string;
  title: string;
  url: string;
};

function tataStatusTippable(short: string | null | undefined): boolean {
  if (!short) return true;
  const s = short.toUpperCase();
  if (["FT", "AET", "PEN", "CANC", "ABD", "AWD", "WO"].includes(s)) {
    return false;
  }
  return true;
}

function translateTataLabel(raw: string): {
  outcome: Outcome | null;
  kind: "spik" | "cover";
  labelSv: string;
} {
  const label = raw.trim();
  const lower = label.toLowerCase();

  if (
    label === "主胜" ||
    lower === "home win" ||
    lower === "home" ||
    lower === "1"
  ) {
    return { outcome: "1", kind: "spik", labelSv: "hemmavinst (1)" };
  }
  if (
    label === "客胜" ||
    lower === "away win" ||
    lower === "away" ||
    lower === "2"
  ) {
    return { outcome: "2", kind: "spik", labelSv: "bortavinst (2)" };
  }
  if (label === "平局" || lower === "draw" || lower === "x") {
    return { outcome: "X", kind: "spik", labelSv: "oavgjort (X)" };
  }
  if (
    label === "主胜/平局" ||
    label === "主不败" ||
    lower === "home win/draw" ||
    lower.includes("home win/draw")
  ) {
    return {
      outcome: "1",
      kind: "cover",
      labelSv: "1X – hemma eller oavgjort",
    };
  }
  if (
    label === "平局/客胜" ||
    label === "客不败" ||
    lower === "draw/away win" ||
    lower.includes("draw/away")
  ) {
    return {
      outcome: "2",
      kind: "cover",
      labelSv: "X2 – oavgjort eller borta",
    };
  }
  if (label.includes("主胜") && label.includes("平")) {
    return {
      outcome: "1",
      kind: "cover",
      labelSv: "1X – hemma eller oavgjort",
    };
  }
  if (label.includes("客胜") && label.includes("平")) {
    return {
      outcome: "2",
      kind: "cover",
      labelSv: "X2 – oavgjort eller borta",
    };
  }
  return { outcome: null, kind: "spik", labelSv: label };
}

function pickTataSummary(
  row: TataMatchRow
): TataPredictionSummary | null {
  const block = row._prediction_summary;
  if (!block) return null;
  const en = block.en;
  const zh = block.zh;
  if (en?.predictedLabel) return en;
  if (zh?.predictedLabel) return zh;
  return en ?? zh ?? null;
}

function translateTataAdviceLine(raw: string): string | null {
  const t = raw.replace(/\*\*/g, "").trim();
  if (!t) return null;
  const mapped = t
    .replace(/客队让半球可跟/g, "bortalaget −0,5 går att följa")
    .replace(/波胆优先/g, "prioritera resultaten ")
    .replace(/回避主队大胜方向/g, "undvik hemmastorseger")
    .replace(/主队/g, "hemma")
    .replace(/客队/g, "borta")
    .replace(/一球小胜/g, "enmålsseger")
    .replace(/小心赢球输指/g, "akta snäv seger mot handicappen")
    .replace(/防冷平需关注/g, "håll koll på skräll-oavgjort")
    .replace(/看好/g, "tippar ")
    .replace(/将取胜/g, "vinner")
    .replace(/但过程艰难/g, "men det blir knackigt")
    .replace(/比分倾向于/g, "resultat mot ")
    .replace(/与/g, " och ")
    .replace(/，/g, ", ")
    .replace(/。/g, ". ")
    .replace(/；/g, "; ")
    .trim();
  // Visa bara om mestadels översatt (lågt antal CJK-tecken)
  const cjk = (mapped.match(/[\u4e00-\u9fff]/g) || []).length;
  if (cjk > 8) return null;
  return mapped.slice(0, 140) || null;
}

function parseTataPublicPrediction(text: string): {
  label: string | null;
  score: string | null;
  stars: number | null;
  upset: boolean;
  blurbSv: string | null;
} {
  const pickM =
    text.match(/\bpick:\s*\*\*?(HOME|DRAW|AWAY|1|X|2)\*\*?/i) ||
    text.match(/胜平负(?:方向|选项)\s*[:：]\s*\*\*([^*]+)\*\*/u) ||
    text.match(/倾向预测\s*[:：]\s*\*\*([^*]+)\*\*/u);
  const scoreM =
    text.match(/比分预测\s*[:：][^*\n]*\*\*([^*]+)\*\*/u) ||
    text.match(/波胆建议\s*[:：]\s*\*\*([^*]+)\*\*/u) ||
    text.match(/predictedScore\s*[:：]\s*\*\*([^*]+)\*\*/i);
  const starCount = (text.match(/★/g) || []).length;
  const upsetYes =
    /(?:冷门预警|爆冷\/?诱盘预警|爆冷)\s*[:：]\s*\*\*是\*\*/u.test(text) ||
    /isUpsetAlert["']?\s*:\s*true/i.test(text);
  const upsetNo =
    /(?:冷门预警|爆冷\/?诱盘预警)\s*[:：]\s*\*\*否\*\*/u.test(text);

  let label = pickM?.[1]?.trim() || null;
  if (label) {
    const up = label.toUpperCase();
    if (up === "HOME" || up === "1" || label === "主胜") label = "Home Win";
    else if (up === "AWAY" || up === "2" || label === "客胜") label = "Away Win";
    else if (up === "DRAW" || up === "X" || label === "平局") label = "Draw";
    else if (label === "主胜/平局" || label === "主不败") label = "Home Win/Draw";
    else if (label === "平局/客胜" || label === "客不败") label = "Draw/Away Win";
  }

  const adviceM =
    text.match(/直观建议\s*[:：]\s*\*\*([^*]+)\*\*/u) ||
    text.match(/直白脚本\s*[:：]\s*\*\*([^*]+)\*\*/u) ||
    text.match(/最终研判[：:]\s*\*\*([^*]+)\*\*/u);
  const blurbSv = adviceM?.[1]
    ? translateTataAdviceLine(adviceM[1])
    : null;

  return {
    label,
    score: scoreM?.[1]?.trim() || null,
    stars: starCount > 0 ? Math.min(5, starCount) : null,
    upset: upsetYes && !upsetNo,
    blurbSv,
  };
}

function buildTataSnippet(opts: {
  labelSv: string;
  score?: string | null;
  stars?: number | null;
  upset?: boolean;
  accuracyPct?: number | null;
  league?: string | null;
  blurbSv?: string | null;
}): string {
  const parts = [`TATASOCCER tipsar ${opts.labelSv}`];
  if (opts.score) parts.push(`Tippat resultat: ${opts.score}`);
  if (opts.stars != null && opts.stars > 0) {
    parts.push(`Förtroende: ${opts.stars}/5`);
  }
  if (opts.upset) parts.push("Skrällvarning");
  if (opts.league) parts.push(`Liga: ${opts.league}`);
  if (opts.accuracyPct != null) {
    parts.push(`Historik ca ${opts.accuracyPct.toFixed(1).replace(".", ",")}% rätt`);
  }
  if (opts.blurbSv) parts.push(opts.blurbSv);
  return parts.join(". ").slice(0, 220);
}

/**
 * Hämtar TATASOCCER-tips mot godtyckliga fixturer (poolkupong eller Oddset).
 * Översätter 1X2 till svenska och filtrerar bort avslutade matcher.
 */
export async function fetchTataSoccerTips(
  fixtures: TataFixtureInput[]
): Promise<{ tips: TataTipHit[]; report: ExpertTipSourceReport }> {
  const empty = (note: string, ok = false) => ({
    tips: [] as TataTipHit[],
    report: {
      source: TATA_SOURCE,
      url: TATA_URL,
      ok,
      title: "TATASOCCER",
      note,
    },
  });

  if (!fixtures.length) {
    return empty("Inga fixturer att matcha", true);
  }

  const [statsRes, feedRes] = await Promise.all([
    fetchJson("https://www.tata.best/api/prediction-stats"),
    fetchJson("https://www.tata.best/api/matches"),
  ]);

  if (!feedRes.ok || !Array.isArray(feedRes.json)) {
    return empty(
      `Kunde inte nå TATASOCCER (HTTP ${feedRes.status || "timeout"})`
    );
  }

  const feed = feedRes.json as TataMatchRow[];
  const statsJson =
    statsRes.ok && statsRes.json && typeof statsRes.json === "object"
      ? (statsRes.json as {
          all?: { resultAccuracy?: number };
          recent?: Array<{
            matchId?: number;
            home?: string;
            away?: string;
            league?: string;
          }>;
        })
      : null;
  const accuracyPct =
    typeof statsJson?.all?.resultAccuracy === "number"
      ? statsJson.all.resultAccuracy * 100
      : null;

  const candidateIds = new Set<number>();
  const idToFixture = new Map<number, TataFixtureInput>();

  const consider = (row: {
    id?: number | null;
    home?: string | null;
    away?: string | null;
  }) => {
    if (!row.id || !row.home || !row.away) return;
    for (const fix of fixtures) {
      if (!sidesMatchTata(fix.home, fix.away, row.home, row.away)) continue;
      candidateIds.add(row.id);
      idToFixture.set(row.id, fix);
    }
  };

  for (const row of feed) {
    consider({
      id: row.fixture?.id,
      home: row.teams?.home?.name,
      away: row.teams?.away?.name,
    });
  }
  for (const recent of statsJson?.recent || []) {
    consider({
      id: recent.matchId,
      home: recent.home,
      away: recent.away,
    });
  }

  const tippableFeed = feed.filter((row) =>
    tataStatusTippable(row.fixture?.status?.short)
  );
  for (const row of tippableFeed) {
    consider({
      id: row.fixture?.id,
      home: row.teams?.home?.name,
      away: row.teams?.away?.name,
    });
  }

  if (!candidateIds.size) {
    return empty(
      accuracyPct != null
        ? `Ingen kupongträff just nu (TATASOCCER ca ${accuracyPct
            .toFixed(1)
            .replace(".", ",")} % rätt historiskt)`
        : "Ingen kupongträff just nu",
      true
    );
  }

  const ids = [...candidateIds].slice(0, 24);
  const detailRes = await fetchJson(
    `https://www.tata.best/api/matches?ids=${ids.join(",")}`
  );
  const detailed: TataMatchRow[] = Array.isArray(detailRes.json)
    ? (detailRes.json as TataMatchRow[])
    : [];
  const byId = new Map<number, TataMatchRow>();
  for (const row of detailed) {
    const id = row.fixture?.id;
    if (id != null) byId.set(id, row);
  }
  for (const row of feed) {
    const id = row.fixture?.id;
    if (id != null && !byId.has(id)) byId.set(id, row);
  }

  const tips: TataTipHit[] = [];
  let publicFetches = 0;

  for (const id of ids) {
    const fix = idToFixture.get(id);
    if (!fix) continue;
    const row = byId.get(id);
    if (!row || !tataStatusTippable(row.fixture?.status?.short)) continue;

    let summary = pickTataSummary(row);
    let blurbSv: string | null = null;

    const needsPublic = !summary?.predictedLabel || publicFetches < 6;
    if (needsPublic && publicFetches < 6) {
      const pub = await fetchJson(
        `https://www.tata.best/api/public-prediction?matchId=${id}`
      );
      publicFetches++;
      if (pub.ok && pub.json && typeof pub.json === "object") {
        const prediction = (
          pub.json as { prediction?: { predictionText?: string } }
        ).prediction;
        const text = prediction?.predictionText || "";
        if (text) {
          const parsed = parseTataPublicPrediction(text);
          blurbSv = parsed.blurbSv;
          if (!summary?.predictedLabel && parsed.label) {
            summary = {
              predictedLabel: parsed.label,
              predictedScore: parsed.score,
              confidenceStars: parsed.stars,
              isUpsetAlert: parsed.upset,
            };
          } else if (summary) {
            summary = {
              ...summary,
              predictedScore: summary.predictedScore || parsed.score,
              confidenceStars: summary.confidenceStars ?? parsed.stars,
              isUpsetAlert: summary.isUpsetAlert ?? parsed.upset,
            };
          }
        }
      }
    }

    if (!summary?.predictedLabel) continue;
    const mapped = translateTataLabel(summary.predictedLabel);
    if (!mapped.outcome) continue;

    const homeName = row.teams?.home?.name || fix.home;
    const awayName = row.teams?.away?.name || fix.away;
    tips.push({
      eventNumber: fix.eventNumber,
      home: homeName,
      away: awayName,
      outcome: mapped.outcome,
      kind: mapped.kind,
      title: `TATASOCCER: ${homeName} – ${awayName}`,
      url: `${TATA_URL}#/match/${id}`,
      snippet: buildTataSnippet({
        labelSv: mapped.labelSv,
        score: summary.predictedScore,
        stars: summary.confidenceStars,
        upset: Boolean(summary.isUpsetAlert),
        accuracyPct,
        league: row.league?.name || null,
        blurbSv,
      }),
    });
  }

  if (!tips.length) {
    return empty(
      accuracyPct != null
        ? `TATASOCCER läst (ca ${accuracyPct
            .toFixed(1)
            .replace(".", ",")} % rätt) – inga aktuella tips på kupongen`
        : "TATASOCCER läst – inga aktuella tips på kupongen",
      true
    );
  }

  return {
    tips,
    report: {
      source: TATA_SOURCE,
      url: TATA_URL,
      ok: true,
      title: "TATASOCCER",
      note: `${tips.length} kinesiska tips översatta till svenska${
        accuracyPct != null
          ? ` · historik ca ${accuracyPct.toFixed(1).replace(".", ",")} % rätt`
          : ""
      }`,
    },
  };
}

async function scrapeTataSoccer(
  matches: MatchAnalysis[]
): Promise<{ mentions: ExpertTipMention[]; report: ExpertTipSourceReport }> {
  const { tips, report } = await fetchTataSoccerTips(
    matches.map((m) => ({
      eventNumber: m.eventNumber,
      home: m.home.name,
      away: m.away.name,
    }))
  );
  const mentions: ExpertTipMention[] = tips.map((t) => {
    const match = matches.find((m) => m.eventNumber === t.eventNumber);
    const team =
      t.outcome === "2"
        ? match?.away.name || t.away
        : match?.home.name || t.home;
    return {
      source: TATA_SOURCE,
      url: t.url,
      title: t.title,
      team,
      eventNumber: t.eventNumber,
      outcome: t.outcome,
      kind: t.kind,
      snippet: t.snippet,
    };
  });
  return { mentions, report };
}

function isTataSource(name: string): boolean {
  return /tatasoccer|\(kina\)/i.test(name);
}

function tataConfidenceStars(note: string): number | null {
  const m = note.match(/Förtroende:\s*(\d)\s*\/\s*5/i);
  return m ? Number(m[1]) : null;
}

async function scrapeInternationalSource(
  source: string,
  urls: string[],
  matches: MatchAnalysis[]
): Promise<{ mentions: ExpertTipMention[]; report: ExpertTipSourceReport }> {
  const base = await scrapeFirstOk(urls, source, matches);
  if (!base.report.ok) return base;
  // Extra engelsk win-parsning på den sida som lyckades
  const page = await fetchText(base.report.url);
  if (!page.ok) return base;
  const title = titleFromHtml(page.text) || source;
  const text = stripHtml(page.text);
  const extra = extractEnglishTeamWinSpikes(
    text,
    matches,
    source,
    base.report.url,
    title
  );
  const merged = [...base.mentions, ...extra];
  const seen = new Set<string>();
  const uniq = merged.filter((x) => {
    const k = `${x.source}|${x.eventNumber}|${x.kind}|${x.outcome}|${normalizeTeam(x.team)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return {
    mentions: uniq,
    report: {
      ...base.report,
      note: `${uniq.length} lagträffar (internationellt)`,
    },
  };
}

async function scrapeExpressenHockey(
  matches: MatchAnalysis[]
): Promise<{ mentions: ExpertTipMention[]; report: ExpertTipSourceReport }> {
  const hub = "https://www.expressen.se/sport/hockey/tips/";
  const page = await fetchText(hub);
  if (!page.ok) {
    return {
      mentions: [],
      report: {
        source: "Expressen",
        url: hub,
        ok: false,
        title: null,
        note: `HTTP ${page.status}`,
      },
    };
  }
  const links = [
    ...page.text.matchAll(
      /href="((?:https:\/\/www\.expressen\.se)?\/sport\/hockey\/tips\/[^"#?]+)"/gi
    ),
  ]
    .map((m) =>
      m[1]!.startsWith("http")
        ? m[1]!
        : `https://www.expressen.se${m[1]!}`
    )
    .filter((u) => !/\/tips\/?$/i.test(u));
  // Prefer today's teams in slug
  const teamSlug = matches
    .flatMap((m) => [m.home.name, m.away.name])
    .map((n) =>
      n
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
    );
  const ranked = [...new Set(links)].sort((a, b) => {
    const score = (u: string) =>
      teamSlug.some((t) => t.length > 3 && u.includes(t)) ? 1 : 0;
    return score(b) - score(a);
  });
  const uniq = ranked.slice(0, 5);
  const mentions: ExpertTipMention[] = [];
  let lastTitle: string | null = null;
  let used = hub;
  for (const url of uniq) {
    const art = await fetchText(url);
    if (!art.ok) continue;
    used = url;
    lastTitle = titleFromHtml(art.text);
    mentions.push(
      ...findTeamMentions(
        stripHtml(art.text),
        matches,
        "Expressen",
        url,
        lastTitle || "Expressen"
      )
    );
  }
  return {
    mentions,
    report: {
      source: "Expressen",
      url: used,
      ok: mentions.length > 0 || page.ok,
      title: lastTitle,
      note: mentions.length
        ? `${mentions.length} lagträffar i ${uniq.length} artiklar`
        : "Inga lagträffar",
    },
  };
}

/** Speltipssidan SHL – tydliga "Spel: 1 – lag vinner"-rader (ej historik/nyheter). */
async function scrapeSpeltipssidanHockey(
  matches: MatchAnalysis[]
): Promise<{ mentions: ExpertTipMention[]; report: ExpertTipSourceReport }> {
  const urls = [
    "https://speltipssidan.se/shl/",
    "https://speltipssidan.se/nhl-hockey/",
  ];
  const mentions: ExpertTipMention[] = [];
  let used = urls[0]!;
  let lastTitle: string | null = null;
  let anyOk = false;
  for (const url of urls) {
    const page = await fetchText(url);
    if (!page.ok || page.text.length < 400) continue;
    anyOk = true;
    used = url;
    lastTitle = titleFromHtml(page.text) || "Speltipssidan";
    const text = stripHtml(page.text);
    // Bara explicita tipprader – sidans historik/recaps ger annars falska "öppet kort"
    mentions.push(
      ...extractSpeltipsColonSpikes(
        text,
        matches,
        "Speltipssidan",
        url,
        lastTitle
      ),
      ...extractHeadlineSpikes(text, matches, "Speltipssidan", url, lastTitle)
    );
  }
  const seen = new Set<string>();
  const deduped = mentions.filter((x) => {
    const k = `${x.eventNumber}|${x.kind}|${x.outcome}|${normalizeTeam(x.team)}|${x.snippet.slice(0, 40)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return {
    mentions: deduped,
    report: {
      source: "Speltipssidan",
      url: used,
      ok: anyOk,
      title: lastTitle,
      note: deduped.length
        ? `${deduped.length} tippträffar`
        : anyOk
          ? "Inga tippträffar"
          : "Ingen öppen sida hittades",
    },
  };
}

/**
 * HockeyNews (Andreas Eriksson m.fl.) – hubben /speltips + aktuella Powerplay-artiklar.
 */
async function scrapeHockeyNewsTips(
  matches: MatchAnalysis[]
): Promise<{ mentions: ExpertTipMention[]; report: ExpertTipSourceReport }> {
  const hub = "https://hockeynews.se/speltips";
  const page = await fetchText(hub);
  if (!page.ok) {
    return {
      mentions: [],
      report: {
        source: "HockeyNews",
        url: hub,
        ok: false,
        title: null,
        note: `HTTP ${page.status}`,
      },
    };
  }
  const links = [
    ...page.text.matchAll(/href="(\/speltips\/[^"#?]+)"/gi),
  ]
    .map((m) => `https://hockeynews.se${m[1]!}`)
    .filter((u) =>
      /powerplay|hockeyallsvensk|shl|dubbeln|oddset|hockey-?9|1x2|tipset/i.test(
        u
      )
    );
  const teamSlug = matches
    .flatMap((m) => [m.home.name, m.away.name])
    .map((n) =>
      n
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
    );
  const ranked = [...new Set(links)].sort((a, b) => {
    const score = (u: string) => {
      let s = /powerplay/i.test(u) ? 2 : 0;
      if (teamSlug.some((t) => t.length > 3 && u.includes(t))) s += 1;
      return s;
    };
    return score(b) - score(a);
  });
  const uniq = ranked.slice(0, 4);
  const mentions: ExpertTipMention[] = [];
  let lastTitle: string | null = titleFromHtml(page.text);
  let used = hub;
  // Bara tippartiklar (Powerplay m.m.) – hubbens nyhetslista ger brus
  for (const url of uniq) {
    const art = await fetchText(url);
    if (!art.ok) continue;
    used = url;
    lastTitle = titleFromHtml(art.text);
    mentions.push(
      ...findTeamMentions(
        stripHtml(art.text),
        matches,
        "HockeyNews",
        url,
        lastTitle || "HockeyNews"
      )
    );
  }
  return {
    mentions,
    report: {
      source: "HockeyNews",
      url: used,
      ok: mentions.length > 0 || page.ok,
      title: lastTitle,
      note: mentions.length
        ? `${mentions.length} lagträffar i ${uniq.length} artiklar`
        : page.ok
          ? "Inga lagträffar"
          : `HTTP ${page.status}`,
    },
  };
}

function buildConsensus(
  mentions: ExpertTipMention[],
  matches: MatchAnalysis[]
): ExpertSpikeConsensus[] {
  const byEvent = new Map<
    number,
    {
      outcome: Outcome;
      sources: Set<string>;
      kinds: Set<string>;
      note: string | null;
    }
  >();

  for (const m of mentions) {
    if (m.eventNumber == null || !m.outcome) continue;
    if (m.kind !== "spik" && m.kind !== "fade") continue;
    // Spikar väger; fade mot samma tecken räknas separat via kind
    if (m.kind === "fade") continue;
    const cur = byEvent.get(m.eventNumber) ?? {
      outcome: m.outcome,
      sources: new Set<string>(),
      kinds: new Set<string>(),
      note: null as string | null,
    };
    // Om flera outcomes: behåll det med flest källor (räknas efter)
    if (cur.sources.size === 0) cur.outcome = m.outcome;
    if (cur.outcome === m.outcome) {
      cur.sources.add(m.source);
      cur.kinds.add(m.kind);
      // Behåll TATASOCCER-snutt (förtroende/historik) i formelnoten
      if (isTataSource(m.source) && m.snippet) cur.note = m.snippet;
      byEvent.set(m.eventNumber, cur);
    } else {
      // rival outcome – bara byt om fler källor samlas senare
      const key = `${m.eventNumber}:${m.outcome}`;
      void key;
      const altSources = new Set(
        mentions
          .filter(
            (x) =>
              x.eventNumber === m.eventNumber &&
              x.outcome === m.outcome &&
              x.kind === "spik"
          )
          .map((x) => x.source)
      );
      if (altSources.size > cur.sources.size) {
        const tataSnippet =
          mentions.find(
            (x) =>
              x.eventNumber === m.eventNumber &&
              x.outcome === m.outcome &&
              x.kind === "spik" &&
              isTataSource(x.source) &&
              x.snippet
          )?.snippet ?? null;
        byEvent.set(m.eventNumber, {
          outcome: m.outcome,
          sources: altSources,
          kinds: new Set(["spik"]),
          note: tataSnippet,
        });
      }
    }
  }

  // Om samma källa också har cover/fade på matchen → spiken är svagare
  const coverOrFade = new Set<string>();
  for (const m of mentions) {
    if (
      (m.kind === "cover" || m.kind === "fade") &&
      m.eventNumber != null
    ) {
      coverOrFade.add(`${m.source}|${m.eventNumber}`);
    }
  }

  const out: ExpertSpikeConsensus[] = [];
  for (const [eventNumber, data] of byEvent) {
    if (data.sources.size < 1) continue;
    const match = matches.find((m) => m.eventNumber === eventNumber);
    if (!match) continue;
    const solidSources = [...data.sources].filter(
      (s) => !coverOrFade.has(`${s}|${eventNumber}`)
    );
    // Behåll bara källor som inte samtidigt garderar samma match
    const useSources = solidSources.length ? solidSources : [...data.sources];
    if (useSources.length < 1) continue;
    out.push({
      eventNumber,
      description: match.description,
      outcome: data.outcome,
      sources: useSources,
      voteCount: useSources.length,
      kind: "spik",
      note:
        data.note ||
        (useSources.length >= 2
          ? `Expertkonsensus ${data.outcome} (${useSources.join(", ")})`
          : `Öppen tippsajt: ${useSources[0]} → ${data.outcome}`),
    });
  }

  // Cover (t.ex. TATASOCCER 1X/X2) när ingen torrspik finns
  const covers = new Map<
    number,
    { outcome: Outcome; sources: Set<string>; note: string }
  >();
  for (const m of mentions) {
    if (m.kind !== "cover" || m.eventNumber == null || !m.outcome) continue;
    if (byEvent.has(m.eventNumber)) continue;
    const cur = covers.get(m.eventNumber) ?? {
      outcome: m.outcome,
      sources: new Set<string>(),
      note: m.snippet,
    };
    cur.sources.add(m.source);
    if (isTataSource(m.source) && m.snippet) cur.note = m.snippet;
    covers.set(m.eventNumber, cur);
  }
  for (const [eventNumber, data] of covers) {
    const match = matches.find((m) => m.eventNumber === eventNumber);
    if (!match) continue;
    const sources = [...data.sources];
    out.push({
      eventNumber,
      description: match.description,
      outcome: data.outcome,
      sources,
      voteCount: sources.length,
      kind: "cover",
      note:
        data.note ||
        `Gardering ${data.outcome === "1" ? "1X" : data.outcome === "2" ? "X2" : data.outcome} (${sources.join(", ")})`,
    });
  }

  // Fade-varningar (överstreckade) – minst 1 källa
  const fades = new Map<number, Set<string>>();
  for (const m of mentions) {
    if (m.kind !== "fade" || m.eventNumber == null) continue;
    const set = fades.get(m.eventNumber) ?? new Set();
    set.add(m.source);
    fades.set(m.eventNumber, set);
  }
  for (const [eventNumber, sources] of fades) {
    if (byEvent.has(eventNumber)) continue; // redan spik
    if (covers.has(eventNumber)) continue;
    const match = matches.find((m) => m.eventNumber === eventNumber);
    if (!match) continue;
    out.push({
      eventNumber,
      description: match.description,
      outcome: match.favourite,
      sources: [...sources],
      voteCount: sources.size,
      kind: "fade",
      note: `Varning från öppna källor (${[...sources].join(", ")}): gardera / undvik torrspik`,
    });
  }

  // Truppförändring (borta / tillbaka / ny) → öppet kort (slår spik)
  const opens = new Map<
    number,
    {
      sources: Set<string>;
      playerHint: string | null;
      openReason: "absence" | "return" | "newcomer" | null;
    }
  >();
  for (const m of mentions) {
    if (m.kind !== "open" || m.eventNumber == null) continue;
    const cur = opens.get(m.eventNumber) ?? {
      sources: new Set<string>(),
      playerHint: null as string | null,
      openReason: null as "absence" | "return" | "newcomer" | null,
    };
    cur.sources.add(m.source);
    if (!cur.playerHint && m.playerHint) cur.playerHint = m.playerHint;
    if (!cur.openReason && m.openReason) cur.openReason = m.openReason;
    opens.set(m.eventNumber, cur);
  }
  for (const [eventNumber, data] of opens) {
    const match = matches.find((m) => m.eventNumber === eventNumber);
    if (!match) continue;
    // Ta bort spik/fade på samma match – truppförändring gör kortet öppet
    const filtered = out.filter((c) => c.eventNumber !== eventNumber);
    out.length = 0;
    out.push(...filtered);
    const who = data.playerHint ? ` (${data.playerHint})` : "";
    const label =
      data.openReason === "return"
        ? `Spelare tillbaka${who}`
        : data.openReason === "newcomer"
          ? `Ny spelare/debut${who}`
          : `Nyckelspelare borta${who}`;
    const detail =
      data.openReason === "return"
        ? "tippsajter lyfter comeback – form/minuter osäkra"
        : data.openReason === "newcomer"
          ? "tippsajter lyfter nyförvärv/debut – svårt att värdera"
          : "tippsajter säger att laget tappar mycket";
    out.push({
      eventNumber,
      description: match.description,
      outcome: match.favourite,
      sources: [...data.sources],
      voteCount: data.sources.size,
      kind: "open",
      playerHint: data.playerHint,
      openReason: data.openReason,
      note: `${label} – ${detail}; matchen kan gå hur som helst (${[...data.sources].join(", ")})`,
    });
  }

  out.sort((a, b) => {
    const rank = (k: ExpertSpikeConsensus["kind"]) =>
      k === "open" ? 3 : k === "spik" ? 2 : 1;
    return (
      rank(b.kind) - rank(a.kind) ||
      b.voteCount - a.voteCount ||
      a.eventNumber - b.eventNumber
    );
  });
  return out;
}

/** Justera matchscores efter expertkonsensus från öppna tippsajter. */
export function applyExpertTipsToMatches(
  matches: MatchAnalysis[],
  consensus: ExpertSpikeConsensus[]
): { matches: MatchAnalysis[]; alerts: string[] } {
  if (!consensus.length) return { matches, alerts: [] };
  const openEvents = new Set(
    consensus.filter((c) => c.kind === "open").map((c) => c.eventNumber)
  );
  // Lås högst de 3 starkaste spikarna – flera källor, eller TATASOCCER-spik
  const lockable = new Set(
    consensus
      .filter((c) => {
        if (c.kind !== "spik" || openEvents.has(c.eventNumber)) return false;
        if (c.voteCount >= 2) return true;
        // Kinesisk guru vägs in i tippraden även som ensam källa
        return c.sources.some(isTataSource);
      })
      .sort((a, b) => {
        const aTata = a.sources.some(isTataSource) ? 1 : 0;
        const bTata = b.sources.some(isTataSource) ? 1 : 0;
        const aStars = tataConfidenceStars(a.note) ?? 0;
        const bStars = tataConfidenceStars(b.note) ?? 0;
        return (
          b.voteCount - a.voteCount || bStars - aStars || bTata - aTata
        );
      })
      .slice(0, 3)
      .map((c) => c.eventNumber)
  );
  const byEvent = new Map(consensus.map((c) => [c.eventNumber, c]));
  const alerts: string[] = [];

  const next = matches.map((m) => {
    const tip = byEvent.get(m.eventNumber);
    if (!tip) return m;

    let { score1, scoreX, score2 } = m;
    let tipOpenMatch: MatchAnalysis["tipOpenMatch"] = m.tipOpenMatch ?? null;
    const tata = tip.sources.some(isTataSource);
    const stars = tataConfidenceStars(tip.note);
    const strongTata = tata && stars != null && stars >= 4;
    const boost =
      tip.kind === "spik"
        ? tip.voteCount >= 2
          ? 0.12
          : strongTata
            ? 0.11
            : tata
              ? 0.08
              : 0.05
        : 0;
    if (tip.kind === "open") {
      // Platta ut – matchen kan gå hur som helst
      score1 = score1 * 0.4 + 1 / 3;
      scoreX = scoreX * 0.4 + 1 / 3;
      score2 = score2 * 0.4 + 1 / 3;
      tipOpenMatch = {
        reason: tip.note,
        sources: tip.sources,
        playerHint: tip.playerHint ?? null,
        openReason: tip.openReason ?? null,
      };
      alerts.push(`Match ${m.eventNumber}: ${tip.note} – garderas`);
    } else if (tip.kind === "spik") {
      // Kvalövertag/spikkonsensus: starkare boost när flera källor eniga
      const spikBoost =
        tip.voteCount >= 2
          ? boost + 0.06
          : /övertag|kval|försprång|måste vinna/i.test(tip.note)
            ? boost + 0.08
            : boost;
      if (tip.outcome === "1") score1 += spikBoost;
      if (tip.outcome === "X") scoreX += spikBoost;
      if (tip.outcome === "2") score2 += spikBoost;
      alerts.push(
        `Match ${m.eventNumber}: ${tip.note} – vägs in som starkare enkel`
      );
    } else if (tip.kind === "cover") {
      // 1X / X2 från t.ex. TATASOCCER – halv gardering i formeln
      if (tip.outcome === "1") {
        score1 += tata ? 0.08 : 0.05;
        scoreX += tata ? 0.05 : 0.03;
      } else if (tip.outcome === "2") {
        score2 += tata ? 0.08 : 0.05;
        scoreX += tata ? 0.05 : 0.03;
      } else {
        scoreX += 0.05;
      }
      alerts.push(
        `Match ${m.eventNumber}: ${tip.note} – vägs in som gardering`
      );
    } else if (tip.kind === "fade") {
      scoreX += 0.05;
      if (m.favourite === "1") score1 -= 0.04;
      if (m.favourite === "2") score2 -= 0.04;
      alerts.push(`Match ${m.eventNumber}: ${tip.note}`);
    }

    const sum = Math.max(score1 + scoreX + score2, 0.01);
    score1 /= sum;
    scoreX /= sum;
    score2 /= sum;

    let pick = m.pick;
    let pickReason = m.pickReason;
    if (tip.kind === "open") {
      pick = ["1", "X", "2"];
      pickReason = `${tip.note}. ${m.pickReason}`;
    } else if (tip.kind === "spik" && lockable.has(m.eventNumber)) {
      pick = [tip.outcome];
      pickReason = `${tip.note}. ${m.pickReason}`;
    } else if (tip.kind === "cover") {
      pick =
        tip.outcome === "1"
          ? ["1", "X"]
          : tip.outcome === "2"
            ? ["X", "2"]
            : ["1", "X", "2"];
      pickReason = `${tip.note}. ${m.pickReason}`;
    } else {
      pickReason = `${tip.note}. ${m.pickReason}`;
    }

    return {
      ...m,
      score1,
      scoreX,
      score2,
      pick,
      pickReason,
      tipOpenMatch,
    };
  });

  return { matches: next, alerts };
}

export async function fetchPoolExpertTips(
  product: string,
  matches: MatchAnalysis[]
): Promise<PoolExpertTipsResult> {
  if (
    product !== "powerplay" &&
    product !== "hockey9" &&
    product !== "topptipset" &&
    product !== "stryktipset" &&
    product !== "europatipset" &&
    product !== "oddset"
  ) {
    return { mentions: [], consensus: [], sources: [], summary: [] };
  }
  if (!matches.length) {
    return { mentions: [], consensus: [], sources: [], summary: [] };
  }

  const d = dateSlugs();
  const jobs: Array<
    Promise<{ mentions: ExpertTipMention[]; report: ExpertTipSourceReport }>
  > = [];

  if (product === "powerplay" || product === "hockey9") {
    jobs.push(
      scrapeFirstOk(
        powerplayUrls(d).filter((u) => u.includes("hurbra")),
        "Hurbra",
        matches
      )
    );
    jobs.push(
      scrapeFirstOk(
        [
          ...powerplayUrls(d).filter((u) => u.includes("rekatochklart")),
          "https://www.rekatochklart.com/tips/powerplay/",
        ],
        "RekatOchKlart",
        matches
      )
    );
    jobs.push(scrapeExpressenHockey(matches));
    jobs.push(
      scrapeFirstOk(
        ["https://betii.se/powerplay-tips"],
        "Betii",
        matches
      )
    );
    jobs.push(scrapeSpeltipssidanHockey(matches));
    jobs.push(scrapeHockeyNewsTips(matches));
  } else {
    // Fotbollspooler + Oddset – Sverige + England + världen + Afrika + Kina (TATASOCCER)
    jobs.push(
      scrapeFirstOk(
        topptipsetUrls(d).filter((u) => u.includes("rekatochklart")),
        "RekatOchKlart",
        matches
      )
    );
    jobs.push(
      scrapeFirstOk(
        [
          `https://hurbra.se/topptipset-${d.day}-${d.monthNameSv}-${d.year}/`,
          `https://hurbra.se/stryktipset-${d.day}-${d.monthNameSv}-${d.year}/`,
          `https://hurbra.se/europatipset-${d.day}-${d.monthNameSv}-${d.year}/`,
        ],
        "Hurbra",
        matches
      )
    );
    jobs.push(
      scrapeFirstOk(
        ["https://tipshunter.com/tag/topptipset/", "https://tipshunter.com/"],
        "Tipshunter",
        matches
      )
    );
    jobs.push(
      scrapeFirstOk(
        [
          product === "europatipset"
            ? "https://betii.se/europatipset-tips"
            : product === "stryktipset"
              ? "https://betii.se/stryktipset-tips"
              : "https://betii.se/topptipset-tips",
        ],
        "Betii",
        matches
      )
    );
    jobs.push(
      scrapeInternationalSource("KickOff UK", englandTipUrls(), matches)
    );
    jobs.push(
      scrapeInternationalSource(
        "PredictZ",
        [
          "https://www.predictz.com/predictions/today/premier-league/",
          "https://www.predictz.com/predictions/today/",
        ],
        matches
      )
    );
    jobs.push(
      scrapeInternationalSource(
        "Forebet",
        [
          "https://www.forebet.com/en/football-tips-and-predictions-for-england/premier-league",
          "https://www.forebet.com/en/football-tips-and-predictions-for-today",
        ],
        matches
      )
    );
    jobs.push(
      scrapeInternationalSource("SoccerTips ZA", africaTipUrls(), matches)
    );
    jobs.push(
      scrapeInternationalSource(
        "NigerianMatchday",
        ["https://nigerianmatchday.com/premier-league-predictions/"],
        matches
      )
    );
    jobs.push(
      scrapeInternationalSource(
        "World tips",
        worldTipUrls().filter((u) => !u.includes("espn.com")),
        matches
      )
    );
    jobs.push(scrapeTataSoccer(matches));
  }

  const results = await Promise.all(jobs);
  const mentions = results.flatMap((r) => r.mentions);
  const sources = results.map((r) => r.report);
  const consensus = buildConsensus(mentions, matches);

  const topSpikes = consensus
    .filter((c) => c.kind === "spik")
    .slice(0, 3)
    .map(
      (c) =>
        `${c.description.split("–")[0]?.trim() || c.description}: ${c.outcome} (${c.sources.join("+")})`
    );

  const summary: string[] = [];
  if (topSpikes.length) {
    summary.push(
      `Öppna tippsajter – starkaste spikar: ${topSpikes.join(" · ")}`
    );
  }
  const opens = consensus.filter((c) => c.kind === "open").slice(0, 3);
  for (const o of opens) {
    summary.push(o.note);
  }
  const fades = consensus.filter((c) => c.kind === "fade").slice(0, 2);
  for (const f of fades) {
    summary.push(f.note);
  }
  if (!summary.length) {
    const okSources = sources.filter((s) => s.ok).map((s) => s.source);
    summary.push(
      okSources.length
        ? `Öppna källor lästa (${okSources.join(", ")}) – ingen tydlig spikkonsensus just nu`
        : "Kunde inte nå öppna tippsajter just nu"
    );
  }

  return { mentions, consensus, sources, summary };
}

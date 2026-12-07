/**
 * Tipptid / öppna matcher. Auto-uppdatering 10 min före stopp är borttagen –
 * data hämtas när användaren öppnar appen.
 */

/** Matcher som startar inom detta fönster räknas fortfarande som tippbara (Oddset/Hockey 9). */
export const OPEN_TIP_LEAD_MS = 2 * 60 * 1000;

export function closeMs(iso: string): number | null {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : null;
}

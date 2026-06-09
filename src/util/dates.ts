/** Date helpers: ISO strings <-> Unix milliseconds (UTC), window splitting. */

export const DAY_MS = 24 * 3600 * 1000;
export const MAX_WINDOW_DAYS = 31; // Vexo caps a single from/to range at ~31 days
export const SPLIT_CHUNK_DAYS = 30; // sub-window size when auto-splitting (<31 to be safe)

/**
 * Parse an ISO date ("2026-06-01") or full ISO datetime into Unix ms (UTC).
 * A date-only string anchors to 00:00:00 UTC, or 23:59:59.999 UTC when
 * endOfDay=true (so an end_date is inclusive of that whole calendar day).
 */
export function parseDateMs(dateStr: string, endOfDay = false): number {
  const s = (dateStr ?? "").trim();
  if (!s) throw new Error("empty date string");

  const dateOnly = !s.includes("T") && !s.includes(" ");
  // Normalize "YYYY-MM-DD HH:MM:SS" to ISO and trailing Z handling.
  const normalized = s.replace(" ", "T").replace(/Z$/, "+00:00");

  let ms: number;
  if (dateOnly) {
    // Treat as a UTC calendar day.
    const base = Date.parse(`${s}T00:00:00.000Z`);
    if (Number.isNaN(base)) throw new Error(`invalid date: ${dateStr}`);
    ms = endOfDay ? base + DAY_MS - 1 : base;
  } else {
    // If no timezone offset present, assume UTC.
    const hasTz = /[+-]\d\d:?\d\d$/.test(normalized) || /\+00:00$/.test(normalized);
    const candidate = hasTz ? normalized : `${normalized}Z`;
    ms = Date.parse(candidate);
    if (Number.isNaN(ms)) throw new Error(`invalid date: ${dateStr}`);
  }
  return ms;
}

export function spanDays(fromMs: number, toMs: number): number {
  return (toMs - fromMs) / DAY_MS;
}

/** Split [fromMs, toMs] into non-overlapping <= SPLIT_CHUNK_DAYS sub-windows. */
export function splitWindows(fromMs: number, toMs: number): Array<[number, number]> {
  const chunk = SPLIT_CHUNK_DAYS * DAY_MS;
  const spans: Array<[number, number]> = [];
  let cur = fromMs;
  while (cur < toMs) {
    const end = Math.min(cur + chunk, toMs);
    spans.push([cur, end]);
    cur = end;
  }
  return spans.length ? spans : [[fromMs, toMs]];
}

export function isoMs(ms: number | undefined | null): string {
  if (!ms) return "";
  return new Date(ms).toISOString();
}

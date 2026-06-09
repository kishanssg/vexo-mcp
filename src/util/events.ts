/** Vexo event-shape helpers and output capping. */

export interface VexoEvent {
  id?: string;
  name?: string;
  route?: string;
  sessionId?: string;
  deviceId?: string;
  type?: string;
  appVersion?: string;
  serverReceivedDate?: number;
  serverReceivedHumanReadableDate?: string;
  clientCreationDate?: number;
  country?: string;
  city?: string;
  deviceSystemName?: string;
  deviceSystemVersion?: string;
  deviceModel?: string;
  metadata?: Record<string, unknown> | null;
  [key: string]: unknown;
}

/**
 * event_name resolution, robust across Vexo apps:
 *   top-level `name` (per Vexo docs) -> metadata.name (some apps, e.g. RN SDK
 *   custom events) -> top-level `type`.
 */
export function evName(e: VexoEvent): string {
  if (typeof e.name === "string" && e.name) return e.name;
  const m = e.metadata ?? {};
  const n = (m as Record<string, unknown>).name;
  if (typeof n === "string" && n) return n;
  return e.type ?? "unknown";
}

/** Calendar day (UTC) from the human-readable server timestamp, e.g. "2026-06-01". */
export function evDate(e: VexoEvent): string | null {
  const s = e.serverReceivedHumanReadableDate ?? "";
  return s ? s.split(" ")[0] : null;
}

/**
 * Resolve a "dimension" value for an event. A dimension is either a top-level
 * field (deviceId, country, deviceSystemName, appVersion, route, sessionId,
 * deviceModel, city, type) or, failing that, a metadata key. Returns the value
 * as a string, or undefined if absent. This is what makes the connector
 * generic: callers pass any key (e.g. "worker_id") without hardcoding.
 */
const TOP_LEVEL_DIMENSIONS = new Set([
  "route",
  "sessionId",
  "deviceId",
  "type",
  "appVersion",
  "country",
  "city",
  "deviceSystemName",
  "deviceSystemVersion",
  "deviceModel",
]);

export function evDimension(e: VexoEvent, key: string): string | undefined {
  if (key === "event_name") return evName(e);
  let raw: unknown;
  if (TOP_LEVEL_DIMENSIONS.has(key) && key in e) {
    raw = e[key];
  } else {
    const m = (e.metadata ?? {}) as Record<string, unknown>;
    raw = m[key];
  }
  if (raw === undefined || raw === null) return undefined;
  return typeof raw === "string" ? raw : String(raw);
}

/**
 * True if the event matches every key/value in `filters`. Values are compared
 * as strings against evDimension(). An empty/undefined filter matches all.
 */
export function matchesFilters(
  e: VexoEvent,
  filters: Record<string, string> | undefined
): boolean {
  if (!filters) return true;
  for (const [k, v] of Object.entries(filters)) {
    if (evDimension(e, k) !== String(v)) return false;
  }
  return true;
}

export const MAX_ROWS = 2000;
export const MAX_BYTES = 50_000;

export interface Capped<T> {
  rows: T[];
  truncated: boolean;
  total_count: number;
}

/** Cap a row list to MAX_ROWS and MAX_BYTES of serialized JSON. */
export function capRows<T>(rows: T[]): Capped<T> {
  const total = rows.length;
  let truncated = false;
  let out = rows;
  if (out.length > MAX_ROWS) {
    out = out.slice(0, MAX_ROWS);
    truncated = true;
  }
  while (out.length > 1 && Buffer.byteLength(JSON.stringify(out), "utf8") > MAX_BYTES) {
    out = out.slice(0, Math.max(1, Math.floor(out.length * 0.8)));
    truncated = true;
  }
  return { rows: out, truncated, total_count: total };
}

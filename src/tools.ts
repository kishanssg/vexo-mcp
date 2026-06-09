/**
 * The six Vexo tools, registered on the MCP server.
 *
 * Generic by design: instead of a hardcoded "worker_id", every entity-oriented
 * tool takes a `group_by` dimension and/or `filters`. A dimension is any
 * top-level event field (deviceId, country, deviceSystemName, appVersion,
 * route, sessionId, deviceModel, city, type) OR any metadata key (e.g.
 * "worker_id", "user_id"). The server's configured `group_key` is used as the
 * default group_by when a tool omits it.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import type { VexoConfig } from "./config.js";
import type { VexoClient, ScanResult } from "./vexo-client.js";
import { parseDateMs, spanDays, isoMs, MAX_WINDOW_DAYS, DAY_MS } from "./util/dates.js";
import {
  type VexoEvent,
  evName,
  evDate,
  evDimension,
  matchesFilters,
  capRows,
} from "./util/events.js";

function ok(obj: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(obj) }] };
}
function err(message: string): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
}

/** Resolve the effective group_by: explicit arg, else configured default, else none. */
function effectiveGroupBy(arg: string | undefined, cfg: VexoConfig): string | undefined {
  if (arg && arg.trim()) return arg.trim();
  if (cfg.groupKey) return cfg.groupKey;
  return undefined;
}

export function registerTools(server: McpServer, client: VexoClient, cfg: VexoConfig): void {
  // ---------------------------------------------------------------------- 1
  server.tool(
    "vexo_get_event_names",
    `Discover the event-name vocabulary in a date window (schema discovery).
Scans ALL Vexo events in [start_date, end_date] and returns the top 50 event
names by frequency. Use this FIRST when you don't know which event names exist.
event_name = metadata.name if present, else the event's top-level "type".

Inputs:
  start_date: ISO date "YYYY-MM-DD" (or full ISO datetime), e.g. "2026-06-01".
  end_date:   ISO date, e.g. "2026-06-07". MUST be <= 31 days after start_date
              (Vexo caps a single range at ~31 days). Date-only end is inclusive.

Returns: { window:{start,end,days}, total_events, distinct_event_names,
  event_names:[{event_name, count}, ... up to 50, desc] }.
On failure: { error }.`,
    {
      start_date: z.string().describe('ISO date, e.g. "2026-06-01"'),
      end_date: z.string().describe('ISO date <=31d after start, e.g. "2026-06-07"'),
    },
    { title: "List event names", readOnlyHint: true, openWorldHint: true },
    async ({ start_date, end_date }): Promise<CallToolResult> => {
      try {
        const f = parseDateMs(start_date);
        const t = parseDateMs(end_date, true);
        if (t < f) return err("end_date is before start_date");
        if (spanDays(f, t) > MAX_WINDOW_DAYS)
          return err(`window exceeds ${MAX_WINDOW_DAYS} days; narrow the range (this tool does not auto-split)`);

        const vocab = new Map<string, number>();
        let total = 0;
        const result = await client.scan(f, t, (e) => {
          total++;
          const n = evName(e);
          vocab.set(n, (vocab.get(n) ?? 0) + 1);
        });
        const event_names = [...vocab.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 50)
          .map(([event_name, count]) => ({ event_name, count }));
        return ok({
          window: { start: isoMs(f), end: isoMs(t), days: round2(spanDays(f, t)) },
          total_events: total,
          distinct_event_names: vocab.size,
          event_names,
          ...scanMeta(result, f, t, client),
        });
      } catch (e) {
        return err(asMsg(e));
      }
    }
  );

  // ---------------------------------------------------------------------- 2
  server.tool(
    "vexo_count_events",
    `Aggregate event counts over a date range, optionally grouped by a dimension.
The workhorse for cohort comparison. Ranges > 31 days are split & merged
automatically (deduped by event id).

A "dimension" is any top-level field (deviceId, country, deviceSystemName,
appVersion, route, sessionId, deviceModel, city, type) OR any metadata key
(e.g. "worker_id", "user_id").

Inputs:
  start_date, end_date: ISO dates (end inclusive of the day).
  group_by:     OPTIONAL dimension to group by, e.g. "worker_id". If omitted,
                the server's configured group key is used; if none, results are
                totaled by event_name only.
  filter_values: OPTIONAL list restricting group_by to these values, e.g.
                ["54","111","2716"] to compare a specific cohort. Max 200.
  filters:      OPTIONAL extra key/value constraints, e.g. {"deviceSystemName":"iOS"}.
  event_names:  OPTIONAL list to restrict which events are counted.

Returns: { window, group_by, rows:[{group?, event_name, count}], truncated,
  total_count? }. Sorted by group then count desc. Groups/events with zero
matches are absent. On failure: { error }.`,
    {
      start_date: z.string(),
      end_date: z.string(),
      group_by: z.string().optional().describe('dimension to group by, e.g. "worker_id"'),
      filter_values: z.array(z.string()).optional().describe("restrict group_by to these values"),
      filters: z.record(z.string()).optional().describe('extra constraints, e.g. {"country":"United States"}'),
      event_names: z.array(z.string()).optional(),
    },
    { title: "Count events", readOnlyHint: true, openWorldHint: true },
    async ({ start_date, end_date, group_by, filter_values, filters, event_names }): Promise<CallToolResult> => {
      try {
        const f = parseDateMs(start_date);
        const t = parseDateMs(end_date, true);
        if (t < f) return err("end_date is before start_date");
        if (filter_values && filter_values.length > 200) return err("filter_values too long (max 200)");

        const gb = effectiveGroupBy(group_by, cfg);
        const allow = filter_values ? new Set(filter_values.map(String)) : undefined;
        const nameFilter = event_names && event_names.length ? new Set(event_names) : undefined;

        // key: group||\u0000||event_name  ->  count
        const counts = new Map<string, number>();
        const result = await client.scan(f, t, (e) => {
          if (!matchesFilters(e, filters)) return;
          let g = "";
          if (gb) {
            const gv = evDimension(e, gb);
            if (gv === undefined) return;
            if (allow && !allow.has(gv)) return;
            g = gv;
          }
          const name = evName(e);
          if (nameFilter && !nameFilter.has(name)) return;
          const k = `${g}\u0000${name}`;
          counts.set(k, (counts.get(k) ?? 0) + 1);
        });

        let rows = [...counts.entries()].map(([k, count]) => {
          const [g, name] = k.split("\u0000");
          const row: Record<string, unknown> = {};
          if (gb) row[gb] = g;
          row.event_name = name;
          row.count = count;
          return row;
        });
        rows.sort((a, b) => {
          const ga = String(gb ? a[gb] : ""), gbv = String(gb ? b[gb] : "");
          if (ga !== gbv) return ga.localeCompare(gbv, undefined, { numeric: true });
          return (b.count as number) - (a.count as number);
        });
        const capped = capRows(rows);
        return ok({
          window: { start: isoMs(f), end: isoMs(t), days: round2(spanDays(f, t)) },
          group_by: gb ?? null,
          rows: capped.rows,
          truncated: capped.truncated,
          ...(capped.truncated ? { total_count: capped.total_count } : {}),
          ...scanMeta(result, f, t, client),
        });
      } catch (e) {
        return err(asMsg(e));
      }
    }
  );

  // ---------------------------------------------------------------------- 3
  server.tool(
    "vexo_event_timeline",
    `Per-day timeline of specific events. Use to detect cutover dates — the day a
group STOPS (or starts) firing an event. event_names is REQUIRED to bound
output. Counts are bucketed by calendar day (UTC). Ranges > 31 days auto-split.

Inputs:
  event_names:  REQUIRED list, e.g. ["worker_shift_feed_viewed","screen_view"].
  start_date, end_date: ISO dates (end inclusive).
  group_by:     OPTIONAL dimension, e.g. "worker_id" (defaults to server group key).
  filter_values: OPTIONAL list restricting group_by to these values. Max 200.
  filters:      OPTIONAL extra key/value constraints.
  granularity:  only "day" is supported.

Returns: { window, granularity, group_by, rows:[{group?, date, event_name,
  count}], truncated, total_count? }. Sorted by group, date, event_name. Days
with no events are absent (a gap == no activity). On failure: { error }.`,
    {
      event_names: z.array(z.string()).min(1).describe("required, bounds the output"),
      start_date: z.string(),
      end_date: z.string(),
      group_by: z.string().optional(),
      filter_values: z.array(z.string()).optional(),
      filters: z.record(z.string()).optional(),
      granularity: z.string().default("day"),
    },
    { title: "Event timeline (per day)", readOnlyHint: true, openWorldHint: true },
    async ({ event_names, start_date, end_date, group_by, filter_values, filters, granularity }): Promise<CallToolResult> => {
      try {
        if (granularity !== "day") return err('only granularity="day" is supported');
        if (!event_names || event_names.length === 0) return err("event_names is required and must be non-empty");
        const f = parseDateMs(start_date);
        const t = parseDateMs(end_date, true);
        if (t < f) return err("end_date is before start_date");
        if (filter_values && filter_values.length > 200) return err("filter_values too long (max 200)");

        const gb = effectiveGroupBy(group_by, cfg);
        const allow = filter_values ? new Set(filter_values.map(String)) : undefined;
        const nameFilter = new Set(event_names);

        // key: group||date||event_name -> count
        const counts = new Map<string, number>();
        const result = await client.scan(f, t, (e) => {
          if (!matchesFilters(e, filters)) return;
          const name = evName(e);
          if (!nameFilter.has(name)) return;
          let g = "";
          if (gb) {
            const gv = evDimension(e, gb);
            if (gv === undefined) return;
            if (allow && !allow.has(gv)) return;
            g = gv;
          }
          const d = evDate(e);
          if (!d) return;
          const k = `${g}\u0000${d}\u0000${name}`;
          counts.set(k, (counts.get(k) ?? 0) + 1);
        });

        let rows = [...counts.entries()].map(([k, count]) => {
          const [g, date, name] = k.split("\u0000");
          const row: Record<string, unknown> = {};
          if (gb) row[gb] = g;
          row.date = date;
          row.event_name = name;
          row.count = count;
          return row;
        });
        rows.sort((a, b) => {
          const ga = String(gb ? a[gb] : ""), gbv = String(gb ? b[gb] : "");
          if (ga !== gbv) return ga.localeCompare(gbv, undefined, { numeric: true });
          if (a.date !== b.date) return String(a.date).localeCompare(String(b.date));
          return String(a.event_name).localeCompare(String(b.event_name));
        });
        const capped = capRows(rows);
        return ok({
          window: { start: isoMs(f), end: isoMs(t), days: round2(spanDays(f, t)) },
          granularity: "day",
          group_by: gb ?? null,
          rows: capped.rows,
          truncated: capped.truncated,
          ...(capped.truncated ? { total_count: capped.total_count } : {}),
          ...scanMeta(result, f, t, client),
        });
      } catch (e) {
        return err(asMsg(e));
      }
    }
  );

  // ---------------------------------------------------------------------- 4
  server.tool(
    "vexo_get_sessions",
    `Summarize the most recent app sessions, grouped by an entity. Use to tell a
"bailed out" session (short, few screens) apart from an "event-poor" session
(normal length but missing data events).

By default scans the configured lookback window (default 30 days) ending now;
pass start_date/end_date to override. Groups events by sessionId, then returns
the N most recent sessions per group value (most recent first).

Inputs:
  group_by:      OPTIONAL entity dimension (defaults to server group key, else
                 "deviceId"), e.g. "worker_id".
  filter_values: OPTIONAL list restricting group_by to these values. Max 200.
  filters:       OPTIONAL extra key/value constraints.
  n_sessions_per_group: default 20, max 50.
  start_date, end_date: OPTIONAL ISO dates to override the lookback window.

Returns: { window, group_by, rows:[{group?, session_id, start, end,
  duration_s, screen_count, event_count, last_screen}], truncated, total_count? }.
screen_count = # of screen_view events. On failure: { error }.`,
    {
      group_by: z.string().optional(),
      filter_values: z.array(z.string()).optional(),
      filters: z.record(z.string()).optional(),
      n_sessions_per_group: z.number().int().optional(),
      start_date: z.string().optional(),
      end_date: z.string().optional(),
    },
    { title: "List recent sessions", readOnlyHint: true, openWorldHint: true },
    async ({ group_by, filter_values, filters, n_sessions_per_group, start_date, end_date }): Promise<CallToolResult> => {
      try {
        const now = Date.now();
        const f = start_date ? parseDateMs(start_date) : now - cfg.defaultLookbackDays * DAY_MS;
        const t = end_date ? parseDateMs(end_date, true) : now;
        if (t < f) return err("end_date is before start_date");
        if (filter_values && filter_values.length > 200) return err("filter_values too long (max 200)");
        const n = Math.max(1, Math.min(Math.floor(n_sessions_per_group ?? 20), 50));

        const gb = effectiveGroupBy(group_by, cfg) ?? "deviceId";
        const allow = filter_values ? new Set(filter_values.map(String)) : undefined;

        interface Sess { start: number; end: number; screen: number; count: number; lastTs: number; lastScreen?: string }
        // group -> sessionId -> Sess
        const groups = new Map<string, Map<string, Sess>>();
        const result = await client.scan(f, t, (e) => {
          if (!matchesFilters(e, filters)) return;
          const gv = evDimension(e, gb);
          if (gv === undefined) return;
          if (allow && !allow.has(gv)) return;
          const sid = e.sessionId;
          if (!sid) return;
          const ts = e.serverReceivedDate ?? 0;
          let bucket = groups.get(gv);
          if (!bucket) { bucket = new Map(); groups.set(gv, bucket); }
          let s = bucket.get(sid);
          if (!s) { s = { start: ts, end: ts, screen: 0, count: 0, lastTs: ts, lastScreen: e.route }; bucket.set(sid, s); }
          s.start = Math.min(s.start, ts);
          s.end = Math.max(s.end, ts);
          s.count += 1;
          if (evName(e) === "screen_view") s.screen += 1;
          if (ts >= s.lastTs) { s.lastTs = ts; s.lastScreen = e.route; }
        });

        const rows: Array<Record<string, unknown>> = [];
        const sortedGroups = [...groups.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        for (const g of sortedGroups) {
          const ordered = [...groups.get(g)!.entries()]
            .sort((a, b) => b[1].start - a[1].start)
            .slice(0, n);
          for (const [sid, s] of ordered) {
            rows.push({
              [gb]: g,
              session_id: sid,
              start: isoMs(s.start),
              end: isoMs(s.end),
              duration_s: round1((s.end - s.start) / 1000),
              screen_count: s.screen,
              event_count: s.count,
              last_screen: s.lastScreen ?? null,
            });
          }
        }
        const capped = capRows(rows);
        return ok({
          window: { start: isoMs(f), end: isoMs(t), days: round2(spanDays(f, t)) },
          group_by: gb,
          rows: capped.rows,
          truncated: capped.truncated,
          ...(capped.truncated ? { total_count: capped.total_count } : {}),
          ...scanMeta(result, f, t, client),
        });
      } catch (e) {
        return err(asMsg(e));
      }
    }
  );

  // ---------------------------------------------------------------------- 5
  server.tool(
    "vexo_get_recent_events",
    `Forensic dive into one entity's most recent raw events (newest first). Use
after the aggregate tools point you at a specific entity and you need to read
the actual event stream — names, screens, sessions, payloads.

Scans the configured lookback window (default 30 days) unless start_date/
end_date are given. Identify the entity with the "filters" selector.

Inputs:
  filters:    REQUIRED key/value selector identifying the entity, e.g.
              {"worker_id":"54"} or {"deviceId":"abc-123"}.
  n:          number of most recent events. Default 10, max 50.
  start_date, end_date: OPTIONAL ISO dates to override the lookback window.

Returns: { filters, window, rows:[{timestamp, event_name, screen, session_id,
  metadata}], truncated, total_count? }. On failure: { error }.`,
    {
      filters: z.record(z.string()).describe('entity selector, e.g. {"worker_id":"54"}'),
      n: z.number().int().optional(),
      start_date: z.string().optional(),
      end_date: z.string().optional(),
    },
    { title: "Recent raw events", readOnlyHint: true, openWorldHint: true },
    async ({ filters, n, start_date, end_date }): Promise<CallToolResult> => {
      try {
        if (!filters || Object.keys(filters).length === 0) return err("filters is required to identify the entity");
        const now = Date.now();
        const f = start_date ? parseDateMs(start_date) : now - cfg.defaultLookbackDays * DAY_MS;
        const t = end_date ? parseDateMs(end_date, true) : now;
        if (t < f) return err("end_date is before start_date");
        const limit = Math.max(1, Math.min(Math.floor(n ?? 10), 50));

        const collected: Array<{ ts: number; e: VexoEvent }> = [];
        // Events arrive newest-first, so once we have `limit` matches we have the
        // most recent ones — stop early instead of scanning the whole window.
        const result = await client.scan(
          f,
          t,
          (e) => {
            if (!matchesFilters(e, filters)) return;
            collected.push({ ts: e.serverReceivedDate ?? 0, e });
          },
          { shouldStop: () => collected.length >= limit }
        );
        collected.sort((a, b) => b.ts - a.ts);
        const rows = collected.slice(0, limit).map(({ e }) => ({
          timestamp: e.serverReceivedHumanReadableDate ?? null,
          event_name: evName(e),
          screen: e.route ?? null,
          session_id: e.sessionId ?? null,
          metadata: e.metadata ?? {},
        }));
        const capped = capRows(rows);
        return ok({
          filters,
          window: { start: isoMs(f), end: isoMs(t), days: round2(spanDays(f, t)) },
          rows: capped.rows,
          truncated: capped.truncated,
          ...(capped.truncated ? { total_count: capped.total_count } : {}),
          ...scanMeta(result, f, t, client),
        });
      } catch (e) {
        return err(asMsg(e));
      }
    }
  );

  // ---------------------------------------------------------------------- 6
  server.tool(
    "vexo_overview",
    `High-level breakdown of activity in a date window. Good first call to
understand an app's traffic. Scans all events in [start_date, end_date]
(<= 31 days) and returns totals plus top breakdowns.

Inputs: start_date, end_date (ISO dates, end inclusive, <=31 days apart).

Returns: { window, total_events, unique_sessions, unique_devices,
  by_event_type:[{value,count}], top_routes:[...], by_os:[...],
  top_devices:[...], by_country:[...], by_app_version:[...] } (each top list
capped at 15). On failure: { error }.`,
    {
      start_date: z.string(),
      end_date: z.string(),
    },
    { title: "Activity overview", readOnlyHint: true, openWorldHint: true },
    async ({ start_date, end_date }): Promise<CallToolResult> => {
      try {
        const f = parseDateMs(start_date);
        const t = parseDateMs(end_date, true);
        if (t < f) return err("end_date is before start_date");
        if (spanDays(f, t) > MAX_WINDOW_DAYS) return err(`window exceeds ${MAX_WINDOW_DAYS} days; narrow the range`);

        const byType = new Map<string, number>();
        const byRoute = new Map<string, number>();
        const byOs = new Map<string, number>();
        const byDevice = new Map<string, number>();
        const byCountry = new Map<string, number>();
        const byVersion = new Map<string, number>();
        const sessions = new Set<string>();
        const devices = new Set<string>();
        let total = 0;

        const bump = (m: Map<string, number>, k: string | undefined) => {
          const key = k ?? "unknown";
          m.set(key, (m.get(key) ?? 0) + 1);
        };
        const result = await client.scan(f, t, (e) => {
          total++;
          bump(byType, evName(e));
          bump(byRoute, e.route);
          bump(byOs, e.deviceSystemName);
          bump(byDevice, e.deviceModel);
          bump(byCountry, e.country);
          bump(byVersion, e.appVersion);
          if (e.sessionId) sessions.add(e.sessionId);
          if (e.deviceId) devices.add(e.deviceId);
        });

        const top = (m: Map<string, number>) =>
          [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([value, count]) => ({ value, count }));

        return ok({
          window: { start: isoMs(f), end: isoMs(t), days: round2(spanDays(f, t)) },
          total_events: total,
          unique_sessions: sessions.size,
          unique_devices: devices.size,
          by_event_type: top(byType),
          top_routes: top(byRoute),
          by_os: top(byOs),
          top_devices: top(byDevice),
          by_country: top(byCountry),
          by_app_version: top(byVersion),
          ...scanMeta(result, f, t, client),
        });
      } catch (e) {
        return err(asMsg(e));
      }
    }
  );
}

function round1(n: number): number { return Math.round(n * 10) / 10; }
function round2(n: number): number { return Math.round(n * 100) / 100; }
function asMsg(e: unknown): string { return e instanceof Error ? e.message : String(e); }

/**
 * Build the completeness fields for a tool response. When a scan was cut short
 * by Vexo's 5-req/min ceiling (events come newest-first, so we always have the
 * most recent slice), return `complete:false` plus a `note` telling the model
 * how much it saw and roughly how far to narrow the window for full coverage.
 */
function scanMeta(result: ScanResult, fromMs: number, toMs: number, client: VexoClient): Record<string, unknown> {
  if (result.complete) return { complete: true };

  if (result.scannedEvents === 0) {
    return {
      complete: false,
      scanned_events: 0,
      total_events_in_window: result.totalItems,
      note:
        `Vexo's 5-requests/minute limit is exhausted right now. Wait ~${client.secondsUntilSlot()}s ` +
        `and retry, ideally with a narrower date window.`,
    };
  }

  const days = Math.max(spanDays(fromMs, toMs), 0.001);
  const frac = result.totalItems > 0 ? Math.min(result.scannedEvents / result.totalItems, 1) : 1;
  const suggestDays = Math.max(0.04, Math.round(days * frac * 100) / 100);
  const suggestHrs = Math.round(suggestDays * 24 * 10) / 10;
  return {
    complete: false,
    scanned_events: result.scannedEvents,
    total_events_in_window: result.totalItems,
    note:
      `PARTIAL — scanned the newest ${result.scannedEvents.toLocaleString()} of ` +
      `~${result.totalItems.toLocaleString()} events in this ~${round2(days)}-day window ` +
      `(Vexo caps export at 5 req/min, 10k events/page). For COMPLETE results narrow the window ` +
      `to about ${suggestDays} day(s) (~${suggestHrs}h), or use vexo_get_recent_events for one ` +
      `entity's latest activity.`,
  };
}

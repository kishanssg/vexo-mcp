/**
 * VexoClient — authentication + paginated event scanning.
 *
 * Ported from the proven Python reference (vexo-analytics/vexo_mcp_server.py).
 * Uses the official, documented export endpoint:
 *     GET {apiBase}/external/apps/{appId}/events?page&itemsPerPage&from&to
 * Events come back NEWEST-FIRST (descending by serverReceivedDate).
 *
 * Auth: email/password is exchanged for a token via POST /users/implicit/login
 * (Vexo's only export-auth method). Re-authenticates once on a 401 (covers
 * token expiry mid-scan).
 *
 * Rate limit: Vexo allows a MAXIMUM of 5 requests per app per minute, and pages
 * are capped at 10,000 events. Each page (and each login) is one request. Rather
 * than SLEEPING when the budget is exhausted — which would blow past an MCP
 * client's per-call timeout and look like a hang — this client acquires request
 * slots non-blockingly and STOPS, reporting a partial ScanResult. Callers turn
 * that into "scanned the newest N of M events; narrow your window" guidance.
 *
 * All logging goes to stderr so it never corrupts the stdio JSON-RPC stream.
 */

import type { VexoConfig } from "./config.js";
import { splitWindows } from "./util/dates.js";
import type { VexoEvent } from "./util/events.js";

const ITEMS_PER_PAGE = 10000; // Vexo hard cap (API rejects > 10_000)
const RATE_LIMIT = 5; // requests
const RATE_WINDOW_MS = 60_000; // per 60s, per app (Vexo Export API limit)
const DEFAULT_DEADLINE_MS = 45_000; // wall-clock backstop, under typical 60s tool timeout
const DEFAULT_MAX_REQUESTS = 24; // safety cap on pages per call (rate slots are the real limiter)

function log(msg: string): void {
  process.stderr.write(`[vexo-mcp] ${msg}\n`);
}

/** Thrown when no request slot is available even to authenticate. */
export class VexoRateLimitError extends Error {}

export interface ScanOptions {
  /** Hard cap on data pages fetched this call (default 24). */
  maxRequests?: number;
  /** Wall-clock budget in ms (default 45_000). */
  deadlineMs?: number;
  /** Checked before each page; return true to stop early (e.g. "have enough"). */
  shouldStop?: () => boolean;
}

export type ScanStopReason =
  | "complete" // every page in the window range was fetched
  | "earlyExit" // shouldStop() asked to stop (caller got what it needed)
  | "rateBudget" // hit Vexo's 5-req/min ceiling
  | "deadline" // wall-clock budget exceeded
  | "maxRequests"; // page cap reached

export interface ScanResult {
  /** True if the requested range was fully covered (or caller early-exited satisfied). */
  complete: boolean;
  /** Total matching events the API reports exist in the scanned window(s). */
  totalItems: number;
  /** Raw events actually delivered to the callback (post-dedup). */
  scannedEvents: number;
  /** Data pages fetched. */
  pagesFetched: number;
  reason: ScanStopReason;
}

interface PageData {
  items?: VexoEvent[];
  totalItems?: number;
  itemsPerPage?: number;
}

interface ScanCtx {
  start: number;
  deadlineMs: number;
  maxRequests: number;
  shouldStop?: () => boolean;
  pagesFetched: number;
  totalItems: number;
  scannedEvents: number;
  stopped: boolean;
  reason: ScanStopReason;
}

export class VexoClient {
  private cfg: VexoConfig;
  private token: string | null = null;
  private reqTimes: number[] = []; // timestamps of recent requests (rate limiting)

  constructor(cfg: VexoConfig) {
    this.cfg = cfg;
  }

  private pruneSlots(): void {
    const now = Date.now();
    this.reqTimes = this.reqTimes.filter((t) => now - t < RATE_WINDOW_MS);
  }

  /** Take a request slot if one is free (non-blocking). Returns false if at the ceiling. */
  private tryAcquireSlot(): boolean {
    this.pruneSlots();
    if (this.reqTimes.length < RATE_LIMIT) {
      this.reqTimes.push(Date.now());
      return true;
    }
    return false;
  }

  /** Seconds until the next request slot frees up (0 if one is available now). */
  secondsUntilSlot(): number {
    this.pruneSlots();
    if (this.reqTimes.length < RATE_LIMIT) return 0;
    return Math.ceil((RATE_WINDOW_MS - (Date.now() - this.reqTimes[0])) / 1000) + 1;
  }

  /** Ensure we have a usable token. Logs in with email/password if needed. */
  async ensureAuth(force = false): Promise<void> {
    if (this.token && !force) return;
    if (!this.tryAcquireSlot()) {
      throw new VexoRateLimitError(
        `Vexo rate limit (${RATE_LIMIT} req/min) reached; retry in ~${this.secondsUntilSlot()}s.`
      );
    }
    log("authenticating with Vexo (email/password)...");
    const res = await fetch(`${this.cfg.apiBase}/users/implicit/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: this.cfg.email, password: this.cfg.password }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Vexo auth failed (HTTP ${res.status}): ${body.slice(0, 200)}`);
    }
    const json = (await res.json()) as { success?: boolean; data?: { token?: string }; message?: string };
    if (!json.success || !json.data?.token) {
      throw new Error(`Vexo auth failed: ${json.message ?? "no token returned"}`);
    }
    this.token = json.data.token;
    log("authenticated.");
  }

  /**
   * Fetch one page. Returns {data} on success, or {stop:"rateBudget"} when no
   * request slot is available (so the scan stops cleanly instead of sleeping).
   * Re-authenticates once on a 401.
   */
  private async fetchPage(
    page: number,
    fromMs: number,
    toMs: number
  ): Promise<{ data?: PageData; stop?: "rateBudget" }> {
    await this.ensureAuth(); // may throw VexoRateLimitError (no slot even to log in)

    const url = new URL(`${this.cfg.apiBase}/external/apps/${this.cfg.appId}/events`);
    url.searchParams.set("page", String(page));
    url.searchParams.set("itemsPerPage", String(ITEMS_PER_PAGE));
    url.searchParams.set("from", String(Math.trunc(fromMs)));
    url.searchParams.set("to", String(Math.trunc(toMs)));

    const doFetch = (): Promise<Response> => {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (this.token) headers["Authorization"] = this.token;
      return fetch(url, { headers });
    };

    if (!this.tryAcquireSlot()) return { stop: "rateBudget" };
    let res = await doFetch();

    if (res.status === 401) {
      // token expired mid-scan -> re-login once and retry (each needs a slot).
      await this.ensureAuth(true);
      if (!this.tryAcquireSlot()) return { stop: "rateBudget" };
      res = await doFetch();
    }
    if (res.status === 429) {
      log("HTTP 429 from Vexo; stopping scan (returning partial).");
      return { stop: "rateBudget" };
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`);
    }
    const json = (await res.json()) as { data?: PageData };
    return { data: json.data ?? {} };
  }

  /** Paginate one window into ctx, honoring budgets. */
  private async scanWindow(
    fromMs: number,
    toMs: number,
    onEvent: (e: VexoEvent) => void,
    ctx: ScanCtx
  ): Promise<void> {
    let page = 1;
    while (true) {
      if (ctx.shouldStop && ctx.shouldStop()) {
        ctx.stopped = true;
        ctx.reason = "earlyExit";
        return;
      }
      if (Date.now() - ctx.start >= ctx.deadlineMs) {
        ctx.stopped = true;
        ctx.reason = "deadline";
        return;
      }
      if (ctx.pagesFetched >= ctx.maxRequests) {
        ctx.stopped = true;
        ctx.reason = "maxRequests";
        return;
      }

      const r = await this.fetchPage(page, fromMs, toMs);
      if (r.stop) {
        ctx.stopped = true;
        ctx.reason = "rateBudget";
        return;
      }
      ctx.pagesFetched += 1;

      const data = r.data ?? {};
      const items = data.items ?? [];
      for (const e of items) onEvent(e);

      // totalItems is the window's grand total, repeated on every page — count
      // it once per window (page 1), and sum across split sub-windows.
      if (page === 1) ctx.totalItems += data.totalItems ?? 0;
      const ipp = data.itemsPerPage || ITEMS_PER_PAGE;
      const totalPages = data.totalItems ? Math.ceil(data.totalItems / ipp) : 1;
      if (page >= totalPages || items.length === 0) return; // window fully covered
      page += 1;
    }
  }

  /**
   * Scan a (possibly > 31-day) range by splitting into <=30-day windows and
   * merging. Dedupes by event id across window boundaries. Never blocks on the
   * rate limit — returns a partial ScanResult when a budget is hit.
   */
  async scan(
    fromMs: number,
    toMs: number,
    onEvent: (e: VexoEvent) => void,
    opts: ScanOptions = {}
  ): Promise<ScanResult> {
    const seen = new Set<string>();
    const ctx: ScanCtx = {
      start: Date.now(),
      deadlineMs: opts.deadlineMs ?? DEFAULT_DEADLINE_MS,
      maxRequests: opts.maxRequests ?? DEFAULT_MAX_REQUESTS,
      shouldStop: opts.shouldStop,
      pagesFetched: 0,
      totalItems: 0,
      scannedEvents: 0,
      stopped: false,
      reason: "complete",
    };
    const guarded = (e: VexoEvent) => {
      const id = e.id;
      if (typeof id === "string") {
        if (seen.has(id)) return;
        seen.add(id);
      }
      ctx.scannedEvents += 1;
      onEvent(e);
    };

    for (const [f, t] of splitWindows(fromMs, toMs)) {
      if (ctx.stopped) break;
      await this.scanWindow(f, t, guarded, ctx);
    }

    // A scan is "complete" if nothing forced it to stop short, OR the caller
    // early-exited because it already had what it needed.
    const budgetCut = ctx.reason === "rateBudget" || ctx.reason === "deadline" || ctx.reason === "maxRequests";
    return {
      complete: !budgetCut,
      totalItems: ctx.totalItems,
      scannedEvents: ctx.scannedEvents,
      pagesFetched: ctx.pagesFetched,
      reason: ctx.stopped ? ctx.reason : "complete",
    };
  }
}

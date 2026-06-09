/**
 * VexoClient — authentication + paginated event scanning.
 *
 * Ported from the proven Python reference (vexo-analytics/vexo_mcp_server.py).
 * Uses the official, documented export endpoint:
 *     GET {apiBase}/external/apps/{appId}/events?page&itemsPerPage&from&to
 *
 * Auth: email/password is exchanged for a token via POST /users/implicit/login
 * (Vexo's only export-auth method). Re-authenticates once on a 401 (covers
 * token expiry mid-scan).
 *
 * Rate limit: Vexo allows a MAXIMUM of 5 requests per app per minute. Each page
 * is one request, so this client self-throttles to stay under that ceiling and
 * backs off on HTTP 429. Large date windows are therefore slow by design (a
 * week of busy data can be dozens of pages = several minutes); keep windows
 * tight for interactive use.
 *
 * All logging goes to stderr so it never corrupts the stdio JSON-RPC stream.
 */

import type { VexoConfig } from "./config.js";
import { splitWindows } from "./util/dates.js";
import type { VexoEvent } from "./util/events.js";

const ITEMS_PER_PAGE = 10000;
const RATE_LIMIT = 5; // requests
const RATE_WINDOW_MS = 60_000; // per 60s, per app (Vexo Export API limit)

function log(msg: string): void {
  process.stderr.write(`[vexo-mcp] ${msg}\n`);
}

interface PageData {
  items?: VexoEvent[];
  totalItems?: number;
  itemsPerPage?: number;
}

export class VexoClient {
  private cfg: VexoConfig;
  private token: string | null = null;
  private reqTimes: number[] = []; // timestamps of recent requests (rate limiting)

  constructor(cfg: VexoConfig) {
    this.cfg = cfg;
  }

  /** Block until issuing a request keeps us within Vexo's 5-req/min ceiling. */
  private async throttle(): Promise<void> {
    // The login request also counts against the limit, so gate everything here.
    while (true) {
      const now = Date.now();
      this.reqTimes = this.reqTimes.filter((t) => now - t < RATE_WINDOW_MS);
      if (this.reqTimes.length < RATE_LIMIT) {
        this.reqTimes.push(now);
        return;
      }
      const waitMs = RATE_WINDOW_MS - (now - this.reqTimes[0]) + 50;
      log(`rate limit: waiting ${Math.ceil(waitMs / 1000)}s (Vexo allows ${RATE_LIMIT} req/min)...`);
      await sleep(waitMs);
    }
  }

  /** Ensure we have a usable token. Logs in with email/password if needed. */
  async ensureAuth(force = false): Promise<void> {
    if (this.token && !force) return;
    log("authenticating with Vexo (email/password)...");
    await this.throttle();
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

  /** Fetch a single page of events with retry + one re-auth on 401. */
  private async fetchPage(
    page: number,
    fromMs: number,
    toMs: number,
    retries = 5
  ): Promise<PageData> {
    const url = new URL(`${this.cfg.apiBase}/external/apps/${this.cfg.appId}/events`);
    url.searchParams.set("page", String(page));
    url.searchParams.set("itemsPerPage", String(ITEMS_PER_PAGE));
    url.searchParams.set("from", String(Math.trunc(fromMs)));
    url.searchParams.set("to", String(Math.trunc(toMs)));

    let lastErr: unknown;
    for (let attempt = 0; attempt < retries; attempt++) {
      try {
        await this.ensureAuth();
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (this.token) headers["Authorization"] = this.token;

        await this.throttle();
        const res = await fetch(url, { headers });

        if (res.status === 401) {
          // token expired mid-scan -> re-login once and retry.
          await this.ensureAuth(true);
          continue;
        }
        if (res.status === 429) {
          // rate limited despite throttling -> honor Retry-After or wait a window.
          const ra = Number(res.headers.get("retry-after"));
          const waitMs = Number.isFinite(ra) && ra > 0 ? ra * 1000 : RATE_WINDOW_MS;
          log(`HTTP 429 from Vexo; backing off ${Math.ceil(waitMs / 1000)}s...`);
          this.reqTimes = []; // reset our window; server is the source of truth
          await sleep(waitMs);
          continue;
        }
        if (!res.ok) {
          const body = await res.text().catch(() => "");
          if (res.status >= 500 && attempt < retries - 1) {
            await sleep(2000 * (attempt + 1));
            continue;
          }
          throw new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`);
        }
        const json = (await res.json()) as { data?: PageData };
        return json.data ?? {};
      } catch (err) {
        lastErr = err;
        if (attempt < retries - 1) {
          await sleep(2000 * (attempt + 1));
          continue;
        }
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error("exhausted retries fetching Vexo events");
  }

  /** Paginate one window, invoking onEvent for each event. */
  private async scanWindow(
    fromMs: number,
    toMs: number,
    onEvent: (e: VexoEvent) => void
  ): Promise<void> {
    let page = 1;
    while (true) {
      const data = await this.fetchPage(page, fromMs, toMs);
      const items = data.items ?? [];
      for (const e of items) onEvent(e);

      const total = data.totalItems ?? 0;
      const ipp = data.itemsPerPage || ITEMS_PER_PAGE;
      const totalPages = total ? Math.ceil(total / ipp) : 1;
      if (page >= totalPages || items.length === 0) break;
      page += 1;
    }
  }

  /**
   * Scan a (possibly > 31-day) range by splitting into <=30-day windows and
   * merging. Dedupes by event id across window boundaries.
   */
  async scan(
    fromMs: number,
    toMs: number,
    onEvent: (e: VexoEvent) => void
  ): Promise<void> {
    const seen = new Set<string>();
    const guarded = (e: VexoEvent) => {
      const id = e.id;
      if (typeof id === "string") {
        if (seen.has(id)) return;
        seen.add(id);
      }
      onEvent(e);
    };
    for (const [f, t] of splitWindows(fromMs, toMs)) {
      await this.scanWindow(f, t, guarded);
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

import { describe, it, expect, vi, afterEach } from "vitest";
import { VexoClient } from "../src/vexo-client.js";
import type { VexoConfig } from "../src/config.js";
import type { VexoEvent } from "../src/util/events.js";
import { DAY_MS, parseDateMs } from "../src/util/dates.js";

const cfg: VexoConfig = {
  apiBase: "https://api.vexo.test",
  appId: "app-1",
  email: "e@x.com",
  password: "pw",
  groupKey: "",
  defaultLookbackDays: 30,
};

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status < 400,
    status,
    headers: { get: () => null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

afterEach(() => vi.restoreAllMocks());

describe("VexoClient.scan", () => {
  it("logs in once, splits >30-day ranges into windows, and dedupes by id", async () => {
    let logins = 0;
    const eventRequests: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown) => {
        const isString = typeof input === "string";
        const urlStr = isString ? (input as string) : (input as URL).toString();

        if (urlStr.includes("/users/implicit/login")) {
          logins++;
          return jsonResponse({ success: true, data: { token: "TOKEN" } });
        }

        // events endpoint — one page per window. Window A: [a, dup]; Window B:
        // [dup, b]. "dup" is shared across the window boundary to test dedup.
        const url = new URL(urlStr);
        const from = url.searchParams.get("from")!;
        const firstFrom = eventRequests.length === 0 ? from : eventRequests[0];
        eventRequests.push(from);
        const items: VexoEvent[] =
          from === firstFrom
            ? [{ id: "a", type: "x" }, { id: "dup", type: "x" }]
            : [{ id: "dup", type: "x" }, { id: "b", type: "x" }];
        return jsonResponse({ data: { items, totalItems: items.length, itemsPerPage: 10000 } });
      })
    );

    const client = new VexoClient(cfg);
    const f = parseDateMs("2026-01-01");
    const t = f + DAY_MS * 45; // forces 2 windows (30 + 15)

    const seen: string[] = [];
    await client.scan(f, t, (e) => seen.push(String(e.id)));

    expect(logins).toBe(1); // auth cached, not per-request
    expect(eventRequests.length).toBe(2); // two windows -> two page requests
    expect(seen.sort()).toEqual(["a", "b", "dup"]); // "dup" deduped across windows
  });

  it("re-authenticates once on a 401 then succeeds", async () => {
    let logins = 0;
    let firstEvents = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown) => {
        const urlStr = typeof input === "string" ? (input as string) : (input as URL).toString();
        if (urlStr.includes("/users/implicit/login")) {
          logins++;
          return jsonResponse({ success: true, data: { token: `T${logins}` } });
        }
        if (firstEvents) {
          firstEvents = false;
          return jsonResponse({ message: "expired" }, 401);
        }
        return jsonResponse({ data: { items: [{ id: "z", type: "x" }], totalItems: 1, itemsPerPage: 10000 } });
      })
    );

    const client = new VexoClient(cfg);
    const f = parseDateMs("2026-06-01");
    const seen: string[] = [];
    await client.scan(f, f + DAY_MS, (e) => seen.push(String(e.id)));

    expect(logins).toBe(2); // initial + one re-auth after 401
    expect(seen).toEqual(["z"]);
  });

  it("stops at the 5-req/min budget instead of sleeping, reporting a partial result", async () => {
    let pageReqs = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown) => {
        const urlStr = typeof input === "string" ? (input as string) : (input as URL).toString();
        if (urlStr.includes("/users/implicit/login")) {
          return jsonResponse({ success: true, data: { token: "TOKEN" } });
        }
        pageReqs++;
        // A huge window: totalItems forces 100 pages, but the rate budget caps us.
        const items: VexoEvent[] = [{ id: `e${pageReqs}a`, type: "x" }, { id: `e${pageReqs}b`, type: "x" }];
        return jsonResponse({ data: { items, totalItems: 1_000_000, itemsPerPage: 10000 } });
      })
    );

    const client = new VexoClient(cfg);
    const f = parseDateMs("2026-06-01");
    let scanned = 0;
    const result = await client.scan(f, f + DAY_MS, () => scanned++);

    // login(1) + 4 page GETs = 5 requests = the per-minute ceiling, then it stops.
    expect(pageReqs).toBe(4);
    expect(result.complete).toBe(false);
    expect(result.reason).toBe("rateBudget");
    expect(result.scannedEvents).toBe(8);
    expect(scanned).toBe(8);
  });

  it("early-exits via shouldStop once the caller has enough", async () => {
    let pageReqs = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown) => {
        const urlStr = typeof input === "string" ? (input as string) : (input as URL).toString();
        if (urlStr.includes("/users/implicit/login")) {
          return jsonResponse({ success: true, data: { token: "TOKEN" } });
        }
        pageReqs++;
        const items: VexoEvent[] = [
          { id: `p${pageReqs}-1`, type: "x" },
          { id: `p${pageReqs}-2`, type: "x" },
          { id: `p${pageReqs}-3`, type: "x" },
        ];
        return jsonResponse({ data: { items, totalItems: 1_000_000, itemsPerPage: 10000 } });
      })
    );

    const client = new VexoClient(cfg);
    const f = parseDateMs("2026-06-01");
    const collected: string[] = [];
    const result = await client.scan(
      f,
      f + DAY_MS,
      (e) => collected.push(String(e.id)),
      { shouldStop: () => collected.length >= 5 }
    );

    expect(pageReqs).toBe(2); // page1 (3) -> still <5 -> page2 (6) -> stop before page3
    expect(result.reason).toBe("earlyExit");
    expect(result.complete).toBe(true); // got what we asked for
    expect(collected.length).toBe(6);
  });
});

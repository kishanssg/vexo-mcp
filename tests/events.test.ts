import { describe, it, expect } from "vitest";
import {
  evName,
  evDate,
  evDimension,
  matchesFilters,
  capRows,
  type VexoEvent,
} from "../src/util/events.js";

describe("evName", () => {
  it("prefers a top-level name (Vexo docs shape)", () => {
    expect(evName({ name: "screen_view", type: "screen", metadata: { name: "ignored" } })).toBe("screen_view");
  });
  it("falls back to metadata.name (RN SDK custom-event shape)", () => {
    expect(evName({ type: "custom", metadata: { name: "worker_shift_feed_viewed" } })).toBe("worker_shift_feed_viewed");
  });
  it("falls back to type, then unknown", () => {
    expect(evName({ type: "tap" })).toBe("tap");
    expect(evName({})).toBe("unknown");
  });
});

describe("evDate", () => {
  it("extracts the UTC calendar day from the human-readable server date", () => {
    expect(evDate({ serverReceivedHumanReadableDate: "2026-06-08 14:09:55" })).toBe("2026-06-08");
    expect(evDate({})).toBeNull();
  });
});

describe("evDimension", () => {
  const e: VexoEvent = {
    deviceId: "dev-1",
    country: "United States",
    type: "custom",
    metadata: { worker_id: "54", count: 3 },
  };
  it("resolves top-level fields", () => {
    expect(evDimension(e, "deviceId")).toBe("dev-1");
    expect(evDimension(e, "country")).toBe("United States");
  });
  it("resolves metadata keys and stringifies non-strings", () => {
    expect(evDimension(e, "worker_id")).toBe("54");
    expect(evDimension(e, "count")).toBe("3");
  });
  it("resolves the synthetic event_name dimension", () => {
    expect(evDimension({ metadata: { name: "foo" } }, "event_name")).toBe("foo");
  });
  it("returns undefined when absent", () => {
    expect(evDimension(e, "nope")).toBeUndefined();
  });
});

describe("matchesFilters", () => {
  const e: VexoEvent = { deviceSystemName: "iOS", metadata: { worker_id: "54" } };
  it("matches when all key/values agree", () => {
    expect(matchesFilters(e, { worker_id: "54", deviceSystemName: "iOS" })).toBe(true);
  });
  it("fails when any key/value disagrees", () => {
    expect(matchesFilters(e, { worker_id: "99" })).toBe(false);
  });
  it("matches everything for empty/undefined filters", () => {
    expect(matchesFilters(e, undefined)).toBe(true);
    expect(matchesFilters(e, {})).toBe(true);
  });
});

describe("capRows", () => {
  it("does not truncate small lists", () => {
    const r = capRows([1, 2, 3]);
    expect(r).toEqual({ rows: [1, 2, 3], truncated: false, total_count: 3 });
  });
  it("truncates beyond MAX_ROWS and reports the full total", () => {
    const big = Array.from({ length: 2500 }, (_, i) => ({ i }));
    const r = capRows(big);
    expect(r.truncated).toBe(true);
    expect(r.total_count).toBe(2500);
    expect(r.rows.length).toBeLessThanOrEqual(2000);
  });
  it("truncates by byte size for wide rows", () => {
    const wide = Array.from({ length: 1500 }, (_, i) => ({ i, blob: "x".repeat(200) }));
    const r = capRows(wide);
    expect(r.truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(r.rows), "utf8")).toBeLessThanOrEqual(50_000);
  });
});

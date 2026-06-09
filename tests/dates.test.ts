import { describe, it, expect } from "vitest";
import { parseDateMs, spanDays, splitWindows, isoMs, DAY_MS } from "../src/util/dates.js";

describe("parseDateMs", () => {
  it("anchors a date-only string to 00:00:00 UTC", () => {
    expect(parseDateMs("2026-06-01")).toBe(Date.parse("2026-06-01T00:00:00.000Z"));
  });

  it("makes a date-only end inclusive of the whole day", () => {
    const end = parseDateMs("2026-06-01", true);
    expect(end).toBe(Date.parse("2026-06-02T00:00:00.000Z") - 1);
  });

  it("treats a naive datetime as UTC", () => {
    expect(parseDateMs("2026-06-01T12:00:00")).toBe(Date.parse("2026-06-01T12:00:00Z"));
  });

  it("respects an explicit timezone offset", () => {
    expect(parseDateMs("2026-06-01T12:00:00+02:00")).toBe(Date.parse("2026-06-01T10:00:00Z"));
  });

  it("accepts a space-separated timestamp (Vexo human-readable style)", () => {
    expect(parseDateMs("2026-06-01 12:00:00")).toBe(Date.parse("2026-06-01T12:00:00Z"));
  });

  it("throws on garbage", () => {
    expect(() => parseDateMs("not-a-date")).toThrow();
    expect(() => parseDateMs("")).toThrow();
  });
});

describe("spanDays", () => {
  it("computes fractional day spans", () => {
    const f = parseDateMs("2026-06-01");
    expect(spanDays(f, f + DAY_MS * 7)).toBeCloseTo(7);
    expect(spanDays(f, f + DAY_MS / 2)).toBeCloseTo(0.5);
  });
});

describe("splitWindows", () => {
  it("returns a single window when <= 30 days", () => {
    const f = parseDateMs("2026-06-01");
    const t = f + DAY_MS * 10;
    expect(splitWindows(f, t)).toEqual([[f, t]]);
  });

  it("splits a 75-day range into non-overlapping <=30-day windows covering the range", () => {
    const f = parseDateMs("2026-01-01");
    const t = f + DAY_MS * 75;
    const w = splitWindows(f, t);
    expect(w.length).toBe(3);
    expect(w[0][0]).toBe(f);
    expect(w[w.length - 1][1]).toBe(t);
    for (let i = 1; i < w.length; i++) expect(w[i][0]).toBe(w[i - 1][1]); // contiguous, no gaps/overlap
    for (const [a, b] of w) expect(b - a).toBeLessThanOrEqual(30 * DAY_MS);
  });
});

describe("isoMs", () => {
  it("formats and handles empty", () => {
    expect(isoMs(Date.parse("2026-06-01T00:00:00Z"))).toBe("2026-06-01T00:00:00.000Z");
    expect(isoMs(0)).toBe("");
  });
});

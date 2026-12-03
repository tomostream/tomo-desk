import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type Signal } from "../../shared/src/index";
import { blockedReason, markShown, pickSignal, score } from "./radar";
import type { RuntimeState } from "./store";

const rt = (o: Partial<RuntimeState> = {}): RuntimeState => ({ muted: false, shownAt: [], lastByMint: {}, seen: [], lastAmbient: 0, lastMood: "flat", lastMoodAnim: 0, newsSeen: [], lastNewsAt: 0, deskXRatio: 0.78, deskMonitor: null, ...o });
const sig = (o: Partial<Signal> = {}): Signal => ({ id: "a", type: "volume_spike", detectedAt: 0, pool: "p", mint: "m", symbol: "AAA", name: "A", priceUsd: 1, change1hPct: 20, volume1hUsd: 1, volumeMultiple: 5, liquidityUsd: 500_000, marketCapUsd: 1e7, poolAgeHours: 100, trades1h: 300, flags: [], spark: [], dex: null, ...o });
const noon = new Date("2026-12-02T12:00:00");
const s = { ...DEFAULT_SETTINGS };

describe("radar gate", () => {
  it("shows a clean signal", () => expect(pickSignal([sig()], s, rt(), noon)?.id).toBe("a"));
  it("stays quiet when muted or asleep", () => {
    expect(blockedReason(s, rt({ muted: true }), noon, false)).toBe("muted");
    expect(blockedReason(s, rt(), noon, true)).toBe("asleep");
  });
  it("respects quiet hours", () => expect(pickSignal([sig()], s, rt(), new Date("2026-12-02T02:00:00"))).toBeNull());
  it("respects the gap and the hourly cap", () => {
    const t = noon.getTime();
    expect(blockedReason(s, rt({ shownAt: [t - 5 * 60_000] }), noon, false)).toBe("gap");
    expect(blockedReason({ ...s, maxPerHour: 2, gapMinutes: 1 }, rt({ shownAt: [t - 40 * 60_000, t - 20 * 60_000] }), noon, false)).toBe("hourly_cap");
    expect(blockedReason(s, rt({ shownAt: [t - 25 * 60_000] }), noon, false)).toBeNull();
  });
  it("does not repeat a signal or a token inside 2 hours", () => {
    expect(pickSignal([sig()], s, rt({ seen: ["a"] }), noon)).toBeNull();
    expect(pickSignal([sig({ id: "b" })], s, rt({ lastByMint: { m: noon.getTime() - 3600_000 } }), noon)).toBeNull();
    expect(pickSignal([sig({ id: "b" })], s, rt({ lastByMint: { m: noon.getTime() - 3 * 3600_000 } }), noon)?.id).toBe("b");
  });
  it("applies the liquidity floor except for watched tokens", () => {
    const thin = sig({ liquidityUsd: 90_000 });
    expect(pickSignal([thin], s, rt(), noon)).toBeNull();
    expect(pickSignal([thin], { ...s, watchlist: ["m"] }, rt(), noon)?.id).toBe("a");
  });
  it("filters by alert type", () => {
    expect(pickSignal([sig({ type: "new_pool" })], { ...s, alertTypes: ["volume_spike", "price_move"] }, rt(), noon)).toBeNull();
    expect(pickSignal([sig({ type: "new_pool" })], s, rt(), noon)?.id).toBe("a");
  });
  it("ranks watched tokens first", () => {
    const w = new Set(["w"]);
    expect(score(sig({ mint: "w", volumeMultiple: 3 }), w)).toBeGreaterThan(score(sig({ volumeMultiple: 10 }), w));
    expect(pickSignal([sig({ id: "x", volumeMultiple: 12 }), sig({ id: "y", mint: "w", volumeMultiple: 3 })], { ...s, watchlist: ["w"] }, rt(), noon)?.id).toBe("y");
  });
  it("records what was shown", () => {
    const r = rt();
    markShown(r, sig(), 1000);
    expect(r.shownAt).toEqual([1000]);
    expect(r.seen).toEqual(["a"]);
  });
});

import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type NewsItem } from "../../shared/src/index";
import { markNewsShown, pickNews, pickNewsOnDemand, safeThumb, timeAgo } from "./news";
import type { RuntimeState } from "./store";

const noon = new Date("2026-12-02T12:00:00");
const T = noon.getTime();
const rt = (o: Partial<RuntimeState> = {}): RuntimeState => ({ muted: false, shownAt: [], lastByMint: {}, seen: [], lastAmbient: 0, lastMood: "flat", lastMoodAnim: 0, newsSeen: [], lastNewsAt: 0, deskXRatio: 0.78, deskMonitor: null, ...o });
const item = (o: Partial<NewsItem> = {}): NewsItem => ({ id: "n1", title: "t", url: "https://x.test/a", image: null, source: "The Block", author: null, postedAt: T - 30 * 60_000, coinIds: [], mints: [], category: "market", ...o });
const s = { ...DEFAULT_SETTINGS, watchlist: ["M1"] };

describe("news gate", () => {
  it("shows a fresh headline in an enabled category", () => expect(pickNews([item()], s, rt(), noon)?.id).toBe("n1"));
  it("does nothing when news is off or a category is off", () => {
    expect(pickNews([item()], { ...s, news: { ...s.news, enabled: false } }, rt(), noon)).toBeNull();
    expect(pickNews([item({ category: "stocks" })], s, rt(), noon)).toBeNull(); // stocks is off by default
    expect(pickNews([item({ category: "tech" })], { ...s, news: { ...s.news, categories: { ...s.news.categories, tech: false } } }, rt(), noon)).toBeNull();
  });
  it("uses the normal balloon gate: quiet hours, mute and hourly cap", () => {
    expect(pickNews([item()], s, rt(), new Date("2026-12-02T02:00:00"))).toBeNull();
    expect(pickNews([item()], s, rt({ muted: true }), noon)).toBeNull();
    expect(pickNews([item()], s, rt({ shownAt: [T - 5 * 60_000] }), noon)).toBeNull();
  });
  it("skips seen and old headlines", () => {
    expect(pickNews([item()], s, rt({ newsSeen: ["n1"] }), noon)).toBeNull();
    expect(pickNews([item({ postedAt: T - 13 * 3600_000 })], s, rt(), noon)).toBeNull();
  });
  it("holds back broader headlines for the news gap, but never news about your tokens", () => {
    const general = item({ id: "g" });
    const mine = item({ id: "m", category: "tokens", mints: ["M1"] });
    const recent = rt({ lastNewsAt: T - 20 * 60_000 }); // gap is 45 minutes
    expect(pickNews([general], s, recent, noon)).toBeNull();
    expect(pickNews([general, mine], s, recent, noon)?.id).toBe("m");
    expect(pickNews([general], s, rt({ lastNewsAt: T - 50 * 60_000 }), noon)?.id).toBe("g");
  });
  it("ignores token news for tokens that are not on the watchlist", () => {
    expect(pickNews([item({ category: "tokens", mints: ["OTHER"] })], s, rt(), noon)).toBeNull();
  });
  it("prefers Solana over other broad headlines, then the newest", () => {
    const a = item({ id: "a", category: "tech", postedAt: T - 10 * 60_000 });
    const b = item({ id: "b", category: "solana", postedAt: T - 60 * 60_000 });
    const c = item({ id: "c", category: "solana", postedAt: T - 20 * 60_000 });
    expect(pickNews([a, b, c], s, rt(), noon)?.id).toBe("c");
  });
  it("records what was shown; only broad headlines start the news gap", () => {
    const r = rt();
    markNewsShown(r, item({ id: "m", category: "tokens", mints: ["M1"] }), T);
    expect(r.lastNewsAt).toBe(0);
    expect(r.newsSeen).toEqual(["m"]);
    markNewsShown(r, item({ id: "g" }), T);
    expect(r.lastNewsAt).toBe(T);
    expect(r.shownAt).toHaveLength(2);
  });
});

describe("news helpers", () => {
  it("writes relative times", () => {
    expect(timeAgo(T - 20_000, T)).toBe("just now");
    expect(timeAgo(T - 5 * 60_000, T)).toBe("5 min ago");
    expect(timeAgo(T - 3 * 3600_000, T)).toBe("3 hours ago");
    expect(timeAgo(T - 26 * 3600_000, T)).toBe("yesterday");
  });
  it("only loads thumbnails from CoinGecko over https", () => {
    expect(safeThumb("https://assets.coingecko.com/articles/images/1/large/a.png")).toContain("assets.coingecko.com");
    expect(safeThumb("https://evil.test/a.png")).toBeNull();
    expect(safeThumb("http://assets.coingecko.com/a.png")).toBeNull();
    expect(safeThumb(null)).toBeNull();
  });
  it("on demand skips the gap so a click can show a headline", () => {
    const r = { ...rt(), lastNewsAt: noon.getTime() };
    expect(pickNews([item({ category: "solana" })], s, r, noon)).toBeNull();
    expect(pickNewsOnDemand([item({ category: "solana" })], s, noon)?.id).toBe("n1");
  });
});

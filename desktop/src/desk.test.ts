import { describe, expect, it } from "vitest";
import { clampDeskX, isDrag, ratioToX, xToRatio, DRAG_THRESHOLD } from "./desk";

describe("desk position", () => {
  it("keeps Tomo on the strip with a margin", () => {
    expect(clampDeskX(-20, 1000, 100)).toBe(60);
    expect(clampDeskX(2000, 1000, 100)).toBe(940);
    expect(clampDeskX(400, 1000, 100)).toBe(400);
  });
  it("round-trips a ratio so the spot survives a restart", () => {
    const x = 780;
    const r = xToRatio(x, 1000);
    expect(r).toBe(0.78);
    expect(ratioToX(r, 1000, 100)).toBe(780);
    expect(ratioToX(r, 2000, 100)).toBe(1560);
  });
  it("treats a small nudge as a click and a real move as a drag", () => {
    expect(isDrag(3, 2)).toBe(false);
    expect(isDrag(DRAG_THRESHOLD, 0)).toBe(true);
    expect(isDrag(0, DRAG_THRESHOLD)).toBe(true);
  });
});

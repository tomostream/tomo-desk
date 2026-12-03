import { describe, expect, it } from "vitest";
import { formatImpact, formatUsd, phantomBrowse, shortKey } from "./buy";

describe("buy helpers", () => {
  it("shortens keys and formats quote figures", () => {
    expect(shortKey("BQ72nSv9f3PRyRKCBnHLVrerrv37CYTHm5h3s9VSGQDV")).toBe("BQ72...GQDV");
    expect(formatUsd(7.1)).toBe("$7.10");
    expect(formatUsd(null)).toBe("");
    expect(formatImpact(-0.2)).toBe("0.20%");
    expect(formatImpact(0.004)).toBe("0.004%");
  });
  it("builds a Phantom browse deeplink for the connect page", () => {
    const u = "https://desk.tomo-ai.fun/connect/?s=sw_1&t=pt_1";
    const d = phantomBrowse(u);
    expect(d.startsWith("https://phantom.app/ul/browse/")).toBe(true);
    expect(d).toContain(encodeURIComponent(u));
    expect(d).toContain("ref=" + encodeURIComponent("https://desk.tomo-ai.fun"));
  });
});

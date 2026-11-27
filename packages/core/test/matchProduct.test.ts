import { describe, expect, it } from "vitest";
import {
  matchExactGtin,
  matchExactMpn,
  matchFuzzyTitle,
  normalizeGtin,
  normalizeMpn,
} from "../src/matchProduct";

describe("normalizeGtin", () => {
  it("pads a valid UPC-A to GTIN-14", () => {
    expect(normalizeGtin("036000291452")).toBe("00036000291452");
    expect(normalizeGtin("00036000291452")).toBe("00036000291452");
  });

  it("accepts a valid EAN-13 and GTIN-8", () => {
    expect(normalizeGtin("4006381333931")).toBe("04006381333931");
    expect(normalizeGtin("96385074")).toBe("00000096385074");
  });

  it("rejects a bad check digit and a short number", () => {
    expect(normalizeGtin("036000291453")).toBeNull();
    expect(normalizeGtin("00036000291453")).toBeNull();
    expect(normalizeGtin("12345")).toBeNull();
    expect(normalizeGtin("TEST-UPC-000000000001")).toBeNull();
  });
});

describe("normalizeMpn", () => {
  it("uppercases and strips characters that are not letters or digits", () => {
    expect(normalizeMpn("th-100")).toBe("TH100");
    expect(normalizeMpn(" TEST_mpn 12 ")).toBe("TESTMPN12");
  });
});

describe("match helpers", () => {
  it("matches an exact GTIN and an exact MPN only when the brand agrees", () => {
    expect(matchExactGtin("036000291452", ["00036000291452"])).toEqual({
      matchType: "exact-gtin",
      confidence: 1,
    });
    expect(
      matchExactMpn("TH-100", "ExampleAudio", {
        brand: "exampleaudio",
        modelNumber: "TH-100",
        mpn: null,
      }),
    ).toEqual({ matchType: "exact-mpn", confidence: 1 });
    expect(
      matchExactMpn("TH-100", "OtherBrand", {
        brand: "ExampleAudio",
        modelNumber: "TH-100",
        mpn: null,
      }),
    ).toBeNull();
  });

  it("accepts a fuzzy title only at or above the threshold", () => {
    expect(matchFuzzyTitle(0.45)).toEqual({ matchType: "fuzzy-title", confidence: 0.45 });
    expect(matchFuzzyTitle(0.449)).toBeNull();
    expect(matchFuzzyTitle(1.2)).toBeNull();
  });
});

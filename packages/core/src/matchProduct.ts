/**
 * Product identity helpers. Pure functions: the web app runs the database queries.
 * GTIN check digits follow GS1, weighted from the right.
 */

export const FUZZY_TITLE_THRESHOLD = 0.45;

export type MatchType = "exact-gtin" | "exact-mpn" | "fuzzy-title";

export interface ProductMatch {
  matchType: MatchType;
  confidence: number;
}

const GTIN_LENGTHS = new Set([8, 12, 13, 14]);

/** Left-pad a GTIN, UPC, or EAN to 14 digits. Returns null when the check digit is wrong. */
export function normalizeGtin(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  if (!GTIN_LENGTHS.has(digits.length)) {
    return null;
  }
  const gtin14 = digits.padStart(14, "0");
  if (!hasValidGtinCheckDigit(gtin14)) {
    return null;
  }
  return gtin14;
}

/** Uppercase and drop everything that is not a letter or digit. */
export function normalizeMpn(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function brandsEqual(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

export function matchExactGtin(query: string, candidateGtins: readonly string[]): ProductMatch | null {
  const normalizedQuery = normalizeGtin(query);
  if (!normalizedQuery) {
    return null;
  }
  const matched = candidateGtins.some((candidate) => normalizeGtin(candidate) === normalizedQuery);
  return matched ? { matchType: "exact-gtin", confidence: 1 } : null;
}

export function matchExactMpn(
  queryMpn: string,
  queryBrand: string,
  candidate: { mpn?: string | null; modelNumber?: string | null; brand: string },
): ProductMatch | null {
  const normalizedQuery = normalizeMpn(queryMpn);
  if (!normalizedQuery || !brandsEqual(queryBrand, candidate.brand)) {
    return null;
  }
  const candidates = [candidate.mpn, candidate.modelNumber];
  const matched = candidates.some((value) => value != null && normalizeMpn(value) === normalizedQuery);
  return matched ? { matchType: "exact-mpn", confidence: 1 } : null;
}

/** Confidence is the pg_trgm similarity, unchanged, when it clears the threshold. */
export function matchFuzzyTitle(similarity: number, threshold = FUZZY_TITLE_THRESHOLD): ProductMatch | null {
  if (!Number.isFinite(similarity) || similarity < threshold || similarity > 1) {
    return null;
  }
  return { matchType: "fuzzy-title", confidence: similarity };
}

function hasValidGtinCheckDigit(gtin14: string): boolean {
  let sum = 0;
  for (let index = 0; index < 13; index += 1) {
    const digit = gtin14.charCodeAt(index) - 48;
    const weight = (13 - index) % 2 === 0 ? 1 : 3;
    sum += digit * weight;
  }
  const expected = (10 - (sum % 10)) % 10;
  return gtin14.charCodeAt(13) - 48 === expected;
}

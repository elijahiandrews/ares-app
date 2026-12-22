/**
 * Reading a typed address and matching it to county records. Counties store the same house many ways: Detroit drops most
 * suffixes ("303 MARSTON"), Cleveland pads house numbers ("04720 E 90 ST"), Chicago has both 71ST ST and 71ST PL.
 * A house is picked only when the record says the same thing the person typed. Anything looser comes back as a
 * "did you mean" choice, so a typo never prices the wrong house.
 */

const SUFFIX: Record<string, string> = {
  STREET: "ST", STR: "ST", ST: "ST", AVENUE: "AVE", AVE: "AVE", AV: "AVE", ROAD: "RD", RD: "RD", BOULEVARD: "BLVD", BLVD: "BLVD",
  DRIVE: "DR", DR: "DR", COURT: "CT", CT: "CT", PLACE: "PL", PL: "PL", LANE: "LN", LN: "LN", PARKWAY: "PKWY", PKWY: "PKWY",
  TERRACE: "TER", TER: "TER", CIRCLE: "CIR", CIR: "CIR", TRAIL: "TRL", TRL: "TRL", HIGHWAY: "HWY", HWY: "HWY",
};
const DIRECTION: Record<string, string> = { NORTH: "N", SOUTH: "S", EAST: "E", WEST: "W", N: "N", S: "S", E: "E", W: "W" };
const WORD: Record<string, string> = {
  SAINT: "ST", MOUNT: "MT", FORT: "FT",
  FIRST: "1", SECOND: "2", THIRD: "3", FOURTH: "4", FIFTH: "5", SIXTH: "6", SEVENTH: "7", EIGHTH: "8", NINTH: "9", TENTH: "10",
};
const STATE = new Set(["MI", "IL", "PA", "OH", "MICHIGAN", "ILLINOIS", "PENNSYLVANIA", "OHIO"]);
/** Cities whose houses can be looked up, and the market each belongs to. */
const CITY: Record<string, string> = { DETROIT: "detroit", CHICAGO: "cook", PHILADELPHIA: "philadelphia", PHILLY: "philadelphia", CLEVELAND: "cuyahoga" };
const PLACE: Record<string, string> = { detroit: "Detroit, MI", cook: "Chicago, IL", philadelphia: "Philadelphia, PA", cuyahoga: "Cuyahoga County, OH" };
export const placeName = (market: string) => PLACE[market] ?? "";

export interface TypedAddress {
  /** House number without padding zeros, or null when the text doesn't start with one. */
  number: string | null;
  /** Number and street as typed, upper case, without city, state, ZIP or unit ("303 MARSTON ST"). */
  line: string;
  zip: string | null;
  /** Market of a city name that was typed, if any. */
  market: string | null;
  unit: string | null;
}

export interface House { address: string; zip: string; market: string; parcelId?: string | null }

const words = (s: string) => s.toUpperCase().replace(/[.#,]/g, (c) => (c === "#" ? " # " : " ")).split(/\s+/).filter(Boolean);

/** A street still needs a name after city or state is taken off ("3235 W PHILADELPHIA" is a Detroit street). */
const hasStreet = (w: string[]) => w.slice(1).some((x) => !DIRECTION[x]);

/** Read what someone typed, with or without commas. A five-digit house number is never taken for the ZIP. */
export function readAddress(input: string): TypedAddress {
  const parts = input.split(",");
  let w = words(parts[0] ?? "");
  const rest = words(parts.slice(1).join(" "));
  const isNumber = /^\d+[A-Z]?$/.test(w[0] ?? "");
  let zip: string | null = null, market: string | null = null, unit: string | null = null;
  const zipOf = (x: string | undefined) => /^(\d{5})(?:-\d{4})?$/.exec(x ?? "")?.[1] ?? null;

  for (const x of rest) {
    zip = zipOf(x) ?? zip;
    market = CITY[x] ?? market;
  }
  const loose = zipOf(w[w.length - 1]);
  if (loose && w.length > 1 && (!isNumber || w.length > 2)) {
    zip = zip ?? loose;
    w = w.slice(0, -1);
  }
  let sawState = false;
  const last = w[w.length - 1];
  if (w.length > 2 && STATE.has(last) && hasStreet(w.slice(0, -1)) && (last.length === 2 || CITY[w[w.length - 2]])) {
    w = w.slice(0, -1);
    sawState = true;
  }
  const city = CITY[w[w.length - 1]];
  if (city && w.length > 2 && hasStreet(w.slice(0, -1)) && (sawState || w[w.length - 1] === "DETROIT" || SUFFIX[w[w.length - 2]] || loose)) {
    market = market ?? city;
    w = w.slice(0, -1);
  }
  const u = w.findIndex((x, i) => i > 1 && /^(APT|UNIT|STE|SUITE|#)$/.test(x));
  if (u > 0) {
    unit = w.slice(u + 1).filter((x) => x !== "#").join(" ") || null;
    w = w.slice(0, u);
  }
  if (isNumber) w[0] = w[0].replace(/^0+(?=\d)/, "");
  return { number: isNumber ? w[0] : null, line: w.join(" "), zip, market, unit };
}

/**
 * The typed line the way counties mostly write it: short direction, no suffix ("9721 East Outer Drive" -> "9721 E OUTER").
 * Detroit writes "ST CLAIR"; Chicago and Philadelphia write "SAINT LAWRENCE" (`longSaint`).
 */
export function countyLine(t: TypedAddress, longSaint = false): string {
  const w = words(t.line);
  if (w.length > 2 && DIRECTION[w[1]] && !(w.length === 3 && SUFFIX[w[2]])) w[1] = DIRECTION[w[1]];
  if (w.length > 2 && SUFFIX[w[w.length - 1]]) w.pop();
  const at = w.length > 3 && DIRECTION[w[1]] ? 2 : 1; // the first word of the street's name
  if (at < w.length - 1) {
    if (/^(ST|SAINT)$/.test(w[at])) w[at] = longSaint ? "SAINT" : "ST";
    if (/^(MT|MOUNT)$/.test(w[at])) w[at] = longSaint ? "MOUNT" : "MT";
  }
  return w.join(" ");
}

interface Key { number: string; dir: string; name: string[]; suffix: string; unit: string }

/** The parts of a county or typed line that identify a house, spelled one way. */
function keyOf(line: string, unit: string | null = null): Key {
  let w = words(line);
  const number = (w[0] ?? "").replace(/^0+(?=\d)/, "");
  w = w.slice(1);
  let own = unit ?? "";
  const u = w.findIndex((x, i) => i > 0 && /^(APT|UNIT|STE|SUITE|#)$/.test(x));
  if (u > 0) {
    own = own || w.slice(u + 1).filter((x) => x !== "#").join(" ");
    w = w.slice(0, u);
  }
  // Chicago writes the unit after the suffix with no label: "1 N BISHOP ST 6"
  if (w.length > 2 && /^(\d+[A-Z]?|[A-Z])$/.test(w[w.length - 1]) && SUFFIX[w[w.length - 2]] && !(w.length === 3 && DIRECTION[w[0]])) {
    own = own || w[w.length - 1];
    w = w.slice(0, -1);
  }
  let dir = "";
  if (w.length > 1 && DIRECTION[w[0]] && !(w.length === 2 && SUFFIX[w[1]])) {
    dir = DIRECTION[w[0]];
    w = w.slice(1);
  }
  let suffix = "";
  if (w.length > 1 && SUFFIX[w[w.length - 1]]) {
    suffix = SUFFIX[w[w.length - 1]];
    w = w.slice(0, -1);
  }
  const name = w.map((x) => {
    const n = WORD[x] ?? x;
    return /^\d+(ST|ND|RD|TH)?$/.test(n) ? n.replace(/(ST|ND|RD|TH)$/, "").replace(/^0+(?=\d)/, "") : n;
  });
  return { number, dir, name, suffix, unit: own };
}

/** Edits between two words, giving up past 2. A swap of neighbours counts as one. */
function edits(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return Math.min(3, d[a.length][b.length]);
}

/** 100 = the record says what was typed. Lower scores are only ever offered as choices. 0 = not it. */
export function matchScore(typed: TypedAddress, house: { address: string; zip: string }): number {
  if (!typed.number) return 0;
  const a = keyOf(typed.line, typed.unit), b = keyOf(house.address);
  if (a.number !== b.number || !b.name.length) return 0;
  const an = a.name.join(" "), bn = b.name.join(" ");
  if (!an) return a.dir && a.dir !== b.dir ? 0 : 40;
  let s: number;
  if (an === bn) s = 100;
  else if (bn.startsWith(an)) s = 80;
  else if (/^\d+$/.test(an) || /^\d+$/.test(bn)) return 0; // 71st is not a typo for 72nd
  else {
    const e = edits(an, bn);
    // while someone is still typing, compare with the start of the name too
    const part = an.length >= 4 && bn.length > an.length ? edits(an, bn.slice(0, an.length)) : 3;
    if (e <= (an.length >= 7 ? 2 : an.length >= 4 ? 1 : 0)) s = 60 - e * 5;
    else if (part <= 1) s = 45;
    else return 0;
  }
  if (a.dir !== b.dir) s -= a.dir && b.dir ? 35 : 10;
  if (a.suffix && b.suffix && a.suffix !== b.suffix) s -= 15;
  if (a.unit && b.unit && a.unit !== b.unit) s -= 15;
  if (typed.zip && house.zip && typed.zip !== house.zip.slice(0, 5)) s -= 25;
  return Math.max(0, s);
}

const sameHouse = (h: House) => `${h.address}|${h.zip}`;

/** The closest records first, each once. */
export function rankHouses(typed: TypedAddress, houses: House[], max = 6): House[] {
  const seen = new Set<string>();
  return houses
    .map((h) => ({ h, s: matchScore(typed, h) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.h.address.length - b.h.address.length || a.h.address.localeCompare(b.h.address))
    .filter(({ h }) => !seen.has(sameHouse(h)) && !!seen.add(sameHouse(h)))
    .slice(0, max)
    .map((x) => x.h);
}

/** The one record that says what was typed, or null when none does or when more than one does (71ST ST and 71ST PL). */
export function pickHouse(typed: TypedAddress, houses: House[]): House | null {
  const exact = rankHouses(typed, houses.filter((h) => matchScore(typed, h) === 100), 20);
  if (exact.length <= 1) return exact[0] ?? null;
  // a suffix or unit left off, with several to choose from: ask
  return null;
}

/** "303 MARSTON" and its ZIP as one line that finds the same house again. */
export const houseLine = (h: { address: string; zip: string }) => (h.zip ? `${h.address}, ${h.zip}` : h.address);

/** Enough typed to look houses up: a house number and the start of a street. */
export const canSuggest = (t: TypedAddress) => !!t.number && t.line.split(" ").slice(1).join("").length >= 2;

/** House-number prefixes to read from the shared sales table (Cleveland pads to five digits). */
export const numberForms = (n: string) => [...new Set([n, n.padStart(5, "0")])];

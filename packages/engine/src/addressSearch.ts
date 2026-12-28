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
  BL: "BLVD", WY: "WAY", TRACE: "TRCE", TRCE: "TRCE", WAY: "WAY", LOOP: "LOOP", PIKE: "PIKE", SQUARE: "SQ", SQ: "SQ",
};
const DIRECTION: Record<string, string> = { NORTH: "N", SOUTH: "S", EAST: "E", WEST: "W", N: "N", S: "S", E: "E", W: "W",
  NORTHEAST: "NE", NORTHWEST: "NW", SOUTHEAST: "SE", SOUTHWEST: "SW", NE: "NE", NW: "NW", SE: "SE", SW: "SW" };
const WORD: Record<string, string> = {
  SAINT: "ST", MOUNT: "MT", FORT: "FT",
  FIRST: "1", SECOND: "2", THIRD: "3", FOURTH: "4", FIFTH: "5", SIXTH: "6", SEVENTH: "7", EIGHTH: "8", NINTH: "9", TENTH: "10",
};
const STATE = new Set(["MI", "IL", "PA", "OH", "MICHIGAN", "ILLINOIS", "PENNSYLVANIA", "OHIO"]);
const STATE_CODES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));
const STATE_NAMES: Record<string, string> = {
  ALABAMA: "AL", ALASKA: "AK", ARIZONA: "AZ", ARKANSAS: "AR", CALIFORNIA: "CA", COLORADO: "CO", CONNECTICUT: "CT", DELAWARE: "DE", FLORIDA: "FL", GEORGIA: "GA",
  HAWAII: "HI", IDAHO: "ID", ILLINOIS: "IL", INDIANA: "IN", IOWA: "IA", KANSAS: "KS", KENTUCKY: "KY", LOUISIANA: "LA", MAINE: "ME", MARYLAND: "MD", MASSACHUSETTS: "MA",
  MICHIGAN: "MI", MINNESOTA: "MN", MISSISSIPPI: "MS", MISSOURI: "MO", MONTANA: "MT", NEBRASKA: "NE", NEVADA: "NV", OHIO: "OH", OKLAHOMA: "OK", OREGON: "OR",
  PENNSYLVANIA: "PA", TENNESSEE: "TN", TEXAS: "TX", UTAH: "UT", VERMONT: "VT", VIRGINIA: "VA", WASHINGTON: "WA", WISCONSIN: "WI", WYOMING: "WY",
  "NEW HAMPSHIRE": "NH", "NEW JERSEY": "NJ", "NEW MEXICO": "NM", "NEW YORK": "NY", "NORTH CAROLINA": "NC", "NORTH DAKOTA": "ND", "RHODE ISLAND": "RI",
  "SOUTH CAROLINA": "SC", "SOUTH DAKOTA": "SD", "WEST VIRGINIA": "WV",
};
const stateOf = (x: string | undefined) => (x ? (STATE_CODES.has(x) ? x : STATE_NAMES[x] ?? null) : null);
/** 62, 104B, 1637-39: a house number, or a run of them on one lot. */
const HOUSE_NO = /^\d+(-\d+)?[A-Z]?$/;
/** Where the street's suffix sits, so a city typed or published after it can be told apart ("100 MAIN ST DAVENPORT"). */
function suffixAt(w: string[]): number {
  for (let i = w.length - 1; i >= 2; i--) if (SUFFIX[w[i]]) return w[i] === "ST" && i > 2 && SUFFIX[w[i - 1]] ? i - 1 : i; // "MAIN ST ST LOUIS"
  return -1;
}
/** Take a city off the end: everything after the suffix (and a direction right behind it), unless it's a unit. */
function dropCity(w: string[]): string[] {
  const i = suffixAt(w);
  if (i < 0 || i === w.length - 1) return w;
  const end = DIRECTION[w[i + 1]] ? i + 2 : i + 1;
  return end >= w.length || /^(APT|UNIT|STE|SUITE|#|\d+[A-Z]?|[A-Z])$/.test(w[end]) ? w : w.slice(0, end);
}
/**
 * The street and city in an address typed with no state or ZIP: "127 LOPEZ LN POPLAR GROVE" is one reading; with no
 * suffix to go by ("100 BROADWAY NEW YORK") every place the city could start is a reading. City is "" when none was typed.
 */
export function townReadings(input: string): { street: string; city: string }[] {
  const line = readAddress(input).line, w = line.split(" ");
  const after = words(input.split(",").slice(1).join(" ")).join(" ");
  if (after) return [{ street: line, city: after }];
  const cut = dropCity(w);
  if (cut.length < w.length) return [{ street: cut.join(" "), city: w.slice(cut.length).join(" ") }];
  if (suffixAt(w) > 0) return [{ street: line, city: "" }];
  const start = DIRECTION[w[1]] ? 3 : 2;
  return [{ street: line, city: "" }, ...w.slice(start, start + 3).map((_, i) => ({ street: w.slice(0, start + i).join(" "), city: w.slice(start + i).join(" ") }))];
}
const town = (s: string) => words(s).map((x) => WORD[x] ?? x).join("").replace(/[^A-Z]/g, "");
export const sameTown = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && town(a) === town(b);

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
  /** State that was typed, as its two letters. */
  state?: string | null;
  /** A city was typed that isn't one of the cities valued here, so the house isn't in Detroit by default. */
  elsewhere?: boolean;
}

export interface House { address: string; zip: string; market: string; parcelId?: string | null; state?: string | null; city?: string | null; /** the county record this came from (countyRecord.ts) */ ref?: string }

const words = (s: string) => s.toUpperCase().replace(/[.#,]/g, (c) => (c === "#" ? " # " : " ")).split(/\s+/).filter(Boolean);

/** A street still needs a name after city or state is taken off ("3235 W PHILADELPHIA" is a Detroit street). */
const hasStreet = (w: string[]) => w.slice(1).some((x) => !DIRECTION[x]);

/** Read what someone typed, with or without commas. A five-digit house number is never taken for the ZIP. */
export function readAddress(input: string): TypedAddress {
  const parts = input.split(",");
  let w = words(parts[0] ?? "");
  const isNumber = HOUSE_NO.test(w[0] ?? "");
  let zip: string | null = null, market: string | null = null, unit: string | null = null, state: string | null = null, elsewhere = false;
  const zipOf = (x: string | undefined) => /^(\d{5})(?:-\d{4})?$/.exec(x ?? "")?.[1] ?? null;

  for (const part of parts.slice(1)) {
    let r = words(part);
    if (zipOf(r[r.length - 1])) zip = zipOf(r.pop());
    const two = STATE_NAMES[r.slice(-2).join(" ")];
    const st = two ?? stateOf(r[r.length - 1]);
    if (st) {
      state = st;
      r = r.slice(0, two ? -2 : -1);
    }
    if (/^(APT|UNIT|STE|SUITE|#)$/.test(r[0] ?? "")) unit = r.filter((x) => x !== "#").slice(r[0] === "#" ? 0 : 1).join(" ") || null;
    else if (r.length) {
      const c = CITY[r[r.length - 1]];
      if (c) market = c;
      else elsewhere = true;
    }
  }
  const loose = zipOf(w[w.length - 1]);
  if (loose && w.length > 1 && (!isNumber || w.length > 2)) {
    zip = zip ?? loose;
    w = w.slice(0, -1);
  }
  let sawState = false;
  const last = w[w.length - 1], pair = STATE_NAMES[w.slice(-2).join(" ")];
  // CT, LA, IN and the rest are also street words, so they only count as a state after a street that already ended
  const ended = suffixAt(w.slice(0, -1)) > 0;
  if (w.length > 2 && STATE.has(last) && hasStreet(w.slice(0, -1)) && (last.length === 2 || CITY[w[w.length - 2]] || (ended && isNumber))) {
    state = state ?? stateOf(last);
    w = w.slice(0, -1);
    sawState = true;
  } else if (isNumber && pair && suffixAt(w.slice(0, -2)) > 0) {
    state = state ?? pair;
    w = w.slice(0, -2);
    sawState = true;
  } else if (isNumber && ended && stateOf(last) && !(DIRECTION[last] && SUFFIX[w[w.length - 2]])) {
    state = state ?? stateOf(last);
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
    unit = w.slice(u + 1).find((x) => x !== "#") ?? null;
    w = w.slice(0, u);
  }
  if (isNumber && (sawState || loose)) {
    const cut = dropCity(w);
    if (cut.length < w.length) elsewhere = true;
    w = cut;
  }
  if (isNumber) w[0] = w[0].replace(/^0+(?=\d)/, "");
  return { number: isNumber ? w[0] : null, line: w.join(" "), zip, market, unit, state, elsewhere };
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

export interface Key { number: string; dir: string; name: string[]; suffix: string; unit: string }

/** The street words of a county line, without the city some counties run into it ("2824 Fontainebleau Drive Doraville, GA 30360"). */
function streetWords(line: string): string[] {
  const [first, ...more] = line.split(",");
  const w = words(first);
  const tail = more.length ? words(more[more.length - 1]) : w.slice(-2);
  const placed = more.length < 2 && /^\d{5}(-\d{4})?$/.test(tail[tail.length - 1] ?? "") && STATE_CODES.has(tail[tail.length - 2] ?? "");
  if (!placed) return w;
  const s = more.length ? w : w.slice(0, -2);
  const u = s.findIndex((x, i) => i > 1 && /^(APT|UNIT|STE|SUITE)$/.test(x));
  return u > 0 ? s.slice(0, u + 2) : dropCity(s);
}
/** Connecticut files 11 West St as "WEST ST 011": the padded number goes back to the front. Null for any other line. */
function numberFirst(w: string[]): string[] | null {
  const last = w[w.length - 1] ?? "";
  if (w.length < 2 || last[0] !== "0" || !/^\d+$/.test(last) || w.slice(0, -1).some((x) => !/^[A-Za-z]+$/.test(x))) return null;
  const n = Number(last);
  return n > 0 && Number.isSafeInteger(n) ? [String(n), ...w.slice(0, -1)] : null;
}
/** The street part of a county line, for showing next to its ZIP. */
export const streetOf = (address: string) => {
  const n = streetWords(address).length;
  const back = numberFirst(address.trim().split(/\s+/));
  if (back) return back.join(" ");
  return address.split(",")[0].trim().split(/\s+/).slice(0, n).join(" ");
};

/** The parts of a county or typed line that identify a house, spelled one way. */
export function keyOf(line: string, unit: string | null = null): Key {
  let w = streetWords(line);
  w = numberFirst(w) ?? w;
  const number = (w[0] ?? "").replace(/^0+(?=\d)/, "");
  w = w.slice(1);
  let own = unit ?? "";
  const u = w.findIndex((x, i) => i > 0 && /^(APT|UNIT|STE|SUITE|#)$/.test(x));
  if (u > 0) {
    own = own || (w.slice(u + 1).find((x) => x !== "#") ?? ""); // one word: a city can follow it ("UNIT C8 ATLANTA, GA")
    w = w.slice(0, u);
  }
  // Chicago writes the unit after the suffix with no label: "1 N BISHOP ST 6"
  if (w.length > 2 && /^(\d+[A-Z]?|[A-Z])$/.test(w[w.length - 1]) && SUFFIX[w[w.length - 2]] && !DIRECTION[w[w.length - 1]] && !(w.length === 3 && DIRECTION[w[0]])) {
    own = own || w[w.length - 1];
    w = w.slice(0, -1);
  }
  if (w.length > 2 && w[w.length - 1] === "HSE") w = w.slice(0, -1); // Cook County's mark for the house itself
  let dir = "";
  if (w.length > 2 && DIRECTION[w[w.length - 1]] && SUFFIX[w[w.length - 2]]) dir = DIRECTION[w.pop()!]; // "1009 6 AVE N"
  if (w.length > 1 && DIRECTION[w[0]] && !(w.length === 2 && SUFFIX[w[1]])) {
    dir = dir || DIRECTION[w[0]];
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
  if (!typed.number) {
    // rural and lot addresses with no plain house number ("N1435 810TH ST", "CO RD 126"): the text itself has to lead
    const t = typed.line, h = words(house.address.split(",")[0]).join(" ");
    if (t.length < 4 || /^\d/.test(h) || !h.startsWith(t)) return 0;
    return Math.max(0, (h === t ? 100 : 70) - (typed.zip && house.zip && typed.zip !== house.zip.slice(0, 5) ? 25 : 0));
  }
  const a = keyOf(typed.line, typed.unit), b = keyOf(house.address);
  const lead = (x: string) => x.split("-")[0];
  if (lead(a.number) !== lead(b.number) || (a.number.includes("-") && b.number.includes("-") && a.number !== b.number) || !b.name.length) return 0;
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
  if (a.number !== b.number) s -= 10; // 1637 on a lot recorded as 1637-39
  if (typed.zip && house.zip && typed.zip !== house.zip.slice(0, 5)) s -= 25;
  return Math.max(0, s);
}

/** One house, however its county spells it. */
const sameHouse = (h: House) => {
  const k = keyOf(h.address);
  return k.name.length && /^\d/.test(k.number) ? `${k.number}|${k.dir}|${k.name.join(" ")}|${k.suffix}|${k.unit}|${h.zip.slice(0, 5)}` : `${h.address}|${h.zip}`;
};

/** The closest records first, each once. Among equals: houses that can be valued, then the desk's own ZIPs. */
export function rankHouses(typed: TypedAddress, houses: House[], max = 6, near: string[] = []): House[] {
  const seen = new Set<string>();
  const mine = new Set(near);
  return houses
    .map((h) => ({ h, s: matchScore(typed, h), v: PLACE[h.market] ? 0 : 1, n: mine.has(h.zip) ? 0 : 1 }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.n - b.n || a.v - b.v || a.h.address.length - b.h.address.length || a.h.address.localeCompare(b.h.address) || a.h.zip.localeCompare(b.h.zip))
    .filter(({ h }) => {
      const k = sameHouse(h);
      return !seen.has(k) && !!seen.add(k);
    })
    .slice(0, max)
    .map((x) => x.h);
}

/** The one record that says what was typed, or null when none does or when more than one does (71ST ST and 71ST PL). */
export function pickHouse(typed: TypedAddress, houses: House[]): House | null {
  const all = rankHouses(typed, houses.filter((h) => matchScore(typed, h) === 100), 20);
  // no unit typed: the house itself wins over the units inside it
  const whole = typed.unit ? all : all.filter((h) => !keyOf(h.address).unit);
  const exact = whole.length ? whole : all;
  if (exact.length <= 1) return exact[0] ?? null;
  // a suffix or unit left off, with several to choose from: ask
  return null;
}

/** "303 MARSTON" and its ZIP as one line that finds the same house again. */
export const houseLine = (h: { address: string; zip: string }) => (h.zip ? `${h.address}, ${h.zip}` : h.address);

/** Enough typed to look houses up: a house number and the start of a street, or 4+ letters of an unnumbered one. */
export const canSuggest = (t: TypedAddress) => (t.number ? t.line.split(" ").slice(1).join("").length >= 2 : t.line.replace(/\W/g, "").length >= 4);

const SPELLED: Record<string, string[]> = { ST: ["ST", "SAINT"], MT: ["MT", "MOUNT"], FT: ["FT", "FORT"] };
/**
 * What to look up in the address index (migration 0062, addr_key: number + street, no direction). `exact` = the street as
 * typed in each way a county may spell it; `loose` = its first two letters, so a typo further on still finds the house.
 */
export function addressKeys(t: TypedAddress): { exact: string[]; loose: string[] } {
  if (!t.number) return { exact: canSuggest(t) ? [t.line] : [], loose: [] };
  const k = keyOf(t.line), n = k.number.split("-")[0];
  if (!k.name.length) return { exact: [], loose: [] };
  const [head, ...rest] = k.name;
  const number = /^\d+$/.test(head);
  const ends = (x: number) => (x % 100 > 10 && x % 100 < 14 ? "TH" : ["TH", "ST", "ND", "RD"][x % 10] ?? "TH");
  const heads = SPELLED[head] ?? (number ? [`${head}${ends(Number(head))}`, `0${head}${ends(Number(head))}`, `${head} `, ...Object.keys(WORD).filter((w) => WORD[w] === head)] : [head]);
  const exact = heads.map((h) => [n, h, ...(number ? [] : rest)].join(" "));
  if (k.dir && SUFFIX[head]) for (const d of Object.keys(DIRECTION).filter((x) => DIRECTION[x] === k.dir)) exact.push(`${n} ${d} ${head}`);
  return { exact, loose: number ? [`${n} ${head}`] : head.length < 2 ? [] : [`${n} ${head.slice(0, 2)}`] };
}

/** House-number prefixes to read from the shared sales table (Cleveland pads to five digits). */
export const numberForms = (n: string) => [...new Set([n, n.padStart(5, "0")])];

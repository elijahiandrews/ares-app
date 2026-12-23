// Cook County (Chicago) inputs for the sell backtest: turns the Assessor's open files into counts per kind of
// record (`SellCell`). Pure: `bench/sell-snapshot.ts` does the downloading. Names and PINs are read here to judge
// "company or person", "mailed to the house or not" and whether a snapshot predates a sale; none leave this file.
//
// Files (Cook County Assessor open data, free, keyless; `COOK_HOMES` in the engine):
//   Parcel Universe (current year): which PINs are residential (class 2xx) in the City of Chicago townships.
//   Parcel Sales: every recorded sale since 2000 (a few hundred from 1999), with buyer and seller.
//   Parcel Addresses: one row per PIN per tax year since 1999, with the mailing name and address for that year.
//     The county says owner and mailing data are "only intermittently updated", so a year's row can be older than
//     the year. Older is fine for a backtest; newer would be look-ahead, which the name check below measures.
import { clean } from "../../engine/src/sources/detroitLeads";
import type { HomeKind, LeakCheck, SellCell, SellFold } from "./sell";

export interface CookAddrRow {
  pin: string; mail_address_name?: string; mail_address_full?: string; mail_address_city_name?: string;
  mail_address_state?: string; prop_address_full?: string;
}
export interface CookSaleLite {
  pin: string; sale_date: string; sale_price?: string | number; buyer_name?: string; seller_name?: string;
  sale_filter_less_than_10k?: boolean | string; sale_filter_deed_type?: boolean | string;
}

export const pin14 = (pin: string | number | null | undefined) => String(pin ?? "").replace(/\D/g, "").padStart(14, "0");
const COMPANY = /\b(LLC|L L C|INC|CORP|CO|COMPANY|LTD|LP|TRUST|HOLDINGS|PROPERTIES|GROUP|INVESTMENTS?|CAPITAL|REALTY|VENTURES)\b/;
/** Is the name on the record a company or trust? The same word list the sales classifier uses. */
export const ownerIsBusiness = (name: string | null | undefined) => COMPANY.test(clean(name));
const truthy = (v: unknown) => v === true || v === "true" || v === "1" || v === 1;

/** Cook residential classes: 299 condo units, 211/212 two to six flats and mixed use, the rest of 2xx by type. */
export function cookKind(cls: string | number | null | undefined): HomeKind {
  const c = String(cls ?? "").replace(/\D/g, "");
  if (c === "299" || c === "399") return "condo";
  if (c === "211" || c === "212") return "small_multi";
  if (/^2(0[2-9]|10|34|78|95)$/.test(c)) return "house";
  return "other";
}

/**
 * Is the tax bill mailed to the house itself? House number plus the next two words must agree ("3986 S DREXEL"
 * and "3986 S DREXEL AVE UNIT 1S" are the same house). A PO box or a care-of line is not the house. When either
 * address is missing it answers true, so "mailed elsewhere" is never claimed from a blank.
 */
export function sameHouse(mailing: string | null | undefined, property: string | null | undefined): boolean {
  const m = clean(mailing).split(" ").filter(Boolean), a = clean(property).split(" ").filter(Boolean);
  if (!m.length || !a.length) return true;
  if (!/^\d/.test(m[0])) return false;
  if (m[0] !== a[0]) return false;
  for (let i = 1; i <= 2; i++) if (m[i] !== undefined && a[i] !== undefined && m[i] !== a[i]) return false;
  return true;
}

const NOT_A_NAME = new Set([
  "LLC", "INC", "CORP", "COMPANY", "LTD", "TRUST", "TRUSTEE", "TRUSTEES", "TRS", "BANK", "THE", "AND", "OF", "TAXPAYER", "CURRENT",
  "OWNER", "PROPERTIES", "PROPERTY", "HOLDINGS", "GROUP", "INVESTMENTS", "INVESTMENT", "CAPITAL", "REALTY", "VENTURES", "CHICAGO",
  "LAND", "TITLE", "ASSOCIATION", "NATIONAL", "MORTGAGE", "ESTATE", "REVOCABLE", "LIVING", "FAMILY", "DATED", "UNKNOWN",
]);
/** The words of a name that could tell one owner from another. */
export function nameWords(name: string | null | undefined): string[] {
  return clean(name).split(" ").filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !NOT_A_NAME.has(w));
}
export function sharesName(a: string | null | undefined, b: string | null | undefined): boolean {
  const A = new Set(nameWords(a));
  return A.size > 0 && nameWords(b).some((w) => A.has(w));
}

const dayNum = (iso: string) => Number(String(iso).slice(0, 10).replace(/-/g, ""));

interface Addr { oos: boolean; elsewhere: boolean; biz: boolean; key: number; name: string | null }

/** Collects the three files a page at a time, then counts houses per kind of record for each fold. */
export class CookSellBuilder {
  /** PIN -> kind of building. */
  private kinds = new Map<string, HomeKind>();
  /** PIN -> sale days (yyyymmdd), ascending after `folds()`. */
  private saleDays = new Map<string, number[]>();
  /** PIN|year -> the first counted sale of that year. */
  private yearSale = new Map<string, { buyer: string; seller: string; toBiz: boolean }>();
  private addr = new Map<number, Map<string, Addr>>();
  private keyIds = new Map<string, number>();
  private homesAt = new Map<number, Map<number, number>>();
  private namesFor = new Set<number>();
  stats = { universe: 0, sales: 0, salesCounted: 0, addresses: {} as Record<number, number> };

  /** `nameYears`: label years, so only those years' sales keep their names. */
  constructor(nameYears: number[]) { for (const y of nameYears) this.namesFor.add(y); }

  addUniverse(rows: { pin: string; class?: string }[]) {
    for (const r of rows) {
      const pin = pin14(r.pin);
      if (!this.kinds.has(pin)) { this.kinds.set(pin, cookKind(r.class)); this.stats.universe++; }
    }
  }

  addSales(rows: CookSaleLite[]) {
    for (const r of rows) {
      const pin = pin14(r.pin);
      if (!this.kinds.has(pin)) continue;
      const day = dayNum(r.sale_date);
      if (!(day > 19000000)) continue;
      this.stats.sales++;
      // every recorded sale resets "years held"; only a real sale counts as the outcome
      const days = this.saleDays.get(pin) ?? [];
      days.push(day);
      this.saleDays.set(pin, days);
      const counted = (Number(r.sale_price) || 0) >= 10_000 && !truthy(r.sale_filter_less_than_10k) && !truthy(r.sale_filter_deed_type);
      const year = Math.floor(day / 10000);
      if (counted && this.namesFor.has(year)) {
        this.stats.salesCounted++;
        const k = `${pin}|${year}`;
        const prev = this.yearSale.get(k);
        const toBiz = ownerIsBusiness(r.buyer_name);
        // keep the first sale of the year for the name check; "sold to a company" if any sale that year was
        if (!prev) this.yearSale.set(k, { buyer: r.buyer_name ?? "", seller: r.seller_name ?? "", toBiz });
        else if (toBiz) prev.toBiz = true;
      }
    }
  }

  addAddresses(year: number, rows: CookAddrRow[]) {
    const byPin = this.addr.get(year) ?? new Map<string, Addr>();
    const counts = this.homesAt.get(year) ?? new Map<number, number>();
    this.addr.set(year, byPin);
    this.homesAt.set(year, counts);
    for (const r of rows) {
      const pin = pin14(r.pin);
      if (!this.kinds.has(pin) || byPin.has(pin)) continue;
      const state = clean(r.mail_address_state);
      const oos = !!state && state !== "IL";
      const elsewhere = oos || !sameHouse(r.mail_address_full, r.prop_address_full);
      let key = -1;
      if (elsewhere) {
        const text = `${clean(r.mail_address_full)}|${clean(r.mail_address_city_name)}`;
        if (text.length > 1) {
          key = this.keyIds.get(text) ?? this.keyIds.size;
          this.keyIds.set(text, key);
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
      }
      byPin.set(pin, { oos, elsewhere, biz: ownerIsBusiness(r.mail_address_name), key, name: r.mail_address_name ?? null });
      this.stats.addresses[year] = (this.stats.addresses[year] ?? 0) + 1;
    }
  }

  /** Counts for each (snapshot year, label year) pair. A house with no snapshot row that year is left out. */
  folds(pairs: { snapshotYear: number; labelYear: number }[]): SellFold[] {
    for (const d of this.saleDays.values()) d.sort((a, b) => a - b);
    return pairs.flatMap(({ snapshotYear, labelYear }) => {
      const byPin = this.addr.get(snapshotYear);
      if (!byPin || !byPin.size) return [];
      const counts = this.homesAt.get(snapshotYear)!;
      const start = labelYear * 10000 + 101, end = (labelYear + 1) * 10000 + 101;
      const cells = new Map<string, SellCell>();
      const leak: LeakCheck = { checked: 0, seller: 0, buyerOnly: 0 };
      for (const [pin, kind] of this.kinds) {
        const a = byPin.get(pin);
        if (!a) continue;
        const days = this.saleDays.get(pin) ?? [];
        let last = 0;
        for (const d of days) { if (d < start) last = d; else break; }
        const tenure = last ? Math.max(0, Math.floor(((labelYear - Math.floor(last / 10000)) * 12 - (Math.floor(last / 100) % 100 - 1)) / 12)) : -1;
        const sale = this.yearSale.get(`${pin}|${labelYear}`);
        const sold = !!sale && days.some((d) => d >= start && d < end);
        const n = a.key >= 0 ? counts.get(a.key) ?? 1 : 1;
        const homes: 0 | 1 | 2 = n >= 10 ? 2 : n >= 2 ? 1 : 0;
        const c: Omit<SellCell, "n" | "sold" | "soldBiz"> = { kind, oos: a.oos ? 1 : 0, abs: a.elsewhere && !a.oos ? 1 : 0, biz: a.biz ? 1 : 0, homes, tenure };
        const k = `${c.kind}|${c.oos}|${c.abs}|${c.biz}|${c.homes}|${c.tenure}`;
        const cell = cells.get(k) ?? { ...c, n: 0, sold: 0, soldBiz: 0 };
        cell.n++;
        if (sold) {
          cell.sold++;
          if (sale.toBiz) cell.soldBiz++;
          if (nameWords(a.name).length && nameWords(sale.seller).length && nameWords(sale.buyer).length) {
            leak.checked++;
            const s = sharesName(a.name, sale.seller), b = sharesName(a.name, sale.buyer);
            if (s) leak.seller++;
            else if (b) leak.buyerOnly++;
          }
        }
        cells.set(k, cell);
      }
      return [{ labelYear, snapshotYear, cells: [...cells.values()], leak }];
    });
  }
}

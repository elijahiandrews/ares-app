import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { supabase } from "./supabase";
import { listLeads } from "./data";

/** The signed-in user's plan and the features it includes (`my_plan()`, migration 0029). */
export type MyPlan = { plan: string; csv_export: boolean; priority: boolean; seats: number };

let cached: MyPlan | null = null;
export function useMyPlan(): MyPlan | null {
  const [p, setP] = useState<MyPlan | null>(cached);
  useEffect(() => {
    let live = true;
    supabase
      .rpc("my_plan")
      .then(({ data }) => {
        if (!live || !data) return;
        cached = data as MyPlan;
        setP(cached);
      })
      .then(undefined, () => null);
    return () => {
      live = false;
    };
  }, []);
  return p;
}

const cell = (v: unknown): string => {
  if (v == null) return "";
  const s = Array.isArray(v) ? v.join("; ") : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** RFC 4180 CSV, with a BOM so Excel opens it as UTF-8. */
export function toCsv(header: string[], rows: unknown[][]): string {
  return "﻿" + [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

function download(name: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const today = () => new Date().toISOString().slice(0, 10);
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : "");

/** Every deal in the account, with the link to its page (the dated county sales behind each number). */
export async function exportDeals(): Promise<number> {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; from < 100000; from += 1000) {
    const { data, error } = await supabase
      .from("deals")
      .select("address,zip,stage,sqft,year_built,arv_low,arv_high,rehab,rehab_level,max_offer,offer_price,contract_price,assignment_price,assigned_buyer,next_step,next_step_at,share_id,created_at,updated_at,closed_at")
      .order("updated_at", { ascending: false })
      .range(from, from + 999);
    if (error) throw new Error("Couldn't load your deals.");
    rows.push(...((data ?? []) as Record<string, unknown>[]));
    if (!data || data.length < 1000) break;
  }
  const header = ["Address", "ZIP", "Stage", "Sq ft", "Year built", "Fixed-up value low", "Fixed-up value high", "Repairs", "Repair level", "Max offer", "Offer", "Contract price", "Assignment price", "Buyer", "Next step", "Next step date", "Added", "Updated", "Closed", "Deal page (county sales)"];
  const body = rows.map((d) => [
    d.address, d.zip, d.stage, d.sqft, d.year_built, d.arv_low, d.arv_high, d.rehab, d.rehab_level, d.max_offer, d.offer_price, d.contract_price, d.assignment_price, d.assigned_buyer, d.next_step,
    day(d.next_step_at as string), day(d.created_at as string), day(d.updated_at as string), day(d.closed_at as string), d.share_id ? `https://acqdesk.app/?d=${d.share_id}` : "",
  ]);
  download(`acq-desk-deals-${today()}.csv`, toCsv(header, body));
  return rows.length;
}

/** Every lead Scout found (dismissed ones left out), with Analyst's numbers. */
export async function exportLeads(): Promise<number> {
  const leads = await listLeads();
  const header = ["Address", "ZIP", "Owner", "Owner mailing address", "Signals", "Score", "Market", "List price", "Status", "Found", "Fixed-up value low", "Fixed-up value high", "Repairs", "Max offer", "Renovated sales used", "Fits your buy box", "Valued"];
  const body = leads.map((l) => [
    l.address, l.zip, l.owner, l.owner_mailing, l.signals, l.score, l.market === "on" ? "Listed" : "Off-market", l.list_price, l.status, day(l.found_at),
    l.arv_low, l.arv_high, l.rehab, l.max_offer, l.comps, l.fits_box == null ? "" : l.fits_box ? "Yes" : "No", day(l.priced_at),
  ]);
  download(`acq-desk-leads-${today()}.csv`, toCsv(header, body));
  return leads.length;
}

export const canDownload = Platform.OS === "web";

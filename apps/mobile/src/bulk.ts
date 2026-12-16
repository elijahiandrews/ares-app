// Bulk analyze (Acq.Desk Pro, Dec 16; migration 0047). The list is read in the app (engine parseAddressList), started
// with start_bulk, and valued in the background by the `lookup` bulk worker. Everything here reads the desk's own rows
// under row-level security, so the owner and teammates see the same runs.
import { Platform } from "react-native";
import { csvFileName, sortBulk, toCsv, type BulkResult, type BulkRow } from "@ares/engine";
import { supabase } from "./supabase";
import type { LiveAnswer } from "./api";

export interface DeskPlan {
  plan: string;
  comped: boolean;
  csv_export: boolean;
  bulk_rows: number;
  /** Buyer intros (migration 0048); undefined before it. */
  buyer_intros?: boolean;
  seats: number;
  role: "owner" | "acquisitions" | "viewer";
}

/** What the desk this person works in may do (teammates get the owner's plan). Null before migration 0047. */
export async function deskPlan(): Promise<DeskPlan | null> {
  const { data, error } = await supabase.rpc("my_desk_plan");
  if (error) return null;
  return (data as DeskPlan | null) ?? null;
}

export interface BulkRun {
  id: string;
  name: string;
  rehab_level: "light" | "medium" | "heavy";
  total: number;
  done: number;
  failed: number;
  status: "queued" | "working" | "done";
  created_at: string;
  finished_at: string | null;
}

export interface BulkItem {
  id: string;
  n: number;
  address: string;
  zip: string | null;
  status: "queued" | "working" | "done" | "failed";
  result: BulkResult | null;
  error: string | null;
  deal_id: string | null;
}

export async function startBulk(rows: BulkRow[], name: string, level: BulkRun["rehab_level"]): Promise<{ id: string; total: number }> {
  const { data, error } = await supabase.rpc("start_bulk", { p_rows: rows, p_name: name || null, p_level: level });
  if (error) throw new Error(error.message || "Couldn't start the list. Try again.");
  return data as { id: string; total: number };
}

export async function listRuns(): Promise<BulkRun[]> {
  const { data, error } = await supabase.from("bulk_runs").select("*").order("created_at", { ascending: false }).limit(30);
  if (error) throw new Error("Your lists didn't load.");
  return (data ?? []) as BulkRun[];
}

export async function getRun(id: string): Promise<{ run: BulkRun; items: BulkItem[] }> {
  const [r, i] = await Promise.all([
    supabase.from("bulk_runs").select("*").eq("id", id).single(),
    supabase.from("bulk_items").select("id,n,address,zip,status,result,error,deal_id").eq("run_id", id).order("n").limit(2000),
  ]);
  if (r.error || !r.data) throw new Error("That list didn't load.");
  return { run: r.data as BulkRun, items: sortBulk((i.data ?? []) as BulkItem[]) };
}

/** The full answer for one row (value, the dated sales behind it, max offer), to turn into a deal. */
export async function itemAnswer(id: string): Promise<LiveAnswer | null> {
  const { data } = await supabase.from("bulk_items").select("answer").eq("id", id).single();
  return ((data as { answer: LiveAnswer | null } | null)?.answer ?? null);
}

export async function linkDeal(itemId: string, dealId: string) {
  await supabase.from("bulk_items").update({ deal_id: dealId }).eq("id", itemId);
}

export async function deleteRun(id: string) {
  const { error } = await supabase.from("bulk_runs").delete().eq("id", id);
  if (error) throw new Error("Couldn't delete that list.");
}

/** Download a run as CSV (web). */
export function downloadRun(run: BulkRun, items: BulkItem[]): number {
  if (Platform.OS !== "web" || typeof document === "undefined") throw new Error("CSV download works on the web at acqdesk.app.");
  const csv = toCsv(items, [
    { label: "Address", value: (x) => x.result?.address ?? x.address },
    { label: "ZIP", value: (x) => x.result?.zip ?? x.zip },
    { label: "Verdict", value: (x) => x.result?.verdict ?? (x.status === "failed" ? "NOT VALUED" : "WAITING") },
    { label: "Why", value: (x) => x.result?.why ?? x.error },
    { label: "Fixed-up value low", value: (x) => x.result?.lowArv },
    { label: "Fixed-up value high", value: (x) => x.result?.highArv },
    { label: "Repairs", value: (x) => x.result?.rehab },
    { label: "Max offer", value: (x) => x.result?.maxOffer },
    { label: "Assignment fee built in", value: (x) => x.result?.fee || null },
    { label: "Renovated sales behind the value", value: (x) => x.result?.comps },
    { label: "Cash buyers within a mile", value: (x) => x.result?.buyersNearby },
    { label: "Square feet", value: (x) => x.result?.sqft },
  ]);
  const url = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = csvFileName(`list-${run.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 30)}`);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return items.length;
}

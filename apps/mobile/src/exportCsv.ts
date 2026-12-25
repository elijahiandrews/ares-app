// Desk Pro CSV export (Dec 7). Web only: builds the file in the browser from the user's own rows
// (row-level security scopes every query to the signed-in account) and downloads it. Rules in engine csv.ts.
import { Platform } from "react-native";
import { ENTITLEMENTS, effectivePlan, toCsv, csvFileName, type Plan } from "@ares/engine";
import { supabase } from "./supabase";
import { listDeals, listLeads } from "./data";
import { nextStepText } from "@ares/engine/src/nextStep";

const LIVE = new Set(["active", "trialing", "past_due"]);

/** Who may export: Desk Pro and Custom (ENTITLEMENTS.csvExport), plus comped staff accounts. */
export async function canExportCsv(): Promise<boolean> {
  // the desk's plan, so a teammate on an Ultra desk can export too (migration 0047)
  const { data: dp, error: dpErr } = await supabase.rpc("my_desk_plan");
  if (!dpErr && dp) return !!(dp as { csv_export?: boolean }).csv_export;
  const { data: u } = await supabase.auth.getUser();
  const id = u.user?.id;
  if (!id) return false;
  const [{ data: p }, { data: b }] = await Promise.all([
    supabase.from("profiles").select("plan,comped").eq("id", id).maybeSingle(),
    supabase.from("billing_accounts").select("status").eq("user_id", id).maybeSingle(),
  ]);
  if (p?.comped) return true;
  const plan = effectivePlan({ plan: ((p?.plan as Plan) ?? "explore"), subscribed: LIVE.has(String(b?.status ?? "")) });
  return ENTITLEMENTS[plan]?.csvExport ?? false;
}

function download(name: string, csv: string) {
  if (Platform.OS !== "web" || typeof document === "undefined") throw new Error("CSV export works on the web at acqdesk.app.");
  // a byte-order mark so Excel opens the file as UTF-8
  const url = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Every lead (not dismissed), best first. Returns how many rows went into the file. */
export async function exportLeadsCsv(labels: Record<string, string>): Promise<number> {
  const rows = await listLeads();
  download(
    csvFileName("leads"),
    toCsv(rows, [
      { label: "Address", value: (l) => l.address },
      { label: "ZIP", value: (l) => l.zip },
      { label: "Market", value: (l) => (l.market === "on" ? "Land bank" : "Off-market") },
      { label: "Owner", value: (l) => l.owner },
      { label: "Owner mailing address", value: (l) => l.owner_mailing },
      { label: "Why", value: (l) => (l.signals ?? []).map((s) => labels[s] ?? s).join("; ") },
      { label: "Score", value: (l) => l.score },
      { label: "Max offer", value: (l) => l.max_offer },
      { label: "Fits your buy box", value: (l) => (l.fits_box ? "yes" : "no") },
      { label: "Valued on", value: (l) => (l.priced_at ? String(l.priced_at).slice(0, 10) : "") },
      { label: "Status", value: (l) => l.status },
    ]),
  );
  return rows.length;
}

/** Every deal in the pipeline, newest first. */
export async function exportDealsCsv(): Promise<number> {
  const rows = await listDeals();
  download(
    csvFileName("deals"),
    toCsv(rows, [
      { label: "Address", value: (d) => d.address },
      { label: "ZIP", value: (d) => d.zip },
      { label: "Stage", value: (d) => d.stage },
      { label: "Fixed-up value (low)", value: (d) => d.arv_low },
      { label: "Fixed-up value (high)", value: (d) => d.arv_high },
      { label: "Repairs", value: (d) => d.rehab },
      { label: "Max offer", value: (d) => d.max_offer },
      { label: "Offer price", value: (d) => d.offer_price },
      { label: "Contract price", value: (d) => d.contract_price },
      { label: "Assigned buyer", value: (d) => d.assigned_buyer },
      { label: "Assignment price", value: (d) => d.assignment_price },
      { label: "Next step", value: (d) => nextStepText(d.next_step) },
      { label: "Next step date", value: (d) => (d.next_step_at ? String(d.next_step_at).slice(0, 10) : "") },
      { label: "Sq ft", value: (d) => d.sqft },
      { label: "Year built", value: (d) => d.year_built },
      { label: "Added", value: (d) => String(d.created_at ?? "").slice(0, 10) },
      { label: "Updated", value: (d) => String(d.updated_at ?? "").slice(0, 10) },
    ]),
  );
  return rows.length;
}

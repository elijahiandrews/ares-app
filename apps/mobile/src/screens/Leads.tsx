import { cityLine } from "../format";
import LeadsMap, { HAS_LEADS_MAP } from "./LeadsMap";
import AgentTag from "../AgentTag";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { ago, listLeadsPage, money, runScout, setLeadStatus, shortDate, type Lead, type LeadFilter } from "../data";
import Table, { Cell } from "./web/Table";
import { mask, useScreenshotMode } from "../privacy";
import ExportButton from "./ExportButton";
import { exportLeadsCsv } from "../exportCsv";

export const SIGNAL_LABEL: Record<string, string> = {
  out_of_state: "Out-of-state owner",
  absentee: "Absentee owner",
  long_held: "Owned 15+ yrs",
  tax_foreclosure: "Tax foreclosure risk",
  blight: "Blight tickets",
  vacant: "Registered vacant",
  land_bank: "Land bank for sale",
  estate: "Estate / heirs",
  several_homes: "Mail for 2+ homes",
};

/** SCOUT: off-market leads from county records in your ZIPs, plus land bank houses on the market. */
export default function Leads() {
  const nav = useNav();
  const hide = useScreenshotMode();
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<LeadFilter>("all");
  const [total, setTotal] = useState(0);
  const [more, setMore] = useState(false);

  // Leads come from the server 100 at a time, best first, with the filter applied there.
  const load = useCallback(async () => {
    const r = await listLeadsPage(filter, 0).catch(() => ({ rows: [] as Lead[], total: 0 }));
    setLeads(r.rows);
    setTotal(r.total);
  }, [filter]);
  useEffect(() => {
    load();
  }, [load, nav.version]);

  async function showMore() {
    setMore(true);
    const r = await listLeadsPage(filter, leads?.length ?? 0).catch(() => null);
    setMore(false);
    if (!r) return;
    setLeads((old) => {
      const seen = new Set((old ?? []).map((l) => l.id));
      return [...(old ?? []), ...r.rows.filter((l) => !seen.has(l.id))];
    });
    setTotal(r.total);
  }

  async function setStatus(l: Lead, status: "new" | "saved" | "dismissed") {
    await setLeadStatus(l.id, status);
    const gone = status === "dismissed" || (filter === "saved" && status !== "saved");
    setLeads((old) => (gone ? (old ?? []).filter((x) => x.id !== l.id) : (old ?? []).map((x) => (x.id === l.id ? { ...x, status } : x))));
    if (gone) setTotal((t) => Math.max(0, t - 1));
  }

  async function scout() {
    setBusy(true);
    setMsg(null);
    const slow = setTimeout(() => setMsg("The county's records are slow right now. Scout is still working…"), 10000);
    const r = await runScout().catch(() => ({ found: 0, error: "Couldn't reach Acq.Desk. Check your connection and try again.", countyAsOf: null }));
    clearTimeout(slow);
    setBusy(false);
    const asOf = r.countyAsOf ? ` County records were slow, so some of this is from ${shortDate(r.countyAsOf)}.` : "";
    setMsg(r.error ?? (r.found ? `Scout found ${r.found} leads in ${nav.profile.markets.join(", ")}.${asOf}` : `No new leads in your ZIPs right now.${asOf} Try again tomorrow.`));
    load();
  }

  const shown = leads ?? [];
  const [view, setView] = useState<"table" | "map">("table");

  return (
    <View style={{ gap: 14 }}>
      {nav.wide ? (
        // the leads in one sentence, with Scout's button beside it (redesign, Dec 22)
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: 20, marginBottom: 6 }}>
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 520, minWidth: 0, gap: 10 }}>
            <AgentTag agent="scout" />
            <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 48, lineHeight: 52, fontWeight: "800", letterSpacing: -1.6 }}>
              {leads === null ? "Leads" : total === 0 ? "No leads yet." : `${total.toLocaleString("en-US")} ${total === 1 ? "lead" : "leads"}${filter === "all" ? "" : " here"}.`}
            </Text>
            <Text style={{ color: C.muted, fontSize: 16, lineHeight: 24, maxWidth: 760 }}>
              Scout reads the county records for your ZIPs ({nav.profile.markets.join(", ") || "set them in Settings"}): owners who live elsewhere, long-time owners, tax and blight trouble, vacant
              registrations, and land bank houses listed for sale. It scans every day on its own, and Analyst values the best leads as they come in.
            </Text>
          </View>
          <Pressable style={[ui.button, busy && { opacity: 0.7 }, { minWidth: 200 }]} onPress={scout} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>RUN SCOUT NOW</Text>}
          </Pressable>
        </View>
      ) : (
        <>
          <View style={ui.between}>
            <Text accessibilityRole="header" style={ui.h1}>Leads</Text>
            <AgentTag agent="scout" />
          </View>
          <Text style={ui.note}>
            Scout reads the county records for your ZIPs ({nav.profile.markets.join(", ") || "set them in Settings"}): owners who live elsewhere, long-time owners, tax and blight trouble, vacant
            registrations, and land bank houses listed for sale. It scans every day on its own, and Analyst values the best leads as they come in.
          </Text>
          <Pressable style={[ui.button, busy && { opacity: 0.7 }]} onPress={scout} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>RUN SCOUT NOW</Text>}
          </Pressable>
        </>
      )}
      {msg && <Text style={[ui.note, { color: msg.startsWith("Scout found") || msg.startsWith("No new") ? C.green : C.steel }]}>{msg}</Text>}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {(
          [
            ["all", "All"],
            ["off", "Off-market"],
            ["on", "Listed for sale"],
            ["fits", "Fit your box"],
            ["saved", "Saved"],
          ] as const
        ).map(([k, label]) => (
          <Pressable accessibilityRole="button" key={k} style={[ui.chip, filter === k && ui.chipOn]} onPress={() => setFilter(k)}>
            <Text style={ui.chipText}>{label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {leads === null && <ActivityIndicator color={C.gold} />}
      {leads && shown.length > 0 && (
        <Text style={ui.note}>
          Showing {shown.length.toLocaleString()} of {total.toLocaleString()} leads, best first.
        </Text>
      )}
      {leads && shown.length > 0 && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          {nav.wide && HAS_LEADS_MAP && (
            <View accessibilityRole="tablist" style={{ flexDirection: "row", backgroundColor: C.sunk, borderRadius: 999, padding: 4 }}>
              {(["table", "map"] as const).map((v) => (
                <Pressable key={v} onPress={() => setView(v)} accessibilityRole="tab" accessibilityState={{ selected: view === v }} style={{ height: 36, paddingHorizontal: 18, borderRadius: 18, justifyContent: "center", backgroundColor: view === v ? C.card : "transparent", borderWidth: 1, borderColor: view === v ? C.line : "transparent" }}>
                  <Text style={{ color: view === v ? C.ink : C.muted, fontSize: 14, fontWeight: "600" }}>{v === "table" ? "Table" : "Map"}</Text>
                </Pressable>
              ))}
            </View>
          )}
          <ExportButton what="leads" run={() => exportLeadsCsv(SIGNAL_LABEL)} />
        </View>
      )}
      {nav.wide && HAS_LEADS_MAP && view === "map" && leads && shown.length > 0 && (
        <LeadsMap leads={shown} onPick={(l) => nav.go({ tab: "search", address: l.zip ? `${l.address}, ${l.zip}` : l.address })} />
      )}
      {leads && shown.length === 0 && <Text style={ui.note}>No leads yet. Tap RUN SCOUT NOW.</Text>}

      {nav.wide && leads && shown.length > 0 && view === "table" && (
        <Table
          rows={shown}
          rowKey={(l) => l.id}
          initialSort={{ key: "score", dir: -1 }}
          columns={[
            { key: "address", label: "Address", flex: 1.6, sort: (l) => l.address, render: (l) => <Cell strong>{l.address}</Cell> },
            { key: "zip", label: "ZIP", flex: 0.6, sort: (l) => l.zip, render: (l) => <Cell>{l.zip}</Cell> },
            { key: "market", label: "Market", flex: 0.9, sort: (l) => l.market, render: (l) => <Cell color={l.market === "on" ? C.green : C.gold}>{l.market === "on" ? "Land bank" : "Off-market"}</Cell> },
            { key: "owner", label: "Owner", flex: 1.6, sort: (l) => l.owner, render: (l) => <Cell>{mask(hide, l.owner) ?? "—"}</Cell> },
            { key: "mail", label: "Mails to", flex: 1.8, render: (l) => <Cell>{mask(hide, l.owner_mailing) ?? "—"}</Cell> },
            { key: "signals", label: "Why", flex: 2.2, render: (l) => <Cell>{l.signals.map((s) => SIGNAL_LABEL[s] ?? s).join(" · ")}</Cell> },
            { key: "score", label: "Score", flex: 0.6, align: "right", sort: (l) => l.score, render: (l) => <Cell strong color={C.hot}>{l.score}</Cell> },
            {
              key: "offer",
              label: "Max offer",
              flex: 1,
              align: "right",
              sort: (l) => l.max_offer ?? -1,
              render: (l) => <Cell strong={!!l.fits_box} color={l.fits_box ? C.green : undefined}>{l.max_offer != null ? money(l.max_offer) : l.priced_at ? "—" : "Pricing…"}</Cell>,
            },
            {
              key: "act",
              label: "",
              flex: 1.6,
              align: "right",
              render: (l) => (
                <View style={[ui.row, { gap: 6 }]}>
                  <Pressable accessibilityRole="button" style={[ui.button, { paddingHorizontal: 10, paddingVertical: 6 }]} onPress={() => nav.go({ tab: "search", address: l.zip ? `${l.address}, ${l.zip}` : l.address })}>
                    <Text style={[ui.buttonText, { fontSize: 11 }]}>ANALYZE</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button"
                    style={[ui.ghost, { paddingHorizontal: 10, paddingVertical: 6 }]}
                    onPress={() => setStatus(l, "dismissed")}
                  >
                    <Text style={[ui.ghostText, { fontSize: 11 }]}>HIDE</Text>
                  </Pressable>
                </View>
              ),
            },
          ]}
        />
      )}

      <View style={{ flexDirection: "column", gap: 10, display: nav.wide ? "none" : "flex" }}>
        {shown.map((l) => (
          <View key={l.id} style={ui.card}>
            <View style={ui.between}>
              <Text style={[ui.chipText, { color: l.market === "on" ? C.green : C.gold }]}>{l.market === "on" ? l.list_price ? `LISTED ${money(l.list_price)}` : "LISTED FOR SALE" : "OFF-MARKET"}</Text>
              <Text style={ui.note}>
                lead score {l.score} · {ago(l.found_at)}
              </Text>
            </View>
            <Text style={{ color: C.ink, fontSize: 18, fontWeight: "800" }}>{l.address}</Text>
            <Text style={ui.note}>
              {cityLine(l.zip)}
              {l.owner && !hide ? ` · owner ${l.owner}` : ""}
              {l.owner_mailing && !hide ? ` · mails to ${l.owner_mailing}` : ""}
            </Text>
            {l.max_offer != null && (
              <Text style={[ui.note, { color: l.fits_box ? C.green : C.steel, fontWeight: "700" }]}>
                Analyst: fixed-up {money(l.arv_low)}–{money(l.arv_high)} · max offer {money(l.max_offer)}
                {l.fits_box ? " · fits your buy box" : ""}
                {l.buyers_nearby ? ` · ${l.buyers_nearby} cash buyer${l.buyers_nearby === 1 ? "" : "s"} nearby` : ""}
              </Text>
            )}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
              {l.signals.map((s) => (
                <View key={s} style={ui.chip}>
                  <Text style={[ui.chipText, { fontSize: 11 }]}>{SIGNAL_LABEL[s] ?? s}</Text>
                </View>
              ))}
            </View>
            <View style={[ui.row, { marginTop: 8 }]}>
              <Pressable accessibilityRole="button" style={[ui.button, ui.small, { flex: 2 }]} onPress={() => nav.go({ tab: "search", address: l.zip ? `${l.address}, ${l.zip}` : l.address })}>
                <Text style={ui.buttonText}>ANALYZE</Text>
              </Pressable>
              <Pressable accessibilityRole="button"
                style={[ui.ghost, ui.small, { flex: 1 }]}
                onPress={() => setStatus(l, l.status === "saved" ? "new" : "saved")}
              >
                <Text style={ui.ghostText}>{l.status === "saved" ? "SAVED" : "SAVE"}</Text>
              </Pressable>
              <Pressable accessibilityRole="button"
                style={[ui.ghost, ui.small, { flex: 1 }]}
                onPress={() => setStatus(l, "dismissed")}
              >
                <Text style={ui.ghostText}>HIDE</Text>
              </Pressable>
            </View>
          </View>
        ))}
      </View>

      {leads && shown.length < total && (
        <Pressable style={[ui.ghost, more && { opacity: 0.7 }]} onPress={showMore} disabled={more} accessibilityRole="button">
          {more ? <ActivityIndicator color={C.gold} /> : <Text style={ui.ghostText}>SHOW {Math.min(100, total - shown.length)} MORE</Text>}
        </Pressable>
      )}
    </View>
  );
}

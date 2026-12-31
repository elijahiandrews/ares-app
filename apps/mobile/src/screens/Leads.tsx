import { cityLine } from "../format";
import AgentMark from "../AgentMark";
import LeadsMap, { HAS_LEADS_MAP } from "./LeadsMap";
import { PageHeader, Segmented } from "../PageHeader";
import AgentTag from "../AgentTag";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { ago, leadFilterCounts, listLeadsPage, money, runScout, setLeadStatus, shortDate, type Lead, type LeadFilter, type LeadSort } from "../data";
import Table, { Cell } from "./web/Table";
import { mask, useScreenshotMode } from "../privacy";
import ExportButton from "./ExportButton";
import Letters from "./Letters";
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
  // the homebuyer version calls these homes, and the buy box is a budget (engine appMode.ts)
  const home = nav.app.mode === "homebuyer";
  const title = (fits: number) => (home ? `${fits.toLocaleString("en-US")} ${fits === 1 ? "home fits" : "homes fit"} your budget.` : `${fits.toLocaleString("en-US")} ${fits === 1 ? "owner fits" : "owners fit"} your box.`);
  const thing = (n: number) => (home ? (n === 1 ? "home" : "homes") : n === 1 ? "owner" : "owners");
  const none = home ? "No homes yet." : "No leads yet.";
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<LeadFilter>("all");
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Record<LeadFilter, number> | null>(null);
  useEffect(() => {
    leadFilterCounts().then(setCounts).catch(() => null);
  }, [nav.version, total]);
  const [more, setMore] = useState(false);

  // Leads come from the server 100 at a time, best first, with the filter applied there.
  const [sort, setSort] = useState<LeadSort | null>(null);
  const load = useCallback(async () => {
    const r = await listLeadsPage(filter, 0, 100, sort).catch(() => ({ rows: [] as Lead[], total: 0 }));
    setLeads(r.rows);
    setTotal(r.total);
  }, [filter, sort]);
  useEffect(() => {
    load();
  }, [load, nav.version]);

  async function showMore() {
    setMore(true);
    const r = await listLeadsPage(filter, leads?.length ?? 0, 100, sort).catch(() => null);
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
    const r = await runScout().catch(() => ({ found: 0, error: "Couldn't reach AcqDesk. Check your connection and try again.", countyAsOf: null }));
    clearTimeout(slow);
    setBusy(false);
    const asOf = r.countyAsOf ? ` County records were slow, so some of this is from ${shortDate(r.countyAsOf)}.` : "";
    setMsg(r.error ?? (r.found ? `Scout found ${r.found} ${home ? "homes" : "leads"} in ${nav.profile.markets.join(", ")}.${asOf}` : `No new ${home ? "homes" : "leads"} in your ZIPs right now.${asOf} Try again tomorrow.`));
    load();
  }

  const shown = leads ?? [];
  const [view, setView] = useState<"table" | "map">("table");

  return (
    <View style={{ gap: 14 }}>
      {nav.wide ? (
        // the leads in one sentence, with Scout's button beside it (redesign, Dec 22)
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: 20, marginBottom: 6 }}>
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 520, minWidth: 0, gap: 12 }}>
            <Text style={{ color: C.gold, fontSize: 13, fontWeight: "600" }}>{home ? "Find homes" : "Leads"}</Text>
            <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 56, lineHeight: 58, fontWeight: "800", letterSpacing: -2 }}>
              {counts === null ? (home ? "Find homes" : "Leads") : counts.all === 0 ? none : title(counts.fits)}
            </Text>
            <Text style={{ color: C.muted, fontSize: 18, lineHeight: 26 }}>
              {counts && counts.all > 0
                ? `Scout found ${counts.all.toLocaleString("en-US")} ${thing(counts.all)} in your ${nav.profile.markets.length === 1 ? "ZIP" : `${nav.profile.markets.length} ZIPs`}${home ? ", from public records. Most aren't listed for sale." : ". Best first."}`
                : `Scout reads the county records for your ZIPs (${nav.profile.markets.join(", ") || "set them in Settings"}) every day.`}
            </Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <AgentTag agent="scout" />
            <Pressable style={[ui.button, busy && { opacity: 0.7 }, { paddingHorizontal: 24 }]} onPress={scout} disabled={busy} accessibilityRole="button">
              {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Run Scout now</Text>}
            </Pressable>
          </View>
        </View>
      ) : (
        <>
          <PageHeader
            above={home ? "Find homes" : "Leads"}
            title={counts === null ? (home ? "Find homes" : "Leads") : counts.all === 0 ? none : title(counts.fits)}
            sub={
              counts && counts.all > 0
                ? `Scout found ${counts.all.toLocaleString("en-US")} ${thing(counts.all)} in your ${nav.profile.markets.length === 1 ? "ZIP" : `${nav.profile.markets.length} ZIPs`}.`
                : `Scout reads the county records for your ZIPs (${nav.profile.markets.join(", ") || "set them in Settings"}) every day.`
            }
          />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <AgentMark agent="scout" size={40} />
            <Pressable style={[ui.button, { flex: 1 }, busy && { opacity: 0.7 }]} onPress={scout} disabled={busy} accessibilityRole="button">
              {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Run Scout now</Text>}
            </Pressable>
          </View>
        </>
      )}
      {msg && <Text style={[ui.note, { color: msg.startsWith("Scout found") || msg.startsWith("No new") ? C.green : C.steel }]}>{msg}</Text>}

      <Letters />

      {nav.wide ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {(
              [
                ["all", "All"],
                ["fits", home ? "In your budget" : "Fit your box"],
                ["off", "Off-market"],
                ["on", "Listed for sale"],
                ["saved", "Saved"],
              ] as const
            ).map(([k, label]) => (
              <Pressable accessibilityRole="button" accessibilityState={{ selected: filter === k }} key={k} style={[ui.chip, filter === k && ui.chipOn]} onPress={() => setFilter(k)}>
                <Text style={[ui.chipText, filter === k && ui.chipOnText]}>
                  {label}
                  {counts ? <Text style={{ fontWeight: "400", opacity: 0.75 }}> {counts[k].toLocaleString("en-US")}</Text> : null}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            {nav.app.tools.csv && leads && shown.length > 0 && <ExportButton what="leads" run={() => exportLeadsCsv(SIGNAL_LABEL)} />}
            {HAS_LEADS_MAP && <Segmented options={[["table", "Table"], ["map", "Map"]] as const} value={view} onChange={setView} />}
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {(
            [
              ["all", "All"],
              ["fits", home ? "In your budget" : "Fit your box"],
              ["off", "Off-market"],
              ["on", "Listed"],
              ["saved", "Saved"],
            ] as const
          ).map(([k, label]) => (
            <Pressable accessibilityRole="button" accessibilityState={{ selected: filter === k }} key={k} style={[ui.chip, filter === k && ui.chipOn]} onPress={() => setFilter(k)}>
              <Text style={[ui.chipText, filter === k && ui.chipOnText]}>
                {label}
                {counts ? <Text style={{ fontWeight: "400", opacity: 0.75 }}> {counts[k].toLocaleString("en-US")}</Text> : null}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      {leads === null && <ActivityIndicator color={C.gold} />}
      {!nav.wide && nav.app.tools.csv && leads && shown.length > 0 && <ExportButton what="leads" run={() => exportLeadsCsv(SIGNAL_LABEL)} />}
      {nav.wide && HAS_LEADS_MAP && view === "map" && leads && shown.length > 0 && (
        <LeadsMap leads={shown} onPick={(l) => nav.go({ tab: "search", address: l.zip ? `${l.address}, ${l.zip}` : l.address })} />
      )}
      {leads && shown.length === 0 && <Text style={ui.note}>{none} Tap Run Scout now.</Text>}

      {nav.wide && leads && shown.length > 0 && view === "table" && (
        <Table
          rows={shown}
          rowKey={(l) => l.id}
          initialSort={{ key: "score", dir: -1 }}
          onSort={(s) => setSort({ by: s.key === "offer" ? "max_offer" : (s.key as LeadSort["by"]), dir: s.dir })}
          columns={[
            {
              key: "address", label: "House", flex: 1.8, sort: (l) => l.address,
              render: (l) => (
                <View style={{ gap: 2 }}>
                  <Cell strong>{l.address}</Cell>
                  <Text style={{ color: C.muted, fontSize: 12 }} numberOfLines={1}>{[l.zip, l.market === "on" ? (l.list_price ? `Listed ${money(l.list_price)}` : "Land bank") : "Off-market"].filter(Boolean).join(" · ")}</Text>
                </View>
              ),
            },
            {
              key: "owner", label: "Owner", flex: 1.7, sort: (l) => l.owner,
              render: (l) => (
                <View style={{ gap: 2, maxWidth: "100%" }}>
                  <Cell>{mask(hide, l.owner) ?? "—"}</Cell>
                  {!!l.owner_mailing && <Text style={{ color: C.muted, fontSize: 12 }} numberOfLines={1}>Mails to {mask(hide, l.owner_mailing)}</Text>}
                </View>
              ),
            },
            { key: "signals", label: "Why Scout picked it", flex: 2.2, render: (l) => <Cell>{l.signals.map((s) => SIGNAL_LABEL[s] ?? s).join(" · ")}</Cell> },
            { key: "score", label: "Score", flex: 0.6, align: "right", sort: (l) => l.score, render: (l) => <Cell strong color={C.gold}>{l.score}</Cell> },
            {
              key: "offer", label: home ? "Offer up to" : "Max offer", flex: 1.1, align: "right", sort: (l) => l.max_offer ?? -1,
              render: (l) => (
                <View style={{ gap: 2, alignItems: "flex-end" }}>
                  <Cell strong={l.max_offer != null} color={l.fits_box ? C.green : l.max_offer != null ? undefined : C.muted}>{l.max_offer != null ? (l.fits_box && l.max_offer <= 0 ? "See it first" : money(l.max_offer)) : l.priced_at ? "—" : "Valuing"}</Cell>
                  {!!l.fits_box && <Text style={{ color: C.green, fontSize: 12 }}>{home ? "In your budget" : "Fits your box"}</Text>}
                </View>
              ),
            },
            {
              key: "act", label: "", flex: 1.5, align: "right",
              render: (l) => (
                <View style={[ui.row, { gap: 6 }]}>
                  <Pressable accessibilityRole="button" style={[ui.button, { paddingHorizontal: 16, paddingVertical: 9 }]} onPress={() => nav.go({ tab: "search", address: l.zip ? `${l.address}, ${l.zip}` : l.address })}>
                    <Text style={[ui.buttonText, { fontSize: 13 }]}>{home ? "Check it" : "Analyze"}</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" style={[ui.ghost, { paddingHorizontal: 14, paddingVertical: 8, backgroundColor: C.card }]} onPress={() => setStatus(l, "dismissed")}>
                    <Text style={[ui.ghostText, { fontSize: 13 }]}>Hide</Text>
                  </Pressable>
                </View>
              ),
            },
          ]}
        />
      )}

      <View style={{ flexDirection: "column", gap: 10, display: nav.wide ? "none" : "flex" }}>
        {shown.map((l) => (
          <View key={l.id} style={[ui.card, { gap: 6 }]}>
            <View style={[ui.between, { alignItems: "flex-start", gap: 10 }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: C.ink, fontSize: 16, fontWeight: "700" }}>{l.address}</Text>
                <Text style={{ color: C.muted, fontSize: 13 }}>
                  {[l.zip, l.market === "on" ? (l.list_price ? `Listed ${money(l.list_price)}` : "Listed for sale") : "Off-market", l.owner && !hide ? l.owner : null].filter(Boolean).join(" · ")}
                </Text>
              </View>
              {l.max_offer != null && (
                <View style={{ alignItems: "flex-end" }}>
                  <Text style={{ color: l.fits_box ? C.gold : C.ink, fontSize: 18, fontWeight: "800", letterSpacing: -0.4 }}>{l.fits_box && l.max_offer <= 0 ? "See it first" : money(l.max_offer)}</Text>
                  <Text style={{ color: l.fits_box ? C.gold : C.muted, fontSize: 12 }}>{l.fits_box ? (home ? "In your budget" : "Fits your box") : home ? "Offer up to" : "Max offer"}</Text>
                </View>
              )}
            </View>
            {l.signals.length > 0 && <Text style={{ color: C.ink, fontSize: 14 }}>{l.signals.map((x) => SIGNAL_LABEL[x] ?? x).join(" · ")}</Text>}
            <Text style={{ color: C.muted, fontSize: 12 }}>
              {home ? "Score" : "Lead score"} {l.score} · found {ago(l.found_at)}
              {l.buyers_nearby && !home ? ` · ${l.buyers_nearby} cash buyer${l.buyers_nearby === 1 ? "" : "s"} nearby` : ""}
              {l.owner_mailing && !hide ? ` · mails to ${l.owner_mailing}` : ""}
            </Text>
            <View style={[ui.row, { marginTop: 8 }]}>
              <Pressable accessibilityRole="button" style={[ui.button, ui.small, { flex: 2 }]} onPress={() => nav.go({ tab: "search", address: l.zip ? `${l.address}, ${l.zip}` : l.address })}>
                <Text style={ui.buttonText}>{home ? "Check it" : "Analyze"}</Text>
              </Pressable>
              <Pressable accessibilityRole="button"
                style={[ui.ghost, ui.small, { flex: 1 }]}
                onPress={() => setStatus(l, l.status === "saved" ? "new" : "saved")}
              >
                <Text style={ui.ghostText}>{l.status === "saved" ? "Saved" : "Save"}</Text>
              </Pressable>
              <Pressable accessibilityRole="button"
                style={[ui.ghost, ui.small, { flex: 1 }]}
                onPress={() => setStatus(l, "dismissed")}
              >
                <Text style={ui.ghostText}>Hide</Text>
              </Pressable>
            </View>
          </View>
        ))}
      </View>

      {leads && shown.length < total && (
        <Pressable style={[ui.ghost, nav.wide && { alignSelf: "center", paddingHorizontal: 28 }, more && { opacity: 0.7 }]} onPress={showMore} disabled={more} accessibilityRole="button">
          {more ? <ActivityIndicator color={C.gold} /> : <Text style={ui.ghostText}>Show {Math.min(100, total - shown.length)} more</Text>}
        </Pressable>
      )}
    </View>
  );
}

import { cityLine } from "../format";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { ago, listLeads, money, runScout, setLeadStatus, shortDate, type Lead } from "../data";
import Table, { Cell } from "./web/Table";

const SIGNAL_LABEL: Record<string, string> = {
  out_of_state: "Out-of-state owner",
  absentee: "Absentee owner",
  long_held: "Owned 15+ yrs",
  tax_foreclosure: "Tax foreclosure risk",
  blight: "Blight tickets",
  vacant: "Registered vacant",
  land_bank: "Land bank for sale",
  estate: "Estate / heirs",
};

/** SCOUT: off-market leads from county records in your ZIPs, plus land bank houses on the market. */
export default function Leads() {
  const nav = useNav();
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "off" | "on" | "saved">("all");

  const load = useCallback(async () => setLeads(await listLeads().catch(() => [])), []);
  useEffect(() => {
    load();
  }, [load, nav.version]);

  async function scout() {
    setBusy(true);
    setMsg(null);
    const slow = setTimeout(() => setMsg("Detroit's county records are slow right now. Scout is still working…"), 10000);
    const r = await runScout().catch(() => ({ found: 0, error: "Couldn't reach Acq. Desk AI. Check your connection and try again.", countyAsOf: null }));
    clearTimeout(slow);
    setBusy(false);
    const asOf = r.countyAsOf ? ` County records were slow, so some of this is from ${shortDate(r.countyAsOf)}.` : "";
    setMsg(r.error ?? (r.found ? `Scout found ${r.found} leads in ${nav.profile.markets.join(", ")}.${asOf}` : `No new leads in your ZIPs right now.${asOf} Try again tomorrow.`));
    load();
  }

  const shown = (leads ?? []).filter((l) => (filter === "all" ? true : filter === "saved" ? l.status === "saved" : l.market === filter));

  return (
    <View style={{ gap: 14 }}>
      <View style={ui.between}>
        <Text style={ui.h1}>Leads</Text>
        <Text style={ui.agent}>SCOUT</Text>
      </View>
      <Text style={ui.note}>
        Scout reads Detroit's county records for your ZIPs ({nav.profile.markets.join(", ") || "set them in Settings"}): owners who live elsewhere, long-time owners, tax and blight trouble, vacant
        registrations, and land bank houses listed for sale. It scans every day on its own, and Analyst values the best leads as they come in.
      </Text>
      <Pressable style={[ui.button, busy && { opacity: 0.7 }]} onPress={scout} disabled={busy} accessibilityRole="button">
        {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>RUN SCOUT NOW</Text>}
      </Pressable>
      {msg && <Text style={[ui.note, { color: msg.startsWith("Scout found") || msg.startsWith("No new") ? C.green : C.steel }]}>{msg}</Text>}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {(
          [
            ["all", "All"],
            ["off", "Off-market"],
            ["on", "Listed for sale"],
            ["saved", "Saved"],
          ] as const
        ).map(([k, label]) => (
          <Pressable key={k} style={[ui.chip, filter === k && ui.chipOn]} onPress={() => setFilter(k)}>
            <Text style={ui.chipText}>{label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {leads === null && <ActivityIndicator color={C.gold} />}
      {leads && shown.length === 0 && <Text style={ui.note}>No leads yet. Tap RUN SCOUT NOW.</Text>}

      {nav.wide && leads && shown.length > 0 && (
        <Table
          rows={shown}
          rowKey={(l) => l.id}
          initialSort={{ key: "score", dir: -1 }}
          columns={[
            { key: "address", label: "Address", flex: 1.6, sort: (l) => l.address, render: (l) => <Cell strong>{l.address}</Cell> },
            { key: "zip", label: "ZIP", flex: 0.6, sort: (l) => l.zip, render: (l) => <Cell>{l.zip}</Cell> },
            { key: "market", label: "Market", flex: 0.9, sort: (l) => l.market, render: (l) => <Cell color={l.market === "on" ? C.green : C.gold}>{l.market === "on" ? "Land bank" : "Off-market"}</Cell> },
            { key: "owner", label: "Owner", flex: 1.6, sort: (l) => l.owner, render: (l) => <Cell>{l.owner ?? "—"}</Cell> },
            { key: "mail", label: "Mails to", flex: 1.8, render: (l) => <Cell>{l.owner_mailing ?? "—"}</Cell> },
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
                  <Pressable style={[ui.button, { paddingHorizontal: 10, paddingVertical: 6 }]} onPress={() => nav.go({ tab: "search", address: l.address })}>
                    <Text style={[ui.buttonText, { fontSize: 11 }]}>ANALYZE</Text>
                  </Pressable>
                  <Pressable
                    style={[ui.ghost, { paddingHorizontal: 10, paddingVertical: 6 }]}
                    onPress={async () => {
                      await setLeadStatus(l.id, "dismissed");
                      load();
                    }}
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
              {l.owner ? ` · owner ${l.owner}` : ""}
              {l.owner_mailing ? ` · mails to ${l.owner_mailing}` : ""}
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
              <Pressable style={[ui.button, ui.small, { flex: 2 }]} onPress={() => nav.go({ tab: "search", address: l.address })}>
                <Text style={ui.buttonText}>ANALYZE</Text>
              </Pressable>
              <Pressable
                style={[ui.ghost, ui.small, { flex: 1 }]}
                onPress={async () => {
                  await setLeadStatus(l.id, l.status === "saved" ? "new" : "saved");
                  load();
                }}
              >
                <Text style={ui.ghostText}>{l.status === "saved" ? "SAVED" : "SAVE"}</Text>
              </Pressable>
              <Pressable
                style={[ui.ghost, ui.small, { flex: 1 }]}
                onPress={async () => {
                  await setLeadStatus(l.id, "dismissed");
                  load();
                }}
              >
                <Text style={ui.ghostText}>HIDE</Text>
              </Pressable>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

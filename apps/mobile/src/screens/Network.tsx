import { nicePhone } from "../format";
import AgentTag from "../AgentTag";
import { Initials, PageHeader, Segmented } from "../PageHeader";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Switch, Text, TextInput, View } from "react-native";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { ago, deleteNetworkContact, isBuyer, listNetwork, modeOf, money, saveNetworkContact, type NetworkContact } from "../data";
import Table, { Cell } from "./web/Table";
import FindBuyers from "./FindBuyers";

interface Form {
  id?: string;
  name: string;
  phone: string;
  email: string;
  notes: string;
  doNotContact: boolean;
  optedIn: boolean;
  /** Wholesaler mode: on the buyer list, with what they buy. */
  buyer: boolean;
  zips: string;
  maxPrice: string;
}
const empty: Form = { name: "", phone: "", email: "", notes: "", doNotContact: false, optedIn: false, buyer: false, zips: "", maxPrice: "" };

/**
 * CONTACTS: the people on your deals (sellers, title, attorneys, lenders, inspectors). In wholesaler mode it is also
 * the buyer list: cash buyers with the ZIPs they buy in and their max price, who get deal texts once they agreed to texts.
 */
const toForm = (c: NetworkContact): Form => ({
  id: c.id,
  name: c.name,
  phone: c.phone ?? "",
  email: c.email ?? "",
  notes: c.notes ?? "",
  doNotContact: c.do_not_contact,
  optedIn: c.opted_in,
  buyer: isBuyer(c),
  zips: c.zips.join(", "),
  maxPrice: c.max_price ? String(c.max_price) : "",
});

export default function Network() {
  const nav = useNav();
  const [list, setList] = useState<NetworkContact[] | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [paste, setPaste] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState(nav.route.find ?? "");
  const wholesale = modeOf(nav.profile) === "wholesaler";
  const [only, setOnly] = useState<"all" | "buyers" | "others">("all");
  const [view, setView] = useState<"mine" | "find">("mine");

  const load = useCallback(async () => setList(await listNetwork().catch(() => [])), []);
  useEffect(() => {
    load();
  }, [load, nav.version]);

  async function save() {
    if (!form) return;
    setErr(null);
    if (!form.name.trim()) return setErr("Add a name.");
    if (!form.phone.trim() && !form.email.trim()) return setErr("Add a phone or an email.");
    try {
      await saveNetworkContact({
        id: form.id,
        name: form.name.trim(),
        phone: form.phone.replace(/[^\d+]/g, "") || null,
        email: form.email.trim() || null,
        notes: form.notes.trim() || null,
        do_not_contact: form.doNotContact,
        opted_in: form.optedIn && !form.doNotContact,
        strategy: form.buyer ? "buyer" : null,
        zips: form.buyer ? form.zips.split(/[,\s]+/).filter((z) => /^\d{5}$/.test(z)) : [],
        max_price: form.buyer ? parseInt(form.maxPrice.replace(/[^\d]/g, ""), 10) || null : null,
      });
      setForm(null);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't save.");
    }
  }

  async function importPaste() {
    if (!paste) return;
    const rows = paste
      .split("\n")
      .map((l) => l.split(",").map((x) => x.trim()))
      .filter((p) => p[0]);
    let n = 0;
    for (const [name, ...rest] of rows) {
      const email = rest.find((x) => /@/.test(x)) ?? null;
      const phone = rest.find((x) => /\d{7,}/.test(x.replace(/[^\d]/g, ""))) ?? null;
      if (!email && !phone) continue;
      await saveNetworkContact({ name, email, phone: phone?.replace(/[^\d+]/g, "") ?? null, source: "imported", strategy: wholesale && (only === "buyers" || /^#buyers/i.test(paste.trim())) ? "buyer" : null }).catch(() => {});
      n++;
    }
    setPaste(null);
    setErr(n ? null : "No rows had a phone or email.");
    load();
  }

  const shown = (list ?? [])
    .filter((c) => !q || `${c.name} ${c.notes ?? ""}`.toLowerCase().includes(q.toLowerCase()))
    .filter((c) => !wholesale || only === "all" || (only === "buyers") === isBuyer(c));
  const buyerCount = (list ?? []).filter(isBuyer).length;
  const about = wholesale
    ? "Your cash buyers and what they buy, plus the people on your deals. Deal texts go only to buyers who agreed to your texts; a STOP reply turns texts off on its own."
    : nav.app.mode === "homebuyer" ? "Everyone helping you buy: sellers, title companies, attorneys, lenders and inspectors." : "The people on your deals: sellers, title companies, attorneys, lenders and inspectors. Text only people who said yes; a STOP reply turns texts off on its own.";

  const formCard = form ? (
        <View style={[ui.card, { gap: 8 }, nav.wide && { maxWidth: 640 }]}>
          <Text style={ui.label}>{form.id ? "Edit contact" : "New contact"}</Text>
          <TextInput accessibilityLabel="Name or company" style={ui.input} placeholder="Name or company" placeholderTextColor={C.muted} value={form.name} onChangeText={(t) => setForm({ ...form, name: t })} />
          <TextInput accessibilityLabel="Phone" style={ui.input} placeholder="Phone" placeholderTextColor={C.muted} keyboardType="phone-pad" value={form.phone} onChangeText={(t) => setForm({ ...form, phone: t })} />
          <TextInput accessibilityLabel="Email" style={ui.input} placeholder="Email" placeholderTextColor={C.muted} keyboardType="email-address" autoCapitalize="none" value={form.email} onChangeText={(t) => setForm({ ...form, email: t })} />
          <TextInput accessibilityLabel={form.buyer ? "Notes (what they like, how fast they close)" : "Who they are (e.g. seller on 123 Main, title at ABC Title)"} style={ui.input} placeholder={form.buyer ? "Notes (what they like, how fast they close)" : "Who they are (e.g. seller on 123 Main, title at ABC Title)"} placeholderTextColor={C.muted} value={form.notes} onChangeText={(t) => setForm({ ...form, notes: t })} />
          {wholesale && (
            <View style={ui.between}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text style={ui.body}>Cash buyer</Text>
                <Text style={ui.note}>On your buyer list: Matchmaker picks them for deals in their ZIPs and price.</Text>
              </View>
              <Switch value={form.buyer} onValueChange={(v) => setForm({ ...form, buyer: v })} trackColor={{ true: C.gold, false: C.line }} />
            </View>
          )}
          {wholesale && form.buyer && (
            <>
              <TextInput accessibilityLabel="ZIPs they buy in" style={ui.input} placeholder="ZIPs they buy in (blank = any)" placeholderTextColor={C.muted} value={form.zips} onChangeText={(t) => setForm({ ...form, zips: t })} />
              <TextInput accessibilityLabel="Most they'll pay" style={ui.input} placeholder="Most they'll pay (blank = any)" placeholderTextColor={C.muted} keyboardType="number-pad" value={form.maxPrice} onChangeText={(t) => setForm({ ...form, maxPrice: t })} />
            </>
          )}
          <View style={ui.between}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={ui.body}>Agreed to get texts from you</Text>
              <Text style={ui.note}>Turn this on only after they said yes. A STOP reply turns it off on its own.</Text>
            </View>
            <Switch value={form.optedIn && !form.doNotContact} disabled={form.doNotContact} onValueChange={(v) => setForm({ ...form, optedIn: v })} trackColor={{ true: C.gold, false: C.line }} />
          </View>
          <View style={ui.between}>
            <Text style={ui.body}>Asked not to be contacted</Text>
            <Switch value={form.doNotContact} onValueChange={(v) => setForm({ ...form, doNotContact: v })} trackColor={{ true: C.gold, false: C.line }} />
          </View>
          {err && <Text style={ui.error}>{err}</Text>}
          <View style={ui.row}>
            <Pressable accessibilityRole="button" style={[ui.button, { flex: 2 }]} onPress={save}>
              <Text style={ui.buttonText}>Save</Text>
            </Pressable>
            <Pressable accessibilityRole="button" style={[ui.ghost, { flex: 1 }]} onPress={() => setForm(null)}>
              <Text style={ui.ghostText}>Cancel</Text>
            </Pressable>
          </View>
          {form.id && (
            <Pressable accessibilityRole="button"
              onPress={async () => {
                await deleteNetworkContact(form.id!);
                setForm(null);
                load();
              }}
            >
              <Text style={[ui.note, { color: C.red, textAlign: "center" }]}>Remove this contact</Text>
            </Pressable>
          )}
        </View>
  ) : null;
  const pasteCard = paste !== null ? (
        <View style={[ui.card, { gap: 8 }]}>
          <Text style={ui.label}>{wholesale ? "Paste your buyers or contacts" : "Paste your contacts"}</Text>
          <Text style={ui.note}>
            One per line: name, phone or email. Works with a list copied from a spreadsheet.
            {wholesale ? " On the Buyers filter (or with a first line that says #buyers), everyone goes on your buyer list." : ""}
          </Text>
          <TextInput accessibilityLabel="Contacts to import, one per line" style={[ui.input, { minHeight: 120, textAlignVertical: "top" }]} multiline value={paste} onChangeText={setPaste} placeholder={"Sample Title Co, closings@example.com\nSample Seller, 313-555-0100"} placeholderTextColor={C.muted} />
          <View style={ui.row}>
            <Pressable accessibilityRole="button" style={[ui.button, { flex: 2 }]} onPress={importPaste}>
              <Text style={ui.buttonText}>Import</Text>
            </Pressable>
            <Pressable accessibilityRole="button" style={[ui.ghost, { flex: 1 }]} onPress={() => setPaste(null)}>
              <Text style={ui.ghostText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
  ) : null;

  if (nav.wide) {
    // the wide layout, to the redesign's mockup: the count as the headline, counted filters with search, one table, Find buyers under it
    const others = (list?.length ?? 0) - buyerCount;
    const badge = (c: NetworkContact) => {
      const [text, color] = c.do_not_contact ? ["DO NOT CONTACT", C.red] : c.opted_in ? ["TEXTS OK", C.green] : ["NO TEXT OK", C.muted];
      return (
        <View style={{ alignSelf: "flex-start", paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1, borderColor: color }}>
          <Text style={{ color, fontSize: 11, fontWeight: "700", letterSpacing: 0.6 }}>{text}</Text>
        </View>
      );
    };
    return (
      <View style={{ gap: 24 }}>
        <PageHeader
          above={wholesale ? "Buyers and contacts" : "Contacts"}
          title={list === null ? "Contacts." : list.length === 0 ? nav.app.mode === "homebuyer" ? "No contacts yet." : "No one on your desk yet." : `${list.length.toLocaleString("en-US")} ${list.length === 1 ? "person" : "people"} ${nav.app.mode === "homebuyer" ? "on your list" : "on your desk"}.`}
          sub={wholesale ? `${buyerCount.toLocaleString("en-US")} cash ${buyerCount === 1 ? "buyer" : "buyers"}. Matchmaker picks them for deals in their ZIPs and price.` : about}
          right={
            !form && paste === null ? (
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Pressable accessibilityRole="button" style={[ui.ghost, { paddingVertical: 14, paddingHorizontal: 24 }]} onPress={() => setPaste("")}>
                  <Text style={ui.ghostText}>Paste a list</Text>
                </Pressable>
                <Pressable accessibilityRole="button" style={[ui.button, { paddingHorizontal: 24 }]} onPress={() => setForm({ ...empty, buyer: wholesale && only !== "others" })}>
                  <Text style={ui.buttonText}>{wholesale && only !== "others" ? "New buyer" : "New contact"}</Text>
                </Pressable>
              </View>
            ) : undefined
          }
        />
        {formCard}
        {pasteCard}
        {err && !form && <Text style={ui.error}>{err}</Text>}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {(wholesale ? ([["all", "Everyone", list?.length ?? 0], ["buyers", "Buyers", buyerCount], ["others", "Other contacts", others]] as const) : ([["all", "Everyone", list?.length ?? 0]] as const)).map(([k, l, n]) => (
              <Pressable key={k} style={[ui.chip, only === k && ui.chipOn]} onPress={() => setOnly(k)} accessibilityRole="tab" accessibilityState={{ selected: only === k }}>
                <Text style={[ui.chipText, only === k && ui.chipOnText]}>
                  {l}
                  <Text style={{ fontWeight: "400", opacity: 0.75 }}> {n.toLocaleString("en-US")}</Text>
                </Text>
              </Pressable>
            ))}
          </View>
          <TextInput accessibilityLabel="Search contacts" style={[ui.input, { width: 300, height: 44, paddingVertical: 0, borderRadius: 22, backgroundColor: C.card }]} placeholder="Search contacts" placeholderTextColor={C.muted} value={q} onChangeText={setQ} />
        </View>
        {list === null && <ActivityIndicator color={C.gold} />}
        {list && list.length === 0 && <Text style={ui.note}>No contacts yet. Add them here, or add people under People on a {nav.app.mode === "homebuyer" ? "home" : "deal"}.</Text>}
        {list && shown.length > 0 && (
          <Table
            rows={shown}
            rowKey={(c) => c.id}
            initialSort={{ key: "name", dir: 1 }}
            columns={[
              { key: "name", label: "Name", flex: 1.6, sort: (c) => c.name.toLowerCase(), render: (c) => <Cell strong color={c.do_not_contact ? C.muted : undefined}>{c.name}</Cell> },
              { key: "who", label: "Who they are", flex: 1.6, render: (c) => <Cell>{isBuyer(c) ? "Cash buyer" : c.notes ?? "—"}</Cell> },
              ...(wholesale
                ? [
                    { key: "zips", label: "ZIPs they buy in", flex: 1.3, render: (c: NetworkContact) => <Cell>{isBuyer(c) ? (c.zips.length ? c.zips.join(", ") : "Any ZIP") : "—"}</Cell> },
                    { key: "max", label: "Most they'll pay", flex: 1, align: "right" as const, sort: (c: NetworkContact) => c.max_price, render: (c: NetworkContact) => <Cell>{isBuyer(c) && c.max_price ? money(c.max_price) : "—"}</Cell> },
                  ]
                : [
                    { key: "phone", label: "Phone", flex: 1.1, render: (c: NetworkContact) => <Cell>{c.phone ? nicePhone(c.phone) : "—"}</Cell> },
                    { key: "email", label: "Email", flex: 1.5, render: (c: NetworkContact) => <Cell>{c.email ?? "—"}</Cell> },
                  ]),
              { key: "texts", label: "Texts", flex: 1.1, render: badge },
              { key: "last", label: "Last contacted", flex: 1, align: "right", sort: (c) => c.last_contacted_at, render: (c) => <Cell>{c.last_contacted_at ? ago(c.last_contacted_at) : "—"}</Cell> },
              {
                key: "act", label: "", flex: 1.2, align: "right",
                render: (c) => (
                  <View style={[ui.row, { gap: 6 }]}>
                    {c.phone && !c.do_not_contact && (
                      <Pressable accessibilityRole="button" style={[ui.button, { paddingHorizontal: 16, paddingVertical: 9 }]} onPress={async () => { const o = await nav.compose({ channel: "call", toName: c.name, toAddress: c.phone!, body: "" }); if (o.note) nav.toast(o.note); }}>
                        <Text style={[ui.buttonText, { fontSize: 13 }]}>Call</Text>
                      </Pressable>
                    )}
                    <Pressable accessibilityRole="button" style={[ui.ghost, { paddingHorizontal: 14, paddingVertical: 8, backgroundColor: C.card }]} onPress={() => setForm(toForm(c))}>
                      <Text style={[ui.ghostText, { fontSize: 13 }]}>Edit</Text>
                    </Pressable>
                  </View>
                ),
              },
            ]}
          />
        )}
        {nav.app.mode !== "homebuyer" && <View style={[ui.card, { borderRadius: 28, padding: 28, gap: 14 }]}>
          <View style={ui.between}>
            <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 20, fontWeight: "700" }}>Find buyers</Text>
            <AgentTag agent="matchmaker" />
          </View>
          <FindBuyers wholesale={wholesale} onAdded={load} />
        </View>}
      </View>
    );
  }

  return (
    <View style={{ gap: 14 }}>
      {nav.wide ? (
        <PageHeader
          above={<AgentTag agent={wholesale ? "matchmaker" : "envoy"} />}
          title={list === null ? (wholesale ? "Buyers and contacts." : "Contacts.") : wholesale ? `${buyerCount.toLocaleString("en-US")} ${buyerCount === 1 ? "buyer" : "buyers"}, ${(list.length - buyerCount).toLocaleString("en-US")} other ${list.length - buyerCount === 1 ? "contact" : "contacts"}.` : list.length === 0 ? "No contacts yet." : `${list.length.toLocaleString("en-US")} ${list.length === 1 ? "contact" : "contacts"}.`}
          sub={about}
        />
      ) : (
        <PageHeader
          above={wholesale ? "Buyers and contacts" : "Contacts"}
          title={list === null ? "Contacts." : list.length === 0 ? nav.app.mode === "homebuyer" ? "No contacts yet." : "No one on your desk yet." : `${list.length.toLocaleString("en-US")} ${list.length === 1 ? "person" : "people"} ${nav.app.mode === "homebuyer" ? "on your list" : "on your desk"}.`}
          sub={wholesale ? `${buyerCount.toLocaleString("en-US")} cash ${buyerCount === 1 ? "buyer" : "buyers"}. Matchmaker picks them for deals in their ZIPs and price.` : about}
        />
      )}
      {!form && paste === null && nav.app.mode !== "homebuyer" && (
        <Segmented options={[["mine", wholesale ? "My buyers and contacts" : "My contacts"], ["find", "Find buyers"]] as const} value={view} onChange={setView} />
      )}
      {view === "find" && !form && paste === null ? (
        <FindBuyers wholesale={wholesale} onAdded={load} />
      ) : (
      <>
      {wholesale && !form && paste === null && (
        <View style={ui.row}>
          {([["all", `Everyone ${list?.length ?? 0}`], ["buyers", `Buyers ${buyerCount}`], ["others", `Others ${(list?.length ?? 0) - buyerCount}`]] as const).map(([k, l]) => (
            <Pressable key={k} style={[ui.chip, only === k && ui.chipOn]} onPress={() => setOnly(k)} accessibilityRole="tab" accessibilityState={{ selected: only === k }}>
              <Text style={[ui.chipText, only === k && ui.chipOnText]}>{l}</Text>
            </Pressable>
          ))}
        </View>
      )}

      {form ? formCard : paste !== null ? pasteCard : (
        <View style={[ui.row, nav.wide && { maxWidth: 520 }]}>
          <Pressable accessibilityRole="button" style={[ui.button, { flex: 1 }]} onPress={() => setForm({ ...empty, buyer: wholesale && only !== "others" })}>
            <Text style={ui.buttonText}>{wholesale && only !== "others" ? "New buyer" : "New contact"}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" style={[ui.ghost, { flex: 1 }]} onPress={() => setPaste("")}>
            <Text style={ui.ghostText}>Paste a list</Text>
          </Pressable>
        </View>
      )}
      {err && !form && <Text style={ui.error}>{err}</Text>}

      {((list?.length ?? 0) > 6 || !!q) && <TextInput accessibilityLabel="Search contacts" style={ui.input} placeholder="Search contacts" placeholderTextColor={C.muted} value={q} onChangeText={setQ} />}
      {list === null && <ActivityIndicator color={C.gold} />}
      {list && list.length === 0 && <Text style={ui.note}>No contacts yet. Add them here, or add people under People on a {nav.app.mode === "homebuyer" ? "home" : "deal"}.</Text>}

      {nav.wide && list && shown.length > 0 && (
        <Table
          rows={shown}
          rowKey={(c) => c.id}
          onRow={(c) => setForm(toForm(c))}
          initialSort={{ key: "name", dir: 1 }}
          columns={[
            { key: "name", label: "Name", flex: 1.8, sort: (c) => c.name.toLowerCase(), render: (c) => (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Initials name={c.name} size={32} dim={c.do_not_contact} />
                <View style={{ flex: 1, minWidth: 0 }}><Cell strong color={c.do_not_contact ? C.muted : undefined}>{c.name}</Cell></View>
              </View>
            ) },
            { key: "phone", label: "Phone", sort: (c) => c.phone, render: (c) => <Cell>{c.phone ? nicePhone(c.phone) : "—"}</Cell> },
            { key: "email", label: "Email", flex: 1.6, sort: (c) => c.email, render: (c) => <Cell>{c.email ?? "—"}</Cell> },
            ...(wholesale
              ? [{ key: "buys", label: "Buys", flex: 1.6, render: (c: NetworkContact) => <Cell>{isBuyer(c) ? `${c.zips.length ? c.zips.join(", ") : "Any ZIP"} · ${c.max_price ? `up to ${money(c.max_price)}` : "any price"}` : c.notes ?? "—"}</Cell> }]
              : [{ key: "notes", label: "Who they are", flex: 1.6, render: (c: NetworkContact) => <Cell>{c.notes ?? "—"}</Cell> }]),
            { key: "last", label: "Last contacted", flex: 1.2, align: "right", sort: (c) => c.last_contacted_at, render: (c) => <Cell>{c.last_contacted_at ? ago(c.last_contacted_at) : "—"}</Cell> },
            { key: "dnc", label: "", flex: 0.9, align: "right", render: (c) => (c.do_not_contact ? <Cell color={C.red}>Do not contact</Cell> : c.opted_in ? <Cell color={C.green}>Texts OK</Cell> : <Cell color={C.muted}>No text OK</Cell>) },
          ]}
        />
      )}

      <View style={{ flexDirection: "column", gap: 10, display: nav.wide ? "none" : "flex" }}>
        {shown.map((c) => (
          <Pressable accessibilityRole="button" key={c.id} style={[ui.card, { gap: 6 }]} onPress={() => setForm(toForm(c))}>
            <View style={[ui.between, { alignItems: "flex-start", gap: 10 }]}>
              <Text style={{ color: c.do_not_contact ? C.muted : C.ink, fontSize: 16, fontWeight: "700", flex: 1 }}>{c.name}</Text>
              <View style={{ paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1, borderColor: c.do_not_contact ? C.red : c.opted_in ? C.green : C.muted }}>
                <Text style={{ color: c.do_not_contact ? C.red : c.opted_in ? C.green : C.muted, fontSize: 11, fontWeight: "700", letterSpacing: 0.6 }}>{c.do_not_contact ? "DO NOT CONTACT" : c.opted_in ? "TEXTS OK" : "NO TEXT OK"}</Text>
              </View>
            </View>
            <Text style={{ color: C.muted, fontSize: 13, lineHeight: 18 }}>
              {[
                wholesale && isBuyer(c) ? `Cash buyer · ${c.zips.length ? c.zips.join(", ") : "any ZIP"} · ${c.max_price ? `up to ${money(c.max_price)}` : "any price"}` : c.notes,
                c.last_contacted_at ? `last contacted ${ago(c.last_contacted_at)}` : null,
              ].filter(Boolean).join(" · ") || [nicePhone(c.phone), c.email].filter(Boolean).join(" · ")}
            </Text>
            {!c.do_not_contact && c.phone && (
              <View style={[ui.row, { marginTop: 4 }]}>
                <Pressable accessibilityRole="button" style={[ui.button, ui.small, { flex: 1 }]} onPress={async () => { const o = await nav.compose({ channel: "call", toName: c.name, toAddress: c.phone!, body: "" }); if (o.note) nav.toast(o.note); }}>
                  <Text style={ui.buttonText}>Call</Text>
                </Pressable>
                {c.opted_in ? (
                  <Pressable accessibilityRole="button" style={[ui.ghost, ui.small, { flex: 1 }]} onPress={async () => { const o = await nav.compose({ channel: "text", toName: c.name, toAddress: c.phone!, body: "" }); if (o.note) nav.toast(o.note); }}>
                    <Text style={ui.ghostText}>Text</Text>
                  </Pressable>
                ) : (
                  <Pressable accessibilityRole="button" style={[ui.ghost, ui.small, { flex: 1 }]} onPress={() => setForm(toForm(c))}>
                    <Text style={ui.ghostText}>Edit</Text>
                  </Pressable>
                )}
              </View>
            )}
          </Pressable>
        ))}
      </View>
      </>
      )}
    </View>
  );
}
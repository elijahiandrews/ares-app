import { nicePhone } from "../format";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Switch, Text, TextInput, View } from "react-native";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { ago, deleteNetworkContact, listNetwork, money, saveNetworkContact, type NetworkContact } from "../data";
import Table, { Cell } from "./web/Table";

interface Form {
  id?: string;
  name: string;
  phone: string;
  email: string;
  zips: string;
  maxPrice: string;
  notes: string;
  doNotContact: boolean;
  optedIn: boolean;
}
const empty: Form = { name: "", phone: "", email: "", zips: "", maxPrice: "", notes: "", doNotContact: false, optedIn: false };

/** Your buyers and their buy boxes. MATCHMAKER checks every deal against this list. */
const toForm = (c: NetworkContact): Form => ({
  id: c.id,
  name: c.name,
  phone: c.phone ?? "",
  email: c.email ?? "",
  zips: c.zips.join(", "),
  maxPrice: c.max_price ? String(c.max_price) : "",
  notes: c.notes ?? "",
  doNotContact: c.do_not_contact,
  optedIn: c.opted_in,
});

export default function Network() {
  const nav = useNav();
  const [list, setList] = useState<NetworkContact[] | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [paste, setPaste] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");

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
        zips: form.zips.split(/[,\s]+/).filter((z) => /^\d{5}$/.test(z)),
        max_price: parseInt(form.maxPrice.replace(/[^\d]/g, ""), 10) || null,
        notes: form.notes.trim() || null,
        do_not_contact: form.doNotContact,
        opted_in: form.optedIn && !form.doNotContact,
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
      await saveNetworkContact({ name, email, phone: phone?.replace(/[^\d+]/g, "") ?? null, source: "imported" }).catch(() => {});
      n++;
    }
    setPaste(null);
    setErr(n ? null : "No rows had a phone or email.");
    load();
  }

  const shown = (list ?? []).filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <View style={{ gap: 14 }}>
      <View style={ui.between}>
        <Text style={ui.h1}>Buyers</Text>
        <Text style={ui.agent}>MATCHMAKER</Text>
      </View>
      <Text style={ui.note}>Your cash buyers and what they buy. Every deal is matched against this list, plus investors who bought within 1 mile.</Text>

      {form ? (
        <View style={[ui.card, { gap: 8 }]}>
          <Text style={ui.label}>{form.id ? "EDIT BUYER" : "NEW BUYER"}</Text>
          <TextInput style={ui.input} placeholder="Name or company" placeholderTextColor={C.muted} value={form.name} onChangeText={(t) => setForm({ ...form, name: t })} />
          <TextInput style={ui.input} placeholder="Phone" placeholderTextColor={C.muted} keyboardType="phone-pad" value={form.phone} onChangeText={(t) => setForm({ ...form, phone: t })} />
          <TextInput style={ui.input} placeholder="Email" placeholderTextColor={C.muted} keyboardType="email-address" autoCapitalize="none" value={form.email} onChangeText={(t) => setForm({ ...form, email: t })} />
          <TextInput style={ui.input} placeholder="ZIPs they buy in (blank = any)" placeholderTextColor={C.muted} value={form.zips} onChangeText={(t) => setForm({ ...form, zips: t })} />
          <TextInput style={ui.input} placeholder="Max price (blank = any)" placeholderTextColor={C.muted} keyboardType="number-pad" value={form.maxPrice} onChangeText={(t) => setForm({ ...form, maxPrice: t })} />
          <TextInput style={ui.input} placeholder="Notes" placeholderTextColor={C.muted} value={form.notes} onChangeText={(t) => setForm({ ...form, notes: t })} />
          <View style={ui.between}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={ui.body}>Agreed to get texts from you</Text>
              <Text style={ui.note}>Only buyers who said yes get text blasts. A STOP reply turns this off on its own.</Text>
            </View>
            <Switch value={form.optedIn && !form.doNotContact} disabled={form.doNotContact} onValueChange={(v) => setForm({ ...form, optedIn: v })} trackColor={{ true: C.gold, false: C.line }} />
          </View>
          <View style={ui.between}>
            <Text style={ui.body}>Asked not to be contacted</Text>
            <Switch value={form.doNotContact} onValueChange={(v) => setForm({ ...form, doNotContact: v })} trackColor={{ true: C.gold, false: C.line }} />
          </View>
          {err && <Text style={ui.error}>{err}</Text>}
          <View style={ui.row}>
            <Pressable style={[ui.button, { flex: 2 }]} onPress={save}>
              <Text style={ui.buttonText}>SAVE</Text>
            </Pressable>
            <Pressable style={[ui.ghost, { flex: 1 }]} onPress={() => setForm(null)}>
              <Text style={ui.ghostText}>CANCEL</Text>
            </Pressable>
          </View>
          {form.id && (
            <Pressable
              onPress={async () => {
                await deleteNetworkContact(form.id!);
                setForm(null);
                load();
              }}
            >
              <Text style={[ui.note, { color: C.red, textAlign: "center" }]}>Remove this buyer</Text>
            </Pressable>
          )}
        </View>
      ) : paste !== null ? (
        <View style={[ui.card, { gap: 8 }]}>
          <Text style={ui.label}>PASTE YOUR BUYER LIST</Text>
          <Text style={ui.note}>One per line: name, phone or email. Works with a list copied from a spreadsheet.</Text>
          <TextInput style={[ui.input, { minHeight: 120, textAlignVertical: "top" }]} multiline value={paste} onChangeText={setPaste} placeholder={"Motor City Rehab, deals@example.com\nJane Investor, 313-555-0100"} placeholderTextColor={C.muted} />
          <View style={ui.row}>
            <Pressable style={[ui.button, { flex: 2 }]} onPress={importPaste}>
              <Text style={ui.buttonText}>IMPORT</Text>
            </Pressable>
            <Pressable style={[ui.ghost, { flex: 1 }]} onPress={() => setPaste(null)}>
              <Text style={ui.ghostText}>CANCEL</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={ui.row}>
          <Pressable style={[ui.button, { flex: 1 }]} onPress={() => setForm({ ...empty })}>
            <Text style={ui.buttonText}>ADD BUYER</Text>
          </Pressable>
          <Pressable style={[ui.ghost, { flex: 1 }]} onPress={() => setPaste("")}>
            <Text style={ui.ghostText}>PASTE A LIST</Text>
          </Pressable>
        </View>
      )}
      {err && !form && <Text style={ui.error}>{err}</Text>}

      {(list?.length ?? 0) > 6 && <TextInput style={ui.input} placeholder="Search buyers" placeholderTextColor={C.muted} value={q} onChangeText={setQ} />}
      {list === null && <ActivityIndicator color={C.gold} />}
      {list && list.length === 0 && <Text style={ui.note}>No buyers yet. Add them here, or tap ADD CONTACT on any buyer in a deal.</Text>}

      {nav.wide && list && shown.length > 0 && (
        <Table
          rows={shown}
          rowKey={(c) => c.id}
          onRow={(c) => setForm(toForm(c))}
          initialSort={{ key: "name", dir: 1 }}
          columns={[
            { key: "name", label: "Buyer", flex: 1.6, sort: (c) => c.name.toLowerCase(), render: (c) => <Cell strong color={c.do_not_contact ? C.muted : undefined}>{c.name}</Cell> },
            { key: "phone", label: "Phone", sort: (c) => c.phone, render: (c) => <Cell>{c.phone ? nicePhone(c.phone) : "—"}</Cell> },
            { key: "email", label: "Email", flex: 1.6, sort: (c) => c.email, render: (c) => <Cell>{c.email ?? "—"}</Cell> },
            { key: "zips", label: "Buys in", flex: 1.2, render: (c) => <Cell>{c.zips.length ? c.zips.join(", ") : "Anywhere"}</Cell> },
            { key: "max", label: "Max price", align: "right", sort: (c) => c.max_price, render: (c) => <Cell>{c.max_price ? money(c.max_price) : "Any"}</Cell> },
            { key: "last", label: "Last sent a deal", flex: 1.2, align: "right", sort: (c) => c.last_contacted_at, render: (c) => <Cell>{c.last_contacted_at ? ago(c.last_contacted_at) : "—"}</Cell> },
            { key: "dnc", label: "", flex: 0.9, align: "right", render: (c) => (c.do_not_contact ? <Cell color={C.red}>Do not contact</Cell> : c.opted_in ? <Cell color={C.green}>Texts OK</Cell> : <Cell color={C.muted}>No text OK</Cell>) },
          ]}
        />
      )}

      <View style={{ flexDirection: "column", gap: 10, display: nav.wide ? "none" : "flex" }}>
        {shown.map((c) => (
          <Pressable
            key={c.id}
            style={ui.card}
            onPress={() =>
              setForm({
                id: c.id,
                name: c.name,
                phone: c.phone ?? "",
                email: c.email ?? "",
                zips: c.zips.join(", "),
                maxPrice: c.max_price ? String(c.max_price) : "",
                notes: c.notes ?? "",
                doNotContact: c.do_not_contact,
                optedIn: c.opted_in,
              })
            }
          >
            <Text style={{ color: c.do_not_contact ? C.muted : C.ink, fontSize: 16, fontWeight: "700" }}>{c.name}</Text>
            <Text style={ui.note}>{[nicePhone(c.phone), c.email].filter(Boolean).join(" · ")}</Text>
            <Text style={ui.note}>
              {c.zips.length ? `Buys in ${c.zips.join(", ")}` : "Buys anywhere"}
              {c.max_price ? ` · up to ${money(c.max_price)}` : ""}
            </Text>
            {c.last_contacted_at && <Text style={ui.note}>Last sent a deal {ago(c.last_contacted_at)}</Text>}
            {c.do_not_contact && <Text style={[ui.note, { color: C.red }]}>Do not contact</Text>}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

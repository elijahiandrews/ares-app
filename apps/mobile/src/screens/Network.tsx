import { nicePhone } from "../format";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Switch, Text, TextInput, View } from "react-native";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { ago, deleteNetworkContact, listNetwork, saveNetworkContact, type NetworkContact } from "../data";
import Table, { Cell } from "./web/Table";

interface Form {
  id?: string;
  name: string;
  phone: string;
  email: string;
  notes: string;
  doNotContact: boolean;
  optedIn: boolean;
}
const empty: Form = { name: "", phone: "", email: "", notes: "", doNotContact: false, optedIn: false };

/**
 * CONTACTS: the people on your deals (sellers, title, attorneys, lenders, inspectors). Since the Agent Re-point
 * Spec there is no buyers list and no buyer matching; per-buyer ZIPs and max prices are no longer used.
 */
const toForm = (c: NetworkContact): Form => ({
  id: c.id,
  name: c.name,
  phone: c.phone ?? "",
  email: c.email ?? "",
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

  const shown = (list ?? []).filter((c) => !q || `${c.name} ${c.notes ?? ""}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <View style={{ gap: 14 }}>
      <View style={ui.between}>
        <Text style={ui.h1}>Contacts</Text>
        <Text style={ui.agent}>ENVOY</Text>
      </View>
      <Text style={ui.note}>The people on your deals: sellers, title companies, attorneys, lenders and inspectors. Text only people who said yes; a STOP reply turns texts off on its own.</Text>

      {form ? (
        <View style={[ui.card, { gap: 8 }]}>
          <Text style={ui.label}>{form.id ? "EDIT CONTACT" : "NEW CONTACT"}</Text>
          <TextInput style={ui.input} placeholder="Name or company" placeholderTextColor={C.muted} value={form.name} onChangeText={(t) => setForm({ ...form, name: t })} />
          <TextInput style={ui.input} placeholder="Phone" placeholderTextColor={C.muted} keyboardType="phone-pad" value={form.phone} onChangeText={(t) => setForm({ ...form, phone: t })} />
          <TextInput style={ui.input} placeholder="Email" placeholderTextColor={C.muted} keyboardType="email-address" autoCapitalize="none" value={form.email} onChangeText={(t) => setForm({ ...form, email: t })} />
          <TextInput style={ui.input} placeholder="Who they are (e.g. seller on 123 Main, title at ABC Title)" placeholderTextColor={C.muted} value={form.notes} onChangeText={(t) => setForm({ ...form, notes: t })} />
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
              <Text style={[ui.note, { color: C.red, textAlign: "center" }]}>Remove this contact</Text>
            </Pressable>
          )}
        </View>
      ) : paste !== null ? (
        <View style={[ui.card, { gap: 8 }]}>
          <Text style={ui.label}>PASTE YOUR CONTACTS</Text>
          <Text style={ui.note}>One per line: name, phone or email. Works with a list copied from a spreadsheet.</Text>
          <TextInput style={[ui.input, { minHeight: 120, textAlignVertical: "top" }]} multiline value={paste} onChangeText={setPaste} placeholder={"Sample Title Co, closings@example.com\nSample Seller, 313-555-0100"} placeholderTextColor={C.muted} />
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
            <Text style={ui.buttonText}>ADD CONTACT</Text>
          </Pressable>
          <Pressable style={[ui.ghost, { flex: 1 }]} onPress={() => setPaste("")}>
            <Text style={ui.ghostText}>PASTE A LIST</Text>
          </Pressable>
        </View>
      )}
      {err && !form && <Text style={ui.error}>{err}</Text>}

      {(list?.length ?? 0) > 6 && <TextInput style={ui.input} placeholder="Search contacts" placeholderTextColor={C.muted} value={q} onChangeText={setQ} />}
      {list === null && <ActivityIndicator color={C.gold} />}
      {list && list.length === 0 && <Text style={ui.note}>No contacts yet. Add them here, or add people under People on a deal.</Text>}

      {nav.wide && list && shown.length > 0 && (
        <Table
          rows={shown}
          rowKey={(c) => c.id}
          onRow={(c) => setForm(toForm(c))}
          initialSort={{ key: "name", dir: 1 }}
          columns={[
            { key: "name", label: "Name", flex: 1.6, sort: (c) => c.name.toLowerCase(), render: (c) => <Cell strong color={c.do_not_contact ? C.muted : undefined}>{c.name}</Cell> },
            { key: "phone", label: "Phone", sort: (c) => c.phone, render: (c) => <Cell>{c.phone ? nicePhone(c.phone) : "—"}</Cell> },
            { key: "email", label: "Email", flex: 1.6, sort: (c) => c.email, render: (c) => <Cell>{c.email ?? "—"}</Cell> },
            { key: "notes", label: "Who they are", flex: 1.6, render: (c) => <Cell>{c.notes ?? "—"}</Cell> },
            { key: "last", label: "Last contacted", flex: 1.2, align: "right", sort: (c) => c.last_contacted_at, render: (c) => <Cell>{c.last_contacted_at ? ago(c.last_contacted_at) : "—"}</Cell> },
            { key: "dnc", label: "", flex: 0.9, align: "right", render: (c) => (c.do_not_contact ? <Cell color={C.red}>Do not contact</Cell> : c.opted_in ? <Cell color={C.green}>Texts OK</Cell> : <Cell color={C.muted}>No text OK</Cell>) },
          ]}
        />
      )}

      <View style={{ flexDirection: "column", gap: 10, display: nav.wide ? "none" : "flex" }}>
        {shown.map((c) => (
          <Pressable key={c.id} style={ui.card} onPress={() => setForm(toForm(c))}>
            <Text style={{ color: c.do_not_contact ? C.muted : C.ink, fontSize: 16, fontWeight: "700" }}>{c.name}</Text>
            <Text style={ui.note}>{[nicePhone(c.phone), c.email].filter(Boolean).join(" · ")}</Text>
            {c.notes && <Text style={ui.note}>{c.notes}</Text>}
            {c.last_contacted_at && <Text style={ui.note}>Last contacted {ago(c.last_contacted_at)}</Text>}
            {!c.do_not_contact && <Text style={[ui.note, { color: c.opted_in ? C.green : C.muted }]}>{c.opted_in ? "Texts OK" : "No text OK yet"}</Text>}
            {c.do_not_contact && <Text style={[ui.note, { color: C.red }]}>Do not contact</Text>}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

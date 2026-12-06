import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { useNav } from "../nav";
import { supabase } from "../supabase";
import { C, ui } from "../theme";

type Team = {
  is_owner: boolean;
  owner_name: string | null;
  owner_email: string | null;
  seats: number;
  members: { email: string; added_at: string; active: boolean; joined: boolean }[];
};

/**
 * TEAM (Desk Pro seats, migration 0030). The owner adds teammates by email; a teammate signs in with
 * their own login and works in the owner's account. Billing stays with the owner.
 */
export default function TeamCard() {
  const nav = useNav();
  const [team, setTeam] = useState<Team | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  const load = useCallback(() => {
    supabase.rpc("my_team").then(({ data }) => setTeam((data as Team | null) ?? null), () => setTeam(null));
  }, []);
  useEffect(load, [load, nav.version]);

  if (!team) return null;

  async function add() {
    setBusy(true);
    setMsg(null);
    const { data, error } = await supabase.rpc("add_teammate", { p_email: email });
    setBusy(false);
    const r = (data ?? {}) as { ok?: boolean; error?: string; code?: string };
    if (error || r.error) {
      if (r.code === "plan") nav.go({ tab: "billing" });
      setMsg({ text: r.error ?? "Couldn't add them just now. Try again.", ok: false });
      return;
    }
    setMsg({ text: `Added. Ask them to sign in at acqdesk.app with ${email.trim().toLowerCase()}.`, ok: true });
    setEmail("");
    load();
  }

  async function remove(who: string, leaving = false) {
    setBusy(true);
    await supabase.rpc("remove_teammate", { p_email: who }).then(undefined, () => null);
    setBusy(false);
    if (leaving) {
      // back to their own account
      if (typeof window !== "undefined" && window.location?.reload) window.location.reload();
      else nav.toast("You've left the team. Close and reopen the app.");
      return;
    }
    load();
  }

  if (!team.is_owner) {
    return (
      <View style={[ui.card, { gap: 8 }]}>
        <Text style={ui.label}>TEAM</Text>
        <Text style={ui.body}>
          You're working in {team.owner_name || team.owner_email || "your team owner"}'s Acq. Desk account. Leads, deals and texts are shared; billing is managed by the owner.
        </Text>
        <Pressable
          style={[ui.ghost, busy && { opacity: 0.6 }]}
          disabled={busy}
          accessibilityRole="button"
          onPress={async () => {
            const { data } = await supabase.auth.getUser();
            if (data.user?.email) await remove(data.user.email, true);
          }}
        >
          <Text style={ui.ghostText}>LEAVE THIS TEAM</Text>
        </Pressable>
      </View>
    );
  }

  const used = team.members.length + 1;
  const room = team.seats - used;
  return (
    <View style={[ui.card, { gap: 10 }]}>
      <View style={ui.between}>
        <Text style={ui.label}>TEAM</Text>
        <Text style={ui.note}>
          {used} of {team.seats} {team.seats === 1 ? "seat" : "seats"}
        </Text>
      </View>
      {team.seats <= 1 ? (
        <Pressable onPress={() => nav.go({ tab: "billing" })} accessibilityRole="link">
          <Text style={ui.note}>
            Desk Pro includes 3 seats: add 2 teammates who sign in with their own email and work your leads and deals with you. <Text style={{ color: C.gold, fontWeight: "700" }}>See plans →</Text>
          </Text>
        </Pressable>
      ) : (
        <>
          <Text style={ui.note}>Teammates sign in with their own email and work in this account with you: same leads, deals, texts and agents. Billing stays with you.</Text>
          {team.members.map((m) => (
            <View key={m.email} style={[ui.between, { borderTopColor: C.line, borderTopWidth: 1, paddingTop: 8 }]}>
              <View style={{ flex: 1 }}>
                <Text style={ui.body}>{m.email}</Text>
                <Text style={[ui.note, { fontSize: 12 }]}>{!m.active ? "Over your seats: no access" : m.joined ? "Active" : "Added · hasn't signed in yet"}</Text>
              </View>
              <Pressable onPress={() => remove(m.email)} disabled={busy} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${m.email}`}>
                <Text style={{ color: C.red, fontWeight: "700", fontSize: 12, letterSpacing: 1 }}>REMOVE</Text>
              </Pressable>
            </View>
          ))}
          {room > 0 && (
            <View style={{ flexDirection: "row", gap: 8 }}>
              <TextInput
                style={[ui.input, { flex: 1 }]}
                placeholder="Teammate's email"
                autoCapitalize="none"
                keyboardType="email-address"
                value={email}
                onChangeText={setEmail}
                onSubmitEditing={add}
              />
              <Pressable style={[ui.button, { paddingHorizontal: 16 }, (busy || !email.trim()) && { opacity: 0.6 }]} onPress={add} disabled={busy || !email.trim()} accessibilityRole="button">
                {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>ADD</Text>}
              </Pressable>
            </View>
          )}
        </>
      )}
      {msg && <Text style={[ui.note, { color: msg.ok ? C.green : C.red }]}>{msg.text}</Text>}
    </View>
  );
}

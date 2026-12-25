import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { TEAM_ROLES, inviteEmail, roleLabel, seatLine, seatsLeft, type TeamRole } from "@ares/engine";
import { signOutHere, supabase, type Team } from "../supabase";
import { C, ui } from "../theme";

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");

/**
 * TEAM (Acq.Desk Pro seats, 2026-12-07; 5 seats and roles since 2026-12-16, migration 0046). The owner invites
 * teammates by email as Acquisitions (works the desk) or Viewer (sees it, changes nothing); each one signs in with
 * that email and works inside the owner's desk (same leads, deals, notes, follow-ups, contacts and conversations).
 * Only the owner changes the buy box, settings, billing and the team, and places calls from the desk's number.
 */
function RolePicker({ value, onChange, disabled }: { value: TeamRole; onChange: (r: TeamRole) => void; disabled?: boolean }) {
  return (
    <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
      {TEAM_ROLES.map((r) => {
        const on = r === value;
        return (
          <Pressable
            key={r}
            onPress={() => onChange(r)}
            disabled={disabled || on}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            style={{ borderColor: on ? C.gold : C.line, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: on ? C.tint : "transparent" }}
          >
            <Text style={{ color: on ? C.gold : C.muted, fontWeight: "700", fontSize: 12 }}>{roleLabel(r).name}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
export default function TeamCard() {
  const [team, setTeam] = useState<Team | null | undefined>(undefined);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<TeamRole>("acquisitions");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    supabase.rpc("my_team").then(({ data, error }) => setTeam(error ? null : ((data as Team | null) ?? null)));
  }, []);

  async function invite() {
    const e = inviteEmail(email);
    if (!e) return setMsg({ ok: false, text: "That email doesn't look right." });
    setBusy(true);
    setMsg(null);
    const { data, error } = await supabase.rpc("invite_teammate", { p_email: e, p_role: role });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: error.message || "Couldn't send the invite. Try again." });
    setTeam(data as Team);
    setEmail("");
    setMsg({ ok: true, text: `Invited as ${roleLabel(role).name}. Ask them to sign up or sign in at acqdesk.app/app with ${e}; they join your desk automatically.` });
  }

  async function changeRole(id: string, next: TeamRole) {
    setBusy(true);
    setMsg(null);
    const { data, error } = await supabase.rpc("set_teammate_role", { p_id: id, p_role: next });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: error.message || "Couldn't change the role. Try again." });
    setTeam(data as Team);
    setMsg({ ok: true, text: `Now ${roleLabel(next).name}. It applies the next time they open the app.` });
  }

  async function remove(id: string, leaving: boolean) {
    setBusy(true);
    setMsg(null);
    const { data, error } = await supabase.rpc("remove_teammate", { p_id: id });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: "Couldn't remove that. Try again." });
    if (leaving) {
      await signOutHere();
      return;
    }
    setTeam(data as Team);
  }

  if (team === undefined) {
    return (
      <View style={ui.card}>
        <Text style={ui.label}>Team</Text>
        <ActivityIndicator color={C.gold} />
      </View>
    );
  }
  if (team === null) return null; // seats aren't switched on yet

  if (team.role === "member") {
    const mine = team.members.find((m) => m.status === "active");
    return (
      <View style={ui.card}>
        <Text style={ui.label}>Team</Text>
        <Text style={ui.body}>
          You're on {team.owner_email ?? "the account owner"}'s desk as {roleLabel(team.my_role === "viewer" ? "viewer" : "acquisitions").name}.
        </Text>
        <Text style={ui.note}>
          {team.my_role === "viewer"
            ? "You can see their leads, deals, notes, follow-ups, contacts and conversations, but not change them. Ask the owner if you need to work deals."
            : "You share their leads, deals, notes, follow-ups, contacts and conversations. The owner changes the buy box, settings, billing and the team, and places calls from the desk's number."}
        </Text>
        {mine && (
          <Pressable style={ui.ghost} onPress={() => remove(mine.id, true)} disabled={busy} accessibilityRole="button">
            <Text style={ui.ghostText}>Leave this desk</Text>
          </Pressable>
        )}
        {msg && <Text style={[ui.note, { color: msg.ok ? C.green : C.red }]}>{msg.text}</Text>}
      </View>
    );
  }

  const left = seatsLeft(team.seats, team.members);
  return (
    <View style={ui.card}>
      <Text style={ui.label}>Team</Text>
      <Text style={ui.body}>{seatLine(team.seats, team.members)}</Text>
      {team.seats > 1 && (
        <Text style={ui.note}>Teammates sign in with their own email and work inside your desk. You keep the buy box, settings, billing, calls and the team.</Text>
      )}
      {team.seats > 1 && (
        <View style={{ gap: 2 }}>
          {TEAM_ROLES.map((r) => (
            <Text key={r} style={ui.note}>
              <Text style={{ fontWeight: "700", color: C.ink }}>{roleLabel(r).name}:</Text> {roleLabel(r).line}
            </Text>
          ))}
        </View>
      )}
      {team.members.map((m) => (
        <View key={m.id} style={[ui.between, { gap: 8 }]}>
          <View style={{ flex: 1 }}>
            <Text style={ui.body}>{m.email}</Text>
            <Text style={ui.note}>{m.status === "active" ? `Joined ${date(m.joined_at)}` : `Invited ${date(m.invited_at)} · waiting for them to sign in`}</Text>
            <View style={{ marginTop: 6 }}>
              <RolePicker value={m.role ?? "acquisitions"} onChange={(next) => changeRole(m.id, next)} disabled={busy} />
            </View>
          </View>
          <Pressable onPress={() => remove(m.id, false)} disabled={busy} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${m.email}`}>
            <Text style={{ color: C.red, fontWeight: "700" }}>{m.status === "active" ? "REMOVE" : "CANCEL"}</Text>
          </Pressable>
        </View>
      ))}
      {team.seats > 1 && left > 0 && (
        <View style={{ gap: 8 }}>
          <TextInput accessibilityLabel="Teammate's email"
            style={ui.input}
            value={email}
            onChangeText={setEmail}
            placeholder="teammate@email.com"
            placeholderTextColor={C.muted}
            autoCapitalize="none"
            keyboardType="email-address"
            onSubmitEditing={invite}
          />
          <RolePicker value={role} onChange={setRole} disabled={busy} />
          <Pressable style={ui.button} onPress={invite} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Invite teammate</Text>}
          </Pressable>
        </View>
      )}
      {msg && <Text style={[ui.note, { color: msg.ok ? C.green : C.red }]}>{msg.text}</Text>}
    </View>
  );
}

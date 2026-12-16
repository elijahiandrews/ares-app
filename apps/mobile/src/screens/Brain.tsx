import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { boxFromProfile } from "@ares/engine";
import { activeOrders, calibrationFrom, MIN_OUTCOMES, suggestPatterns, type Memory, type Outcome } from "@ares/rellm";
import { useNav } from "../nav";
import { supabase } from "../supabase";
import { C, ui } from "../theme";

/**
 * Settings → What my brain knows (RELLM phase 1b, project doc "RELLM Spec" §2a). Everything this desk's brain holds:
 * standing orders, decisions it remembers, the track record from closed deals, and patterns it noticed. Each line can be
 * edited or deleted, and the whole brain can be reset. Calibration is shown, never hidden, and only applies at 3+ closed
 * deals; patterns are suggestions the user may act on in the Buy box, never applied on their own.
 */
type Row = { id: string; user_id: string; kind: Memory["kind"]; content: string; facts: Record<string, unknown>; created_at: string; edited_at: string | null };
type CalRow = { deal_id: string | null; metric: "rehab" | "arv" | "days"; estimate: number; actual: number; closed_at: string };

const KIND_LABEL: Record<Memory["kind"], string> = {
  order: "STANDING ORDERS",
  decision: "DECISIONS IT REMEMBERS",
  pattern: "PATTERNS",
  voice: "HOW YOU WRITE",
  relationship: "PEOPLE YOU WORK WITH",
};
const ORDER: Memory["kind"][] = ["order", "decision", "pattern", "voice", "relationship"];
const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const pct = (f: number) => {
  const p = Math.round(Math.abs(f - 1) * 100);
  return p === 0 ? "right on our estimate" : `${p}% ${f > 1 ? "over" : "under"} our estimate`;
};

export default function Brain() {
  const nav = useNav();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [cal, setCal] = useState<CalRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);

  async function load() {
    setErr(null);
    const [m, c] = await Promise.all([
      supabase.from("account_memory").select("id,user_id,kind,content,facts,created_at,edited_at").is("deleted_at", null).order("created_at", { ascending: false }).limit(500),
      supabase.from("account_calibration").select("deal_id,metric,estimate,actual,closed_at").order("closed_at", { ascending: false }).limit(100),
    ]);
    if (m.error || c.error) return setErr("Couldn't load your brain. Try again in a minute.");
    setRows((m.data ?? []) as Row[]);
    setCal((c.data ?? []) as CalRow[]);
  }
  useEffect(() => {
    load();
  }, [nav.version]);

  const memories: Memory[] = (rows ?? []).map((r) => ({ id: r.id, accountId: r.user_id, kind: r.kind, content: r.content, facts: r.facts ?? {}, createdAt: r.created_at }));
  const outcomes: Outcome[] = cal.map((c) => ({ dealId: c.deal_id ?? "", metric: c.metric, estimate: Number(c.estimate), actual: Number(c.actual), closedAt: String(c.closed_at) }));
  const calibration = calibrationFrom(outcomes);
  const suggestions = suggestPatterns(memories, boxFromProfile(nav.profile));
  const inactive = new Set(memories.filter((m) => m.kind === "order").map((m) => m.id).filter((id) => !activeOrders(memories).some((o) => o.id === id)));

  async function saveEdit() {
    if (!editing) return;
    const text = editing.text.trim().slice(0, 2000);
    if (!text) return;
    setBusy(true);
    const { error } = await supabase.from("account_memory").update({ content: text, edited_at: new Date().toISOString() }).eq("id", editing.id);
    setBusy(false);
    if (error) return nav.toast("Couldn't save that. Try again.");
    setEditing(null);
    load();
  }
  async function forget(id: string) {
    const { error } = await supabase.from("account_memory").update({ deleted_at: new Date().toISOString() }).eq("id", id);
    if (error) return nav.toast("Couldn't delete that. Try again.");
    setRows((rs) => (rs ?? []).filter((r) => r.id !== id));
  }
  async function reset() {
    setBusy(true);
    const now = new Date().toISOString();
    const [a, b] = await Promise.all([
      supabase.from("account_memory").update({ deleted_at: now }).is("deleted_at", null).eq("user_id", rows?.[0]?.user_id ?? nav.profile.id),
      supabase.from("account_calibration").delete().not("metric", "is", null),
    ]);
    setBusy(false);
    setConfirmReset(false);
    if (a.error || b.error) return nav.toast("Couldn't reset everything. Try again.");
    nav.toast("Your brain was reset.");
    load();
  }

  const closedDeals = new Set(outcomes.map((o) => o.dealId)).size;

  return (
    <View style={{ gap: 14 }}>
      <Pressable onPress={() => nav.go({ tab: "me" })} hitSlop={10}>
        <Text style={{ color: C.gold, fontWeight: "700" }}>‹ Settings</Text>
      </Pressable>
      <Text style={ui.h1}>What my brain knows</Text>
      <Text style={ui.note}>
        Your agents learn how you work from what you approve, pass on and tell them. Only your desk can see this. Edit or delete anything here; nothing on this page changes a max offer on its own.
      </Text>
      {err && <Text style={ui.error}>{err}</Text>}
      {rows === null && !err && <ActivityIndicator color={C.gold} />}

      {rows !== null && (
        <>
          <View style={ui.card}>
            <Text style={ui.label}>YOUR TRACK RECORD</Text>
            {calibration.length === 0 ? (
              <Text style={ui.note}>
                {closedDeals === 0
                  ? `After you close a deal, record what really happened on the deal screen. From ${MIN_OUTCOMES} closed deals on, your repairs and fixed-up values show how your real numbers compare to ours.`
                  : `${closedDeals} closed deal${closedDeals === 1 ? "" : "s"} recorded. Your track record shows from ${MIN_OUTCOMES} on.`}
              </Text>
            ) : (
              calibration.map((c) => (
                <Text key={c.metric} style={ui.body}>
                  {c.metric === "rehab" ? "Repairs" : c.metric === "arv" ? "Resale vs our fixed-up value" : "Days to close"}: your last {c.n} came in {pct(c.factor)}.
                </Text>
              ))
            )}
            {calibration.some((c) => c.metric === "rehab") && (
              <Text style={ui.note}>Your agents show your repairs next to ours as a separate line on each deal. Your max offer formula and your approval don't change.</Text>
            )}
          </View>

          {suggestions.length > 0 && (
            <View style={ui.card}>
              <Text style={ui.label}>SUGGESTIONS</Text>
              {suggestions.map((s) => (
                <Text key={s.text} style={ui.body}>
                  {s.text}
                </Text>
              ))}
              <Pressable onPress={() => nav.go({ tab: "buybox" })} accessibilityRole="button">
                <Text style={[ui.note, { color: C.gold }]}>Open my buy box →</Text>
              </Pressable>
              <Text style={ui.note}>Nothing changes unless you change your buy box.</Text>
            </View>
          )}

          {ORDER.filter((k) => memories.some((m) => m.kind === k)).map((k) => (
            <View key={k} style={ui.card}>
              <Text style={ui.label}>{KIND_LABEL[k]}</Text>
              {(rows ?? [])
                .filter((r) => r.kind === k)
                .slice(0, 50)
                .map((r) => (
                  <View key={r.id} style={[ui.divider, { gap: 6 }]}>
                    {editing?.id === r.id ? (
                      <>
                        <TextInput style={ui.input} value={editing.text} onChangeText={(t) => setEditing({ id: r.id, text: t })} multiline placeholderTextColor={C.muted} />
                        <View style={ui.row}>
                          <Pressable style={[ui.chip, ui.chipOn]} onPress={saveEdit} disabled={busy} accessibilityRole="button">
                            <Text style={ui.chipText}>SAVE</Text>
                          </Pressable>
                          <Pressable style={ui.chip} onPress={() => setEditing(null)} accessibilityRole="button">
                            <Text style={ui.chipText}>CANCEL</Text>
                          </Pressable>
                        </View>
                      </>
                    ) : (
                      <>
                        <Text style={ui.body}>{r.content}</Text>
                        <Text style={ui.note}>
                          {shortDate(r.created_at)}
                          {r.edited_at ? " · edited" : ""}
                          {inactive.has(r.id) ? " · not followed: it breaks an Acq.Desk rule" : ""}
                        </Text>
                        <View style={ui.row}>
                          <Pressable style={ui.chip} onPress={() => setEditing({ id: r.id, text: r.content })} accessibilityRole="button">
                            <Text style={ui.chipText}>EDIT</Text>
                          </Pressable>
                          <Pressable style={ui.chip} onPress={() => forget(r.id)} accessibilityRole="button">
                            <Text style={ui.chipText}>DELETE</Text>
                          </Pressable>
                        </View>
                      </>
                    )}
                  </View>
                ))}
            </View>
          ))}

          {memories.length === 0 && (
            <View style={ui.card}>
              <Text style={ui.note}>
                Nothing yet. Your brain fills in as you approve max offers, pass on deals and give your agents standing orders like "never text after 7 PM".
              </Text>
            </View>
          )}

          {(memories.length > 0 || cal.length > 0) &&
            (confirmReset ? (
              <View style={[ui.card, { borderColor: C.red }]}>
                <Text style={ui.body}>Reset deletes every memory and your track record. Your deals, leads and buy box stay.</Text>
                <View style={ui.row}>
                  <Pressable style={[ui.chip, { borderColor: C.red }]} onPress={reset} disabled={busy} accessibilityRole="button">
                    <Text style={[ui.chipText, { color: C.red }]}>{busy ? "RESETTING…" : "YES, RESET MY BRAIN"}</Text>
                  </Pressable>
                  <Pressable style={ui.chip} onPress={() => setConfirmReset(false)} accessibilityRole="button">
                    <Text style={ui.chipText}>KEEP IT</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <Pressable style={ui.ghost} onPress={() => setConfirmReset(true)} accessibilityRole="button">
                <Text style={ui.ghostText}>RESET MY BRAIN</Text>
              </Pressable>
            ))}
        </>
      )}
    </View>
  );
}

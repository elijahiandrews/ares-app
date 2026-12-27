import { useEffect, useState } from "react";
import { PageHeader } from "../PageHeader";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { boxFromProfile } from "@ares/engine";
import { activeOrders, calibrationFrom, MIN_OUTCOMES, suggestPatterns, type Memory, type Outcome } from "@ares/rellm";
import { useNav } from "../nav";
import { supabase } from "../supabase";
import { C, ui } from "../theme";

/**
 * Settings → What my brain knows (Hestia phase 1b, project doc "Hestia Spec" §2a). Everything this desk's brain holds:
 * standing orders, decisions it remembers, the track record from closed deals, and patterns it noticed. Each line can be
 * edited or deleted, and the whole brain can be reset. Calibration is shown, never hidden, and only applies at 3+ closed
 * deals; patterns are suggestions the user may act on in the Buy box, never applied on their own.
 */
type Row = { id: string; user_id: string; kind: Memory["kind"]; content: string; facts: Record<string, unknown>; created_at: string; edited_at: string | null };
type CalRow = { deal_id: string | null; metric: "rehab" | "arv" | "days"; estimate: number; actual: number; closed_at: string };

const KIND_LABEL: Record<Memory["kind"], string> = {
  order: "YOUR RULES",
  decision: "DEALS YOU DECIDED",
  pattern: "PATTERNS",
  voice: "HOW YOU WRITE",
  relationship: "PEOPLE",
};
const sentenceCase = (t: string) => t.charAt(0) + t.slice(1).toLowerCase();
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
    if (m.error || c.error) return setErr("Couldn't load this. Try again in a minute.");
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
    const [a, b, c] = await Promise.all([
      supabase.from("account_memory").update({ deleted_at: now }).is("deleted_at", null).eq("user_id", rows?.[0]?.user_id ?? nav.profile.id),
      supabase.from("account_calibration").delete().not("metric", "is", null),
      supabase.from("deal_closeouts").delete().not("ended", "is", null),
    ]);
    setBusy(false);
    setConfirmReset(false);
    if (a.error || b.error || c.error) return nav.toast("Couldn't clear it. Try again.");
    nav.toast("Cleared.");
    load();
  }

  const closedDeals = new Set(outcomes.map((o) => o.dealId)).size;

  if (nav.wide) {
    // the wide layout, to the redesign's mockup: what was learned on the left, your real numbers and suggestions on the right
    const KIND_ABOUT: Record<Memory["kind"], string> = {
      order: "Standing orders you gave your agents.",
      decision: "Max offers you approved and deals you passed on.",
      pattern: "What your decisions have in common.",
      voice: "How you word what you send.",
      relationship: "People your agents know you work with.",
    };
    const tile = [ui.card, { borderRadius: 28, padding: 24, gap: 4 }];
    const small = { paddingVertical: 8, paddingHorizontal: 16 };
    const n = memories.length;
    return (
      <View style={{ gap: 24 }}>
        <PageHeader
          above={
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Pressable onPress={() => nav.go({ tab: "me" })} accessibilityRole="link" hitSlop={8}>
                <Text style={{ color: C.gold, fontSize: 13, fontWeight: "600" }}>Settings</Text>
              </Pressable>
              <Text style={{ color: C.muted, fontSize: 13, fontWeight: "600" }}>/ What Acq.Desk has learned</Text>
            </View>
          }
          title={rows === null ? "What Acq.Desk has learned." : n === 0 ? "Yasuke hasn't learned anything yet." : `Yasuke keeps ${n} ${n === 1 ? "thing" : "things"} from how you buy.`}
          sub="Yasuke is the brain behind Acq.Desk. Your rules, your decisions and your real numbers: only your desk can see them. Edit or delete any of it. Your max offer formula never changes."
          right={
            rows !== null && (n > 0 || cal.length > 0) && !confirmReset ? (
              <Pressable style={[ui.ghost, { paddingVertical: 12, paddingHorizontal: 22 }]} onPress={() => setConfirmReset(true)} accessibilityRole="button">
                <Text style={ui.ghostText}>Clear all</Text>
              </Pressable>
            ) : undefined
          }
        />
        {err && <Text style={ui.error}>{err}</Text>}
        {rows === null && !err && <ActivityIndicator color={C.gold} />}
        {confirmReset && (
          <View style={[ui.card, { borderRadius: 22, borderColor: C.red, flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" }]}>
            <Text style={[ui.body, { flex: 1, minWidth: 260 }]}>This clears everything on this page. Your deals and buy box stay.</Text>
            <Pressable style={[ui.chip, { borderColor: C.red }]} onPress={reset} disabled={busy} accessibilityRole="button">
              <Text style={[ui.chipText, { color: C.red }]}>{busy ? "Clearing…" : "Yes, clear it"}</Text>
            </Pressable>
            <Pressable style={ui.chip} onPress={() => setConfirmReset(false)} accessibilityRole="button">
              <Text style={ui.chipText}>Keep it</Text>
            </Pressable>
          </View>
        )}
        {rows !== null && (
          <View style={{ flexDirection: "row", gap: 16, alignItems: "flex-start" }}>
            <View style={{ flex: 1.6, minWidth: 0, gap: 16 }}>
              {ORDER.filter((k) => memories.some((m) => m.kind === k)).map((k) => (
                <View key={k} style={tile}>
                  <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 20, fontWeight: "700" }}>{sentenceCase(KIND_LABEL[k])}</Text>
                  <Text style={[ui.note, { marginBottom: 8 }]}>{KIND_ABOUT[k]}</Text>
                  {(rows ?? [])
                    .filter((r) => r.kind === k)
                    .slice(0, 50)
                    .map((r) => (
                      <View key={r.id} style={{ borderTopColor: C.line, borderTopWidth: 1, paddingVertical: 14 }}>
                        {editing?.id === r.id ? (
                          <View style={{ gap: 8 }}>
                            <TextInput accessibilityLabel="Edit what Acq.Desk learned" style={ui.input} value={editing.text} onChangeText={(t) => setEditing({ id: r.id, text: t })} multiline placeholderTextColor={C.muted} />
                            <View style={{ flexDirection: "row", gap: 8 }}>
                              <Pressable style={[ui.button, small]} onPress={saveEdit} disabled={busy} accessibilityRole="button">
                                <Text style={[ui.buttonText, { fontSize: 13 }]}>Save</Text>
                              </Pressable>
                              <Pressable style={[ui.ghost, small]} onPress={() => setEditing(null)} accessibilityRole="button">
                                <Text style={[ui.ghostText, { fontSize: 13 }]}>Cancel</Text>
                              </Pressable>
                            </View>
                          </View>
                        ) : (
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                            <View style={{ flex: 1, gap: 2 }}>
                              <Text style={{ color: C.ink, fontSize: 15, fontWeight: "600", lineHeight: 21 }}>{r.content}</Text>
                              <Text style={{ color: C.muted, fontSize: 13 }}>
                                {shortDate(r.created_at)}
                                {r.edited_at ? " · edited" : ""}
                                {inactive.has(r.id) ? " · not followed (breaks an Acq.Desk rule)" : ""}
                              </Text>
                            </View>
                            <Pressable style={[ui.ghost, small]} onPress={() => setEditing({ id: r.id, text: r.content })} accessibilityRole="button">
                              <Text style={[ui.ghostText, { fontSize: 13 }]}>Edit</Text>
                            </Pressable>
                            <Pressable style={small} onPress={() => forget(r.id)} accessibilityRole="button">
                              <Text style={{ color: C.red, fontSize: 13, fontWeight: "600" }}>Delete</Text>
                            </Pressable>
                          </View>
                        )}
                      </View>
                    ))}
                </View>
              ))}
              {n === 0 && (
                <View style={tile}>
                  <Text style={ui.note}>Nothing yet. This fills in as you approve max offers, pass on deals and give your agents standing orders like "never text after 7 PM".</Text>
                </View>
              )}
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 16 }}>
              <View style={[ui.card, { borderRadius: 28, padding: 24, gap: 8, backgroundColor: C.hero, borderColor: C.heroLine }]}>
                <Text style={{ color: C.muted, fontSize: 13, fontWeight: "600" }}>Your real numbers</Text>
                {calibration.length === 0 ? (
                  <>
                    <Text style={{ color: C.ink, fontSize: 40, lineHeight: 44, fontWeight: "800", letterSpacing: -1.4 }}>{Math.min(closedDeals, MIN_OUTCOMES)} of {MIN_OUTCOMES}</Text>
                    <Text style={ui.body}>Close {MIN_OUTCOMES} deals and tap "What really happened" on each. Then you see how your real costs compare with our estimates.</Text>
                    <View style={{ height: 6, borderRadius: 3, backgroundColor: C.card, overflow: "hidden", marginVertical: 4 }}>
                      <View style={{ height: 6, borderRadius: 3, backgroundColor: C.fill, width: `${Math.round((Math.min(closedDeals, MIN_OUTCOMES) / MIN_OUTCOMES) * 100)}%` }} />
                    </View>
                  </>
                ) : (
                  calibration.map((c) => (
                    <Text key={c.metric} style={ui.body}>
                      {c.metric === "rehab" ? "Repairs" : c.metric === "arv" ? "Resale price" : "Days to close"}: your last {c.n} came in {pct(c.factor)}.
                    </Text>
                  ))
                )}
                <Text style={ui.note}>Your deals show this next to our estimate. Your max offer doesn't change.</Text>
              </View>
              {suggestions.length > 0 && (
                <View style={[tile, { gap: 10 }]}>
                  <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 20, fontWeight: "700" }}>Suggestions</Text>
                  {suggestions.map((s) => (
                    <Text key={s.text} style={ui.body}>{s.text}</Text>
                  ))}
                  <Pressable style={[ui.ghost, { alignSelf: "flex-start", paddingVertical: 11, paddingHorizontal: 20 }]} onPress={() => nav.go({ tab: "buybox" })} accessibilityRole="button">
                    <Text style={[ui.ghostText, { fontSize: 14 }]}>Open my buy box</Text>
                  </Pressable>
                  <Text style={ui.note}>Nothing changes unless you change your buy box.</Text>
                </View>
              )}
            </View>
          </View>
        )}
      </View>
    );
  }

  return (
    <View style={{ gap: 14 }}>
      <Pressable accessibilityRole="button" onPress={() => nav.go({ tab: "me" })} hitSlop={10}>
        <Text style={{ color: C.gold, fontWeight: "700" }}>‹ Settings</Text>
      </Pressable>
      <Text accessibilityRole="header" style={ui.h1}>What Acq.Desk has learned</Text>
      <Text style={ui.note}>
        Your agents learn how you work from what you approve, pass on and tell them. Only your desk can see this. Edit or delete anything here; nothing on this page changes a max offer on its own.
      </Text>
      {err && <Text style={ui.error}>{err}</Text>}
      {rows === null && !err && <ActivityIndicator color={C.gold} />}

      {rows !== null && (
        <>
          <View style={ui.card}>
            <Text style={ui.label}>Your real numbers</Text>
            {calibration.length === 0 ? (
              <Text style={ui.note}>
                {closedDeals === 0
                  ? `Close ${MIN_OUTCOMES} deals and tap "What really happened" on each. Then you'll see how your real costs compare to our estimates.`
                  : `${closedDeals} of ${MIN_OUTCOMES} closed deals recorded.`}
              </Text>
            ) : (
              calibration.map((c) => (
                <Text key={c.metric} style={ui.body}>
                  {c.metric === "rehab" ? "Repairs" : c.metric === "arv" ? "Resale price" : "Days to close"}: your last {c.n} came in {pct(c.factor)}.
                </Text>
              ))
            )}
            {calibration.some((c) => c.metric === "rehab") && (
              <Text style={ui.note}>Your deals show this next to our estimate. Your max offer doesn't change.</Text>
            )}
          </View>

          {suggestions.length > 0 && (
            <View style={ui.card}>
              <Text style={ui.label}>Suggestions</Text>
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
                        <TextInput accessibilityLabel="Edit what Acq.Desk learned" style={ui.input} value={editing.text} onChangeText={(t) => setEditing({ id: r.id, text: t })} multiline placeholderTextColor={C.muted} />
                        <View style={ui.row}>
                          <Pressable style={[ui.chip, ui.chipOn]} onPress={saveEdit} disabled={busy} accessibilityRole="button">
                            <Text style={ui.chipText}>Save</Text>
                          </Pressable>
                          <Pressable style={ui.chip} onPress={() => setEditing(null)} accessibilityRole="button">
                            <Text style={ui.chipText}>Cancel</Text>
                          </Pressable>
                        </View>
                      </>
                    ) : (
                      <>
                        <Text style={ui.body}>{r.content}</Text>
                        <Text style={ui.note}>
                          {shortDate(r.created_at)}
                          {r.edited_at ? " · edited" : ""}
                          {inactive.has(r.id) ? " · not followed (breaks an Acq.Desk rule)" : ""}
                        </Text>
                        <View style={ui.row}>
                          <Pressable style={ui.chip} onPress={() => setEditing({ id: r.id, text: r.content })} accessibilityRole="button">
                            <Text style={ui.chipText}>Edit</Text>
                          </Pressable>
                          <Pressable style={ui.chip} onPress={() => forget(r.id)} accessibilityRole="button">
                            <Text style={ui.chipText}>Delete</Text>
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
                <Text style={ui.body}>This clears everything on this page. Your deals and buy box stay.</Text>
                <View style={ui.row}>
                  <Pressable style={[ui.chip, { borderColor: C.red }]} onPress={reset} disabled={busy} accessibilityRole="button">
                    <Text style={[ui.chipText, { color: C.red }]}>{busy ? "Clearing…" : "Yes, clear it"}</Text>
                  </Pressable>
                  <Pressable style={ui.chip} onPress={() => setConfirmReset(false)} accessibilityRole="button">
                    <Text style={ui.chipText}>Keep it</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <Pressable style={ui.ghost} onPress={() => setConfirmReset(true)} accessibilityRole="button">
                <Text style={ui.ghostText}>Clear all</Text>
              </Pressable>
            ))}
        </>
      )}
    </View>
  );
}

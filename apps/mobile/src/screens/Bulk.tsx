import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, TextInput, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { parseAddressList } from "@ares/engine";
import { C, ui } from "../theme";
import { money, startDeal } from "../data";
import { useNav } from "../nav";
import { useVisiblePoll } from "../freshness";
import { useScreenshotMode } from "../privacy";
import { deleteRun, deskPlan, downloadRun, getRun, itemAnswer, linkDeal, listRuns, startBulk, type BulkItem, type BulkRun, type DeskPlan } from "../bulk";

type Level = BulkRun["rehab_level"];
const LEVELS: { key: Level; label: string }[] = [
  { key: "light", label: "Light" },
  { key: "medium", label: "Medium" },
  { key: "heavy", label: "Full gut" },
];
// read while rendering, so it follows the theme
const verdictColor = (v: "GO" | "VERIFY" | "PASS") => ({ GO: C.green, VERIFY: C.gold, PASS: C.red })[v];

async function readFile(): Promise<string | null> {
  const r = await DocumentPicker.getDocumentAsync({ type: ["text/csv", "text/plain", "text/comma-separated-values", "application/vnd.ms-excel"], copyToCacheDirectory: true });
  if (r.canceled || !r.assets?.[0]) return null;
  const uri = r.assets[0].uri;
  // web pickers give blob: URLs; native gives file:// paths (same as deal files)
  return Platform.OS === "web" ? (await fetch(uri)).text() : new File(uri).text();
}

/**
 * BULK ANALYZE (Acq.Desk Pro, Dec 16; migration 0047). Paste or upload a list of addresses; every house gets the same
 * answer as a single analysis (value from dated county sales, repairs, max offer from your buy box, the Analyst's
 * verdict), worked in the background so a long list never times out. GO first, then the highest max offer. Add any
 * row to the pipeline as a normal deal, or download the list as CSV.
 */
export default function Bulk() {
  const nav = useNav();
  const hide = useScreenshotMode();
  const [plan, setPlan] = useState<DeskPlan | null | undefined>(undefined);
  const [runs, setRuns] = useState<BulkRun[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [level, setLevel] = useState<Level>("medium");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const loadRuns = useCallback(() => {
    listRuns().then(setRuns).catch((e) => setErr(e instanceof Error ? e.message : "Your lists didn't load."));
  }, []);
  useEffect(() => {
    deskPlan().then(setPlan).catch(() => setPlan(null));
    loadRuns();
  }, [loadRuns, nav.version]);
  useVisiblePoll(() => {
    if (runs?.some((r) => r.status !== "done")) loadRuns();
  }, 5000, [runs]);

  const cap = plan?.bulk_rows ?? 0;
  const parsed = useMemo(() => parseAddressList(text, cap || 500), [text, cap]);

  async function upload() {
    setErr(null);
    try {
      const t = await readFile();
      if (t != null) setText(t);
    } catch {
      setErr("That file didn't open. Save it as CSV and try again.");
    }
  }

  async function start() {
    if (!parsed.rows.length) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await startBulk(parsed.rows, name.trim(), level);
      setText("");
      setName("");
      nav.toast(`Analyzing ${r.total.toLocaleString()} addresses`);
      setOpen(r.id);
      loadRuns();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't start the list.");
    } finally {
      setBusy(false);
    }
  }

  if (plan === undefined) return <ActivityIndicator color={C.gold} />;
  if (open) return <RunView id={open} hide={hide} onBack={() => { setOpen(null); loadRuns(); }} canWrite={plan?.role !== "viewer"} />;

  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 4 }}>
        <Text style={ui.label}>BULK ANALYZE</Text>
        <Text style={ui.note}>
          Paste or upload a list of addresses. Every house gets the full analysis: fixed-up value from dated county sales, repairs, your max offer and the Analyst's verdict.
        </Text>
      </View>

      {cap <= 0 ? (
        <View style={ui.card}>
          <Text style={ui.body}>Bulk analyze comes with Acq.Desk Pro: up to 500 addresses a list.</Text>
          {plan?.role === "owner" && (
            <Pressable onPress={() => nav.go({ tab: "billing" })} accessibilityRole="link">
              <Text style={[ui.note, { color: C.gold }]}>See plans →</Text>
            </Pressable>
          )}
        </View>
      ) : plan?.role === "viewer" ? (
        <View style={ui.card}>
          <Text style={ui.body}>You have view-only access, so you can open the desk's lists but not start one.</Text>
        </View>
      ) : (
        <View style={ui.card}>
          <Text style={ui.label}>NEW LIST</Text>
          <TextInput accessibilityLabel="Addresses, one per line"
            style={[ui.input, { minHeight: 140, textAlignVertical: "top", fontSize: 15 }]}
            placeholder={"One address per line, like:\n123 Main St, Detroit, MI 48202\n456 Oak Ave 48207\nor paste rows from a spreadsheet"}
            placeholderTextColor={C.muted}
            value={text}
            onChangeText={setText}
            multiline
            editable={!busy}
            autoCapitalize="words"
          />
          <View style={[ui.row, { flexWrap: "wrap" }]}>
            <Pressable style={ui.chip} onPress={upload} disabled={busy} accessibilityRole="button">
              <Text style={ui.chipText}>UPLOAD CSV</Text>
            </Pressable>
            {text.trim() ? (
              <Text style={ui.note}>
                {parsed.rows.length.toLocaleString()} address{parsed.rows.length === 1 ? "" : "es"} ready
                {parsed.skipped ? ` · ${parsed.skipped} skipped (repeats or not a street address)` : ""}
                {parsed.over ? ` · ${parsed.over} over the ${cap.toLocaleString()} limit` : ""}
              </Text>
            ) : null}
          </View>
          <TextInput accessibilityLabel="Name this list" style={ui.input} placeholder="Name this list (optional)" placeholderTextColor={C.muted} value={name} onChangeText={setName} editable={!busy} />
          <Text style={ui.note}>Repairs for every house on this list:</Text>
          <View style={[ui.row, { flexWrap: "wrap" }]}>
            {LEVELS.map((l) => (
              <Pressable key={l.key} style={[ui.chip, level === l.key && ui.chipOn]} onPress={() => setLevel(l.key)} accessibilityRole="radio" accessibilityState={{ selected: level === l.key }}>
                <Text style={[ui.chipText, level === l.key && { color: C.gold }]}>{l.label.toUpperCase()}</Text>
              </Pressable>
            ))}
          </View>
          <Pressable style={[ui.button, (!parsed.rows.length || busy) && { opacity: 0.6 }]} onPress={start} disabled={busy || !parsed.rows.length} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>ANALYZE {parsed.rows.length ? parsed.rows.length.toLocaleString() : ""} ADDRESSES</Text>}
          </Pressable>
          <Text style={ui.note}>Max offers use your buy box. Nothing is sent to anyone.</Text>
        </View>
      )}

      {err && <Text style={ui.error}>{err}</Text>}

      {runs && runs.length > 0 && <Text style={ui.label}>YOUR LISTS</Text>}
      {runs?.map((r) => (
        <Pressable key={r.id} style={[ui.card, ui.between]} onPress={() => setOpen(r.id)} accessibilityRole="button">
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: C.ink, fontSize: 16, fontWeight: "700" }}>{r.name}</Text>
            <Text style={ui.note}>
              {r.status === "done"
                ? `${r.done.toLocaleString()} valued${r.failed ? ` · ${r.failed} couldn't be valued` : ""}`
                : `${(r.done + r.failed).toLocaleString()} of ${r.total.toLocaleString()} done…`}{" "}
              · {new Date(r.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
            </Text>
          </View>
          {r.status !== "done" ? <ActivityIndicator color={C.gold} /> : <Text style={{ color: C.gold, fontWeight: "800" }}>OPEN →</Text>}
        </Pressable>
      ))}
    </View>
  );
}

function RunView({ id, hide, onBack, canWrite }: { id: string; hide: boolean; onBack: () => void; canWrite: boolean }) {
  const nav = useNav();
  const [data, setData] = useState<{ run: BulkRun; items: BulkItem[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "GO" | "VERIFY" | "PASS" | "failed">("all");

  const load = useCallback(() => {
    getRun(id).then(setData).catch((e) => setErr(e instanceof Error ? e.message : "That list didn't load."));
  }, [id]);
  useEffect(load, [load]);
  useVisiblePoll(() => {
    if (data && data.run.status !== "done") load();
  }, 4000, [data]);

  async function add(item: BulkItem) {
    setAdding(item.id);
    setErr(null);
    try {
      const a = await itemAnswer(item.id);
      if (!a) throw new Error("This row has no numbers to start a deal from.");
      const deal = await startDeal(a, data?.run.rehab_level ?? "medium");
      await linkDeal(item.id, deal.id);
      nav.touch();
      nav.go({ tab: "deals", dealId: deal.id });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't add it to the pipeline.");
    } finally {
      setAdding(null);
    }
  }

  async function remove() {
    try {
      await deleteRun(id);
      onBack();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't delete that list.");
    }
  }

  if (!data) return err ? <Text style={ui.error}>{err}</Text> : <ActivityIndicator color={C.gold} />;
  const { run, items } = data;
  const counts = {
    GO: items.filter((i) => i.result?.verdict === "GO").length,
    VERIFY: items.filter((i) => i.result?.verdict === "VERIFY").length,
    PASS: items.filter((i) => i.result?.verdict === "PASS").length,
    failed: items.filter((i) => i.status === "failed").length,
  };
  const shown = items.filter((i) => (filter === "all" ? true : filter === "failed" ? i.status === "failed" : i.result?.verdict === filter));
  const finished = run.done + run.failed;

  return (
    <View style={{ gap: 14 }}>
      <Pressable onPress={onBack} accessibilityRole="link">
        <Text style={[ui.note, { color: C.gold }]}>← All lists</Text>
      </Pressable>
      <View style={{ gap: 4 }}>
        <Text style={ui.h2}>{run.name}</Text>
        <Text style={ui.note}>
          {run.status === "done" ? `Finished: ${run.done.toLocaleString()} valued` : `${finished.toLocaleString()} of ${run.total.toLocaleString()} done, the rest are being valued now`}
          {run.failed ? ` · ${run.failed} couldn't be valued` : ""} · {LEVELS.find((l) => l.key === run.rehab_level)?.label ?? "Medium"} repairs
        </Text>
        {run.status !== "done" && (
          <View style={{ height: 6, backgroundColor: C.sunk, borderRadius: 3, overflow: "hidden" }}>
            <View style={{ height: 6, width: `${Math.round((finished / Math.max(1, run.total)) * 100)}%`, backgroundColor: C.gold }} />
          </View>
        )}
      </View>

      <View style={[ui.row, { flexWrap: "wrap" }]}>
        {(["all", "GO", "VERIFY", "PASS", "failed"] as const).map((f) => (
          <Pressable key={f} style={[ui.chip, filter === f && ui.chipOn]} onPress={() => setFilter(f)} accessibilityRole="radio" accessibilityState={{ selected: filter === f }}>
            <Text style={[ui.chipText, filter === f && { color: C.gold }]}>
              {f === "all" ? `ALL ${items.length}` : f === "failed" ? `NOT VALUED ${counts.failed}` : `${f} ${counts[f]}`}
            </Text>
          </Pressable>
        ))}
        {Platform.OS === "web" && (
          <Pressable
            style={ui.chip}
            onPress={() => {
              try {
                const n = downloadRun(run, items);
                nav.toast(`Downloaded ${n.toLocaleString()} rows`);
              } catch (e) {
                setErr(e instanceof Error ? e.message : "Download didn't work.");
              }
            }}
            accessibilityRole="button"
          >
            <Text style={ui.chipText}>DOWNLOAD CSV</Text>
          </Pressable>
        )}
      </View>

      {err && <Text style={ui.error}>{err}</Text>}

      {shown.map((i) => {
        const r = i.result;
        return (
          <View key={i.id} style={ui.card}>
            <View style={ui.between}>
              <Text style={{ color: C.ink, fontSize: 15, fontWeight: "700", flex: 1 }}>
                {hide ? "Address hidden" : r?.address ?? i.address} {r?.zip ?? i.zip ?? ""}
              </Text>
              {r ? (
                <Text style={[ui.chipText, { color: verdictColor(r.verdict) }]}>{r.verdict}</Text>
              ) : i.status === "failed" ? (
                <Text style={[ui.chipText, { color: C.muted }]}>NOT VALUED</Text>
              ) : (
                <ActivityIndicator color={C.gold} size="small" />
              )}
            </View>
            {r ? (
              <>
                <Text style={ui.body}>
                  Max offer <Text style={{ fontWeight: "800", color: C.hot }}>{money(r.maxOffer)}</Text> · worth {money(r.lowArv)}–{money(r.highArv)} fixed up · repairs {money(r.rehab)}
                  {r.fee ? ` · ${money(r.fee)} fee built in` : ""}
                </Text>
                <Text style={ui.note}>
                  {r.why}. {r.buyersNearby ? `${r.buyersNearby} cash buyer${r.buyersNearby === 1 ? "" : "s"} bought within a mile.` : ""}
                </Text>
                {i.deal_id ? (
                  <Pressable onPress={() => nav.go({ tab: "deals", dealId: i.deal_id! })} accessibilityRole="link">
                    <Text style={[ui.note, { color: C.gold }]}>In your pipeline: open the deal →</Text>
                  </Pressable>
                ) : canWrite ? (
                  <Pressable style={[ui.chip, { alignSelf: "flex-start" }]} onPress={() => add(i)} disabled={adding === i.id} accessibilityRole="button">
                    {adding === i.id ? <ActivityIndicator color={C.gold} size="small" /> : <Text style={ui.chipText}>ADD TO PIPELINE</Text>}
                  </Pressable>
                ) : null}
              </>
            ) : i.status === "failed" ? (
              <Text style={ui.note}>{i.error ?? "Couldn't value this one."}</Text>
            ) : (
              <Text style={ui.note}>Waiting for the county's sales…</Text>
            )}
          </View>
        );
      })}

      {canWrite && run.status === "done" && (
        <Pressable onPress={remove} accessibilityRole="button" style={{ alignSelf: "flex-start" }}>
          <Text style={[ui.note, { color: C.red }]}>Delete this list</Text>
        </Pressable>
      )}
    </View>
  );
}

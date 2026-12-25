import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader, Segmented } from "../PageHeader";
import Table, { Cell } from "./web/Table";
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
  if (nav.wide) {
    // the wide layout, to the redesign's mockup: a new list and your lists on the left, the open list as a table on the right
    const shownId = open ?? runs?.[0]?.id ?? null;
    const canStart = cap > 0 && plan?.role !== "viewer";
    const tile = [ui.card, { borderRadius: 28, padding: 24, gap: 12 }];
    return (
      <View style={{ gap: 24 }}>
        <PageHeader
          above={
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Pressable onPress={() => nav.go({ tab: "me" })} accessibilityRole="link" hitSlop={8}>
                <Text style={{ color: C.gold, fontSize: 13, fontWeight: "600" }}>Settings</Text>
              </Pressable>
              <Text style={{ color: C.muted, fontSize: 13, fontWeight: "600" }}>/ Bulk analyze</Text>
            </View>
          }
          title="Value a whole list at once."
          sub={cap > 0 ? `Up to ${cap.toLocaleString("en-US")} addresses a list. Max offers use your buy box. Nothing is sent to anyone.` : "Bulk analyze comes with Acq.Desk Pro: up to 500 addresses a list."}
        />
        {err && <Text style={ui.error}>{err}</Text>}
        <View style={{ flexDirection: "row", gap: 16, alignItems: "flex-start" }}>
          <View style={{ width: 380, gap: 16 }}>
            {canStart ? (
              <View style={tile}>
                <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 20, fontWeight: "700" }}>New list</Text>
                <View style={{ gap: 4 }}>
                  <Text style={ui.note}>Name this list (optional)</Text>
                  <TextInput accessibilityLabel="Name this list" style={ui.input} value={name} onChangeText={setName} editable={!busy} />
                </View>
                <View style={{ gap: 4 }}>
                  <Text style={ui.note}>Addresses, one per line</Text>
                  <TextInput
                    accessibilityLabel="Addresses, one per line"
                    style={[ui.input, { minHeight: 150, textAlignVertical: "top", fontSize: 15 }]}
                    placeholder={"123 Main St, Detroit, MI 48202\n456 Oak Ave 48207\nor paste rows from a spreadsheet"}
                    placeholderTextColor={C.muted}
                    value={text}
                    onChangeText={setText}
                    multiline
                    editable={!busy}
                    autoCapitalize="words"
                  />
                </View>
                {text.trim() ? (
                  <Text style={ui.note}>
                    {parsed.rows.length.toLocaleString()} address{parsed.rows.length === 1 ? "" : "es"} ready
                    {parsed.skipped ? ` · ${parsed.skipped} skipped (repeats or not a street address)` : ""}
                    {parsed.over ? ` · ${parsed.over} over the ${cap.toLocaleString()} limit` : ""}
                  </Text>
                ) : null}
                <View style={{ gap: 6 }}>
                  <Text style={ui.note}>Repairs for every house on this list</Text>
                  <Segmented options={LEVELS.map((l) => [l.key, l.label] as const)} value={level} onChange={setLevel} />
                </View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  <Pressable style={[ui.button, { paddingHorizontal: 22 }, (!parsed.rows.length || busy) && { opacity: 0.6 }]} onPress={start} disabled={busy || !parsed.rows.length} accessibilityRole="button">
                    {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Analyze the list</Text>}
                  </Pressable>
                  <Pressable style={[ui.ghost, { paddingVertical: 14, paddingHorizontal: 22 }]} onPress={upload} disabled={busy} accessibilityRole="button">
                    <Text style={ui.ghostText}>Upload CSV</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <View style={tile}>
                <Text style={ui.body}>{cap <= 0 ? "Bulk analyze comes with Acq.Desk Pro: up to 500 addresses a list." : "You have view-only access, so you can open the desk's lists but not start one."}</Text>
                {cap <= 0 && plan?.role === "owner" && (
                  <Pressable onPress={() => nav.go({ tab: "billing" })} accessibilityRole="link">
                    <Text style={[ui.note, { color: C.gold }]}>See plans →</Text>
                  </Pressable>
                )}
              </View>
            )}
            {runs && runs.length > 0 && (
              <View style={[tile, { padding: 12, gap: 4 }]}>
                <Text style={{ color: C.muted, fontSize: 13, fontWeight: "600", paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4 }}>Your lists</Text>
                {runs.map((r) => (
                  <Pressable key={r.id} onPress={() => setOpen(r.id)} accessibilityRole="button" accessibilityState={{ selected: shownId === r.id }} style={[{ borderRadius: 16, paddingVertical: 12, paddingHorizontal: 12, gap: 2, borderWidth: 1, borderColor: "transparent" }, shownId === r.id && { backgroundColor: C.hero, borderColor: C.heroLine }]}>
                    <Text style={{ color: C.ink, fontSize: 15, fontWeight: "700" }} numberOfLines={1}>{r.name}</Text>
                    <Text style={{ color: C.muted, fontSize: 13 }} numberOfLines={1}>
                      {new Date(r.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })} · {r.total.toLocaleString("en-US")} addresses · {r.status === "done" ? "finished" : `${(r.done + r.failed).toLocaleString("en-US")} done`}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            {shownId ? (
              <RunView key={shownId} id={shownId} hide={hide} embedded onBack={() => { setOpen(null); loadRuns(); }} canWrite={plan?.role !== "viewer"} />
            ) : (
              <View style={[tile, { alignItems: "center", justifyContent: "center", minHeight: 260, backgroundColor: C.sunk, borderStyle: "dashed" }]}>
                <Text style={ui.note}>{runs === null ? "Loading your lists…" : "Your first list's results show here."}</Text>
              </View>
            )}
          </View>
        </View>
      </View>
    );
  }
  if (open) return <RunView id={open} hide={hide} onBack={() => { setOpen(null); loadRuns(); }} canWrite={plan?.role !== "viewer"} />;

  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 4 }}>
        <Text style={ui.label}>Bulk analyze</Text>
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
          <Text style={ui.label}>New list</Text>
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
              <Text style={ui.chipText}>Upload CSV</Text>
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
                <Text style={[ui.chipText, level === l.key && ui.chipOnText]}>{l.label}</Text>
              </Pressable>
            ))}
          </View>
          <Pressable style={[ui.button, (!parsed.rows.length || busy) && { opacity: 0.6 }]} onPress={start} disabled={busy || !parsed.rows.length} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Analyze {parsed.rows.length ? parsed.rows.length.toLocaleString() : ""} addresses</Text>}
          </Pressable>
          <Text style={ui.note}>Max offers use your buy box. Nothing is sent to anyone.</Text>
        </View>
      )}

      {err && <Text style={ui.error}>{err}</Text>}

      {runs && runs.length > 0 && <Text style={ui.label}>Your lists</Text>}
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

function RunView({ id, hide, onBack, canWrite, embedded = false }: { id: string; hide: boolean; onBack: () => void; canWrite: boolean; embedded?: boolean }) {
  const nav = useNav();
  const [data, setData] = useState<{ run: BulkRun; items: BulkItem[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "GO" | "VERIFY" | "PASS" | "failed">("all");
  const [rows, setRows] = useState(50);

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

  if (embedded) {
    const pill = (v: string) => (
      <View style={[{ alignSelf: "flex-start", paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1 }, v === "GO" ? { backgroundColor: C.fill, borderColor: C.gold } : { borderColor: v === "PASS" ? C.line : C.steel, backgroundColor: v === "PASS" ? C.sunk : "transparent" }]}>
        <Text style={{ color: v === "GO" ? C.onFill : C.ink, fontSize: 11, fontWeight: "800", letterSpacing: 0.6 }}>{v}</Text>
      </View>
    );
    return (
      <View style={[ui.card, { borderRadius: 28, padding: 24, gap: 14 }]}>
        <View style={[ui.between, { alignItems: "flex-start", gap: 12 }]}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 20, fontWeight: "700" }}>{run.name}</Text>
            <Text style={ui.note}>
              {run.status === "done" ? `Finished: ${run.done.toLocaleString()} valued` : `${finished.toLocaleString()} of ${run.total.toLocaleString()} done, the rest are being valued now`}
              {run.failed ? `, ${run.failed} not valued` : ""}. {LEVELS.find((l) => l.key === run.rehab_level)?.label ?? "Medium"} repairs. Best first.
            </Text>
          </View>
          <Pressable
            style={[ui.ghost, { paddingVertical: 11, paddingHorizontal: 20 }]}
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
            <Text style={[ui.ghostText, { fontSize: 14 }]}>Download CSV</Text>
          </Pressable>
        </View>
        {run.status !== "done" && (
          <View style={{ height: 6, backgroundColor: C.sunk, borderRadius: 3, overflow: "hidden" }}>
            <View style={{ height: 6, width: `${Math.round((finished / Math.max(1, run.total)) * 100)}%`, backgroundColor: C.fill }} />
          </View>
        )}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {(["all", "GO", "VERIFY", "PASS", "failed"] as const).map((f) => (
            <Pressable key={f} style={[ui.chip, filter === f && ui.chipOn]} onPress={() => setFilter(f)} accessibilityRole="radio" accessibilityState={{ selected: filter === f }}>
              <Text style={[ui.chipText, filter === f && ui.chipOnText]}>
                {f === "all" ? "All" : f === "failed" ? "Not valued" : f}
                <Text style={{ fontWeight: "400", opacity: 0.75 }}> {f === "all" ? items.length : counts[f]}</Text>
              </Text>
            </Pressable>
          ))}
        </View>
        {err && <Text style={ui.error}>{err}</Text>}
        <Table
          bare
          rows={shown}
          rowKey={(i) => i.id}
          limit={rows}
          columns={[
            { key: "address", label: "Address", flex: 2.2, render: (i) => <Cell strong>{hide ? "Address hidden" : `${i.result?.address ?? i.address}${i.result?.zip ?? i.zip ? `, ${i.result?.zip ?? i.zip}` : ""}`}</Cell> },
            { key: "verdict", label: "Verdict", flex: 1, render: (i) => (i.result ? pill(i.result.verdict) : <Cell color={C.muted}>{i.status === "failed" ? "Not valued" : "Valuing"}</Cell>) },
            { key: "worth", label: "Worth fixed up", align: "right", render: (i) => <Cell>{i.result ? money(i.result.lowArv) : "—"}</Cell> },
            { key: "repairs", label: "Repairs", align: "right", render: (i) => <Cell>{i.result ? money(i.result.rehab) : "—"}</Cell> },
            { key: "max", label: "Max offer", align: "right", render: (i) => <Cell strong>{i.result ? money(i.result.maxOffer) : "—"}</Cell> },
            { key: "buyers", label: "Buyers nearby", align: "right", render: (i) => <Cell>{i.result ? i.result.buyersNearby ?? 0 : "—"}</Cell> },
            {
              key: "act", label: "", flex: 1.1, align: "right",
              render: (i) =>
                i.deal_id ? (
                  <Pressable style={[ui.ghost, { paddingVertical: 8, paddingHorizontal: 14, backgroundColor: C.card }]} onPress={() => nav.go({ tab: "deals", dealId: i.deal_id! })} accessibilityRole="button">
                    <Text style={[ui.ghostText, { fontSize: 13 }]}>In pipeline</Text>
                  </Pressable>
                ) : i.result && canWrite ? (
                  <Pressable style={[i.result.verdict === "PASS" ? ui.ghost : ui.button, { paddingVertical: 9, paddingHorizontal: 16 }, i.result.verdict === "PASS" && { backgroundColor: C.card }]} onPress={() => add(i)} disabled={adding === i.id} accessibilityRole="button" accessibilityLabel="Add to pipeline">
                    {adding === i.id ? <ActivityIndicator color={C.gold} size="small" /> : <Text style={[i.result.verdict === "PASS" ? ui.ghostText : ui.buttonText, { fontSize: 13 }]}>Add</Text>}
                  </Pressable>
                ) : i.status === "failed" ? (
                  <Cell color={C.muted}>{i.error ?? "Couldn't value it"}</Cell>
                ) : null,
            },
          ]}
        />
        {shown.length > rows && (
          <Pressable accessibilityRole="button" onPress={() => setRows(rows + 100)} style={[ui.ghost, { alignSelf: "center", paddingHorizontal: 28 }]}>
            <Text style={ui.ghostText}>Show {Math.min(100, shown.length - rows)} more</Text>
          </Pressable>
        )}
        {canWrite && (
          <Pressable onPress={remove} accessibilityRole="button" style={{ alignSelf: "flex-start" }}>
            <Text style={[ui.note, { color: C.red }]}>Delete this list</Text>
          </Pressable>
        )}
      </View>
    );
  }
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
            <View style={{ height: 6, width: `${Math.round((finished / Math.max(1, run.total)) * 100)}%`, backgroundColor: C.fill }} />
          </View>
        )}
      </View>

      <View style={[ui.row, { flexWrap: "wrap" }]}>
        {(["all", "GO", "VERIFY", "PASS", "failed"] as const).map((f) => (
          <Pressable key={f} style={[ui.chip, filter === f && ui.chipOn]} onPress={() => setFilter(f)} accessibilityRole="radio" accessibilityState={{ selected: filter === f }}>
            <Text style={[ui.chipText, filter === f && ui.chipOnText]}>
              {f === "all" ? `All ${items.length}` : f === "failed" ? `Not valued ${counts.failed}` : `${f} ${counts[f]}`}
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
            <Text style={ui.chipText}>Download CSV</Text>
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
                <Text style={[ui.chipText, { color: C.muted }]}>Not valued</Text>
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
                    {adding === i.id ? <ActivityIndicator color={C.gold} size="small" /> : <Text style={ui.chipText}>Add to pipeline</Text>}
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

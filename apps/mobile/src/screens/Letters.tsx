import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { labelsHtml, letterMissing, lettersHtml, ownerLetters, type OwnerLetter } from "@ares/engine";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { lettersDue, lettersMailed, stopLetters } from "../data";
import { CAN_PRINT, printHtml } from "../print";
import { useScreenshotMode } from "../privacy";
import AgentTag from "../AgentTag";
import SenderCard, { useSender } from "./SenderCard";

const SIZES = [10, 25, 50, 100];

/**
 * Letters to owners, on Leads for investors and wholesalers. Envoy writes one per owner; the user prints, signs, stamps and
 * mails them, then says so. AcqDesk mails nothing and charges nothing. Who is due is decided by `letters_due` (0084).
 */
export default function Letters() {
  const nav = useNav(), sender = useSender(), hide = useScreenshotMode();
  const mode = nav.app.mode === "wholesaler" ? "wholesaler" : "investor";
  const off = nav.sample || nav.app.mode === "homebuyer";
  const [open, setOpen] = useState(false);
  const [size, setSize] = useState(25);
  const [due, setDue] = useState<Awaited<ReturnType<typeof lettersDue>>>(null);
  const [printed, setPrinted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!off) setDue(await lettersDue(size).catch(() => null));
  }, [size, off]);
  useEffect(() => {
    load();
  }, [load, nav.version]);

  if (off || !due || (!due.owners && !msg)) return null;
  const missing = letterMissing(sender);
  const { letters, skipped } = missing.length ? { letters: [] as OwnerLetter[], skipped: 0 } : ownerLetters(due.rows, sender, mode);
  const viewer = nav.profile.team?.my_role === "viewer";

  const act = async (f: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    try {
      await f();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "That didn't work. Try again.");
    }
    setBusy(false);
  };
  const Btn = ({ text, onPress, quiet }: { text: string; onPress: () => void; quiet?: boolean }) => (
    <Pressable style={[quiet ? ui.ghost : ui.button, { paddingHorizontal: 20 }, busy && { opacity: 0.6 }]} onPress={onPress} disabled={busy} accessibilityRole="button">
      <Text style={quiet ? ui.ghostText : ui.buttonText}>{text}</Text>
    </Pressable>
  );
  const n = letters.length, first = letters[0];

  return (
    <View style={[ui.card, { gap: 12 }]}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 320, gap: 4 }}>
          <AgentTag agent="envoy" />
          <Text style={{ color: C.ink, fontSize: 20, fontWeight: "800" }}>
            {due.owners ? `${due.owners.toLocaleString("en-US")} ${due.owners === 1 ? "owner" : "owners"} to write to` : "Every owner who fits has a letter on the way"}
          </Text>
          <Text style={ui.note}>Envoy writes a letter to each owner who fits your buy box. You print, sign and mail them.</Text>
        </View>
        {due.owners > 0 && <Btn text={open ? "Close" : "Write to owners"} quiet={open} onPress={() => setOpen(!open)} />}
      </View>
      {msg && <Text style={ui.note}>{msg}</Text>}
      {open && due.owners > 0 && (missing.length ? <SenderCard /> : (
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Text style={ui.label}>How many</Text>
            {SIZES.map((s) => (
              <Pressable key={s} style={[ui.chip, size === s && ui.chipOn]} onPress={() => { setSize(s); setPrinted(false); }} accessibilityRole="button" accessibilityState={{ selected: size === s }}>
                <Text style={[ui.chipText, size === s && ui.chipOnText]}>{s}</Text>
              </Pressable>
            ))}
          </View>
          {first && !hide && (
            <View style={{ gap: 10, borderWidth: 1, borderColor: C.line, borderRadius: 18, padding: 18 }}>
              <Text style={ui.label}>The first one</Text>
              <Text style={ui.body}>{first.to.join("\n")}</Text>
              <Text style={ui.body}>{first.body}</Text>
              {!viewer && <Pressable onPress={() => act(async () => { for (const h of due.rows.filter((r) => first.ids.includes(r.id))) await stopLetters(h.address); setPrinted(false); await load(); })} disabled={busy} accessibilityRole="button">
                <Text style={[ui.note, { color: C.gold }]}>Never write to this owner</Text>
              </Pressable>}
            </View>
          )}
          {n === 0 ? <Text style={ui.note}>None of these addresses can be printed on an envelope.</Text> : CAN_PRINT ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
              <Btn text={`Print ${n} ${n === 1 ? "letter" : "letters"}`} onPress={() => act(async () => { await printHtml(lettersHtml(letters, sender)); setPrinted(true); })} />
              <Btn text="Print address labels" quiet onPress={() => act(() => printHtml(labelsHtml(letters)))} />
              {printed && !viewer && <Btn text={n === 1 ? "I mailed it" : `I mailed all ${n}`} quiet onPress={() => act(async () => {
                const done = await lettersMailed(letters.flatMap((l) => l.ids));
                setPrinted(false);
                setMsg(`Saved: ${done.toLocaleString("en-US")} ${done === 1 ? "house" : "houses"} marked as written to. They come back in 30 days if nobody has answered, for 3 letters at most.`);
                await load();
              })} />}
              {busy && <ActivityIndicator color={C.gold} />}
            </View>
          ) : <Text style={ui.note}>Open acqdesk.app on a computer to print them.</Text>}
          <Text style={ui.note}>
            One letter per owner, even with several houses. No price ever goes in writing. Labels are 30 to a sheet, 1 by 2 5/8 inches; print both at 100% size. Postage is yours. Some states have rules on letters like these: check yours.
            {skipped ? ` ${skipped} ${skipped === 1 ? "house was" : "houses were"} left out: the county's mailing address isn't complete.` : ""}
          </Text>
        </View>
      ))}
    </View>
  );
}

import { cityLine, dollars, niceDate, nicePhone } from "../format";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNav } from "../nav";
import { AGENTS, C, ui } from "../theme";
import {
  addFollowup,
  addParty,
  ago,
  completeFollowup,
  expectedFee,
  getDealRow,
  listEvents,
  listParties,
  logEvent,
  money,
  removeParty,
  setStage,
  shortDate,
  STAGES,
  stageLabel,
  updateDeal,
  upcomingFollowups,
  type DealEvent,
  type DealRow,
  type Party,
} from "../data";
import { paperwork } from "../compose";
import * as ImagePicker from "expo-image-picker";
import { addPhotos } from "../deal";
import DealPackage from "./DealPackage";
import Buyers from "./Buyers";
import { stageColor } from "./Deals";

const toInt = (s: string) => {
  const d = s.replace(/[^\d]/g, "");
  return d ? parseInt(d, 10) : null;
};

/** One deal from analysis to closed. The next action is always the big button at the top. */
export default function DealScreen({ id }: { id: string }) {
  const nav = useNav();
  const [deal, setDeal] = useState<DealRow | null | undefined>(undefined);
  const [events, setEvents] = useState<DealEvent[]>([]);
  const [followups, setFollowups] = useState<DealEvent[]>([]);
  const [parties, setParties] = useState<Party[]>([]);

  const reload = useCallback(async () => {
    const [d, e, f, p] = await Promise.all([getDealRow(id), listEvents(id), upcomingFollowups(id), listParties(id)]);
    setDeal(d);
    setEvents(e.filter((x) => x.kind !== "followup"));
    setFollowups(f);
    setParties(p);
  }, [id]);

  useEffect(() => {
    reload();
  }, [reload]);

  const onDeal = (d: DealRow) => {
    setDeal(d);
    nav.touch();
    reload();
  };

  if (deal === undefined) return <ActivityIndicator color={C.gold} style={{ marginTop: 40 }} />;
  if (deal === null)
    return (
      <View style={{ gap: 12 }}>
        <Back />
        <Text style={ui.body}>This deal isn't available.</Text>
      </View>
    );

  const fee = expectedFee(deal);
  const stageIndex = STAGES.findIndex((s) => s.key === deal.stage);

  return (
    <View style={{ gap: 14 }}>
      <Back />
      <View>
        <Text style={[ui.chipText, { color: stageColor(deal.stage) }]}>{stageLabel(deal.stage).toUpperCase()}</Text>
        <Text style={[ui.h1, { fontSize: 26 }]}>{deal.address}</Text>
        <Text style={ui.note}>
          {cityLine(deal.zip)}{deal.sqft ? ` · ${deal.sqft.toLocaleString("en-US")} sq ft` : ""}{deal.year_built ? ` · built ${deal.year_built}` : ""}
        </Text>
      </View>

      {/* stage stepper */}
      <View style={{ flexDirection: "row", gap: 3 }}>
        {STAGES.map((s, i) => (
          <View key={s.key} style={{ flex: 1, height: 5, backgroundColor: deal.stage === "dead" ? C.line : i <= stageIndex ? C.gold : C.line }} />
        ))}
      </View>

      {!nav.wide && <QuickBar deal={deal} parties={parties} onDeal={onDeal} reload={reload} />}

      <NextAction deal={deal} parties={parties} onDeal={onDeal} />

      <View style={{ flexDirection: nav.wide ? "row" : "column", gap: 14, alignItems: "flex-start" }}>
        <View style={{ flex: 1, gap: 14, width: "100%" }}>
          <Numbers deal={deal} fee={fee} onDeal={onDeal} />
          <Section title="DOCUMENTS" agent="CLOSER">
            <DealPackage deal={deal} onDeal={onDeal} />
          </Section>
          <Section title="BUYERS · YOUR LIST + WITHIN 1 MILE" agent="MATCHMAKER">
            <Buyers deal={deal} onDeal={onDeal} />
          </Section>
        </View>
        <View style={{ flex: 1, gap: 14, width: "100%" }}>
          <Followups deal={deal} items={followups} reload={reload} />
          <Parties deal={deal} parties={parties} reload={reload} />
          <Activity deal={deal} events={events} reload={reload} />
        </View>
      </View>

      {deal.stage !== "dead" && deal.stage !== "closed" && (
        <Pressable onPress={async () => onDeal(await setStage(deal, "dead", {}, "auditor"))} style={{ alignSelf: "center", padding: 10 }}>
          <Text style={ui.note}>Mark this deal dead</Text>
        </Pressable>
      )}
    </View>
  );
}

/** PHONE: the things you do standing in front of the house or on the phone with the seller. */
function QuickBar({ deal, parties, onDeal, reload }: { deal: DealRow; parties: Party[]; onDeal: (d: DealRow) => void; reload: () => void }) {
  const nav = useNav();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seller = parties.find((p) => p.role === "seller" && p.phone);

  const camera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return nav.toast("Allow camera access in Settings to take walkthrough photos.");
    const r = await ImagePicker.launchCameraAsync({ quality: 0.6 });
    if (r.canceled || !r.assets?.length) return;
    setBusy(true);
    try {
      onDeal(await addPhotos(deal, r.assets));
      nav.toast("Photo added to the deal. Buyers see it in the next message.");
    } catch (e) {
      nav.toast(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  };

  const btn = (icon: keyof typeof Feather.glyphMap, label: string, onPress: () => void, disabled = false) => (
    <Pressable onPress={onPress} disabled={disabled} style={[ui.card, { flex: 1, alignItems: "center", padding: 10, gap: 4 }, disabled && { opacity: 0.4 }]} accessibilityRole="button">
      <Feather name={icon} size={20} color={C.gold} />
      <Text style={[ui.chipText, { fontSize: 10 }]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={{ gap: 8 }}>
      <View style={[ui.row, { gap: 8 }]}>
        {btn("phone", seller ? "CALL SELLER" : "NO SELLER #", async () => {
          if (!seller) return;
          const o = await nav.compose({ channel: "call", toName: seller.name, toAddress: seller.phone!, body: "", dealId: deal.id, agent: "logger" });
          if (o.ok) {
            await logEvent(deal.id, { kind: "call", agent: "logger", party: seller.name, body: `Called ${seller.name} (seller)` });
            reload();
          }
        }, !seller)}
        {btn("camera", busy ? "UPLOADING" : "PHOTO", camera, busy)}
        {btn("edit-3", "LOG CALL", () => setNote(note === null ? "" : null))}
      </View>
      {note !== null && (
        <View style={[ui.card, { gap: 8 }]}>
          <TextInput style={[ui.input, { minHeight: 70 }]} multiline autoFocus placeholder="Who did you talk to, and what did they say?" placeholderTextColor={C.muted} value={note} onChangeText={setNote} />
          <Pressable
            style={[ui.button, ui.small]}
            onPress={async () => {
              if (!note.trim()) return;
              await logEvent(deal.id, { kind: "call", agent: "logger", body: note.trim() });
              setNote(null);
              reload();
              nav.toast("Saved to the deal's log.");
            }}
          >
            <Text style={ui.buttonText}>SAVE</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

function Back() {
  const nav = useNav();
  return (
    <Pressable onPress={() => nav.go({ tab: "deals" })} style={[ui.row, { gap: 4 }]} hitSlop={10} accessibilityRole="button">
      <Feather name="chevron-left" size={18} color={C.gold} />
      <Text style={{ color: C.gold, fontWeight: "700" }}>Deals</Text>
    </Pressable>
  );
}

function Section({ title, agent, children }: { title: string; agent?: string; children: React.ReactNode }) {
  return (
    <View style={ui.card}>
      <View style={ui.between}>
        <Text style={ui.label}>{title}</Text>
        {agent && <Text style={ui.agent}>{agent}</Text>}
      </View>
      {children}
    </View>
  );
}

/** The one thing to do next, for the stage the deal is in. */
function NextAction({ deal, parties, onDeal }: { deal: DealRow; parties: Party[]; onDeal: (d: DealRow) => void }) {
  const nav = useNav();
  const [amount, setAmount] = useState("");
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<DealRow | void>) => {
    setErr(null);
    setBusy(true);
    try {
      const d = await fn();
      if (d) onDeal(d);
      setAmount("");
      setName("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const title = parties.find((p) => p.role === "title");
  const box = (label: string, hint: string, children?: React.ReactNode) => (
    <View style={[ui.card, { borderColor: C.gold }]}>
      <Text style={ui.label}>NEXT · {label}</Text>
      <Text style={ui.note}>{hint}</Text>
      {children}
      {err && <Text style={ui.error}>{err}</Text>}
    </View>
  );
  const Btn = ({ text, onPress }: { text: string; onPress: () => void }) => (
    <Pressable style={[ui.button, { marginTop: 6 }, busy && { opacity: 0.6 }]} onPress={onPress} disabled={busy} accessibilityRole="button">
      {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>{text}</Text>}
    </Pressable>
  );
  const Amount = ({ placeholder }: { placeholder: string }) => (
    <TextInput style={ui.input} keyboardType="number-pad" placeholder={placeholder} placeholderTextColor={C.muted} value={amount} onChangeText={setAmount} />
  );

  switch (deal.stage) {
    case "lead":
    case "analyzing":
      return box("MAKE THE SELLER AN OFFER", `Up to ${money(deal.max_offer)} keeps your numbers. What did you offer?`, (
        <>
          {Amount({ placeholder: deal.max_offer ? `Offer, e.g. ${dollars(deal.max_offer)}` : "Offer" })}
          <Btn
            text="I MADE THIS OFFER"
            onPress={() =>
              run(async () => {
                const v = toInt(amount);
                if (!v) throw new Error("Enter the offer amount.");
                const d = await setStage(deal, "offer_sent", { offer_price: v }, "offer");
                await addFollowup(deal.id, "Seller", `Follow up with the seller on your ${money(v)} offer`, 2, "envoy");
                return d;
              })
            }
          />
        </>
      ));
    case "offer_sent":
      return box("GET IT SIGNED", "When the seller signs, enter the contract price and attach the signed agreement under Documents.", (
        <>
          {Amount({ placeholder: deal.offer_price ? `Contract price, e.g. ${dollars(deal.offer_price)}` : "Contract price" })}
          <Btn
            text="SELLER SIGNED"
            onPress={() =>
              run(async () => {
                const v = toInt(amount) ?? deal.offer_price;
                if (!v) throw new Error("Enter the contract price.");
                return setStage(deal, "under_contract", { contract_price: v }, "closer");
              })
            }
          />
        </>
      ));
    case "under_contract":
      return box(
        "SEND IT TO BUYERS",
        deal.contract_path ? "Scroll to Buyers and tap TEXT DEAL. Each buyer gets the contract, photos and numbers; A.R.E.S. sets the follow-ups." : "Attach the signed contract and photos under Documents, then send to buyers.",
      );
    case "marketing":
      return box("ASSIGN A BUYER", "Who's taking it, and at what price?", (
        <>
          <TextInput style={ui.input} placeholder="Buyer name" placeholderTextColor={C.muted} value={name} onChangeText={setName} />
          {Amount({ placeholder: deal.buyer_price ? `Buyer price, e.g. ${dollars(deal.buyer_price)}` : "Buyer price" })}
          <Btn
            text="ASSIGN"
            onPress={() =>
              run(async () => {
                const v = toInt(amount);
                if (!name.trim() || !v) throw new Error("Enter the buyer and their price.");
                const d = await setStage(deal, "assigned", { assigned_buyer: name.trim(), assignment_price: v }, "closer");
                if (!parties.some((p) => p.role === "buyer" && p.name === name.trim())) await addParty(deal.id, { role: "buyer", name: name.trim(), phone: null, email: null });
                return d;
              })
            }
          />
        </>
      ));
    case "assigned":
      return box(
        "SEND IT TO TITLE",
        title ? `Email ${title.name} the signed contract, assignment terms and photos.` : "Add your title company under People, then send them the paperwork.",
        title && (title.email || title.phone) ? (
          <Btn
            text={`SEND TO ${title.name.toUpperCase()}`}
            onPress={() =>
              run(async () => {
                const body = paperwork(deal, "title", title.name);
                const o = await nav.compose({
                  channel: title.email ? "email" : "text",
                  toName: title.name,
                  toAddress: (title.email ?? title.phone)!,
                  subject: `New file: ${deal.address}, Detroit`,
                  body,
                  dealId: deal.id,
                  agent: "closer",
                });
                if (o.note) nav.toast(o.note);
                if (!o.ok) return;
                await logEvent(deal.id, { kind: title.email ? "email" : "text", agent: "closer", party: title.name, body: `Paperwork sent to title (${title.name})` });
                await addFollowup(deal.id, title.name, `Check closing date with ${title.name}`, 3, "closer");
                return setStage(deal, "at_title", {}, "closer");
              })
            }
          />
        ) : undefined,
      );
    case "at_title":
      return box("CLOSE IT", `When title funds, mark it closed${expectedFee(deal) != null ? ` and book your ${money(expectedFee(deal))} fee` : ""}.`, (
        <Btn text="MARK CLOSED" onPress={() => run(() => setStage(deal, "closed", {}, "closer"))} />
      ));
    case "closed":
      return box("CLOSED", `Closed ${deal.closed_at ? shortDate(deal.closed_at) : ""}. Fee ${money(expectedFee(deal))}.`);
    default:
      return box("DEAD", "This deal is off.", <Btn text="REOPEN" onPress={() => run(() => setStage(deal, "analyzing", {}, "auditor"))} />);
  }
}

function Numbers({ deal, fee, onDeal }: { deal: DealRow; fee: number | null; onDeal: (d: DealRow) => void }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState({ offer: "", contract: "", assignment: "" });
  const a = deal.answer;

  return (
    <Section title="THE NUMBERS" agent="PRICER">
      <Text style={ui.big}>
        {money(deal.arv_low)} – {money(deal.arv_high)}
      </Text>
      <Text style={ui.note}>Fixed-up value from {a?.valuation.renovatedComps.length ?? 0} renovated county sales in {deal.zip}, last 12 months:</Text>
      {(a?.valuation.renovatedComps ?? []).slice(0, 4).map((c) => (
        <Text key={c.address + c.saleDate} style={{ color: C.ink, fontSize: 12, opacity: 0.85 }}>
          {c.address} · {money(c.price)}{c.sqft ? ` · ${c.sqft.toLocaleString("en-US")} sq ft` : ""} · sold {niceDate(c.saleDate)}
        </Text>
      ))}
      <View style={ui.divider}>
        <Line k="Max offer" v={money(deal.max_offer)} strong />
        {a?.offer.math && <Text style={ui.note}>{a.offer.math}</Text>}
        <Line k={`Repairs (${deal.rehab_level ?? "medium"})`} v={money(deal.rehab)} />
        {a?.offer.rehabMath && <Text style={ui.note}>{a.offer.rehabMath}</Text>}
      </View>
      <View style={ui.divider}>
        <Line k="Your offer" v={money(deal.offer_price)} />
        <Line k="Contract price" v={money(deal.contract_price)} />
        <Line k="Buyer price" v={money(deal.assignment_price ?? deal.buyer_price)} />
        <Line k="Your fee" v={money(fee)} strong />
      </View>
      {edit ? (
        <View style={{ gap: 8 }}>
          <TextInput style={ui.input} keyboardType="number-pad" placeholder={`Your offer (${deal.offer_price ?? "—"})`} placeholderTextColor={C.muted} value={v.offer} onChangeText={(t) => setV({ ...v, offer: t })} />
          <TextInput style={ui.input} keyboardType="number-pad" placeholder={`Contract price (${deal.contract_price ?? "—"})`} placeholderTextColor={C.muted} value={v.contract} onChangeText={(t) => setV({ ...v, contract: t })} />
          <TextInput style={ui.input} keyboardType="number-pad" placeholder={`Buyer price (${deal.assignment_price ?? deal.buyer_price ?? "—"})`} placeholderTextColor={C.muted} value={v.assignment} onChangeText={(t) => setV({ ...v, assignment: t })} />
          <Pressable
            style={ui.button}
            onPress={async () => {
              const patch: Partial<DealRow> = {};
              if (toInt(v.offer)) patch.offer_price = toInt(v.offer);
              if (toInt(v.contract)) patch.contract_price = toInt(v.contract);
              if (toInt(v.assignment)) patch.assignment_price = toInt(v.assignment);
              if (Object.keys(patch).length) onDeal(await updateDeal(deal.id, patch));
              setEdit(false);
              setV({ offer: "", contract: "", assignment: "" });
            }}
          >
            <Text style={ui.buttonText}>SAVE</Text>
          </Pressable>
        </View>
      ) : (
        <Pressable onPress={() => setEdit(true)}>
          <Text style={[ui.note, { color: C.gold }]}>Edit prices</Text>
        </Pressable>
      )}
    </Section>
  );
}

function Line({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <View style={ui.between}>
      <Text style={{ color: strong ? C.ink : C.muted, fontWeight: strong ? "800" : "500" }}>{k}</Text>
      <Text style={{ color: strong ? C.hot : C.ink, fontWeight: strong ? "800" : "600" }}>{v}</Text>
    </View>
  );
}

function Followups({ deal, items, reload }: { deal: DealRow; items: DealEvent[]; reload: () => void }) {
  const [note, setNote] = useState("");
  return (
    <Section title="FOLLOW-UPS" agent="ENVOY">
      {items.length === 0 && <Text style={ui.note}>None scheduled. Sending to a buyer sets one automatically.</Text>}
      {items.map((f) => (
        <View key={f.id} style={[ui.between, ui.divider]}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.ink, fontWeight: "600" }}>{f.body}</Text>
            <Text style={[ui.note, new Date(f.due_at!) < new Date() && { color: C.red }]}>Due {shortDate(f.due_at!)}</Text>
          </View>
          <Pressable
            style={[ui.ghost, ui.small]}
            onPress={async () => {
              await completeFollowup(f.id);
              reload();
            }}
          >
            <Text style={ui.ghostText}>DONE</Text>
          </Pressable>
        </View>
      ))}
      <View style={[ui.divider, { gap: 8 }]}>
        <TextInput style={ui.input} placeholder="Add a follow-up (e.g. call the seller)" placeholderTextColor={C.muted} value={note} onChangeText={setNote} />
        <View style={ui.row}>
          {[1, 3, 7].map((d) => (
            <Pressable
              key={d}
              style={[ui.chip, { flex: 1, alignItems: "center" }]}
              onPress={async () => {
                if (!note.trim()) return;
                await addFollowup(deal.id, null, note.trim(), d, "envoy");
                setNote("");
                reload();
              }}
            >
              <Text style={ui.chipText}>{d === 1 ? "TOMORROW" : `IN ${d} DAYS`}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </Section>
  );
}

const ROLES: Party["role"][] = ["seller", "buyer", "title", "attorney", "agent", "lender", "other"];

/** Everyone on the deal. Call, text or email from here (LOGGER records it); send paperwork in one tap (CLOSER). */
function Parties({ deal, parties, reload }: { deal: DealRow; parties: Party[]; reload: () => void }) {
  const nav = useNav();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<{ role: Party["role"]; name: string; phone: string; email: string }>({ role: "seller", name: "", phone: "", email: "" });
  const [err, setErr] = useState<string | null>(null);

  const call = async (p: Party) => {
    const o = await nav.compose({ channel: "call", toName: p.name, toAddress: p.phone!, body: "", dealId: deal.id, agent: "logger" });
    if (o.note) nav.toast(o.note);
    if (!o.ok || o.status === "copied") return;
    await logEvent(deal.id, { kind: "call", agent: "logger", party: p.name, body: o.status === "queued" ? `Call to ${p.name} (${p.role}) sent to your phone` : `Called ${p.name} (${p.role})` });
    reload();
  };
  const sendDocs = async (p: Party) => {
    const body = paperwork(deal, p.role, p.name);
    const o = await nav.compose({
      channel: p.email ? "email" : "text",
      toName: p.name,
      toAddress: (p.email ?? p.phone)!,
      subject: `${deal.address}, Detroit: documents`,
      body,
      dealId: deal.id,
      agent: "closer",
    });
    if (o.note) nav.toast(o.note);
    if (!o.ok) return;
    await logEvent(deal.id, { kind: p.email ? "email" : "text", agent: "closer", party: p.name, body: `Paperwork sent to ${p.name} (${p.role})` });
    reload();
  };

  return (
    <Section title="PEOPLE ON THIS DEAL" agent="LOGGER">
      {parties.length === 0 && <Text style={ui.note}>Add the seller, your buyer, title and attorney. Calls, texts and paperwork are logged automatically.</Text>}
      {parties.map((p) => (
        <View key={p.id} style={[ui.divider, { gap: 6 }]}>
          <View style={ui.between}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: C.ink, fontWeight: "700" }}>{p.name}</Text>
              <Text style={ui.note}>{p.role.toUpperCase()}{p.phone ? ` · ${nicePhone(p.phone)}` : ""}{p.email ? ` · ${p.email}` : ""}</Text>
            </View>
            <Pressable
              onPress={async () => {
                await removeParty(p.id);
                reload();
              }}
              hitSlop={8}
            >
              <Feather name="x" size={16} color={C.muted} />
            </Pressable>
          </View>
          <View style={ui.row}>
            {p.phone && (
              <Pressable style={[ui.chip, { flex: 1, alignItems: "center" }]} onPress={() => call(p)}>
                <Text style={ui.chipText}>CALL</Text>
              </Pressable>
            )}
            {p.phone && (
              <Pressable
                style={[ui.chip, { flex: 1, alignItems: "center" }]}
                onPress={async () => {
                  const o = await nav.compose({ channel: "text", toName: p.name, toAddress: p.phone!, body: "", dealId: deal.id, agent: "logger" });
                  if (o.note) nav.toast(o.note);
                  if (!o.ok || o.status === "copied") return;
                  await logEvent(deal.id, { kind: "text", agent: "logger", party: p.name, body: `Texted ${p.name}` });
                  reload();
                }}
              >
                <Text style={ui.chipText}>TEXT</Text>
              </Pressable>
            )}
            {(p.email || p.phone) && (
              <Pressable style={[ui.chip, ui.chipOn, { flex: 2, alignItems: "center" }]} onPress={() => sendDocs(p)}>
                <Text style={ui.chipText}>SEND PAPERWORK</Text>
              </Pressable>
            )}
          </View>
        </View>
      ))}
      {open ? (
        <View style={[ui.divider, { gap: 8 }]}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {ROLES.map((r) => (
              <Pressable key={r} style={[ui.chip, f.role === r && ui.chipOn]} onPress={() => setF({ ...f, role: r })}>
                <Text style={ui.chipText}>{r.toUpperCase()}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput style={ui.input} placeholder="Name or company" placeholderTextColor={C.muted} value={f.name} onChangeText={(t) => setF({ ...f, name: t })} />
          <TextInput style={ui.input} placeholder="Phone" placeholderTextColor={C.muted} keyboardType="phone-pad" value={f.phone} onChangeText={(t) => setF({ ...f, phone: t })} />
          <TextInput style={ui.input} placeholder="Email" placeholderTextColor={C.muted} keyboardType="email-address" autoCapitalize="none" value={f.email} onChangeText={(t) => setF({ ...f, email: t })} />
          {err && <Text style={ui.error}>{err}</Text>}
          <Pressable
            style={ui.button}
            onPress={async () => {
              setErr(null);
              if (!f.name.trim()) return setErr("Add a name.");
              try {
                await addParty(deal.id, { role: f.role, name: f.name.trim(), phone: f.phone.trim() || null, email: f.email.trim() || null });
                setF({ role: "seller", name: "", phone: "", email: "" });
                setOpen(false);
                reload();
              } catch (e) {
                setErr(e instanceof Error ? e.message : "Couldn't save.");
              }
            }}
          >
            <Text style={ui.buttonText}>ADD</Text>
          </Pressable>
        </View>
      ) : (
        <Pressable style={[ui.ghost, ui.small, { marginTop: 6 }]} onPress={() => setOpen(true)}>
          <Text style={ui.ghostText}>ADD A PERSON</Text>
        </Pressable>
      )}
    </Section>
  );
}

/** The deal's log: every call, text, email, document and stage change, and which agent did it. */
function Activity({ deal, events, reload }: { deal: DealRow; events: DealEvent[]; reload: () => void }) {
  const [kind, setKind] = useState<"call" | "text" | "note">("call");
  const [text, setText] = useState("");
  return (
    <Section title="ACTIVITY LOG" agent="AUDITOR">
      <View style={{ gap: 8 }}>
        <View style={ui.row}>
          {(["call", "text", "note"] as const).map((k) => (
            <Pressable key={k} style={[ui.chip, kind === k && ui.chipOn, { flex: 1, alignItems: "center" }]} onPress={() => setKind(k)}>
              <Text style={ui.chipText}>{k === "call" ? "LOG A CALL" : k === "text" ? "LOG A TEXT" : "NOTE"}</Text>
            </Pressable>
          ))}
        </View>
        <TextInput
          style={ui.input}
          placeholder={kind === "call" ? "Who, and what was said?" : kind === "text" ? "Who, and what was said?" : "Anything worth remembering"}
          placeholderTextColor={C.muted}
          value={text}
          onChangeText={setText}
          multiline
        />
        <Pressable
          style={[ui.ghost, ui.small]}
          onPress={async () => {
            if (!text.trim()) return;
            await logEvent(deal.id, { kind, agent: "logger", body: text.trim() });
            setText("");
            reload();
          }}
        >
          <Text style={ui.ghostText}>SAVE TO LOG</Text>
        </Pressable>
      </View>
      {events.map((e) => (
        <View key={e.id} style={ui.divider}>
          <View style={ui.between}>
            <Text style={ui.agent}>
              {AGENTS[e.agent ?? ""] ?? "YOU"} · {e.kind.toUpperCase()}
            </Text>
            <Text style={ui.note}>{ago(e.created_at)}</Text>
          </View>
          <Text style={{ color: C.ink }}>{e.body}</Text>
        </View>
      ))}
    </Section>
  );
}

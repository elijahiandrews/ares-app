// Telnyx calls this for every event on every call leg (the "Acq. Desk Voice" Call Control application).
// Accepted on a valid Ed25519 signature, or the ?k= token when the public key isn't set (same rule as telnyx-hook).
// Each leg carries client_state {c: calls.id, l: leg}:
//   u  the user's own phone, for a call they started ("Press 1 to call Sam")
//   p  the other person on that call (dialed after the 1, bridged on answer, recorded + transcribed)
//   i  someone calling the user's Acq. Desk number
//   f  the user's own phone, rung for that inbound call ("Press 1 to answer")
//   a  an assistant call the user approved
//   d  the user calling their own Acq. Desk number from their own phone: they talk to their agents (desk mode)
// Answers 200 quickly; a failure to save answers 500 so Telnyx retries.
import { constantTimeEqual } from "../../../packages/engine/src/sms";
import {
  bridgePrompt,
  decodeState,
  deskGreeting,
  encodeState,
  gatheredFrom,
  hangupStatus,
  holdLine,
  inboundPrompt,
  linesFromHistory,
  partyNotice,
  voicemailFor,
  type LegState,
} from "../../../packages/engine/src/voice";
import { e164, env, eq, insert, rpc, select, update } from "../_shared/db";
import { later } from "../_shared/inbound";
import { assistantGoodbye, finalizeSoon, getCall, lineByNumber, ownerName, patchCall, runAssistant, userPhone, type CallRow } from "../_shared/calls";
import { upsertThread } from "../_shared/outbound";
import { runCommand } from "../_shared/commands";
import { samePhone } from "../../../packages/engine/src/commands";
import { verifyTelnyx } from "../_shared/telnyx";
import { VOICE, act, dial, hangup, speak } from "../_shared/voice";

const ok = () => new Response("ok", { status: 200 });

async function tokenOk(k: string | null): Promise<boolean> {
  if (!k || k.length < 32) return false;
  const row = (await select<{ value: string }>(`app_config?key=eq.telnyx_webhook_token&select=value`))[0];
  return !!row && constantTimeEqual(row.value, k);
}

type P = {
  call_control_id?: string;
  call_session_id?: string;
  client_state?: string | null;
  direction?: "incoming" | "outgoing";
  from?: string;
  to?: string;
  hangup_cause?: string;
  digits?: string;
  status?: string;
  result?: unknown;
  message_history?: unknown;
  recording_id?: string;
  id?: string;
  transcription_data?: { transcript?: string; is_final?: boolean; transcription_track?: string };
};
type Event = { data?: { event_type?: string; payload?: P } };

const now = () => new Date().toISOString();
const secondsSince = (iso: string | null) => (iso ? Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000)) : null);
const FINAL = new Set(["completed", "no_answer", "busy", "voicemail", "canceled", "failed"]);

/** Someone called an Acq. Desk number: record it, answer, then ring the user (or hand straight to the assistant). */
async function incoming(p: P) {
  const ccid = p.call_control_id!;
  const to = e164(p.to ?? ""), from = e164(p.from ?? "") ?? (p.from ?? "unknown");
  const l = to ? await lineByNumber(to) : null;
  if (!l) {
    await act(ccid, "reject", { cause: "CALL_REJECTED" }).catch(() => hangup(ccid));
    return;
  }
  // the account owner calling their own number from their own phone talks to their agents instead
  const own = await userPhone(l);
  if (own && samePhone(from, own)) {
    const [d] = await insert<{ id: string }>("calls", { user_id: l.user_id, kind: "desk", phone: from, from_number: l.from_number, user_phone: own, status: "assistant", party_leg: ccid, session_id: p.call_session_id ?? null });
    await act(ccid, "answer", { client_state: encodeState({ c: d.id, l: "d" }), command_id: `ans-${d.id}` });
    return;
  }
  const t = from.startsWith("+") ? await upsertThread(l.user_id, from, null, null, null).catch(() => null) : null;
  if (t) await update("sms_threads", `id=${eq(t.id)}`, { called_in_at: now() }).catch(() => null);
  const mine = l.ring_me ? await userPhone(l) : null;
  const [row] = await insert<{ id: string }>("calls", {
    user_id: l.user_id, kind: "inbound", phone: from, name: t?.name ?? null, deal_id: t?.deal_id ?? null, thread_id: t?.id ?? null,
    from_number: l.from_number, user_phone: mine, status: mine ? "ringing_you" : "assistant", party_leg: ccid, session_id: p.call_session_id ?? null,
  });
  await act(ccid, "answer", { client_state: encodeState({ c: row.id, l: "i" }), command_id: `ans-${row.id}` });
}

async function onAnswered(s: LegState, c: CallRow, ccid: string) {
  const cs = encodeState(s);
  if (s.l === "u") {
    await act(ccid, "gather_using_speak", { payload: bridgePrompt(c.name), voice: VOICE(), language: "en-US", valid_digits: "1", minimum_digits: 1, maximum_digits: 1, timeout_millis: 12000, client_state: cs });
  } else if (s.l === "p") {
    await patchCall(c.id, { status: "in_progress", answered_at: now() });
    await speak(ccid, partyNotice, cs);
  } else if (s.l === "i") {
    await patchCall(c.id, { answered_at: now() });
    const owner = await ownerName(c.user_id);
    if (c.user_phone) {
      await speak(ccid, holdLine(owner), cs);
      const d = await dial({ to: c.user_phone, from: c.from_number, timeout_secs: 20, client_state: encodeState({ c: c.id, l: "f" }), command_id: `f-${c.id}` });
      await patchCall(c.id, { user_leg: d.call_control_id });
    } else {
      await startIntake(c, ccid);
    }
  } else if (s.l === "f") {
    const about = c.deal_id ? (await select<{ address: string }>(`deals?id=${eq(c.deal_id)}&select=address`).catch(() => []))[0]?.address ?? null : null;
    await act(ccid, "gather_using_speak", { payload: inboundPrompt(c.name, c.phone, about), voice: VOICE(), language: "en-US", valid_digits: "1", minimum_digits: 1, maximum_digits: 1, timeout_millis: 10000, client_state: encodeState(s) });
  } else if (s.l === "a") {
    await patchCall(c.id, { answered_at: now() }); // the machine-detection result decides what happens next
  } else if (s.l === "d") {
    await patchCall(c.id, { answered_at: now() });
    await speak(ccid, deskGreeting(await ownerName(c.user_id)), cs);
    // only the caller's side is transcribed, so the agents never hear their own replies as orders
    await act(ccid, "transcription_start", { transcription_engine: "B", transcription_tracks: "inbound", language: "en", client_state: cs });
  }
}

/** Desk mode: one final transcript line is one order. Each reply is spoken back; "goodbye" ends the call. */
async function onDeskLine(s: LegState, c: CallRow, ccid: string, text: string) {
  if (FINAL.has(c.status)) return;
  await rpc("call_add_line", { p_call: c.id, p_who: "you", p_text: text });
  const r = await runCommand(c.user_id, "voice", text);
  await rpc("call_add_line", { p_call: c.id, p_who: "assistant", p_text: r.reply });
  if (r.bye) await patchCall(c.id, { status: "completed" }); // speak.ended hangs up
  await speak(ccid, r.reply, encodeState(s));
}

/** Nobody picked up for an inbound call: the assistant takes it, if the user wants that. */
async function startIntake(c: CallRow, callerLeg: string) {
  const l = await lineByNumber(c.from_number);
  if (l && !l.ai_answer) {
    await speak(callerLeg, "Sorry, no one can take your call right now. Please try again later. Goodbye.", encodeState({ c: c.id, l: "i" }));
    await patchCall(c.id, { status: "no_answer" });
    later(new Promise((r) => setTimeout(r, 7000)).then(() => hangup(callerLeg)));
    return;
  }
  await runAssistant(c, callerLeg, "intake", encodeState({ c: c.id, l: "i" }));
}

async function onGatherEnded(s: LegState, c: CallRow, ccid: string, digits: string) {
  if (s.l === "u") {
    if (digits !== "1" || FINAL.has(c.status)) {
      await patchCall(c.id, { status: "canceled", ended_at: now() });
      await hangup(ccid);
      finalizeSoon(c.id, 1000);
      return;
    }
    await patchCall(c.id, { status: "ringing_them" });
    const d = await dial({
      to: c.phone,
      from: c.from_number,
      link_to: ccid,
      bridge_intent: true,
      bridge_on_answer: true,
      timeout_secs: 35,
      record: "record-from-answer",
      record_format: "mp3",
      record_channels: "dual",
      transcription: true,
      transcription_config: { transcription_engine: "B", transcription_tracks: "both" },
      client_state: encodeState({ c: c.id, l: "p" }),
      command_id: `p-${c.id}`,
    });
    await patchCall(c.id, { party_leg: d.call_control_id });
  } else if (s.l === "f") {
    if (digits === "1" && c.status === "ringing_you" && c.party_leg) {
      await act(c.party_leg, "bridge", { call_control_id: ccid });
      await patchCall(c.id, { status: "in_progress", answered_at: now() });
      await act(c.party_leg, "record_start", { format: "mp3", channels: "dual" });
      await act(c.party_leg, "transcription_start", { transcription_engine: "B", transcription_tracks: "both", language: "en", client_state: encodeState({ c: c.id, l: "i" }) });
    } else {
      await hangup(ccid); // their hangup event hands the caller to the assistant
    }
  }
}

async function onHangup(s: LegState, c: CallRow, ccid: string, cause: string | undefined) {
  const ended = { ended_at: now(), duration_s: secondsSince(c.answered_at) };
  if (s.l === "u") {
    if (c.status === "ringing_you") {
      await patchCall(c.id, { status: cause === "timeout" || cause === "call_rejected" ? "failed" : "canceled", error: cause === "timeout" ? "Your phone didn't pick up." : null, ...ended });
      finalizeSoon(c.id, 1000);
    } else if (c.party_leg) await hangup(c.party_leg);
    if (c.status === "ringing_them" && c.party_leg) await patchCall(c.id, { status: "canceled", ...ended });
  } else if (s.l === "p") {
    const status = hangupStatus(cause, !!c.answered_at);
    if (!FINAL.has(c.status)) await patchCall(c.id, { status, ...ended });
    if (c.user_leg) await hangup(c.user_leg);
    finalizeSoon(c.id, c.answered_at ? 12000 : 1000);
  } else if (s.l === "f") {
    if (c.status === "ringing_you" && c.party_leg) await startIntake(c, c.party_leg); // the user didn't pick up
    else if (c.status === "in_progress" && c.party_leg) await hangup(c.party_leg);
  } else if (s.l === "i") {
    if (c.status === "ringing_you" && c.user_leg) await hangup(c.user_leg);
    const status = c.status === "ringing_you" ? "no_answer" : c.status === "in_progress" || c.status === "assistant" ? "completed" : c.status;
    if (!FINAL.has(c.status) || c.status !== status) await patchCall(c.id, { status, ...ended });
    if (c.status === "in_progress" && c.user_leg) await hangup(c.user_leg);
    finalizeSoon(c.id, c.answered_at ? 10000 : 1000);
  } else if (s.l === "d") {
    await patchCall(c.id, { status: "completed", ...ended }); // no summary onto a deal: the orders are in agent_commands
  } else if (s.l === "a") {
    const status = c.status === "voicemail" ? "voicemail" : c.status === "assistant" ? "completed" : hangupStatus(cause, !!c.answered_at);
    await patchCall(c.id, { status, ...ended });
    finalizeSoon(c.id, c.answered_at ? 4000 : 1000);
  }
}

export async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return ok();
  const raw = await req.text();
  const signed = env("TELNYX_PUBLIC_KEY")
    ? await verifyTelnyx(raw, req.headers.get("telnyx-signature-ed25519"), req.headers.get("telnyx-timestamp"))
    : await tokenOk(new URL(req.url).searchParams.get("k")).catch(() => false);
  if (!signed) return new Response("not allowed", { status: 401 });
  let ev: Event;
  try {
    ev = JSON.parse(raw) as Event;
  } catch {
    return ok();
  }
  const type = ev.data?.event_type ?? "";
  const p = ev.data?.payload ?? {};
  const ccid = p.call_control_id ?? "";
  try {
    const s = decodeState(p.client_state);
    if (type === "call.initiated" && p.direction === "incoming" && !s) {
      await incoming(p);
      return ok();
    }
    if (!s || !ccid) return ok(); // not one of ours
    const c = await getCall(s.c);
    if (!c) return ok();
    switch (type) {
      case "call.answered":
        await onAnswered(s, c, ccid);
        break;
      case "call.gather.ended":
        await onGatherEnded(s, c, ccid, String(p.digits ?? ""));
        break;
      case "call.machine.detection.ended":
        if (s.l === "a") {
          if (String(p.result) === "machine") await patchCall(c.id, { status: "voicemail" });
          else await runAssistant(c, ccid, c.purpose ?? "followup", encodeState(s));
        }
        break;
      case "call.machine.greeting.ended":
        if (s.l === "a" && c.status === "voicemail") {
          const owner = await ownerName(c.user_id);
          const address = c.deal_id ? (await select<{ address: string }>(`deals?id=${eq(c.deal_id)}&select=address`).catch(() => []))[0]?.address ?? null : null;
          await speak(ccid, voicemailFor(owner, c.from_number, address), encodeState(s));
        }
        break;
      case "call.speak.ended":
        // after the voicemail, after the assistant's goodbye, or after "no one can take your call": hang up
        if ((s.l === "a" && (c.status === "voicemail" || c.gathered)) || (s.l === "i" && (c.gathered || c.status === "no_answer")) || (s.l === "d" && c.status === "completed")) await hangup(ccid);
        break;
      case "call.ai_gather.ended": {
        const gathered = gatheredFrom(p.result);
        const lines = linesFromHistory(p.message_history);
        await patchCall(c.id, { gathered: gathered ?? {}, ...(lines.length ? { transcript: lines } : {}) });
        await assistantGoodbye({ ...c, gathered: gathered ?? {} }, ccid, encodeState(s));
        break;
      }
      case "call.transcription": {
        const t = p.transcription_data;
        const text = t?.transcript?.trim();
        // desk orders can take a few seconds: answer Telnyx now so it never retries (and repeats) an order
        if (text && t?.is_final !== false && s.l === "d") later(onDeskLine(s, c, ccid, text).catch((e) => console.error("desk line failed", e instanceof Error ? e.message : String(e))));
        else if (text && t?.is_final !== false) await rpc("call_add_line", { p_call: c.id, p_who: t?.transcription_track === "outbound" ? "you" : "them", p_text: text });
        break;
      }
      case "call.recording.saved":
        await patchCall(c.id, { recording_id: p.recording_id ?? p.id ?? c.recording_id ?? null, session_id: c.session_id ?? p.call_session_id ?? null });
        if (c.ended_at) finalizeSoon(c.id, 3000);
        break;
      case "call.hangup":
        await onHangup(s, c, ccid, p.hangup_cause);
        break;
    }
    return ok();
  } catch (err) {
    console.error("telnyx-voice failed", type, err instanceof Error ? err.message : String(err));
    return new Response("try again", { status: 500 });
  }
}

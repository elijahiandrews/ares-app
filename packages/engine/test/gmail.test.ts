import { describe, expect, it } from "vitest";
import { GMAIL_SEND_GAP_MS, addressOf, base64url, findReply, gmailPlan, headerValue, mailbox, payloadText, rawEmail, stripQuoted } from "../src";

const decode = (s: string) => {
  const b = s.replace(/-/g, "+").replace(/_/g, "/");
  return new TextDecoder().decode(Uint8Array.from(atob(b + "===".slice((b.length + 3) % 4)), (c) => c.charCodeAt(0)));
};

describe("gmail: the message", () => {
  it("builds a UTF-8 plain-text email with unsubscribe headers", () => {
    const raw = rawEmail({ fromName: "Pat Example", fromEmail: "pat@sender.example", to: "deals@buyer.example", toName: "Test Homes LLC", subject: "Off-market house: $55,000 — Test Ave", body: "Hi team,\nLine two", unsubscribeUrl: "https://acqdesk.app/stop?u=tok" });
    const text = decode(raw);
    expect(text).toContain('From: "Pat Example" <pat@sender.example>');
    expect(text).toContain('To: "Test Homes LLC" <deals@buyer.example>');
    expect(text).toMatch(/Subject: =\?UTF-8\?B\?.+\?=/);
    expect(text).toContain("List-Unsubscribe: <https://acqdesk.app/stop?u=tok>, <mailto:pat@sender.example?subject=STOP>");
    expect(text).toContain("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
    const body = text.split("\r\n\r\n")[1].replace(/\r\n/g, "");
    expect(decode(body)).toBe("Hi team,\r\nLine two");
    expect(raw).not.toMatch(/[+/=]/);
  });
  it("refuses header injection and bad addresses", () => {
    expect(headerValue("Hello\r\nBcc: evil@x.example")).toBe("Hello Bcc: evil@x.example");
    expect(() => mailbox(null, "a@b.example, c@d.example")).toThrow();
    expect(() => mailbox("x", "not-an-email")).toThrow();
    expect(mailbox('Pat "P" <x>', "p@x.example")).toBe('"Pat P x" <p@x.example>');
  });
  it("base64url has no padding", () => {
    expect(base64url("a")).toBe("YQ");
  });
});

describe("gmail: pace and daily cap", () => {
  it("one send every 10 seconds inside the window, never past the cap", () => {
    expect(GMAIL_SEND_GAP_MS).toBe(10_000);
    expect(gmailPlan(0, 100, 60_000, null, 0)).toEqual({ count: 6, firstDelayMs: 0 });
    expect(gmailPlan(98, 100, 60_000, null, 0).count).toBe(2);
    expect(gmailPlan(100, 100, 60_000, null, 0).count).toBe(0);
    expect(gmailPlan(0, 100, 60_000, 1_000, 5_000)).toEqual({ count: 6, firstDelayMs: 6_000 });
    expect(gmailPlan(0, 100, 5_000, 1_000, 2_000).count).toBe(0);
  });
});

describe("gmail: finding the buyer's reply", () => {
  const msgs = [
    { id: "ours", from: "Pat <pat@sender.example>", internalDate: 100, text: "Hi team" },
    { id: "mine2", from: "pat@sender.example", internalDate: 150, text: "Following up" },
    { id: "r1", from: "Buyer <deals@buyer.example>", internalDate: 200, text: "Interested, can I walk it?\n\nOn Mon, Dec 14, 2026 at 9:00 AM Pat wrote:\n> Hi team" },
    { id: "r2", from: "deals@buyer.example", internalDate: 300, text: "Also send photos" },
  ];
  it("takes the first message after ours that isn't from the user, without the quoted part", () => {
    const r = findReply(msgs, "ours", "PAT@sender.example");
    expect(r?.id).toBe("r1");
    expect(r?.text).toBe("Interested, can I walk it?");
    expect(findReply(msgs.slice(0, 2), "ours", "pat@sender.example")).toBeNull();
  });
  it("reads addresses and quoted text", () => {
    expect(addressOf("Buyer <Deals@Buyer.example>")).toBe("deals@buyer.example");
    expect(stripQuoted("yes\n> old\n-----Original Message-----\nold")).toBe("yes");
  });
  it("reads a text/plain part from a Gmail payload", () => {
    const data = btoa("Stop sending").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(payloadText({ mimeType: "multipart/alternative", parts: [{ mimeType: "text/html", body: { data: "PGI-" } }, { mimeType: "text/plain", body: { data } }] })).toBe("Stop sending");
  });
});

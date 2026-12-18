// Hestia, the market behind Acq.Desk: one small script for every page in apps/hestia (served at /hestia/).
// Server: supabase/functions/hestia. Rules and wording: packages/engine/src/marketLoop.ts.
// Each public part answers only once it is switched on (app_config.hestia_live); until then the page says so.
// Add ?sample=1 to any page to see it filled with sample data (labeled, never real addresses or names).
(function () {
  var REF = "hnonwatsxxmhwypbjtzt";
  var BASE = "https://" + REF + ".supabase.co";
  // public anon key (the same one the site and the app use); row-level security does the protecting
  var KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhub253YXRzeHhtaHd5cGJqdHp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUwNTU2NjIsImV4cCI6MjExMDYzMTY2Mn0.X7ImUYdCuXPQUDHj3I8pswwOF837SvkmCJhiyzgffMc";
  var q = new URLSearchParams(location.search);
  var SAMPLE = q.get("sample") === "1";
  var page = document.body.getAttribute("data-page");
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var money = function (n) { return "$" + Math.round(Number(n) || 0).toLocaleString("en-US"); };
  var day = function (iso) { var d = new Date(String(iso).slice(0, 10) + "T12:00:00"); return isNaN(d) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); };
  var sampleTag = '<span class="sample">Sample data</span>';

  // The signed-in Acq.Desk session, if this browser has one (the web app at /app keeps it in localStorage).
  function session() {
    try {
      var s = JSON.parse(localStorage.getItem("sb-" + REF + "-auth-token") || "null");
      if (s && s.access_token && (!s.expires_at || s.expires_at * 1000 > Date.now() + 15000)) return s;
    } catch (e) {}
    return null;
  }

  function call(body, needsUser) {
    var s = needsUser ? session() : null;
    if (needsUser && !s) return Promise.reject(Object.assign(new Error("Sign in to Acq.Desk first."), { signIn: true }));
    return fetch(BASE + "/functions/v1/hestia", {
      method: "POST",
      headers: { apikey: KEY, Authorization: "Bearer " + (s ? s.access_token : KEY), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw Object.assign(new Error(j.error || "That didn't finish. Please try again."), { notOpen: !!j.notOpen, signIn: r.status === 401 });
        return j;
      });
    });
  }

  function say(el, text, kind) { if (el) { el.className = "msg " + (kind || ""); el.textContent = text || ""; } }
  function fail(el, e) {
    if (!el) return;
    if (e && e.signIn) { el.className = "msg bad"; el.innerHTML = 'Sign in to Acq.Desk first. <a href="/app">Open Acq.Desk</a>, then come back to this page.'; return; }
    say(el, e && e.message ? e.message : "That didn't finish. Please try again.", e && e.notOpen ? "" : "bad");
  }
  function busy(btn, on) { if (btn) { btn.disabled = !!on; if (on) { btn.dataset.t = btn.textContent; btn.textContent = "Working…"; } else if (btn.dataset.t) btn.textContent = btn.dataset.t; } }

  // Cloudflare Turnstile for the two forms people without an account can send (the site key is in /config.js).
  function turnstile(box) {
    var key = window.ACQ && window.ACQ.turnstileSiteKey, id = null;
    if (key && box) {
      var s = document.createElement("script");
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.async = true;
      s.onload = function () { if (window.turnstile) id = window.turnstile.render(box, { sitekey: key, action: "check", appearance: "interaction-only" }); };
      document.head.appendChild(s);
    }
    return {
      token: function () { return id !== null && window.turnstile ? window.turnstile.getResponse(id) || "" : ""; },
      reset: function () { if (id !== null && window.turnstile) window.turnstile.reset(id); },
    };
  }

  // ---- sample data: round numbers, invented names, no real address ----
  var S = {
    zip: { zip: "48200", buyers: 4, low: 55000, high: 65000, basis: 11, line: "4 active cash buyers bought as-is houses in 48200 for $55,000 to $65,000 over the last 12 months (11 purchases).", note: "What active buyers have been paying, from county deeds. Evidence of demand, not an offer or a promise to buy." },
    bid: { status: "bid", buyers: 4, confirmed: 1, low: 58000, high: 66000, basis: 11, line: "4 active cash buyers buy in 48200 (1 confirmed their buy box). They paid $58,000 to $66,000 for as-is houses this size there (11 purchases, newest Oct 2026).", source: "county deed records" },
    records: [
      { name: "Sample Homes LLC", standingLabel: "Closes often", lines: ["14 recorded purchases since Mar 2025; 7 in the last 12 months.", "5 bought and sold again, typically after 7 months.", "Buys mostly in 48200, 48201.", "Last purchase recorded Oct 2026."] },
      { name: "Example Holdings Inc", standingLabel: "Closes", lines: ["6 recorded purchases since Jan 2025; 3 in the last 12 months.", "No resales recorded yet.", "Buys mostly in 48200.", "Last purchase recorded Aug 2026."] },
    ],
    requests: [{ zip: "48200", address: "123 Sample St", name: "Pat Sample", phone: "+13135550111", email: null, note: "Inherited it, needs a roof.", routedAt: "2026-12-17T15:00:00Z", consentAt: "2026-12-17T15:00:00Z", stopped: false }, { zip: "48200", routedAt: "2026-12-10T15:00:00Z", stopped: true }],
    file: {
      intact: true, madeAt: "2026-12-18T12:00:00Z", expiresAt: "2027-02-16T12:00:00Z", quotesOpen: true,
      file: {
        mode: "wholesaler", madeOn: "2026-12-18", ready: 7, total: 8, fingerprint: "1a2b3c4d5e6f7a8b", missing: ["Closing: Pick the title company or attorney who will close it."],
        note: "Made by Hestia from public county records and what the user recorded. Not an appraisal, a title report, a contract or legal advice. Every number names its source; check them before you rely on them.",
        sections: [
          { key: "house", title: "The house", ready: true, lines: [{ text: "500 Sample Ave, 48200 (1,000 sq ft, built 1948)", source: "county records" }] },
          { key: "value", title: "Fixed-up value", ready: true, lines: [{ text: "$100,000 to $120,000 fixed up, from 5 renovated county sales nearby.", source: "county sales records" }, { text: "7 Example St: sold $115,000, 1,050 sq ft, 0.3 mi", source: "county sales records", date: "2026-09-01" }] },
          { key: "twins", title: "Finished flips nearby", ready: true, lines: [{ text: "1 Example Ct: Bought $38,000 in Nov 2025, resold $112,000 in Jun 2026 (7 months later), 0.2 miles away.", source: "county deed records", date: "2026-06-01" }, { text: "From county deed records. The gap between the two prices isn't profit: repairs, holding and closing costs aren't recorded." }] },
          { key: "bid", title: "Who buys here", ready: true, lines: [{ text: "4 active cash buyers buy in 48200. They paid $58,000 to $66,000 for as-is houses this size there (11 purchases, newest Oct 2026).", source: "county deed records" }] },
          { key: "repairs", title: "Repairs", ready: true, lines: [{ text: "$60,000 (Full gut). The user has walked it or has photos.", source: "the user's repair prices" }] },
          { key: "price", title: "Contract", ready: true, lines: [{ text: "Seller accepted $30,000. The contract will be assigned.", source: "recorded by the user" }] },
          { key: "taxes", title: "Taxes and liens", ready: true, lines: [{ text: "Property taxes are behind: $4,000 owed.", source: "county treasurer", date: "2026-12-17" }] },
          { key: "closing", title: "Closing", ready: false, missing: "Pick the title company or attorney who will close it.", lines: [] },
        ],
      },
    },
    files: [{ address: "500 Sample Ave, 48200 (1,000 sq ft, built 1948)", ready: 7, total: 8, missing: ["Closing: Pick the title company or attorney who will close it."], token: "sample", id: "sample", open: true, state: "MI", madeAt: "2026-12-18T12:00:00Z", quotes: [{ listed: true, kind: "lender", company: "Example Lending", name: "Lee Sample", email: "lee@example.com", amount: 90000, rate: 10, points: 2, months: 6 }, { kind: "lender", company: "Sample Capital", name: "Sam Example", email: "sam@example.com", amount: 90000, rate: 12, points: 1, months: 12 }] }],
  };

  function bidCard(b) {
    if (b.status === "unknown") return '<p class="kicker">Standing bid</p><p class="big">Unknown</p><p>' + esc(b.line) + "</p>";
    return '<p class="kicker">Standing bid</p><p class="big">' + money(b.low) + " to " + money(b.high) + "</p><p>" + esc(b.line) + '</p><span class="src">Source: ' + esc(b.source || "county deed records") + "</span>";
  }

  // ---- home: the loop, and a ZIP's standing bid ----
  function home() {
    var form = $("zip-form"), out = $("zip-out"), msg = $("zip-msg");
    function show(z, sample) {
      out.hidden = false;
      out.innerHTML = (sample ? sampleTag : "") + '<p class="kicker">Cash buyers in ' + esc(z.zip) + "</p>" + (z.low ? '<p class="big">' + money(z.low) + " to " + money(z.high) + "</p>" : "") + "<p>" + esc(z.line) + '</p><p class="note">' + esc(z.note) + "</p>";
    }
    if (SAMPLE) show(S.zip, true);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var zip = $("zip").value.trim();
      if (!/^\d{5}$/.test(zip)) return say(msg, "Type a 5-digit ZIP.", "bad");
      if (SAMPLE) return show(Object.assign({}, S.zip, { zip: zip, line: S.zip.line.replace("48200", zip) }), true);
      say(msg, "");
      busy(form.querySelector("button"), true);
      call({ action: "zip", zip: zip }).then(function (z) { show(z, false); }).catch(function (e2) { out.hidden = true; fail(msg, e2); }).then(function () { busy(form.querySelector("button"), false); });
    });
  }

  // ---- sell: an owner asks to hear from local investors ----
  function sell() {
    var form = $("sell-form"), msg = $("sell-msg"), done = $("sell-done"), consent = $("consent-text");
    var widget = turnstile($("ts"));
    var version = "";
    call({ action: "state" }).then(function (st) {
      version = st.consentVersion;
      consent.textContent = st.consent;
      if (st.live.indexOf("sellers") < 0 && !SAMPLE) { $("sell-closed").hidden = false; form.hidden = true; }
    }).catch(function () { if (!SAMPLE) { $("sell-closed").hidden = false; form.hidden = true; } });
    if (SAMPLE) consent.textContent = "I own this house or have authority to sell it. I'm asking to be contacted about it by up to 3 local investors who use Acq.Desk… (the full wording shows here)";
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (SAMPLE) { form.hidden = true; done.hidden = false; done.innerHTML = sampleTag + "<h2>Request received</h2><p>Up to 3 local investors can now contact you. Nothing was sent: this is a sample.</p>"; return; }
      var b = { action: "sell", name: $("s-name").value, address: $("s-address").value, zip: $("s-zip").value, email: $("s-email").value, phone: $("s-phone").value, note: $("s-note").value, consent: $("s-consent").checked, consentVersion: version, turnstile: widget.token() };
      say(msg, "");
      busy(form.querySelector("button"), true);
      call(b).then(function (r) {
        form.hidden = true;
        done.hidden = false;
        var stopUrl = location.origin + "/hestia/stop.html?t=" + encodeURIComponent(r.stop);
        done.innerHTML = "<h2>Request received</h2><p>" + (r.investors ? "It went to " + r.investors + " local investor" + (r.investors === 1 ? "" : "s") + ". They may call, text or email you." : "No investor on Acq.Desk covers your ZIP yet. Your request is saved and nobody will contact you unless one starts buying there.") + '</p><p class="note">Changed your mind? Open this link any time to stop it: <a href="' + esc(stopUrl) + '">' + esc(stopUrl) + "</a>. Save it now; it isn't emailed to you.</p>";
      }).catch(function (e2) { widget.reset(); fail(msg, e2); }).then(function () { busy(form.querySelector("button"), false); });
    });
  }

  function stop() {
    var msg = $("stop-msg"), t = q.get("t") || "";
    $("stop-btn").addEventListener("click", function () {
      busy($("stop-btn"), true);
      call({ action: "stop", token: t }).then(function (r) {
        $("stop-btn").hidden = true;
        say(msg, r.ok ? "Done. Your request is stopped and investors can no longer see your details. If one already has your number, tell them to stop and they must." : "We couldn't find that request. Check the link.", r.ok ? "good" : "bad");
      }).catch(function (e) { busy($("stop-btn"), false); fail(msg, e); });
    });
  }

  // ---- buy: a cash buyer confirms their own buy box, with no account ----
  // Three ways in: the form (one confirmation email), ?c=<token> from that email, ?m=<token> to change it later.
  // Someone signed in to Acq.Desk can also save a box on their account.
  function buy() {
    var form = $("box-form"), msg = $("box-msg"), sent = $("box-sent"), widget = turnstile($("ts"));
    var manage = q.get("m") || "", signed = !SAMPLE && !manage && !q.get("c") && session();
    function fill(b, note) {
      if (!b) return;
      $("email-row").hidden = true;
      $("b-company").value = b.company || "";
      $("b-zips").value = (b.zips || []).join(", ");
      $("b-min").value = b.price_min == null ? "" : b.price_min;
      $("b-max").value = b.price_max == null ? "" : b.price_max;
      $("b-funds").value = b.funds || "cash";
      $("b-asis").checked = b.as_is !== false;
      var n = (b.zips || []).length;
      $("box-state").textContent = note || (b.active === false ? "Paused: you aren't counted as a buyer right now." : "Confirmed. You count as a buyer in " + n + " ZIP" + (n === 1 ? "" : "s") + ".");
      $("box-pause").hidden = false;
      $("box-pause").textContent = b.active === false ? "Turn back on" : "Pause my buy box";
      $("box-pause").dataset.next = b.active === false ? "1" : "0";
      $("box-remove").hidden = !manage;
    }
    var fields = function () { return { company: $("b-company").value, zips: $("b-zips").value, priceMin: $("b-min").value, priceMax: $("b-max").value, funds: $("b-funds").value, asIs: $("b-asis").checked }; };

    if (SAMPLE) fill({ company: "Sample Homes LLC", zips: ["48200", "48201"], price_min: 40000, price_max: 90000, funds: "cash", as_is: true, active: true });
    else if (q.get("c")) {
      call({ action: "buyer_confirm", token: q.get("c") }).then(function (r) {
        manage = r.manage;
        history.replaceState(null, "", "/hestia/buy.html?m=" + encodeURIComponent(manage));
        fill(r.box, "Confirmed. Bookmark this page: it's how you change or remove your buy box.");
      }).catch(function (e) { fail(msg, e); });
    } else if (manage) call({ action: "buyer_box", manage: manage }).then(function (r) { fill(r.box); }).catch(function (e) { fail(msg, e); });
    else if (signed) call({ action: "box" }, true).then(function (r) { if (r.box) fill(r.box); else { $("email-row").hidden = true; $("box-state").textContent = "You're signed in to Acq.Desk, so this saves to your account. No email needed."; } }).catch(function (e) { fail(msg, e); });
    else call({ action: "state" }).then(function (st) { if (st.live.indexOf("buyers") < 0) { $("box-closed").hidden = false; form.hidden = true; } }).catch(function () { $("box-closed").hidden = false; form.hidden = true; });

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (SAMPLE) return say(msg, "Sample only: nothing was saved.", "good");
      var btn = $("box-save");
      busy(btn, true);
      var done = function () { busy(btn, false); };
      if (manage) return call(Object.assign({ action: "buyer_save", manage: manage }, fields())).then(function (r) { fill(r.box); say(msg, "Saved.", "good"); }).catch(function (e2) { fail(msg, e2); }).then(done);
      if (signed) return call(Object.assign({ action: "box_save" }, fields()), true).then(function (r) { fill(r.box); say(msg, "Saved.", "good"); }).catch(function (e2) { fail(msg, e2); }).then(done);
      call(Object.assign({ action: "buyer_join", email: $("b-email").value, turnstile: widget.token() }, fields())).then(function (r) {
        form.hidden = true;
        sent.hidden = false;
        sent.innerHTML = r.emailed
          ? "<h2>Check your email</h2><p>We sent one link to " + esc($("b-email").value.trim()) + ". Open it to confirm, and you're counted. If it isn't there in a few minutes, look in spam.</p>"
          : "<h2>We couldn't send the email</h2><p>Your buy box isn't confirmed yet. Please try again in a little while.</p>";
      }).catch(function (e2) { widget.reset(); fail(msg, e2); }).then(done);
    });
    $("box-pause").addEventListener("click", function () {
      if (SAMPLE) return;
      var on = $("box-pause").dataset.next === "1";
      (manage ? call({ action: "buyer_pause", manage: manage, active: on }) : call({ action: "box_pause", active: on }, true)).then(function (r) { fill(r.box); }).catch(function (e) { fail(msg, e); });
    });
    $("box-remove").addEventListener("click", function () {
      if (!manage || !confirm("Remove your buy box? You'll stop being counted as a buyer.")) return;
      call({ action: "buyer_remove", manage: manage }).then(function () { form.hidden = true; sent.hidden = false; sent.innerHTML = "<h2>Removed</h2><p>Your buy box and your email are deleted.</p>"; }).catch(function (e) { fail(msg, e); });
    });
  }

  // ---- lenders: a lender or title company lists itself, then sees the deals opened to it ----
  function lenders() {
    var form = $("fund-form"), msg = $("fund-msg"), sent = $("fund-sent"), widget = turnstile($("ts"));
    function kind() { $("f-loans").hidden = $("f-kind").value !== "lender"; }
    $("f-kind").addEventListener("change", kind); kind();
    function inbox(r, token, sample) {
      form.hidden = true;
      $("inbox").hidden = false;
      $("inbox-me").textContent = r.me.company;
      $("inbox-state").textContent = r.status === "waiting" ? "Your email is confirmed. A person at Acq.Desk checks every listing before it sees a deal; this page fills in once yours is approved." : r.status === "paused" ? "Your listing is paused." : (r.me.kind === "lender" ? "Lender" : "Title company") + " in " + r.me.states.join(", ") + ".";
      $("inbox-out").innerHTML = (sample ? sampleTag : "") + (r.files.length ? '<ul class="plain">' + r.files.map(function (f) {
        var url = "/hestia/file.html?t=" + encodeURIComponent(f.token) + "&f=" + encodeURIComponent(token) + (sample ? "&sample=1" : "");
        return "<li><div class=\"sec-head\"><b>" + esc(f.house) + '</b><span class="pill">' + f.ready + " of " + f.total + ' ready</span></div><span class="src">Opened ' + day(f.openedAt) + (f.contractPrice ? " · seller accepted " + money(f.contractPrice) : "") + '</span><div class="actions"><a class="btn ghost" href="' + esc(url) + '">Read the file and send terms</a></div></li>';
      }).join("") + "</ul>" : '<p class="muted">' + (r.status === "open" ? "No deals are open in your states right now." : "Nothing to show yet.") + "</p>");
    }
    if (SAMPLE) inbox({ status: "open", me: { kind: "lender", company: "Example Lending", states: ["MI"] }, files: [{ token: "sample", house: "500 Sample Ave, 48200 (1,000 sq ft, built 1948)", ready: 7, total: 8, openedAt: "2026-12-18T12:00:00Z", contractPrice: 30000 }] }, "sample", true);
    else if (q.get("c")) call({ action: "funder_confirm", token: q.get("c") }).then(function (r) { location.replace("/hestia/lenders.html?i=" + encodeURIComponent(r.inbox)); }).catch(function (e) { fail(msg, e); });
    else if (q.get("i")) call({ action: "funder_inbox", token: q.get("i") }).then(function (r) { inbox(r, q.get("i"), false); }).catch(function (e) { fail(msg, e); });
    else call({ action: "state" }).then(function (st) { if (st.live.indexOf("lenders") < 0) { $("fund-closed").hidden = false; form.hidden = true; } }).catch(function () { $("fund-closed").hidden = false; form.hidden = true; });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var btn = form.querySelector("button");
      busy(btn, true);
      call({ action: "funder_join", kind: $("f-kind").value, company: $("f-company").value, name: $("f-name").value, email: $("f-email").value, states: $("f-states").value, loanMin: $("f-min").value, loanMax: $("f-max").value, note: $("f-note").value, turnstile: widget.token() })
        .then(function (r) {
          form.hidden = true;
          sent.hidden = false;
          sent.innerHTML = r.emailed ? "<h2>Check your email</h2><p>We sent one link to " + esc($("f-email").value.trim()) + ". Open it to confirm your listing.</p>" : "<h2>We couldn't send the email</h2><p>Your listing isn't confirmed yet. Please try again in a little while.</p>";
        }).catch(function (e2) { widget.reset(); fail(msg, e2); }).then(function () { busy(btn, false); });
    });
  }

  // ---- desk: what the loop gives an Acq.Desk user ----
  function desk() {
    var bidForm = $("bid-form"), bidOut = $("bid-out"), bidMsg = $("bid-msg");
    function showBid(r, sample) { bidOut.hidden = false; bidOut.innerHTML = (sample ? sampleTag : "") + bidCard(r.bid) + '<p class="note">' + esc(r.note || S.zip.note) + "</p>"; }
    bidForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var zip = $("bid-zip").value.trim();
      if (!/^\d{5}$/.test(zip)) return say(bidMsg, "Type a 5-digit ZIP.", "bad");
      if (SAMPLE) return showBid({ bid: S.bid }, true);
      say(bidMsg, "");
      busy(bidForm.querySelector("button"), true);
      var calls = [call({ action: "bid", zip: zip, sqft: $("bid-sqft").value }, true).then(function (r) { showBid(r, false); })];
      calls.push(call({ action: "records", zip: zip }, true).then(function (r) { showRecords(r.records, r.note, false); }).catch(function (e2) { $("rec-out").innerHTML = '<p class="muted">' + esc(e2.notOpen ? "Track records aren't switched on yet." : e2.message) + "</p>"; }));
      Promise.all(calls).catch(function (e2) { fail(bidMsg, e2); }).then(function () { busy(bidForm.querySelector("button"), false); });
    });

    function showRecords(list, note, sample) {
      $("rec-out").innerHTML = (sample ? sampleTag : "") + (list.length ? '<ul class="plain">' + list.map(function (t) {
        return "<li><div class=\"sec-head\"><b>" + esc(t.name) + '</b><span class="pill">' + esc(t.standingLabel) + "</span></div>" + t.lines.map(function (l) { return '<span class="src">' + esc(l) + "</span>"; }).join("") + "</li>";
      }).join("") + "</ul>" : '<p class="muted">No active buyers with a record in that ZIP yet.</p>') + '<p class="note">' + esc(note || "From recorded deeds only. It shows what closed, not what fell through, and a company can buy under more than one name.") + "</p>";
    }

    function showRequests(list, sample) {
      $("req-out").innerHTML = (sample ? sampleTag : "") + (list.length ? '<ul class="plain">' + list.map(function (r) {
        if (r.stopped) return '<li><span class="pill no">Stopped by the owner</span> <span class="src">A request in ' + esc(r.zip) + " from " + day(r.routedAt) + ". Don't contact them.</span></li>";
        var reach = [r.phone ? '<a href="tel:' + esc(r.phone) + '">' + esc(r.phone) + "</a>" : "", r.email ? '<a href="mailto:' + esc(r.email) + '">' + esc(r.email) + "</a>" : ""].filter(Boolean).join(" · ");
        return "<li><b>" + esc(r.address) + ", " + esc(r.zip) + "</b><br>" + esc(r.name) + " · " + reach + (r.note ? '<span class="src">"' + esc(r.note) + '"</span>' : "") + '<span class="src">Asked to be contacted on ' + day(r.consentAt) + ". No price in writing: numbers go by phone, after you approve your max offer.</span></li>";
      }).join("") + "</ul>" : '<p class="muted">No owner has asked for investors in your ZIPs yet.</p>');
    }

    function showFiles(list, sample) {
      $("files-out").innerHTML = (sample ? sampleTag : "") + (list.length ? '<ul class="plain">' + list.map(function (f) {
        var url = location.origin + "/hestia/file.html?t=" + encodeURIComponent(f.token) + (sample ? "&sample=1" : "");
        var quotes = (f.quotes || []).map(function (x) {
          return '<span class="src">' + (x.listed ? '<span class="pill">Checked by Acq.Desk</span> ' : "") + esc(x.company) + " (" + esc(x.name) + ", " + esc(x.email) + "): " + (x.kind === "lender" ? money(x.amount) + " at " + x.rate + "%" + (x.points != null ? ", " + x.points + (Number(x.points) === 1 ? " point" : " points") : "") + (x.months ? ", " + x.months + " months" : "") : "closing fee " + money(x.fee)) + "</span>";
        }).join("");
        return "<li><div class=\"sec-head\"><b>" + esc(f.address) + '</b><span class="pill' + (f.ready === f.total ? "" : " no") + '">' + f.ready + " of " + f.total + ' ready</span></div><span class="src">Made ' + day(f.madeAt) + (f.missing && f.missing.length ? ". Still missing: " + esc(f.missing.join(" ")) : "") + '</span><div class="actions"><a class="btn ghost" href="' + esc(url) + '">Open the file</a><button class="ghost" data-copy="' + esc(url) + '">Copy the link</button>' + (f.id ? '<button class="ghost" data-open="' + esc(f.id) + '" data-on="' + (f.open ? "0" : "1") + '">' + (f.open ? "Close to lenders" : "Open to lenders") + "</button>" : "") + "</div>" + (f.open ? '<span class="src">Open to checked lenders and title companies in ' + esc(f.state || "this state") + ".</span>" : "") + (quotes ? '<p class="kicker" style="margin-top:12px">Terms sent back, cheapest first</p>' + quotes : "") + "</li>";
      }).join("") + "</ul>" : '<p class="muted">No deal files yet. Make one from a deal that is under contract.</p>');
    }
    var openNote = "";
    document.addEventListener("click", function (e) {
      var id = e.target && e.target.getAttribute && e.target.getAttribute("data-open");
      if (id && !SAMPLE) {
        var on = e.target.getAttribute("data-on") === "1";
        if (on && !confirm(openNote || "Open this file to checked lenders in this house's state?")) return;
        call({ action: "file_open", id: id, open: on }, true).then(loadFiles).catch(function (e2) { $("file-msg").className = "msg" + (e2.notOpen ? "" : " bad"); $("file-msg").textContent = e2.notOpen ? "Opening files to lenders isn't switched on yet." : e2.message; });
        return;
      }
      var u = e.target && e.target.getAttribute && e.target.getAttribute("data-copy");
      if (!u) return;
      (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(function () { e.target.textContent = "Copied"; }, function () { prompt("Copy this link:", u); });
    });

    if (SAMPLE) {
      showBid({ bid: S.bid }, true); showRecords(S.records, "", true); showRequests(S.requests, true); showFiles(S.files, true);
      $("me-out").innerHTML = sampleTag + "<p>3 deals marked closed on Acq.Desk; 2 in the last 12 months.</p><span class=\"src\">Source: recorded by the user on Acq.Desk</span>";
      $("deal-pick").innerHTML = '<option value="">500 Sample Ave (under contract)</option>';
      return;
    }
    var s = session();
    if (!s) { $("signin").hidden = false; return; }
    call({ action: "requests" }, true).then(function (r) { showRequests(r.requests, false); }).catch(function (e) { $("req-out").innerHTML = '<p class="muted">' + esc(e.message) + "</p>"; });
    function loadFiles() { return call({ action: "files" }, true).then(function (r) { openNote = r.openNote || ""; showFiles(r.files, false); }).catch(function (e) { $("files-out").innerHTML = '<p class="muted">' + esc(e.message) + "</p>"; }); }
    loadFiles();
    call({ action: "me" }, true).then(function (r) { $("me-out").innerHTML = "<p>" + esc(r.record.line) + '</p><span class="src">Source: ' + esc(r.record.source) + "</span>"; }).catch(function () {});
    // the desk's deals that are under contract or later, read with the user's own token (row-level security applies)
    fetch(BASE + "/rest/v1/deals?stage=in.(under_contract,marketing,assigned,at_title)&select=id,address,stage&order=updated_at.desc&limit=50", { headers: { apikey: KEY, Authorization: "Bearer " + s.access_token } })
      .then(function (r) { return r.ok ? r.json() : []; })
      .then(function (deals) {
        $("deal-pick").innerHTML = deals.length ? deals.map(function (d) { return '<option value="' + esc(d.id) + '">' + esc(d.address) + "</option>"; }).join("") : '<option value="">No deal is under contract yet</option>';
        $("file-make").disabled = !deals.length;
      });
    $("file-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var msg = $("file-msg");
      busy($("file-make"), true);
      call({ action: "file_make", deal_id: $("deal-pick").value, exit: $("deal-exit").value }, true)
        .then(function (r) { say(msg, "Made: " + r.file.ready + " of " + r.file.total + " sections ready. Nothing was sent; copy the link below to share it yourself.", "good"); return loadFiles(); })
        .catch(function (e2) { fail(msg, e2); }).then(function () { busy($("file-make"), false); });
    });
  }

  // ---- file: a deal file by its private link, and terms sent back ----
  function file() {
    var out = $("file-out"), msg = $("file-msg"), t = q.get("t") || "", funder = q.get("f") || "";
    function show(r, sample) {
      var f = r.file;
      out.innerHTML = (sample ? sampleTag : "") + '<div class="card"><p class="kicker">Deal file · ' + (f.mode === "wholesaler" ? "wholesale" : "investor purchase") + '</p><p class="big">' + f.ready + " of " + f.total + ' sections ready</p><p class="muted small">Made ' + day(f.madeOn) + " · fingerprint " + esc(f.fingerprint) + " · " + (r.intact ? "unchanged since it was made" : "<b>changed since it was made: don't rely on it</b>") + "</p></div>" +
        f.sections.map(function (s) {
          return '<div class="card"><div class="sec-head"><h2>' + esc(s.title) + '</h2><span class="pill' + (s.ready ? "" : " no") + '">' + (s.ready ? "Ready" : "Missing") + "</span></div>" + (s.lines.length ? '<ul class="plain">' + s.lines.map(function (l) { return "<li>" + esc(l.text) + (l.source ? '<span class="src">Source: ' + esc(l.source) + (l.date ? ", " + day(l.date) : "") + "</span>" : "") + "</li>"; }).join("") + "</ul>" : "") + (s.ready ? "" : '<p class="muted small">' + esc(s.missing || "") + "</p>") + "</div>";
        }).join("") + '<p class="note">' + esc(f.note) + "</p>";
      // a listed lender arrives from their own page (?f=): their company, name and email are already on file
      $("quote-card").hidden = !(r.quotesOpen || (r.lendersOpen && funder));
      if (funder) { $("q-who").hidden = true; $("q-mail").hidden = true; }
    }
    if (SAMPLE) show(S.file, true);
    else call({ action: "file", token: t }).then(function (r) { show(r, false); }).catch(function (e) { fail(msg, e); });
    var form = $("quote-form"), qmsg = $("quote-msg"), widget = turnstile($("ts"));
    function kind() { var k = $("q-kind").value; $("lender-fields").hidden = k !== "lender"; $("title-fields").hidden = k !== "title"; }
    $("q-kind").addEventListener("change", kind); kind();
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (SAMPLE) return say(qmsg, "Sample only: nothing was sent.", "good");
      busy(form.querySelector("button"), true);
      call({ action: "quote", token: t, funder: funder || undefined, kind: $("q-kind").value, company: $("q-company").value, name: $("q-name").value, email: $("q-email").value, amount: $("q-amount").value, rate: $("q-rate").value, points: $("q-points").value, months: $("q-months").value, fee: $("q-fee").value, note: $("q-note").value, turnstile: widget.token() })
        .then(function () { form.hidden = true; say(qmsg, "Sent. They'll see your terms beside any others and answer you by email. Nothing is agreed until you both sign with the title company.", "good"); })
        .catch(function (e2) { widget.reset(); fail(qmsg, e2); }).then(function () { busy(form.querySelector("button"), false); });
    });
  }

  ({ home: home, sell: sell, stop: stop, buy: buy, lenders: lenders, desk: desk, file: file })[page]();
})();

// Waitlist for the official launch: handles every .wl-form on the page, and shows a one-time popup
// on a visitor's first visit. Joins go to the join_waitlist RPC (public anon key, insert-only).
(function () {
  var RPC = "https://hnonwatsxxmhwypbjtzt.supabase.co/rest/v1/rpc/join_waitlist";
  var FN = "https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/waitlist";
  var SEATS = "https://hnonwatsxxmhwypbjtzt.supabase.co/rest/v1/rpc/founder_seats_left";
  var WL_COUNT = "https://hnonwatsxxmhwypbjtzt.supabase.co/rest/v1/rpc/waitlist_count";
  var CUSTOM = "https://hnonwatsxxmhwypbjtzt.supabase.co/rest/v1/rpc/request_custom_plan";
  var KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhub253YXRzeHhtaHd5cGJqdHp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUwNTU2NjIsImV4cCI6MjExMDYzMTY2Mn0.X7ImUYdCuXPQUDHj3I8pswwOF837SvkmCJhiyzgffMc";
  var SEEN = "acq_waitlist_seen";
  // Funnel step counts (migration 0041): counts only, once per step per page view. window.acqStep("check_view").
  var STEP_RPC = "https://hnonwatsxxmhwypbjtzt.supabase.co/rest/v1/rpc/count_site_step";
  var stepped = {};
  window.acqStep = function (step) {
    if (!step || stepped[step]) return;
    stepped[step] = true;
    try {
      fetch(STEP_RPC, { method: "POST", keepalive: true, headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" }, body: JSON.stringify({ p_step: step }) }).catch(function () {});
    } catch (e) {}
  };
  var pageKind = location.pathname === "/" || location.pathname === "/index.html" ? "home" : null;
  if (pageKind === "home") window.acqStep("home_view");
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  };
  var q = new URLSearchParams(location.search);
  var ATTR_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid", "twclid"];
  function attribution() {
    var out = {};
    ATTR_KEYS.forEach(function (k) { var v = q.get(k); if (v) out[k] = v.slice(0, 200); });
    return out;
  }
  var source = ["utm_source", "utm_medium", "utm_campaign"].map(function (k) { return q.get(k); }).filter(Boolean).join(" / ")
    || (document.referrer && document.referrer.indexOf(location.host) < 0 ? document.referrer.replace(/^https?:\/\//, "").split("/")[0] : "")
    || "direct";
  var siteKey = window.ACQ && window.ACQ.turnstileSiteKey;
  var widgetQueue = [];
  // Explicit render so a form added after load (the first-visit popup) still gets a widget.
  // The implicit api.js scan only sees forms that exist when the script arrives.
  function mountWidget(form) {
    if (!siteKey || !form || form.querySelector(".cf-turnstile")) return;
    var box = document.createElement("div");
    box.className = "cf-turnstile";
    var btn = form.querySelector("button[type=submit]");
    if (btn) form.insertBefore(box, btn);
    else form.appendChild(box);
    function render() {
      if (!window.turnstile || box.getAttribute("data-widget-id")) return;
      var id = window.turnstile.render(box, { sitekey: siteKey, action: "waitlist" });
      box.setAttribute("data-widget-id", String(id));
    }
    if (window.turnstile) render();
    else widgetQueue.push(render);
  }
  function mountWidgets(root) {
    if (!siteKey || !root || !root.querySelectorAll) return;
    if (root.matches && root.matches(".wl-form, .cp-form, .ct-form")) mountWidget(root);
    root.querySelectorAll(".wl-form, .cp-form, .ct-form").forEach(mountWidget);
  }
  function turnstileToken(form) {
    var box = form.querySelector(".cf-turnstile");
    var id = box && box.getAttribute("data-widget-id");
    if (id && window.turnstile && window.turnstile.getResponse) {
      var fromApi = window.turnstile.getResponse(id);
      if (fromApi) return fromApi;
    }
    var input = form.querySelector("[name=cf-turnstile-response]");
    return input ? input.value : "";
  }
  function resetWidget(form) {
    var box = form.querySelector(".cf-turnstile");
    var id = box && box.getAttribute("data-widget-id");
    if (id && window.turnstile && window.turnstile.reset) window.turnstile.reset(id);
  }
  if (siteKey) {
    var ts = document.createElement("script");
    ts.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    ts.async = true;
    ts.onload = function () {
      var queued = widgetQueue.slice();
      widgetQueue = [];
      queued.forEach(function (fn) { fn(); });
    };
    document.head.appendChild(ts);
    mountWidgets(document);
    if (window.MutationObserver && document.body) {
      new MutationObserver(function (records) {
        records.forEach(function (rec) {
          rec.addedNodes.forEach(function (node) { mountWidgets(node); });
        });
      }).observe(document.body, { childList: true, subtree: true });
    }
  }

  var css = ""
    + ".wl-msg{flex-basis:100%;font-size:16px;font-weight:600;min-height:1px}.wl-msg.ok{color:#366948}.wl-msg.err{color:#9B2C2C}"
    + ".wl-done input,.wl-done select,.wl-done button{display:none!important}.wl-msg a.wl-open{color:inherit;font-weight:800;white-space:nowrap}"
    + ".wlm{position:fixed;inset:0;z-index:100;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(18,21,19,.42);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);opacity:0;transition:opacity .25s ease}"
    + ".wlm.open{opacity:1}"
    + ".wlm-card{position:relative;width:100%;max-width:440px;max-height:calc(100vh - 32px);overflow:auto;background:radial-gradient(420px 220px at 50% -60px,rgba(54,105,72,.09),transparent 70%),#FCFCFF;border:1px solid #E4E5EC;border-radius:32px;padding:40px 32px 26px;text-align:center;box-shadow:0 40px 90px -30px rgba(18,21,19,.5),0 0 0 1px rgba(255,255,255,.6) inset;transform:translateY(12px) scale(.98);transition:transform .3s cubic-bezier(.2,.8,.2,1);font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#121513;-webkit-font-smoothing:antialiased}"
    + ".wlm.open .wlm-card{transform:none}"
    + ".wlm-x{position:absolute;top:14px;right:14px;width:36px;height:36px;border-radius:50%;border:1px solid #E4E5EC;background:#F8F8FF;color:#5C625F;font-size:20px;line-height:34px;cursor:pointer;transition:color .15s,border-color .15s}"
    + ".wlm-x:hover{color:#121513;border-color:#CACDD2}"
    + ".wlm-card img{width:56px;height:56px;display:block;margin:0 auto}"
    + ".wlm-brand{margin-top:10px;font-weight:800;font-size:19px;letter-spacing:-.02em}.wlm-brand b{color:#366948;font-weight:800}"
    + ".wlm-eyebrow{display:inline-block;margin-top:18px;font-size:12px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:#366948}"
    + ".wlm-card h2{margin-top:6px;font-size:30px;line-height:1.1;letter-spacing:-.035em;font-weight:800;text-wrap:balance;background:linear-gradient(180deg,#121513 35%,#4A504D 100%);-webkit-background-clip:text;background-clip:text;color:transparent}"
    + ".wlm-card p.sub{text-wrap:pretty;margin-top:10px;color:#5C625F;font-size:16px;line-height:1.55}"
    + ".wlm-seats{margin-top:14px;display:inline-flex;align-items:center;gap:8px;background:#fff;border:1px solid #E4E5EC;border-radius:999px;padding:7px 14px;font-size:14px;font-weight:600;color:#121513}"
    + ".wlm-seats i{width:8px;height:8px;border-radius:50%;background:#2F7D4E;box-shadow:0 0 0 4px rgba(47,125,78,.15)}"
    + ".wlm-seats b{font-weight:800;color:#24503A;font-variant-numeric:tabular-nums}"
    + ".wlm-card form{margin-top:20px;display:flex;flex-direction:column;gap:10px}"
    + ".wlm-card .wl-form input,.wlm-card .wl-form select{flex:none;width:100%;height:auto;font:inherit;font-size:16px;padding:14px 18px;border-radius:999px;border:1px solid #DCDDE5;background:#fff;color:#121513;outline:none;transition:border-color .15s,box-shadow .15s}"
    + ".wlm-card input:focus,.wlm-card select:focus{border-color:#366948;box-shadow:0 0 0 3px rgba(54,105,72,.18)}"
    + ".wlm-card button[type=submit]{width:100%;margin-top:4px;font:inherit;font-weight:700;font-size:16px;padding:15px;border:0;border-radius:999px;background:linear-gradient(180deg,#437F58 0%,#366948 55%,#2C5A3D 100%);color:#fff;cursor:pointer;box-shadow:0 14px 32px -10px rgba(54,105,72,.65),0 0 0 1px rgba(36,80,58,.35),inset 0 1px 0 rgba(255,255,255,.28);transition:transform .15s,box-shadow .15s}"
    + ".wlm-card button[type=submit]:hover{transform:translateY(-1px);box-shadow:0 18px 40px -10px rgba(54,105,72,.75),0 0 0 1px rgba(36,80,58,.4),inset 0 1px 0 rgba(255,255,255,.3)}"
    + ".wlm-card button[disabled]{opacity:.6;transform:none}"
    + ".wlm-card .fine{text-wrap:balance;margin-top:14px;font-size:13px;color:#6B716E}.wlm-card .fine a{color:#6B716E}"
    + ".wlm-card .wl-msg{margin-top:4px}"
    + "@media (max-width:420px){.wlm-card{padding:36px 20px 22px;border-radius:28px}.wlm-card h2{font-size:26px}}"
    + ".wlm-card .cf-turnstile{display:flex;justify-content:center}";
  var style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  function wire(form, onJoined) {
    form.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      var msg = form.querySelector(".wl-msg"), btn = form.querySelector("button[type=submit]");
      var email = (form.email.value || "").trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) { msg.className = "wl-msg err"; msg.textContent = "Enter a valid email."; return; }
      if (siteKey && !turnstileToken(form)) {
        msg.className = "wl-msg err";
        msg.textContent = "Confirm you're a person, then try again.";
        return;
      }
      btn.disabled = true; msg.className = "wl-msg"; msg.textContent = "";
      try {
        var payload = { p_email: email, p_role: form.role ? form.role.value : null, p_market: form.market ? form.market.value : null, p_source: source };
        var headers = { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" };
        var emailed = false;
        var spot = null;
        var r = null;
        try {
          r = await fetch(FN, {
            method: "POST",
            headers: headers,
            body: JSON.stringify({ action: "join", email: email, role: payload.p_role, market: payload.p_market, source: source, attribution: attribution(), turnstile: turnstileToken(form) }),
          });
        } catch (net) { r = null; }
        // 404 or a network block means the function isn't deployed yet: save through the database instead.
        if (!r || r.status === 404) {
          var fallback = await fetch(RPC, { method: "POST", headers: headers, body: JSON.stringify(payload) });
          if (!fallback.ok) throw new Error(String(fallback.status));
        } else {
          var body = await r.json().catch(function () { return {}; });
          if (!r.ok) throw new Error(body.error || String(r.status));
          emailed = !!body.emailed;
          if (typeof body.spot === "number" && body.spot > 0) spot = body.spot;
        }
        store.set(SEEN, "joined");
        form.classList.add("wl-done");
        msg.className = "wl-msg ok";
        msg.innerHTML = (spot ? "You're #" + spot + " on the waitlist. " : "You're in. ") + "Create your account with this email and use Acq.Desk free until launch on January 1. "
          + '<a class="wl-open" href="/app">Open my desk &rarr;</a>';
        var open = msg.querySelector(".wl-open");
        if (open) open.addEventListener("click", function () { if (pageKind) window.acqStep(pageKind + "_open_desk"); });
        if (pageKind) window.acqStep(pageKind + "_joined");
        loadWaitlistCount();
        try {
          if (window.fbq) {
            window.fbq("track", "Lead", { content_name: "Waitlist", content_category: (form.role && form.role.value) || "unspecified" });
            window.fbq("track", "CompleteRegistration", { content_name: "Waitlist" });
          }
        } catch (e) {}
        if (onJoined) onJoined();
      } catch (e) {
        btn.disabled = false;
        resetWidget(form);
        msg.className = "wl-msg err";
        msg.textContent = e && /person|turnstile/i.test(e.message || "")
          ? "Confirm you're a person, then try again."
          : "Couldn't add you just now. Please try again.";
      }
    });
  }
  document.querySelectorAll(".wl-form").forEach(function (f) { wire(f); });

  function loadSeats() {
    var nodes = document.querySelectorAll("[data-seats]");
    if (!nodes.length) return;
    fetch(SEATS, { method: "POST", headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" }, body: "{}" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (n) {
        if (typeof n !== "number") return;
        nodes.forEach(function (el) { el.textContent = String(n); });
      })
      .catch(function () {});
  }
  loadSeats();
  document.addEventListener("visibilitychange", function () { if (!document.hidden) loadSeats(); });
  setInterval(loadSeats, 60000);

  // Live waitlist counter (Dec 15): the real number of people on the waitlist, from waitlist_count().
  // Stays hidden until a real number loads, so the page never shows a made-up or zero count.
  function loadWaitlistCount() {
    var boxes = document.querySelectorAll(".wl-live");
    if (!boxes.length || document.hidden) return;
    fetch(WL_COUNT, { method: "POST", headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" }, body: "{}" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (n) {
        if (typeof n !== "number" || n < 1) return;
        document.querySelectorAll("[data-waitlist-count]").forEach(function (el) { el.textContent = n.toLocaleString("en-US"); });
        document.querySelectorAll("[data-waitlist-label]").forEach(function (el) { el.textContent = n === 1 ? "person" : "people"; });
        boxes.forEach(function (el) { el.hidden = false; });
      })
      .catch(function () {});
  }
  loadWaitlistCount();
  document.addEventListener("visibilitychange", function () { if (!document.hidden) loadWaitlistCount(); });
  setInterval(loadWaitlistCount, 30000);

  document.querySelectorAll(".ct-form").forEach(function (form) {
    form.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      var msg = form.querySelector(".ct-msg"), btn = form.querySelector("button[type=submit]");
      var email = (form.email.value || "").trim();
      var note = (form.note.value || "").trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) { msg.textContent = "Enter a valid email."; return; }
      if (note.length < 2) { msg.textContent = "Add a short note."; return; }
      btn.disabled = true; msg.textContent = "";
      try {
        var r = await fetch("https://hnonwatsxxmhwypbjtzt.supabase.co/rest/v1/rpc/send_contact", {
          method: "POST",
          headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" },
          body: JSON.stringify({ p_email: email, p_name: form.name.value || null, p_topic: "contact", p_note: note }),
        });
        if (!r.ok) throw new Error(String(r.status));
        form.reset();
        msg.textContent = "Sent. We'll reply at " + email + ".";
      } catch (e) {
        btn.disabled = false;
        msg.textContent = "Couldn't send that. Email hello@acqdesk.app.";
      }
    });
  });

  document.querySelectorAll(".cp-form").forEach(function (form) {
    form.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      var msg = form.querySelector(".cp-msg"), btn = form.querySelector("button[type=submit]");
      var email = (form.email.value || "").trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) { msg.className = "cp-msg err"; msg.textContent = "Enter a valid email."; return; }
      btn.disabled = true; msg.className = "cp-msg"; msg.textContent = "";
      try {
        var r = await fetch(CUSTOM, {
          method: "POST",
          headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" },
          body: JSON.stringify({
            p_email: email,
            p_name: form.name ? form.name.value : null,
            p_company: null,
            p_market: form.market ? form.market.value : null,
            p_note: form.market ? form.market.value : null,
          }),
        });
        if (!r.ok) throw new Error(String(r.status));
        form.classList.add("cp-done");
        msg.className = "cp-msg ok";
        msg.textContent = "Got it. We'll reply at " + email + ".";
      } catch (e) {
        btn.disabled = false;
        msg.className = "cp-msg err";
        msg.textContent = "Couldn't save that. Email hello@acqdesk.app and we'll set it up.";
      }
    });
  });

  // One-time popup on the first visit.
  if (!(window.ACQ && window.ACQ.firstVisitPopup) || document.documentElement.classList.contains("is-live") || store.get(SEEN) || /[?&]nopopup\b/.test(location.search) || /^\/(contact|unsubscribe|terms|privacy|404|check|tools)/.test(location.pathname)) return;
  setTimeout(function () {
    if (store.get(SEEN)) return;
    var wrap = document.createElement("div");
    wrap.className = "wlm";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-labelledby", "wlm-title");
    wrap.innerHTML = ''
      + '<div class="wlm-card">'
      + '<button class="wlm-x" type="button" aria-label="Close">&times;</button>'
      + '<img src="/logo-512.png" alt="" />'
      + '<div class="wlm-brand">Acq.<b>Desk</b></div>'
      + '<div class="wlm-eyebrow">Free until January 1</div>'
      + '<h2 id="wlm-title">Lock in $100 a month for life</h2>'
      + '<p class="sub">Join today and use Acq.Desk free until launch on January 1. Then the first 100 subscribers keep Founder pricing for as long as they stay subscribed, and every plan starts with 7 days free.</p>'
      + '<div class="wlm-seats"><i></i><span><b data-seats>—</b> of 100 Founder seats left</span></div>'
      + '<form class="wl-form" novalidate>'
      + '<input type="email" name="email" placeholder="Your email" autocomplete="email" required aria-label="Your email" />'
      + '<select name="role" aria-label="I\'m a"><option value="">I\'m a…</option><option>Wholesaler</option><option>Fix-and-flip investor</option><option>Rental investor</option><option>Agent or broker</option><option>Other</option></select>'
      + '<button type="submit">Start free today</button>'
      + '<p class="wl-msg" role="status" aria-live="polite"></p>'
      + '</form>'
      + '<p class="fine">No spam. Joining doesn\'t reserve a seat.<br /><a href="/privacy">Privacy Policy</a></p>'
      + '</div>';
    document.body.appendChild(wrap);
    store.set(SEEN, "shown");
    var last = document.activeElement;
    function close() {
      wrap.classList.remove("open");
      document.removeEventListener("keydown", onKey);
      setTimeout(function () { wrap.remove(); if (last && last.focus) last.focus(); }, 250);
    }
    function onKey(e) { if (e.key === "Escape") close(); }
    wrap.addEventListener("click", function (e) { if (e.target === wrap) close(); });
    wrap.querySelector(".wlm-x").addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    var popupForm = wrap.querySelector("form");
    wire(popupForm, function () { setTimeout(close, 2200); });
    mountWidget(popupForm);
    loadSeats();
    requestAnimationFrame(function () { wrap.classList.add("open"); wrap.querySelector("input").focus({ preventScroll: true }); });
  }, 1500);
})();

// Waitlist for the official launch: handles every .wl-form on the page, and shows a one-time popup
// on a visitor's first visit. Joins go to the join_waitlist RPC (public anon key, insert-only).
(function () {
  var RPC = "https://hnonwatsxxmhwypbjtzt.supabase.co/rest/v1/rpc/join_waitlist";
  var FN = "https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/waitlist";
  var SEATS = "https://hnonwatsxxmhwypbjtzt.supabase.co/rest/v1/rpc/founder_seats_left";
  var CUSTOM = "https://hnonwatsxxmhwypbjtzt.supabase.co/rest/v1/rpc/request_custom_plan";
  var KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhub253YXRzeHhtaHd5cGJqdHp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUwNTU2NjIsImV4cCI6MjExMDYzMTY2Mn0.X7ImUYdCuXPQUDHj3I8pswwOF837SvkmCJhiyzgffMc";
  var SEEN = "acq_waitlist_seen";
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
      var id = window.turnstile.render(box, { sitekey: siteKey });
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
    + ".wl-done input,.wl-done select,.wl-done button{display:none!important}"
    + ".wlm{position:fixed;inset:0;z-index:100;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(18,21,19,.45);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);opacity:0;transition:opacity .25s ease}"
    + ".wlm.open{opacity:1}"
    + ".wlm-card{position:relative;width:100%;max-width:420px;background:#fff;border-radius:28px;padding:36px 28px 26px;text-align:center;box-shadow:0 40px 80px -30px rgba(18,21,19,.5);transform:translateY(12px);transition:transform .25s ease;font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#121513}"
    + ".wlm.open .wlm-card{transform:none}"
    + ".wlm-x{position:absolute;top:14px;right:14px;width:36px;height:36px;border-radius:50%;border:0;background:#F1F0EB;color:#121513;font-size:20px;line-height:36px;cursor:pointer}"
    + ".wlm-card img{width:60px;height:60px}"
    + ".wlm-ai{font-size:.6em;font-weight:800;color:#366948;background:rgba(54,105,72,.12);border-radius:6px;padding:2px 6px;margin-left:6px;vertical-align:middle;position:relative;top:-.1em}"
    + ".wlm-brand{margin-top:10px;font-weight:800;font-size:20px;letter-spacing:-.02em}.wlm-brand b{color:#366948}"
    + ".wlm-card h2{margin-top:16px;font-size:26px;line-height:1.15;letter-spacing:-.03em;font-weight:800}"
    + ".wlm-card p.sub{margin-top:8px;color:#4A504D;font-size:16px;line-height:1.55}"
    + ".wlm-card form{margin-top:20px;display:flex;flex-direction:column;gap:10px}"
    + ".wlm-card .wl-form input,.wlm-card .wl-form select{flex:none;width:100%;height:auto;font:inherit;font-size:16px;padding:14px 18px;border-radius:999px;border:1px solid #DCDBD5;background:#F7F6F2;color:#121513;outline:none}"
    + ".wlm-card input:focus,.wlm-card select:focus{border-color:#366948;box-shadow:0 0 0 3px rgba(54,105,72,.18)}"
    + ".wlm-card button[type=submit]{font:inherit;font-weight:700;font-size:16px;padding:15px;border:0;border-radius:999px;background:#121513;color:#fff;cursor:pointer}"
    + ".wlm-card button[disabled]{opacity:.6}"
    + ".wlm-card .fine{margin-top:12px;font-size:14px;color:#6B716E}.wlm-card .fine a{color:#6B716E}"
    + ".wlm-card .wl-msg{margin-top:4px}"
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
        }
        store.set(SEEN, "joined");
        form.classList.add("wl-done");
        msg.className = "wl-msg ok";
        msg.textContent = emailed
          ? "You're on the list. Check your email for a confirmation."
          : "You're on the list. We'll email you when your spot is ready.";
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
  if (document.documentElement.classList.contains("is-live") || store.get(SEEN) || /[?&]nopopup\b/.test(location.search) || /^\/(contact|unsubscribe|terms|privacy|404)/.test(location.pathname)) return;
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
      + '<div class="wlm-brand">Acq. <b>Desk</b><span class="wlm-ai">AI</span></div>'
      + '<h2 id="wlm-title">Founder pricing is $100 a month</h2>'
      + '<p class="sub">The first 100 monthly subscribers keep that price for life. Waitlist members can subscribe January 1, 2027. Public signup opens January 2.</p>'
      + '<form class="wl-form" novalidate>'
      + '<input type="email" name="email" placeholder="Your email" autocomplete="email" required aria-label="Your email" />'
      + '<select name="role" aria-label="I\'m a"><option value="">I\'m a…</option><option>Wholesaler</option><option>Fix-and-flip investor</option><option>Rental investor</option><option>Agent or broker</option><option>Other</option></select>'
      + '<button type="submit">Join the waitlist</button>'
      + '<p class="wl-msg" role="status" aria-live="polite"></p>'
      + '</form>'
      + '<p class="fine"><a href="/privacy">Privacy Policy</a></p>'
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
    requestAnimationFrame(function () { wrap.classList.add("open"); wrap.querySelector("input").focus({ preventScroll: true }); });
  }, 1500);
})();

// Public address check (no account): /check and the "Fill from an address" box on /tools/max-offer.
// Value, the dated sales behind it and the nearby-buyer count are free; the max offer on that house unlocks
// once the visitor's email is on the waitlist (joined through the `waitlist` function, which checks Turnstile
// and sends the welcome email). Server: supabase/functions/check.
(function () {
  var BASE = "https://hnonwatsxxmhwypbjtzt.supabase.co/functions/v1/";
  // public anon key (same one waitlist.js uses); the check function needs no account
  var KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhub253YXRzeHhtaHd5cGJqdHp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUwNTU2NjIsImV4cCI6MjExMDYzMTY2Mn0.X7ImUYdCuXPQUDHj3I8pswwOF837SvkmCJhiyzgffMc";
  var EMAIL_KEY = "acq_check_email";
  var siteKey = window.ACQ && window.ACQ.turnstileSiteKey;
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  };
  var money = function (n) { return "$" + Math.round(Number(n) || 0).toLocaleString("en-US"); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var dateLong = function (iso) { var d = new Date(iso + "T12:00:00"); return isNaN(d) ? iso : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); };

  function post(fn, body) {
    return fetch(BASE + fn, {
      method: "POST",
      headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error(j.error || "Something went wrong. Please try again."); e.data = j; throw e; }
        return j;
      });
    });
  }

  // Turnstile: waitlist.js loads the script; wait for it and render our own widgets.
  function whenTurnstile() {
    return new Promise(function (resolve) {
      if (!siteKey) return resolve(null);
      var tries = 0;
      (function wait() {
        if (window.turnstile && window.turnstile.render) return resolve(window.turnstile);
        if (++tries > 100) return resolve(null);
        setTimeout(wait, 100);
      })();
    });
  }
  // action must match the server: "check" for the address lookup, "waitlist" for the email unlock.
  function widget(box, action) {
    var id = null;
    // appearance "interaction-only": the widget stays hidden and passes on its own; it only shows
    // if Cloudflare really needs the visitor to click.
    whenTurnstile().then(function (t) { if (t && box && id === null) id = t.render(box, { sitekey: siteKey, action: action || "check", appearance: "interaction-only" }); });
    var token = function () { return id !== null && window.turnstile ? window.turnstile.getResponse(id) || "" : ""; };
    return {
      token: token,
      // resolves with the token, waiting up to `ms` for the hidden check to finish ("" if it never does)
      wait: function (ms) {
        return new Promise(function (resolve) {
          var end = Date.now() + (ms || 8000);
          (function poll() { var t = token(); if (t || Date.now() > end) return resolve(t); setTimeout(poll, 150); })();
        });
      },
      reset: function () { if (id !== null && window.turnstile) window.turnstile.reset(id); },
    };
  }

  function value(address, turnstile) { return post("check", { action: "value", address: address, turnstile: turnstile }); }
  function offer(o) { return post("check", { action: "offer", address: o.address, email: o.email, maoPct: o.maoPct, level: o.level, fee: o.fee }); }
  function join(email, turnstile) {
    var q = new URLSearchParams(location.search), attribution = {};
    ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid", "twclid"].forEach(function (k) { if (q.get(k)) attribution[k] = q.get(k).slice(0, 200); });
    return post("waitlist", { action: "join", email: email, source: "address check", attribution: attribution, turnstile: turnstile }).then(function (j) {
      store.set(EMAIL_KEY, email);
      try { if (window.fbq) window.fbq("track", "Lead"); } catch (e) {}
      return j;
    });
  }

  var step = function (s) { try { if (window.acqStep) window.acqStep(s); } catch (e) {} };
  window.AcqCheck = { step: step, value: value, offer: offer, join: join, widget: widget, money: money, esc: esc, dateLong: dateLong, savedEmail: function () { return store.get(EMAIL_KEY); } };

  // ---------- /check page ----------
  var root = document.getElementById("check");
  if (!root) return;
  root.innerHTML =
    '<form class="ck-form" novalidate>' +
    '<label for="ck-addr">House address</label>' +
    '<div class="ck-row"><input id="ck-addr" name="address" autocomplete="street-address" placeholder="1234 Example St, City, ST 12345" required />' +
    '<button class="ck-btn" type="submit">Check this house</button></div>' +
    '<p class="ck-note">We use the address to look up county sales for this house. <a href="/privacy">Privacy Policy</a></p>' +
    '<div class="ck-ts"></div><p class="ck-msg" role="status" aria-live="polite"></p></form>' +
    '<div class="ck-result" hidden></div>';
  var form = root.querySelector(".ck-form"), msg = root.querySelector(".ck-msg"), out = root.querySelector(".ck-result");
  var ts = widget(root.querySelector(".ck-ts"));
  var pre = new URLSearchParams(location.search).get("a");
  if (pre) {
    form.address.value = pre.slice(0, 120);
    // Take the house address out of the page's own address, so it never travels to another page or a tag.
    try { history.replaceState(null, "", location.pathname); } catch (e) {}
  }
  var current = null;
  step("check_view");
  // proof line under the form, from the nightly county snapshot
  fetch("/markets/data.json").then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
    var t = d && d.totals;
    if (!t || !t.sales) return;
    var p = document.createElement("p");
    p.className = "ck-note";
    p.textContent = "In Detroit, values come from " + t.sales.toLocaleString("en-US") + " county home sales in the last 12 months" + (t.activeBuyers ? ", and " + t.activeBuyers.toLocaleString("en-US") + " active cash buyers tracked from deeds" : "") + ". Updated nightly.";
    form.appendChild(p);
  }).catch(function () {});

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var address = form.address.value.trim();
    if (!/^\d+\s+\S/.test(address)) { msg.className = "ck-msg err"; msg.textContent = "Type the house number, street, city and state, like 1234 Example St, City, ST."; return; }
    var btn = form.querySelector("button"); btn.disabled = true; msg.className = "ck-msg"; msg.textContent = "Reading the county's sales…";
    (siteKey ? ts.wait(8000) : Promise.resolve("")).then(function (tok) {
      if (siteKey && !tok) throw new Error("Confirm you're a person, then try again.");
      step("check_submit");
      return value(address, tok);
    }).then(function (v) {
      current = v; msg.textContent = ""; step("check_value"); renderValue(v);
    }).catch(function (e) {
      step("check_error");
      msg.className = "ck-msg err"; msg.textContent = e.message; out.hidden = true;
    }).then(function () { btn.disabled = false; ts.reset(); });
  });

  function renderValue(v) {
    var comps = (v.comps || []).map(function (c) {
      return "<tr><td>" + esc(c.address) + "</td><td>" + dateLong(c.saleDate) + "</td><td>" + money(c.price) + "</td><td>" + (c.sqft ? c.sqft.toLocaleString("en-US") + " sq ft" : "") + "</td><td>" + (c.miles != null ? c.miles + " mi" : "") + "</td></tr>";
    }).join("");
    out.hidden = false;
    out.innerHTML =
      '<div class="ck-card"><p class="ck-eyebrow">' + esc(v.address) + " · " + esc(v.zip) + (v.sqft ? " · " + v.sqft.toLocaleString("en-US") + " sq ft" : "") + (v.yearBuilt ? " · built " + v.yearBuilt : "") + "</p>" +
      '<h2>Fixed-up value: ' + money(v.lowArv) + " – " + money(v.highArv) + "</h2>" +
      '<p class="ck-verdict ' + esc(String(v.verdict && v.verdict.verdict).toLowerCase()) + '"><b>' + esc(v.verdict && v.verdict.verdict) + "</b> " + esc(v.verdict && v.verdict.why) + "</p>" +
      (v.asIsMedian ? "<p>Houses sold as-is nearby went for about " + money(v.asIsMedian) + ".</p>" : "") +
      "<p>" + (v.buyersNearby == null ? "The sales records we use here don't name buyers, so we can't count cash buyers near this house." : v.buyersNearby ? v.buyersNearby + " cash buyer" + (v.buyersNearby === 1 ? "" : "s") + " bought near this house in the last year." : "No repeat cash buyers bought right near this house in the last year.") + "</p>" +
      "<h3>The sales behind it</h3><p class=\"ck-note\">" + v.compsCount + " renovated county sale" + (v.compsCount === 1 ? "" : "s") + " back this value. The newest:</p>" +
      '<div class="ck-scroll" role="region" aria-label="County sales" tabindex="0"><table><thead><tr><th>Address</th><th>Sold</th><th>Price</th><th>Size</th><th>Away</th></tr></thead><tbody>' + comps + "</tbody></table></div>" +
      '<p class="ck-note">Source: ' + esc(v.source) + (v.countyAsOf ? ", saved copy from " + dateLong(String(v.countyAsOf).slice(0, 10)) : "") + ".</p></div>" +
      '<div class="ck-card ck-offer"><h2>Your max offer on this house</h2>' +
      '<form class="ck-nums"><label>MAO % <input name="pct" inputmode="decimal" value="70" /></label>' +
      '<label>Repairs <select name="level"><option value="light">Light ($' + v.rehabRates.light + '/sq ft)</option><option value="medium" selected>Medium ($' + v.rehabRates.medium + '/sq ft)</option><option value="heavy">Full gut ($' + v.rehabRates.heavy + "/sq ft)</option></select></label>" +
      '<label>Assignment fee (wholesalers) <input name="fee" inputmode="numeric" placeholder="0" /></label></form>' +
      '<div class="ck-lock"></div></div>';
    var nums = out.querySelector(".ck-nums"), lock = out.querySelector(".ck-lock");
    var saved = window.AcqCheck.savedEmail();
    function numbers() {
      return { address: current.line || current.address, email: saved, maoPct: Number(String(nums.pct.value).replace(/[^0-9.]/g, "")) || 70, level: nums.level.value, fee: Number(String(nums.fee.value).replace(/[^0-9.]/g, "")) || 0 };
    }
    function showOffer() {
      lock.innerHTML = '<p class="ck-note">Working it out…</p>';
      offer(numbers()).then(function (o) {
        step("check_offer");
        lock.innerHTML = '<div class="ck-big">' + money(o.maxOffer) + '</div><p class="ck-note">' + esc(o.math) + (o.rehabMath ? " Repairs: " + esc(o.rehabMath) + "." : "") + "</p>" +
          '<p class="ck-note">A ceiling, not an opening number: start below it, and walk the house before you offer.</p>' +
          '<p><a class="ck-btn ck-open" href="/?signup">Open my desk, 7 days free &rarr;</a></p>' +
          '<p class="ck-note">Create your account with ' + esc(saved) + '. Your agents find off-market owners, price every house like this one and set your max offers every day.</p>';
        var open = lock.querySelector(".ck-open");
        if (open) open.addEventListener("click", function () { step("check_open_desk"); });
      }).catch(function (e) {
        if (e.data && e.data.needsEmail) { saved = null; return askEmail(); }
        lock.innerHTML = '<p class="ck-msg err">' + esc(e.message) + "</p>";
      });
    }
    function askEmail() {
      step("check_email_ask");
      lock.innerHTML = '<form class="ck-email" novalidate><p>Enter your email to see the max offer on this house at your numbers.</p>' +
        '<div class="ck-row"><input type="email" name="email" placeholder="Your email" autocomplete="email" required aria-label="Your email" /><button class="ck-btn" type="submit">Show my max offer</button></div>' +
        '<p class="ck-note">This joins the waitlist: we send launch emails, and you can unsubscribe anytime. <a href="/privacy">Privacy Policy</a></p>' +
        '<div class="ck-ts"></div><p class="ck-msg" role="status" aria-live="polite"></p></form>';
      var f = lock.querySelector("form"), m = f.querySelector(".ck-msg"), w = widget(f.querySelector(".ck-ts"), "waitlist");
      f.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var email = f.email.value.trim();
        if (!/^\S+@\S+\.\S+$/.test(email)) { m.className = "ck-msg err"; m.textContent = "Enter a valid email."; return; }
        f.querySelector("button").disabled = true; m.className = "ck-msg"; m.textContent = "";
        (siteKey ? w.wait(8000) : Promise.resolve("")).then(function (tok) {
          if (siteKey && !tok) throw new Error("Confirm you're a person, then try again.");
          return join(email, tok);
        }).then(function () { saved = email.toLowerCase(); step("check_joined"); showOffer(); })
          .catch(function (e) { m.className = "ck-msg err"; m.textContent = e.message; f.querySelector("button").disabled = false; w.reset(); });
      });
    }
    var t = null;
    nums.addEventListener("input", function () { if (!saved) return; clearTimeout(t); t = setTimeout(showOffer, 500); });
    nums.addEventListener("change", function () { if (saved) showOffer(); });
    if (saved) showOffer(); else askEmail();
  }
})();

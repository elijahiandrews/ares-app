// One thin launch bar at the top of every site page: the launch countdown and the real Founder seats left
// (founder_seats_left(): paid Founder seats plus seats held by waitlist spots until public signup, migration 0044). It is the only urgency on the site.
// It also makes the one main button say the same thing everywhere: "Join the waitlist" (→ /#waitlist)
// before launch, "Open my desk" (→ /app) from window.ACQ.liveAt. ?live=1 previews the launch state.
(function () {
  var SEATS = "https://hnonwatsxxmhwypbjtzt.supabase.co/rest/v1/rpc/founder_seats_left";
  // Public anon key (same as waitlist.js); it can only call public RPCs.
  var KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhub253YXRzeHhtaHd5cGJqdHp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUwNTU2NjIsImV4cCI6MjExMDYzMTY2Mn0.X7ImUYdCuXPQUDHj3I8pswwOF837SvkmCJhiyzgffMc";
  var at = new Date((window.ACQ && window.ACQ.liveAt) || "2027-01-01T00:00:00-06:00").getTime();
  var live = Date.now() >= at || /[?&]live=1\b/.test(location.search);
  if (live) document.documentElement.classList.add("is-live");

  function ready(fn) { if (document.readyState !== "loading") fn(); else document.addEventListener("DOMContentLoaded", fn); }

  ready(function () {
    // Pages outside the homepage: the nav button follows the launch switch too.
    if (live) {
      [].forEach.call(document.querySelectorAll('nav a.pill[href="/#waitlist"]'), function (a) {
        a.setAttribute("href", "/app");
        a.textContent = "Open my desk";
      });
    }

    var css = document.createElement("style");
    css.textContent =
      ".topbar{background:#121513;color:#E9ECEA;font:600 13px/1.4 Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;text-align:center;padding:7px 16px;letter-spacing:.01em}"
      + ".topbar a{color:inherit;text-decoration:none;display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center}"
      + ".topbar i{width:7px;height:7px;border-radius:50%;background:#4FB27A;box-shadow:0 0 0 3px rgba(79,178,122,.22);flex:none}"
      + ".topbar b{color:#fff;font-weight:800;font-variant-numeric:tabular-nums}"
      + ".topbar .sep{opacity:.45}";
    document.head.appendChild(css);

    var bar = document.createElement("div");
    bar.className = "topbar";
    // A landmark, not a live region: the countdown changes every minute and shouldn't interrupt a screen reader.
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Launch");
    var href = live ? "/app" : document.getElementById("waitlist") ? "#waitlist" : "/#waitlist";
    bar.innerHTML = '<a href="' + href + '"><i></i><span data-tb-when></span><span class="sep" data-tb-sep hidden>·</span><span data-tb-seats hidden><b data-tb-n></b> of 100 Founder seats left</span></a>';
    var skip = document.querySelector("a.skip");
    document.body.insertBefore(bar, skip ? skip.nextSibling : document.body.firstChild);

    var when = bar.querySelector("[data-tb-when]");
    function tick() {
      if (live) { when.textContent = "Now open"; return; }
      var ms = at - Date.now();
      if (ms <= 0) { when.textContent = "Launching today"; return; }
      var h = Math.floor(ms / 3600000), d = Math.floor(h / 24);
      when.innerHTML = "Launching January 1 · <b>" + (d > 0 ? d + "d " + (h % 24) + "h" : h + (h === 1 ? " hour" : " hours")) + "</b>";
      setTimeout(tick, 60000);
    }
    tick();

    // Real count or nothing: if the counter can't be read, the bar shows the countdown only.
    fetch(SEATS, { method: "POST", headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" }, body: "{}" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (n) {
        if (typeof n !== "number") return;
        bar.querySelector("[data-tb-n]").textContent = String(n);
        bar.querySelector("[data-tb-seats]").hidden = false;
        bar.querySelector("[data-tb-sep]").hidden = false;
      })
      .catch(function () {});
  });
})();

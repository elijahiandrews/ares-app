// The site's shared header behavior. One thin launch bar at the top of every site page: the launch countdown and the real Founder seats left
// (founder_seats_left(): paid Founder seats plus seats held by waitlist spots until public signup, migration 0044). These two facts are the only urgency on the site, and the
// Founder offer blocks (.fo, "33% off Pro. For life.") are filled from the same count and clock. At 0 seats every .founder-only part goes away.
// It also makes the one main button say the same thing everywhere: "Start free today" (→ /home#waitlist)
// before launch, "Open my desk" (→ /?signup) from window.ACQ.liveAt. ?live=1 previews the launch state.
(function () {
  var SEATS = "https://hnonwatsxxmhwypbjtzt.supabase.co/rest/v1/rpc/founder_seats_left";
  // Public anon key (same as waitlist.js); it can only call public RPCs.
  var KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhub253YXRzeHhtaHd5cGJqdHp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUwNTU2NjIsImV4cCI6MjExMDYzMTY2Mn0.X7ImUYdCuXPQUDHj3I8pswwOF837SvkmCJhiyzgffMc";
  var at = new Date((window.ACQ && window.ACQ.liveAt) || "2027-01-01T00:00:00-06:00").getTime();
  var live = Date.now() >= at || /[?&]live=1\b/.test(location.search);
  if (live) document.documentElement.classList.add("is-live");

  function ready(fn) { if (document.readyState !== "loading") fn(); else document.addEventListener("DOMContentLoaded", fn); }

  // The logo in every page's header and footer stands alone (no wordmark beside it). While the pointer or
  // keyboard focus is on it, the roof draws itself and the circle changes color. Same shapes as logo-512.png.
  function liveLogo() {
    var imgs = [].filter.call(document.querySelectorAll(".brand img"), function (i) { return /logo-512\.png/.test(i.getAttribute("src") || ""); });
    if (!imgs.length) return;
    var css = document.createElement("style");
    css.textContent =
      ".brand .logo{display:block;flex:none;overflow:visible}"
      + ".brand .logo .bg{fill:#366948;transition:fill .6s ease}"
      + ".brand .logo .roof{fill:none;stroke:#F4F3EE;stroke-width:37;stroke-linejoin:miter;stroke-dasharray:1;stroke-dashoffset:0}"
      + ".brand .logo .door{fill:#CACDD2;transform-box:fill-box;transform-origin:50% 100%}"
      + "@media (prefers-reduced-motion:no-preference){"
      + ".brand:hover .logo .bg,.brand:focus-visible .logo .bg{animation:logo-hue 5s linear infinite}"
      + ".brand:hover .logo .roof,.brand:focus-visible .logo .roof{animation:logo-draw .9s cubic-bezier(.6,0,.2,1) both}"
      + ".brand:hover .logo .door,.brand:focus-visible .logo .door{animation:logo-door 1.1s ease both}}"
      + "@keyframes logo-draw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}"
      + "@keyframes logo-door{0%,65%{opacity:0;transform:scaleY(0)}100%{opacity:1;transform:none}}"
      + "@keyframes logo-hue{0%,100%{fill:#366948}20%{fill:#2F7D7A}40%{fill:#3D5A80}60%{fill:#7A4E7E}80%{fill:#B5722A}}";
    document.head.appendChild(css);
    imgs.forEach(function (img) {
      var size = Math.round(parseFloat(getComputedStyle(img).width)) || 34;
      var box = document.createElement("span");
      box.innerHTML = '<svg class="logo" viewBox="0 0 512 512" width="' + size + '" height="' + size + '" aria-hidden="true" focusable="false">'
        + '<circle class="bg" cx="256" cy="256" r="256"/><path class="roof" pathLength="1" d="M124 352 256 125 388 352"/>'
        + '<rect class="door" x="222" y="279" width="68" height="85"/></svg>';
      img.parentNode.replaceChild(box.firstChild, img);
    });
  }

  ready(function () {
    liveLogo();
    // Pages outside the homepage: the nav button follows the launch switch too.
    if (live) {
      [].forEach.call(document.querySelectorAll('nav a.pill[href="/home#waitlist"]'), function (a) {
        a.setAttribute("href", "/?signup");
        a.textContent = "Open my desk";
      });
    }

    var css = document.createElement("style");
    css.textContent =
      ".topbar{background:#05080A;color:#F1FFF9;font:600 13px/1.4 Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;text-align:center;padding:7px 16px;letter-spacing:.01em}"
      + ".topbar a{color:inherit;text-decoration:none;display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center}"
      + ".topbar i{width:7px;height:7px;border-radius:50%;background:#39FF88;box-shadow:0 0 0 3px rgba(57,255,136,.25);flex:none}"
      + ".topbar b{color:#fff;font-weight:800;font-variant-numeric:tabular-nums}"
      + ".topbar .hot{color:#39FF88}.topbar .go{background:#39FF88;color:#05080A;border-radius:999px;padding:3px 12px;font-weight:800}"
      + ".founder-gone .founder-only{display:none!important}"
      + ".topbar .sep{opacity:.45}@media(max-width:620px){.topbar .go,.topbar .sep,html:not(.founder-gone) .topbar [data-tb-when]{display:none}}";
    document.head.appendChild(css);

    var bar = document.createElement("div");
    bar.className = "topbar";
    // A landmark, not a live region: the countdown changes every minute and shouldn't interrupt a screen reader.
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Launch");
    var href = live ? "/?signup" : document.getElementById("waitlist") ? "#waitlist" : "/home#waitlist";
    bar.innerHTML = '<a href="' + href + '"><i></i><span data-tb-when></span><span class="founder-only"><span class="sep">·</span> <b class="hot">33% off Pro for life</b><span data-tb-seats hidden>, <b data-tb-n></b> of 100 seats left</span></span><span class="go">' + (live ? "Open my desk" : "Start free today") + '</span></a>';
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

    // The clock on the Founder offer: the day waitlist members can subscribe (config.js liveAt). Gone once it has passed.
    var clocks = [].slice.call(document.querySelectorAll("[data-count]"));
    var calm = window.matchMedia && matchMedia("(prefers-reduced-motion:reduce)").matches;
    function two(x) { return (x < 10 ? "0" : "") + x; }
    function count() {
      var s = Math.floor((at - Date.now()) / 1000);
      clocks.forEach(function (c) {
        c.textContent = s <= 0 ? "" : Math.floor(s / 86400) + "d " + two(Math.floor(s / 3600) % 24) + "h " + two(Math.floor(s / 60) % 60) + "m" + (calm ? "" : " " + two(s % 60) + "s");
        var box = c.closest("[data-count-box]");
        if (box) box.hidden = s <= 0;
      });
      if (s > 0) setTimeout(count, calm ? 60000 : 1000);
    }
    if (clocks.length && !live) count();

    // Real count or nothing: if the counter can't be read, the bar shows the countdown only.
    fetch(SEATS, { method: "POST", headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" }, body: "{}" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (n) {
        if (typeof n !== "number") return;
        // the same real count on the Pricing page's Founder badge
        [].forEach.call(document.querySelectorAll("[data-founder-left]"), function (el) { el.textContent = " · " + n + " seats left"; el.hidden = false; });
        bar.querySelector("[data-tb-n]").textContent = String(n);
        bar.querySelector("[data-tb-seats]").hidden = false;
        if (n <= 0) document.documentElement.classList.add("founder-gone");
        [].forEach.call(document.querySelectorAll("[data-seats-n]"), function (el) { el.textContent = String(n); });
        [].forEach.call(document.querySelectorAll("[data-seats-bar]"), function (el) { el.style.width = Math.max(0, Math.min(100, n)) + "%"; });
        [].forEach.call(document.querySelectorAll("[data-seats-box]"), function (el) { el.hidden = false; });
      })
      .catch(function () {});
  });
})();

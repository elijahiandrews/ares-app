// Pages the app shows inside itself (Dec 22, 2026): /home, /pricing, /learn and the guides, laws, tools and market
// pages under Learn. Loaded in <head>, before the first paint.
//  - html.dark follows the visitor's light/dark choice (acq_theme, shared with the app);
//  - html.signed-in for a real account (the sample desk's stand-in session doesn't count);
//  - inside the app (?embed=1 in a frame) the page drops its own nav, launch bar and cookie banner, since the app has
//    them, and its links stay inside the app: same tab in the frame, another tab through the app.
(function () {
  // The app's Pricing tab has this page's address (apps/mobile/src/tabAddress.ts) and marks its history entry. When the
  // browser loads that entry again (reload, Back), return to the tab; anyone else gets this page as it is.
  try {
    if (window.top === window && /^\/pricing\/?$/.test(location.pathname) && history.state && history.state.acqTab === "pricing") {
      location.replace("/?tab=pricing");
      return;
    }
  } catch (e) {}
  var root = document.documentElement;
  var SAMPLE_USER = "00000000-0000-4000-8000-000000000001"; // apps/mobile/src/sample/backend.ts
  try { if (localStorage.getItem("acq_theme") === "dark") root.classList.add("dark"); } catch (e) {}
  try {
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i), v = /^sb-.*-auth-token$/.test(k) && localStorage.getItem(k);
      if (v && v.indexOf(SAMPLE_USER) < 0) root.classList.add("signed-in");
    }
  } catch (e) {}
  try { if (Date.now() >= new Date((window.ACQ && window.ACQ.liveAt) || "2027-01-01T00:00:00-06:00").getTime() || /[?&]live=1\b/.test(location.search)) root.classList.add("is-live"); } catch (e) {}

  var css = document.createElement("style");
  css.textContent =
    "html.embed nav,html.embed .topbar,html.embed .acq-ck,html.embed .skip{display:none!important}"
    + ".is-live .pre-only{display:none!important}html:not(.is-live) .live-only{display:none!important}"
    + "html:not(.signed-in) .signed-in-only{display:none!important}html.signed-in .signed-out{display:none!important}";
  document.head.appendChild(css);

  // A page left open shows a new release by itself: once a minute, and when the visitor comes back to it, compare this
  // page's build (<meta name="acq-build">, src/stamp.mjs) with the live one and reload in place. Never while someone is
  // using the page or has something typed in it, and at most once per release, so it can't loop.
  (function () {
    var meta = document.querySelector('meta[name="acq-build"]'), mine = meta && meta.content;
    if (!mine || !window.fetch) return;
    var touched = Date.now(), busy = false;
    ["pointerdown", "keydown", "wheel", "touchmove", "scroll"].forEach(function (n) { addEventListener(n, function () { touched = Date.now(); }, { passive: true, capture: true }); });
    function typed() {
      return [].some.call(document.querySelectorAll("input,textarea"), function (f) {
        return f === document.activeElement || (f.type === "checkbox" || f.type === "radio" ? f.checked !== f.defaultChecked : f.value !== f.defaultValue);
      });
    }
    function look(back) {
      if (busy || document.hidden) return;
      busy = true;
      fetch("/version.json?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (v) {
        busy = false;
        if (!v || !v.build || v.build === mine || typed() || (!back && Date.now() - touched < 5000)) return;
        var key = "acq_shown:" + location.pathname;
        if (sessionStorage.getItem(key) === v.build) return;
        sessionStorage.setItem(key, v.build);
        location.reload();
      }).catch(function () { busy = false; });
    }
    setInterval(function () { look(false); }, 60000);
    document.addEventListener("visibilitychange", function () { look(true); });
    addEventListener("pageshow", function (e) { if (e.persisted) look(true); });
  })();

  if (!/[?&]embed=1\b/.test(location.search) || window.top === window) return;
  root.classList.add("embed");

  // /pricing in the app shows the plans of the version the visitor is in (?v=homebuyer|desk; engine appMode.ts), with
  // one link to all of them. The page on its own, and every other page, is unchanged.
  var only = (/[?&]v=(homebuyer|desk)\b/.exec(location.search) || [])[1];
  if (only && /^\/pricing\/?$/.test(location.pathname)) {
    root.classList.add("v-" + only);
    css.textContent +=
      ".v-homebuyer .plans>:not([aria-label^='Starter']),.v-desk .plans>[aria-label^='Starter']{display:none}"
      + ".v-homebuyer .plans{grid-template-columns:minmax(0,560px)}.v-desk .plans{grid-template-columns:repeat(2,minmax(0,1fr))}"
      + "@media (max-width:860px){.v-homebuyer .plans,.v-desk .plans{grid-template-columns:1fr}}"
      + ".v-homebuyer .cmp tr>:nth-child(n+3),.v-desk .cmp tr>:nth-child(2){display:none}"
      + ".all-plans{appearance:none;border:0;background:none;padding:10px 0;font:inherit;font-weight:700;color:var(--green);cursor:pointer}";
    document.addEventListener("DOMContentLoaded", function () {
      var top = document.querySelector("main .top");
      if (!top) return;
      var b = document.createElement("button");
      b.type = "button"; b.className = "all-plans"; b.textContent = "See every plan";
      b.onclick = function () { root.classList.remove("v-" + only); b.remove(); };
      top.appendChild(b);
    });
  }

  // which of the app's tabs a page belongs to; null opens it in the whole window
  function tabOf(u) {
    if ((u.pathname === "/" && /^(\?home)?$/.test(u.search)) || /^\/home\/?$/.test(u.pathname)) return "site";
    if (/^\/pricing\/?$/.test(u.pathname)) return "pricing";
    if (/^\/(learn|blog|laws|tools|check|markets)(\/|$)/.test(u.pathname)) return "learn";
    return null;
  }
  document.addEventListener("click", function (e) {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a || a.target === "_blank" || a.hasAttribute("download") || a.hasAttribute("data-cookie-choices")) return;
    var href = a.getAttribute("href") || "";
    if (href.charAt(0) === "#" || /^(mailto|tel):/.test(href)) return;
    e.preventDefault();
    var screen = a.getAttribute("data-app-tab"); // a screen of the app ("buybox"), opened beside this page
    if (screen) return void window.parent.postMessage({ acq: "open", tab: screen }, location.origin);
    var u = new URL(a.href, location.href);
    var tab = u.origin === location.origin ? tabOf(u) : null;
    if (!tab) { window.top.location.href = a.href; return; }
    if (tab === tabOf(location) && tab !== "site") {
      u.searchParams.set("embed", "1");
      location.href = u.href;
      return;
    }
    window.parent.postMessage({ acq: "open", tab: tab, path: tab === "site" ? "/home" : u.pathname + u.search, hash: u.hash.slice(1) }, location.origin);
  });
})();

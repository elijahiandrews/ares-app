// Pages the app shows inside itself (Dec 22, 2026): /home, /pricing, /learn and the guides, laws, tools and market
// pages under Learn. Loaded in <head>, before the first paint.
//  - html.dark follows the visitor's light/dark choice (acq_theme, shared with the app);
//  - html.signed-in for a real account (the sample desk's stand-in session doesn't count);
//  - inside the app (?embed=1 in a frame) the page drops its own nav, launch bar and cookie banner, since the app has
//    them, and its links stay inside the app: same tab in the frame, another tab through the app.
(function () {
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

  if (!/[?&]embed=1\b/.test(location.search) || window.top === window) return;
  root.classList.add("embed");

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

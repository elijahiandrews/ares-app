// Cookie choice and measurement tags, for every page and the web app (Elijah, Dec 21, 2026).
// Nothing that measures visits or ads loads until the visitor taps Allow: Meta Pixel, Metricool, and GA4 or the
// X pixel when config.js names an id. "No thanks" and a browser's Global Privacy Control signal keep them all off.
// The choice is kept in this browser (localStorage acq_cookie_choice) and can be changed from any
// [data-cookie-choices] link. The tags' own events (window.fbq) are optional everywhere they are called.
(function () {
  var KEY = "acq_cookie_choice", META = "1267893002564871", METRICOOL = "ea2676c773f499297aba2a0137dd661f";
  var c = window.ACQ || {}, box = null, loaded = false, memory = null;

  function choice() { try { return localStorage.getItem(KEY) || memory; } catch (e) { return memory; } }
  function save(v) { memory = v; try { localStorage.setItem(KEY, v); } catch (e) {} }
  function gpc() { return navigator.globalPrivacyControl === true; }
  // Tags send the page's address. Never load them on one that carries a house address, a private link or a sign-in token.
  function privateUrl() {
    return /[?&#](a|d|t|u|c|m|f|code|state|token|token_hash|access_token|refresh_token)=/.test(location.search + location.hash);
  }
  function script(src, done) {
    var s = document.createElement("script");
    s.async = true; s.src = src; if (done) s.onload = done;
    document.head.appendChild(s);
  }

  function load() {
    if (loaded || choice() !== "allow" || gpc() || privateUrl()) return;
    loaded = true;
    // Meta Pixel
    var n = window.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
    if (!window._fbq) window._fbq = n;
    n.push = n; n.loaded = true; n.version = "2.0"; n.queue = [];
    script("https://connect.facebook.net/en_US/fbevents.js");
    window.fbq("init", META);
    window.fbq("track", "PageView");
    // Metricool
    script("https://tracker.metricool.com/resources/be.js", function () { if (window.beTracker) window.beTracker.t({ hash: METRICOOL }); });
    if (c.gaMeasurementId) {
      script("https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(c.gaMeasurementId));
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      window.gtag("js", new Date());
      window.gtag("config", c.gaMeasurementId);
    }
    if (c.xPixelId) {
      var t = window.twq = function () { t.exe ? t.exe.apply(t, arguments) : t.queue.push(arguments); };
      t.version = "1.1"; t.queue = [];
      script("https://static.ads-twitter.com/uwt.js");
      window.twq("config", c.xPixelId);
    }
  }

  function clearCookies() {
    var host = location.hostname, domains = ["", "; domain=" + host, "; domain=." + host.split(".").slice(-2).join(".")];
    document.cookie.split(";").forEach(function (p) {
      var name = p.split("=")[0].trim();
      if (/^(_fbp|_fbc|_ga|_gid|_twclid|_be)/.test(name)) domains.forEach(function (d) { document.cookie = name + "=; path=/; max-age=0" + d; });
    });
  }

  function close() { if (box) { box.remove(); box = null; } }
  function decide(v) {
    save(v); close();
    if (v === "allow") { load(); return; }
    clearCookies();
    if (loaded) location.reload(); // stops tags already running on this page
  }

  function open(asked) {
    close();
    if (!document.getElementById("acq-ck-css")) {
      var css = document.createElement("style");
      css.id = "acq-ck-css";
      css.textContent = ""
        + ".acq-ck{position:fixed;left:16px;bottom:16px;z-index:90;width:calc(100% - 32px);max-width:400px;max-height:calc(100vh - 32px);overflow:auto;box-sizing:border-box;padding:18px 20px;background:#fff;color:#121513;border:1px solid #CACDD2;border-radius:18px;box-shadow:0 24px 60px -24px rgba(18,21,19,.45);font:400 15px/1.5 Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;text-align:left}"
        + ".acq-ck p{margin:0;font-size:15px;line-height:1.5;color:#2B302D}"
        + ".acq-ck .acq-ck-t{font-size:16px;font-weight:800;color:#121513;margin-bottom:4px}"
        + ".acq-ck a{color:#24503A;font-weight:600;text-decoration:underline}"
        + ".acq-ck div{display:flex;gap:10px;margin-top:14px}"
        + ".acq-ck button{flex:1;min-height:44px;font:inherit;font-weight:700;border-radius:999px;border:1px solid #24503A;background:#fff;color:#24503A;cursor:pointer}"
        + ".acq-ck button:hover{background:#E9F0EB}"
        + ".acq-ck button:focus-visible,.acq-ck a:focus-visible{outline:3px solid #24503A;outline-offset:2px}"
        + "@media (max-width:520px){.acq-ck{left:8px;bottom:8px;width:calc(100% - 16px);padding:14px 16px}}";
      document.head.appendChild(css);
    }
    box = document.createElement("div");
    box.className = "acq-ck";
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", "Cookie choices");
    var now = gpc() ? " Your browser's privacy signal is on, so they stay off." : asked && choice() ? " Right now they're " + (choice() === "allow" ? "allowed." : "off.") : "";
    box.innerHTML = '<p class="acq-ck-t">Cookies: your choice</p>'
      + "<p>We'd like to use Meta and Metricool cookies to see which pages and ads work. Everything works the same without them." + now + ' <a href="/privacy#cookies">Privacy Policy</a></p>'
      + '<div><button type="button" data-v="deny">No thanks</button><button type="button" data-v="allow">Allow</button></div>';
    box.addEventListener("click", function (e) { var v = e.target.getAttribute && e.target.getAttribute("data-v"); if (v) decide(v); });
    // Right after the skip link, so keyboard and screen-reader visitors meet it first.
    var skip = document.querySelector("a.skip");
    document.body.insertBefore(box, skip ? skip.nextSibling : document.body.firstChild);
    if (asked) box.querySelector("button").focus();
  }

  // For a page that removes its private link after reading it (/confirm).
  window.acqLoadTags = load;
  load();

  function ready() {
    document.addEventListener("click", function (e) {
      var a = e.target.closest && e.target.closest("[data-cookie-choices]");
      if (a) { e.preventDefault(); open(true); }
    });
    if (location.hash === "#cookie-choices") return open(true);
    if (!choice() && !gpc() && !privateUrl() && !document.documentElement.hasAttribute("data-no-cookie-ask")) open(false);
  }
  if (document.readyState !== "loading") ready(); else document.addEventListener("DOMContentLoaded", ready);
})();

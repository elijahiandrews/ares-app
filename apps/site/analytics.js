// Loads GA4 and the X pixel only when config.js names an id.
(function () {
  var c = window.ACQ || {};
  if (c.gaMeasurementId) {
    var s = document.createElement("script");
    s.async = true;
    s.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(c.gaMeasurementId);
    document.head.appendChild(s);
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag("js", new Date());
    window.gtag("config", c.gaMeasurementId);
  }
  if (c.xPixelId) {
    !function (e, t, n, s, u, a) {
      if (e.twq) return;
      s = e.twq = function () { s.exe ? s.exe.apply(s, arguments) : s.queue.push(arguments); };
      s.version = "1.1";
      s.queue = [];
      u = t.createElement(n);
      u.async = true;
      u.src = "https://static.ads-twitter.com/uwt.js";
      a = t.getElementsByTagName(n)[0];
      a.parentNode.insertBefore(u, a);
    }(window, document, "script");
    window.twq("config", c.xPixelId);
  }
})();

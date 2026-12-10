(function () {
  var root = document.documentElement;
  var english = false;
  try {
    var stored = localStorage.getItem("language");
    english = stored === "en" || (!stored && navigator.language.toLowerCase().indexOf("en") === 0);
  } catch (e) {}
  if (root.hasAttribute("data-bilingual")) {
    if (/^\/en(\/|$)/.test(location.pathname) || english) root.lang = "en";
    return;
  }
  if (location.pathname !== "/" || document.referrer.indexOf(location.origin + "/") === 0) return;
  if (/bot|crawl|spider|slurp|preview/i.test(navigator.userAgent)) return;
  if (english) location.replace("/en/");
})();

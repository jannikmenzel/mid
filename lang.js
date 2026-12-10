(function () {
  try {
    if (location.pathname !== "/" || document.referrer.indexOf(location.origin + "/") === 0) return;
    if (/bot|crawl|spider|slurp|preview/i.test(navigator.userAgent)) return;
    var stored = localStorage.getItem("language");
    var english = navigator.language.toLowerCase().indexOf("en") === 0;
    if (stored === "en" || (!stored && english)) location.replace("/en/");
  } catch (e) {}
})();

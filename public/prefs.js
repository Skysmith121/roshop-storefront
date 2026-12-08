/* Display preferences (text size, theme) and brand-logo fallback. Loaded synchronously in <head> so saved choices apply before first paint.
   Stored only in this browser (localStorage); nothing is sent to the server. */
(function () {
  var SIZE_KEY = "rs_text_size", SIZES = ["small", "default", "large", "xlarge"];
  var THEME_KEY = "rs_theme", THEMES = ["system", "dark", "light", "contrast"];
  var root = document.documentElement, dark = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  var BAR = { dark: "#050a1a", light: "#f1f6ff", contrast: "#000000" };

  function read(key, list, fallback) { try { var v = localStorage.getItem(key); return list.indexOf(v) > -1 ? v : fallback; } catch (e) { return fallback; } }
  function write(key, value, fallback) { try { if (value === fallback) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch (e) {} }

  function applySize(v) { if (v === "default") root.removeAttribute("data-text"); else root.setAttribute("data-text", v); }
  function applyTheme(choice) {
    var resolved = choice === "system" ? (dark && !dark.matches ? "light" : "dark") : choice;
    root.setAttribute("data-theme", resolved);
    var meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.setAttribute("content", BAR[resolved]);
  }
  applySize(read(SIZE_KEY, SIZES, "default"));
  applyTheme(read(THEME_KEY, THEMES, "system"));
  // "Match device" follows the operating system if it changes while the page is open.
  if (dark && dark.addEventListener) dark.addEventListener("change", function () { if (read(THEME_KEY, THEMES, "system") === "system") applyTheme("system"); });

  window.rsPrefs = {
    get: function () { return read(SIZE_KEY, SIZES, "default"); },
    set: function (v) { if (SIZES.indexOf(v) < 0) v = "default"; write(SIZE_KEY, v, "default"); applySize(v); },
    getTheme: function () { return read(THEME_KEY, THEMES, "system"); },
    setTheme: function (v) { if (THEMES.indexOf(v) < 0) v = "system"; write(THEME_KEY, v, "system"); applyTheme(v); },
    reset: function () { this.set("default"); this.setTheme("system"); }
  };

  // If /roshop-logo.png is missing or unreadable, show the plain-text name instead (the logo itself is never redrawn).
  function noLogo() { root.classList.add("no-logo"); }
  document.addEventListener("error", function (e) { var t = e.target; if (t && t.tagName === "IMG" && t.hasAttribute("data-brand-logo")) noLogo(); }, true);
  document.addEventListener("DOMContentLoaded", function () {
    var imgs = document.querySelectorAll("img[data-brand-logo]");
    for (var i = 0; i < imgs.length; i++) if (imgs[i].complete && imgs[i].naturalWidth === 0) noLogo();
  });
})();

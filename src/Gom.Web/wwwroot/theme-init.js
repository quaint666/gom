// Runs before the page is painted, so a chosen colour scheme never flashes the wrong one first.
// It is a separate file, not inline, because the page policy forbids inline script.
try {
  var stored = localStorage.getItem("color-scheme");
  if (stored === "light" || stored === "dark") {
    document.querySelector('meta[name="color-scheme"]').content = stored;
  }
  // Pure black when dark (Scripts/theme.ts), for this device.
  if (localStorage.getItem("gom-black") === "1") document.documentElement.setAttribute("data-black", "");
  // How deep dark pages are (the slider in Settings; Scripts/theme.ts).
  var lift = Number(localStorage.getItem("gom-dark-lift"));
  if (localStorage.getItem("gom-dark-lift") !== null && lift >= 40 && lift <= 100) document.documentElement.style.setProperty("--lift", Math.round(lift) + "%");
  // The person's colour (Scripts/theme.ts): a code without its block in gom.css simply draws the default.
  var palette = localStorage.getItem("gom-palette");
  if (palette && palette !== "ngoc" && /^[a-z]{2,16}$/.test(palette)) document.documentElement.setAttribute("data-palette", palette);
} catch (e) { /* site data blocked: follow the system */ }

// Sets data-theme on <html> before the first paint, so the page never flashes the wrong theme.
// Loaded render-blocking from index.html. Same rule as src/client/theme/resolve-theme.ts
// (theme-init.test.ts checks that they agree).
(() => {
  var systemPrefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = systemPrefersDark ? "dark" : "light";
})();

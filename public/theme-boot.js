(function () {
  try {
    var raw =
      localStorage.getItem('daybit-theme') ||
      localStorage.getItem('tempo-theme') ||
      localStorage.getItem('daybit_website_theme');
    var parsed = raw ? JSON.parse(raw) : {};
    var accent = parsed && parsed.accent === 'green' ? 'green' : 'blue';
    var mode = parsed && parsed.mode === 'light' ? 'light' : 'dark';
    var root = document.documentElement;
    root.dataset.accent = accent;
    root.dataset.mode = mode;
    root.style.colorScheme = mode;
    if (accent === 'green') {
      var icon = document.querySelector("link[rel~='icon']");
      if (icon) icon.setAttribute('href', '/favicon-green.svg');
    }
  } catch (e) {
    // Fallback safely to default dark + blue styling
  }
})();

/* Appearance stays local: never included in addon tokens or audio preferences. */
(() => {
  const themes = new Set(['outline', 'cinema', 'ocean', 'forest', 'paper', 'terminal']);
  const apply = theme => {
    if (!themes.has(theme)) theme = 'outline';
    document.documentElement.dataset.theme = theme;
    document.querySelector(`[name="page-theme"][value="${theme}"]`).checked = true;
    document.querySelector('meta[name="theme-color"]').content = {
      outline: '#080810', cinema: '#110a0c', ocean: '#071927', forest: '#101b16', paper: '#f5f1e9', terminal: '#080c09'
    }[theme];
  };
  const menus = document.querySelectorAll('.tools');
  document.addEventListener('click', event => {
    menus.forEach(menu => { if (!menu.contains(event.target)) menu.open = false; });
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    menus.forEach(menu => {
      if (!menu.open) return;
      menu.open = false;
      menu.querySelector('summary').focus();
    });
  });
  let saved = 'outline';
  try { saved = localStorage.getItem('magnetar-page-theme') || 'outline'; } catch { /* Optional storage. */ }
  apply(saved);
  document.querySelectorAll('[name="page-theme"]').forEach(input => input.addEventListener('change', () => {
    if (!input.checked || !themes.has(input.value)) return;
    apply(input.value);
    try { localStorage.setItem('magnetar-page-theme', input.value); } catch { /* Still works without storage. */ }
  }));
})();

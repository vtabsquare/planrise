// VTAB SpaceWalk — Theme switcher (dark/light) & interactive spotlight glow.
// Strictly visual: touches zero application state, routes, or editor logic.
(() => {
  const KEY = 'spacewalk-theme';
  const root = document.documentElement;

  const getSaved = () => {
    try { return localStorage.getItem(KEY); } catch { return null; }
  };

  const apply = (theme, persist = false) => {
    const next = theme === 'light' ? 'light' : 'dark';
    // Everything changes in one step; without this, some buttons would fade later than others.
    root.classList.add('sw-switching');
    root.setAttribute('data-theme', next);
    setTimeout(() => root.classList.remove('sw-switching'), 60);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'dark' ? '#07090f' : '#fdf9f0');
    document.querySelectorAll('.sw-theme-toggle').forEach((btn) => {
      const isDark = next === 'dark';
      btn.setAttribute('aria-pressed', String(isDark));
      btn.setAttribute('aria-label', isDark ? 'Switch to light theme' : 'Switch to dark theme');
      btn.setAttribute('title', isDark ? 'Switch to white theme' : 'Switch to black theme');
    });
    document.dispatchEvent(new Event('themechange')); // the plan and the 3D view are drawn again
    if (persist) {
      try { localStorage.setItem(KEY, next); } catch { /* ignore storage restrictions */ }
    }
  };

  // Apply immediately before paint to prevent theme flash
  apply(getSaved() || 'dark', false);

  const wire = () => {
    apply(root.getAttribute('data-theme') || 'dark', false);

    document.addEventListener('click', (e) => {
      const btn = e.target.closest('.sw-theme-toggle');
      if (!btn) return;
      const cur = root.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
      apply(cur === 'dark' ? 'light' : 'dark', true);
    });

    // Subtle pointer-tracking spotlight glow on interactive cards
    const selector = '.way, .steps figure, .helps > div, .sw-auth-card, .card, .symbol';
    document.addEventListener('pointermove', (e) => {
      const card = e.target.closest(selector);
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${e.clientX - r.left}px`);
      card.style.setProperty('--my', `${e.clientY - r.top}px`);
    }, { passive: true });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wire, { once: true });
  } else {
    wire();
  }
})();

/* Section navigation is progressive enhancement; anchors work without this script. */
(() => {
  const links = [...document.querySelectorAll('.config-navigation a')];
  const sections = links.map(link => document.querySelector(link.getAttribute('href'))).filter(Boolean);
  if (!links.length) return;
  const activate = id => links.forEach(link => {
    if (link.getAttribute('href') === `#${id}`) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
  links.forEach(link => link.addEventListener('click', () => activate(link.hash.slice(1))));
  activate(sections[0]?.id);
  if ('IntersectionObserver' in window) {
    const visible = new Map();
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) visible.set(entry.target.id, entry.boundingClientRect.top);
        else visible.delete(entry.target.id);
      });
      const first = sections.find(section => visible.has(section.id));
      if (first) activate(first.id);
    }, { rootMargin: '-80px 0px -45% 0px', threshold: 0 });
    sections.forEach(section => observer.observe(section));
    window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
  }
})();

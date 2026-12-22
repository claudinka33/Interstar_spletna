// Naloži 3D gradbišče šele, ko je stran že prikazana. Če kaj ne uspe, ostane slika.
const el = document.getElementById('gradbisce'), gumb = document.getElementById('heroPavza');
const ikona = tece => {
  gumb.innerHTML = tece ? '<svg viewBox="0 0 18 18"><path d="M3 2h4v14H3zM11 2h4v14h-4z"/></svg>' : '<svg viewBox="0 0 18 18"><path d="M4 1.5v15L16 9z"/></svg>';
  gumb.setAttribute('aria-label', tece ? 'Ustavi animacijo' : 'Predvajaj animacijo');
};
async function zazeni() {
  try {
    const { gradbisce } = await import('./gradbisce/gradbisce.js?v=3');
    const a = await gradbisce(el, { logo: '/assets/gradbisce/logo.webp', zacetek: 1.2, dvig: (w, h) => w < h ? .2 : .13 });
    ikona(a.tece); gumb.hidden = false; gumb.onclick = () => ikona(a.predvajaj());
  } catch (e) { console.warn('3D ni na voljo, ostane slika.', e); }
}
if (el && !navigator.connection?.saveData) {
  const pocakaj = () => (window.requestIdleCallback || (f => setTimeout(f, 300)))(zazeni, { timeout: 2000 });
  document.readyState === 'complete' ? pocakaj() : addEventListener('load', pocakaj);
}

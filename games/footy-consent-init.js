/* ============================================================
   footy-consent-init.js — Playmaker Google Consent Mode v2 Init
   Loaded synchronously before gtag.js on every public page.
   ============================================================ */
window.dataLayer = window.dataLayer || [];
function gtag() {
  window.dataLayer.push(arguments);
}
window.gtag = gtag;

(() => {
  const w = window;
  const d = typeof document < 'u' ? document : 0;
  const sa = (el, k, v) => el?.setAttribute?.(k, v);
  let t = 'light';
  let hi;
  let ok;
  try {
    const g = (k) => localStorage.getItem(k);
    try {
      const p = JSON.parse(g('footy_v2_display_prefs') || '0');
      if (p?.theme === 'dark') t = 'dark';
      hi = p?.contrast === 'high';
    } catch {}
    const c = g('playmaker_cookie_consent');
    ok = c ? c === 'granted' : g('footy_consent') === 'accepted';
  } catch {}

  const root = d?.documentElement;
  if (root) {
    sa(root, 'data-theme', t);
    sa(root, 'data-contrast', hi ? 'high' : 'default');
    root.classList?.[t === 'dark' ? 'add' : 'remove']('dark');
  }
  if (d?.querySelector) {
    let m = d.querySelector('meta[name="theme-color"]');
    if (!m && d.head && d.createElement) {
      m = d.createElement('meta');
      sa(m, 'name', 'theme-color');
      d.head.appendChild(m);
    }
    sa(m, 'content', t === 'dark' ? '#0f172a' : '#f8fafc');
  }

  const s = ok ? 'granted' : 'denied';
  const c = {
    ad_storage: s,
    ad_user_data: s,
    ad_personalization: s,
    analytics_storage: 'denied',
    ...(!ok && { wait_for_update: 500 }),
  };
  if (ok) c.analytics_storage = s;
  gtag('consent', 'default', c);
  gtag('js', new Date());

  let loc = '';
  try {
    const u = new URL(w.location.href);
    u.pathname = u.pathname.replace(/\/index\.html$/i, '/');
    const pub =
      /^(?:premier-league|champions-league|europa-league|la-liga|serie-a|bundesliga|ligue-1|world-cup|mundial)$/i;
    const scrub = (q, h) => {
      const sp = new URLSearchParams(q);
      if (h && sp.has('c')) return '';
      const keep = [];
      for (const e of sp)
        if (
          !/^(?:c|(?:fb|g|tt|tw)clid|msclkid)$/i.test(e[0]) &&
          (e[0] !== 'league' || pub.test(e[1].trim()))
        )
          keep.push(e);
      return keep.length < sp.size ? '' + new URLSearchParams(keep) : q;
    };
    if (u.search) u.search = scrub(u.search.slice(1));
    if (u.hash) u.hash = scrub(u.hash.slice(1), 1);
    loc = '' + u;
  } catch {}

  gtag('config', 'G-8BC1041NX3', ...(loc ? [{ page_location: loc }] : []));

  if (w.addEventListener) {
    const b = (w.__faPwaBuffer = {
      prompt: null,
      installed: false,
      onPrompt: (e) => {
        e.preventDefault();
        b.prompt = e;
      },
      onInstalled: () => {
        b.installed = true;
        b.prompt = null;
      },
    });
    w.addEventListener('beforeinstallprompt', b.onPrompt);
    w.addEventListener('appinstalled', b.onInstalled);
  }
})();

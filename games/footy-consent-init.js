/* ============================================================
   footy-consent-init.js — Playmaker Google Consent Mode v2 Init
   Loaded synchronously before gtag.js on every public page.
   ============================================================ */
window.dataLayer = window.dataLayer || [];
function gtag() {
  window.dataLayer.push(arguments);
}
window.gtag = gtag;

(function initFootyDisplayPrefs() {
  var theme = 'dark';
  var contrast = 'default';
  try {
    var raw = localStorage.getItem('footy_v2_display_prefs');
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (parsed.theme === 'light' || parsed.theme === 'dark') {
          theme = parsed.theme;
        }
        if (parsed.contrast === 'high' || parsed.contrast === 'default') {
          contrast = parsed.contrast;
        }
      }
    }
  } catch (e) {}

  var root = typeof document !== 'undefined' ? document.documentElement : null;
  if (root) {
    root.setAttribute('data-theme', theme);
    root.setAttribute('data-contrast', contrast);
    if (root.classList) {
      if (theme === 'light') {
        root.classList.remove('dark');
      } else {
        root.classList.add('dark');
      }
    }
  }
  if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
    var tc = theme === 'light' ? '#f6f7f9' : '#0e0e0e';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (!meta && document.head && typeof document.createElement === 'function') {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }
    if (meta && typeof meta.setAttribute === 'function') {
      meta.setAttribute('content', tc);
    }
  }
})();

(function initFootyConsent() {
  var storedConsent = null;
  try {
    storedConsent =
      localStorage.getItem('playmaker_cookie_consent') ||
      (localStorage.getItem('footy_consent') === 'accepted'
        ? 'granted'
        : localStorage.getItem('footy_consent') === 'declined'
          ? 'denied'
          : null);
  } catch (e) {}

  if (storedConsent === 'granted') {
    gtag('consent', 'default', {
      ad_storage: 'granted',
      ad_user_data: 'granted',
      ad_personalization: 'granted',
      analytics_storage: 'granted',
    });
  } else {
    gtag('consent', 'default', {
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
      analytics_storage: 'denied',
      wait_for_update: 500,
    });
  }
  gtag('js', new Date());
  gtag('config', 'G-8BC1041NX3');
})();

(function initFootyPwaBuffer() {
  var w = window;
  if (!w.addEventListener) return;
  var b = (w.__faPwaBuffer = {
    prompt: null,
    installed: false,
    onPrompt: function (e) {
      e.preventDefault();
      b.prompt = e;
    },
    onInstalled: function () {
      b.installed = true;
      b.prompt = null;
    },
  });
  w.addEventListener('beforeinstallprompt', b.onPrompt);
  w.addEventListener('appinstalled', b.onInstalled);
})();

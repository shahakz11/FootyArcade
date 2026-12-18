/* ============================================================
   footy-consent-init.js — Playmaker Google Consent Mode v2 Init
   Loaded synchronously before gtag.js on every public page.
   ============================================================ */
window.dataLayer = window.dataLayer || [];
function gtag() {
  window.dataLayer.push(arguments);
}
window.gtag = gtag;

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

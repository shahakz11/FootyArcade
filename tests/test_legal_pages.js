/**
 * Test Suite: Bilingual E-E-A-T About & Legal Compliance Verification
 * Validates about.html, es/about.html, privacy.html, es/privacy.html,
 * terms.html, and es/terms.html content, Consent Mode v2, hreflang,
 * unified Organization JSON-LD, and FootyI18n counterpart mapping.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('=== Running Bilingual About & Legal Compliance Tests ===');

const rootDir = path.join(__dirname, '..');
const trustPages = [
  {
    rel: 'about.html',
    lang: 'en',
    canonical: 'https://playmaker.best/about.html',
    enUrl: 'https://playmaker.best/about.html',
    esUrl: 'https://playmaker.best/es/about.html',
  },
  {
    rel: 'es/about.html',
    lang: 'es',
    canonical: 'https://playmaker.best/es/about.html',
    enUrl: 'https://playmaker.best/about.html',
    esUrl: 'https://playmaker.best/es/about.html',
  },
  {
    rel: 'contact.html',
    lang: 'en',
    canonical: 'https://playmaker.best/contact.html',
    enUrl: 'https://playmaker.best/contact.html',
    esUrl: 'https://playmaker.best/es/contact.html',
  },
  {
    rel: 'es/contact.html',
    lang: 'es',
    canonical: 'https://playmaker.best/es/contact.html',
    enUrl: 'https://playmaker.best/contact.html',
    esUrl: 'https://playmaker.best/es/contact.html',
  },
  {
    rel: 'privacy.html',
    lang: 'en',
    canonical: 'https://playmaker.best/privacy.html',
    enUrl: 'https://playmaker.best/privacy.html',
    esUrl: 'https://playmaker.best/es/privacy.html',
  },
  {
    rel: 'es/privacy.html',
    lang: 'es',
    canonical: 'https://playmaker.best/es/privacy.html',
    enUrl: 'https://playmaker.best/privacy.html',
    esUrl: 'https://playmaker.best/es/privacy.html',
  },
  {
    rel: 'terms.html',
    lang: 'en',
    canonical: 'https://playmaker.best/terms.html',
    enUrl: 'https://playmaker.best/terms.html',
    esUrl: 'https://playmaker.best/es/terms.html',
  },
  {
    rel: 'es/terms.html',
    lang: 'es',
    canonical: 'https://playmaker.best/es/terms.html',
    enUrl: 'https://playmaker.best/terms.html',
    esUrl: 'https://playmaker.best/es/terms.html',
  },
];

const htmlByRel = {};
for (const page of trustPages) {
  const fullPath = path.join(rootDir, page.rel);
  assert(fs.existsSync(fullPath), `${page.rel} must exist`);
  htmlByRel[page.rel] = fs.readFileSync(fullPath, 'utf8');
}

const aboutHtml = htmlByRel['about.html'];
const esAboutHtml = htmlByRel['es/about.html'];
const contactHtml = htmlByRel['contact.html'];
const esContactHtml = htmlByRel['es/contact.html'];
const privacyHtml = htmlByRel['privacy.html'];
const esPrivacyHtml = htmlByRel['es/privacy.html'];
const termsHtml = htmlByRel['terms.html'];
const esTermsHtml = htmlByRel['es/terms.html'];

// 1. Google Consent Mode v2 Header Script & Cookie Trigger Verification
console.log(
  `\n[1] Verifying Consent Mode v2 Head Scripts & Cookie Triggers across all ${trustPages.length} trust pages...`
);
const consentInitPath = path.join(rootDir, 'games', 'footy-consent-init.js');
assert(fs.existsSync(consentInitPath), 'games/footy-consent-init.js must exist');
const consentInitJs = fs.readFileSync(consentInitPath, 'utf8');
assert(
  /analytics_storage['"]?\s*:\s*['"]denied['"]/.test(consentInitJs),
  'games/footy-consent-init.js must set default denied consent'
);
assert(
  /wait_for_update['"]?\s*:\s*500/.test(consentInitJs),
  'games/footy-consent-init.js must include wait_for_update: 500'
);
const consentInitMinPath = path.join(rootDir, 'games', 'footy-consent-init.min.js');
assert(fs.existsSync(consentInitMinPath), 'games/footy-consent-init.min.js must exist');
const expectedConsentInitMin = fs
  .readFileSync(consentInitMinPath, 'utf8')
  .trim()
  .replace(/<\/(script)/gi, '<\\/$1');

for (const page of trustPages) {
  const html = htmlByRel[page.rel];
  assert(html.includes('G-8BC1041NX3'), `${page.rel} must include GA4 measurement tag`);
  assert(
    !/<script\b[^>]*\bsrc=["'][^"']*games\/footy-consent-init(?:\.min)?\.js(?:\?v=\d+)?["'][^>]*><\/script>/i.test(
      html
    ),
    `${page.rel} must not load external games/footy-consent-init.js`
  );
  const initTagMatch = html.match(
    /<script\b([^>]*\bdata-footy-consent-init\b[^>]*)>([\s\S]*?)<\/script>/i
  );
  assert(initTagMatch, `${page.rel} must inline <script data-footy-consent-init>`);
  assert(
    !/\b(?:async|defer|src)\b/i.test(initTagMatch[1]),
    `${page.rel} must inline consent init synchronously (no async/defer/src)`
  );
  assert(
    initTagMatch[2].trim() === expectedConsentInitMin,
    `${page.rel} inline consent init script must match games/footy-consent-init.min.js`
  );
  const gtagIdx = html.indexOf('https://www.googletagmanager.com/gtag/js?id=G-8BC1041NX3');
  assert(gtagIdx !== -1, `${page.rel} must load gtag.js`);
  assert(
    initTagMatch.index < gtagIdx,
    `${page.rel} must inline data-footy-consent-init before gtag.js`
  );
  assert(
    html.includes('data-action="open-cookie-settings"'),
    `${page.rel} must include cookie preferences trigger`
  );
  assert(
    html.includes(`<html lang="${page.lang}">`),
    `${page.rel} must declare lang="${page.lang}"`
  );
}
console.log(
  `✓ Test 1 Passed: Consent Mode v2, GA4 loader, and cookie preferences verified on all ${trustPages.length} pages`
);

// 2. Privacy Policy Content & Disclosures (EN & ES)
console.log('\n[2] Verifying Privacy Policy Disclosures (EN & ES)...');
assert(privacyHtml.includes('Local Storage'), 'privacy.html must document local browser storage');
assert(
  privacyHtml.includes('Gameplay Records &amp; Streaks') ||
    privacyHtml.includes('Gameplay Records'),
  'privacy.html must describe gameplay records'
);
assert(
  privacyHtml.includes('Active Session Progress'),
  'privacy.html must describe active session progress'
);
assert(
  privacyHtml.includes('Cookie Preferences'),
  'privacy.html must describe cookie preference state'
);
assert(privacyHtml.includes('Google Analytics'), 'privacy.html must document Google Analytics');
assert(
  privacyHtml.includes('Google Consent Mode'),
  'privacy.html must document Google Consent Mode'
);
assert(
  privacyHtml.includes('Google Sheets'),
  'privacy.html must document Google Sheets event/feedback logging'
);
assert(privacyHtml.includes('Groq AI'), 'privacy.html must document Groq AI VAR verification');
assert(privacyHtml.includes('Giphy API'), 'privacy.html must document Giphy API requests');
assert(
  privacyHtml.includes('optional email address'),
  'privacy.html must disclose optional feedback email collection'
);
assert(
  privacyHtml.includes('GDPR') && privacyHtml.includes('CCPA/CPRA'),
  'privacy.html must document GDPR and CCPA/CPRA rights'
);
assert(
  privacyHtml.includes('data-action="open-feedback"'),
  'privacy.html must include direct feedback modal trigger'
);
assert(
  privacyHtml.includes('https://github.com/shahakz11/FootyArcade'),
  'privacy.html must link to GitHub repository'
);

assert(
  esPrivacyHtml.includes('Almacenamiento Local'),
  'es/privacy.html must document local storage in Spanish'
);
assert(
  esPrivacyHtml.includes('Google Analytics'),
  'es/privacy.html must document Google Analytics'
);
assert(
  esPrivacyHtml.includes('Google Consent Mode'),
  'es/privacy.html must document Google Consent Mode'
);
assert(esPrivacyHtml.includes('Google Sheets'), 'es/privacy.html must document Google Sheets');
assert(esPrivacyHtml.includes('Groq AI'), 'es/privacy.html must document Groq AI');
assert(
  esPrivacyHtml.includes('API de Giphy') || esPrivacyHtml.includes('Giphy API'),
  'es/privacy.html must document Giphy API'
);
assert(
  esPrivacyHtml.includes('RGPD') && esPrivacyHtml.includes('CCPA/CPRA'),
  'es/privacy.html must document RGPD and CCPA/CPRA rights'
);
assert(
  esPrivacyHtml.includes('data-action="open-feedback"'),
  'es/privacy.html must include direct feedback modal trigger'
);
assert(
  esPrivacyHtml.includes('https://github.com/shahakz11/FootyArcade'),
  'es/privacy.html must link to GitHub repository'
);
console.log(
  '✓ Test 2 Passed: EN & ES Privacy policy storage, analytics, privacy rights, and contact triggers verified'
);

// 3. Terms of Service & Nominative Fair Use (EN & ES)
console.log('\n[3] Verifying Terms of Service Disclosures (EN & ES)...');
const requiredModesEn = [
  'Top Transfers',
  'Transfer Destination',
  'Top Scorers',
  'Club Connect',
  'Player Chain',
  'Played With',
  'Passport FC',
  'This &amp; That',
  'Anyone But',
  "Lin'em Up",
];
assert(
  termsHtml.includes('Nominative Fair Use'),
  'terms.html must contain Nominative Fair Use clause'
);
assert(
  termsHtml.includes('not affiliated with, associated with, sponsored by, or endorsed by'),
  'terms.html must contain non-affiliation disclaimer'
);
assert(
  termsHtml.includes('FIFA') && termsHtml.includes('UEFA'),
  'terms.html must disclaim FIFA/UEFA affiliation'
);
assert(
  termsHtml.includes('Transfermarkt'),
  'terms.html must cite Transfermarkt as primary statistical source'
);
assert(
  termsHtml.includes('December 14, 2026'),
  'terms.html must display refreshed last-updated date'
);
assert(
  termsHtml.includes('Acceptable Use &amp; Fair Play') || termsHtml.includes('Acceptable Use'),
  'terms.html must have Acceptable Use clause'
);
assert(
  termsHtml.includes('Statistical Datasets &amp; Accuracy') ||
    termsHtml.includes('Statistical Datasets'),
  'terms.html must have Data Accuracy clause'
);
for (const mode of requiredModesEn) {
  assert(termsHtml.includes(mode), `terms.html must list live game mode: ${mode}`);
}

assert(
  esTermsHtml.includes('Uso Justo Nominativo'),
  'es/terms.html must contain Spanish Nominative Fair Use clause'
);
assert(
  esTermsHtml.includes('FIFA') && esTermsHtml.includes('UEFA'),
  'es/terms.html must disclaim FIFA/UEFA affiliation'
);
assert(esTermsHtml.includes('Transfermarkt'), 'es/terms.html must cite Transfermarkt');
assert(
  esTermsHtml.includes('14 de diciembre de 2026'),
  'es/terms.html must display refreshed Spanish last-updated date'
);
assert(
  esTermsHtml.includes('Once Inicial') &&
    esTermsHtml.includes('Top Fichajes') &&
    esTermsHtml.includes('Cualquiera Menos') &&
    esTermsHtml.includes('Compañeros'),
  'es/terms.html must list localized game modes'
);
console.log(
  '✓ Test 3 Passed: EN & ES Terms of service IP, fair use, Transfermarkt, and 10-mode coverage verified'
);

// 4. E-E-A-T About Pages Content & Structured Data (EN & ES)
console.log('\n[4] Verifying E-E-A-T About Pages (EN & ES)...');
for (const [label, html] of [
  ['about.html', aboutHtml],
  ['es/about.html', esAboutHtml],
]) {
  assert(html.includes('Transfermarkt'), `${label} must cite Transfermarkt`);
  assert(html.includes('2026'), `${label} must state 2026 dataset coverage`);
  assert(html.includes('00:00 UTC'), `${label} must document 00:00 UTC daily reset`);
  assert(html.includes('Groq AI'), `${label} must document Groq AI VAR pipeline`);
  assert(html.includes('Google Apps Script'), `${label} must document Google Apps Script backend`);
  assert(
    html.includes('data-action="open-feedback"'),
    `${label} must include direct feedback modal trigger`
  );
  assert(
    html.includes('https://github.com/shahakz11/FootyArcade'),
    `${label} must link to GitHub repository`
  );
  assert(html.includes('"@type": "AboutPage"'), `${label} must include AboutPage JSON-LD`);
  assert(html.includes('"@type": "FAQPage"'), `${label} must include FAQPage JSON-LD`);
  assert(
    html.includes('"@type": "BreadcrumbList"'),
    `${label} must include BreadcrumbList JSON-LD`
  );
  assert(
    html.includes('id="contact"'),
    `${label} must keep #contact anchor for backwards compatibility`
  );
  assert(html.includes('href="contact.html"'), `${label} must link to dedicated contact.html`);
}
console.log('✓ Test 4 Passed: EN & ES About pages E-E-A-T content and structured data verified');

// 4b. Dedicated Bilingual Contact Pages Content & ContactPage JSON-LD (EN & ES)
console.log('\n[4b] Verifying Dedicated Contact Pages (EN & ES)...');
const feedbackModuleJs = fs.readFileSync(
  path.join(rootDir, 'src', 'footy-ui', 'js', 'feedback.js'),
  'utf8'
);
assert(
  feedbackModuleJs.includes("'contact-form'") && feedbackModuleJs.includes('submitFeedbackPayload'),
  'src/footy-ui/js/feedback.js must wire #contact-form to submitFeedbackPayload'
);
for (const [label, html] of [
  ['contact.html', contactHtml],
  ['es/contact.html', esContactHtml],
]) {
  assert(html.includes('"@type": "ContactPage"'), `${label} must include ContactPage JSON-LD`);
  assert(
    html.includes('"@type": "BreadcrumbList"'),
    `${label} must include BreadcrumbList JSON-LD`
  );
  assert(
    html.includes('id="contact-form"') && html.includes('footy-shell.min.js'),
    `${label} must include contact form and load footy-shell.min.js`
  );
  assert(html.includes('Groq AI'), `${label} must document Groq AI VAR pipeline`);
  assert(html.includes('Google Apps Script'), `${label} must document Google Apps Script backend`);
  assert(
    html.includes('https://github.com/shahakz11/FootyArcade/issues'),
    `${label} must link to GitHub issues`
  );
  assert(
    html.includes('https://www.instagram.com/playmaker.best1'),
    `${label} must link to Instagram`
  );
  assert(html.includes('https://www.tiktok.com/@playmaker.best'), `${label} must link to TikTok`);
  assert(html.includes('https://www.youtube.com/@best.playmaker'), `${label} must link to YouTube`);
}
console.log('✓ Test 4b Passed: EN & ES Contact pages content and ContactPage JSON-LD verified');

// 5. Canonical Links, Reciprocal Hreflang, & Unified Organization JSON-LD
console.log('\n[5] Verifying Canonical, Hreflang Reciprocity, & Unified Organization JSON-LD...');
for (const page of trustPages) {
  const html = htmlByRel[page.rel];
  assert(
    html.includes(`<link rel="canonical" href="${page.canonical}"`),
    `${page.rel} must have canonical link`
  );
  assert(
    html.includes(`<link rel="alternate" hreflang="en" href="${page.enUrl}"`),
    `${page.rel} must declare hreflang="en"`
  );
  assert(
    html.includes(`<link rel="alternate" hreflang="es" href="${page.esUrl}"`),
    `${page.rel} must declare hreflang="es"`
  );
  assert(
    html.includes(`<link rel="alternate" hreflang="x-default" href="${page.enUrl}"`),
    `${page.rel} must declare hreflang="x-default"`
  );
  assert(html.includes('BreadcrumbList'), `${page.rel} must include BreadcrumbList JSON-LD`);
  assert(
    html.includes('https://playmaker.best/#organization'),
    `${page.rel} must include unified Organization @id`
  );
  const expectedContactUrl = page.rel.startsWith('es/')
    ? 'https://playmaker.best/es/contact.html'
    : 'https://playmaker.best/contact.html';
  assert(
    html.includes(expectedContactUrl),
    `${page.rel} must include Organization contactPoint pointing to ${expectedContactUrl}`
  );
  assert(
    html.includes('https://github.com/shahakz11/FootyArcade'),
    `${page.rel} must include GitHub in Organization sameAs`
  );
}

for (const homeRel of ['index.html', 'es/index.html']) {
  const homeHtml = fs.readFileSync(path.join(rootDir, homeRel), 'utf8');
  assert(
    homeHtml.includes('https://playmaker.best/#organization'),
    `${homeRel} must include unified Organization @id`
  );
  const expectedHomeContactUrl = homeRel.startsWith('es/')
    ? 'https://playmaker.best/es/contact.html'
    : 'https://playmaker.best/contact.html';
  assert(
    homeHtml.includes(expectedHomeContactUrl),
    `${homeRel} must include Organization contactPoint pointing to ${expectedHomeContactUrl}`
  );
  assert(
    homeHtml.includes('https://github.com/shahakz11/FootyArcade'),
    `${homeRel} must include GitHub in Organization sameAs`
  );
  assert(homeHtml.includes('href="contact.html"'), `${homeRel} footer must link to contact.html`);
}
console.log(
  '✓ Test 5 Passed: Canonical links, reciprocal hreflang, and unified Organization JSON-LD verified'
);

// 6. FootyI18n.getCounterpartUrl Verification
console.log('\n[6] Verifying FootyI18n.getCounterpartUrl bilingual mapping...');
const i18nCode = fs.readFileSync(path.join(rootDir, 'games', 'footy-i18n.js'), 'utf8');
const fn = new Function('window', `${i18nCode}; return window.FootyI18n;`);
const makeI18n = (pathname) => {
  const mockWindow = {
    location: { pathname, search: '', hash: '' },
    document: { documentElement: { lang: pathname.startsWith('/es/') ? 'es' : 'en' } },
  };
  return fn(mockWindow);
};

assert.strictEqual(makeI18n('/about.html').getCounterpartUrl('es'), '/es/about.html');
assert.strictEqual(makeI18n('/es/about.html').getCounterpartUrl('en'), '/about.html');
assert.strictEqual(makeI18n('/contact.html').getCounterpartUrl('es'), '/es/contact.html');
assert.strictEqual(makeI18n('/es/contact.html').getCounterpartUrl('en'), '/contact.html');
assert.strictEqual(makeI18n('/privacy.html').getCounterpartUrl('es'), '/es/privacy.html');
assert.strictEqual(makeI18n('/es/privacy.html').getCounterpartUrl('en'), '/privacy.html');
assert.strictEqual(makeI18n('/terms.html').getCounterpartUrl('es'), '/es/terms.html');
assert.strictEqual(makeI18n('/es/terms.html').getCounterpartUrl('en'), '/terms.html');
console.log('✓ Test 6 Passed: FootyI18n.getCounterpartUrl handles all bilingual trust pages');

// 7. 404.html and all 12 Content Hubs & Guides Localized Legal Links
console.log(
  '\n[7] Verifying 404.html and all 12 content hubs/guides link to existing localized legal files...'
);
const enHubsAndGuides = [
  'leagues/premier-league/index.html',
  'leagues/la-liga/index.html',
  'leagues/champions-league/index.html',
  'leagues/serie-a/index.html',
  'leagues/bundesliga/index.html',
  'leagues/ligue-1/index.html',
  'leagues/world-cup/index.html',
  'guides/football-wordle-games/index.html',
  'guides/how-to-play/index.html',
];
const esHubsAndGuides = [
  'es/ligas/premier-league/index.html',
  'es/ligas/la-liga/index.html',
  'es/ligas/champions-league/index.html',
  'es/ligas/serie-a/index.html',
  'es/ligas/bundesliga/index.html',
  'es/ligas/ligue-1/index.html',
  'es/ligas/mundial/index.html',
  'es/guias/juegos-wordle-futbol/index.html',
  'es/guias/como-jugar/index.html',
];

for (const rel of enHubsAndGuides) {
  const html = fs.readFileSync(path.join(rootDir, rel), 'utf8');
  for (const legalHref of ['/about.html', '/privacy.html', '/terms.html']) {
    assert(html.includes(`href="${legalHref}"`), `${rel} must link to ${legalHref}`);
    assert(
      fs.existsSync(path.join(rootDir, legalHref.slice(1))),
      `Target legal file ${legalHref} must exist`
    );
  }
}

for (const rel of esHubsAndGuides) {
  const html = fs.readFileSync(path.join(rootDir, rel), 'utf8');
  for (const legalHref of ['/es/about.html', '/es/privacy.html', '/es/terms.html']) {
    assert(html.includes(`href="${legalHref}"`), `${rel} must link to ${legalHref}`);
    assert(
      fs.existsSync(path.join(rootDir, legalHref.slice(1))),
      `Target legal file ${legalHref} must exist`
    );
  }
  assert(!html.includes('href="/privacy.html"'), `${rel} must not link to English /privacy.html`);
  assert(!html.includes('href="/terms.html"'), `${rel} must not link to English /terms.html`);
  assert(!html.includes('href="/about.html"'), `${rel} must not link to English /about.html`);
}

const fourOhFourHtml = fs.readFileSync(path.join(rootDir, '404.html'), 'utf8');
for (const legalHref of ['/about.html', '/privacy.html', '/terms.html']) {
  assert(fourOhFourHtml.includes(`href="${legalHref}"`), `404.html must link to ${legalHref}`);
  assert(
    fs.existsSync(path.join(rootDir, legalHref.slice(1))),
    `Target legal file ${legalHref} must exist`
  );
}
for (const localizedTarget of [
  "prefix + '/about.html'",
  "prefix + '/privacy.html'",
  "prefix + '/terms.html'",
  "'Acerca de'",
  "'Política de Privacidad'",
  "'Términos y Condiciones'",
  "'Preferencias de Cookies'",
  "'Top Fichajes'",
  "'Pasaporte FC'",
  "'DESAFIO NÃO ENCONTRADO'",
  "'Sobre'",
  "'Política de Privacidade'",
  "'Termos e Condições'",
  "'Preferências de Cookies'",
  "'Maiores Transferências'",
  "'Passaporte FC'",
  "'/games/footy-i18n-shell.pt.min.js?v=",
]) {
  assert(
    fourOhFourHtml.includes(localizedTarget),
    `404.html inline localization must include ${localizedTarget}`
  );
}
assert(
  fourOhFourHtml.indexOf("prefix + '/privacy.html'") <
    fourOhFourHtml.indexOf('/games/footy-shell.min.js'),
  '404.html Spanish & Portuguese localization must run synchronously before footy-shell.min.js loads'
);
console.log(
  '✓ Test 7 Passed: 404.html and all 12 hubs/guides link to existing localized legal files'
);

console.log('\n🎉 ALL LEGAL & E-E-A-T COMPLIANCE TESTS PASSED SUCCESSFULLY!\n');

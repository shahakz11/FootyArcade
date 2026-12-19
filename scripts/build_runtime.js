'use strict';

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const prettier = require('prettier');

const ROOT = path.resolve(__dirname, '..');
const PRETTIER_CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, '.prettierrc.json'), 'utf8'));

// Ordered ES modules under src/footy-ui/js/ assembled into the readable
// unminified compatibility file games/footy-ui.js (preserving comments, const
// declarations, and Unicode literals for static tests and local inspection).
// games/footy-ui.min.js is bundled directly from src/footy-ui/js/index.js via esbuild.
const FOOTY_UI_JS_MODULES = [
  'state.js',
  'core.js',
  'normalization.js',
  'registry.js',
  'catalog.js',
  'accessibility.js',
  'notifications.js',
  'dropdown.js',
  'lives.js',
  'storage.js',
  'consent.js',
  'analytics.js',
  'feedback.js',
  'pwa.js',
  'onboarding.js',
  'daily-progress.js',
  'stats.js',
  'settings.js',
  'challenge.js',
  'share.js',
  'var.js',
  'modal.js',
  'index.js',
];

const ENGINE_GAMES = [
  'anyone_but',
  'club_connect',
  'linem_up',
  'more_or_less',
  'passport_fc',
  'played_with',
  'player_chain',
  'teammates',
  'this_and_that',
  'top_scorers',
  'top_transfers',
  'transfer_destination',
];

const STANDALONE_TARGETS = [
  { src: 'games/footy-consent-init.js', out: 'games/footy-consent-init.min.js', js: true },
  {
    src: 'games/footy-i18n.js',
    out: 'games/footy-i18n.min.js',
    js: true,
    compactI18n: true,
    charset: 'utf8',
  },
  { src: 'games/footy-lobby.js', out: 'games/footy-lobby.min.js', js: true },
  { src: 'games/footy-permalink.js', out: 'games/footy-permalink.min.js', js: true },
  { src: 'games/footy-league-mode.js', out: 'games/footy-league-mode.min.js', js: true },
  { src: 'games/footy-top10-engine.js', out: 'games/footy-top10-engine.min.js', js: true },
  ...ENGINE_GAMES.map((game) => ({
    src: `src/engines/${game}.js`,
    out: `games/engines/${game}.min.js`,
    js: true,
  })),
];

function compactHtmlTemplateWhitespace(code) {
  return code
    .replace(/>\s*\n\s+</g, '><')
    .replace(/`\s*\n\s+</g, '`<')
    .replace(/>\s*\n\s+`/g, '>`')
    .replace(/>\s*\n\s+\$\{/g, '>${')
    .replace(/\}\s*\n\s+</g, '}<');
}

function stripModuleSyntax(source) {
  // Remove single-line and multi-line static import declarations.
  let out = source.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];\n?/gm, '');
  // Remove leading `export ` keyword on top-level declarations.
  out = out.replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)/gm, '');
  return out.trim();
}

function compactDiacriticMapSource(rawSource) {
  const vm = require('vm');
  const startMarker = 'export const FAST_DIACRITIC_MAP = ';
  const startIdx = rawSource.indexOf(startMarker);
  const endMarker = '\n};';
  const endIdx = startIdx === -1 ? -1 : rawSource.indexOf(endMarker, startIdx);
  if (startIdx === -1 || endIdx === -1) return rawSource;

  const objSrc = rawSource.slice(startIdx + startMarker.length, endIdx + 2);
  let map;
  try {
    map = vm.runInNewContext(`(${objSrc})`, Object.create(null));
  } catch {
    return rawSource;
  }
  if (!map || typeof map !== 'object') return rawSource;

  const entries = Object.entries(map);
  if (
    entries.some(
      ([k, v]) =>
        typeof v !== 'string' ||
        k.length !== 1 ||
        k === '|' ||
        k === ':' ||
        v.includes('|') ||
        v.includes(':')
    )
  ) {
    return rawSource;
  }

  const pairedByVal = new Map();
  const singlesByVal = new Map();
  const seen = new Set();
  for (const [k, v] of entries) {
    if (seen.has(k)) continue;
    const lo = k.toLowerCase();
    const up = lo.toUpperCase();
    if (
      lo !== up &&
      lo.length === 1 &&
      up.length === 1 &&
      Object.prototype.hasOwnProperty.call(map, lo) &&
      Object.prototype.hasOwnProperty.call(map, up) &&
      map[lo] === v &&
      map[up] === v
    ) {
      if (!pairedByVal.has(v)) pairedByVal.set(v, []);
      pairedByVal.get(v).push(lo);
      seen.add(lo);
      seen.add(up);
    } else {
      if (!singlesByVal.has(v)) singlesByVal.set(v, []);
      singlesByVal.get(v).push(k);
      seen.add(k);
    }
  }

  const pairedPacked = Array.from(pairedByVal.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([v, ks]) => `${v}:${ks.join('')}`)
    .join('|');
  const singlesPacked = Array.from(singlesByVal.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([v, ks]) => `${v}:${ks.join('')}`)
    .join('|');

  const loops = [];
  if (pairedPacked) {
    loops.push(
      `for (const e of ${JSON.stringify(pairedPacked)}.split('|')) {` +
        ` const [v, k] = e.split(':');` +
        ` for (const c of k) m[c] = m[c.toUpperCase()] = v; }`
    );
  }
  if (singlesPacked) {
    loops.push(
      `for (const e of ${JSON.stringify(singlesPacked)}.split('|')) {` +
        ` const [v, k] = e.split(':');` +
        ` for (const c of k) m[c] = v; }`
    );
  }

  const replacement = `export const FAST_DIACRITIC_MAP = (() => { const m = {}; ${loops.join(' ')} return m; })();`;
  return rawSource.slice(0, startIdx) + replacement + rawSource.slice(endIdx + endMarker.length);
}

async function buildFootyUiJs() {
  const jsDir = path.join(ROOT, 'src', 'footy-ui', 'js');
  const devOutfile = path.join(ROOT, 'games', 'footy-ui.js');
  const minOutfile = path.join(ROOT, 'games', 'footy-ui.min.js');
  const manifestPath = path.join(ROOT, 'games', 'catalog', 'players', '_manifest.json');
  const playersManifestJson = JSON.stringify(JSON.parse(fs.readFileSync(manifestPath, 'utf8')));

  const chunks = [];
  for (const modName of FOOTY_UI_JS_MODULES) {
    const raw = fs.readFileSync(path.join(jsDir, modName), 'utf8');
    const body = stripModuleSyntax(raw).replace(
      /\b__FOOTY_PLAYERS_MANIFEST__\b/g,
      playersManifestJson
    );
    chunks.push(`  // ── Module: src/footy-ui/js/${modName} ──\n${body}`);
  }

  const assembled = [
    '/*',
    ' * Generated from src/footy-ui/js/ via `npm run build:runtime` — edit modular sources, not this file.',
    ' */',
    '(function () {',
    "  'use strict';",
    '',
    chunks.join('\n\n'),
    '})();',
    '',
  ].join('\n');

  const devContent = await prettier.format(assembled, {
    ...PRETTIER_CONFIG,
    parser: 'babel',
  });

  const normalizationPath = path.join(jsDir, 'normalization.js');
  const compactDiacriticPlugin = {
    name: 'compact-diacritic-map',
    setup(build) {
      build.onLoad({ filter: /normalization\.js$/ }, (args) => {
        if (path.resolve(args.path) !== normalizationPath) return null;
        const raw = fs.readFileSync(args.path, 'utf8');
        return { contents: compactDiacriticMapSource(raw), loader: 'js' };
      });
    },
  };

  const minResult = await esbuild.build({
    entryPoints: [path.join(jsDir, 'index.js')],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
    plugins: [compactDiacriticPlugin],
    define: {
      __FOOTY_PLAYERS_MANIFEST__: playersManifestJson,
    },
    write: false,
    outfile: minOutfile,
  });
  const minContent = compactHtmlTemplateWhitespace(minResult.outputFiles[0].text);

  return [
    { relOut: 'games/footy-ui.js', absOut: devOutfile, content: devContent },
    { relOut: 'games/footy-ui.min.js', absOut: minOutfile, content: minContent },
  ];
}

function buildFootyUiCss() {
  const entry = path.join(ROOT, 'src', 'footy-ui', 'css', 'index.css');
  const devOutfile = path.join(ROOT, 'games', 'footy-ui.css');
  const minOutfile = path.join(ROOT, 'games', 'footy-ui.min.css');

  const devResult = esbuild.buildSync({
    entryPoints: [entry],
    bundle: true,
    minify: false,
    write: false,
    outfile: devOutfile,
  });
  const devContent =
    '/* Generated from src/footy-ui/css/ via `npm run build:runtime` — edit modular sources, not this file. */\n' +
    devResult.outputFiles[0].text;

  const minResult = esbuild.buildSync({
    entryPoints: [entry],
    bundle: true,
    minify: true,
    legalComments: 'none',
    write: false,
    outfile: minOutfile,
  });
  const minContent = minResult.outputFiles[0].text;

  return [
    { relOut: 'games/footy-ui.css', absOut: devOutfile, content: devContent },
    { relOut: 'games/footy-ui.min.css', absOut: minOutfile, content: minContent },
  ];
}

function compactI18nSource(rawSource) {
  const vm = require('vm');
  const sb = { window: {}, document: {}, location: { pathname: '/' } };
  vm.runInNewContext(rawSource, sb);
  const T = sb.window.FootyI18n && sb.window.FootyI18n.TRANSLATIONS;
  if (!T || !T.en || !T.es) return rawSource;
  const startIdx = rawSource.indexOf('const TRANSLATIONS = {');
  const endMarker = '\n  };';
  const endIdx = rawSource.indexOf(endMarker, startIdx);
  if (startIdx === -1 || endIdx === -1) return rawSource;
  const keys = Array.from(new Set([...Object.keys(T.en), ...Object.keys(T.es)]));
  const canPack = keys.every(
    (k) =>
      !k.includes('\t') &&
      (T.en[k] === undefined || (T.en[k] !== '' && !String(T.en[k]).includes('\t'))) &&
      (T.es[k] === undefined || (T.es[k] !== '' && !String(T.es[k]).includes('\t')))
  );
  let replacement;
  if (canPack) {
    const parts = [];
    for (const k of keys) {
      parts.push(k, T.en[k] === undefined ? '' : T.en[k], T.es[k] === undefined ? '' : T.es[k]);
    }
    const packed = parts
      .join('\t')
      .replace(/\\/g, '\\\\')
      .replace(/`/g, '\\`')
      .replace(/\$\{/g, '\\${');
    replacement =
      `const TRANSLATIONS = { en: {}, es: {} };\n` +
      `  const _p = \`${packed}\`.split('\\t');\n` +
      `  for (let i = 0; i < _p.length; i += 3) {\n` +
      `    const k = _p[i];\n` +
      `    if (_p[i + 1]) TRANSLATIONS.en[k] = _p[i + 1];\n` +
      `    if (_p[i + 2]) TRANSLATIONS.es[k] = _p[i + 2];\n` +
      `  }`;
  } else {
    const paired = {};
    for (const k of keys) {
      paired[k] = [T.en[k], T.es[k]];
    }
    replacement =
      `const TRANSLATIONS = { en: {}, es: {} };\n` +
      `  for (const [k, v] of Object.entries(${JSON.stringify(paired)})) {\n` +
      `    if (v[0] !== undefined) TRANSLATIONS.en[k] = v[0];\n` +
      `    if (v[1] !== undefined) TRANSLATIONS.es[k] = v[1];\n` +
      `  }`;
  }
  return rawSource.slice(0, startIdx) + replacement + rawSource.slice(endIdx + endMarker.length);
}

function buildStandaloneTarget(target) {
  const entry = path.join(ROOT, target.src);
  const outfile = path.join(ROOT, target.out);
  let result;
  if (target.compactI18n) {
    const compacted = compactI18nSource(fs.readFileSync(entry, 'utf8'));
    result = esbuild.transformSync(compacted, {
      loader: 'js',
      minify: true,
      target: 'es2022',
      legalComments: 'none',
      ...(target.charset ? { charset: target.charset } : {}),
    });
    let content = compactHtmlTemplateWhitespace(result.code);
    return [{ relOut: target.out, absOut: outfile, content }];
  }
  result = esbuild.buildSync({
    entryPoints: [entry],
    minify: true,
    legalComments: 'none',
    ...(target.charset ? { charset: target.charset } : {}),
    write: false,
    outfile,
  });
  let content = result.outputFiles[0].text;
  if (target.js) {
    content = compactHtmlTemplateWhitespace(content);
  }
  return [{ relOut: target.out, absOut: outfile, content }];
}

async function main() {
  const checkOnly = process.argv.includes('--check');
  const outputs = [...(await buildFootyUiJs()), ...buildFootyUiCss()];

  for (const target of STANDALONE_TARGETS) {
    outputs.push(...buildStandaloneTarget(target));
  }

  const stale = [];
  for (const item of outputs) {
    const kb = (Buffer.byteLength(item.content, 'utf8') / 1024).toFixed(1);
    if (checkOnly) {
      const existing = fs.existsSync(item.absOut) ? fs.readFileSync(item.absOut, 'utf8') : null;
      if (existing !== item.content) {
        stale.push(item.relOut);
      }
      console.log(
        `  [check] ${item.relOut}  ${kb}kb${existing === item.content ? '  OK' : '  STALE'}`
      );
    } else {
      fs.mkdirSync(path.dirname(item.absOut), { recursive: true });
      fs.writeFileSync(item.absOut, item.content, 'utf8');
      console.log(`  ${item.relOut}  ${kb}kb`);
    }
  }

  if (checkOnly && stale.length > 0) {
    console.error(
      `Runtime build outputs are out of date (${stale.join(', ')}). Run \`npm run build:runtime\`.`
    );
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

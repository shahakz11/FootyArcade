#!/usr/bin/env node
'use strict';

/**
 * CI & deployment guardrail for Playmaker Web Push reminders.
 *
 * Checks:
 *  1. Client source (`src/footy-ui/js/reminders.js`) and built bundles
 *     (`games/footy-ui*.js`, `games/footy-shell*.js`) never ship the public
 *     Google Web Push Codelab dummy VAPID key as `PUSH_VAPID_PUBLIC_KEY`.
 *  2. `firebase.json` CSP `connect-src` retains `https://push.playmaker.best`.
 *  3. Any non-empty `PLAYMAKER_VAPID_PUBLIC_KEY` must be a valid, non-dummy
 *     base64url VAPID public key and must match the injected value in
 *     `games/footy-ui.js` and `games/footy-shell.js`, even when
 *     `--require-vapid-key` is omitted.
 *  4. With `--require-vapid-key` (used on non-PR production builds when
 *     `vars.WEB_PUSH_ENABLED == 'true'`), `PLAYMAKER_VAPID_PUBLIC_KEY` and the
 *     compiled bundles (`games/footy-ui.js`, `games/footy-shell.js`) must
 *     contain a valid, non-empty, non-dummy base64url VAPID public key.
 *  5. With `--require-worker-provisioned` (used before deploying the Cloudflare
 *     Worker), `workers/push-reminders/wrangler.toml` must declare the D1
 *     database binding (`[[d1_databases]]` + `binding = "PUSH_DB"`), must not
 *     contain unprovisioned KV/D1 placeholders, and must bind
 *     `push.playmaker.best`.
 */

const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_PUSH_API_ORIGIN = 'https://push.playmaker.best';
const DUMMY_CODELAB_VAPID_KEY =
  'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
const KV_PLACEHOLDER = 'REPLACE_WITH_KV_NAMESPACE_ID';
const D1_PLACEHOLDER = 'REPLACE_WITH_D1_DATABASE_ID';
const VAPID_BASE64URL_RE = /^[A-Za-z0-9_-]{20,}$/;
const EXACT_WORKERS_DEV_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/i;

const DEFAULT_VAPID_ASSIGNMENT_RE =
  /(?:export\s+)?(?:const|let|var)\s+PUSH_VAPID_PUBLIC_KEY\s*=\s*(['"`])([^'"`]*)\1/;
const DEFAULT_PUSH_ORIGIN_ASSIGNMENT_RE =
  /(?:export\s+)?(?:const|let|var)\s+PUSH_API_ORIGIN\s*=\s*(['"`])([^'"`]*)\1/;

function isValidVapidPublicKey(key) {
  if (typeof key !== 'string') return false;
  const trimmed = key.trim();
  if (!trimmed || trimmed === DUMMY_CODELAB_VAPID_KEY) return false;
  if (/^REPLACE_WITH_/i.test(trimmed)) return false;
  return VAPID_BASE64URL_RE.test(trimmed);
}

function isValidPushApiOrigin(origin) {
  if (typeof origin !== 'string') return false;
  const trimmed = origin.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed.includes('*')) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.pathname !== '/' || parsed.search || parsed.hash) {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'push.playmaker.best') return true;
    return EXACT_WORKERS_DEV_HOST_RE.test(host);
  } catch {
    return false;
  }
}

function checkPushConfig({
  repoRoot = REPO_ROOT,
  requireWorkerProvisioned = false,
  requireVapidKey = false,
  requireOriginInCsp = false,
  firebaseConfigPath = null,
  env = process.env,
} = {}) {
  const errors = [];

  const envVapidKey =
    typeof env.PLAYMAKER_VAPID_PUBLIC_KEY === 'string' ? env.PLAYMAKER_VAPID_PUBLIC_KEY.trim() : '';
  const hasEnvVapidKey = Boolean(envVapidKey);
  if (hasEnvVapidKey && envVapidKey === DUMMY_CODELAB_VAPID_KEY) {
    errors.push(
      'PLAYMAKER_VAPID_PUBLIC_KEY environment variable must not be the public Web Push Codelab dummy key.'
    );
  } else if (hasEnvVapidKey && !isValidVapidPublicKey(envVapidKey)) {
    errors.push(
      'PLAYMAKER_VAPID_PUBLIC_KEY environment variable must be a valid base64url VAPID public key.'
    );
  } else if (requireVapidKey && !hasEnvVapidKey) {
    errors.push(
      'PLAYMAKER_VAPID_PUBLIC_KEY environment variable is required for production builds and must be non-empty.'
    );
  }

  const envPushOrigin =
    typeof env.PLAYMAKER_PUSH_API_ORIGIN === 'string'
      ? env.PLAYMAKER_PUSH_API_ORIGIN.trim().replace(/\/+$/, '')
      : '';
  const hasEnvPushOrigin = Boolean(envPushOrigin);
  if (hasEnvPushOrigin && !isValidPushApiOrigin(envPushOrigin)) {
    errors.push(
      `PLAYMAKER_PUSH_API_ORIGIN must be ${DEFAULT_PUSH_API_ORIGIN} or an exact https://<worker>.<subdomain>.workers.dev origin (never a wildcard).`
    );
  }

  const remindersPath = path.join(repoRoot, 'src', 'footy-ui', 'js', 'reminders.js');
  if (fs.existsSync(remindersPath)) {
    const src = fs.readFileSync(remindersPath, 'utf8');
    const match = src.match(DEFAULT_VAPID_ASSIGNMENT_RE);
    if (match && match[2].trim() === DUMMY_CODELAB_VAPID_KEY) {
      errors.push(
        'src/footy-ui/js/reminders.js sets PUSH_VAPID_PUBLIC_KEY to the public Web Push Codelab dummy key.'
      );
    }
    const originMatch = src.match(DEFAULT_PUSH_ORIGIN_ASSIGNMENT_RE);
    if (originMatch && !isValidPushApiOrigin(originMatch[2])) {
      errors.push(
        `src/footy-ui/js/reminders.js sets an invalid PUSH_API_ORIGIN (${originMatch[2]}).`
      );
    }
  }

  const compatBundles = [
    path.join(repoRoot, 'games', 'footy-ui.js'),
    path.join(repoRoot, 'games', 'footy-shell.js'),
  ];
  const shouldVerifyBundleMatch =
    requireVapidKey || (hasEnvVapidKey && isValidVapidPublicKey(envVapidKey));
  const shouldVerifyOriginMatch = hasEnvPushOrigin && isValidPushApiOrigin(envPushOrigin);
  for (const bundlePath of compatBundles) {
    const relBundlePath = path.relative(repoRoot, bundlePath);
    if (!fs.existsSync(bundlePath)) {
      if (shouldVerifyBundleMatch) {
        errors.push(
          `${relBundlePath} is missing; run \`npm run build:runtime\` with PLAYMAKER_VAPID_PUBLIC_KEY set.`
        );
      }
      continue;
    }
    const content = fs.readFileSync(bundlePath, 'utf8');
    const match = content.match(DEFAULT_VAPID_ASSIGNMENT_RE);
    const bundleKey = match ? match[2].trim() : '';
    if (bundleKey === DUMMY_CODELAB_VAPID_KEY) {
      errors.push(
        `${relBundlePath} ships PUSH_VAPID_PUBLIC_KEY set to the dummy codelab VAPID key.`
      );
    } else if (bundleKey && !isValidVapidPublicKey(bundleKey)) {
      errors.push(
        `${relBundlePath} ships an invalid PUSH_VAPID_PUBLIC_KEY value; expected a valid base64url VAPID public key.`
      );
    } else if (shouldVerifyBundleMatch) {
      if (!match) {
        errors.push(`${relBundlePath} is missing a PUSH_VAPID_PUBLIC_KEY declaration.`);
      } else if (!bundleKey) {
        errors.push(
          `${relBundlePath} ships an empty PUSH_VAPID_PUBLIC_KEY. Inject PLAYMAKER_VAPID_PUBLIC_KEY before building production assets.`
        );
      } else if (
        hasEnvVapidKey &&
        isValidVapidPublicKey(envVapidKey) &&
        bundleKey !== envVapidKey
      ) {
        errors.push(
          `${relBundlePath} PUSH_VAPID_PUBLIC_KEY does not match PLAYMAKER_VAPID_PUBLIC_KEY. Re-run \`npm run build:runtime\`.`
        );
      }
    }

    const originMatch = content.match(DEFAULT_PUSH_ORIGIN_ASSIGNMENT_RE);
    const bundleOrigin = originMatch ? originMatch[2].trim().replace(/\/+$/, '') : '';
    if (bundleOrigin && !isValidPushApiOrigin(bundleOrigin)) {
      errors.push(`${relBundlePath} ships an invalid PUSH_API_ORIGIN (${bundleOrigin}).`);
    } else if (shouldVerifyOriginMatch) {
      if (!originMatch) {
        errors.push(`${relBundlePath} is missing a PUSH_API_ORIGIN declaration.`);
      } else if (bundleOrigin !== envPushOrigin) {
        errors.push(
          `${relBundlePath} PUSH_API_ORIGIN (${bundleOrigin}) does not match PLAYMAKER_PUSH_API_ORIGIN (${envPushOrigin}). Re-run \`npm run build:runtime\`.`
        );
      }
    }
  }

  const firebaseJsonPath = firebaseConfigPath
    ? path.resolve(repoRoot, firebaseConfigPath)
    : path.join(repoRoot, 'firebase.json');
  if (fs.existsSync(firebaseJsonPath)) {
    const firebaseRaw = fs.readFileSync(firebaseJsonPath, 'utf8');
    if (/\*\.workers\.dev/i.test(firebaseRaw)) {
      errors.push(
        'firebase.json CSP must never allowlist wildcard *.workers.dev; allowlist only the exact Worker origin.'
      );
    }
    if (!firebaseRaw.includes(DEFAULT_PUSH_API_ORIGIN)) {
      errors.push(
        `firebase.json must keep ${DEFAULT_PUSH_API_ORIGIN} in the connect-src CSP directive.`
      );
    }
    if (requireOriginInCsp && shouldVerifyOriginMatch && !firebaseRaw.includes(envPushOrigin)) {
      errors.push(
        `firebase.json must allowlist PLAYMAKER_PUSH_API_ORIGIN (${envPushOrigin}) in the connect-src CSP directive.`
      );
    }
  }

  if (requireWorkerProvisioned) {
    const wranglerPath = path.join(repoRoot, 'workers', 'push-reminders', 'wrangler.toml');
    if (!fs.existsSync(wranglerPath)) {
      errors.push('workers/push-reminders/wrangler.toml is missing.');
    } else {
      const toml = fs.readFileSync(wranglerPath, 'utf8');
      if (toml.includes(KV_PLACEHOLDER)) {
        errors.push(
          `workers/push-reminders/wrangler.toml still contains stale placeholder "${KV_PLACEHOLDER}". Configure Cloudflare D1 (PUSH_DB) before deploying.`
        );
      }
      if (toml.includes(D1_PLACEHOLDER)) {
        errors.push(
          `workers/push-reminders/wrangler.toml still contains placeholder "${D1_PLACEHOLDER}". Provision the Cloudflare D1 database before deploying.`
        );
      }
      if (!/\[\[d1_databases\]\]/.test(toml) || !/binding\s*=\s*["']PUSH_DB["']/.test(toml)) {
        errors.push(
          'workers/push-reminders/wrangler.toml must declare [[d1_databases]] with binding = "PUSH_DB".'
        );
      }
      const envSectionIdx = toml.search(/^\[env\./m);
      const topLevelToml = envSectionIdx === -1 ? toml : toml.slice(0, envSectionIdx);
      const hasDefaultWorkersDev = /^\s*workers_dev\s*=\s*true\b/m.test(topLevelToml);
      const hasDefaultCustomDomain = topLevelToml.includes('push.playmaker.best');
      if (!hasDefaultWorkersDev && !hasDefaultCustomDomain) {
        errors.push(
          'workers/push-reminders/wrangler.toml must enable workers_dev = true as the default route or bind push.playmaker.best.'
        );
      }
      if (/^\[env\.custom_domain\]/m.test(toml)) {
        const customDomainToml = toml.slice(toml.search(/^\[env\.custom_domain\]/m));
        if (!customDomainToml.includes('push.playmaker.best')) {
          errors.push(
            'workers/push-reminders/wrangler.toml [env.custom_domain] must bind the push.playmaker.best custom domain.'
          );
        }
        if (
          !/\[\[env\.custom_domain\.d1_databases\]\]/.test(customDomainToml) ||
          !/binding\s*=\s*["']PUSH_DB["']/.test(customDomainToml)
        ) {
          errors.push(
            'workers/push-reminders/wrangler.toml [env.custom_domain] must declare [[env.custom_domain.d1_databases]] with binding = "PUSH_DB".'
          );
        }
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

function main(argv = process.argv.slice(2)) {
  const requireWorkerProvisioned = argv.includes('--require-worker-provisioned');
  const requireVapidKey = argv.includes('--require-vapid-key');
  const requireOriginInCsp = argv.includes('--require-origin-in-csp');
  const firebaseConfigFlagIdx = argv.indexOf('--firebase-config');
  const firebaseConfigPath =
    firebaseConfigFlagIdx !== -1 && argv[firebaseConfigFlagIdx + 1]
      ? argv[firebaseConfigFlagIdx + 1]
      : null;
  const result = checkPushConfig({
    requireWorkerProvisioned,
    requireVapidKey,
    requireOriginInCsp,
    firebaseConfigPath,
  });
  if (!result.ok) {
    for (const err of result.errors) {
      process.stderr.write(`ERROR: ${err}\n`);
    }
    process.exitCode = 1;
    return 1;
  }
  process.stdout.write(
    `Push config verification passed (requireWorkerProvisioned=${requireWorkerProvisioned}, requireVapidKey=${requireVapidKey}).\n`
  );
  return 0;
}

if (require.main === module) {
  main();
}

module.exports = {
  DEFAULT_PUSH_API_ORIGIN,
  DUMMY_CODELAB_VAPID_KEY,
  KV_PLACEHOLDER,
  D1_PLACEHOLDER,
  isValidVapidPublicKey,
  isValidPushApiOrigin,
  checkPushConfig,
  main,
};

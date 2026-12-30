#!/usr/bin/env node
'use strict';

/**
 * Lightweight D1 SQL migration linter for the Push Reminders Worker.
 *
 * Enforces the expand-and-contract deployment rule:
 *   Remote D1 migrations apply BEFORE the new Worker code is deployed.
 *   Unannotated destructive DDL (`DROP TABLE`, `DROP COLUMN`, `DROP INDEX`)
 *   can break the currently-running Worker release if executed in the same
 *   release that removes references to those schema objects.
 *
 * Any new migration containing destructive DDL must explicitly opt in with a
 * comment acknowledging that it is a post-deploy cleanup release:
 *   -- allow-destructive-migration: post-deploy-cleanup
 */

const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_MIGRATIONS_DIR = path.join(REPO_ROOT, 'workers', 'push-reminders', 'migrations');

// Already-applied historical migrations that predate this guardrail.
const LEGACY_DESTRUCTIVE_ALLOWLIST = new Set(['0003_add_next_due_and_backoff.sql']);

const POST_DEPLOY_CLEANUP_ANNOTATION_RE =
  /--[ \t]*allow-destructive-migration:[ \t]*post-deploy-cleanup\b/i;

const DESTRUCTIVE_SQL_PATTERNS = [
  { label: 'DROP TABLE', re: /\bDROP\s+TABLE\b/i },
  { label: 'DROP COLUMN', re: /\bDROP\s+COLUMN\b/i },
  { label: 'DROP INDEX', re: /\bDROP\s+INDEX\b/i },
];

/**
 * Strip SQL comments (`-- ...` and `/* ... *\/`) while preserving string literals
 * so comments explaining schema changes do not trigger false positives.
 */
function stripSqlComments(sql) {
  let out = '';
  let i = 0;
  const len = sql.length;

  while (i < len) {
    const ch = sql[i];
    const next = i + 1 < len ? sql[i + 1] : '';

    // Single-quoted string literal
    if (ch === "'") {
      out += ch;
      i += 1;
      while (i < len) {
        out += sql[i];
        if (sql[i] === "'") {
          if (i + 1 < len && sql[i + 1] === "'") {
            out += sql[i + 1];
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Line comment: -- ...
    if (ch === '-' && next === '-') {
      i += 2;
      while (i < len && sql[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    // Block comment: /* ... */
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(sql[i] === '*' && i + 1 < len && sql[i + 1] === '/')) {
        i += 1;
      }
      i += 2;
      out += ' ';
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function lintPushMigrations({
  migrationsDir = DEFAULT_MIGRATIONS_DIR,
  legacyAllowlist = LEGACY_DESTRUCTIVE_ALLOWLIST,
} = {}) {
  const errors = [];

  if (!fs.existsSync(migrationsDir)) {
    return {
      ok: false,
      errors: [`Migrations directory does not exist: ${migrationsDir}`],
      checkedFiles: 0,
    };
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();

  if (files.length === 0) {
    return {
      ok: false,
      errors: [`No .sql migration files found in ${migrationsDir}`],
      checkedFiles: 0,
    };
  }

  for (const file of files) {
    if (legacyAllowlist.has(file)) {
      continue;
    }

    const fullPath = path.join(migrationsDir, file);
    const rawSql = fs.readFileSync(fullPath, 'utf8');
    const strippedSql = stripSqlComments(rawSql);

    const foundDestructive = DESTRUCTIVE_SQL_PATTERNS.filter((p) => p.re.test(strippedSql)).map(
      (p) => p.label
    );

    if (foundDestructive.length > 0 && !POST_DEPLOY_CLEANUP_ANNOTATION_RE.test(rawSql)) {
      errors.push(
        `${file}: contains unannotated destructive SQL (${foundDestructive.join(', ')}). ` +
          `Follow expand-and-contract: deploy Worker changes that stop using the old schema first, ` +
          `then add "-- allow-destructive-migration: post-deploy-cleanup" to a follow-up cleanup migration.`
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    checkedFiles: files.length,
  };
}

function main(argv = process.argv.slice(2)) {
  const dirArgIndex = argv.indexOf('--dir');
  const migrationsDir =
    dirArgIndex !== -1 && argv[dirArgIndex + 1]
      ? path.resolve(argv[dirArgIndex + 1])
      : DEFAULT_MIGRATIONS_DIR;

  const result = lintPushMigrations({ migrationsDir });
  if (!result.ok) {
    for (const err of result.errors) {
      process.stderr.write(`ERROR: ${err}\n`);
    }
    process.exitCode = 1;
    return 1;
  }

  process.stdout.write(
    `Push D1 migration lint passed (${result.checkedFiles} migration files checked).\n`
  );
  return 0;
}

if (require.main === module) {
  main();
}

module.exports = {
  DEFAULT_MIGRATIONS_DIR,
  LEGACY_DESTRUCTIVE_ALLOWLIST,
  POST_DEPLOY_CLEANUP_ANNOTATION_RE,
  stripSqlComments,
  lintPushMigrations,
  main,
};

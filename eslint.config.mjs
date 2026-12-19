import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'video_engine/node_modules/**',
      'video_engine/out/**',
      'video_engine/build/**',
      'games/*.min.js',
      'games/footy-ui.js',
      'assets/**',
      'private/**',
      'reports/**',
      '.firebase/**',
      'gas/Code.js',
    ],
  },
  js.configs.recommended,
  {
    name: 'footy-ui-modules',
    files: ['src/footy-ui/js/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        FootyI18n: 'writable',
        TEAMMATES_DATA: 'readonly',
        DAILY_SCORERS_GAME: 'readonly',
        DAILY_LINEM_UP_GAME: 'readonly',
        DAILY_TRANSFER_GAME: 'readonly',
        DAILY_PASSPORT_GAME: 'readonly',
        DAILY_ANYONE_BUT_GAME: 'readonly',
        PUZZLE_NUMBER: 'readonly',
        PUZZLE_ID: 'readonly',
        PUZZLE_DATE: 'readonly',
      },
    },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  {
    name: 'browser-runtime',
    files: ['games/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: {
        ...globals.browser,
        FootyI18n: 'writable',
        FootyUI: 'writable',
        TEAMMATES_DATA: 'readonly',
        DAILY_SCORERS_GAME: 'readonly',
        DAILY_LINEM_UP_GAME: 'readonly',
        DAILY_TRANSFER_GAME: 'readonly',
        DAILY_PASSPORT_GAME: 'readonly',
        DAILY_ANYONE_BUT_GAME: 'readonly',
        PUZZLE_NUMBER: 'readonly',
        PUZZLE_ID: 'readonly',
        PUZZLE_DATE: 'readonly',
      },
    },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  {
    name: 'service-worker',
    files: ['sw.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: {
        ...globals.serviceworker,
        ...globals.browser,
      },
    },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  {
    name: 'google-apps-script',
    files: ['gas_outreach/Code.js', 'google-apps-script.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: {
        SpreadsheetApp: 'readonly',
        ContentService: 'readonly',
        UrlFetchApp: 'readonly',
        MailApp: 'readonly',
        PropertiesService: 'readonly',
        ScriptApp: 'readonly',
        Logger: 'readonly',
        CacheService: 'readonly',
        LockService: 'readonly',
        Utilities: 'readonly',
        GmailApp: 'readonly',
        Session: 'readonly',
        HtmlService: 'readonly',
        console: 'readonly',
      },
    },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      // Top-level GAS functions (doGet, doPost, onOpen, triggers, menu actions) are invoked by the runtime.
      'no-unused-vars': ['error', { vars: 'local', args: 'none', caughtErrors: 'none' }],
    },
  },
  {
    name: 'node-tests',
    files: ['tests/test_*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        ...globals.node,
        window: 'writable',
        document: 'writable',
      },
    },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
    },
  },
  {
    name: 'node-configs',
    files: [
      'scripts/*.js',
      'tailwind.config.js',
      'video_engine/postcss.config.js',
      'video_engine/tailwind.config.js',
    ],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        ...globals.node,
      },
    },
  },
  {
    name: 'esm-configs',
    files: ['eslint.config.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
  },
];

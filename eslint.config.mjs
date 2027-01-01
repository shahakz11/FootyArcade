import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default [
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'video_engine/node_modules/**',
      'mcp_servers/*/node_modules/**',
      'workers/*/node_modules/**',
      'workers/*/.wrangler/**',
      'video_engine/out/**',
      'video_engine/build/**',
      'games/*.min.js',
      'games/chunks/**',
      'games/engines/*.min.js',
      'games/footy-ui.js',
      'games/footy-shell.js',
      'games/footy-league-mode.js',
      'games/footy-league-hub.js',
      'games/footy-pass-and-play.js',
      'assets/**',
      'private/**',
      'reports/**',
      '.firebase/**',
      'gas/Code.js',
    ],
  },
  {
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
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
        __FOOTY_PLAYERS_MANIFEST__: 'readonly',
        FootyI18n: 'writable',
        TEAMMATES_DATA: 'readonly',
        DAILY_SCORERS_GAME: 'readonly',
        DAILY_LINEMUP_GAME: 'readonly',
        DAILY_TRANSFER_GAME: 'readonly',
        DAILY_PASSPORT_GAME: 'readonly',
        DAILY_ANYONEBUT_GAME: 'readonly',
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
    name: 'game-engines',
    files: ['src/engines/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
      globals: {
        ...globals.browser,
        FootyI18n: 'readonly',
        FootyUI: 'readonly',
        FootyEngineKit: 'readonly',
        FootyTop10: 'readonly',
        FootyPermalink: 'readonly',
        TEAMMATES_DATA: 'readonly',
        DAILY_SCORERS_GAME: 'readonly',
        DAILY_TRANSFER_GAME: 'readonly',
        DAILY_DESTINATION_GAME: 'readonly',
        DAILY_CAREER_FLIGHT_GAME: 'readonly',
        DAILY_CHAIN_GAME: 'readonly',
        DAILY_PLAYEDWITH_GAME: 'readonly',
        DAILY_PASSPORT_GAME: 'readonly',
        DAILY_ANYONEBUT_GAME: 'readonly',
        DAILY_CLUBCONNECT_GAME: 'readonly',
        DAILY_LINEMUP_GAME: 'readonly',
        DAILY_THISANDTHAT_GAME: 'readonly',
        DAILY_MOREORLESS_GAME: 'readonly',
        DAILY_FOOTYGRID_GAME: 'readonly',
        ALL_PLAYERS: 'readonly',
        ALL_CLUBS: 'readonly',
        ANSWER_CLUBS: 'readonly',
        GAME_NOTE: 'readonly',
        PUZZLE_NUMBER: 'readonly',
        PUZZLE_ID: 'readonly',
        PUZZLE_DATE: 'readonly',
        IS_BACK_IN_TIME: 'readonly',
        MAX_BACK_DAYS: 'readonly',
        DAY_OFFSET: 'readonly',
      },
    },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-restricted-properties': [
        'error',
        {
          object: 'localStorage',
          property: 'setItem',
          message:
            'Use FootyEngineKit.writeJsonStorage(key, value, GAME_ID) instead of localStorage.setItem in game engines so replay mode is respected.',
        },
        {
          object: 'localStorage',
          property: 'removeItem',
          message:
            'Use FootyEngineKit.removeStorageItem(key, GAME_ID) instead of localStorage.removeItem in game engines so replay mode is respected.',
        },
        {
          object: 'localStorage',
          property: 'clear',
          message: 'Do not call localStorage.clear() directly in game engines.',
        },
      ],
    },
  },
  {
    name: 'league-runtime-modules',
    files: [
      'src/league-shared/**/*.js',
      'src/footy-league-mode.js',
      'src/footy-league-hub.js',
      'src/footy-pass-and-play.js',
    ],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        FootyI18n: 'writable',
        FootyUI: 'writable',
        FootyEngineKit: 'writable',
        MAX_BACK_DAYS: 'readonly',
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
        FootyEngineKit: 'writable',
        TEAMMATES_DATA: 'readonly',
        DAILY_SCORERS_GAME: 'readonly',
        DAILY_LINEMUP_GAME: 'readonly',
        DAILY_TRANSFER_GAME: 'readonly',
        DAILY_PASSPORT_GAME: 'readonly',
        DAILY_ANYONEBUT_GAME: 'readonly',
        PUZZLE_NUMBER: 'readonly',
        PUZZLE_ID: 'readonly',
        PUZZLE_DATE: 'readonly',
        IS_BACK_IN_TIME: 'readonly',
        DAY_OFFSET: 'readonly',
        MAX_BACK_DAYS: 'readonly',
      },
    },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  {
    name: 'i18n-helper-guardrail',
    files: [
      'src/footy-ui/js/**/*.js',
      'src/league-shared/**/*.js',
      'src/footy-league-mode.js',
      'src/footy-league-hub.js',
      'src/footy-pass-and-play.js',
      'src/engines/*.js',
      'games/*.js',
    ],
    ignores: ['games/footy-i18n.js'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'FunctionDeclaration[id.name="isSpanish"]',
          message: 'Use FootyI18n.isSpanish() instead of defining a local isSpanish() helper.',
        },
        {
          selector: 'VariableDeclarator[id.name="isSpanish"]',
          message: 'Use FootyI18n.isSpanish() instead of defining a local isSpanish helper.',
        },
        {
          selector:
            'BinaryExpression[operator=/^[=!]==?$/][left.type="CallExpression"][left.callee.property.name="getLang"][right.value="es"]',
          message:
            "Use FootyI18n.isSpanish() (or FootyUI.isSpanishLocale()) instead of comparing getLang() === 'es'.",
        },
        {
          selector:
            'BinaryExpression[operator=/^[=!]==?$/][right.type="CallExpression"][right.callee.property.name="getLang"][left.value="es"]',
          message:
            "Use FootyI18n.isSpanish() (or FootyUI.isSpanishLocale()) instead of comparing 'es' === getLang().",
        },
        {
          selector: 'FunctionDeclaration[id.name="tr"]',
          message: 'Use FootyI18n.tr() instead of defining a local tr() translation wrapper.',
        },
        {
          selector: 'FunctionDeclaration[id.name="translateLobby"]',
          message: 'Use FootyI18n.tr() instead of defining a local translateLobby() wrapper.',
        },
        {
          selector: 'VariableDeclarator[id.name="trText"]',
          message: 'Use FootyI18n.tr() instead of defining a local trText wrapper.',
        },
      ],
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
        Sheets: 'readonly',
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
      'no-var': 'error',
      'prefer-const': 'error',
      'prefer-arrow-callback': 'error',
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
    files: ['scripts/*.js', 'tailwind.config.js'],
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
    files: ['eslint.config.mjs', 'mcp_servers/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  {
    name: 'cloudflare-workers',
    files: ['workers/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.serviceworker,
        atob: 'readonly',
        btoa: 'readonly',
        crypto: 'readonly',
        TextEncoder: 'readonly',
        URL: 'readonly',
        Intl: 'readonly',
      },
    },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  ...tseslint.configs.recommended.map((config) => ({
    ...config,
    files: ['video_engine/src/**/*.{ts,tsx}', 'video_engine/remotion.config.ts'],
  })),
  {
    name: 'video-engine-src',
    files: ['video_engine/src/**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
      globals: {
        ...globals.browser,
      },
    },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
    },
  },
  {
    name: 'video-engine-config',
    files: ['video_engine/remotion.config.ts'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
    },
  },
];

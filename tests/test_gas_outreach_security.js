'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..');

function createMockSheet(name, initialRows = []) {
  const rows = initialRows.map((r) => [...r]);

  function makeRange(startRow, startCol, numRows, numCols) {
    return {
      getValue() {
        const row = rows[startRow - 1] || [];
        return row[startCol - 1] !== undefined ? row[startCol - 1] : '';
      },
      getValues() {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const row = rows[startRow - 1 + r] || [];
          const slice = [];
          for (let c = 0; c < numCols; c++) {
            slice.push(row[startCol - 1 + c] !== undefined ? row[startCol - 1 + c] : '');
          }
          out.push(slice);
        }
        return out;
      },
      setValue(val) {
        while (rows.length < startRow) rows.push([]);
        while (rows[startRow - 1].length < startCol) rows[startRow - 1].push('');
        rows[startRow - 1][startCol - 1] = val;
        return this;
      },
      setFontWeight() {
        return this;
      },
      setBackground() {
        return this;
      },
      setFontColor() {
        return this;
      },
      setHorizontalAlignment() {
        return this;
      },
      setDataValidation() {
        return this;
      },
    };
  }

  return {
    _name: name,
    _rows: rows,
    _appendedRows: [],
    getName: () => name,
    clear: () => {
      rows.length = 0;
    },
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    appendRow: (row) => {
      const copy = [...row];
      rows.push(copy);
      return copy;
    },
    getDataRange: () => ({
      getValues: () => rows.map((r) => [...r]),
    }),
    getRange: (r, c, nr = 1, nc = 1) => makeRange(r, c, nr, nc),
    setFrozenRows: () => {},
    setColumnWidth: () => {},
  };
}

function loadOutreachSandbox({
  apiToken = '',
  sheets = {},
  activeSheetName = null,
  urlFetchHandler = null,
  gmailThreads = [],
} = {}) {
  const code = fs.readFileSync(path.join(REPO_ROOT, 'gas_outreach', 'Code.js'), 'utf8');
  const fetchedUrls = [];
  const fetchCalls = [];
  const gmailQueries = [];
  const sentEmails = [];
  const appendedRows = [];
  const dataValidations = [];

  function wrapSheet(sheet) {
    if (sheet._wrapped) return sheet;
    const origAppend = sheet.appendRow;
    sheet.appendRow = (row) => {
      appendedRows.push({ sheet: sheet.getName(), row: [...row] });
      return origAppend(row);
    };
    sheet._wrapped = true;
    return sheet;
  }

  Object.keys(sheets).forEach((k) => wrapSheet(sheets[k]));

  const mockSpreadsheet = {
    getSheetByName: (name) => sheets[name] || null,
    getActiveSheet: () => {
      if (activeSheetName && sheets[activeSheetName]) return sheets[activeSheetName];
      const first = Object.keys(sheets)[0];
      return first ? sheets[first] : null;
    },
    insertSheet: (name) => {
      sheets[name] = wrapSheet(createMockSheet(name, []));
      return sheets[name];
    },
  };

  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    Utilities: { sleep: () => {} },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) => (key === 'OUTREACH_API_TOKEN' ? apiToken : null),
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mockSpreadsheet,
      openById: () => mockSpreadsheet,
      newDataValidation: () => {
        let allowedValues = null;
        return {
          requireValueInList(values) {
            allowedValues = Array.isArray(values) ? [...values] : [];
            return this;
          },
          build() {
            const rule = { allowedValues };
            dataValidations.push(rule);
            return rule;
          },
        };
      },
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        fetchedUrls.push(String(url));
        fetchCalls.push({ url: String(url), opts: opts || {} });
        if (urlFetchHandler) return urlFetchHandler(url, opts);
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () =>
            '<html><title>Inert Target</title><body>contact@inert-target.example</body></html>',
        };
      },
    },
    GmailApp: {
      search: (query) => {
        gmailQueries.push(query);
        return gmailThreads;
      },
      sendEmail: (recipient, subject, body, opts) => {
        sentEmails.push({ recipient, subject, body, opts });
      },
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({
        _text: text,
        setMimeType() {
          return this;
        },
        getContent() {
          return this._text;
        },
      }),
    },
  };

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'gas_outreach/Code.js' });

  return {
    sandbox,
    sheets,
    fetchedUrls,
    fetchCalls,
    gmailQueries,
    sentEmails,
    appendedRows,
    dataValidations,
  };
}

function runTests() {
  console.log('=== Testing GAS Outreach Web App Auth, Domain Validation & Sanitization ===');

  const VALID_TOKEN = 'test-outreach-secret-token-9f8e7d6c';

  // 1. Exact acceptance criteria proof: unauthenticated doPost & doGet trigger zero side effects
  {
    const { sandbox, fetchedUrls, gmailQueries, appendedRows } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
    });

    const postOutput = sandbox.doPost({
      parameter: {},
      postData: {
        contents: JSON.stringify({
          action: 'prospect_domain',
          domain: 'inert-target.example',
          isSpanish: false,
        }),
      },
    });
    const getOutput = sandbox.doGet({ parameter: { action: 'bounces' } });

    const postJson = JSON.parse(postOutput.getContent());
    const getJson = JSON.parse(getOutput.getContent());

    assert.strictEqual(
      postJson.status,
      'unauthorized',
      'Unauthenticated doPost must return unauthorized'
    );
    assert.strictEqual(
      getJson.status,
      'unauthorized',
      'Unauthenticated doGet must return unauthorized'
    );
    assert.strictEqual(
      fetchedUrls.length,
      0,
      'Unauthenticated doPost must trigger zero UrlFetchApp.fetch calls'
    );
    assert.strictEqual(
      appendedRows.length,
      0,
      'Unauthenticated doPost must append zero sheet rows'
    );
    assert.strictEqual(
      gmailQueries.length,
      0,
      'Unauthenticated doGet must trigger zero GmailApp.search calls'
    );
    console.log('  ✓ Unauthenticated doPost and doGet return unauthorized with zero side effects');
  }

  // 2. Fail closed when OUTREACH_API_TOKEN is unset, empty, or mismatched (including doPost fallthrough)
  {
    const { sandbox, fetchedUrls, gmailQueries, appendedRows } = loadOutreachSandbox({
      apiToken: '',
    });

    const res1 = JSON.parse(
      sandbox
        .doPost({
          parameter: { token: '' },
          postData: {
            contents: JSON.stringify({
              action: 'prospect_domain',
              domain: 'inert-target.example',
              token: '',
            }),
          },
        })
        .getContent()
    );
    const res2 = JSON.parse(
      sandbox.doGet({ parameter: { action: 'setup_es', token: 'anything' } }).getContent()
    );
    const res3 = JSON.parse(
      sandbox
        .doPost({
          parameter: {},
          postData: { contents: JSON.stringify({ action: 'bounces' }) },
        })
        .getContent()
    );

    assert.strictEqual(res1.status, 'unauthorized');
    assert.strictEqual(res2.status, 'unauthorized');
    assert.strictEqual(res3.status, 'unauthorized');
    assert.strictEqual(fetchedUrls.length, 0);
    assert.strictEqual(appendedRows.length, 0);
    assert.strictEqual(gmailQueries.length, 0);

    // Wrong token when secret IS configured
    const {
      sandbox: sb2,
      fetchedUrls: f2,
      gmailQueries: g2,
    } = loadOutreachSandbox({ apiToken: VALID_TOKEN });
    const wrongPost = JSON.parse(
      sb2
        .doPost({
          parameter: {},
          postData: {
            contents: JSON.stringify({
              action: 'prospect_domain',
              domain: 'inert-target.example',
              token: 'wrong-token',
            }),
          },
        })
        .getContent()
    );
    const wrongGet = JSON.parse(
      sb2.doGet({ parameter: { action: 'setup_en', token: VALID_TOKEN + 'x' } }).getContent()
    );

    assert.strictEqual(wrongPost.status, 'unauthorized');
    assert.strictEqual(wrongGet.status, 'unauthorized');
    assert.strictEqual(f2.length, 0);
    assert.strictEqual(g2.length, 0);
    console.log('  ✓ Fails closed when OUTREACH_API_TOKEN is unset or mismatched');
  }

  // 3. Authenticated doPost rejects IP literals, credentials, ports, query/fragments, local/internal hosts
  {
    const invalidDomains = [
      '169.254.169.254',
      'http://169.254.169.254/latest/meta-data',
      '127.0.0.1',
      '[::1]',
      '::1',
      'user@evil.example:8080',
      'user@evil.example',
      'evil.example:8080',
      'evil.example?foo=bar',
      'evil.example#frag',
      'evil.example/path',
      'evil .example',
      'localhost',
      'sub.localhost',
      'printer.local',
      'metadata.google.internal',
      'router.lan',
      'host.localdomain',
      'host.home.arpa',
      '',
      '   ',
    ];

    for (const badDomain of invalidDomains) {
      const { sandbox, fetchedUrls, appendedRows } = loadOutreachSandbox({ apiToken: VALID_TOKEN });
      const out = JSON.parse(
        sandbox
          .doPost({
            parameter: {},
            postData: {
              contents: JSON.stringify({
                action: 'prospect_domain',
                domain: badDomain,
                isSpanish: false,
                token: VALID_TOKEN,
              }),
            },
          })
          .getContent()
      );

      assert.strictEqual(
        out.status,
        'error',
        `Expected error for invalid domain: ${JSON.stringify(badDomain)}`
      );
      assert.strictEqual(
        fetchedUrls.length,
        0,
        `Expected 0 fetches for invalid domain: ${JSON.stringify(badDomain)}`
      );
      assert.strictEqual(
        appendedRows.length,
        0,
        `Expected 0 sheet writes for invalid domain: ${JSON.stringify(badDomain)}`
      );
    }
    console.log(
      `  ✓ Authenticated doPost rejects all ${invalidDomains.length} invalid/SSRF domains before UrlFetchApp.fetch`
    );
  }

  // 4. Authenticated doPost with valid public domain: followRedirects: false, PENDING_REVIEW status, formula sanitization
  {
    const headers = [
      'Status',
      'Company / Entity',
      'Category',
      'Recipient Email',
      'Fallback Channel',
      'Fallback URL / Handle',
      'Subject',
      'Email Body',
      'Sent Timestamp',
      'Notes / Log',
    ];
    const sheets = {
      'Outreach - English': createMockSheet('Outreach - English', [headers]),
    };

    const { sandbox, fetchCalls, appendedRows, sentEmails } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets,
      activeSheetName: 'Outreach - English',
      urlFetchHandler: () => ({
        getResponseCode: () => 200,
        getContentText: () =>
          '<html><title>=HYPERLINK("http://evil.test","Click")</title>' +
          '<body>Contact us at +contact@inert-target.example</body></html>',
      }),
    });

    const out = JSON.parse(
      sandbox
        .doPost({
          parameter: {},
          postData: {
            contents: JSON.stringify({
              action: 'prospect_domain',
              domain: 'https://www.Inert-Target.example/',
              isSpanish: false,
              token: VALID_TOKEN,
            }),
          },
        })
        .getContent()
    );

    assert.strictEqual(out.status, 'ok', 'Authenticated valid domain should succeed');
    assert.strictEqual(out.result.success, true);
    assert.strictEqual(out.result.domain, 'inert-target.example');
    assert.ok(fetchCalls.length >= 1, 'Expected at least one fetch call');
    for (const call of fetchCalls) {
      assert.strictEqual(
        call.opts.followRedirects,
        false,
        `followRedirects must be false for ${call.url}`
      );
    }

    assert.strictEqual(appendedRows.length, 1, 'Expected exactly one appended row');
    const row = appendedRows[0].row;
    assert.strictEqual(
      row[0],
      'PENDING_REVIEW',
      'Auto-prospected row must be PENDING_REVIEW, not READY'
    );
    assert.strictEqual(
      row[1].startsWith("'="),
      true,
      `Company formula must be prefixed with single quote: ${row[1]}`
    );
    assert.strictEqual(
      row[3].startsWith("'+"),
      true,
      `Email formula must be prefixed with single quote: ${row[3]}`
    );

    // Verify batchSendActiveTabOutreach does NOT email PENDING_REVIEW rows
    const sendRes = sandbox.batchSendActiveTabOutreach();
    assert.strictEqual(sendRes.sent, 0, 'PENDING_REVIEW rows must not be emailed automatically');
    assert.strictEqual(sentEmails.length, 0);

    // Verify sanitizeSheetCell handles all formula triggers (=, +, -, @) and leaves normal text unchanged
    assert.strictEqual(sandbox.sanitizeSheetCell('=1+1'), "'=1+1");
    assert.strictEqual(sandbox.sanitizeSheetCell('+1+1'), "'+1+1");
    assert.strictEqual(sandbox.sanitizeSheetCell('-1+1'), "'-1+1");
    assert.strictEqual(sandbox.sanitizeSheetCell('@SUM(A1)'), "'@SUM(A1)");
    assert.strictEqual(sandbox.sanitizeSheetCell('  =CMD()'), "'  =CMD()");
    assert.strictEqual(sandbox.sanitizeSheetCell('FotMob'), 'FotMob');
    console.log(
      '  ✓ Valid domain uses followRedirects: false, inserts PENDING_REVIEW, and sanitizes formula cells'
    );
  }

  // 5. Query-string tokens and doGet fail closed; authenticated doPost and direct Sheets UI functions work
  {
    const { sandbox, gmailQueries } = loadOutreachSandbox({ apiToken: VALID_TOKEN });
    const getOut = JSON.parse(
      sandbox
        .doGet({
          parameter: { action: 'bounces', token: VALID_TOKEN },
        })
        .getContent()
    );
    assert.strictEqual(
      getOut.status,
      'unauthorized',
      'doGet must reject query-string token and fail closed'
    );
    assert.strictEqual(
      gmailQueries.length,
      0,
      'Rejected doGet must trigger zero GmailApp.search calls'
    );

    const postQueryOnlyOut = JSON.parse(
      sandbox
        .doPost({
          parameter: { action: 'bounces', token: VALID_TOKEN },
          postData: { contents: JSON.stringify({ action: 'bounces' }) },
        })
        .getContent()
    );
    assert.strictEqual(
      postQueryOnlyOut.status,
      'unauthorized',
      'doPost must reject token supplied only in query string'
    );
    assert.strictEqual(
      gmailQueries.length,
      0,
      'Rejected doPost must trigger zero GmailApp.search calls'
    );

    const postBodyOut = JSON.parse(
      sandbox
        .doPost({
          parameter: {},
          postData: { contents: JSON.stringify({ action: 'bounces', token: VALID_TOKEN }) },
        })
        .getContent()
    );
    assert.strictEqual(postBodyOut.status, 'ok');
    assert.strictEqual(postBodyOut.action, 'bounces');
    assert.strictEqual(gmailQueries.length, 1);

    // Direct UI call when no HTTP event exists still works
    const directBounceRes = sandbox.detectAndMarkBounces();
    assert.strictEqual(directBounceRes.bounced, 0);
    assert.strictEqual(gmailQueries.length, 2);
    console.log(
      '  ✓ Query-string tokens and doGet fail closed; authenticated doPost and direct Sheets UI functions work'
    );
  }

  // 6. Same-site 301/308 redirects, relative path resolution, and canonical base URL reuse
  {
    const headers = [
      'Status',
      'Company / Entity',
      'Category',
      'Recipient Email',
      'Fallback Channel',
      'Fallback URL / Handle',
      'Subject',
      'Email Body',
      'Sent Timestamp',
      'Notes / Log',
    ];
    const sheets = {
      'Outreach - English': createMockSheet('Outreach - English', [headers]),
      'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
    };

    const { sandbox, fetchedUrls, fetchCalls, appendedRows } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets,
      activeSheetName: 'Outreach - English',
      urlFetchHandler: (url) => {
        if (url === 'https://fotmob.com') {
          return {
            getResponseCode: () => 301,
            getHeaders: () => ({ Location: 'https://www.fotmob.com/' }),
            getContentText: () => '',
          };
        }
        if (url === 'https://www.fotmob.com/') {
          return {
            getResponseCode: () => 200,
            getHeaders: () => ({}),
            getContentText: () =>
              '<html><title>FotMob - Live Football Scores</title><body></body></html>',
          };
        }
        if (url === 'https://www.fotmob.com/contact') {
          return {
            getResponseCode: () => 308,
            getHeaders: () => ({ location: '/contact/' }),
            getContentText: () => '',
          };
        }
        if (url === 'https://www.fotmob.com/contact/') {
          return {
            getResponseCode: () => 200,
            getHeaders: () => ({}),
            getContentText: () =>
              '<html><body>Email sales@fotmob.com for partnerships</body></html>',
          };
        }
        return {
          getResponseCode: () => 404,
          getHeaders: () => ({}),
          getContentText: () => '',
        };
      },
    });

    const res = sandbox.prospectAndAddDomain('fotmob.com', false);
    assert.strictEqual(res.success, true, 'Redirecting domain fotmob.com should succeed');
    assert.strictEqual(
      res.company,
      'FotMob',
      'Company should be extracted from redirected 200 HTML'
    );
    assert.strictEqual(
      res.email,
      'sales@fotmob.com',
      'Email should be extracted from redirected contact subpage'
    );

    // Every fetch must enforce followRedirects: false and muteHttpExceptions: true
    assert.ok(
      fetchCalls.length >= 4,
      'Expected homepage redirect + canonical contact subpage fetches'
    );
    for (const call of fetchCalls) {
      assert.strictEqual(
        call.opts.followRedirects,
        false,
        `followRedirects must be false for ${call.url}`
      );
      assert.strictEqual(
        call.opts.muteHttpExceptions,
        true,
        `muteHttpExceptions must be true for ${call.url}`
      );
    }

    // Contact subpage must reuse canonical https://www.fotmob.com base URL (never https://fotmob.com/contact)
    assert.strictEqual(
      fetchedUrls.includes('https://fotmob.com/contact'),
      false,
      'Subpage fetch must reuse resolved canonical base URL instead of apex host'
    );
    assert.strictEqual(
      fetchedUrls.includes('https://www.fotmob.com/contact'),
      true,
      'Subpage fetch must target resolved canonical host https://www.fotmob.com/contact'
    );
    assert.strictEqual(
      fetchedUrls.includes('https://www.fotmob.com/contact/'),
      true,
      'Relative /contact/ redirect on subpage must be followed'
    );

    assert.strictEqual(appendedRows.length, 1);
    assert.strictEqual(appendedRows[0].row[0], 'PENDING_REVIEW');
    assert.strictEqual(appendedRows[0].row[3], 'sales@fotmob.com');

    // Verify relative path resolution helper directly (path-relative, dot-segments, query)
    assert.strictEqual(
      sandbox.resolveRedirectUrl('https://www.fotmob.com/en/about', 'contact'),
      'https://www.fotmob.com/en/contact'
    );
    assert.strictEqual(
      sandbox.resolveRedirectUrl('https://www.fotmob.com/en/about/', '../contacto?ref=1#top'),
      'https://www.fotmob.com/en/contacto?ref=1'
    );
    assert.strictEqual(
      sandbox.resolveRedirectUrl('https://fotmob.com', '//www.fotmob.com/home'),
      'https://www.fotmob.com/home'
    );
    console.log(
      '  ✓ Same-site 301/308 redirects and relative paths resolve with followRedirects: false and reuse canonical base URL'
    );
  }

  // 7. Blocked SSRF and cross-domain redirects are rejected before any fetch to the redirect target
  {
    const blockedTargets = [
      'http://169.254.169.254/latest/meta-data',
      'https://evil.example/steal',
      'http://localhost/admin',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://sub.fotmob.com/contact',
      '//evil.example/protocol-relative',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'https://user@fotmob.com/',
      'https://fotmob.com:8080/',
    ];

    for (const target of blockedTargets) {
      const { sandbox, fetchedUrls } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        urlFetchHandler: () => ({
          getResponseCode: () => 302,
          getHeaders: () => ({ Location: target }),
          getContentText: () => '',
        }),
      });

      const result = sandbox.fetchWithBoundedSameSiteRedirects(
        'https://fotmob.com',
        'fotmob.com',
        {}
      );
      assert.strictEqual(
        result.abortedReason,
        'blocked_redirect',
        `Redirect target ${target} must be blocked`
      );
      assert.strictEqual(
        result.response,
        null,
        `Blocked redirect target ${target} must not return a usable response`
      );
      assert.strictEqual(
        fetchedUrls.length,
        1,
        `Blocked redirect target ${target} must NOT be fetched (only initial URL fetched)`
      );
    }
    console.log(
      `  ✓ All ${blockedTargets.length} SSRF/cross-domain redirect targets are rejected before fetching`
    );
  }

  // 8. Redirect chains longer than 3 hops stop safely
  {
    const { sandbox, fetchedUrls, fetchCalls } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      urlFetchHandler: (url) => {
        const nextMap = {
          'https://fotmob.com': 'https://www.fotmob.com/hop1',
          'https://www.fotmob.com/hop1': '/hop2',
          'https://www.fotmob.com/hop2': '/hop3',
          'https://www.fotmob.com/hop3': '/hop4',
          'https://www.fotmob.com/hop4': '/hop5',
        };
        if (nextMap[url]) {
          return {
            getResponseCode: () => 301,
            getHeaders: () => ({ Location: nextMap[url] }),
            getContentText: () => '',
          };
        }
        return {
          getResponseCode: () => 200,
          getHeaders: () => ({}),
          getContentText: () => '<html><body>should-not-reach@fotmob.com</body></html>',
        };
      },
    });

    const result = sandbox.fetchWithBoundedSameSiteRedirects(
      'https://fotmob.com',
      'fotmob.com',
      {}
    );
    assert.strictEqual(result.abortedReason, 'max_hops_exceeded');
    assert.strictEqual(result.hops, 3);
    assert.strictEqual(
      fetchedUrls.length,
      4,
      'Initial request + 3 redirect hops = 4 fetches maximum'
    );
    assert.strictEqual(
      fetchedUrls.includes('https://www.fotmob.com/hop4'),
      false,
      '4th redirect hop must never be fetched'
    );
    for (const call of fetchCalls) {
      assert.strictEqual(call.opts.followRedirects, false);
    }
    console.log('  ✓ Redirect chains longer than 3 hops stop safely');
  }

  // 9. Cross-tab deduplication (Spanish -> English and English -> Spanish) with zero fetches & zero rows
  {
    const headers = [
      'Status',
      'Company / Entity',
      'Category',
      'Recipient Email',
      'Fallback Channel',
      'Fallback URL / Handle',
      'Subject',
      'Email Body',
      'Sent Timestamp',
      'Notes / Log',
    ];

    // 9a: Existing in Outreach - Spanish, targeting Outreach - English (even when English tab does not exist yet)
    {
      const sheets = {
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [
          headers,
          [
            'READY',
            'FotMob',
            'Scores',
            'sales@fotmob.com',
            'Web Form',
            'https://www.fotmob.com/contact',
            'Sub',
            'Body',
            '',
            '',
          ],
        ]),
      };
      const { sandbox, fetchedUrls, appendedRows } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets,
      });

      const res = sandbox.prospectAndAddDomain('fotmob.com', false);
      assert.deepStrictEqual({ ...res }, { success: false, duplicate: true, domain: 'fotmob.com' });
      assert.strictEqual(
        fetchedUrls.length,
        0,
        'Cross-tab duplicate must trigger 0 outbound fetches'
      );
      assert.strictEqual(appendedRows.length, 0, 'Cross-tab duplicate must append 0 rows');
    }

    // 9b: Existing in Outreach - English, targeting Outreach - Spanish
    {
      const sheets = {
        'Outreach - English': createMockSheet('Outreach - English', [
          headers,
          [
            'SENT',
            'Marca',
            'Media',
            'redaccion@marca.com',
            'Web Form',
            'https://www.marca.com',
            'Sub',
            'Body',
            '',
            '',
          ],
        ]),
        'Outreach - Spanish': createMockSheet('Outreach - Spanish', [headers]),
      };
      const { sandbox, fetchedUrls, appendedRows } = loadOutreachSandbox({
        apiToken: VALID_TOKEN,
        sheets,
      });

      const res = sandbox.prospectAndAddDomain('www.marca.com', true);
      assert.deepStrictEqual({ ...res }, { success: false, duplicate: true, domain: 'marca.com' });
      assert.strictEqual(
        fetchedUrls.length,
        0,
        'Reverse cross-tab duplicate must trigger 0 outbound fetches'
      );
      assert.strictEqual(appendedRows.length, 0, 'Reverse cross-tab duplicate must append 0 rows');
    }
    console.log(
      '  ✓ Cross-tab deduplication blocks duplicates across Spanish and English tabs with zero fetches and zero rows'
    );
  }

  // 10. Domain-boundary matching: foo.com does not collide with myfoo.com or lookalikes
  {
    const headers = [
      'Status',
      'Company / Entity',
      'Category',
      'Recipient Email',
      'Fallback Channel',
      'Fallback URL / Handle',
      'Subject',
      'Email Body',
      'Sent Timestamp',
      'Notes / Log',
    ];
    const sheets = {
      'Outreach - Spanish': createMockSheet('Outreach - Spanish', [
        headers,
        [
          'READY',
          'MyFoo',
          'Media',
          'info@myfoo.com',
          'Web Form',
          'https://www.myfoo.com/contact',
          'Sub',
          'Body',
          '',
          'Auto-prospectado desde myfoo.com',
        ],
        [
          'READY',
          'SubFoo',
          'Media',
          'info@sub.foo.com',
          'Web Form',
          'https://sub.foo.com/contact',
          'Sub',
          'Body',
          '',
          'Auto-prospectado desde sub.foo.com',
        ],
        [
          'READY',
          'FooAr',
          'Media',
          'info@foo.com.ar',
          'Web Form',
          'https://foo.com.ar/contacto',
          'Sub',
          'Body',
          '',
          'Auto-prospectado desde foo.com.ar',
        ],
        [
          'READY',
          'Other',
          'Media',
          'foo.com@other.com',
          'Web Form',
          'https://other.com/foo.com',
          'Sub',
          'Body',
          '',
          'Ref https://other.com/foo.com',
        ],
      ]),
      'Outreach - English': createMockSheet('Outreach - English', [headers]),
    };

    const { sandbox, appendedRows } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets,
      urlFetchHandler: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () => '<html><title>Foo FC</title><body>contact@foo.com</body></html>',
      }),
    });

    const res = sandbox.prospectAndAddDomain('foo.com', false);
    assert.strictEqual(
      res.success,
      true,
      'foo.com must NOT false-positive against myfoo.com, sub.foo.com, foo.com.ar, or path/local-part mentions'
    );
    assert.strictEqual(appendedRows.length, 1);

    // Now re-submitting foo.com in Spanish tab MUST be caught as duplicate
    const dupRes = sandbox.prospectAndAddDomain('foo.com', true);
    assert.deepStrictEqual({ ...dupRes }, { success: false, duplicate: true, domain: 'foo.com' });
    console.log(
      '  ✓ Domain-boundary matching prevents substring collisions (foo.com vs myfoo.com) while catching exact domain matches'
    );
  }

  // 11. NEEDS_FALLBACK status: assigned when no email found, in dropdown validation, skipped by batchSend, preserved by reset
  {
    const headers = [
      'Status',
      'Company / Entity',
      'Category',
      'Recipient Email',
      'Fallback Channel',
      'Fallback URL / Handle',
      'Subject',
      'Email Body',
      'Sent Timestamp',
      'Notes / Log',
    ];
    const sheets = {
      'Outreach - English': createMockSheet('Outreach - English', [
        headers,
        [
          'SENT',
          'Already Sent Co',
          'Media',
          'team@alreadysent.example',
          'Web Form',
          'https://alreadysent.example',
          'Sub',
          'Body',
          '2026-01-01T00:00:00Z',
          'Successfully dispatched via Gmail',
        ],
      ]),
    };

    const { sandbox, appendedRows, dataValidations, sentEmails } = loadOutreachSandbox({
      apiToken: VALID_TOKEN,
      sheets,
      activeSheetName: 'Outreach - English',
      urlFetchHandler: () => ({
        getResponseCode: () => 200,
        getHeaders: () => ({}),
        getContentText: () =>
          '<html><title>NoEmail Media</title><body><a href="https://twitter.com/noemailmedia">Twitter</a></body></html>',
      }),
    });

    const res = sandbox.prospectAndAddDomain('noemailmedia.example', false);
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.email, '');
    assert.strictEqual(appendedRows.length, 1);

    const addedRow = appendedRows[0].row;
    assert.strictEqual(
      addedRow[0],
      'NEEDS_FALLBACK',
      'Row without email must receive NEEDS_FALLBACK instead of FALLBACK_SENT'
    );
    assert.ok(
      addedRow[9].toLowerCase().includes('fallback'),
      'Notes column must clearly indicate manual fallback outreach is required'
    );

    // Verify NEEDS_FALLBACK is included in STATUS_OPTIONS dropdown validation
    assert.ok(dataValidations.length >= 1, 'Expected status data validation rule to be applied');
    const lastValidation = dataValidations[dataValidations.length - 1];
    assert.ok(
      lastValidation.allowedValues.includes('NEEDS_FALLBACK'),
      'NEEDS_FALLBACK must appear in sheet status dropdown validation'
    );

    // Verify batchSendActiveTabOutreach skips NEEDS_FALLBACK rows (even if an email is later filled in)
    const enSheet = sheets['Outreach - English'];
    const fallbackRowIdx = enSheet.getLastRow();
    enSheet.getRange(fallbackRowIdx, 4).setValue('manual@noemailmedia.example');
    const sendRes = sandbox.batchSendActiveTabOutreach();
    assert.strictEqual(sendRes.sent, 0, 'batchSendActiveTabOutreach must skip NEEDS_FALLBACK rows');
    assert.strictEqual(sentEmails.length, 0);

    // Verify resetActiveTabToReady preserves NEEDS_FALLBACK (and its notes) while resetting SENT to READY
    sandbox.resetActiveTabToReady();
    assert.strictEqual(
      enSheet.getRange(fallbackRowIdx, 1).getValue(),
      'NEEDS_FALLBACK',
      'resetActiveTabToReady must preserve NEEDS_FALLBACK status'
    );
    assert.ok(
      String(enSheet.getRange(fallbackRowIdx, 10).getValue()).length > 0,
      'resetActiveTabToReady must preserve NEEDS_FALLBACK notes'
    );
    assert.strictEqual(
      enSheet.getRange(2, 1).getValue(),
      'READY',
      'resetActiveTabToReady must still reset SENT rows to READY'
    );
    console.log(
      '  ✓ NEEDS_FALLBACK assigned on empty email, validated in dropdown, skipped by batchSend, and preserved by reset'
    );
  }

  console.log('\n✅ All GAS outreach security tests passed!');
}

runTests();

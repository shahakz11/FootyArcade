'use strict';

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');

const TARGETS = [
  { src: 'games/footy-ui.js', out: 'games/footy-ui.min.js', js: true },
  { src: 'games/footy-i18n.js', out: 'games/footy-i18n.min.js', js: true },
  { src: 'games/footy-lobby.js', out: 'games/footy-lobby.min.js', js: true },
  { src: 'games/footy-ui.css', out: 'games/footy-ui.min.css', js: false },
];

function compactHtmlTemplateWhitespace(code) {
  return code
    .replace(/>\s*\n\s+</g, '><')
    .replace(/`\s*\n\s+</g, '`<')
    .replace(/>\s*\n\s+`/g, '>`')
    .replace(/>\s*\n\s+\$\{/g, '>${')
    .replace(/\}\s*\n\s+</g, '}<');
}

for (const target of TARGETS) {
  const entry = path.join(ROOT, target.src);
  const outfile = path.join(ROOT, target.out);
  const result = esbuild.buildSync({
    entryPoints: [entry],
    minify: true,
    legalComments: 'none',
    write: false,
    outfile,
  });
  let content = result.outputFiles[0].text;
  if (target.js) {
    content = compactHtmlTemplateWhitespace(content);
  }
  fs.writeFileSync(outfile, content, 'utf8');
  const kb = (Buffer.byteLength(content, 'utf8') / 1024).toFixed(1);
  console.log(`  ${target.out}  ${kb}kb`);
}

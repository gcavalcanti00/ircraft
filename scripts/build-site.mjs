#!/usr/bin/env node
// Gera docs/ com o site estático do IRCraft para GitHub Pages.
// Publica só o necessário: HTML/CSS/assets, app.js e o núcleo que roda no
// navegador. O servidor Node local e o transporte TCP/TLS ficam fora do site.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs');

const COPY = [
  ['public/styles.css', 'styles.css'],
  ['public/assets/logo.svg', 'assets/logo.svg'],
  ['public/assets/logo-devtp.svg', 'assets/logo-devtp.svg'],
  ['public/assets/bg-demo.png', 'assets/bg-demo.png'],
  ['public/assets/bg-demo.webm', 'assets/bg-demo.webm'],
  ['public/js/app.js', 'js/app.js'],
  ['src/core/version.js', 'src/core/version.js'],
  ['src/core/eventBus.js', 'src/core/eventBus.js'],
  ['src/core/ircMessage.js', 'src/core/ircMessage.js'],
  ['src/core/ircWebSocketConnection.js', 'src/core/ircWebSocketConnection.js'],
  ['src/core/ircSession.js', 'src/core/ircSession.js'],
  ['src/core/commandRouter.js', 'src/core/commandRouter.js'],
  ['src/core/builtinCommands.js', 'src/core/builtinCommands.js'],
  ['src/scripts/scriptHost.js', 'src/scripts/scriptHost.js'],
  ['src/browser/browserClient.js', 'src/browser/browserClient.js'],
];

async function main() {
  await fsp.rm(OUT, { recursive: true, force: true });
  await fsp.mkdir(OUT, { recursive: true });

  for (const [from, to] of COPY) {
    const source = path.join(ROOT, from);
    const target = path.join(OUT, to);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.copyFile(source, target);
  }

  let html = await fsp.readFile(path.join(ROOT, 'public/index.html'), 'utf8');
  html = html.replace(/(href|src)="\//g, '$1="./');
  const modeScript = '  <script src="./js/site-mode.js"></script>\n';
  const appTag = '  <script type="module" src="./js/app.js"></script>';
  if (!html.includes(appTag)) throw new Error('Tag do app.js não encontrada em public/index.html');
  html = html.replace(appTag, `${modeScript}${appTag}`);
  await fsp.writeFile(path.join(OUT, 'index.html'), html, 'utf8');

  const siteMode = [
    '// Gerado por scripts/build-site.mjs: ativa o núcleo IRC no navegador.',
    "window.IRCRAFT_MODE = 'browser';",
    "window.IRCRAFT_BROWSER_MODULE = './src/browser/browserClient.js';",
    '',
  ].join('\n');
  await fsp.writeFile(path.join(OUT, 'js/site-mode.js'), siteMode, 'utf8');
  await fsp.writeFile(path.join(OUT, '.nojekyll'), '', 'utf8');

  const leftovers = [];
  const checkFiles = ['index.html', 'js/app.js', 'js/site-mode.js'];
  for (const file of checkFiles) {
    const content = await fsp.readFile(path.join(OUT, file), 'utf8');
    if (/["'(]\/assets\//.test(content) || /["'(]\/styles\.css/.test(content) || /["'(]\/js\//.test(content)) {
      leftovers.push(file);
    }
  }
  if (leftovers.length > 0) {
    throw new Error(`Caminhos absolutos sobraram no site: ${leftovers.join(', ')}`);
  }

  let bytes = 0;
  let count = 0;
  async function walk(dir) {
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else {
        bytes += (await fsp.stat(full)).size;
        count += 1;
      }
    }
  }
  await walk(OUT);
  console.log(`Site gerado em ${OUT}: ${count} arquivos, ${(bytes / 1024).toFixed(1)} KB`);
  const tree = [];
  async function list(dir, prefix = '') {
    for (const entry of (await fsp.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) continue;
      tree.push(`${prefix}${entry.name}${entry.isDirectory() ? '/' : ''}`);
      if (entry.isDirectory()) await list(path.join(dir, entry.name), `${prefix}${entry.name}/`);
    }
  }
  await list(OUT);
  console.log(tree.join('\n'));
}

main().catch((error) => {
  console.error('Falha ao gerar o site:', error);
  process.exit(1);
});

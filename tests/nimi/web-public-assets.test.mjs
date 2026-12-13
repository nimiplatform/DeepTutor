import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { staticPublicAssetsPlugin } from '../../vite.web.config.mjs';

function emittedFiles(options) {
  const assets = new Map();
  staticPublicAssetsPlugin(options).generateBundle.call({
    emitFile({ fileName, source }) { assets.set(fileName, source); },
  });
  return assets;
}

test('the hosted archive sees every brand icon referenced by the entry page', () => {
  const html = readFileSync(new URL('../../web-spa/index.html', import.meta.url), 'utf8');
  const icons = Array.from(html.matchAll(/href="\/(brand\/[^"]+)"/g), match => match[1]);
  assert.ok(icons.length);
  const assets = emittedFiles({ release: true, version: '1.2.3' });
  for (const name of icons) assert.ok(assets.get(name)?.length, name);
});

test('PDF decoders and CMaps use versioned paths while public image folders exclude code', t => {
  const publicRoot = mkdtempSync(path.join(tmpdir(), 'deeptutor-web-'));
  t.after(() => rmSync(publicRoot, { recursive: true, force: true }));
  for (const file of ['pdfjs/wasm/decoder.wasm', 'pdfjs/cmaps/test.bcmap', 'images/icon.png', 'images/skip.js']) {
    mkdirSync(path.join(publicRoot, path.dirname(file)), { recursive: true });
    writeFileSync(path.join(publicRoot, file), file);
  }
  for (const release of [false, true]) {
    const assets = emittedFiles({ release, version: '1.2.3', publicRoot });
    const prefix = release ? '_releases/1.2.3/' : '';
    for (const file of ['pdfjs/wasm/decoder.wasm', 'pdfjs/cmaps/test.bcmap']) {
      assert.equal(assets.get(prefix + file)?.toString(), file);
    }
    assert.ok(assets.has('images/icon.png'));
    assert.ok(!assets.has('images/skip.js'));
  }
});

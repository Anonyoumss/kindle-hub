#!/usr/bin/env node
// Builds a fully self-contained HTML file (CSS + JS + snapshot inlined) for offline/Desktop use.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(root, 'public');
let html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(pub, 'styles.css'), 'utf8');
const js = fs.readFileSync(path.join(pub, 'app.js'), 'utf8');
const snap = fs.readFileSync(path.join(pub, 'snapshot.json'), 'utf8').replace(/<\//g, '<\\/');

html = html
  .replace('<link rel="stylesheet" href="styles.css">', () => `<style>\n${css}\n</style>`)
  .replace('<script src="app.js"></script>', () => `<script>\n${js}\n</script>`)
  .replace("SNAP = await (await fetch('snapshot.json')).json()", () => `SNAP = ${snap}`);

const out = path.join(root, 'dist', 'kindle-hub.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log(`wrote ${out} (${(fs.statSync(out).size / 1024 / 1024).toFixed(2)} MB)`);
if (!html.includes(snap.slice(0, 40))) console.warn('WARN: snapshot inline may have failed');

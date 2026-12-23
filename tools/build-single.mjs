#!/usr/bin/env node
// Builds a fully self-contained HTML file (snapshot.json inlined) for the Desktop.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const snap = fs.readFileSync(path.join(root, 'public/snapshot.json'), 'utf8').replace(/<\//g, '<\\/');
const out = path.join(root, 'dist', 'kindle-hub.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
// Replace the fetch with an inlined snapshot
const patched = html.replace(
  "SNAP=await(await fetch('snapshot.json')).json()",
  `SNAP=${snap}`
);
fs.writeFileSync(out, patched);
console.log(`wrote ${out} (${(fs.statSync(out).size / 1024 / 1024).toFixed(2)} MB)`);

#!/usr/bin/env node
// kindle-hub snapshot generator
// Scans the mounted Kindle (USB mass-storage) and emits public/snapshot.json
// Usage: KINDLE_ROOT=/run/media/you/Kindle node tools/snapshot.mjs

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.env.KINDLE_ROOT || '/run/media/nothingos/Kindle';
const OUT = path.resolve('public/snapshot.json');

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);
const MAX_IMG_BYTES = 400 * 1024; // skip huge images
const SKIP_DIRS = new Set(['.git', 'node_modules']);

function walk(dir, out, depth = 0) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    const rel = path.relative(ROOT, full).split(path.sep).join('/');
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      out.dirs.push(rel);
      walk(full, out, depth + 1);
    } else if (e.isFile()) {
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      out.files.push([rel, st.size, Math.floor(st.mtimeMs / 1000)]);
    }
  }
}

function b64(file, max = MAX_IMG_BYTES) {
  try {
    const st = fs.statSync(file);
    if (st.size > max) return null;
    const ext = path.extname(file).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.svg' ? 'image/svg+xml' : ext === '.gif' ? 'image/gif' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
  } catch { return null; }
}

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

// ---------- device info ----------
const versionTxt = (() => { try { return fs.readFileSync(path.join(ROOT, 'system/version.txt'), 'utf8').trim(); } catch { return ''; } })();
const koreaderRev = (() => { try { return fs.readFileSync(path.join(ROOT, 'koreader/git-rev'), 'utf8').trim(); } catch { return ''; } })();

// ---------- storage ----------
function du(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const f = path.join(d, e.name);
      try {
        if (e.isDirectory()) stack.push(f);
        else if (e.isFile()) total += fs.statSync(f).size;
      } catch {}
    }
  }
  return total;
}

// ---------- apps (KUAL extensions) ----------
const apps = [];
const extDir = path.join(ROOT, 'extensions');
if (fs.existsSync(extDir)) {
  for (const name of fs.readdirSync(extDir)) {
    const d = path.join(extDir, name);
    if (!fs.statSync(d).isDirectory()) continue;
    const menu = readJson(path.join(d, 'menu.json'));
    const title = menu?.items?.[0]?.name || name;
    // find icon: prefer .png/.jpg at top level, else inside .sdr folder
    let icon = null;
    const candidates = fs.readdirSync(d).filter(f => IMAGE_EXT.has(path.extname(f).toLowerCase()));
    if (candidates.length) icon = b64(path.join(d, candidates[0]), 200 * 1024);
    if (!icon) {
      const sdrs = fs.readdirSync(d).filter(f => f.endsWith('.sdr'));
      for (const s of sdrs) {
        const sf = path.join(d, s);
        try {
          for (const f of fs.readdirSync(sf)) {
            if (IMAGE_EXT.has(path.extname(f).toLowerCase())) { icon = b64(path.join(sf, f), 200 * 1024); break; }
          }
        } catch {}
        if (icon) break;
      }
    }
    apps.push({
      id: name,
      title,
      size: du(d),
      icon,
      kind: 'kual-extension',
      hasMenu: !!menu,
    });
  }
}
// root apps (WinterBreak etc.)
const appsDir = path.join(ROOT, 'apps');
if (fs.existsSync(appsDir)) {
  for (const name of fs.readdirSync(appsDir)) {
    const d = path.join(appsDir, name);
    if (!fs.statSync(d).isDirectory()) continue;
    apps.push({ id: `apps/${name}`, title: name.replace(/^com\./, '').replace(/\./g, ' '), size: du(d), icon: null, kind: 'system-app', hasMenu: false });
  }
}

// ---------- books & covers ----------
const covers = {};
const thumbDir = path.join(ROOT, 'system/thumbnails');
if (fs.existsSync(thumbDir)) {
  for (const f of fs.readdirSync(thumbDir)) {
    if (!IMAGE_EXT.has(path.extname(f).toLowerCase())) continue;
    const data = b64(path.join(thumbDir, f), 120 * 1024);
    if (data) covers[f] = data;
  }
}
// sdr icons in documents
const docIcons = {};
const docDir = path.join(ROOT, 'documents');
if (fs.existsSync(docDir)) {
  for (const f of fs.readdirSync(docDir)) {
    if (f.endsWith('.sdr')) {
      const sd = path.join(docDir, f);
      try {
        for (const inner of fs.readdirSync(sd)) {
          if (IMAGE_EXT.has(path.extname(inner).toLowerCase())) {
            const data = b64(path.join(sd, inner), 120 * 1024);
            if (data) docIcons[f] = data;
            break;
          }
        }
      } catch {}
    }
  }
}

// ---------- file tree ----------
const tree = { dirs: [], files: [] };
walk(ROOT, tree);

// ---------- cleanup suggestions ----------
const cleanup = [
  { path: 'alpine.zip', size: fs.existsSync(path.join(ROOT, 'alpine.zip')) ? fs.statSync(path.join(ROOT, 'alpine.zip')).size : 0, risk: 'safe', note: 'Downloaded Alpine installer package — already extracted.' },
  { path: 'kindlekraft-1.0.0.tar.gz', size: fs.existsSync(path.join(ROOT, 'kindlekraft-1.0.0.tar.gz')) ? fs.statSync(path.join(ROOT, 'kindlekraft-1.0.0.tar.gz')).size : 0, risk: 'safe', note: 'KindleKraft installer tarball — app already installed in extensions/KKraft.' },
  { path: 'alpine/', size: du(path.join(ROOT, 'alpine')), risk: 'verify', note: 'Second copy of Alpine rootfs (differs from live alpine.ext3). Likely installer leftover — confirm Alpine still launches before deleting.' },
  { path: 'system/logbackup/', size: du(path.join(ROOT, 'system/logbackup')), risk: 'safe', note: 'Old system log backups — pure logs.' },
  { path: '.active_content_sandbox/store/resource/LocalStorage/', size: du(path.join(ROOT, '.active_content_sandbox/store/resource/LocalStorage')), risk: 'verify', note: 'Kindle Store cache — deleting forces re-download; WinterBreak docs suggest clearing it only for re-jailbreak.' },
  { path: 'documents/KindleForge.zip', size: fs.existsSync(path.join(ROOT, 'documents/KindleForge.zip')) ? fs.statSync(path.join(ROOT, 'documents/KindleForge.zip')).size : 0, risk: 'safe', note: 'Installer zip — KindleForge already extracted in documents/KindleForge/.' },
  { path: 'adbreak.log / alpine.log', size: (fs.existsSync(path.join(ROOT, 'adbreak.log')) ? fs.statSync(path.join(ROOT, 'adbreak.log')).size : 0) + (fs.existsSync(path.join(ROOT, 'alpine.log')) ? fs.statSync(path.join(ROOT, 'alpine.log')).size : 0), risk: 'safe', note: 'Tiny log files.' },
];

const snapshot = {
  generatedAt: new Date().toISOString(),
  root: ROOT,
  device: {
    label: 'Kindle',
    model: 'Kindle Basic 3rd gen (codename: KindleBasic3)',
    firmware: versionTxt,
    koreader: koreaderRev ? `v${koreaderRev}` : 'unknown',
    jailbreak: 'WinterBreak (Mesquite/Mesquito)',
    kual: 'installed (extensions/ + KUAL.cfg)',
    usbnetlite: 'USBNETLite 1.0.M-r5b188ff',
    ssh: { host: '192.168.15.244', port: 22, user: 'kindle', note: 'usbnetlite — USB gadget IP; WiFi IP varies' },
    screenControl: { port: 1000, note: 'KUAL ScreenControl web UI — open http://<kindle-ip>:1000/ from laptop browser' },
  },
  storage: {
    total: 6.1 * 1024 * 1024 * 1024,
    used: tree.files.reduce((a, f) => a + f[1], 0),
    note: 'USB reports ~6.1 GiB usable; filesystem was 100% full at scan time',
  },
  apps,
  covers,
  docIcons,
  cleanup,
  tree,
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(snapshot));
console.log(`snapshot.json written: ${(fs.statSync(OUT).size / 1024 / 1024).toFixed(2)} MB, ${tree.files.length} files, ${tree.dirs.length} dirs, ${apps.length} apps, ${Object.keys(covers).length} covers`);

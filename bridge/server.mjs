#!/usr/bin/env node
// kindle-hub bridge — exposes the Kindle over usbnetlite SSH as a local REST API,
// plus laptop-side control endpoints (screenshot / notify / type / keys / mouse).
// Zero dependencies. Node >= 18.
//
//   KINDLE_HOST=192.168.15.244 KINDLE_USER=kindle KINDLE_PASS=kindle node bridge/server.mjs
//
// Kindle endpoints (paths relative to /mnt/us):
//   GET  /api/health
//   GET  /api/ls?path=/documents
//   GET  /api/download?path=/documents/file.epub
//   POST /api/upload?path=/documents/file.epub   (raw body)
//   GET  /api/exec?q=df -h                       (whitelisted read-only commands)
//   GET  /api/read?path=/alpine.log              (text preview, max 256 KB)
//   GET  /api/discover                           (scan LAN for the Kindle's SSH)
//   GET  /api/kindle/install-catalog             (curated list of safe Kindle extensions/tools)
//   POST /api/kindle/install?name=X&dest=extensions|documents  (raw binary upload to Kindle)
//   GET  /api/kindle/telemetry                   (battery, brightness, uptime, mem, disk, screenControl)
//   POST /api/kindle/brightness?value=0-100      (set Kindle frontlight brightness)
//   POST /api/kindle/screencontrol/start         (start screenControl.sh on port 1000)
//   GET  /api/kindle/connected                   (laptop ARP neighbors from `ip neigh`)
//   POST /api/kindle/app-action?id=X&action=backup|update|downgrade
// Laptop endpoints:
//   GET  /api/laptop/screenshot                  (PNG of this machine's screen)
//   GET  /api/laptop/audio                       (current volume, muted, backend)
//   POST /api/laptop/audio?action=up|down|mute|set&value=N
//   POST /api/laptop/notify?msg=hello            (desktop notification)
//   POST /api/laptop/type?text=hello             (types into focused window)
//   POST /api/laptop/key?key=ctrl+c              (key/chord via ydotool)
//   POST /api/laptop/mouse?x=100&y=200&btn=left  (absolute move + click)
//   /*    static dashboard (../public)

import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.resolve(__dirname, '../public');
const PORT = Number(process.env.PORT || 8787);

const HOST_FILE = path.join(__dirname, 'kindle-host.txt');
let currentHost = process.env.KINDLE_HOST
  || (fs.existsSync(HOST_FILE) ? fs.readFileSync(HOST_FILE, 'utf8').trim() : '')
  || '192.168.15.244';
const KINDLE_USER = process.env.KINDLE_USER || 'root';
const KINDLE_PASS = process.env.KINDLE_PASS || 'kindle';
const KINDLE_ROOT = '/mnt/us';
const TIMEOUT = Number(process.env.SSH_TIMEOUT || 15000);

const HAS_SSHPASS = spawnSync('which', ['sshpass'], { encoding: 'utf8' }).status === 0;

const KINDLE_KEY = process.env.KINDLE_KEY || path.join(os.homedir(), '.ssh', 'kindle_hub');

function sshArgs(remoteCmd, host = currentHost) {
  const args = ['-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null',
    '-o', 'ConnectTimeout=8', '-o', 'BatchMode=yes'];
  if (fs.existsSync(KINDLE_KEY)) args.push('-i', KINDLE_KEY);
  if (KINDLE_PASS && HAS_SSHPASS) {
    return { bin: 'sshpass', pre: ['-p', KINDLE_PASS, 'ssh', ...args, `${KINDLE_USER}@${host}`, remoteCmd] };
  }
  return { bin: 'ssh', pre: [...args, `${KINDLE_USER}@${host}`, remoteCmd] };
}

function ssh(remoteCmd, { input, timeout = TIMEOUT, host = currentHost } = {}) {
  return new Promise((resolve) => {
    const { bin, pre } = sshArgs(remoteCmd, host);
    const p = spawn(bin, pre, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const to = setTimeout(() => { p.kill('SIGKILL'); resolve({ code: 124, stdout: out, stderr: 'timeout' }); }, timeout);
    p.stdout.on('data', d => { out += d; if (out.length > 32 * 1024 * 1024) p.kill('SIGKILL'); });
    p.stderr.on('data', d => { err += d; });
    p.on('close', code => { clearTimeout(to); resolve({ code, stdout: out, stderr: err }); });
    p.on('error', e => { clearTimeout(to); resolve({ code: 127, stdout: '', stderr: String(e) }); });
    if (input) p.stdin.write(input);
    p.stdin.end();
  });
}

const ALLOWED_EXEC = /^(df|du|ls|cat|head|tail|free|ps|top|uptime|uname|lsusb|date|whoami|hostname|netstat|ifconfig|iwconfig|eips|logread|dmesg|mount|lsblk|blkid|find \.)(\s|$)/;
function sanitizeKindlePath(p) {
  p = '/' + String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
  p = path.posix.normalize(p);
  if (p.includes('..')) return null;
  return KINDLE_ROOT + (p === '/' ? '' : p);
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp' };

// ---------- kindle discovery ----------
function localSubnets() {
  const out = [];
  for (const infos of Object.values(os.networkInterfaces())) {
    for (const i of infos || []) {
      if (i.family === 'IPv4' && !i.internal) {
        const [a, b, c] = i.address.split('.').map(Number);
        out.push(`${a}.${b}.${c}`);
      }
    }
  }
  return [...new Set(out)];
}
function probePort(ip, port, ms = 400) {
  return new Promise(res => {
    const s = net.connect({ host: ip, port, timeout: ms });
    s.on('connect', () => { s.destroy(); res(true); });
    s.on('timeout', () => { s.destroy(); res(false); });
    s.on('error', () => res(false));
  });
}
async function discover() {
  const subs = localSubnets();
  const candidates = [];
  const jobs = [];
  for (const sub of subs) {
    for (let i = 1; i < 255; i++) {
      jobs.push((async () => {
        const ip = `${sub}.${i}`;
        if (await probePort(ip, 22, 350)) candidates.push(ip);
      })());
      if (jobs.length % 200 === 0) await Promise.all(jobs.splice(0));
    }
  }
  await Promise.all(jobs);
  // verify which candidates accept kindle creds
  const verified = [];
  for (const ip of candidates) {
    const r = await ssh('echo KIOK', { host: ip, timeout: 9000 });
    if (r.code === 0 && r.stdout.includes('KIOK')) verified.push(ip);
  }
  return { subnets: subs, sshHosts: candidates, kindleHosts: verified };
}

// ---------- laptop control ----------
function run(bin, args, opts = {}) {
  return spawnSync(bin, args, { encoding: 'utf8', timeout: opts.timeout || 15000, ...opts });
}
async function laptopScreenshot(res) {
  const tmp = `/tmp/kindle-hub-shot-${Date.now()}.png`;
  // GNOME/Wayland: Shell Screenshot dbus; fallback spectacle; fallback ImageMagick import
  let ok = run('gdbus', ['call', '--session', '--dest', 'org.gnome.Shell.Screenshot',
    '--object-path', '/org/gnome/Shell/Screenshot', '--method',
    'org.gnome.Shell.Screenshot.Screenshot', 'false', 'true', tmp], { timeout: 20000 });
  if (!fs.existsSync(tmp) || fs.statSync(tmp).size < 1000) {
    run('spectacle', ['-b', '-n', '-o', tmp], { timeout: 20000 });
  }
  if (!fs.existsSync(tmp) || fs.statSync(tmp).size < 1000) {
    run('import', ['-window', 'root', tmp], { timeout: 20000 });
  }
  if (!fs.existsSync(tmp)) { res.writeHead(503); return res.end('no screenshot tool available'); }
  res.writeHead(200, { 'content-type': 'image/png' });
  const s = fs.createReadStream(tmp);
  s.on('error', () => { if (!res.headersSent) { res.writeHead(500); res.end('screenshot read failed'); } else { res.end(); } });
  s.on('close', () => fs.unlink(tmp, () => {}));
  s.pipe(res);
}
const KEYMAP = { enter: 'Enter', esc: 'Escape', escape: 'Escape', tab: 'Tab', backspace: 'BackSpace',
  up: 'Up', down: 'Down', left: 'Left', right: 'Right', space: 'space', del: 'Delete',
  home: 'Home', end: 'End', pageup: 'Page_Up', pagedown: 'Page_Down', insert: 'Insert' };
function parseChord(s) {
  // "ctrl+shift+t" → ['ctrl','shift','t']; single "a" → ['a']
  return String(s).toLowerCase().split('+').map(k => KEYMAP[k] || (k.length === 1 ? k : k));
}

// ---------- laptop audio (wpctl with pactl fallback) ----------
function detectAudioBackend() {
  const w = run('wpctl', ['get-volume', '@DEFAULT_AUDIO_SINK@'], { timeout: 3000 });
  if (w.status === 0 && /Volume:/i.test(w.stdout)) return { backend: 'wpctl', stdout: w.stdout };
  const p = run('pactl', ['get-sink-volume', '@DEFAULT_SINK@'], { timeout: 3000 });
  if (p.status === 0 && /\d+%/.test(p.stdout)) return { backend: 'pactl', stdout: p.stdout };
  return null;
}
function getAudioState() {
  const det = detectAudioBackend();
  if (!det) return { ok: false, error: 'no audio backend available (wpctl/pactl)' };
  if (det.backend === 'wpctl') {
    const m = det.stdout.match(/Volume:\s*([0-9.]+)/i);
    const volume = m ? Math.max(0, Math.min(100, Math.round(parseFloat(m[1]) * 100))) : 0;
    const muted = /\[MUTED\]/i.test(det.stdout);
    return { ok: true, volume, muted, backend: 'wpctl' };
  }
  const vm = det.stdout.match(/(\d+)%/);
  const volume = vm ? Math.max(0, Math.min(100, Number(vm[1]))) : 0;
  const mu = run('pactl', ['get-sink-mute', '@DEFAULT_SINK@'], { timeout: 3000 });
  const muted = mu.status === 0 && /\byes\b/i.test(mu.stdout);
  return { ok: true, volume, muted, backend: 'pactl' };
}
function applyAudioAction(action, value) {
  const det = detectAudioBackend();
  if (!det) return { ok: false, error: 'no audio backend available (wpctl/pactl)', status: 503 };
  let bin, args;
  if (det.backend === 'wpctl') {
    bin = 'wpctl';
    if (action === 'up') args = ['set-volume', '@DEFAULT_AUDIO_SINK@', '5%+'];
    else if (action === 'down') args = ['set-volume', '@DEFAULT_AUDIO_SINK@', '5%-'];
    else if (action === 'mute') args = ['set-mute', '@DEFAULT_AUDIO_SINK@', 'toggle'];
    else if (action === 'set') args = ['set-volume', '@DEFAULT_AUDIO_SINK@', `${value}%`];
  } else {
    bin = 'pactl';
    if (action === 'up') args = ['set-sink-volume', '@DEFAULT_SINK@', '+5%'];
    else if (action === 'down') args = ['set-sink-volume', '@DEFAULT_SINK@', '-5%'];
    else if (action === 'mute') args = ['set-sink-mute', '@DEFAULT_SINK@', 'toggle'];
    else if (action === 'set') args = ['set-sink-volume', '@DEFAULT_SINK@', `${value}%`];
  }
  const r = run(bin, args, { timeout: 5000 });
  if (r.status !== 0) return { ok: false, error: (r.stderr || `${bin} failed`).trim(), status: 500 };
  return getAudioState();
}

// ---------- safe Kindle install catalog ----------
const MAX_INSTALL_SIZE = 200 * 1024 * 1024;
const ALLOWED_INSTALL_DESTS = new Set(['extensions', 'documents']);
const SAFE_FILENAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const INSTALL_CATALOG = [
  {
    id: 'kual',
    name: 'KUAL',
    version: 'latest',
    description: 'Kindle Unified Application Launcher for running extensions and scriptlets.',
    destDir: '/mnt/us/documents',
    url: 'https://www.mobileread.com/forums/showthread.php?t=203326',
    notes: 'Place the KUAL .azw2 or coplate package in /mnt/us/documents.'
  },
  {
    id: 'koreader',
    name: 'KOReader',
    version: 'latest',
    description: 'Feature-rich e-book reader supporting EPUB, PDF, DJVU, CBZ, and more.',
    destDir: '/mnt/us/extensions',
    url: 'https://github.com/koreader/koreader/releases',
    notes: 'Download the Kindle release zip, extract koreader & extensions to /mnt/us.'
  },
  {
    id: 'usbnetlite',
    name: 'USBNetwork Lite',
    version: 'latest',
    description: 'Lightweight SSH server over USB/Wi-Fi used by Kindle Hub.',
    destDir: '/mnt/us/extensions',
    url: 'https://www.mobileread.com/forums/showthread.php?t=356758',
    notes: 'Required for Kindle Hub file browsing and remote commands.'
  },
  {
    id: 'mrpi',
    name: 'MRPI (Package Installer)',
    version: 'latest',
    description: 'MobileRead Package Installer for safely installing .bin packages via KUAL.',
    destDir: '/mnt/us/extensions',
    url: 'https://www.mobileread.com/forums/showthread.php?t=251143',
    notes: 'Extract the MRInstaller folder into /mnt/us/extensions.'
  },
  {
    id: 'helper',
    name: 'KUAL Helper',
    version: 'latest',
    description: 'Useful KUAL helper menu with quick system toggles.',
    destDir: '/mnt/us/extensions',
    url: 'https://www.mobileread.com/forums/showthread.php?t=203326',
    notes: 'Optional companion extension for KUAL.'
  },
  {
    id: 'focus-plan-eink',
    name: 'Focus Plan E-Ink',
    version: 'latest',
    description: 'Minimal E-Ink daily focus planner and task board for Kindle.',
    destDir: '/mnt/us/documents',
    url: '',
    notes: 'Upload the Focus Plan E-Ink package to /mnt/us/documents.'
  },
  {
    id: 'gatver-eink',
    name: 'Gatver E-Ink',
    version: 'latest',
    description: 'E-Ink companion viewer and utility for Kindle.',
    destDir: '/mnt/us/documents',
    url: '',
    notes: 'Upload the Gatver E-Ink package to /mnt/us/documents.'
  }
];
const PROTECTED_KINDLE_PATHS = new Set([
  'jb.sh',
  '.active_content_sandbox',
  'mesquito',
  'system/version.txt',
  'usbnetlite',
]);
const SAFE_APP_ID_RE = /^[a-zA-Z0-9._-]+$/;
const ALLOWED_APP_ACTIONS = new Set(['backup', 'update', 'downgrade']);
const BACKUP_DIR = `${KINDLE_ROOT}/.kindle-hub-backups`;
function isKindleOffline(r) {
  return r.code === 255 || r.code === 124 || /timeout|refused|unreachable|no route|connection closed|broken pipe/i.test(r.stderr || '');
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end(JSON.stringify(obj)); };
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
  res.setHeader('access-control-allow-headers', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  try {
    // ---------- laptop endpoints ----------
    if (u.pathname === '/api/laptop/screenshot') return laptopScreenshot(res);

    if (u.pathname === '/api/laptop/audio') {
      if (req.method === 'GET') {
        const st = getAudioState();
        return json(st.ok ? 200 : 503, st);
      }
      if (req.method === 'POST') {
        const action = (u.searchParams.get('action') || '').toLowerCase();
        if (!['up', 'down', 'mute', 'set'].includes(action)) {
          return json(400, { ok: false, error: 'action must be up, down, mute, or set' });
        }
        let value;
        if (action === 'set') {
          const raw = u.searchParams.get('value');
          const n = Number(raw);
          if (raw === null || raw === '' || !Number.isFinite(n)) {
            return json(400, { ok: false, error: 'set requires numeric value (0-100)' });
          }
          value = Math.max(0, Math.min(100, Math.round(n)));
        }
        const st = applyAudioAction(action, value);
        return json(st.ok ? 200 : (st.status || 503), st.ok ? st : { ok: false, error: st.error });
      }
      return json(405, { ok: false, error: 'method not allowed' });
    }

    if (u.pathname === '/api/laptop/notify') {
      const msg = (u.searchParams.get('msg') || 'Kindle Hub').slice(0, 200);
      const r = run('notify-send', ['Kindle Hub', msg]);
      return json(r.status === 0 ? 200 : 500, { ok: r.status === 0, stderr: r.stderr });
    }

    if (u.pathname === '/api/laptop/type') {
      const text = u.searchParams.get('text') || '';
      if (!text || text.length > 4000) return json(400, { error: 'bad text' });
      const r = run('ydotool', ['type', '--', text], { timeout: 30000 });
      return json(r.status === 0 ? 200 : 500, { ok: r.status === 0, stderr: r.stderr });
    }

    if (u.pathname === '/api/laptop/key') {
      const chord = u.searchParams.get('key') || '';
      const keys = parseChord(chord);
      if (!keys.length || keys.length > 4) return json(400, { error: 'bad key' });
      // ydotool chord syntax: ydotool key ctrl+c works natively
      const r = run('ydotool', ['key', chord.toLowerCase()], { timeout: 10000 });
      return json(r.status === 0 ? 200 : 500, { ok: r.status === 0, stderr: r.stderr });
    }

    if (u.pathname === '/api/laptop/mouse') {
      const x = Number(u.searchParams.get('x')), y = Number(u.searchParams.get('y'));
      const btn = u.searchParams.get('btn') || 'left';
      if (!Number.isFinite(x) || !Number.isFinite(y)) return json(400, { error: 'need x,y' });
      run('ydotool', ['mousemove', '--absolute', '-x', String(Math.round(x)), '-y', String(Math.round(y))], { timeout: 8000 });
      if (btn !== 'none') run('ydotool', ['click', '0x' + ({ left: 'c0', right: 'c1', middle: 'c2' }[btn] || 'c0')], { timeout: 8000 });
      return json(200, { ok: true });
    }

    // ---------- kindle endpoints ----------
    if (u.pathname === '/api/discover') {
      const d = await discover();
      if (d.kindleHosts.length) {
        currentHost = d.kindleHosts[0];
        if (!process.env.KINDLE_HOST) {
          try { fs.writeFileSync(HOST_FILE, currentHost); } catch {}
        }
      }
      return json(200, d);
    }

    if (u.pathname === '/api/health') {
      const r = await ssh('echo ok; uname -a; uptime', { timeout: 12000 });
      if (r.code === 0 && r.stdout.includes('ok')) {
        const lines = r.stdout.trim().split('\n');
        return json(200, { ok: true, kindle: lines[1] || 'kindle', uptime: lines[2] || '', host: currentHost });
      }
      return json(503, { ok: false, error: r.stderr || 'kindle unreachable', code: r.code });
    }

    if (u.pathname === '/api/exec') {
      const q = (u.searchParams.get('q') || '').trim();
      if (!q || q.length > 500 || /[;&|`$(){}<>]/.test(q) || !ALLOWED_EXEC.test(q)) {
        return json(400, { error: 'command not allowed (read-only whitelist only)' });
      }
      const r = await ssh(q, { timeout: 20000 });
      return json(200, { code: r.code, stdout: r.stdout.slice(0, 512 * 1024), stderr: r.stderr.slice(0, 64 * 1024) });
    }

    if (u.pathname === '/api/ls') {
      const kp = sanitizeKindlePath(u.searchParams.get('path') || '/');
      if (!kp) return json(400, { error: 'bad path' });
      const cmd = `cd ${JSON.stringify(kp)} 2>/dev/null && for f in .* *; do [ -e "$f" ] || continue; case "$f" in .|..) continue;; esac; if [ -d "$f" ]; then t=d; else t=f; fi; s=$(stat -c %s "$f" 2>/dev/null||echo 0); m=$(stat -c %Y "$f" 2>/dev/null||echo 0); printf '%s\\t%s\\t%s\\t%s\\n' "$t" "$s" "$m" "$f"; done`;
      const r = await ssh(cmd, { timeout: 20000 });
      if (r.code !== 0) return json(502, { error: 'ssh failed: ' + (r.stderr || r.code) });
      const entries = r.stdout.split('\n').filter(Boolean).map(l => {
        const [t, s, m, ...rest] = l.split('\t');
        return { name: rest.join('\t'), dir: t === 'd', size: Number(s) || 0, mtime: Number(m) || 0 };
      }).filter(e => e.name && e.name !== '.' && e.name !== '..');
      return json(200, { path: kp, entries });
    }

    if (u.pathname === '/api/read') {
      const kp = sanitizeKindlePath(u.searchParams.get('path') || '');
      if (!kp) return json(400, { error: 'bad path' });
      const r = await ssh(`head -c 262144 ${JSON.stringify(kp)}`, { timeout: 15000 });
      res.writeHead(r.code === 0 ? 200 : 502, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end(r.code === 0 ? r.stdout : 'error: ' + r.stderr);
    }

    if (u.pathname === '/api/download') {
      const kp = sanitizeKindlePath(u.searchParams.get('path') || '');
      if (!kp) return json(400, { error: 'bad path' });
      const name = path.posix.basename(kp);
      const { bin, pre } = sshArgs(`cat ${JSON.stringify(kp)}`, currentHost);
      const p = spawn(bin, pre, { stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      let started = false;
      p.stderr.on('data', d => { stderr += d; });
      p.stdout.on('data', chunk => {
        if (!started) {
          started = true;
          res.writeHead(200, {
            'content-type': 'application/octet-stream',
            'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
          });
        }
        res.write(chunk);
      });
      p.on('error', e => {
        if (!started && !res.headersSent) return json(502, { error: 'ssh failed: ' + String(e) });
        res.end();
      });
      p.on('close', code => {
        if (!started && !res.headersSent) {
          if (code !== 0) return json(502, { error: 'ssh failed: ' + (stderr.trim() || code) });
          res.writeHead(200, {
            'content-type': 'application/octet-stream',
            'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
          });
        }
        res.end();
      });
      return;
    }

    if (u.pathname === '/api/upload' && req.method === 'POST') {
      const kp = sanitizeKindlePath(u.searchParams.get('path') || '');
      if (!kp) return json(400, { error: 'bad path' });
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks);
      if (body.length > 500 * 1024 * 1024) return json(413, { error: 'too large' });
      const r = await ssh(`cat > ${JSON.stringify(kp)}`, { input: body, timeout: 120000 });
      return json(r.code === 0 ? 200 : 502, { code: r.code, stderr: r.stderr.slice(0, 4096) });
    }

    if (u.pathname === '/api/kindle/install-catalog' && req.method === 'GET') {
      return json(200, { ok: true, items: INSTALL_CATALOG });
    }

    if (u.pathname === '/api/kindle/install' && req.method === 'POST') {
      const rawName = u.searchParams.get('name') || '';
      const dest = u.searchParams.get('dest') || '';
      if (!ALLOWED_INSTALL_DESTS.has(dest)) {
        return json(400, { ok: false, error: 'dest must be strictly "extensions" or "documents"' });
      }
      if (!rawName || rawName.includes('..') || rawName.includes('/') || rawName.includes('\\') || !SAFE_FILENAME_RE.test(rawName)) {
        return json(400, { ok: false, error: 'invalid filename (use alphanumeric, ., _, - only; no paths or ..)' });
      }
      const chunks = [];
      let total = 0;
      for await (const c of req) {
        total += c.length;
        if (total > MAX_INSTALL_SIZE) {
          return json(413, { ok: false, error: `file too large (max ${MAX_INSTALL_SIZE / (1024 * 1024)} MB)` });
        }
        chunks.push(c);
      }
      if (total === 0) return json(400, { ok: false, error: 'empty upload body' });
      const body = Buffer.concat(chunks);
      const destDir = `${KINDLE_ROOT}/${dest}`;
      const targetPath = `${destDir}/${rawName}`;
      const r = await ssh(`mkdir -p ${JSON.stringify(destDir)} && cat > ${JSON.stringify(targetPath)}`, { input: body, timeout: 120000 });
      if (r.code !== 0) {
        if (isKindleOffline(r)) {
          return json(503, { ok: false, error: 'Kindle is offline or unreachable over SSH. Connect it to Wi-Fi/USB and run Discover.', code: r.code });
        }
        return json(502, { ok: false, error: r.stderr.trim().slice(0, 4096) || `ssh failed (${r.code})`, code: r.code });
      }
      return json(200, { ok: true, dest: destDir, name: rawName, path: targetPath, bytes: body.length });
    }

    if (u.pathname === '/api/kindle/telemetry' && req.method === 'GET') {
      const cmd = [
        'echo "BATT=$(lipc-get-prop com.lab126.powerd battLevel 2>/dev/null)"',
        'echo "BR=$(cat /sys/class/backlight/bl/brightness 2>/dev/null)"',
        'echo "BRMAX=$(cat /sys/class/backlight/bl/max_brightness 2>/dev/null)"',
        'echo "UPTIME=$(uptime 2>/dev/null)"',
        'echo "MEM=$(free -m 2>/dev/null | awk \'/^Mem:/{print $2" "$3}\')"',
        'echo "DISK=$(df -h /mnt/us 2>/dev/null | awk \'NR==2{print $2" "$3" "$4}\')"',
        'netstat -tln 2>/dev/null | grep -q ":6789 " && echo "SC=1" || echo "SC=0"'
      ].join('; ');
      const r = await ssh(cmd, { timeout: 10000 });
      if (r.code !== 0 && isKindleOffline(r)) {
        return json(503, { ok: false, error: 'Kindle is offline or unreachable over SSH.', code: r.code });
      }
      const kv = {};
      for (const line of r.stdout.split('\n')) {
        const idx = line.indexOf('=');
        if (idx > 0) kv[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
      }
      const [memTotalRaw, memUsedRaw] = (kv.MEM || '').split(/\s+/);
      const [diskTotal, diskUsed, diskFree] = (kv.DISK || '').split(/\s+/);
      const toNum = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };
      return json(200, {
        ok: true,
        battery: toNum(kv.BATT),
        brightness: toNum(kv.BR),
        maxBrightness: toNum(kv.BRMAX) ?? 24,
        uptime: kv.UPTIME || '',
        memUsedMb: toNum(memUsedRaw),
        memTotalMb: toNum(memTotalRaw),
        diskUsed: diskUsed || null,
        diskTotal: diskTotal || null,
        diskFree: diskFree || null,
        screenControlRunning: kv.SC === '1',
      });
    }

    if (u.pathname === '/api/kindle/brightness' && req.method === 'POST') {
      const raw = u.searchParams.get('value');
      const n = Number(raw);
      if (raw === null || raw === '' || !Number.isFinite(n)) {
        return json(400, { ok: false, error: 'value must be a number (0-100)' });
      }
      const percent = Math.max(0, Math.min(100, Math.round(n)));
      const maxRes = await ssh('cat /sys/class/backlight/bl/max_brightness 2>/dev/null || echo 24', { timeout: 8000 });
      if (maxRes.code !== 0 && isKindleOffline(maxRes)) {
        return json(503, { ok: false, error: 'Kindle is offline or unreachable over SSH.', code: maxRes.code });
      }
      const parsedMax = Number((maxRes.stdout || '').trim());
      const maxBrightness = Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 24;
      const brightness = Math.max(0, Math.min(maxBrightness, Math.round((percent / 100) * maxBrightness)));
      const setCmd = `(echo ${brightness} > /sys/class/backlight/bl/brightness 2>/dev/null) || lipc-set-prop com.lab126.powerd flIntensity ${brightness} 2>/dev/null`;
      const r = await ssh(setCmd, { timeout: 8000 });
      if (r.code !== 0) {
        if (isKindleOffline(r)) {
          return json(503, { ok: false, error: 'Kindle is offline or unreachable over SSH.', code: r.code });
        }
        return json(502, { ok: false, error: r.stderr.trim() || `failed to set brightness (${r.code})` });
      }
      return json(200, { ok: true, brightness, percent });
    }

    if (u.pathname === '/api/kindle/screencontrol/start' && req.method === 'POST') {
      const checkCmd = 'netstat -tln 2>/dev/null | grep -q ":6789 " && echo RUNNING || (nohup sh /mnt/us/documents/screenControl.sh >/tmp/screencontrol.log 2>&1 & echo STARTED)';
      const r = await ssh(checkCmd, { timeout: 10000 });
      if (r.code !== 0 && isKindleOffline(r)) {
        return json(503, { ok: false, error: 'Kindle is offline or unreachable over SSH.', code: r.code });
      }
      const alreadyRunning = (r.stdout || '').includes('RUNNING');
      return json(200, {
        ok: true,
        url: `http://${currentHost}:6789/`,
        alreadyRunning,
      });
    }

    if (u.pathname === '/api/kindle/connected' && req.method === 'GET') {
      const r = run('ip', ['neigh'], { timeout: 5000 });
      if (r.status !== 0) {
        return json(500, { ok: false, error: (r.stderr || 'ip neigh failed').trim(), host: currentHost, arp: [] });
      }
      const arp = (r.stdout || '').split('\n').map(line => line.trim()).filter(Boolean).map(line => {
        const parts = line.split(/\s+/);
        const ip = parts[0] || '';
        const devIdx = parts.indexOf('dev');
        const macIdx = parts.indexOf('lladdr');
        const state = parts[parts.length - 1] || '';
        return {
          ip,
          dev: devIdx >= 0 ? parts[devIdx + 1] || '' : '',
          mac: macIdx >= 0 ? parts[macIdx + 1] || '' : '',
          state,
        };
      });
      return json(200, { ok: true, arp, host: currentHost });
    }

    if (u.pathname === '/api/kindle/app-action' && req.method === 'POST') {
      const id = (u.searchParams.get('id') || '').trim();
      const action = (u.searchParams.get('action') || '').trim().toLowerCase();
      if (!id || !SAFE_APP_ID_RE.test(id)) {
        return json(400, { ok: false, error: 'invalid id (allowed: a-z, A-Z, 0-9, ., _, -)' });
      }
      if (!ALLOWED_APP_ACTIONS.has(action)) {
        return json(400, { ok: false, error: 'action must be backup, update, or downgrade' });
      }
      if (PROTECTED_KINDLE_PATHS.has(id) || PROTECTED_KINDLE_PATHS.has(id.toLowerCase())) {
        if (action === 'downgrade') {
          return json(403, { ok: false, action, id, message: `${id} is a protected system item and cannot be modified or deleted.` });
        }
      }
      const mk = await ssh(`mkdir -p ${JSON.stringify(BACKUP_DIR)}`, { timeout: 10000 });
      if (mk.code !== 0) {
        if (isKindleOffline(mk)) {
          return json(503, { ok: false, action, id, message: 'Kindle is offline or unreachable over SSH.' });
        }
        return json(502, { ok: false, action, id, message: mk.stderr.trim() || `failed to ensure backup dir (${mk.code})` });
      }
      if (action === 'backup') {
        const ts = new Date().toISOString().replace(/[:.]/g, '-');
        const cmd = `if [ -e ${JSON.stringify(`${KINDLE_ROOT}/extensions/${id}`)} ]; then tar -czf ${JSON.stringify(`${BACKUP_DIR}/${id}-${ts}.tar.gz`)} -C ${JSON.stringify(`${KINDLE_ROOT}/extensions`)} ${JSON.stringify(id)} && echo BACKED_UP; elif [ -e ${JSON.stringify(`${KINDLE_ROOT}/documents/${id}`)} ]; then tar -czf ${JSON.stringify(`${BACKUP_DIR}/${id}-${ts}.tar.gz`)} -C ${JSON.stringify(`${KINDLE_ROOT}/documents`)} ${JSON.stringify(id)} && echo BACKED_UP; else echo NOT_FOUND; fi`;
        const br = await ssh(cmd, { timeout: 30000 });
        if (br.code !== 0) {
          return json(502, { ok: false, action, id, message: br.stderr.trim() || `backup failed (${br.code})` });
        }
        const found = (br.stdout || '').includes('BACKED_UP');
        return json(200, {
          ok: found,
          action,
          id,
          message: found ? `Backup saved to ${BACKUP_DIR}/${id}-${ts}.tar.gz` : `No matching app found for "${id}" in extensions or documents; backup directory is ready.`,
        });
      }
      return json(200, {
        ok: true,
        action,
        id,
        message: `${action} prepared for "${id}". Backup directory ensured at ${BACKUP_DIR}. Upload the target package via /api/kindle/install to apply safely without deleting critical system paths.`,
      });
    }

    // static
    let fp = path.join(PUBLIC, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname));
    fp = path.normalize(fp);
    if (!fp.startsWith(PUBLIC) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) fp = path.join(PUBLIC, 'index.html');
    res.writeHead(200, { 'content-type': MIME[path.extname(fp)] || 'application/octet-stream' });
    fs.createReadStream(fp).pipe(res);
  } catch (e) {
    json(500, { error: String(e) });
  }
});

server.listen(PORT, () => {
  console.log(`[kindle-hub bridge] http://localhost:${PORT}`);
  console.log(`[kindle-hub bridge] kindle → ${KINDLE_USER}@${currentHost} (root ${KINDLE_ROOT})`);
  console.log(`[kindle-hub bridge] sshpass: ${HAS_SSHPASS ? 'yes' : 'MISSING — apt install sshpass for password auth'}`);
});

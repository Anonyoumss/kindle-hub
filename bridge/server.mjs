#!/usr/bin/env node
// kindle-hub bridge — exposes the Kindle over its usbnetlite SSH link as a local REST API.
// Zero dependencies. Node >= 18.
//
//   KINDLE_HOST=192.168.15.244 KINDLE_USER=kindle KINDLE_PASS=kindle node bridge/server.mjs
//
// Endpoints (all paths are relative to /mnt/us on the Kindle):
//   GET  /api/health
//   GET  /api/ls?path=/documents
//   GET  /api/download?path=/documents/file.epub
//   POST /api/upload?path=/documents/file.epub   (raw body)
//   GET  /api/exec?q=df -h                       (whitelisted read-only commands)
//   GET  /api/read?path=/alpine.log              (text preview, max 256 KB)
//   /*    static dashboard (../public)

import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.resolve(__dirname, '../public');
const PORT = Number(process.env.PORT || 8787);

const KINDLE_HOST = process.env.KINDLE_HOST || '192.168.15.244';
const KINDLE_USER = process.env.KINDLE_USER || 'kindle';
const KINDLE_PASS = process.env.KINDLE_PASS || '';
const KINDLE_ROOT = '/mnt/us';
const TIMEOUT = Number(process.env.SSH_TIMEOUT || 15000);

const HAS_SSHPASS = spawnSync('which', ['sshpass'], { encoding: 'utf8' }).status === 0;
if (KINDLE_PASS && !HAS_SSHPASS) {
  console.warn('[bridge] sshpass not found — password auth unavailable, trying key auth. `sudo apt install sshpass` enables password login.');
}

function sshArgs(remoteCmd) {
  const args = ['-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null',
    '-o', 'ConnectTimeout=8', '-o', 'BatchMode=yes'];
  // BatchMode disables password prompts; sshpass handles auth when present
  if (KINDLE_PASS && HAS_SSHPASS) {
    return { bin: 'sshpass', pre: ['-p', KINDLE_PASS, 'ssh', ...args, `${KINDLE_USER}@${KINDLE_HOST}`, remoteCmd] };
  }
  return { bin: 'ssh', pre: [...args, `${KINDLE_USER}@${KINDLE_HOST}`, remoteCmd] };
}

function ssh(remoteCmd, { input, timeout = TIMEOUT } = {}) {
  return new Promise((resolve) => {
    const { bin, pre } = sshArgs(remoteCmd);
    const p = spawn(bin, pre, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const to = setTimeout(() => { p.kill('SIGKILL'); resolve({ code: 124, stdout: out, stderr: 'timeout' }); }, timeout);
    p.stdout.on('data', d => { out += d; if (out.length > 32 * 1024 * 1024) p.kill('SIGKILL'); });
    p.stderr.on('data', d => { err += d; });
    p.on('close', code => { clearTimeout(to); resolve({ code, stdout: out, stderr: err }); });
    p.on('error', e => { clearTimeout(to); resolve({ code: 127, stdout: '', stderr: String(e) }); });
    if (input) { p.stdin.write(input); }
    p.stdin.end();
  });
}

const ALLOWED_EXEC = /^(df|du|ls|cat|head|tail|free|ps|top|uptime|uname|cat\/proc\/meminfo|lsusb|date|whoami|hostname|netstat|ifconfig|iwconfig|eips|fsck\.read-only|logread|dmesg|mount|lsblk|blkid|find \.)/;
function sanitizeKindlePath(p) {
  p = '/' + String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
  p = path.posix.normalize(p);
  if (p.includes('..')) return null;
  return KINDLE_ROOT + (p === '/' ? '' : p);
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp' };

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'access-control-control-allow-origin': '*' }); res.end(JSON.stringify(obj)); };
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
  res.setHeader('access-control-allow-headers', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  try {
    if (u.pathname === '/api/health') {
      const r = await ssh('echo ok; uname -a; uptime', { timeout: 12000 });
      if (r.code === 0 && r.stdout.includes('ok')) {
        const lines = r.stdout.trim().split('\n');
        return json(200, { ok: true, kindle: lines[1] || 'kindle', uptime: lines[2] || '', host: KINDLE_HOST });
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
      const { bin, pre } = sshArgs(`cat ${JSON.stringify(kp)}`);
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` });
      const p = spawn(bin, pre);
      p.stdout.pipe(res);
      p.stderr.on('data', () => {});
      p.on('error', () => res.end());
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
  console.log(`[kindle-hub bridge] kindle → ${KINDLE_USER}@${KINDLE_HOST} (root ${KINDLE_ROOT})`);
  console.log(`[kindle-hub bridge] sshpass: ${HAS_SSHPASS ? 'yes' : 'no — install for password auth'}`);
});

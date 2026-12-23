/* Kindle Hub: SPA controller (Material 3 Expressive) */
'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const fmt = n => {
  if (n == null) return '-';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (n >= 100 ? n.toFixed(0) : n.toFixed(1)) + ' ' + u[i];
};
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const ICON_FOLDER = '<span class="fs-ic" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/></svg></span>';
const ICON_FILE = '<span class="fs-ic" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/></svg></span>';

let SNAP = null;
let BRIDGE = localStorage.getItem('kh-bridge') || 'http://localhost:8787';
let LIVE = { online: false, bridgeUp: false, host: '' };

function fmtVer(v) {
  if (!v) return '-';
  return String(v).replace(/^v{2,}/i, 'v');
}

function toast(m, ms = 2400) {
  const t = $('#toast');
  t.textContent = m;
  t.classList.add('show');
  clearTimeout(t._x);
  t._x = setTimeout(() => t.classList.remove('show'), ms);
}
function saveBridge() {
  localStorage.setItem('kh-bridge', BRIDGE);
  syncBridgeInputs();
}
function syncBridgeInputs() {
  ['#bridgeUrlLive', '#setBridge'].forEach(s => {
    const el = $(s);
    if (el) el.value = BRIDGE;
  });
}

/* ---------- router ---------- */
const VIEWS = ['dashboard', 'device', 'storage', 'apps', 'files', 'media', 'cleanup', 'live', 'settings', 'terms', 'privacy'];
const VIEW_META = {
  dashboard: ['Dashboard', 'At a glance'],
  device: ['Device', 'Identity and firmware'],
  storage: ['Storage', 'Capacity and top usage'],
  apps: ['Apps', 'KUAL extensions'],
  files: ['Files', 'Full file index'],
  media: ['Media', 'Covers and artwork'],
  cleanup: ['Cleanup', 'Safe-to-delete candidates'],
  live: ['Live Control', 'Bridge and remote control'],
  settings: ['Settings', 'Preferences'],
  terms: ['Terms of Service', 'Local utility terms'],
  privacy: ['Privacy Policy', 'Local-first data handling']
};

function go(v) {
  if (!VIEWS.includes(v)) v = 'dashboard';
  $$('.nav-item[data-v]').forEach(b => {
    const active = b.dataset.v === v;
    b.classList.toggle('on', active);
    if (active) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $$('.view').forEach(s => s.classList.toggle('on', s.id === 'v-' + v));
  const meta = VIEW_META[v] || VIEW_META.dashboard;
  $('#viewTitle').textContent = meta[0];
  $('#viewSub').textContent = meta[1];
  history.replaceState(null, '', '#' + v);
  if (v === 'live') { renderLive(); refreshLive(); }
  if (v === 'files') ensureFiles();
  if (v === 'settings') {
    $('#setSnapInfo').textContent = SNAP ? SNAP.generatedAt + ' · ' + SNAP.tree.files.length + ' files' : '';
  }
}
$$('.nav-item[data-v]').forEach(b => b.onclick = () => go(b.dataset.v));
window.addEventListener('hashchange', () => go(location.hash.slice(1)));

/* ---------- theme ---------- */
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem('kh-theme', t);
}
function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
}
$('#themeBtn')?.addEventListener('click', toggleTheme);

/* ---------- bridge api ---------- */
async function api(path, opt) {
  const r = await fetch(BRIDGE.replace(/\/$/, '') + path, opt);
  const ct = r.headers.get('content-type') || '';
  if (!r.ok) {
    let data = null;
    try { data = await r.json(); } catch {}
    const err = new Error(data?.error || ('HTTP ' + r.status));
    err.status = r.status;
    err.data = data;
    throw err;
  }
  return ct.includes('json') ? r.json() : r;
}
async function refreshLive() {
  $('#liveDot').className = 'chip warn';
  $('#liveDotTxt').textContent = 'checking...';
  try {
    const h = await api('/api/health');
    LIVE = { online: true, bridgeUp: true, host: h.host };
    $('#liveDot').className = 'chip ok';
    $('#liveDotTxt').textContent = 'bridge online · ' + (h.kindle || 'kindle');
  } catch (e) {
    if (e.status === 503) {
      LIVE = { online: false, bridgeUp: true, host: e.data?.host || '' };
      $('#liveDot').className = 'chip warn';
      $('#liveDotTxt').textContent = 'bridge online · kindle offline';
    } else {
      LIVE = { online: false, bridgeUp: false, host: '' };
      $('#liveDot').className = 'chip bad';
      $('#liveDotTxt').textContent = 'bridge offline';
    }
  }
  renderLiveStatus();
}
function renderLiveStatus() {
  const el = $('#liveStatusBox');
  if (!el) return;
  if (LIVE.online) {
    el.innerHTML = `<span style="color:var(--sys-secondary);font-weight:700">Online:</span> Kindle ${esc(LIVE.host)}`;
  } else if (LIVE.bridgeUp) {
    el.innerHTML = `<span style="color:var(--sys-warn);font-weight:700">Bridge online, Kindle offline:</span> check USB/WiFi connection${LIVE.host ? ` (${esc(LIVE.host)})` : ''}`;
  } else {
    el.innerHTML = `<span style="color:var(--sys-error);font-weight:700">Bridge offline:</span> start <span class="mono">node bridge/server.mjs</span>`;
  }
}

/* ---------- data load ---------- */
async function load() {
  try { SNAP = await (await fetch('snapshot.json')).json(); }
  catch {
    document.body.innerHTML = '<div style="padding:40px"><div class="note danger">Could not load <span class="mono">snapshot.json</span>. Serve this folder over HTTP or use the single-file build.</div></div>';
    return;
  }
  renderAll();
}

function renderAll() {
  const d = SNAP.device, s = SNAP.storage;
  $('#genAt').textContent = 'snapshot ' + new Date(SNAP.generatedAt).toLocaleString();
  $('#devChip').textContent = d.model.split('(')[0].trim();

  /* dashboard */
  const pct = Math.min(100, s.used / s.total * 100);
  $('#dashStorageBar').style.width = pct + '%';
  const barWrap = $('#dashStorageBar').parentElement;
  barWrap.className = 'bar ' + (pct > 95 ? 'bad' : pct > 80 ? 'warn' : '');
  barWrap.setAttribute('aria-valuenow', pct.toFixed(0));
  barWrap.setAttribute('aria-valuemin', '0');
  barWrap.setAttribute('aria-valuemax', '100');
  $('#dashStorageTxt').textContent = `${fmt(s.used)} / ${fmt(s.total)} · ${pct.toFixed(1)}%`;

  const books = SNAP.tree.files.filter(f => /\.(azw3?|epub|mobi|pdf)$/i.test(f[0])).length;
  const topApp = [...SNAP.apps].sort((a, b) => b.size - a.size)[0];
  $('#dashStats').innerHTML = `
    <div class="stat"><b>${SNAP.apps.length}</b><span>KUAL apps</span></div>
    <div class="stat"><b>${books}</b><span>Books and docs</span></div>
    <div class="stat"><b>${fmt(s.total - s.used)}</b><span>Free space</span></div>
    <div class="stat"><b>${fmt(topApp?.size || 0)}</b><span>Largest app</span></div>`;

  $('#dashDevice').innerHTML = `<dl class="kv">
    <dt>Model</dt><dd>${esc(d.model)}</dd>
    <dt>Firmware</dt><dd class="mono">${esc(d.firmware)}</dd>
    <dt>KOReader</dt><dd class="mono">${esc(fmtVer(d.koreader))}</dd>
    <dt>Jailbreak</dt><dd>${esc(d.jailbreak)}</dd>
    <dt>SSH</dt><dd class="mono">${d.ssh.user}@${d.ssh.host}:${d.ssh.port}</dd>
    <dt>ScreenCtrl</dt><dd class="mono">:${d.screenControl.port}</dd></dl>`;

  $('#dashCleanup').innerHTML = SNAP.cleanup.slice(0, 4).map(c =>
    `<div class="appcard" style="margin-bottom:10px"><div style="flex:1;min-width:0"><b class="mono" style="font-size:12.5px">${esc(c.path)}</b><div class="meta">${esc(c.note)}</div></div><span class="badge ${c.risk}">${esc(c.risk)}</span><b class="mono" style="font-size:13px">${fmt(c.size)}</b></div>`).join('');

  const recent = [...SNAP.tree.files].sort((a, b) => b[2] - a[2]).slice(0, 6);
  $('#dashRecent').innerHTML = recent.map(f =>
    `<div class="row between" style="padding:7px 0;border-bottom:1px solid var(--sys-outline-variant)"><span class="mono" style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f[0])}</span><span class="sz mono" style="color:var(--sys-on-surface-variant);font-size:11.5px">${new Date(f[2] * 1000).toLocaleDateString()}</span></div>`).join('');

  /* device view */
  $('#deviceKv').innerHTML = `<dl class="kv">
    <dt>Model</dt><dd>${esc(d.model)}</dd>
    <dt>Firmware</dt><dd class="mono">${esc(d.firmware)}</dd>
    <dt>KOReader</dt><dd class="mono">${esc(fmtVer(d.koreader))}</dd>
    <dt>Jailbreak</dt><dd>${esc(d.jailbreak)}</dd>
    <dt>Launcher</dt><dd>KUAL (${esc(d.kual)})</dd>
    <dt>Network hack</dt><dd class="mono">${esc(d.usbnetlite)}</dd>
    <dt>SSH</dt><dd class="mono">${d.ssh.user}@${d.ssh.host}:${d.ssh.port}</dd>
    <dt>ScreenControl</dt><dd class="mono">http://${d.ssh.host}:${d.screenControl.port}/</dd>
    <dt>Files indexed</dt><dd>${SNAP.tree.files.length.toLocaleString()}</dd>
    <dt>Snapshot</dt><dd>${esc(SNAP.generatedAt)}</dd></dl>`;

  /* storage view */
  const agg = {};
  for (const [p, sz] of SNAP.tree.files) {
    const t = p.includes('/') ? p.split('/')[0] : '(root)';
    agg[t] = (agg[t] || 0) + sz;
  }
  const max = Math.max(...Object.values(agg));
  $('#topUsage').innerHTML = Object.entries(agg).sort((a, b) => b[1] - a[1]).map(([p, z]) =>
    `<tr><td class="mono">${esc(p)}</td><td style="width:40%"><div class="bar" style="height:8px"><i style="width:${(z / max * 100).toFixed(1)}%"></i></div></td><td class="sz">${fmt(z)}</td></tr>`).join('');

  /* apps */
  $('#appGrid').innerHTML = SNAP.apps.map(a =>
    `<div class="appcard">${a.icon ? `<img src="${a.icon}" alt="${esc(a.title)} icon" loading="lazy">` : `<div class="ph" aria-hidden="true">${esc((a.title || '?')[0] || '?')}</div>`}<div style="min-width:0;flex:1"><b>${esc(a.title)}</b><div class="meta mono">${esc(a.id)} · ${fmt(a.size)} · ${esc(a.kind)}</div></div></div>`).join('');
  $('#appCount').textContent = SNAP.apps.length + ' apps';
  $('#appFilter').oninput = e => {
    const q = e.target.value.toLowerCase();
    let visible = 0;
    $$('#appGrid .appcard').forEach((c, i) => {
      const match = (SNAP.apps[i].title + SNAP.apps[i].id).toLowerCase().includes(q);
      c.style.display = match ? '' : 'none';
      if (match) visible++;
    });
    $('#appCount').textContent = visible + ' apps';
  };

  /* files */
  window._files = SNAP.tree.files.map(f => ({ p: f[0], s: f[1], m: f[2] }));
  renderFileRows('');
  $('#fileFilter').oninput = e => renderFileRows(e.target.value.toLowerCase());

  /* media */
  $('#coverGrid').innerHTML = Object.entries(SNAP.covers).map(([k, v]) =>
    `<figure><img src="${v}" alt="${esc(k)}" loading="lazy"><figcaption title="${esc(k)}">${esc(k)}</figcaption></figure>`).join('') || '<div class="empty">No covers found</div>';
  $('#docIconGrid').innerHTML = Object.entries(SNAP.docIcons || {}).map(([k, v]) =>
    `<figure><img src="${v}" alt="${esc(k)}" loading="lazy"><figcaption title="${esc(k)}">${esc(k)}</figcaption></figure>`).join('') || '<div class="empty">No icons found</div>';

  /* cleanup */
  $('#cleanupGrid').innerHTML = SNAP.cleanup.map(c =>
    `<div class="card"><div class="row between"><b class="mono" style="font-size:13px">${esc(c.path)}</b><span class="badge ${c.risk}">${esc(c.risk)}</span></div><div class="meta" style="margin:10px 0">${esc(c.note)}</div><div class="row between"><span class="mono" style="font-weight:700">${fmt(c.size)}</span><button type="button" class="btn btn-outline small" data-copy="${esc(c.path)}">Copy path</button></div></div>`).join('');
  $$('#cleanupGrid [data-copy]').forEach(b => b.onclick = () => {
    navigator.clipboard.writeText(b.dataset.copy);
    toast('Path copied');
  });

  /* settings */
  $('#setBridge').value = BRIDGE;
  const doSaveBridge = () => {
    BRIDGE = $('#setBridge').value.trim() || BRIDGE;
    saveBridge();
    $('#setBridgeStatus').textContent = 'Saved';
    refreshLive();
  };
  $('#setBridgeSave').onclick = doSaveBridge;
  $('#setBridge').onkeydown = e => { if (e.key === 'Enter') doSaveBridge(); };
  $('#setTheme').onclick = toggleTheme;
  $('#setResnap').onclick = () => toast('Re-run: KINDLE_ROOT=/run/media/$USER/Kindle node tools/snapshot.mjs');
}

function renderFileRows(q) {
  const rows = window._files.filter(f => !q || f.p.toLowerCase().includes(q));
  $('#fileRows').innerHTML = rows.slice(0, 800).map(f =>
    `<tr><td class="mono">${esc(f.p)}</td><td class="sz">${fmt(f.s)}</td><td class="sz">${new Date(f.m * 1000).toLocaleDateString()}</td></tr>`).join('');
  $('#fileCount').textContent = rows.length.toLocaleString() + ' files' + (rows.length > 800 ? ' (showing first 800, refine search)' : '');
}
function ensureFiles() { /* rows rendered on load */ }

/* ---------- live view ---------- */
const ACTIONS = [
  ['df -h', 'Disk free'],
  ['du -sh /mnt/us/* 2>/dev/null | sort -rh | head -15', 'Top folders'],
  ['ps aux | head -20', 'Processes'],
  ['cat /proc/meminfo | head -5', 'Memory'],
  ['ls /mnt/us', 'Root listing'],
  ['uptime', 'Uptime']
];

function renderLive() {
  $('#bridgeUrlLive').value = BRIDGE;
  $('#bridgeUrlLive').onchange = () => {
    BRIDGE = $('#bridgeUrlLive').value.trim() || BRIDGE;
    saveBridge();
    refreshLive();
  };
  $('#testBridge').onclick = refreshLive;
  $('#quickActions').innerHTML = ACTIONS.map(([c, l]) =>
    `<button type="button" class="btn btn-tonal small" data-c="${esc(c)}">${esc(l)}</button>`).join('');
  $$('#quickActions button').forEach(b => b.onclick = async () => {
    $('#execOut').textContent = '$ ' + b.dataset.c + '\nRunning...';
    $('#bridgeProg').style.width = '30%';
    try {
      const r = await api('/api/exec?q=' + encodeURIComponent(b.dataset.c));
      $('#execOut').textContent = '$ ' + b.dataset.c + '\n\n' + (r.stdout || '') + (r.stderr ? '\n[stderr]\n' + r.stderr : '');
      $('#bridgeProg').style.width = '100%';
      setTimeout(() => $('#bridgeProg').style.width = '0', 700);
    } catch (e) {
      $('#execOut').textContent = 'Bridge offline: ' + e.message;
      $('#bridgeProg').style.width = '0';
    }
  });
  $('#btnScreenControl').onclick = () => window.open(`http://${LIVE.host || SNAP?.device?.ssh?.host || '192.168.15.244'}:${SNAP?.device?.screenControl?.port || 1000}/`, '_blank');
  $('#btnKoreaderRemote').onclick = () => toast('KOReader: Menu, Network, Remote server (enable on device)');
  $('#discoverBtn').onclick = async () => {
    $('#discoverStatus').textContent = 'Scanning LAN for Kindle SSH...';
    try {
      const d = await api('/api/discover');
      $('#discoverStatus').innerHTML = d.kindleHosts?.length
        ? `<span style="color:var(--sys-secondary);font-weight:700">Found Kindle at ${d.kindleHosts.join(', ')}</span>`
        : `No Kindle SSH found. Port 22 hosts: ${d.sshHosts?.join(', ') || 'none'}`;
      if (d.kindleHosts?.length) refreshLive();
    } catch (e) {
      $('#discoverStatus').textContent = 'Discover failed: ' + e.message;
    }
  };
  $('#telemetryRefresh')?.addEventListener('click', refreshTelemetry);
  $('#connectedRefresh')?.addEventListener('click', refreshConnected);
  $('#btnStartScreenControl')?.addEventListener('click', startScreenControl);
  const bSlider = $('#brightnessSlider');
  if (bSlider) {
    bSlider.oninput = e => { $('#brightnessVal').textContent = e.target.value; };
    bSlider.onchange = async e => {
      const v = Number(e.target.value);
      try {
        await api('/api/kindle/brightness?value=' + encodeURIComponent(v), { method: 'POST' });
        $('#brightnessVal').textContent = String(v);
        toast('Brightness set to ' + v);
      } catch (err) {
        toast('Brightness failed: ' + err.message);
      }
    };
  }
  $$('#livePlaces .fm-place').forEach(btn => {
    btn.onclick = () => liveLs(btn.dataset.path);
  });
  $('#liveRefresh')?.addEventListener('click', () => liveLs(_liveCwd));
  $('#liveViewList')?.addEventListener('click', () => setLiveView('list'));
  $('#liveViewGrid')?.addEventListener('click', () => setLiveView('grid'));
  $('#lapNotifyBtn').onclick = async () => {
    const m = $('#lapNotify').value || 'Kindle Hub';
    const r = await api('/api/laptop/notify?msg=' + encodeURIComponent(m), { method: 'POST' }).catch(e => ({ error: e.message }));
    toast(r.ok ? 'Notification sent' : 'Notify failed');
  };
  $('#lapTypeBtn').onclick = async () => {
    const t = $('#lapType').value;
    if (!t) return;
    $('#lapType').value = '';
    const r = await api('/api/laptop/type?text=' + encodeURIComponent(t), { method: 'POST' }).catch(e => ({ error: e.message }));
    toast(r.ok ? `Typed ${t.length} chars` : 'Type failed: ' + (r.error || ''));
  };
  $('#lapKeyBtn').onclick = async () => {
    const k = $('#lapKey').value.trim();
    if (!k) return;
    const r = await api('/api/laptop/key?key=' + encodeURIComponent(k), { method: 'POST' }).catch(e => ({ error: e.message }));
    toast(r.ok ? 'Key sent' : 'Key failed');
  };
  $('#lapShot').onclick = async () => {
    $('#lapShotInfo').textContent = 'Capturing...';
    try {
      const r = await fetch(BRIDGE.replace(/\/$/, '') + '/api/laptop/screenshot');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const b = await r.blob();
      $('#lapShotView').innerHTML = `<img src="${URL.createObjectURL(b)}" alt="Laptop screenshot" style="max-width:100%;border-radius:var(--shape-sm);border:1px solid var(--sys-outline-variant)">`;
      $('#lapShotInfo').textContent = '';
    } catch (e) {
      $('#lapShotInfo').textContent = 'Screenshot failed: ' + e.message;
    }
  };
  liveLs('/');
  refreshTelemetry();
  refreshConnected();
  refreshAudio();
  loadInstallCatalog();
  $('#audioMuteBtn').onclick = () => {
    const muted = $('#audioMuteBtn').getAttribute('aria-pressed') === 'true';
    sendAudioAction(muted ? 'unmute' : 'mute');
  };
  $('#audioDownBtn').onclick = () => sendAudioAction('down');
  $('#audioUpBtn').onclick = () => sendAudioAction('up');
  $('#audioSlider').onchange = e => sendAudioAction('set', e.target.value);
}

const SVG_VOL_ON = '<svg viewBox="0 0 24 24"><path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>';
const SVG_VOL_MUTE = '<svg viewBox="0 0 24 24"><path d="M11 5L6 9H3v6h3l5 4V5z"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>';

function applyAudioState(data) {
  const pct = typeof data?.volume === 'number' ? Math.max(0, Math.min(100, data.volume)) : 0;
  const muted = Boolean(data?.muted);
  $('#audioPct').textContent = pct + '%';
  $('#audioSlider').value = String(pct);
  $('#audioIcon').innerHTML = muted ? SVG_VOL_MUTE : SVG_VOL_ON;
  $('#audioMuteBtn').textContent = muted ? 'Unmute' : 'Mute';
  $('#audioMuteBtn').setAttribute('aria-pressed', String(muted));
  const st = $('#audioState');
  st.textContent = muted ? 'Muted' : 'Active';
  st.className = 'badge ' + (muted ? 'verify' : 'safe');
}

async function refreshAudio() {
  if (!$('#audioCard')) return;
  try {
    const r = await api('/api/laptop/audio');
    applyAudioState(r);
  } catch {
    $('#audioPct').textContent = '--%';
    const st = $('#audioState');
    st.textContent = 'Offline';
    st.className = 'badge risk';
  }
}

async function sendAudioAction(action, value) {
  const q = value !== undefined
    ? `/api/laptop/audio?action=${encodeURIComponent(action)}&value=${encodeURIComponent(value)}`
    : `/api/laptop/audio?action=${encodeURIComponent(action)}`;
  try {
    const r = await api(q, { method: 'POST' });
    applyAudioState(r);
  } catch (e) {
    toast('Audio control failed: ' + e.message);
  }
}

async function refreshTelemetry() {
  if (!$('#telemetryCard')) return;
  try {
    const t = await api('/api/kindle/telemetry');
    const bat = t.battery ?? t.batteryPct ?? t.batteryLevel;
    $('#telBattery').textContent = bat != null ? `${bat}%` : '--%';
    const bri = t.brightness ?? t.frontlight;
    if (bri != null && $('#brightnessSlider')) {
      $('#brightnessSlider').value = String(bri);
      $('#brightnessVal').textContent = String(bri);
    }
    const mem = typeof t.memory === 'object' && t.memory
      ? `${t.memory.used || ''}${t.memory.total ? ' / ' + t.memory.total : ''}`.trim()
      : (t.memory || '--');
    const disk = typeof t.disk === 'object' && t.disk
      ? `${t.disk.used || ''}${t.disk.total ? ' / ' + t.disk.total : ''}`.trim()
      : (t.disk || '--');
    $('#telMemory').textContent = mem || '--';
    $('#telDisk').textContent = disk || '--';
    const sc = Boolean(t.screenControlRunning ?? t.screenControl?.running ?? (t.screenControl === 'running'));
    const scEl = $('#telScreenCtrl');
    scEl.textContent = sc ? 'Running' : 'Stopped';
    scEl.style.color = sc ? 'var(--sys-secondary)' : 'var(--sys-on-surface-variant)';
  } catch {
    $('#telBattery').textContent = '--%';
    $('#telMemory').textContent = '--';
    $('#telDisk').textContent = '--';
    $('#telScreenCtrl').textContent = 'Offline';
    $('#telScreenCtrl').style.color = 'var(--sys-error)';
  }
}

async function startScreenControl() {
  const msg = $('#screenCtrlMsg');
  const host = LIVE.host || SNAP?.device?.ssh?.host || '192.168.15.244';
  const port = SNAP?.device?.screenControl?.port || 1000;
  if (msg) msg.textContent = 'Starting ScreenControl...';
  try {
    await api('/api/kindle/screencontrol/start', { method: 'POST' });
    if (msg) msg.textContent = 'Running';
    toast('ScreenControl started');
    refreshTelemetry();
    window.open(`http://${host}:${port}/`, '_blank');
  } catch (e) {
    if (msg) msg.textContent = 'Failed: ' + e.message;
    toast('ScreenControl failed: ' + e.message);
  }
}

async function refreshConnected() {
  const el = $('#connectedList');
  if (!el) return;
  try {
    const r = await api('/api/kindle/connected');
    const items = Array.isArray(r) ? r : (r.devices || r.items || []);
    if (!items.length) {
      el.innerHTML = '<div class="empty" style="padding:14px">No connected devices reported.</div>';
      return;
    }
    el.innerHTML = items.map(d => {
      const label = d.name || d.host || d.path || d.id || 'Device';
      const detail = [d.type || d.transport, d.host || d.ip || d.path].filter(Boolean).join(' · ');
      const ok = d.online !== false && d.status !== 'offline';
      return `<div class="conn-row"><div style="min-width:0"><b>${esc(label)}</b>${detail ? `<div class="meta mono" style="margin:0">${esc(detail)}</div>` : ''}</div><span class="badge ${ok ? 'safe' : 'verify'}">${ok ? 'Online' : 'Offline'}</span></div>`;
    }).join('');
  } catch {
    el.innerHTML = '<div class="note warn" style="margin-bottom:0">Connected devices unavailable while bridge is offline.</div>';
  }
}

async function loadInstallCatalog() {
  const el = $('#installCatalog');
  if (!el) return;
  el.innerHTML = '<div class="skel skel-card"></div><div class="skel skel-card"></div>';
  try {
    const r = await api('/api/kindle/install-catalog');
    const items = Array.isArray(r) ? r : (r.items || r.catalog || []);
    if (!items.length) {
      el.innerHTML = '<div class="meta">No catalog packages available.</div>';
      return;
    }
    el.innerHTML = items.map(it => {
      const id = String(it.id || it.name || '');
      return `<div class="install-item" data-app-id="${esc(id)}"><div class="install-item-info"><b>${esc(it.name || it.id)}</b><div class="meta">${esc(it.description || it.desc || '')}${it.dest ? ` · <span class="mono">${esc(it.dest)}</span>` : ''}</div><div class="install-item-status" id="app-st-${esc(id)}"></div></div><div class="install-actions"><button type="button" class="btn btn-outline small" data-app-action="backup" data-id="${esc(id)}">Backup</button><button type="button" class="btn btn-tonal small" data-app-action="update" data-id="${esc(id)}">Update</button><button type="button" class="btn btn-outline small" data-app-action="downgrade" data-id="${esc(id)}">Downgrade</button>${it.url ? `<a class="btn btn-outline small" href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">Download</a>` : ''}</div></div>`;
    }).join('');
    $$('#installCatalog [data-app-action]').forEach(btn => {
      btn.onclick = () => runAppAction(btn.dataset.id, btn.dataset.appAction);
    });
  } catch {
    el.innerHTML = '<div class="note warn" style="margin-bottom:0">Catalog unavailable while bridge is offline. Start <span class="mono">node bridge/server.mjs</span> to load curated apps or upload a local package.</div>';
  }
}

async function runAppAction(id, action) {
  const st = document.getElementById('app-st-' + id);
  if (st) {
    st.className = 'install-item-status';
    st.textContent = `Running ${action}...`;
  }
  try {
    const r = await api(`/api/kindle/app-action?id=${encodeURIComponent(id)}&action=${encodeURIComponent(action)}`, { method: 'POST' });
    const msg = r?.message || r?.status || `${action} complete`;
    if (st) st.textContent = msg;
    toast(`${id}: ${msg}`);
  } catch (e) {
    if (st) {
      st.className = 'install-item-status err';
      st.textContent = `${action} failed: ${e.message}`;
    }
    toast(`${action} failed: ${e.message}`);
  }
}

$('#installFile')?.addEventListener('change', async e => {
  const f = e.target.files[0];
  if (!f) return;
  const dest = $('#installDest')?.value || '/mnt/us/extensions';
  const status = $('#installStatus');
  if (!confirm(`Install "${f.name}" (${fmt(f.size)}) to kindle:${dest}?`)) {
    e.target.value = '';
    return;
  }
  if (status) status.textContent = `Uploading ${f.name} to ${dest}...`;
  try {
    const url = BRIDGE.replace(/\/$/, '') + `/api/kindle/install?name=${encodeURIComponent(f.name)}&dest=${encodeURIComponent(dest)}`;
    const r = await fetch(url, { method: 'POST', body: f });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      toast('Installed ' + f.name);
      if (status) status.textContent = `Installed ${f.name} to ${dest}`;
    } else {
      const msg = j.error || j.stderr || ('HTTP ' + r.status);
      toast('Install failed: ' + msg);
      if (status) status.textContent = 'Install failed: ' + msg;
    }
  } catch (err) {
    toast('Install failed: ' + err.message);
    if (status) status.textContent = 'Install failed: ' + err.message;
  }
  e.target.value = '';
});

let _liveCwd = '/';
let _liveViewMode = 'list';
let _liveEntries = [];

function setLiveView(mode) {
  _liveViewMode = mode === 'grid' ? 'grid' : 'list';
  const listWrap = $('#liveListWrap');
  const grid = $('#liveGrid');
  if (listWrap) listWrap.hidden = _liveViewMode !== 'list';
  if (grid) grid.hidden = _liveViewMode !== 'grid';
  $('#liveViewList')?.setAttribute('aria-pressed', String(_liveViewMode === 'list'));
  $('#liveViewGrid')?.setAttribute('aria-pressed', String(_liveViewMode === 'grid'));
}

function renderLiveBreadcrumbs(p) {
  const bc = $('#liveBreadcrumbs');
  if (!bc) return;
  const clean = (!p || p === '/') ? '' : String(p).replace(/^\/+|\/+$/g, '');
  const parts = clean ? clean.split('/') : [];
  let html = `<button type="button" class="fm-crumb" data-path="/">Root</button>`;
  let acc = '';
  for (const part of parts) {
    acc = acc ? acc + '/' + part : part;
    html += `<span class="fm-crumb-sep" aria-hidden="true">/</span><button type="button" class="fm-crumb" data-path="${esc(acc)}">${esc(part)}</button>`;
  }
  bc.innerHTML = html;
  bc.querySelectorAll('.fm-crumb').forEach(btn => {
    btn.onclick = () => liveLs(btn.dataset.path);
  });
  $$('#livePlaces .fm-place').forEach(btn => {
    const bp = btn.dataset.path;
    btn.classList.toggle('on', bp === p || (bp === '/' && (!p || p === '/')));
  });
}

function renderLiveEntries(p, entries) {
  const norm = (!p || p === '/') ? '' : String(p).replace(/^\/+|\/+$/g, '');
  const parentPath = norm.includes('/') ? norm.split('/').slice(0, -1).join('/') : '/';
  const parentRow = norm
    ? `<tr><td class="mono">${ICON_FOLDER}..</td><td></td><td></td><td><button type="button" class="btn btn-outline small" onclick="liveLs('${esc(parentPath)}')">Open</button></td></tr>`
    : '';
  const listHtml = parentRow + (entries.map(e => {
    const full = norm ? `${norm}/${e.name}` : e.name;
    return `<tr><td class="mono">${e.dir ? ICON_FOLDER : ICON_FILE}${esc(e.name)}</td><td class="sz">${e.dir ? '' : fmt(e.size)}</td><td class="sz">${e.mtime ? new Date(e.mtime * 1000).toLocaleString() : ''}</td><td>${e.dir ? `<button type="button" class="btn btn-outline small" onclick="liveLs('${esc(full)}')">Open</button>` : `<button type="button" class="btn btn-outline small" onclick="liveDl('${esc(full)}','${esc(e.name)}')">Download</button>`}</td></tr>`;
  }).join('') || '<tr><td colspan="4" class="empty">Empty directory</td></tr>');
  $('#liveRows').innerHTML = listHtml;

  const gridEl = $('#liveGrid');
  if (gridEl) {
    const parentCard = norm
      ? `<div class="fm-card"><div class="fm-card-name mono">${ICON_FOLDER}..</div><div class="fm-card-meta">Parent folder</div><button type="button" class="btn btn-outline small" onclick="liveLs('${esc(parentPath)}')">Open</button></div>`
      : '';
    gridEl.innerHTML = parentCard + (entries.map(e => {
      const full = norm ? `${norm}/${e.name}` : e.name;
      return `<div class="fm-card"><div class="fm-card-name mono" title="${esc(e.name)}">${e.dir ? ICON_FOLDER : ICON_FILE}${esc(e.name)}</div><div class="fm-card-meta">${e.dir ? 'Folder' : fmt(e.size)}</div>${e.dir ? `<button type="button" class="btn btn-outline small" onclick="liveLs('${esc(full)}')">Open</button>` : `<button type="button" class="btn btn-outline small" onclick="liveDl('${esc(full)}','${esc(e.name)}')">Download</button>`}</div>`;
    }).join('') || '<div class="empty">Empty directory</div>');
  }
}

window.liveLs = async function (p) {
  _liveCwd = p || '/';
  renderLiveBreadcrumbs(_liveCwd);
  $('#liveRows').innerHTML = '<tr><td colspan="4"><div class="skel skel-row"></div><div class="skel skel-row"></div><div class="skel skel-row"></div></td></tr>';
  const gridEl = $('#liveGrid');
  if (gridEl) gridEl.innerHTML = '<div class="skel skel-card"></div><div class="skel skel-card"></div>';
  try {
    const r = await api('/api/ls?path=' + encodeURIComponent(_liveCwd));
    _liveEntries = r.entries || [];
    renderLiveEntries(_liveCwd, _liveEntries);
  } catch (e) {
    const msg = `${esc(e.message)}: check that the bridge is running and the Kindle is online.`;
    $('#liveRows').innerHTML = `<tr><td colspan="4" class="empty">${msg}</td></tr>`;
    if (gridEl) gridEl.innerHTML = `<div class="empty">${msg}</div>`;
  }
};
window.liveDl = async (f, n) => {
  try {
    const r = await fetch(BRIDGE.replace(/\/$/, '') + '/api/download?path=' + encodeURIComponent(f));
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const b = await r.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = n;
    a.click();
    toast('Downloaded ' + n);
  } catch (e) {
    toast('Download failed: ' + e.message);
  }
};
$('#liveUpload')?.addEventListener('change', async e => {
  const f = e.target.files[0];
  if (!f) return;
  const dest = (_liveCwd === '/' ? '' : _liveCwd) + '/' + f.name;
  if (!confirm(`Upload "${f.name}" (${fmt(f.size)}) to kindle:${dest}?`)) return;
  try {
    const r = await fetch(BRIDGE.replace(/\/$/, '') + '/api/upload?path=' + encodeURIComponent(dest), { method: 'POST', body: f });
    const j = await r.json();
    toast(r.ok ? 'Uploaded ' + f.name : 'Upload failed: ' + (j.error || j.stderr || r.status));
  } catch (err) {
    toast('Upload failed: ' + err.message);
  }
  e.target.value = '';
});

/* nav rail collapse + back-to-top */
$('#railToggle')?.addEventListener('click', () => {
  const expanded = $('#navrail').classList.toggle('expanded');
  $('#railToggle').setAttribute('aria-expanded', String(expanded));
});
$('#fabTop')?.addEventListener('click', () => $('.content').scrollTo({ top: 0, behavior: 'smooth' }));

/* boot */
(function init() {
  const saved = localStorage.getItem('kh-theme');
  if (saved) applyTheme(saved);
  else if (matchMedia('(prefers-color-scheme:dark)').matches) applyTheme('dark');
  $('#setBridge').value = BRIDGE;
  load();
  go(location.hash.slice(1) || 'dashboard');
  refreshLive();
  setInterval(refreshLive, 30000);
})();

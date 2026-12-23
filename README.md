<div align="center">

# Kindle Hub

**A zero-dependency dashboard, offline snapshot viewer, and local SSH bridge for a jailbroken Kindle.**

[![Pages Deploy](https://github.com/Anonyoumss/kindle-hub/actions/workflows/pages.yml/badge.svg)](https://github.com/Anonyoumss/kindle-hub/actions/workflows/pages.yml)
[![Node](https://img.shields.io/badge/Node-%3E%3D%2018-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Dependencies](https://img.shields.io/badge/Dependencies-Zero-blue)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Stars](https://img.shields.io/github/stars/Anonyoumss/kindle-hub?style=flat&logo=github)](https://github.com/Anonyoumss/kindle-hub/stargazers)
[![Last commit](https://img.shields.io/github/last-commit/Anonyoumss/kindle-hub?style=flat&logo=github)](https://github.com/Anonyoumss/kindle-hub/commits/main)

**[Live Dashboard](https://anonyoumss.github.io/kindle-hub/)** · **[Repository](https://github.com/Anonyoumss/kindle-hub)** · **[Report a bug](https://github.com/Anonyoumss/kindle-hub/issues)**

</div>

---

Kindle Hub gives you a fast, Material 3 Expressive dashboard for inspecting a jailbroken Kindle (USB snapshot or live `usbnetlite` SSH), browsing KUAL apps and media covers, reviewing manual cleanup candidates, and running safe read-only diagnostics or laptop control actions from one place.

It ships three ways from one zero-dependency codebase:

| Surface | What it is | Status |
|---|---|---|
| **Web Dashboard** | Static ES-module dashboard hosted on GitHub Pages | [Live on GitHub Pages](https://anonyoumss.github.io/kindle-hub/) |
| **Single-File Offline Build** | Self-contained `dist/kindle-hub.html` with inlined snapshot | Built via `npm run single` |
| **Local SSH Bridge** | Node HTTP proxy (`bridge/server.mjs`) for live Kindle SSH + laptop control | Local on `http://localhost:8787` |

## Contents

- [Features](#features-what-actually-exists-today)
- [Architecture & Tech Stack](#architecture--tech-stack)
- [Local Setup & Usage](#local-setup--usage)
- [Bridge API Endpoints](#bridge-api-endpoints)
- [Safety Guarantees](#safety-guarantees)
- [Honest Limits](#honest-limits)
- [Roadmap](#roadmap)
- [License & Credits](#license--credits)

---

## Features (what actually exists today)

- **Dashboard**: Overview of device status, storage usage, indexed files, KUAL apps, and quick access to every section.
- **Device Info & Firmware Safety Notice**: Displays device metadata and a prominent firmware safety notice for FW `5.18.1` (WinterBreak / Mesquito).
- **Storage Breakdown**: Visual breakdown of space used across Kindle directories from `public/snapshot.json`.
- **KUAL Apps Grid**: Lists installed KUAL extensions and tools in a responsive card grid.
- **File Index with Instant Search**: Client-side search across the full indexed file tree from the Kindle snapshot.
- **Media Cover Gallery**: Browse book and document cover thumbnails extracted during snapshot generation.
- **Cleanup Candidates (manual-only)**: Highlights potential cleanup items with an explicit safe list; nothing is ever deleted automatically.
- **Live Control** (via local bridge):
  - LAN SSH discovery (`/api/discover`) to locate the Kindle on your subnet.
  - Read-only quick actions (`df`, `du`, `ls`, `free`, `uptime`, `uname`, `logread`, `dmesg`, and more).
  - Live file browser, text preview (up to 256 KB), download, and raw upload relative to `/mnt/us`.
  - ScreenControl link for companion viewing.
  - Laptop control endpoints using `ydotool`, `notify-send`, and `gdbus` / `spectacle` / `import` for screenshots.
- **Material 3 Expressive & Accessibility**: Dark and light theme toggle, WCAG AA contrast, keyboard navigation, `prefers-reduced-motion` support, and skeleton loaders.

## Architecture & Tech Stack

- **Frontend**: Vanilla HTML, CSS, and ES modules (`public/index.html`, `public/styles.css`, `public/app.js`).
- **Build & Snapshot Tools**: Plain Node scripts (`tools/snapshot.mjs`, `tools/build-single.mjs`).
- **Bridge**: `bridge/server.mjs` using built-in Node modules (`node:http`, `node:net`, `node:child_process`, `node:fs`, `node:os`, `node:path`).
- **Runtime**: Node >= 18, **zero npm dependencies**.
- **Kindle Transport**: Dropbear SSH over `usbnetlite` (defaults to `kindle@192.168.15.244`, port `22`).
- **Background Service**: Optional systemd user unit at `bridge/kindle-hub-bridge.service`.

## Local Setup & Usage

```bash
git clone https://github.com/Anonyoumss/kindle-hub.git
cd kindle-hub
```

### Regenerate Snapshot

Mount the Kindle over USB and generate `public/snapshot.json`:

```bash
npm run snapshot
```

### Serve Static Dashboard

```bash
npm run serve
# http://localhost:8080
```

### Build Single-File Offline HTML

Inlines the dashboard and snapshot into `dist/kindle-hub.html`:

```bash
npm run single
```

### Run the Local SSH Bridge

With SSH key auth (recommended; defaults to `~/.ssh/kindle_hub` or `KINDLE_KEY`):

```bash
KINDLE_HOST=192.168.15.244 KINDLE_USER=kindle npm run bridge
# http://localhost:8787
```

With optional password auth via `sshpass`:

```bash
KINDLE_HOST=192.168.15.244 KINDLE_USER=kindle KINDLE_PASS=kindle npm run bridge
```

### Optional systemd User Service

```bash
cp bridge/kindle-hub-bridge.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now kindle-hub-bridge.service
```

## Bridge API Endpoints

### Kindle Endpoints

All Kindle file paths are relative to `/mnt/us`.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Check SSH connectivity, kernel (`uname -a`), and uptime |
| `GET` | `/api/discover` | Scan local IPv4 subnets for port 22 and verify Kindle SSH credentials |
| `GET` | `/api/ls?path=/documents` | List directory entries (`name`, `dir`, `size`, `mtime`) |
| `GET` | `/api/read?path=/alpine.log` | Read text preview (max 256 KB) |
| `GET` | `/api/download?path=/documents/file.epub` | Download a file from the Kindle |
| `POST` | `/api/upload?path=/documents/file.epub` | Upload raw request body to the Kindle |
| `GET` | `/api/exec?q=df -h` | Run a whitelisted read-only command |

### Laptop Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/laptop/screenshot` | Capture a PNG screenshot (`gdbus`, `spectacle`, or `import` fallback) |
| `POST` | `/api/laptop/notify?msg=hello` | Send a desktop notification via `notify-send` |
| `POST` | `/api/laptop/type?text=hello` | Type text into the focused window via `ydotool` (max 4000 chars) |
| `POST` | `/api/laptop/key?key=ctrl+c` | Send a key or chord via `ydotool` |
| `POST` | `/api/laptop/mouse?x=100&y=200&btn=left` | Move cursor absolutely and optionally click via `ydotool` |

Static dashboard files from `public/` are served at `/*`.

## Safety Guarantees

- **Read-only command whitelist**: `/api/exec` rejects shell metacharacters (`; & | \` $ ( ) { } < >`) and only permits read-only diagnostic commands (`df`, `du`, `ls`, `cat`, `head`, `tail`, `free`, `ps`, `top`, `uptime`, `uname`, `lsusb`, `date`, `whoami`, `hostname`, `netstat`, `ifconfig`, `iwconfig`, `eips`, `logread`, `dmesg`, `mount`, `lsblk`, `blkid`, `find .`).
- **Path traversal sanitization**: `sanitizeKindlePath` normalizes paths and rejects any `..` segments before anchoring to `/mnt/us`.
- **Manual-only cleanup**: Cleanup candidates are informational only. The dashboard never deletes files on your Kindle.
- **Critical files safe list**: System and jailbreak files are flagged never to delete.
- **Firmware update warning**: Highlights the risk of updating firmware and breaking jailbreak compatibility.

## Honest Limits

- **USB mass storage disables WiFi on the Kindle**: When mounted over USB for snapshot generation, live WiFi/SSH is unavailable until safely ejected.
- **Firmware 5.18.1 vs 5.18.0**: Some community jailbreak tools list official support for `5.18.0` only; verify compatibility before making changes on `5.18.1`.
- **Linux dependencies for laptop control**: `/api/laptop/*` requires `ydotool` (input), `notify-send` (notifications), and a screenshot tool (`gdbus` GNOME Shell Screenshot, `spectacle`, or ImageMagick `import`) on Linux.

## Roadmap

- Syncthing in Alpine Linux chroot
- VNC server in Alpine Linux chroot
- KOReader remote integration
- Bluetooth page-turner support

## License & Credits

- Licensed under the MIT License. See `LICENSE` if present in the repository.
- Built for jailbroken Kindle workflows using `usbnetlite`, Dropbear SSH, KUAL, WinterBreak, and Mesquito.

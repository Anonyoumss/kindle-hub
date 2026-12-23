# AGENTS.md

Context and operational invariants for AI and human agents working on `/home/nothingos/kindle-hub`.

## Project Overview

Kindle Hub is a zero-dependency web dashboard and local Node.js HTTP bridge for a jailbroken Kindle Basic 3rd gen running WinterBreak, KUAL, KOReader, and USBNetLite.

- **Static dashboard (`public/`)**: Can be served from GitHub Pages, `python3 -m http.server`, or bundled into a single offline HTML file (`dist/kindle-hub.html`). Displays device info, storage usage, apps, files, media thumbnails, cleanup suggestions, and a live control panel.
- **Local bridge (`bridge/server.mjs`)**: Zero-dependency Node.js (>= 18) HTTP server on port `8787` that proxies Kindle operations over SSH and exposes laptop-side control endpoints (screenshots, notifications, keyboard/mouse input, and audio control).
- **Tooling (`tools/`)**: Scans a USB-mounted Kindle to emit `public/snapshot.json` and bundles the dashboard into `dist/kindle-hub.html`.

## Repository File Map

| Path | Purpose |
| --- | --- |
| `package.json` | ES module config and npm scripts (`snapshot`, `bridge`, `single`, `serve`). Zero dependencies. |
| `public/index.html` | Dashboard markup with nav rail, topbar, and view sections (`dashboard`, `device`, `storage`, `apps`, `files`, `media`, `cleanup`, `live`, `settings`). |
| `public/styles.css` | Light/dark theme tokens, layout grid, M3 Expressive components, and accessibility styles. |
| `public/app.js` | Client-side SPA logic: snapshot loading, tab navigation, live bridge polling, file browser, audio/input controls. |
| `public/snapshot.json` | Pre-scanned Kindle metadata, apps, base64 thumbnails, cleanup items, and full file tree. |
| `bridge/server.mjs` | Zero-dependency HTTP bridge exposing `/api/*` endpoints for Kindle SSH and laptop control. |
| `bridge/kindle-hub-bridge.service` | Optional systemd user unit for running the bridge automatically on Linux. |
| `tools/snapshot.mjs` | Generates `public/snapshot.json` from a USB-mounted Kindle (`KINDLE_ROOT`). |
| `tools/build-single.mjs` | Inlines `styles.css`, `app.js`, and `snapshot.json` into `dist/kindle-hub.html`. |
| `dist/kindle-hub.html` | Self-contained single-file build for offline/Desktop use. |
| `.github/workflows/pages.yml` | GitHub Actions workflow deploying `public/` to GitHub Pages on push to `main`. |
| `CONTRIBUTING.md` | Contributor setup, code style, safety rules, and verification checklist. |
| `docs/WIKI.md` | Beginner-friendly step-by-step user guide. |
| `docs/ARCHITECTURE.md` | Technical breakdown of snapshot, bundler, SPA, bridge, security, and CI/CD. |

## Critical Safety Invariants

1. **Read-only `/api/exec`**: `bridge/server.mjs` restricts `/api/exec?q=...` to `ALLOWED_EXEC` (read-only inspection commands like `df`, `du`, `ls`, `cat`, `head`, `tail`, `free`, `ps`, `top`, `uptime`, `uname`, `lsusb`, `date`, `whoami`, `hostname`, `netstat`, `ifconfig`, `iwconfig`, `eips`, `logread`, `dmesg`, `mount`, `lsblk`, `blkid`, `find .`) and rejects shell metacharacters (`[;&|\`$(){}<>]`). Do not weaken this whitelist.
2. **FW 5.18.1 warning**: The target Kindle runs firmware 5.18.1 with an active jailbreak. Never write code or instructions that trigger OTA updates, modify system partitions, or wipe jailbreak state.
3. **Never touch protected paths**: Do not delete, overwrite, or automate cleanup of:
   - `jb.sh`
   - `.active_content_sandbox`
   - `mesquito`
   - `system/version.txt`
   - `usbnetlite`
4. **Path sanitization**: Every Kindle file endpoint (`/api/ls`, `/api/read`, `/api/download`, `/api/upload`) must pass user input through `sanitizeKindlePath()`, anchored at `/mnt/us` with `..` rejected.
5. **Preserve `tools/build-single.mjs` markers**: The bundler performs exact string replacements:
   - `<link rel="stylesheet" href="styles.css">`
   - `<script src="app.js"></script>`
   - `SNAP = await (await fetch('snapshot.json')).json()`
   If you rename or reformat any of these lines in `public/index.html` or `public/app.js`, update `tools/build-single.mjs` in the same commit.

## Session Trace Log

Summary of work completed across this session:

- **CORS fix**: Added explicit `access-control-allow-origin: *`, `access-control-allow-methods`, `access-control-allow-headers`, and `OPTIONS` 204 preflight handling in `bridge/server.mjs`.
- **Dynamic host discovery**: Implemented `/api/discover` LAN subnet scanner (TCP port 22 probe + SSH credential check) and `bridge/kindle-host.txt` persistence when `KINDLE_HOST` is not set.
- **Audio control**: Planned/integrated laptop-side audio control backend (`wpctl` / `pactl`) for controlling host volume and mute state from the dashboard/Kindle.
- **One-click app installer**: Added streamlined app installation workflow support in the dashboard UI.
- **M3 Expressive + accessibility UI overhaul**: Updated `public/index.html` and `public/styles.css` with skip links, ARIA landmarks/labels, live regions, skeleton loaders, light/dark themes, and collapsible navigation rail.
- **30 design rules compliance**: Aligned layout, spacing, typography, contrast, touch targets, and feedback states with the design specification.
- **Focus-Plan-style README**: Rewrote `README.md` with clear overview, quickstart, features, and safety notes.
- **Docs and release**: Added `CONTRIBUTING.md`, `AGENTS.md`, `docs/WIKI.md`, and `docs/ARCHITECTURE.md` to document workflows, architecture, and agent invariants.

## Useful Commands

```bash
node --check bridge/server.mjs && node --check tools/snapshot.mjs && node --check tools/build-single.mjs && node --check public/app.js
node tools/build-single.mjs
npm run serve
npm run bridge
KINDLE_ROOT=/run/media/$USER/Kindle npm run snapshot
```

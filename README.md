# Kindle Hub

A dashboard + local bridge for a jailbroken Kindle (Kindle Basic 3, FW 5.18.1, WinterBreak/Mesquito, usbnetlite).

## What's inside

- `public/` — GitHub Pages site: device info, storage map, KUAL app grid, file browser (snapshot), cover gallery, cleanup suggestions, and a **Live Control** tab.
- `public/snapshot.json` — generated inventory of the Kindle (files, sizes, apps, base64 covers).
- `tools/snapshot.mjs` — regenerates the snapshot from the USB-mounted Kindle.
- `tools/build-single.mjs` — builds `dist/kindle-hub.html`, a fully self-contained dashboard (snapshot + covers inlined).
- `bridge/server.mjs` — zero-dependency Node server that proxies SSH/SFTP to the Kindle (usbnetlite, `kindle@192.168.15.244`) and serves the dashboard + live file browser/exec API on `http://localhost:8787`.

## Usage

```bash
# 1. Plug in the Kindle, then refresh the snapshot
KINDLE_ROOT=/run/media/$USER/Kindle node tools/snapshot.mjs

# 2. View the dashboard locally
python3 -m http.server 8080 -d public
# or the single-file build:
node tools/build-single.mjs   # → dist/kindle-hub.html

# 3. Live control (needs the Kindle online — WiFi or USB network gadget)
sudo apt install sshpass     # once, for password auth
KINDLE_HOST=192.168.15.244 KINDLE_PASS=kindle node bridge/server.mjs
# open http://localhost:8787 → Live Control tab
```

## Live features

- **ScreenControl**: run `documents/screenControl.sh` (or KUAL → ScreenControl) on the Kindle, then open `http://<kindle-ip>:1000/` — embedded link in the Live tab.
- **File browse/download/upload**: via bridge `/api/ls`, `/api/download`, `/api/upload`.
- **Safe exec**: whitelisted read-only commands (`df`, `du`, `ps`, `free`, …).

## Deploy

GitHub Pages deploys `public/` automatically on push to `main` (see `.github/workflows/pages.yml`).

## Safety

The bridge only runs read-only commands on the Kindle. Nothing on the device is deleted or modified by this project.

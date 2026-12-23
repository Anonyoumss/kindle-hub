# Kindle Hub Architecture

Technical overview of how Kindle Hub scans, bundles, serves, and bridges a jailbroken Kindle.

## System Overview

```text
USB Mass Storage ──> tools/snapshot.mjs ──> public/snapshot.json
                                                   │
public/{index.html,styles.css,app.js} ─────────────┼──> Static Hosting / GitHub Pages
                                                   │
                                                   └──> tools/build-single.mjs ──> dist/kindle-hub.html

Browser SPA <── HTTP/CORS ──> bridge/server.mjs (:8787)
                                  ├── SSH (sshpass / key) ──> Kindle (/mnt/us)
                                  └── Local tools ──> Desktop (screenshot, notify, ydotool, audio)
```

## 1. Snapshot Generation (`tools/snapshot.mjs`)

- Scans a mounted Kindle filesystem specified by `KINDLE_ROOT` (defaults to `/run/media/nothingos/Kindle`).
- Walks the entire directory tree (skipping `.git` and `node_modules`) and records `[relativePath, sizeBytes, mtimeEpoch]` tuples.
- Reads device metadata from `system/version.txt` and `koreader/git-rev`.
- Discovers apps from:
  - `extensions/` (KUAL extensions, reading `menu.json` titles and base64-encoding top-level or `.sdr/` icons up to 200 KB)
  - `apps/` (system apps such as WinterBreak)
- Base64-encodes book covers from `system/thumbnails/` and document icons from `documents/*.sdr/` (capped at 120 KB each).
- Computes sizes for known cleanup candidates (leftover installer archives, `system/logbackup/`, duplicate `alpine/` directory, store cache, logs).
- Writes the consolidated JSON payload to `public/snapshot.json`.

## 2. Single-File Bundler (`tools/build-single.mjs`)

Produces a self-contained offline build at `dist/kindle-hub.html` with zero external runtime dependencies.

It reads `public/index.html`, `public/styles.css`, `public/app.js`, and `public/snapshot.json`, escapes `</` inside the JSON payload, and performs three exact string replacements:

1. `<link rel="stylesheet" href="styles.css">` -> `<style>...</style>`
2. `<script src="app.js"></script>` -> `<script>...</script>`
3. `SNAP = await (await fetch('snapshot.json')).json()` -> `SNAP = <inlined JSON>`

After writing `dist/kindle-hub.html`, it performs a sanity check verifying the start of the snapshot JSON is present in the output.

## 3. Static SPA Architecture (`public/`)

- **`index.html`**: Semantic shell containing a skip link, collapsible left navigation rail (`nav.navrail`), top status bar (`header.topbar`) with device/bridge/snapshot chips, and 9 view sections (`dashboard`, `device`, `storage`, `apps`, `files`, `media`, `cleanup`, `live`, `settings`).
- **`styles.css`**: CSS custom properties for light and dark themes, responsive grid utilities, progress bars, skeleton loading states, and accessible focus rings.
- **`app.js`**: Vanilla ES module managing client-side state, hash/button view switching, snapshot rendering, search/filtering, and optional calls to the local bridge API.

Because the SPA gracefully falls back to `snapshot.json`, it works fully offline or on GitHub Pages without the bridge running.

## 4. Zero-Dependency HTTP Bridge (`bridge/server.mjs`)

A single Node.js HTTP server using only built-in modules (`node:http`, `node:net`, `node:os`, `node:child_process`, `node:fs`, `node:path`, `node:url`).

- **Port**: `PORT` env var (default `8787`).
- **CORS**: Sets `access-control-allow-origin: *`, `access-control-allow-methods: GET,POST,OPTIONS`, and `access-control-allow-headers: *`. Handles `OPTIONS` preflight with `204`.
- **Static fallback**: Serves `public/` directly with MIME-type mapping and directory-traversal protection (`fp.startsWith(PUBLIC)`), defaulting unknown paths to `index.html`.
- **Host resolution**: Uses `KINDLE_HOST` env var, falling back to `bridge/kindle-host.txt`, and finally `192.168.15.244`.

### API Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Runs `echo ok; uname -a; uptime` over SSH to verify connectivity. |
| `GET` | `/api/discover` | Scans local `/24` IPv4 subnets on TCP port 22, verifies Kindle SSH credentials, and persists the first match to `bridge/kindle-host.txt`. |
| `GET` | `/api/ls?path=/...` | Lists directory entries under `/mnt/us` with type, size, and mtime. |
| `GET` | `/api/read?path=/...` | Returns a text preview (first 256 KB via `head -c 262144`). |
| `GET` | `/api/download?path=/...` | Streams a file from the Kindle as an attachment. |
| `POST` | `/api/upload?path=/...` | Writes raw request body (max 500 MB) to a file on the Kindle. |
| `GET` | `/api/exec?q=...` | Executes a whitelisted read-only command over SSH. |
| `GET` | `/api/laptop/screenshot` | Captures desktop screenshot as PNG. |
| `POST` | `/api/laptop/notify?msg=...` | Sends desktop notification via `notify-send`. |
| `POST` | `/api/laptop/type?text=...` | Types text (up to 4000 chars) via `ydotool`. |
| `POST` | `/api/laptop/key?key=...` | Sends key or chord (up to 4 keys) via `ydotool`. |
| `POST` | `/api/laptop/mouse?x=&y=&btn=` | Moves cursor absolutely and optionally clicks via `ydotool`. |

## 5. SSH Auth Flow

`sshArgs()` constructs SSH invocations with:
- `-o StrictHostKeyChecking=no`
- `-o UserKnownHostsFile=/dev/null`
- `-o ConnectTimeout=8`
- `-o BatchMode=yes`

Auth order:
1. If `~/.ssh/kindle_hub` (or `KINDLE_KEY`) exists, passes `-i <key>`.
2. If `KINDLE_PASS` is set and `sshpass` is installed, wraps the command with `sshpass -p <pass> ssh ...`.
3. Otherwise invokes plain `ssh`.

All SSH calls enforce timeouts (`SSH_TIMEOUT`, default `15000` ms) and output size limits (32 MB buffer cap) to prevent hung child processes.

## 6. Path Sanitization & Read-Only Command Whitelist

- **Path sanitization (`sanitizeKindlePath`)**: Normalizes backslashes to forward slashes, prefixes `/`, runs `path.posix.normalize()`, rejects any path containing `..`, and anchors the result under `/mnt/us`.
- **Read-only whitelist (`ALLOWED_EXEC`)**:
  - Rejects empty commands, commands longer than 500 chars, and any shell metacharacter matching `[;&|\`$(){}<>]`.
  - Allows only commands starting with:
    `df`, `du`, `ls`, `cat`, `head`, `tail`, `free`, `ps`, `top`, `uptime`, `uname`, `lsusb`, `date`, `whoami`, `hostname`, `netstat`, `ifconfig`, `iwconfig`, `eips`, `logread`, `dmesg`, `mount`, `lsblk`, `blkid`, `find .`.
  - Truncates stdout to 512 KB and stderr to 64 KB.

## 7. Laptop Control & Audio Backend

- **Screenshots**: Tries GNOME Shell D-Bus (`gdbus`), then KDE `spectacle`, then ImageMagick `import`. Temporary files in `/tmp` are streamed and immediately unlinked.
- **Notifications**: Calls `notify-send` with message capped at 200 characters.
- **Input**: Calls `ydotool` for typing, key chords, and absolute mouse positioning/clicking.
- **Audio control**: Designed around host Linux audio CLIs (`wpctl` for PipeWire/WirePlumber, falling back to `pactl` for PulseAudio) to inspect and adjust default sink volume and mute state.

## 8. GitHub Pages Deployment (`.github/workflows/pages.yml`)

- Triggers on pushes to `main` and manual `workflow_dispatch`.
- Requests `pages: write` and `id-token: write` permissions.
- Uses a single concurrency group (`pages`) with `cancel-in-progress: true`.
- Checks out the repo, configures Pages, uploads the `public/` directory as the Pages artifact, and deploys via `actions/deploy-pages@v4`.

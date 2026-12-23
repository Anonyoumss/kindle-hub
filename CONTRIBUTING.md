# Contributing to Kindle Hub

Thank you for contributing to Kindle Hub. This project is a zero-dependency dashboard and local SSH bridge for a jailbroken Kindle running USBNetLite.

## Prerequisites

- Node.js 18 or later (no `npm install` is required)
- Python 3 (optional, for serving `public/` statically with `npm run serve`)
- `ssh` and optionally `sshpass` for live bridge testing against a Kindle
- A Linux desktop with `notify-send`, `ydotool`, and `wpctl` or `pactl` if testing laptop-control endpoints

## Code Style & Design Standards

- **Zero dependencies**: Keep the repository free of external npm packages. Use only Node built-in modules (`node:http`, `node:net`, `node:os`, `node:fs`, `node:path`, `node:child_process`, `node:url`).
- **Vanilla ES modules**: All JavaScript uses ES module syntax (`"type": "module"` in `package.json`) with no build step or transpiler.
- **UI & Accessibility**: Follow Material 3 Expressive patterns and Google Accessibility Guidelines:
  - Semantic HTML landmarks, headings, and `aria-*` attributes on interactive controls
  - Visible focus states and keyboard navigation across all views and tabs
  - Skip-to-content link and sufficient color contrast in both light and dark themes
  - Meaningful labels on icon-only buttons, progress bars, and live status indicators
- **Single-file bundler compatibility**: Preserve the exact replacement markers in `public/index.html` and `public/app.js` that `tools/build-single.mjs` relies on:
  - `<link rel="stylesheet" href="styles.css">`
  - `<script src="app.js"></script>`
  - `SNAP = await (await fetch('snapshot.json')).json()`

## Safety Rules for Kindle Commands

When modifying `bridge/server.mjs` or adding Kindle integrations:

1. **Keep `/api/exec` read-only**: Only allow safe inspection commands matching `ALLOWED_EXEC`. Never allow shell metacharacters (`; & | \` $ ( ) { } < >`) or write/destructive commands.
2. **Sanitize all remote paths**: Route every Kindle path through `sanitizeKindlePath()`, which normalizes POSIX paths, rejects `..` traversal, and anchors operations under `/mnt/us`.
3. **Never touch critical jailbreak or system files**: Do not write scripts, cleanup rules, or endpoints that modify or delete `jb.sh`, `.active_content_sandbox`, `mesquito`, `system/version.txt`, or `usbnetlite`.
4. **Never trigger firmware updates**: The target device runs FW 5.18.1 with a jailbreak; avoid anything that touches update partitions or OTA mechanisms.
5. **Bound payloads and timeouts**: Enforce request body limits, stdout truncation, and command timeouts so a stalled SSH session cannot hang the bridge.

## Verification Checklist

Before opening a pull request, run:

```bash
# Syntax checks for Node scripts
node --check bridge/server.mjs
node --check tools/snapshot.mjs
node --check tools/build-single.mjs
node --check public/app.js

# Rebuild the self-contained single-file HTML bundle
node tools/build-single.mjs
```

Confirm that:
- `dist/kindle-hub.html` builds cleanly without warnings about snapshot inlining.
- No new dependencies were added to `package.json`.
- If you changed `public/` files, both the static site (`npm run serve`) and the single-file bundle (`dist/kindle-hub.html`) render properly.
- If you changed `bridge/server.mjs`, `GET /api/health` and CORS headers work as expected.

## Pull Request Guidelines

- Keep PRs focused on a single feature, fix, or documentation update.
- Describe what changed, why it was needed, and how you tested it.
- Note whether you tested against a live Kindle (USBNet or WiFi) or using the static snapshot only.
- Do not commit personal Kindle data, secrets, SSH keys, or large unrequested binary artifacts.
- Use clear, concise commit messages in imperative mood (for example: `Fix CORS headers on /api/health` or `Document USBNet setup in WIKI.md`).

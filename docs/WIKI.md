# Kindle Hub User Guide (Wiki)

A step-by-step guide for setting up and using Kindle Hub with a jailbroken Kindle running USBNetLite.

## 1. Prerequisites

- **Kindle**: Jailbroken Kindle (WinterBreak / Mesquito) with KUAL and USBNetLite installed.
- **Warning**: This project targets firmware `5.18.1`. Do not update your Kindle firmware or delete jailbreak files (`jb.sh`, `.active_content_sandbox`, `mesquito`, `system/version.txt`, `usbnetlite`).
- **Computer**: Linux (recommended for full laptop-control features) with:
  - Node.js 18 or later
  - `ssh` client
  - `sshpass` (recommended if using password auth: `sudo apt install sshpass` or equivalent)
  - Optional for laptop control: `notify-send`, `ydotool`, `gdbus` (GNOME) or `spectacle` (KDE) or `import` (ImageMagick), and `wpctl` or `pactl` for audio control.

## 2. Connecting to the Kindle

You can connect over USB networking (USBNet) or WiFi SSH.

### Option A: USBNet (Default)

1. Plug the Kindle into your computer via USB.
2. On the Kindle, enable USBNet mode (via KUAL or USBNetLite).
3. Your computer should see a USB network interface with the Kindle at `192.168.15.244` on port `22`.
4. Verify SSH access:
   ```bash
   ssh kindle@192.168.15.244
   ```

### Option B: WiFi SSH

1. Connect the Kindle and your computer to the same local network.
2. Make sure SSH is enabled over WiFi in USBNetLite.
3. Find the Kindle's IP address on your router, or let the bridge auto-discover it via `/api/discover` once running.

## 3. Starting the Bridge Server

From the repository root:

```bash
KINDLE_HOST=192.168.15.244 KINDLE_USER=kindle KINDLE_PASS=kindle node bridge/server.mjs
```

Or use the npm script with defaults:

```bash
npm run bridge
```

Open `http://localhost:8787` in your browser.

### Optional: Run as a systemd User Service

1. Edit `bridge/kindle-hub-bridge.service` if your repository path or `KINDLE_HOST` differs.
2. Copy and enable the service:
   ```bash
   mkdir -p ~/.config/systemd/user
   cp bridge/kindle-hub-bridge.service ~/.config/systemd/user/
   systemctl --user daemon-reload
   systemctl --user enable --now kindle-hub-bridge.service
   ```
3. Check status:
   ```bash
   systemctl --user status kindle-hub-bridge.service
   ```

## 4. Using the Dashboard Tabs

The navigation rail on the left switches between views:

- **Dashboard**: Quick overview of storage usage, device identity, and bridge connection status.
- **Device**: Firmware version, jailbreak info, KOReader revision, and SSH/ScreenControl addresses.
- **Storage**: Breakdown of used vs. total storage from the latest snapshot.
- **Apps**: List of installed KUAL extensions (`extensions/`) and system apps (`apps/`), with icons and sizes.
- **Files**: Browse the scanned snapshot tree, or use the live bridge to list, preview, download, and upload files under `/mnt/us`.
- **Media**: View cached book cover thumbnails and document `.sdr` icons.
- **Cleanup**: Review safe-to-verify leftover installers and log files with risk badges (`safe` vs. `verify`).
- **Live**: Real-time bridge controls for running whitelisted read-only Kindle commands, discovering the Kindle on LAN, and controlling the laptop.
- **Settings**: Configure bridge URL and connection preferences.

Use the bottom rail buttons to toggle the **Theme** (light/dark) or **Collapse** the navigation rail.

## 5. Controlling the Kindle Screen (ScreenControl)

Kindle Hub works alongside KUAL's **ScreenControl** web UI:

1. Start ScreenControl from KUAL on your Kindle.
2. Open `http://<kindle-ip>:1000/` in your laptop browser (for example `http://192.168.15.244:1000/` over USBNet).

## 6. Controlling the Laptop from Kindle

When the bridge is running on your laptop, the following HTTP endpoints are available on port `8787`:

- **Screenshot**: `GET /api/laptop/screenshot` returns a PNG capture of your desktop.
- **Notification**: `POST /api/laptop/notify?msg=hello` sends a desktop notification via `notify-send`.
- **Keyboard typing**: `POST /api/laptop/type?text=hello` types text into the focused window via `ydotool`.
- **Key chords**: `POST /api/laptop/key?key=ctrl+c` sends key combinations via `ydotool`.
- **Mouse move/click**: `POST /api/laptop/mouse?x=100&y=200&btn=left` moves the cursor absolutely and clicks (`left`, `right`, `middle`, or `none`).
- **Audio control**: Supported via `wpctl` (PipeWire) or `pactl` (PulseAudio) on the host machine when enabled.

## 7. Installing Apps Safely

1. Verify the extension archive is intended for your Kindle model and firmware (`5.18.1`).
2. Back up any existing files before overwriting an extension under `extensions/`.
3. Upload or copy the extracted extension directory to `/mnt/us/extensions/<AppName>/`.
4. Avoid leaving large `.zip` or `.tar.gz` installer archives on `/mnt/us` once extracted to keep storage free.
5. Refresh KUAL on the Kindle to see the new app.

## 8. Refreshing the Snapshot

When you add books, install apps, or free up space, regenerate the offline snapshot from USB mass-storage:

1. Connect the Kindle in USB mass-storage mode.
2. Run:
   ```bash
   KINDLE_ROOT=/run/media/$USER/Kindle npm run snapshot
   ```
3. Rebuild the single-file offline HTML bundle:
   ```bash
   npm run single
   ```

## 9. Troubleshooting

- **Bridge shows offline / `503 kindle unreachable`**:
  - Confirm USBNetLite SSH is enabled on the Kindle.
  - Check that `KINDLE_HOST` matches the Kindle's current IP, or run a LAN scan via `GET http://localhost:8787/api/discover`.
  - Test SSH directly in a terminal: `ssh kindle@192.168.15.244`.
- **`sshpass: MISSING` warning on startup**:
  - Either install `sshpass` for password auth, or set up key-based SSH auth at `~/.ssh/kindle_hub` (or pass `KINDLE_KEY=/path/to/key`).
- **Laptop input endpoints return 500**:
  - Ensure `ydotool` and its daemon (`ydotoold`) are installed and running with permission to write to `/dev/uinput`.
- **Screenshot returns 503**:
  - Ensure one of `gdbus` (GNOME Shell), `spectacle`, or ImageMagick `import` is available in your desktop session.
- **Snapshot fails to find Kindle files**:
  - Pass the exact mount path with `KINDLE_ROOT=/path/to/Kindle npm run snapshot`.

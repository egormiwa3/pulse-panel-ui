# Pulse Panel UI

> **Unofficial custom frontend mod** derived from the open-source [pingdotgg/t3code](https://github.com/pingdotgg/t3code) web client. This project is independent and is **not** affiliated with, endorsed by, or maintained by T3 Tools, Inc.

![Pulse Panel UI Preview](./docs/preview.png)

A lightweight, web-only right-panel mod that pins **Session & Weekly usage limits**, **multi-provider switcher pills**, **reset timers**, and **live host telemetry (`CPU`, `Memory`, `Disk`)** directly to the top of the right-hand thread details card—while keeping the rest of the stock interface untouched.

## What Changes

- **Pinned to Top & Enabled by Default:** `Usage limits`, `Context window`, and `Machine load` appear immediately right beneath the workspace machine header in the right-hand panel (and remain draggable / toggleable via right-click).
- **Multi-Provider Switcher Pills & Auto-Fallback:** Quickly flip between `Claude`, `Codex`, `AGY`, and other configured providers right inside the card. When chatting in a harness that exposes no OAuth windows of its own, the card automatically falls back to your active signed-in provider quotas instead of disappearing.
- **Consumed (`% used`) Bars with Pacing Tick (`|`):** All gauges (`Session`, `Weekly`, `Context`, `CPU`, `Memory`, `Disk`) fill consistently from `0%` to `100%` consumed, with a vertical pacing tick showing how far the quota window has elapsed and a compact `%` / `←%` mode toggle.
- **Inline Reset Timers:** Displays upcoming `Session` and `Weekly` reset countdowns right below the bars.
- **Zero Daemons or Backend Edits:** Reads live data directly from the stock desktop server (`@t3tools/shared/usageLimits` and `HostResourcesSnapshot`). Only 3 files in `apps/web/src/components/chat/` are touched.

## Quick Build & Load (macOS)

1. Ensure [Vite+](https://viteplus.dev) (`vp`) is installed:
   ```sh
   curl -fsSL https://vite.plus | bash
   ```
2. Build against your installed desktop app version:
   ```sh
   git clone https://github.com/egormiwa3/pulse-panel-ui.git
   cd pulse-panel-ui
   ./scripts/build-custom-frontend.sh
   ```
3. In the desktop app, open **View → Use Custom Frontend…**, choose `~/.t3/custom-frontend/apps/web/dist`, and click **Trust and Use**.
   *(To revert anytime: **View → Restore Bundled Frontend**.)*

When your desktop app updates, re-run `./scripts/build-custom-frontend.sh` to rebase the patch onto the new `v<version>` tag and rebuild.

## Apply with a Coding Agent

```text
Apply Pulse Panel UI to my checkout of github.com/pingdotgg/t3code on a branch from the release tag matching my installed app version:
1. Download https://raw.githubusercontent.com/egormiwa3/pulse-panel-ui/main/patches/pulse-panel-ui.patch and verify its diff (touches only apps/web/src/components/chat/).
2. Apply with `git apply --3way pulse-panel-ui.patch`.
3. Run `vp i`, `vp run --filter @t3tools/web typecheck`, and `cd apps/web && vp build`.
4. Tell me the full path to `apps/web/dist` for View → Use Custom Frontend….
```

- **Tested base tag:** `v0.1.16-nightly.20261211.6042`
- **Patch SHA-256:** `0ec70e3b86fb00b26dfa25b285689afdfdb632ab3a73e53508c413679db9d965`

## License

MIT

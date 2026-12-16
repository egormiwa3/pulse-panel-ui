# Pulse Panel UI

> **Unofficial custom frontend mod** derived from the open-source [pingdotgg/t3code](https://github.com/pingdotgg/t3code) web client. This project is independent and is **not** affiliated with, endorsed by, or maintained by T3 Tools, Inc.

![Pulse Panel UI Preview](./docs/preview.png)

A clean, readable, zero-chip telemetry and quota HUD pinned right beneath the machine header in the right-hand thread details card—paired with sidebar usage rings and smart recent-model ranking.

## What Changes

- **All-Providers Pooled Quota Matrix (1:1 Parity with `/usage`):**
  - Displays every active provider family (`Antigravity`, `Codex`, `Claude`, etc.) simultaneously with full-size readable rows, elapsed-window pacing ticks (`|`), clean tier badges (`Pro`, `Max`, `Plus`), and compact reset timers (`↻ 2h 42m`, `↻ 5d 10h`).
  - Uses `@t3tools/shared/usageLimits` (`displayLimitWindows` + `usageLimitsShowUsed`) so `% left` / `% used` numbers match the `/usage` page to the exact percentage point.
  - Collapses untouched `100% left` (`0% used`) secondary sub-buckets (such as `Claude / GPT` under `Antigravity`) into a single expandable summary row.
- **Cross-Environment Same-Account Deduplication:**
  - Keyless providers (such as `Antigravity`, which omits `email` and `credentialFingerprint`) signed into the same account across multiple linked environments (e.g., local Mac + remote VPS) are automatically matched by their active `resetsAt` window cycle and merged into one entry using the freshest `checkedAt` reading—fixing duplicate `×2` bars in both `/usage` and the right panel.
- **Prompt Cache Hit `%` & Output `tok/s` Under Context:**
  - Displays real prompt-cache hit percentage and rolling 5-call generation speed (`tok/s`) across Claude, Codex, OpenCode, and Antigravity right below the `Context` gauge.
- **Calm System HUD & Live CPU Sparkline:**
  - Shows a rolling 24-sample inline SVG CPU sparkline from the first sample, compute health indicator dot (`CPU` + `Memory`), and realistic free-space disk warning thresholds (`< 18 GiB` warning, `< 8 GiB` critical) using the stock `HostResourcesSnapshot` RPC.
- **Sidebar Usage Rings & Recent Models Picker:**
  - Dual-arc provider quota rings (`top = session`, `bottom = weekly`) in the left sidebar footer and 14-day top-5 **Recent** models at the top of the model picker.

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

## Credits & License

MIT. Incorporates MIT-licensed token stats and recent-model ordering utilities by `@nihar5hah` and sidebar dual-arc usage rings by `@juliobsz`.

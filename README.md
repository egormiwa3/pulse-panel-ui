# Pulse Panel UI

> **Unofficial custom frontend mod** derived from the open-source [pingdotgg/t3code](https://github.com/pingdotgg/t3code) web client. This project is independent and is **not** affiliated with, endorsed by, or maintained by T3 Tools, Inc.

![Pulse Panel UI Preview](./docs/preview.png)

A clean, readable, zero-chip telemetry and quota HUD pinned right beneath the machine header in the right-hand thread details card—paired with sidebar usage rings and smart recent-model ranking.

## What Changes

- **One Aligned Meter Grid Across the Whole Card:**
  - Every row (quotas, context, machine) puts its label and reading on one line and a full-width gauge below, so all bars start and end at the same edge however long the reading is.
  - Healthy fills stay quiet gray; only amber/red rows draw the eye.
- **All-Providers Pooled Quota Matrix (1:1 Parity with `/usage`):**
  - Every active provider family (`Antigravity`, `Codex`, `Claude`, etc.) at once, with elapsed-window pacing ticks (`|`) and clean tier badges (`Pro`, `Max`, `Plus`).
  - Readings say what they measure (`18% left` / `82% used`), following the `/usage` page's `usageLimitsShowUsed` setting to the exact percentage point.
  - A fully spent window reads `Out · back in 3d 10h` on a red-tinted track instead of an empty bar.
  - Reset countdowns sit in the group header when all its windows reset together, and on each row when they differ (e.g. Gemini session vs weekly).
  - Untouched `100% left` sub-buckets (such as `Claude / GPT` under `Antigravity`) collapse into one expandable row.
- **Cross-Environment Same-Account Deduplication:**
  - Keyless providers (such as `Antigravity`, which omits `email` and `credentialFingerprint`) signed into the same account across multiple linked environments (e.g., local Mac + remote VPS) are automatically matched by their active `resetsAt` window cycle and merged into one entry using the freshest `checkedAt` reading—fixing duplicate `×2` bars in both `/usage` and the right panel.
- **Context, Cache Hit `%` & Output `tok/s`:**
  - `Context` reads `83k / 1M · 8%`, followed by the real prompt-cache hit rate and rolling 5-call generation speed across Claude, Codex, OpenCode, and Antigravity.
- **Machine Block:**
  - The CPU row's gauge is a full-width 24-sample trend line; memory reads `19.8 / 32.0 GB · 62%`; disk reads `25 GB free · 95%` and turns amber under 32 GiB free (red under 8 GiB), all from the stock `HostResourcesSnapshot` RPC.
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

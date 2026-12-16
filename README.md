# Pulse Panel UI

> **Unofficial custom frontend mod** derived from the open-source [pingdotgg/t3code](https://github.com/pingdotgg/t3code) web client. This project is independent and is **not** affiliated with, endorsed by, or maintained by T3 Tools, Inc.

![Pulse Panel UI Preview](./docs/preview.png)

A zero-chip, high-density telemetry HUD pinned directly beneath the machine header in the right-hand thread details card:

- **All-Providers Quota Matrix (No Chips):** Every active signed-in and `CLIProxyAPI` hub account is deduplicated, grouped by provider family (`Antigravity`, `Claude`, `Codex`, etc.), and displayed simultaneously with paired **`5h` / `7d`** micro-gauges, elapsed-window pacing ticks (`|`), multi-account fleet summary (`×2 · 43%`), and live reset countdowns (`↻ 3h 23m`).
- **Smart Bucket Splitting:** Multi-bucket quotas such as `Antigravity` (`Gemini` vs `Claude / GPT`) split into clean sub-rows without label truncation.
- **Session & Context Telemetry:** Displays context `%` + token budget (`22% · 216k / 1m`), auto-compaction tick, prompt **Cache Hit `%`**, throughput (**`tok/s`**), output/reasoning token counts, tool calls, and turn cost when reported.
- **Live System HUD & CPU Sparkline:** Streams real-time **CPU** (with a rolling 24-sample inline SVG sparkline & core count), **Memory**, and **Disk** gauges with smart warning/critical thresholds, remaining free disk space alerts, and heaviest active agent processes—using the stock server's built-in `HostResourcesSnapshot` RPC (zero external daemons).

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

## License

MIT

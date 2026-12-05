# Devin Model Picker

**English** | [简体中文](./README.zh-CN.md)

Bring OpenAI- and Anthropic-compatible **BYOK** models into **Devin Desktop**, pick models from a fast **visual card grid**, and freely pair **Lead + Sidekick** models in **Fusion** mode.

![Devin Model Picker Card Grid (Dark Theme)](./docs/images/picker-single-dark.png)

## Features

- **Visual card grid** — Searchable light/dark grid with inline reasoning effort pills (`Off` / `Min` / `L` / `M` / `H` / `xH` / `Max`), variant toggles (`Fast`, `1M`), and Devin native pricing badges.
- **Built-in BYOK provider manager** — Add a Base URL and API key directly in the **供应商** (Providers) tab; auto-detects OpenAI Chat, OpenAI Responses, or Anthropic format and enriches metadata from `models.dev`.
- **Custom Fusion pairing** — Mix any native Devin model or BYOK model across **Lead (`主模型`)** and **Sidekick (`辅助模型`)** slots, with official-pair indicators.
- **Grid customization** — 3-zone drag-and-drop reorder/swap, favorites (`★`), custom aliases, one-click model ID copy, and `Alt + Click` or **经典选择器** fallback to Devin's native dropdown.
- **Local-first & auto-updated** — Routes BYOK requests through a local loopback proxy (`127.0.0.1:39852`) so keys stay on disk, and checks GitHub Releases every 6 hours for verified `.vsix` updates.

## Installation

1. Download the latest `.vsix` from [GitHub Releases](https://github.com/klarkxy/devin-model-picker/releases/latest).
2. In **Devin Desktop**, open **Extensions** (`Ctrl+Shift+X` / `Cmd+Shift+X`) → `...` → **Install from VSIX…**.
3. Reload the window when prompted so the card picker script takes effect.

> The extension injects a single `<script>` tag into `workbench.html` and updates `product.json` checksums. It auto-reapplies after Devin upgrades and removes all changes cleanly when disabled or uninstalled.

## Usage

### Single-Model Picker & Organization

Click the composer model button to open the card grid. Type immediately to filter (`Esc` clears/closes, `Enter` picks the top match), click effort pills or toggles directly on a card, or click the top-right provider pill to switch between Devin and BYOK providers for the same model family.

![Single-Model Picker Light Theme & Provider Dropdown](./docs/images/picker-single-light.png)

Right-click any card to pin favorites (`收藏`), set an alias (`重命名`), copy the active variant UID (`复制模型 ID`), or jump to provider settings (`管理供应商…`). Drag onto a card's left/right edge to insert, or center to swap.

![Card Context Menu](./docs/images/picker-context-menu.png)

### BYOK Providers

Open the **供应商** tab and click **`+ 添加供应商`** to enter your API URL and key. Toggle models individually or in bulk, override the detected API format (`Responses` / `Chat` / `Anthropic`), or select **Devin** to hide unused built-in models.

![Providers Tab](./docs/images/picker-providers.png)

### Fusion Pairing

Open the **Fusion** tab, pick **主模型** (Lead) and **辅助模型** (Sidekick) from unified cards, and click **`使用此组合`**. Newly enabled BYOK models are immediately available in new sessions (open CLI sessions refresh after ~60s).

![Fusion Lead + Sidekick Pairing](./docs/images/picker-fusion.png)

## Commands

| Command | Description |
|---|---|
| `Model Picker：设置` | Open the full settings panel (also available from the status bar) |
| `Model Picker：检查更新` | Check GitHub Releases for a newer `.vsix` |
| `Model Picker：重新注入选择器` | Re-apply the `workbench.html` card picker injection |
| `Model Picker：停用并恢复` | Stop proxy hooks, restore saved `devin.acp.agentEnv` receipt, and remove injection |

## Development & Testing

Requires Node.js with built-in `node:test` (zero runtime dependencies, no build step):

```bash
npm test          # Run unit and invariant tests
npm run package   # Build devin-model-picker-<version>.vsix
```

## License

[MIT](./LICENSE) · [Third-party notices](./THIRD_PARTY_NOTICES.md)

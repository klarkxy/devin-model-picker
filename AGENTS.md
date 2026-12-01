# Devin Model Picker

Plain CommonJS `.cjs` VS Code extension. No build step, no npm dependencies.

## Commands

```bash
npm test          # node --test test/*.test.cjs
npm run package   # node scripts/package.cjs → devin-model-picker-<version>.vsix
```

## Layout

- `src/extension.cjs` — activation: backend, LS/host-catalog injections, agentEnv receipt, commands
- `src/runtime/` — spawned backend (`backend.cjs`, port 39852), `bridge.cjs`, `ls-injection.cjs`, `acp-injection.cjs`, `host-catalog.cjs`, `native-models.cjs`, `picker-refresh.cjs`, `backend-env.cjs`
- `src/protocol/` — wire/chat/responses/anthropic codecs
- `src/catalog.cjs` — BYOK routes + `fusion-dmp-a`/`fusion-dmp-b` slots, `resolveAssignment`, `collectNativeModels`, `discoverOfficialRoles`
- `src/byok-ops.cjs` — shared BYOK provider CRUD, endpoint format probing, discovery merge, and bulk enable/disable ops
- `src/models-dev.cjs` — models.dev index/cache/merge (extension host side)
- `src/picker-api.cjs` — `/picker/state`, `/picker/fusion`, `/picker/providers*`, `/picker/models/*` (Origin `vscode-file://vscode-app` only)
- `src/inject.cjs` — workbench.html script injection + product.json checksums
- `src/settings.cjs` — settings webview (vanilla JS, strict CSP)
- `src/update.cjs` — GitHub Releases self-update check, SHA-256 + VSIX manifest verification, in-place install
- `src/lifecycle/` — owned-settings receipt restore + `vscode:uninstall` hook
- `media/picker.js` — injected renderer card picker (Single-Model / Fusion / Providers tabs, drag-and-drop, favorites, aliases, classic picker toggle)
- `README.md`, `README.zh-CN.md`, `docs/images/` — bilingual user documentation and Playwright-captured screenshots (`dev/capture-docs.py`)

## Invariants

- BYOK uids `dmp-*`, fusion uids `fusion-dmp-a|b`; secrets never appear in catalog or `/picker/*` responses; `/picker/providers` returns baseUrl without userinfo/query
- Backend re-reads `config.json` and rebuilds the catalog on every request
- Injection only ever touches our own tag/file; never modify the real Devin install in tests

## Releasing a VSIX for testing

Bump `version` in package.json before every VSIX handed to the user: reinstalling the same version does not overwrite the installed extension files.

## Debugging notes

- The CLI's live ACP config options (incl. the `model` select list) are persisted per session in `%APPDATA%/devin/User/acp-messages/<uuid>.db` (`meta` key `info`); the uuid is in `state.vscdb` key `windsurf.acp.messageStore.session.acp/devin-cli/<session>`. A uid missing from that list makes the renderer silently fall back to the default model.
- The CLI drops router entries whose `modelInfo.harnessUids` is only `['fusion']`; fusion slot entries must carry `['fusion', <lead harness...>]`.
- CLI logs: `%APPDATA%/devin/cli/logs`; backend log: `<globalStorage>/klarkxy.devin-model-picker/runtime.log` (an `assignment` event means our AssignModel resolved a fusion slot).

Releases are automated by `.github/workflows/release.yml`: every push/PR runs tests and uploads the VSIX artifact. Every push to `main` releases all PRs merged since the last `v*` tag reachable from main; their notes are each PR's `## Release notes` section, falling back to `- <title> (#n)`, joined with blank lines. If the current package version is already tagged, CI patch-bumps it in a `Release v<x>` commit pushed to `main`; otherwise the PR's own untagged version is used as-is (use this for manual minor/major bumps). The release atomically creates its tag at the target commit (`gh release create --target`). If a bump push loses a race with a newer main, the run exits without releasing and the next queued run covers those PRs. Pull `main` after a release because a bump commit may have been pushed. Manually pushing an annotated `v<version>` tag still publishes that tag with the tag message as notes.

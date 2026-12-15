# AGENTS.md

Commands and packaging live in `package.json`; zero-dependency, legal-notice, README image-link, and `dmp-`/`fusion-dmp-` UID invariants are enforced by `test/repo-invariants.test.cjs` (`npm test`). Keep only irreducible judgment calls here:

- **Devin CLI debugging**: When debugging BYOK/Fusion routing, inspect `devin.acp.agentEnv` and the local loopback proxy (`127.0.0.1:39852`) rather than modifying Devin's bundled binary.
- **VSIX release hygiene**: Always fill `## Release notes` in the PR body (`.github/workflows/release.yml` parses it on merge) and hand-verify `.vsix` install/reload/uninstall in Devin Desktop for any `workbench.html` injection change.

## Debugging notes

- On Devin 3.17.20 `%APPDATA%/devin/User/acp-messages/` no longer exists (session data appears to live in the renderer IndexedDB under `%APPDATA%/devin/IndexedDB/vscode-file_vscode-app_0.indexeddb.leveldb`).
- Devin's `devin-desktop-shadow-dom` launch flag (state.vscdb `devin.unleash.launchFlags`) mounts the webapp host, including the model trigger and its menu portal, in an open shadow root; picker.js must query/observe tracked shadow roots and use `composedPath()` for event targets. Verify with `python dev/verify-shadow.py`.

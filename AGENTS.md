# AGENTS.md

Commands and packaging live in `package.json`; zero-dependency, legal-notice, README image-link, and `dmp-`/`fusion-dmp-` UID invariants are enforced by `test/repo-invariants.test.cjs` (`npm test`). Keep only irreducible judgment calls here:

- **Devin CLI debugging**: When debugging BYOK/Fusion routing, inspect `devin.acp.agentEnv` and the local loopback proxy (`127.0.0.1:39852`) rather than modifying Devin's bundled binary.
- **VSIX release hygiene**: Always fill `## Release notes` in the PR body (`.github/workflows/release.yml` parses it on merge) and hand-verify `.vsix` install/reload/uninstall in Devin Desktop for any `workbench.html` injection change.

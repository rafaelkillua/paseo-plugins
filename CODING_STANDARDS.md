# Coding standards

Biome (`npm run check`) enforces format and lint. This file lists only what a tool cannot check.

## Language

Code, comments, UI strings, docs and commit messages are in English. Use the terms of [GLOSSARY.md](GLOSSARY.md).

## Tests

- Write the test first at the seam: the exported server handlers.
- Mock only at ports (`execCommand`, the Paseo SDK). Do not mock internal modules.
- Do not weaken or delete a test to make it pass.
- For a bug, use the `diagnosing-bugs` skill and add a failing test before the fix.

## Plugins

- Each folder in `plugins/` is self-contained: its own `package.json`, `package-lock.json`, `typecheck` and `test` scripts. Paseo installs it with npm from that folder.
- `client/` imports no Node or server code, and uses React Native components, never DOM APIs.
- `server/` imports no client code. `shared/` holds the zod RPC contracts.

## Dependencies

Add a dependency only when the platform and the current dependencies cannot do the job.

## Commits and pull requests

Use Conventional Commits, with `Refs #<issue>`. Write the PR body with the `pr` skill, with `Closes #<issue>`. After the push, watch CI with `gh pr checks --watch`.

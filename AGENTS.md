# AGENTS.md

Plugins for Paseo. This repository is public: never commit secrets, private repository names, hostnames, IP addresses or personal paths.

## Start

Work from an issue or a request of the owner. Branch name: `<issue#>-<slug>`.

## Where to look

- [GLOSSARY.md](GLOSSARY.md): domain terms.
- [docs/adr/](docs/adr/): decisions.
- [CODING_STANDARDS.md](CODING_STANDARDS.md): read before you write code.
- [docs/agents/](docs/agents/): agent conventions.
- Plugin API and rules: <https://paseo.sh/docs> (plugins). The `paseo-plugin` skill shipped with Paseo is not vendored here; use your installed copy.

## Commands

- `npm run setup`: clean install at the root and in each plugin.
- `npm run verify` (or `npm run verify:quiet`): lint, typecheck, tests, link check.

## Guardrails

- Run `verify` before a push. Never use `--no-verify`.
- Changes reach `main` through a pull request. The owner merges; agents never merge.
- Plugins stay read-only unless an ADR says otherwise.

## Agent skills

Skills are vendored in `.agents/skills/` (`.claude/skills` links to it). Update them with `npx skills@latest update`.

- Issue tracker: [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md).
- Triage labels: [docs/agents/triage-labels.md](docs/agents/triage-labels.md).
- Domain docs: [docs/agents/domain.md](docs/agents/domain.md).

## Subagents

Before you delegate, read [docs/agents/models.md](docs/agents/models.md).

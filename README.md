# paseo-plugins

Plugins for [Paseo](https://paseo.sh).

| Plugin                                           | What it does                                                                             |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| [github-panel](plugins/github-panel/OVERVIEW.md) | Open pull requests, issues and CI status of the repository of each workspace. Read-only. |

## github-panel

A simple, read-only GitHub view per workspace, shown as a tab titled "Github Issues, PRs and CI" or in the Explorer. Other plugins in the registry are cross-repository dashboards with write actions and automation. This one only shows the repository you are working in and never changes it.

### Requirements

- Paseo 0.22.4 or newer.
- The [GitHub CLI](https://cli.github.com) (`gh`), installed and authenticated on the machine that runs the Paseo daemon.

### Install

```sh
paseo plugin add git:rafaelkillua/paseo-plugins:plugins/github-panel
```

Paseo plugins are trusted code: they run without a sandbox on the daemon machine. Read the source before you install one.

## Development

Requires Node.js 22.12 or newer.

```sh
npm run setup    # npm ci at the root and in each plugin
npm run verify   # lint, typecheck, tests, link check
```

To try a local change, install the folder: `paseo plugin add ./plugins/github-panel`.

## License

[MIT](LICENSE). Vendored agent skills: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

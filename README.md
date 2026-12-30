# paseo-plugins

Plugins for [Paseo](https://paseo.sh).

| Plugin                                           | What it does                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------------ |
| [github-panel](plugins/github-panel/OVERVIEW.md) | Open pull requests, issues and CI status for each workspace's repository. Read-only. |
| [vercel-usage](plugins/vercel-usage/OVERVIEW.md) | Vercel AI Gateway Token Pass limits and credits in Paseo Usage.                      |

![GitHub panel showing pull requests and issues](plugins/github-panel/assets/panel.png)

<details>
<summary>More screenshots: CI, pull request and issue</summary>

![CI dialog with workflow runs and jobs](plugins/github-panel/assets/ci.png)

![Pull request dialog with its description](plugins/github-panel/assets/pull-request.png)

![Issue dialog with its description](plugins/github-panel/assets/issue.png)

</details>

## github-panel

It opens as a workspace tab or in the Explorer, titled "Github Issues, PRs and CI".

### Requirements

- Paseo 0.22.4 or newer.
- The [GitHub CLI](https://cli.github.com) (`gh`), installed and authenticated on the machine that runs the Paseo daemon.

### Install

```sh
paseo plugin add git:rafaelkillua/paseo-plugins:plugins/github-panel
```

Paseo plugins are trusted code: they run without a sandbox on the daemon machine. Read the source before you install one.

## Development

Requires Node.js 22.22.2 or newer in the 22 line, or 24.15.0 or newer (`^22.22.2 || >=24.15.0`).

```sh
npm run setup    # npm ci at the root and in each plugin
npm run verify   # lint, typecheck, tests, link check
```

`npm ci` sets `core.hooksPath` to `.githooks`, which rejects pushes to `main`. It does so only when this folder is the root of its Git work tree and no `core.hooksPath` is set already.

To try a local change, install the folder: `paseo plugin add ./plugins/github-panel`.

## License

[MIT](LICENSE). Vendored agent skills: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

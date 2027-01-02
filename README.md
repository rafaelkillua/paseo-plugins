# paseo-plugins

Plugins for [Paseo](https://paseo.sh).

| Plugin                                           | What it does                                                                                                                                                                                               |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [github-panel](plugins/github-panel/OVERVIEW.md) | Pull requests and issues (with filters) and CI status for each workspace's repository, view pull request commits and diffs, change labels, post, edit or delete comments on them, and merge pull requests. |
| [vercel-usage](plugins/vercel-usage/OVERVIEW.md) | Vercel AI Gateway Token Pass limits and credits in Paseo Usage.                                                                                                                                            |

## github-panel

It opens as a workspace tab or in the Explorer, titled "Github Issues, PRs and CI".

![GitHub panel showing pull requests and issues](plugins/github-panel/assets/panel.png)

<details>
<summary>More screenshots: CI, pull request and issue</summary>

![CI dialog with workflow runs and jobs](plugins/github-panel/assets/ci.png)

![Pull request dialog with its description](plugins/github-panel/assets/pull-request.png)

![Issue dialog with its description](plugins/github-panel/assets/issue.png)

</details>

### Requirements

- Paseo 0.22.4 or newer.
- The [GitHub CLI](https://cli.github.com) (`gh`), installed and authenticated on the machine that runs the Paseo daemon. Changing labels or posting, editing or deleting comments requires a token with write permission on issues and pull requests; merging also requires write permission on contents.

### Install

```sh
paseo plugin add git:rafaelkillua/paseo-plugins:plugins/github-panel
```

Paseo plugins are trusted code: they run without a sandbox on the daemon machine. Read the source before you install one.

## vercel-usage

Adds a Vercel AI Gateway card to Paseo Usage, with the Token Pass 5-hour window and monthly allowance, what is left of the pass, and the team credit balance. It runs no model, so it uses no tokens. [More details](plugins/vercel-usage/OVERVIEW.md).

![Vercel AI Gateway card in Paseo Usage, with the app set to Portuguese](plugins/vercel-usage/assets/usage.png)

### Requirements

- Paseo 0.22.4 or newer.
- An AI Gateway key on the daemon machine: Pi's login, or `AI_GATEWAY_API_KEY`.

### Install

```sh
paseo plugin add git:rafaelkillua/paseo-plugins:plugins/vercel-usage
```

Paseo plugins are trusted code: they run without a sandbox on the daemon machine. Read the source before you install one.

## Development

Requires Node.js 22.22.2 or newer in the 22 line, or 24.15.0 or newer (`^22.22.2 || >=24.15.0`).

```sh
npm run setup    # npm ci at the root and in each plugin
npm run verify   # lint, typecheck, tests, link check
```

`npm ci` sets `core.hooksPath` to `.githooks`, which rejects pushes to `main`. It does so only when this folder is the root of its Git work tree and no `core.hooksPath` is set already.

To try a local change, install the folder: `paseo plugin add ./plugins/<name>`.

## License

[MIT](LICENSE). Vendored agent skills: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

# GitHub Panel

A read-only view of the GitHub repository behind each workspace: open pull requests, open issues and CI status. It opens as a workspace tab or in the Explorer, with the title "Github Issues, PRs and CI".

## What it does

- Lists open pull requests and issues, 10 per page, with author, labels and last update.
- Shows the CI state of each pull request, then the workflow runs and jobs with duration and current step.
- Shows the description of a pull request or issue, with a link to open it on GitHub.

## Setup

The daemon machine needs Paseo 0.22.4 or newer and the GitHub CLI (`gh`), authenticated. The workspace directory must be a GitHub repository that `gh` can read.

## What it runs

- `gh` on the daemon machine, inside the directory of the workspace, which the server resolves itself from the workspace id. It ignores `GH_REPO`.
- Read commands only: `repo view`, `pr list`, `pr view`, `issue list`, `issue view`, `run list`, `run view`.
- An automatic refresh of the CI dialog every 30 seconds while it is open.
- Nothing is stored on disk.

## Limits

- The pull request and issue lists stop at 200 open items each. The section count then shows the real total and how many are loaded.
- Long descriptions are truncated.
- CI state counts only runs of the head commit. The list reads the 200 most recent runs of the repository, so an older pull request can show no CI badge.
- The CI dialog reads up to 100 runs of the commit and shows 8 workflows, with 25 jobs each.
- Lists are cached in memory for 30 seconds, for at most 50 directories. Descriptions and CI details are not cached on the server.

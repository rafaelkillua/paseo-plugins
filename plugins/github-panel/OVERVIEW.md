# GitHub Panel

A simple, read-only view of the GitHub repository behind each workspace: open pull requests, open issues and CI status. It opens as a workspace tab or in the Explorer, with the title "Github Issues, PRs and CI".

## What makes it different

Each panel shows only the repository of its workspace, and it cannot change anything on GitHub. It is not a cross-repository dashboard and has no write actions or automation.

## What it does

- Lists open pull requests and issues, 10 per page, with author, labels and last update.
- Shows the CI state of each pull request, then the workflow runs and jobs with duration and current step.
- Shows the description of a pull request or issue, with a link to open it on GitHub.

## Setup

The daemon machine needs Paseo 0.22.4 or newer and the GitHub CLI (`gh`), authenticated. The workspace directory must be a GitHub repository that `gh` can read.

## Data and limits

The plugin runs `gh` on the daemon machine inside the workspace directory. It only runs read commands (`repo view`, `pr list`, `pr view`, `issue list`, `issue view`, `run list`, `run view`) and stores no data on disk. Results are cached in memory for 30 seconds. Lists stop at 200 open items and 200 recent workflow runs, and long descriptions are truncated.

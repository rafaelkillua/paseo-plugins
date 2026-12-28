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

The plugin runs `gh` on the daemon machine inside the directory of the workspace, which the server resolves itself from the workspace id. It ignores `GH_REPO`. It only runs read commands (`repo view`, `pr list`, `pr view`, `issue list`, `issue view`, `run list`, `run view`) and stores no data on disk. Results are cached in memory for 30 seconds. The pull request and issue lists stop at 200 open items each (the section count then shows the real total and how many are loaded), and long descriptions are truncated. CI state counts only runs of the head commit: the list reads the 200 most recent runs of the repository (an older pull request can show no CI badge), and the CI dialog reads up to 100 runs of the commit and shows 8 workflows. The cache holds at most 50 directories.

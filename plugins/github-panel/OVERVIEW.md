# GitHub Panel

A view of the GitHub repository behind each workspace: open pull requests, open issues, CI status and comments. It opens as a workspace tab or in the Explorer, with the title "Github Issues, PRs and CI".

## What it does

- Lists open pull requests and issues, 10 per page, with author, labels and last update.
- Shows the CI state of each pull request, then the workflow runs and jobs with duration and current step.
- Shows the description of a pull request or issue, with a link to open it on GitHub.
- Shows the pull request diff inside the dialog on request, with per-file collapsible diffs, status tags for added, removed and renamed files, and links to GitHub.
- Merges an open pull request after a confirmation dialog, with a method that the repository settings and the base branch rulesets allow.
- Shows the latest conversation comments on a pull request or issue, oldest first, marks minimized comments, and lets you post a new comment, edit one you can edit on GitHub, or delete one you can delete on GitHub.

## Setup

The daemon machine needs Paseo 0.22.4 or newer and the GitHub CLI (`gh`), authenticated. The workspace directory must be a GitHub repository that `gh` can read. Posting, editing or deleting a comment also needs a `gh` token with write permission on the repository's issues and pull requests. Merging needs write permission on the repository contents.

## What it runs

- `gh` on the daemon machine, inside the directory of the workspace, which the server resolves itself from the workspace id. It ignores `GH_REPO`.
- Read commands: `repo view`, `pr list`, `pr view`, `issue list`, `issue view`, `run list`, `run view`, `api --hostname <host> repos/<owner>/<repo>/pulls/<number>/files?per_page=100` to read the pull request diff when requested, and `api graphql --hostname <host>` to read the last 100 conversation comments with `comments(last: 100)`, including the comment's REST id (`fullDatabaseId`, falling back to `databaseId`/`id`) and whether the viewer can edit or delete each comment.
- Write commands: `pr comment --body-file -` or `issue comment --body-file -` to post a comment; `api --hostname <host> --method PATCH repos/<owner>/<repo>/issues/comments/<id> --input -` to edit a comment the viewer can edit, with the body on stdin; and `api --hostname <host> --method DELETE repos/<owner>/<repo>/issues/comments/<id>` to delete a comment the viewer can delete, after confirmation.
- To offer merge methods: `api --hostname <host> --paginate --slurp repos/<owner>/<repo>/rules/branches/<base>`. If it fails, merging is disabled, except where the GitHub plan has no rulesets.
- Merge command, after confirmation: `api --hostname <host> --method PUT repos/<owner>/<repo>/pulls/<number>/merge --input -`, with the method and the head commit on stdin, after `pr view --json baseRefName` confirms that the base branch did not change. Other write actions (editing an issue or pull request, close, rerun) remain out of scope (see [ADR 0002](../../docs/adr/0002-comments-through-host-gh.md), [ADR 0003](../../docs/adr/0003-edit-comments-through-host-gh.md), [ADR 0004](../../docs/adr/0004-delete-comments-through-host-gh.md) and [ADR 0005](../../docs/adr/0005-merge-pull-requests-through-host-gh.md)).
- An automatic refresh of the CI dialog every 30 seconds while it is open.
- Nothing is stored on disk.

## Limits

- The pull request and issue lists stop at 200 open items each. The section count then shows the real total and how many are loaded.
- Long descriptions and comments are truncated at 40,000 characters for display. A comment the viewer can edit is sent in full to the editor, so saving it does not overwrite the rest with truncated text.
- The detail dialog reads the latest 100 conversation comments in one GraphQL request. Pull request reviews and inline diff comments are not shown.
- The pull request diff reads up to 100 files and up to 500 patch lines per file. Past either limit, or when GitHub omits a patch (for example binary or oversized files), the panel links to GitHub.
- Comments that GitHub minimized (for example spam, abuse or outdated) are collapsed until you choose to show them.
- CI state counts only runs of the head commit. The list reads the 200 most recent runs of the repository, so an older pull request can show no CI badge.
- The CI dialog reads up to 100 runs of the commit and shows 8 workflows, with 25 jobs each.
- Lists are cached in memory for 30 seconds, for at most 50 directories. Descriptions and CI details are not cached on the server.
- Comment drafts and failed submission state are kept in memory for at most 50 items, oldest dropped first. Pending submissions are never evicted.

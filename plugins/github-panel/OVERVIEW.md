# GitHub Panel

A view of the GitHub repository behind each workspace: open pull requests, open issues, CI status and comments. It opens as a workspace tab or in the Explorer, with the title "Github Issues, PRs and CI".

## What it does

- Lists open pull requests and issues, 10 per page, with a colored state badge, author, labels and last update.
- Filters each list on its own by state (open, closed, merged for pull requests, or all), text, labels, author and assignee. The filters search the whole repository.
- Shows the CI state of each pull request, then the workflow runs and jobs with duration and current step.
- Shows the description of a pull request or issue, with a link to open it on GitHub.
- Shows the HTML that GitHub bodies often use (tables, collapsible sections, links and images) as Markdown, and the images stored in the repository or attached on github.com, private ones included.
- Choose **Edit labels** on an issue or pull request, select or deselect labels, then choose **Save** or **Cancel**. The picker offers the first 200 repository labels by name and any other labels shown on the item.
- Shows the pull request commits inside the dialog on request, oldest first, with the short SHA, message headline, author, date and a link to each commit on GitHub.
- Shows the pull request diff inside the dialog on request, with per-file collapsible diffs, status tags for added, removed and renamed files, and links to GitHub.
- Merges an open pull request after a confirmation dialog, with a method that the repository settings and the base branch rulesets allow.
- Shows the latest conversation comments on a pull request or issue, oldest first, marks minimized comments, and lets you post a new comment, edit one you can edit on GitHub, or delete one you can delete on GitHub.

## Setup

The daemon machine needs Paseo 0.22.4 or newer and the GitHub CLI (`gh`), authenticated. The workspace directory must be a GitHub repository that `gh` can read. Changing labels or posting, editing or deleting a comment also needs a `gh` token with write permission on the repository's issues and pull requests. Merging needs write permission on the repository contents.

## What it runs

- `gh` on the daemon machine, inside the directory of the workspace, which the server resolves itself from the workspace id. It ignores `GH_REPO`.
- Read commands: `repo view`, `pr list`, `pr view`, `issue list`, `issue view`, `label list`, `run list`, `run view`, `api --hostname <host> repos/<owner>/<repo>/pulls/<number>/files?per_page=100` to read the pull request diff when requested, `api --hostname <host> --paginate --slurp repos/<owner>/<repo>/pulls/<number>/commits?per_page=100` to read the pull request commits when requested, and `api graphql --hostname <host>` to read the last 100 conversation comments with `comments(last: 100)`, including the comment's REST id (`fullDatabaseId`, falling back to `databaseId`/`id`) and whether the viewer can edit or delete each comment.
- To show an image that a description or comment links from the same repository: `api --hostname <host> repos/<owner>/<repo>/contents/<path>?ref=<ref>`, and `git/blobs/<sha>` for files over 1 MB.
- For an attached image (`github.com/user-attachments`): `api` on `repos/<owner>/<repo>/issues/<number>` and its `comments` to get the signed link GitHub renders, then the server downloads that link from `private-user-images.githubusercontent.com` without any token.
- Write commands: `pr comment --body-file -` or `issue comment --body-file -` to post a comment; `api --hostname <host> --method PATCH repos/<owner>/<repo>/issues/comments/<id> --input -` to edit a comment the viewer can edit, with the body on stdin; and `api --hostname <host> --method DELETE repos/<owner>/<repo>/issues/comments/<id>` to delete a comment the viewer can delete, after confirmation.
- To offer merge methods: `api --hostname <host> --paginate --slurp repos/<owner>/<repo>/rules/branches/<base>`. If it fails, merging is disabled, except where the GitHub plan has no rulesets.
- Label changes, only on Save: `gh api` adds labels with `POST /repos/{owner}/{repo}/issues/{number}/labels` and removes each with `DELETE /repos/{owner}/{repo}/issues/{number}/labels/{name}`. If a request fails, earlier changes may still apply. See [ADR 0006](../../docs/adr/0006-edit-labels-through-host-gh.md).
- Merge command, after confirmation: `api --hostname <host> --method PUT repos/<owner>/<repo>/pulls/<number>/merge --input -`, with the method and the head commit on stdin, after `pr view --json baseRefName` confirms that the base branch did not change. Other write actions (editing titles or descriptions, close, rerun) remain out of scope (see [ADR 0002](../../docs/adr/0002-comments-through-host-gh.md), [ADR 0003](../../docs/adr/0003-edit-comments-through-host-gh.md), [ADR 0004](../../docs/adr/0004-delete-comments-through-host-gh.md) and [ADR 0005](../../docs/adr/0005-merge-pull-requests-through-host-gh.md)).
- An automatic refresh of the CI dialog every 30 seconds while it is open.
- With a filter, `pr list` or `issue list` again, with `--state` and, for every other filter, `--search`. Typing waits for a pause before it searches.
- Nothing is stored on disk. Filters are kept in memory for each workspace, for at most 50 lists, until the app reloads.

## Limits

- The pull request and issue lists stop at 200 items each, newest first. The section count of the default list then shows the real total and how many are loaded; a filtered list shows `200+`.
- The text filter matches whole words, all of which must be present. GitHub search qualifiers such as `is:draft` are treated as plain text. Several labels must all be present, up to 10. The filter offers the first 200 labels by name.
- GitHub limits how many searches a user can run per minute. Past the limit, the list shows the error from `gh`.
- Images up to 5 MB in PNG, JPEG, GIF or WebP are read from the repository. A branch name with a slash is not supported, and attached videos stay as links.
- Long descriptions and comments are truncated at 40,000 characters for display. A comment the viewer can edit is sent in full to the editor, so saving it does not overwrite the rest with truncated text.
- The detail dialog reads the latest 100 conversation comments in one GraphQL request. Pull request reviews and inline diff comments are not shown.
- The pull request diff reads up to 100 files and up to 500 patch lines per file. Past either limit, or when GitHub omits a patch (for example binary or oversized files), the panel links to GitHub.
- The pull request commits view reads up to 250 commits, GitHub's limit for a pull request. Past that, the panel links to GitHub.
- Comments that GitHub minimized (for example spam, abuse or outdated) are collapsed until you choose to show them.
- CI state counts only runs of the head commit. The list reads the 200 most recent runs of the repository, so an older pull request can show no CI badge.
- The CI dialog reads up to 100 runs of the commit and shows 8 workflows, with 25 jobs each.
- Lists are cached in memory for 30 seconds, for at most 50 directories. Descriptions and CI details are not cached on the server.
- Comment drafts and failed submission state are kept in memory for at most 50 items, oldest dropped first. Pending submissions are never evicted.

# GitHub access through the host `gh` CLI, including comments

The github-panel plugin needs pull requests, issues, comments and workflow runs of the repository of a workspace. It runs `gh` in the workspace directory, using read commands plus write commands on conversation comments (posting, editing and deleting). Using the host CLI means the plugin stores no token and has no settings, while `gh` supplies authentication and picks the repository from the directory.

## Considered Options

- We previously allowed read commands only. We dropped that restriction for comments because commenting on a pull request or issue is a routine review action, and the host `gh` auth already permits it.
- The plugin could use the GitHub API with its own token, but that would add a token store and settings.

## Consequences

- `gh` must be installed and authenticated on the daemon host.
- Other write actions (editing an issue or pull request, close, rerun) remain out of scope; adding one needs a new ADR. Merging is covered by [ADR 0005](0005-merge-pull-requests-through-host-gh.md). Editing and deleting conversation comments are covered by [ADR 0003](0003-edit-comments-through-host-gh.md) and [ADR 0004](0004-delete-comments-through-host-gh.md).
- Comments are read by resolving the repository and host with `gh repo view --json nameWithOwner,url`, then calling `gh api graphql --hostname <host>` with `comments(last: 100)`, oldest first. The query asks only for the latest 100 comments, so large threads do not have to be read in full. Minimized state and reason are shown in the UI. Reviews and inline diff comments are out of scope.
- The comment body is sent on stdin with `--body-file -`, so long comments do not hit OS command-line limits.

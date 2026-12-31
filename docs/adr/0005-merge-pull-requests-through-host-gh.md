# Merging pull requests through the host `gh` CLI

Extends [ADR 0002](0002-comments-through-host-gh.md): the github-panel plugin also lets the viewer merge an open pull request from its detail dialog, after a confirmation dialog. It still uses `gh` in the workspace directory, with no token store or settings.

## Considered Options

- Sending users to GitHub to merge was rejected: it is the last step of the review the panel already shows.
- `gh pr merge` was rejected because it can act on the local checkout, enable auto-merge or join a merge queue depending on flags and repository rules. The plugin calls `PUT /repos/{owner}/{repo}/pulls/{number}/merge`, which merges now or fails.

## Consequences

- Write actions are now the comment actions of ADRs 0002 to 0004 and merging. Reviews, inline diff comments, editing issue or pull request descriptions, auto-merge, merge queue, admin bypass, branch deletion, close and rerun remain out of scope.
- The request sends the head commit shown in the confirmation as `sha`, so GitHub rejects the merge (HTTP 409) if the branch moved.
- The API cannot pin the base branch, so the server reads it again just before merging and refuses a retargeted pull request.
- If the rulesets cannot be read, merging is disabled. A repository whose GitHub plan has no rulesets counts as having none.
- The confirmation is drawn inside the detail dialog, not as a second modal, so the dialog can refuse to close while a merge is running.
- The merge button is always drawn for a pull request, disabled with a reason when merging is not possible, and is enabled only for viewers with write, maintain or admin permission. It offers only the methods that the repository settings and the base branch rulesets allow. Classic branch protection needs admin access to read, so its linear history rule is not filtered. GitHub still enforces permissions and branch protection.
- A timeout says the pull request may have been merged, and the client refreshes it either way.

# Deleting comments through the host `gh` CLI

Extends [ADR 0002](0002-comments-through-host-gh.md) and [ADR 0003](0003-edit-comments-through-host-gh.md): the github-panel plugin also lets the viewer delete a conversation comment when GitHub reports `viewerCanDelete`. The plugin still uses `gh` in the workspace directory, with no token store or settings.

## Considered Options

- Sending users to GitHub to remove a mistaken or obsolete comment was rejected because deleting one's own comment is a routine review action and the host `gh` auth already permits it when GitHub allows it.
- A plugin token was rejected for the same reason as in ADR 0002: it would add a token store and settings.
- The delete uses the REST endpoint `DELETE /repos/{owner}/{repo}/issues/comments/{comment_id}` through `gh api --hostname <host> --method DELETE`. Both issue comments and pull request conversation comments use this endpoint.

## Consequences

- Write actions are now posting, editing and deleting conversation comments that GitHub allows the viewer to manage. Reviews, inline diff comments, editing issue or pull request descriptions, close and rerun remain out of scope. Merging is covered by [ADR 0005](0005-merge-pull-requests-through-host-gh.md).
- The comments GraphQL query asks for `fullDatabaseId` (with `databaseId`/`id` fallbacks), `viewerCanUpdate` and `viewerCanDelete`; the UI shows Delete only when `viewerCanDelete` is true and asks for confirmation first. GitHub still enforces permission on the request.
- The repository and host are resolved with `gh repo view --json nameWithOwner,url`; `gh api --hostname <host>` targets the same host as the read query.
- Delete sends no body. A timeout says the delete may have been applied and the client refreshes the thread either way; errors never include the comment body.

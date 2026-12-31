# Editing comments through the host `gh` CLI

Extends [ADR 0002](0002-comments-through-host-gh.md): the github-panel plugin also lets the viewer edit a conversation comment when GitHub reports `viewerCanUpdate`. The plugin still uses `gh` in the workspace directory, with no token store or settings.

## Considered Options

- Posting only (ADR 0002) and sending users to GitHub to fix a typo was rejected because editing one's own comment is a routine review action and the host `gh` auth already permits it.
- A plugin token was rejected for the same reason as in ADR 0002: it would add a token store and settings.
- The edit uses the REST endpoint `PATCH /repos/{owner}/{repo}/issues/comments/{comment_id}` through `gh api --hostname <host> --method PATCH ... --input -`, with `{ "body": ... }` on stdin. Both issue comments and pull request conversation comments use this endpoint.

## Consequences

- Write actions are now posting comments and editing the conversation comments GitHub allows the viewer to update; deleting them is covered by [ADR 0004](0004-delete-comments-through-host-gh.md). Reviews, inline diff comments, editing issue or pull request descriptions, close and rerun remain out of scope. Merging is covered by [ADR 0005](0005-merge-pull-requests-through-host-gh.md).
- The comments GraphQL query asks for `fullDatabaseId` (with `databaseId`/`id` fallbacks) and `viewerCanUpdate`; the UI shows Edit only when `viewerCanUpdate` is true, and GitHub still enforces permission on the request. The edit draft, error and pending state survive closing the dialog or switching items.
- The repository and host are resolved with `gh repo view --json nameWithOwner,url`; `gh api --hostname <host>` targets the same host as the read query.
- The edit body is sent as JSON on stdin, so long comments do not hit OS command-line limits. Errors never include the body, and a timeout says the edit may have been applied.

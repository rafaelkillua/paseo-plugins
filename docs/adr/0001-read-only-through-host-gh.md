# Read-only access through the host `gh` CLI

## Status

Accepted.

## Context

The github-panel plugin needs pull requests, issues and workflow runs of the repository of a workspace. The options were the GitHub API with a token stored by the plugin, or the GitHub CLI already configured on the daemon host.

## Decision

The server side of the plugin runs `gh` in the workspace directory, with read commands only.

## Consequences

- The plugin stores no token and has no settings. `gh` supplies the authentication and picks the repository from the directory.
- `gh` must be installed and authenticated on the daemon host.
- Write actions (merge, comment, rerun) are out of scope. Adding one reverses this decision and needs a new ADR.

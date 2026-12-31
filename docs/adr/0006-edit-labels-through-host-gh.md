# Editing labels through the host `gh` CLI

Extends [ADR 0002](0002-comments-through-host-gh.md): the github-panel detail dialog lets the viewer add and remove repository labels on issues and pull requests. Selections stay local until Save so the viewer can review or cancel the changes without writing to GitHub.

The host uses the GitHub issue labels API for both kinds of item. It sends only additions and removals, since replacing the entire set could discard unrelated changes made by another viewer or automation. These requests are not atomic: the panel refreshes the detail and lists even after an error. Creating, renaming and deleting repository labels remain out of scope.

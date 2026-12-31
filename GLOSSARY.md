# Glossary

- **Plugin**: trusted code that extends Paseo. Each folder in `plugins/` is one plugin.
- **Daemon host**: the machine that runs the Paseo daemon. Server code and `gh` run there.
- **Workspace**: a Paseo working directory. A panel reads only the repository of its workspace.
- **Panel**: a plugin screen that opens as a workspace tab or in the Explorer.
- **Workflow run**: one execution of a GitHub Actions workflow.
- **CI state**: `passed`, `running`, `failed`, `skipped` or `none`, derived from the newest run of each workflow and event, preferring runs that were not skipped.
- **Conversation comment**: a message on a pull request or issue timeline. Reviews and inline diff comments are not conversation comments.

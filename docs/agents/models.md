# Models for delegated agents

Pick the row by task kind and pass the model and thinking level explicitly. The names are capability tiers, so that this file works with any provider.

| Task kind                                  | Model tier                                            | Thinking |
| ------------------------------------------ | ----------------------------------------------------- | -------- |
| Search and mapping (`file:line` answers)   | fast                                                  | low      |
| Mechanical edits and docs                  | fast                                                  | low      |
| Well-defined slice (UI, mapping, refactor) | mid                                                   | high     |
| Design, ambiguous bug, planning            | strong                                                | high     |
| Code review                                | strong, from a different model family than the author | medium   |

## Rules

- Do not switch the model in the middle of a long session: the prompt cache is per model. Delegate instead.
- Do not delegate a single-command lookup.
- Report when no independent model family is available for a review.

# CLI command directory

Run `foretext --help` for the complete command list and
`foretext <command> --help` for the flags available in your installed version.

| Task                                        | Commands                                | Guide                                                             |
| ------------------------------------------- | --------------------------------------- | ----------------------------------------------------------------- |
| Set up memory and choose a scope            | `init`, `config`, `where`               | [Use Foretext memory](using-memory.md)                            |
| Record, inspect, or edit entries            | `add`, `list`, `show`, `edit`, `remove` | [Use Foretext memory](using-memory.md)                            |
| Find entries and follow their links         | `search`, `links`, `related`            | [Search memory](search.md)                                        |
| Preview automatic memory recall             | `recall`                                | [Preview from the CLI](contextual-recall.md#preview-from-the-cli) |
| Load a digest                               | `context`                               | [Context token budget](context-token-budget.md)                   |
| Review memory or capture proposals          | `review`, `pending`, `capture`          | [Review and capture memory](review-and-capture.md)                |
| Compare project memory across Git snapshots | `diff`                                  | [Review project memory changes](project-memory-diff.md)           |
| Check the store or inspect local usage      | `check`, `doctor`, `stats`, `dedupe`    | [Diagnostics and write scanning](diagnostics.md)                  |
| Set up an agent                             | `inject`, `install`                     | [Connect Foretext to an agent](integrations.md)                   |
| Migrate or share a digest                   | `import`, `export`                      | [Import and export memory](migration.md)                          |

`foretext dedupe` replaces duplicate IDs with fresh globally unique IDs.
See [repository-backed memory evidence](repository-evidence.md) for
`foretext evidence`.

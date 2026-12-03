# Setup and troubleshooting

## Install targets (generic, cursor, claude, claude-code, codex, openclaw, hermes)

`foretext install` scaffolds project-local integration files or user-level
lifecycle hooks. Project targets write inside a project directory
(`--root <dir>`, default: the current directory) and never touch the OS
home; user-level targets write under it (`--home <dir>` overrides).

Project targets (ENG-37):

- `foretext install generic`: maintains a managed note section in the
  project's `AGENTS.md` (HTML-comment markers; foreign content preserved).
- `foretext install cursor`: scaffolds `.cursor/rules/foretext.mdc` as a
  project rule (frontmatter-first, `alwaysApply: true`). User `.mdc` files
  in `.cursor/rules/` stay untouched.
- `foretext install claude`: scaffolds the project skill at
  `.claude/skills/foretext/` (`SKILL.md`, `references/`, and a `bin/foretext` launcher
  invoked as `sh "${CLAUDE_SKILL_DIR}/bin/foretext" <args>`). This is the
  project skill scaffold, distinct from `claude-code`, which installs
  user-level hooks. User skills stay untouched.

- `foretext install openclaw --root <agent-workspace>`: installs
  `skills/foretext-project-memory/SKILL.md`. Run Foretext commands in the task's
  Git checkout with `--scope project`. OpenClaw keeps its own personal
  memory and provider settings.
- `foretext install hermes --root <profile-directory>`: installs a profile skill
  that guides the user through project-scoped Foretext commands in a local shell
  outside Hermes. Keep project data and command output out of the Hermes session.

User-level targets (ENG-58): `foretext install claude-code` and
`foretext install codex` set up lifecycle hooks so the note digest is
injected at startup, resume, and after compaction. Hooks fail open: if
note is unavailable or the project has no memory, sessions continue
normally, and hook output is capped at 8 KiB.

- `foretext install <target> --status`: read-only state view.
- `foretext install <target> --dry-run`: preview the exact changes; writes nothing.
- `foretext install <target>`: install; asks for confirmation (use `--yes` in scripts).
- `foretext install <target> --uninstall`: remove only foretext-owned content.

Re-running install repairs drift (for example after a note upgrade
changes the pinned scaffold content). Targets are exactly `generic`,
`cursor`, `claude`, `claude-code`, `codex`, `openclaw`, and `hermes`. `foretext hook <host>
<event>` is the hook entry point; valid invocations always exit 0.

### Curated automatic startup context

Claude Code and Codex use a curated bootstrap by default for their digest
hooks. OpenCode uses its selection policy for weak-query fallback. The bootstrap
selects active pinned memories, decisions with
`importance` at least 3, and critical preferences with `importance` at least 4.
Path-specific entries (`appliesTo`) are excluded unless explicitly enabled.
Pinned entries come first, then importance descending; project scope and id break
ties. Selection does not depend on file scan order or age. Ordinary notes and
unrated decisions remain available through manual context/search/show.

The default budget is 4,800 characters (roughly 1,200 tokens, not an exact token
count), including the wrapper, headers and footer. Whole sanitized digest lines
are packed within both the character budget and the 8 KiB hook byte ceiling;
no bodies are injected. Existing per-line sanitization, fail-open behavior and
hook timeouts remain in place. Structured operation diagnostics expose selected
ids/scopes/reasons, exclusion counts, and budget/entry-limit omissions outside
injected text.

Global settings:

| Key                          | Default   | Meaning                                      |
| ---------------------------- | --------- | -------------------------------------------- |
| `autoContext`                | `on`      | Enable automatic context                     |
| `autoContextScope`           | `project` | `project`, `personal`, or `both`             |
| `autoContextLimit`           | `25`      | Entry ceiling, 1–100                         |
| `autoContextSelection`       | `curated` | `curated` or legacy decision/pin grouping    |
| `autoContextMaxChars`        | `4800`    | Entire payload budget, 2048–8192 characters  |
| `autoContextIncludeScoped`   | `off`     | Explicitly allow path-specific entries       |
| `autoContextIncludeInactive` | `off`     | Explicitly allow historical/inactive entries |

Use `foretext config set autoContextMaxChars 6000` to change the budget, or
`foretext config set autoContextSelection legacy` for the former selection order.
Existing enable/scope/limit values are retained without rewriting configuration
files; missing new settings use the defaults above. Both selection modes obey
the eligibility toggles and output caps. Manual `foretext context` and search
pagination are unchanged. Exact token accounting is a separate capability.

## Diagnostics

Use `foretext doctor` to diagnose store, configuration, and managed integration
state. Use `foretext stats` to summarize local usage without recording memory
content or query text. Both support `--json`. Run
`foretext stats --disable --clear` to stop collection and remove the history.

Change the scan policy only when the user intends to change it:

```bash
foretext config set secretScan block|warn|off
foretext config set personalSecretScan block|warn|off
```

Use `foretext install --help`, `foretext config --help`, and `foretext doctor --help`
for options.

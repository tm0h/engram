# Use Foretext memory

Start with the [quick start](../README.md#quick-start), then use this guide to choose a scope, record an entry, or load a digest.

## Other ways to install

Foretext requires Node.js 20 or newer. To try it without a global npm install, or install it with another package manager:

```sh
npx foretext@latest --help
pnpm add -g foretext
bun add -g foretext
```

## Upgrade from Engram

If you installed managed Cursor, Claude project, OpenClaw, or Hermes skills,
use the previous CLI to uninstall those assets before switching packages.
For example, run `engram install claude --uninstall` in the project where
you installed the old skill. Then switch packages:

```sh
npm uninstall -g engram-cli
npm install -g foretext
foretext --version
```

Update scripts to call `foretext`. New environment settings use the
`FORETEXT_` prefix. Foretext also reads `ENGRAM_STATS`, `ENGRAM_DEBUG`, and
`ENGRAM_PACK_DIR` when their new equivalents are unset.

If you installed an agent integration separately, update it as described
in the [harness guides](integrations.md#harness-specific-setup):

- For Pi, replace `npm:engram-cli` with `npm:foretext` in the relevant Pi
  settings and keep a version pin if your project uses one.
- For OpenCode, replace `engram-cli` with `foretext` in the `plugin` array.
- For Claude Code marketplaces, remove the old `engram@engram` plugin and
  marketplace, then add `tm0h/foretext` and install `foretext@foretext`.
- Rerun `foretext install claude-code` or `foretext install codex` to upgrade
  hooks recorded in the previous installer's ledger. Rerun
  `foretext install generic` to update the managed block in `AGENTS.md`.
  Reinstall any other assets you removed with the previous CLI.

Use `foretext_` for agent tools and `/foretext` for the Pi command.
OpenCode's capture command is `/foretext-capture`.

## Scopes

| Scope      | Location                  | Committed?                                    | Use for                                    |
| ---------- | ------------------------- | --------------------------------------------- | ------------------------------------------ |
| `project`  | `<repo>/.foretext/notes/` | **your choice** (tracked/untracked at `init`) | Team-shared decisions, facts, gotchas      |
| `personal` | `~/.foretext/notes/`      | never                                         | Your own global notes, across all projects |

Foretext chooses the project and personal stores independently. Existing stores stay
in place, including the `engrams/` subdirectory under either store name.
If both stores are initialized in one project, Foretext uses `.engram/`.
An existing `~/.engram/` takes precedence for personal memory. Run
`foretext where` to see the paths in use.

**"Do I want to keep track of this?"** is a per-project decision made at `init`:

- `foretext init --tracked` → you can commit the project memory store to share memory with the team.
- `foretext init --untracked` → the project store is gitignored → stays local to you.
- Toggle later with `foretext config set tracked on|off` (it keeps `.gitignore` in sync).

Read commands commonly accept `--scope personal|project|all`. Writes accept one
scope. The default is `project` inside an initialized project and `personal`
otherwise.

## Record and edit entries

Use the [entry types and fields](memory-format.md) to pick a type and add lifecycle metadata. `foretext add` prints the new ID. Use it or a unique prefix with `foretext show` and `foretext edit`.

`add` highlights:

```sh
foretext add --title "..." --type decision --tags a,b --pinned "the rationale"
echo "body text" | foretext add --title "..." --stdin        # pipe from agents
foretext add                                                 # opens $EDITOR (interactive)

# lifecycle metadata (all optional; enums and zoned timestamps validated)
foretext add --title "..." --status active --supersedes 0001 \
  --review-after 2026-06-01T00:00:00.000Z --expires 2027-01-01T00:00:00.000Z \
  --source-type file --source-ref docs/spec.md "the newer guidance"
```

`edit` highlights:

```sh
foretext edit 01jb3 --title "New title" --tags a,b           # replace fields (id or prefix)
foretext edit 01jb3 --pinned                                # pin (or --no-pinned)
echo "updated body" | foretext edit 01jb3 --stdin           # pipe from agents
foretext edit 01jb3                                         # opens $EDITOR (interactive)

# lifecycle: set or change values, or clear with the paired --clear-* flags
foretext edit 01jb3 --status superseded --supersedes 0001 --review-after 2026-08-01T00:00:00.000Z
foretext edit 01jb3 --clear-review-after --clear-expires --clear-source-type
```

## Load a memory digest

`foretext list` lists recorded entries. Use `foretext context` for an agent-ready digest, or `foretext context --tokens 4000` to [limit its size](context-token-budget.md). For individual entries, use [search and related links](search.md).

### Load pinned entries

```sh
foretext context --pinned --full --tokens 4000
foretext list --pinned --scope all
```

Both commands select explicitly pinned entries in the requested scope. Add
`--all` to include inactive pins. The context command applies the pin filter
before query ranking, result limits, and the token budget. The list command
can combine it with `--type` and `--tag`.

Set `foretext config set contextPinned on` to make manual `foretext context` calls
pinned-only by default. The setting is stored as `"contextPinned": "on"` in
the personal store’s `config.json` and defaults to `off`. Use `foretext context --no-pinned`
to include unpinned entries for a single call. This preference applies to
manual CLI context. Automatic startup context and `foretext list` have their
own defaults.

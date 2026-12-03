# foretext

[![npm](https://img.shields.io/npm/v/foretext?label=foretext)](https://www.npmjs.com/package/foretext)
[![Node](https://img.shields.io/node/v/foretext)](https://www.npmjs.com/package/foretext)
[![CI](https://github.com/tm0h/foretext/actions/workflows/ci.yml/badge.svg)](https://github.com/tm0h/foretext/actions/workflows/ci.yml)

Foretext gives AI agents durable memory across sessions. Save decisions,
preferences, and lessons as plain Markdown with YAML frontmatter so you and
your agents can read them with or without the CLI.

New project memory lives in `.foretext/` and can be shared through Git. New
personal memory lives in `~/.foretext/` and stays local. If you already have
an Engram store, Foretext keeps using `.engram/` or `~/.engram/` in that scope.
Check recalled memory against current evidence before acting on it.

## Install

Requires Node.js 20 or newer. The npm package installs the `foretext` command.

```sh
npm install -g foretext
```

Upgrading from `engram-cli`? See the
[upgrade guide](https://github.com/tm0h/foretext/blob/main/docs/using-memory.md#upgrade-from-engram).

## Quick start

From a Git checkout, use `--tracked` if you plan to share project memory.
Use `--untracked` to keep project memory out of Git.

```sh
foretext init --tracked
foretext add --title "Use pnpm for this project" --type preference --tags tooling \
  "CI expects pnpm-lock.yaml."
foretext search "tag:tooling"
```

Use the ID from the result with `foretext show <id>` to read the full entry.
To share tracked memory, run `foretext where` to locate the project store, then
review and commit its files.

## Agent / harness integration

Run `foretext inject` and paste the output into your agent's instructions.
For managed setup and host-specific features, see the
[harness guides](https://github.com/tm0h/foretext/blob/main/docs/integrations.md).

## Documentation

Start with the [documentation index](https://github.com/tm0h/foretext/blob/main/docs/index.md)
for guides and reference. Run `foretext --help` or `foretext <command> --help`
for the commands and flags available in your installed version.

[Report an issue](https://github.com/tm0h/foretext/issues) ·
[Contribute](https://github.com/tm0h/foretext/blob/main/AGENTS.md) ·
[Release history](https://github.com/tm0h/foretext/blob/main/CHANGELOG.md) ·
[MIT license](https://github.com/tm0h/foretext/blob/main/LICENSE)

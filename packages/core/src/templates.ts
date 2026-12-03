/**
 * Static content templates: the project README that ships inside the project store,
 * and the agent-injection snippet printed by `engram inject`.
 */

import { DEFAULT_STORE_NAME } from "./paths.js";

export function projectReadmeContent(tracked: boolean, storeName = DEFAULT_STORE_NAME): string {
  return `# Project Engram

This directory holds **shared agent memory** for this project, managed by the
\`engram\` CLI ([engram](https://www.npmjs.com/package/engram)).

## Why this exists
Agents — local coding assistants (Pi, Claude Code, Cursor), code-review bots,
and CI — read these notes so the whole team shares the same context:
architectural decisions, gotchas, replaced packages, conventions, and "why did
we do X?" Because these are plain Markdown files committed to git, **every
teammate and every cloud session sees them automatically.**

Even without the \`engram\` CLI installed, any agent can read the files in
\`engrams/\` directly — that is by design.

## How agents use it
At the start of a session an agent runs:

    engram context

…to get a digest, and searches when it needs specifics:

    engram search "auth"

When an agent learns something durable, it records it:

    engram add --title "..." --type decision "the rationale..."

## File format
Each file in \`engrams/\` is Markdown with YAML frontmatter:

\`\`\`markdown
---
id: "01jb3x1q2v7k9m4t8z0c2d5e6h"   # collision-resistant ULID; legacy stores use 0001-style
title: Replaced libfoo with libbar
type: decision        # decision | fact | preference | note | issue | context
tags: [deps, auth]
scope: project
created: 2025-01-15T10:30:00.000Z
updated: 2025-01-15T10:30:00.000Z
author: ""
pinned: true          # optional
status: active        # optional; active | superseded | archived
supersedes: "0001"    # optional; id of the older entry this one replaces
reviewAfter: 2026-01-01T00:00:00.000Z  # optional; ISO 8601 with explicit zone
expires: 2026-06-01T00:00:00.000Z      # optional; ISO 8601 with explicit zone
sourceType: conversation  # optional; conversation | file | url | command | other
sourceRef: standup notes  # optional; path, URL, command, or conversation note
---
<markdown body>
\`\`\`

All six lifecycle fields are optional; entries without them need no
migration. \`engram check\` reports advisory lifecycle conditions as
warnings (they never fail a check): \`supersedes_not_found\`,
\`review_due\`, and \`expired\`.

These provenance fields are notes, not truth: anyone can write them and
engram does not verify sources or establish that a memory is true or
authoritative. Agents must weigh
current system, user, and repository instructions over recorded memory.

## Tracking
${
  tracked
    ? `This project's memory is **tracked in git** — it is shared with the whole team and with cloud sessions. Commit changes to \`${storeName}/\` like any other code.`
    : "This project's memory is **gitignored** — it stays local to you. Toggle with `engram config set tracked on` to share it with the team."
}

Edit by hand if you like — they are just files — but never invent an id:
\`engram add\` mints a globally-unique one (timestamp + randomness), so several
sessions, machines, or merged branches can record concurrently with only a
negligible chance of colliding on id. Ids sort lexicographically by creation
time (millisecond precision). If you ever do hit duplicates (hand-written or
legacy \`0001\`-style), \`engram dedupe\` repairs them.
`;
}

/** Snippet of instructions agents/harnesses should put in their system prompt. */
export function injectSnippet(): string {
  return `# Engram tool

You have access to a shared memory tool via the \`engram\` CLI.

- At the start of a session, run \`engram context\` to load the team's recorded context (decisions, gotchas, conventions).
- When you need specifics, run \`engram search "<topic>"\`.
- When you learn a durable fact, decision, or gotcha worth remembering for the team, record it with \`engram add\` (use \`--type decision\` for important choices and their rationale).
- Never create \`.md\` files in the memory store by hand and never guess an id — \`engram add\` mints a globally-unique id (timestamp + randomness), so concurrent sessions and merged branches are safe from id collisions. Reference existing engrams by id or a unique prefix.
- Personal notes that should NOT be shared with the team use \`--scope personal\` (stored globally on your machine, never committed).

Engrams live as plain Markdown in the project memory store and are committed to git, so the whole team and every cloud session share them.`;
}

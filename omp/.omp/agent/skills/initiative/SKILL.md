---
name: initiative
description: View a CodeFika/monorepo Initiative's tree — child epics → stories with per-epic progress — in the conversation. Resolve by number or by name (you do the picking, since this runs non-interactively — no fzf). No arg lists the open Initiatives; "all" prints every tree. Use when the user types /initiative, or asks to see an initiative's tree / structure / progress / "what's under <initiative>".
---

# initiative

Read-only viewer for the **Initiative > Epic > Story** hierarchy in `CodeFika/monorepo`. It wraps the same
renderer as the user's `gh initiative` terminal alias — the script at
`~/.config/gh/initiative-tree.sh` — so the GraphQL query lives in exactly one place. The terminal alias has
an fzf picker + live preview; **this skill is the through-Claude path** (you run it non-interactively and
*you* resolve a name to a number, because there's no TTY for fzf here).

For **creating** an Initiative, use `new-initiative` instead — this skill only views.

## The renderer

```bash
~/.config/gh/initiative-tree.sh <number>   # one Initiative's tree
~/.config/gh/initiative-tree.sh --all       # every open Initiative's tree
~/.config/gh/initiative-tree.sh --list       # NUMBER\tTITLE per open Initiative (no tree)
```

Output shape: `▸ #N [Initiative] title (done/total epics)` → `├ #N [Epic] STATE — title (done/total)` →
`│   • #N [Type] STATE — title`.

> If `~/.config/gh/initiative-tree.sh` is missing (e.g. on another machine), fall back to the inline
> GraphQL query in the **Fallback** section below — same output, no external dependency.

## Steps

Resolve the argument the user passed (`$ARGUMENTS`), then run the renderer and show its output verbatim.

1. **No argument** → run `--list`. Print the list, then ask which one (by name or number), or note they can
   say "all". Don't dump every tree unprompted — the list is the menu.
2. **A number** (e.g. `1118`) → run the script with that number. Show the tree.
3. **A name / text** (e.g. `procurement`, `train`, `pipeline`) → run `--list`, match the text
   **case-insensitively as a substring of the title**:
   - exactly one match → run the script with that number; show the tree.
   - multiple matches → show the matching `#number — title` lines and ask which.
   - no match → say so and show the full `--list` so they can pick.
4. **`all` / `--all` / `-a`** → run `--all`; show every open Initiative's tree.

Always show the renderer output as-is (it's already formatted). Add at most a one-line read on what stands
out (e.g. an epic at `0/0` = exists but unsliced; a high `done/total` = nearly complete) — only if useful.

## Guardrails

- **Read-only.** This skill never edits issues, re-parents, or changes types. Viewing only.
- **Don't fabricate numbers.** If a name doesn't resolve, show `--list` — never guess an Initiative number.
- Default repo is `CodeFika/monorepo`; the script honors `GH_INITIATIVE_OWNER` / `GH_INITIATIVE_REPO` if the
  user wants another repo.

## Fallback (inline, if the script is absent)

```bash
gh api graphql -f query='
  query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){issue(number:$n){
    number title issueType{name} subIssuesSummary{total completed}
    subIssues(first:50){nodes{
      number title state issueType{name} subIssuesSummary{total completed}
      subIssues(first:100){nodes{number title state issueType{name}}}
    }}
  }}}' -f o=CodeFika -f r=monorepo -F n=<NUMBER> \
  --jq '.data.repository.issue as $i
    | "▸ #\($i.number) [\($i.issueType.name)] \($i.title)  (\($i.subIssuesSummary.completed)/\($i.subIssuesSummary.total) epics done)",
      ( $i.subIssues.nodes[]
        | "  ├ #\(.number) [\(.issueType.name)] \(.state) — \(.title)  (\(.subIssuesSummary.completed)/\(.subIssuesSummary.total))",
          ( .subIssues.nodes[] | "  │   • #\(.number) [\(.issueType.name)] \(.state) — \(.title)" ) )'
# List all open Initiatives:
gh issue list -R CodeFika/monorepo --search 'type:Initiative state:open' --json number,title \
  --jq '.[] | "#\(.number)\t\(.title)"'
```

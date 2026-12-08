---
name: moc-kit
description: Orchestrator that generates a matched set of build deliverables — a parts pull checklist and/or printable labels — for one LEGO build/MOC, asking for build details exactly once instead of separately per tool. Chainable across separate runs (even different sessions/days) via a persistent label queue, so several builds' labels can share one Avery sheet instead of each build wasting a mostly-empty sheet. Also supports batch mode — given a directory containing a bulk label-input file plus parts-list CSVs, it generates every checklist and a combined label sheet in one pass with no interactive questions. Use when the user wants "everything" for a build (checklist and labels together), wants to add a build to a pending label sheet, wants to print/flush the pending label queue, points at a directory of label/parts files to process in bulk, or says "/moc-kit". For a single deliverable on its own, the user can still ask for /label-maker or a parts checklist directly.
argument-hint: '<MOC/build name>'
---

# /moc-kit — matched checklist + labels for one build

This is a thin orchestrator, not a third design system. It asks for the build's
identity once, then hands off to the two existing generators so their outputs read
as one family instead of two unrelated tools that happen to share a font.

It is also **chainable**: a build's label doesn't have to render its own sheet
immediately. Labels can instead join a persistent queue, and several builds' worth
can later be flushed onto shared Avery sheets in one go — see "Label queue"
below. Checklists are never queued; each build's checklist renders immediately,
every run, since there's no shared-sheet efficiency to gain there.

## Which mode is this run?

Figure this out before Step 1:

- Request names or points at a **directory** of input files (a bulk label-input
  file plus parts CSVs) → skip straight to "Batch mode" below. No interactive
  questions in this mode — everything comes from the files.
- Request is about **printing, flushing, or reviewing pending labels** (not a
  specific new build) → skip straight to "Flushing the queue" below.
- Otherwise → this is a normal single-build add run: continue to Step 1.

## Source of truth (read before building anything)

1. `~/.claude/skills/label-maker/SKILL.md` — the full label-build procedure
   (physical spec, content schema, build, PDF print-verify). Follow it as-is for
   the labels deliverable; do not re-derive it here.
2. `~/Development/label-templates/LABEL-DESIGN-SYSTEM.md` — the "Spec Sheet"
   design rules (typography, components, print constraints) both deliverables draw
   from.
3. `~/Development/label-templates/moc-label-golden-example.html` — golden label
   reference.
4. `~/Development/label-templates/parts-checklist-golden-example.html` — golden
   checklist reference (Rebrickable-CSV → color-grouped, checkbox pull list with
   stats and a pull-track). Copy its CSV parsing, `COLOR_TABLE`, grouping-by-color,
   and stats logic wholesale; change only the schema/content, same as the label
   golden example rule.

Note the two goldens currently use *different* accent palettes (label: blue-gray
`#2f5d74`; checklist: warm rust `#a3402c`) even though both use the same IBM Plex
Mono / chip / eyebrow grammar. See Step 3 for what to do about that.

**Goldens are layout references only — never data references.** Copy their CSS,
component structure, and render logic; never carry a golden's own sample values
(its demo MOC numbers, sample piece counts, its built-in `SAMPLE_CSV`, etc.) into
an actual build's output, including a test/demo run of this skill. Every field on
every deliverable comes from what the user gave you in Step 1, or from the parts
CSV file they pointed you at — not from the reference file's placeholder content.

## Label entry schema

Every pipe-delimited label line — in Step 1's derived entry, `pending-labels.txt`,
and a batch mode `MOC_LABELS_INPUT.txt` — uses exactly this format, straight from
label-maker's own golden example. This is the one authoritative definition; every
other section in this skill refers back to it rather than restating it.

> Format: `MOC # | Title | Piece count | Tags | Date added | Dimensions`. Tags are
> comma-separated (e.g. `Castle, Medieval`) and render as individual pills.
> Dimensions are `L x W x H` with an optional trailing unit (studs, in, cm)
> applied to all three — e.g. `32 x 24 x 18 studs` or `9.5 x 7 x 4 in`. The MOC
> number gets an automatic `MOC-` prefix — just type the number. Use `\n` inside
> the title to force a line break, e.g. `Ninjago City Gardens\nFan Redesign`.
> Leave any field blank but keep its `|` in place — e.g. start the line with `|`
> if there's no MOC number. Labels fill four to a sheet automatically.

Example:

```
209460 | PRR N5E Caboose | 876 | train, Steam Era, unpowered | 2026-01-14 | 9.4 x 30.7 x 13 studs
144348 | Containerwagon\nwith 20ft & 40ft container  | 753 | train, modern, freight, unpowered | 2026-01-14 | 8 x - x - studs
130720 | Union Pacific 60ft\nGunderson HOGX Stock Car | 1803 | train, modern, freight, unpowered | 2026-01-14 | 8 x - x - studs
```

## Step 1 — ask once, for the union of what's needed

The label is a build's identity card — one label per build, carrying the same
fields the MOC Build Queue golden already uses (MOC #, title, piece count, tags,
dimensions, date). It is **not** derived from the parts list, and it is not
per-part-group. The parts list exists only to drive the checklist. Don't conflate
the two — that produced the wrong deliverable the first time this skill was run.

Single batched `AskUserQuestion` round:

- **Which deliverables does this build need?** Checklist only / Labels only / Both.
- **The build's own details** — these double as the checklist's masthead *and*
  the label's content, asked once regardless of which deliverables are chosen:
  title, MOC number (if any), build date, and — only if labels are in scope — the
  remaining fields of the label entry schema above (piece count, tags,
  dimensions).
- If **checklist** is in scope: the **file path** to the Rebrickable parts-list
  CSV export on disk (not pasted text — read the file directly with Read once the
  path is given), and whether spares should be included by default.
- If **labels** are in scope: the MOC label's physical spec is fixed to **Avery
  8168** always — don't ask about it, don't offer alternatives. Instead ask:
  **render this build's label on its own sheet now, or add it to the pending
  label queue** to combine with other builds later? Mention how many labels are
  currently queued (see "Label queue" below) so the choice is informed.
- **Where should local copies be written?** Default to
  `~/Development/label-templates/`, offer that as the recommended option, but let
  the user pick a different directory (e.g. a project-specific folder for that
  build). Ask this last, once, and apply it to every local file this run writes —
  don't ask again per deliverable.

Do not run this as two separate question rounds even if both deliverables are
requested — the whole point is asking the build's details exactly once. If a
question's answer is ambiguous or you find yourself inventing content the user
never gave you (e.g. synthesizing label entries from parts data), stop and ask
rather than guessing forward.

## Step 2 — palette: one family, not two

Default both outputs to the **same** accent palette for this build so they visibly
pair on a shelf/table. Use the label design system's blue-gray palette
(`--accent: #2f5d74` light / `#74add0` dark) as the shared default for both the
label sheet and the checklist, overriding the checklist golden's own rust accent
unless the user asks to keep the checklist's warm palette distinct. Say which
palette you're using before building, in one line — don't build silently and
surprise them.

## Step 3 — build in dependency order

1. If checklist is in scope, read the CSV file at the path given in Step 1 (Read
   tool, not a paste box), and build the checklist from the checklist golden
   example using that data plus the shared title/MOC/date and the palette from
   Step 2.
2. If labels are in scope, form this build's one label line per the label entry
   schema above, from the fields gathered in Step 1. Do not derive additional
   label entries from the parts CSV (e.g. one per color group) — that's the
   checklist's job, not the label's.
   - **Render now**: build and publish the label sheet immediately, following
     `label-maker`'s Step 3 (build) through Step 4 (PDF print-verify), containing
     just this one entry.
   - **Add to queue**: append the line to the label queue (see "Label queue"
     below) instead of rendering anything for labels this run. Tell the user it's
     queued and how many entries are now pending.
3. Publish each as its own Claude Artifact (a checklist and a label sheet are
   different physical printouts — don't collapse them into one artifact/page).
   Give each a distinct favicon per the label-maker convention. Cross-link them:
   each artifact's colophon/footer can name the build so the pair is identifiable
   even if opened separately.
4. Save local copies under `<output dir from Step 1>/<subject>-checklist.html` and
   `<output dir from Step 1>/<subject>-label.html`. If the chosen directory isn't
   `~/Development/label-templates/` itself, still leave that directory untouched
   (it stays the golden-example source of truth) — the alternate path is purely
   where this run's generated copies land.

## Step 4 — verify by actually printing to PDF, and keep the PDF

Run label-maker's Step 4 PDF-verify procedure (headless Chrome print-to-pdf, real
`/Pages` `/Count` check against the expected page count, `pdftotext -layout`
spot-check) for *every* deliverable built this run, not just labels — the
phantom-blank-page rounding bug can hit any printed sheet layout, including the
checklist's letter-portrait board.

The verification PDF **is** the print-ready deliverable — don't treat it as
scratch output and discard it. Once a PDF round-trips clean, write it (not
regenerate it) to `<output dir from Step 1>/<subject>-checklist.pdf` and/or
`<output dir from Step 1>/<subject>-label.pdf` alongside that deliverable's HTML,
so the user has something to open and print directly without going through the
Artifact's print dialog. Only report the kit done once every generated deliverable
has both its HTML and its verified PDF sitting in the output directory (queued
labels are the exception — nothing to verify yet until they're flushed).

## Label queue

State file: `~/.claude/skills/moc-kit/pending-labels.txt` — one line per queued
build, in the label entry schema above, always for Avery 8168 (the only spec this
skill's MOC label ever uses). Same format as a batch mode label-input file (see
"Batch mode" below); flushing this file and processing a batch label-input file
are the same operation on two different files. Each line is exactly the string
that will end up in the label tool's `entries` textarea — no translation step
needed at flush time.

- Appending is the only write this file gets outside a flush — never rewrite
  earlier lines, never re-derive them from a golden or from guesswork.
- If the file doesn't exist yet when a build chooses "add to queue," create it.
- When the queue reaches a full sheet's worth (4, for Avery 8168), say so and ask
  if they want to flush now rather than letting it silently grow past a sheet
  boundary.

## Flushing the queue

Triggered explicitly ("print my labels," "flush the queue," "what's pending") or
offered proactively per the full-sheet check above.

1. If the queue file doesn't exist or has no entries, say so — there's nothing to
   flush.
2. Read every entry line. Ask (once) where to write local output for this flush,
   same as Step 1's output-directory question, defaulting to
   `~/Development/label-templates/`.
3. Build one label sheet containing every queued entry, following `label-maker`'s
   Step 3–4 exactly for Avery 8168 — this is the same MOC Build Queue schema and
   golden reference used everywhere else in this skill, just with N entries
   instead of one.
4. Verify by PDF per Step 4, save the HTML + verified PDF to the chosen output
   directory (e.g. `label-batch-<date>.html` / `.pdf` — there's no single
   "subject" name for a multi-build sheet).
5. Only after the PDF verifies clean, clear `pending-labels.txt` (truncate to
   empty, keep the file). If verification fails, leave the queue untouched so
   nothing is lost.

## Batch mode

Given a directory (e.g. `/Users/michaelmenard/Desktop/Labels/`) instead of a
single build's details. No `AskUserQuestion` round — every field comes from the
files already sitting there (labels are always Avery 8168, so there's no spec to
resolve). Never fall back to inventing a title or MOC # that isn't recoverable
from the files per the rules below; surface a gap instead.

1. **Find the label-input file**: look for `MOC_LABELS_INPUT.txt` (exact name,
   case-insensitive) directly in the given directory. If it's missing, there are
   no labels to generate for this directory — say so and continue to checklists
   only (step 3). If more than one file matches, stop and ask which one.
2. **Parse it per the label entry schema above** — same format as
   `pending-labels.txt` (see "Label queue" above; it's the same format, just a
   different file), always for Avery 8168. Build one combined label sheet from
   every line, following `label-maker`'s Step 3–4 (the golden reference already
   paginates past one sheet's worth of entries, so N builds just means N/4 pages —
   nothing extra to build for that).
3. **Find parts CSVs**: every `*.csv` file directly in the given directory is a
   parts list to turn into a checklist.
4. **Match each CSV to a label line by MOC number**: extract the numeric MOC
   number from the CSV's filename (digits, ignoring an optional `MOC`/`moc-`
   prefix) and match it against a label line's leading MOC-number field (schema's
   first field). On a match, that checklist's masthead (title, MOC #, date) comes
   from the matched label line — don't ask for it again, it's already in the
   input file.
5. **No match found for a CSV**: don't skip the checklist — this is expected to
   be rare, and still worth a checklist. Derive the title from the CSV's filename
   (strip the extension, replace `_`/`-` with spaces, title-case it), leave MOC #
   and date as the missing-data dash. Build the checklist normally otherwise.
6. **A label line with no matching CSV** is fine — it still gets its label, it
   just has no checklist companion.
7. Build every checklist (Step 3.1's procedure) and the one combined label sheet
   (step 2 above), verify all of them by PDF per Step 4, and write every HTML +
   PDF back into the **same directory that was given** — batch mode's output
   location is the input directory itself, not
   `~/Development/label-templates/`, so results land next to their sources. Name
   checklist outputs after their matched title (or derived filename-title per
   step 5); name the combined label sheet `label-batch-<date>.html`/`.pdf`.
8. Report a short summary at the end: how many checklists were built, how many
   labels went on the combined sheet, and the list of any unmatched CSVs (step 5)
   or other gaps encountered — don't let a partial run pass silently as "done."

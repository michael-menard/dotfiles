---
name: label-maker
description: Generate a print-ready label tool (any Avery template or custom paper size, any content) in the established "Spec Sheet" design aesthetic — IBM Plex Mono, black-on-white for BW laser printers, corner-anchored fields, checkbox components. Gathers the physical label spec and the content fields via AskUserQuestion before building anything, then produces a self-contained HTML data-entry + print-preview tool as a Claude Artifact, verified with an actual PDF print test. Use when the user asks to design/make/create a new printable label, tag, sticker, or ID card, or says "/label-maker" — for any subject (minifigs, electronics components, jars, inventory, etc), not just the original MOC-queue use case.
argument-hint: '<avery-number-or-size> <what the label is for>'
---

# /label-maker — new label in the Spec Sheet aesthetic

Build a new print-ready label tool that looks like it belongs to the same family as every
other label this produces — not a one-off restyled from scratch.

## Source of truth (read before building anything)

1. `~/Development/label-templates/LABEL-DESIGN-SYSTEM.md` — the design rules: typography
   (IBM Plex Mono, weights, embedding fonts as base64 `@font-face`), print constraints
   (pure black on white, no backgrounds), components (chips, tag pills, checkboxes,
   eyebrow micro-labels), the missing-data convention (`—` for blank/unknown, normalize
   literal `-` to it), the corner-rotation math, and the data-format pattern.
2. `~/Development/label-templates/moc-label-golden-example.html` — the reference
   implementation. Copy its CSS custom properties, `@font-face` blocks (IBM Plex Mono
   400/600/700), component classes (`.tag-pill`, `.moc-chip`-style ID chip, `.checkbox`,
   eyebrow labels), and the print/`@media print` scaffolding wholesale. Change the schema,
   fields, and label geometry — not the visual language.

Do not re-derive the look from memory or invent a new palette/typeface. If a genuinely new
visual direction is wanted, that's a design conversation first, not this skill.

## Step 1 — pin the physical spec

- If given an Avery template number: WebSearch/WebFetch Avery's product page for label
  width × height and labels-per-sheet. Avery's own pages rarely state exact margins —
  derive them from the sheet math (`page size − labels × label size`, split evenly,
  checking both label orientations since Avery's marketing copy doesn't always list
  width-then-height in true print orientation — pick whichever orientation makes the
  stated per-sheet count divide evenly onto a letter page). Flag the derived margin as an
  assumption and recommend a plain-paper test print before real label stock.
- If given custom dimensions instead of an Avery number, use those directly; still compute
  a sensible grid (columns × rows) and margins for a standard letter sheet unless told
  otherwise.
- Decide if content needs the landscape-content-on-portrait-die-cut rotation trick (see
  design doc). Only reach for it if the label is noticeably taller than wide but the
  content reads better wide — don't add rotation complexity a square-ish label doesn't
  need.

## Step 2 — grill for content (ask before building, via AskUserQuestion)

This is the step that saves the most rework. Ask in one batched round, not a drip-feed:

- **What is this label for?** (one line of context — drives tone/field choices)
- **What fields does each label need to show?** Offer to enumerate what you'd propose
  based on the subject (mirror the MOC label's pattern: a primary ID/chip, a title, 1-3
  category tags, a numeric stat, a date, a checkbox) and let the user confirm/edit rather
  than starting from a blank page.
- **Any field that's conditionally present** (e.g. "MOC number, when available") — these
  need the blank-pipe / missing-data convention from the design doc, not a required field.
- **Any checkbox(es) needed**, and what they mean (pen check-off after physical
  verification, per the design system's checkbox component).
- **Any field that must land in a specific corner** — if so, and rotation is in play, work
  the corner-rotation table from the design doc backward to find the correct logical
  placement, and say which logical position you derived before building.

Do not guess field lists silently and build — that produced the most redo cycles in the
original MOC label session. Confirm the schema first.

## Step 3 — build

- One self-contained HTML file: data-entry textarea (pipe-delimited, one entry per line,
  fixed field order, `\n` → manual line break, blank/`-` → missing-data convention),
  live print preview built from the same per-item render function used for both the
  screen preview and the print output, a print button, and (if rotation is used) a
  "reading check" preview showing the unrotated content, exactly like the golden example.
- Default typography is IBM Plex Mono per the design system (embed the actual font files
  as base64 `@font-face`, weights 400/600/700 as needed — fetch from Google Fonts'
  `css2` API + `fonts.gstatic.com`, don't rely on system fonts). Only add alternate
  typeface toggles if asked.
- Publish as a Claude Artifact (Artifact tool), with a distinct favicon from other label
  artifacts so they're distinguishable in the gallery.
- Also save a copy under `~/Development/label-templates/<subject>-label.html` so it's
  discoverable locally alongside the golden example (don't overwrite the golden example
  itself unless the user explicitly wants to replace it).

## Step 4 — verify by actually printing to PDF (don't skip this)

Chrome headless print-to-pdf can leak a near-blank phantom page when a sheet's content
height lands exactly on the page boundary (floating-point rounding) — this happened on
the very first real print test of the golden example and would have wasted a physical
label sheet if unnoticed. Every time:

1. Render to PDF: `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
   --headless --disable-gpu --no-margins --print-to-pdf=<out>.pdf
   --print-to-pdf-no-header "file://<path-to-html>"`
2. Check the real page count from the PDF's `/Pages` dict `/Count` (not a naive
   `/Type/Page` grep, which can overcount): grep for
   `/Type\s*/Pages.{0,80}?/Count\s+(\d+)`.
3. Confirm it matches `ceil(entries / labels-per-sheet)` exactly. If there's an extra
   page, add `overflow: hidden` to the print `.sheet` rule (safe — it only clips true
   sub-pixel rounding overflow, not legitimate content, since sheets must stay physically
   exact for real Avery alignment) and re-render.
4. Spot-check text with `pdftotext -layout` on the first and last page to confirm no
   content is actually clipped (as opposed to phantom-page rounding).

Only report the label done once the PDF round-trips clean.

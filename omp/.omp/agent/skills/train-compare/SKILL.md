---
name: train-compare
description: Compare a candidate LEGO train MOC or set (Rebrickable link, MOC number, set number, or pasted listing details) against the owned reference fleet — length, width, curve radius, parallel-main clearance, consist impact. Outputs ONLY a comparison table plus a pros/cons list. Use when the user shares a train MOC/set they are considering buying or building, or says "compare this train", "will this fit my layout", "/train-compare".
argument-hint: '<rebrickable-url | MOC-number | set-number | pasted details>'
---

# /train-compare — score a candidate train against the owned fleet

Compare ONE candidate locomotive / car / train against the owned reference fleet and the
layout constraints. **Compare, never file** — the reference notes only gain entries when a
model is actually owned/built, and that happens in conversation, not via this skill.

## Source of truth (read these first, every run)

Read the current versions from the Obsidian vault — do NOT rely on remembered values,
they are ratcheted over time:

1. `~/Documents/Obsidian Vault/wiki/projects/lego-train-automation/fleet-dimensions.md`
   — baselines table, width classes, per-class target envelopes, radius policy, the
   comparison procedure.
2. `~/Documents/Obsidian Vault/wiki/projects/lego-train-automation/steam-wheel-arrangements-and-radius.md`
   — steam-specific radius deduction (rigid coupled wheelbase, blind centers, priors).
3. `~/Documents/Obsidian Vault/wiki/projects/lego-train-automation/parallel-curve-clearance.md`
   — the 8-stud double-main passing budget and formulas.

## Gather candidate data

- Rebrickable returns 403 on direct fetch — **web-search the MOC/set number** instead
  (designer name + "studs" helps). If dimensions can't be found, ask the user to paste
  the listing's details block; don't guess silently.
- Wanted: length × width × height (studs; convert cm × 1.25), wheel arrangement if steam,
  stated minimum radius, driver/bogie details visible in photos (blind centers, bogie
  placement), what consist it runs in.

## When the listing is silent: deduce first, then ask

Many MOC listings state neither dimensions nor wheel configuration. Work the ladder in
order; each rung shrinks the question list.

**Deduction ladder (before asking anything):**

1. **Prototype name → wheel arrangement.** Steam MOCs are almost always named after a
   real locomotive or class — use real-railway knowledge (e.g. LMS Princess Coronation
   ⇒ 4-6-2 Pacific; Flying Scotsman/A3 ⇒ 4-6-2; Big Boy ⇒ 4-8-8-4; Pere Marquette
   1225/Berkshire ⇒ 2-8-4). State the deduction and its source explicitly.
2. **Prototype length ÷ scale → model length.** If the designer's scale (or width class)
   is known or inferable, prototype length / scale ≈ model length. An 8-wide build is
   ≈ 1:40–1:45; 6-wide ≈ 1:55–1:65.
3. **Part count → size sanity check.** Loco+tender at ~1,300–1,800 parts is typically a
   large 8-wide (~45–55-stud loco); ~500–800 parts suggests 6-wide or a small engine.
4. **Designer's other MOCs.** Same-designer sets often share one scale/width family —
   check their catalog for a stated dimension that anchors the rest.
5. **Listing photos** (the user can look even when the agent can't): width in studs is
   countable on the front of the boiler/body; blind centers show as flange-less middle
   drivers; bogie placement is visible under cars.

**Question set (ask ONLY what the ladder left unresolved AND the verdict needs).** Ask
via AskUserQuestion when available (one batch, not a drip-feed), else as one numbered
list. Standard bank, with how-to-answer hints since the user has listing access:

- **Width:** "How many studs wide is the body at the boiler/side walls? (count across in
  a head-on photo)" — options 6 / 7 / 8 / wider.
- **Length:** "Stated length, or roughly how long vs something you own? (e.g. 'about as
  long as a 21344 carriage')" — a comparative answer is enough to class it.
- **Wheel arrangement** (if prototype deduction failed): "Count the big coupled drivers
  on one side, and whether there are small pivoting wheels ahead/behind them."
- **Blind centers** (steam, 3+ coupled axles): "Do the middle drivers have flanges?
  (zoom a side-on photo — blind drivers look like plain discs riding on the railhead)."
- **Stated radius:** "Does the listing/instructions/comments mention a minimum curve
  (R40/R56/R72) or 'runs on standard track'?" — designers often bury this in comments.
- **Motorization** (if relevant to the user's intent): "Designed for Powered Up, or
  static?"

Never substitute a guess for an unasked question on a **verdict-driving** field (width,
radius, arrangement). Fields that only affect nice-to-have rows may be marked
`❓ unknown` instead of asked.

## Run the comparison (procedure lives in fleet-dimensions.md — follow it, not this summary)

- Width class (6/7/8; 9+ = display-shelf risk) and the per-class target envelope.
- Nearest baseline(s) by length + width.
- Radius verdict: stated minimum wins; else steam → wheel-arrangement deduction,
  cars/diesels/electrics → length+width match. Mixed match ⇒ lean stricter.
- Parallel-main check: end throw / inswing / width penalty against the 64 mm budget at
  the layout's concentric pairs.
- Registration inputs: per-vehicle length (and weight, if known) feed the layout's
  dynamic train-identification system — no fixed consist ceiling; flag only a single
  vehicle that physically exceeds a siding.

## Output format (STRICT — nothing else)

Clarifying questions (previous section) happen BEFORE this output. The final answer then
contains exactly two things. No preamble, no methodology narration, no closing offer.

**1. One comparison table:**

| Property | Candidate | Nearest reference | Verdict |
| --- | --- | --- | --- |

Rows (skip a row only if truly inapplicable): Length (studs) · Width (studs) · Width
class · Target envelope fit · Wheel arrangement / rigid wheelbase (steam) or bogie layout
· Min radius (stated or deduced — say which) · Radius vs layout policy · Parallel-main
passing margin · Registration inputs (length; weight if known).

Verdict cells are short: `✅ fits`, `⚠️ tight — <why>`, `❌ exceeds — <why>`,
`❓ unknown — <what's missing>`.

**2. Pros and Cons lists:**

- **Pros:** concrete fit advantages, each tied to a reference or policy ("inside the
  8-wide envelope", "same class as 21344 carriages ⇒ known siding math").
- **Cons:** risks, overages, and unknowns — prefix unverifiable items with `Unknown:`
  ("Unknown: bogie pivot spacing — parallel margin is an estimate"). A designer claim
  that contradicts a calibrated prior goes here as a verify-before-trusting item.

Confidence discipline: never present a listing-derived or deduced number as measured;
the reference notes' confidence markers (✅ measured / ± reviews / ⏳ unbuilt) carry
through to verdicts.

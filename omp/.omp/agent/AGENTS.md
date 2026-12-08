# Global engineering principles

These apply across all projects unless a project's own CLAUDE.md overrides them.

## Local environment topology

- **`roadmap-svc` never runs locally on this machine.** It runs on `mack-studio-32`, reachable over Tailscale. A `localhost:9103` connection failure for it is expected on this machine, not a problem to debug — treat it the same as any other "unreachable, backstop will reconcile" case, never as a local-setup bug to fix.

- **Lego Train Automation hardware design docs live outside the monorepo**, at `~/Library/Mobile Documents/com~apple~CloudDocs/Documents/Lego Train Automation/` (iCloud Drive). This is the canonical source for the physical build referenced by `CodeFika/monorepo` issues #770 / #3644 (and their child epics): `lego-train-design-v2.md` and `lego-train-loco-carrier-board-v1.md` (target architecture — ESP-NOW gateway, TB6612FNG/DRV8874 H-bridge, onboard IMU), plus `lego_train_3_zone_bundle/` (sensor/switch/LED zone wiring + firmware plan) and `lego_train_train_node_bundle/` (onboard ESP32 train-node controller) and `Train Labs/` (hands-on bring-up labs — motor, PWM, LiPo power, dial control). Check here before assuming a hardware design detail is undocumented, and before drafting new train-automation epics/stories that touch firmware or wiring.

- **Printable label design aesthetic ("Spec Sheet")**: use the `label-maker` skill (`~/.claude/skills/label-maker/SKILL.md`) for any new printable label (Avery or custom size, any subject — minifigs, electronics components, etc). It gathers the physical spec and content fields before building, follows the design system at `~/Development/label-templates/LABEL-DESIGN-SYSTEM.md`, starts from the golden-example reference at `~/Development/label-templates/moc-label-golden-example.html` (Avery 8168, LEGO MOC build queue), and verifies the output with an actual PDF print test. Don't re-derive the look from scratch or skip the print-verification step — a Chrome headless print-to-pdf rounding quirk can silently leak a phantom near-blank page, which was only caught by actually rendering to PDF.

- **Never change `main` directly — branch first.** Any change to a **tracked** file — editing an existing one _or_ creating a new file that will be tracked — must be made on a feature branch and land via a PR; never commit it to `main` (or, in a worktree-based repo, the primary checkout). Keep `main` clean. Only untracked, local-only scratch files may be touched in place. Where a repo enforces this (a pre-commit hook and/or a git-worktree workflow), honor it — do the work in a worktree, not the primary checkout.

- **Tests come from the spec, not the implementation.** Derive tests from the requirements / acceptance criteria (and, for review, the diff) — never from reading the code under test and asserting what it already does. A test written to match the implementation passes by construction and proves nothing (the tautological-test trap). This is the single highest-value testing rule.

- **Vertical slices over horizontal layers.** Prefer one thin end-to-end capability (schema → API → UI → test) over building a whole layer across many features. Slices stay shippable and testable; layers accumulate unverified surface area.

- **Understand before coding; record-and-proceed, don't hard-block.** Investigate the relevant code/flow before designing a change. When there's no time to (a hotfix), record the gap explicitly ("no investigation — proceeding, rationale: …") and continue. Document the gap; don't let its absence silently stop or stub the work.

- **Never weaken a quality gate.** Build, type-check, and lint failures are hard fails. When a gate fails, fix the code or fix the gate — never bypass it (`--no-verify` and equivalents are off-limits unless explicitly authorized for that one invocation). Don't add "skip with reason" affordances; they accumulate exceptions instead of fixing the gate.

- **No silent stubs or silent failures.** Surface gaps, missing pieces, and errors loudly. Never claim work is done when it's stubbed, and never swallow an error to make a step appear to succeed.

- **E2E/Playwright covers user flows, not per-story functionality.** Do not require an end-to-end spec for every story — that's test sprawl that proves the same wiring over and over. Reserve Playwright E2E for whole user journeys, owned at the epic/flow level. Each *UI/frontend* story instead attaches **visual evidence** to its tracking issue — screenshot(s) and/or a short screen-capture video (e.g. captured via the Playwright MCP) showing the behavior actually working. Each *API/backend* story is proven by the standard unit + integration tests at the predefined mocking tiers (integration mocks the DB/boundary), not a per-story live-resource E2E. This does not loosen the permanent rule that *where an E2E does run, it uses real resources* — it changes only *whether each story is required to have one*.

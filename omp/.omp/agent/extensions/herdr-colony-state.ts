// Companion extension for the herdr-managed pi integration (herdr-agent-state.ts).
//
// herdr-agent-state.ts is managed by herdr and overwritten on updates — this file lives
// BESIDE it and never edits it (#3967 AC3). It adds:
//
//   1. The full 4-state vocabulary (AC1). When a pi agent run completes (agent_settled with
//      no agent_start within a grace window), it reports `done` via pane.report_agent.
//      herdr 0.9.5's reportable state enum is idle|working|blocked|unknown (verified:
//      `herdr api schema` + live rejection "unknown variant `done`"), so on a rejecting
//      server the report falls back to `idle` — herdr derives the done display state from
//      idle+unviewed ("done means idle and not yet seen"), so the dot still reads done
//      until viewed. When upstream herdr accepts reportable `done` (see
//      .pi-herd/research/3967-colony-state/upstream-issue.md), the same path reports it
//      directly.
//   2. Colony milestones on the dot (AC2). It tails the herd-lite run channel
//      (.pi-herd/runs/<stamp>/events.jsonl + status.json) and maps milestones:
//      dispatched → working "impl #N"; escalation / park → blocked with reason; merged →
//      done "merged". Story binding comes from the dispatch event's detail.sessionPath ==
//      this session's file — the channel the colony already emits, not transcript
//      re-derivation. Blocked milestones are emitted on pi's shared extension event bus as
//      `herdr:blocked` — the exact channel the managed extension subscribes to — because
//      herdr treats herdr:pi as the full-lifecycle authority for pi panes: a second
//      source's state report is accepted but cannot move the dot (verified live against
//      herdr 0.9.5). The companion also sends its own report_agent(blocked|working|done)
//      for the API surface (agent get / waits) and future herdr versions.
//   3. Milestone labels for the sidebar (AC4 companion): each milestone label also rides
//      the display-only `$colony` metadata token (pane.report_metadata), which applies
//      even while the managed integration holds lifecycle authority. The documented
//      states.toml snippet (.pi-herd/herd-lite.md) adds the $colony row + per-state
//      state_text colors.
//
// Install: cp .pi-herd/herdr-colony-state.ts ~/.pi/agent/extensions/herdr-colony-state.ts
// (see .pi-herd/herd-lite.md → "Colony state on the dots (operator config)").
//
// @ts-nocheck
import net from 'node:net'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, watch } from 'node:fs'

export const COLONY_SOURCE = 'colony:pi' // herdr docs: custom sources must not start with "herdr:"
export const COLONY_TOKEN = 'colony' // $colony sidebar token (1-32 ascii alnum/underscore/hyphen)
export const DONE_GRACE_MS = 30_000 // settled → done window ("with no continuation")
export const RUN_POLL_MS = 5_000 // run-channel tail + status.json poll cadence
export const RUN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000 // only tail recent run dirs

// ── Pure core (exported for .pi-herd/__tests__/herdr-colony-state.test.ts) ──────────────────────

/** Parse complete JSON lines from a chunk read at `offset`; a trailing partial line is held. */
export function parseJsonlTail(text, offset = 0) {
  const rows = []
  let i = offset
  while (i < text.length) {
    const nl = text.indexOf('\n', i)
    if (nl === -1) break
    const line = text.slice(i, nl).trim()
    i = nl + 1
    if (line) {
      try {
        rows.push(JSON.parse(line))
      } catch {
        // malformed line — verified channel appends are whole lines; skip, keep tailing
      }
    }
  }
  return { rows, nextOffset: i }
}

/** Story number embedded in a channel message ("impl-3967 …" or "… #3967 …"). */
export function extractStoryNumber(text) {
  const s = String(text || '')
  const m = s.match(/impl-(\d+)/) || s.match(/#(\d+)/)
  return m ? parseInt(m[1], 10) : null
}

/** PR number from the merge-confirmation row's command ("pr 42 mergedAt observed"). */
export function extractPrNumber(command) {
  const m = String(command || '').match(/pr (\d+)/)
  return m ? parseInt(m[1], 10) : null
}

/**
 * Map one raw events.jsonl row to a colony milestone, or null. Raw rows carry the
 * story/sessionPath binding on `detail` (extracted here — the retro normalizer does the
 * same: "it is EXTRACTED, not normalized"). Everything else is null by construction:
 * run-level infra_error (status-write-failed, …) and pane-death are intermediate
 * observations — the park (status.json parked[]) is the milestone that carries their
 * reason onto the dot.
 */
export function mapEventToMilestone(event) {
  const e = event || {}
  const detail = e.detail || {}
  if (
    e.kind === 'subagent' &&
    e.agentType === 'implementer' &&
    Number.isInteger(detail.story) &&
    typeof detail.sessionPath === 'string' &&
    detail.sessionPath.length > 0
  ) {
    return {
      type: 'dispatch',
      story: detail.story,
      sessionPath: detail.sessionPath,
      label: `impl #${detail.story}`,
    }
  }
  if (e.kind === 'escalation' && typeof e.message === 'string') {
    return {
      type: 'escalation',
      story: extractStoryNumber(e.message),
      label: `escalation: ${e.message.slice(0, 200)}`,
    }
  }
  if (e.kind === 'tool_call' && e.tool === 'gh-pr-merge-confirmed' && e.ok === true) {
    return { type: 'merged', story: null, label: 'merged' }
  }
  return null
}

/**
 * Milestone → report state machine (AC1/AC2). Injectable clock/timers/actions so tests
 * drive it deterministically; the extension wires the real ones in.
 *
 * Actions:
 *   { kind: "report", state, message }        → pane.report_agent (source colony:pi)
 *   { kind: "emit-blocked", active, label }   → pi.events "herdr:blocked" (managed ext reports it)
 *   { kind: "token", value }                  → pane.report_metadata $colony
 */
export class ColonyTracker {
  constructor({
    graceMs = DONE_GRACE_MS,
    schedule = (fn, ms) => setTimeout(fn, ms),
    cancel = h => clearTimeout(h),
    onAction = () => {},
  } = {}) {
    this.graceMs = graceMs
    this.schedule = schedule
    this.cancel = cancel
    this.onAction = onAction
    this.binding = null // { story, runDir }
    this.blockedActive = false
    this.doneReported = false
    this.graceHandle = null
    this.seenMilestones = new Set()
    this.seenParks = new Set()
  }

  isBound() {
    return this.binding !== null
  }

  emit(actions) {
    for (const a of actions) this.onAction(a)
    return actions
  }

  /** Blocked-with-reason actions shared by escalation and park milestones. */
  needsCareActions(label) {
    this.blockedActive = true
    this.cancelGrace()
    return [
      { kind: 'emit-blocked', active: true, label },
      { kind: 'report', state: 'blocked', message: label },
      { kind: 'token', value: label },
    ]
  }

  cancelGrace() {
    if (this.graceHandle !== null) {
      this.cancel(this.graceHandle)
      this.graceHandle = null
    }
  }

  /** dispatch/escalation/merged milestones (already story-attributed by the caller). */
  onMilestone(milestone) {
    const m = milestone || {}
    if (m.type === 'dispatch') {
      if (this.binding && this.binding.story !== m.story) return this.emit([]) // parallel wave, other story
      if (!this.binding) this.binding = { story: m.story, runDir: m.runDir }
      const key = m.type + '|' + m.label
      if (this.seenMilestones.has(key)) return this.emit([])
      this.seenMilestones.add(key)
      return this.emit([
        { kind: 'report', state: 'working', message: m.label },
        { kind: 'token', value: m.label },
      ])
    }
    if (!this.binding) return this.emit([])
    if (m.story !== null && m.story !== this.binding.story) return this.emit([]) // parallel wave, other story
    const key = m.type + '|' + m.label
    if (this.seenMilestones.has(key)) return this.emit([])
    this.seenMilestones.add(key)
    if (m.type === 'merged') {
      this.doneReported = true // settled — the grace-window done is no longer due
      this.cancelGrace()
      return this.emit([
        { kind: 'report', state: 'done', message: m.label },
        { kind: 'token', value: m.label },
      ])
    }
    // escalation — needs-care: blocked with reason
    return this.emit(this.needsCareActions(m.label))
  }

  /** Park milestone from status.json parked[] (parks emit no events.jsonl row). */
  onPark(story, reason) {
    if (!this.binding || this.binding.story !== story) return this.emit([])
    const label = `parked: ${reason}`
    if (this.seenParks.has(label)) return this.emit([])
    this.seenParks.add(label)
    return this.emit(this.needsCareActions(label))
  }

  /** AC1: run completed — settled with no continuation within the grace window. */
  onAgentSettled() {
    if (this.blockedActive || this.doneReported) return this.emit([]) // parked/settled keeps its state
    this.cancelGrace()
    this.graceHandle = this.schedule(() => {
      this.graceHandle = null
      if (this.blockedActive || this.doneReported) return
      this.doneReported = true
      this.emit([{ kind: 'report', state: 'done', message: undefined }])
    }, this.graceMs)
    return this.emit([])
  }

  /** New turn: cancel pending done; if a blocked milestone is active, rescue clears it. */
  onAgentStart() {
    this.cancelGrace()
    this.doneReported = false
    if (this.blockedActive) {
      this.blockedActive = false
      return this.emit([{ kind: 'emit-blocked', active: false, label: undefined }])
    }
    return this.emit([])
  }
}

/**
 * Resolve the colony run-channel base dirs (each contains <stamp>/events.jsonl):
 * explicit env override (alone), then <cwd>/.pi-herd/runs, then the primary checkout's
 * (worktrees' .pi-herd is a real or linked dir; the loop writes both). Deduped by realpath.
 */
export function resolveRunDirs(cwd, deps = {}) {
  const exists = deps.existsSync || existsSync
  const real = deps.realpathSync || realpathSync
  const gitCommonDir = deps.gitCommonDir || defaultGitCommonDir
  const dirs = []
  const push = d => {
    if (!d || typeof d !== 'string') return
    try {
      if (exists(d)) dirs.push(real(d))
    } catch {
      // unreadable — skip
    }
  }
  const override = process.env.HERDR_COLONY_RUNS_DIR
  if (override) {
    push(override)
    return dirs // explicit override — operator/test knob means exactly this dir
  }
  push(path.join(cwd, '.pi-herd', 'runs'))
  let common = null
  try {
    common = gitCommonDir(cwd)
  } catch {
    common = null
  }
  if (common) {
    if (!path.isAbsolute(common)) common = path.resolve(cwd, common)
    push(path.join(path.dirname(common), '.pi-herd', 'runs'))
  }
  const seen = new Set()
  return dirs.filter(d => (seen.has(d) ? false : (seen.add(d), true)))
}

function defaultGitCommonDir(cwd) {
  try {
    const out = execFileSync('git', ['rev-parse', '--git-common-dir'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return out.trim()
  } catch {
    return null
  }
}

function intFromEnv(name, dflt) {
  const n = parseInt(process.env[name] || '', 10)
  return Number.isInteger(n) && n > 0 ? n : dflt
}

// ── Extension wiring (runs inside pi; no side effects on import) ────────────────────────────────

/** One request/response exchange on the herdr unix socket (JSON line protocol). */
function sendOnce(socketEndpoint, request, timeoutMs) {
  return new Promise(resolve => {
    let settled = false
    const finish = res => {
      if (settled) return
      settled = true
      try {
        socket.destroy()
      } catch {
        // already gone
      }
      resolve(res)
    }
    let socket
    try {
      socket = net.createConnection(socketEndpoint)
    } catch (e) {
      return resolve({ ok: false, error: String(e) })
    }
    let buf = ''
    const t = setTimeout(() => finish({ ok: false, error: 'timeout' }), timeoutMs)
    t.unref?.()
    socket.on('error', e => finish({ ok: false, error: String(e) }))
    socket.on('connect', () => {
      try {
        socket.write(JSON.stringify(request) + '\n')
      } catch (e) {
        finish({ ok: false, error: String(e) })
      }
    })
    socket.on('data', d => {
      buf += d
      const nl = buf.indexOf('\n')
      if (nl === -1) return
      let parsed
      try {
        parsed = JSON.parse(buf.slice(0, nl))
      } catch {
        return
      }
      if (parsed && parsed.id === request.id) {
        finish(
          parsed.error
            ? { ok: false, error: parsed.error.message || JSON.stringify(parsed.error) }
            : { ok: true, response: parsed },
        )
      }
    })
    socket.on('end', () => finish({ ok: false, error: 'end' }))
  })
}

/** Response-aware socket reporter: the done→idle fallback needs the server's verdict. */
function createSocketReporter({ socketEndpoint, paneId, nextSeq, withSessionRef }) {
  // One retry for transport failures (mirrors the managed extension's double attempt);
  // the done→idle fallback decision uses the FINAL response.
  async function sendRequest(request) {
    const res = await sendOnce(socketEndpoint, request, 750)
    if (res.ok) return res
    return sendOnce(socketEndpoint, request, 1500)
  }

  function stateRequest(state, message) {
    return {
      id: `${COLONY_SOURCE}:s:${nextSeq()}:${Math.random().toString(36).slice(2)}`,
      method: 'pane.report_agent',
      params: withSessionRef({
        pane_id: paneId,
        source: COLONY_SOURCE,
        agent: 'pi',
        state,
        message,
        seq: nextSeq(),
      }),
    }
  }

  async function reportState(state, message) {
    const res = await sendRequest(stateRequest(state, message))
    if (state === 'done' && !res.ok && /unknown variant/i.test(String(res.error || ''))) {
      // herdr 0.9.5: `done` is not reportable (upstream issue filed, AC5). Fallback idle —
      // herdr derives the done display state from idle+unviewed.
      await sendRequest(stateRequest('idle', message))
    }
    return res
  }

  function reportToken(value) {
    return sendRequest({
      id: `${COLONY_SOURCE}:m:${nextSeq()}:${Math.random().toString(36).slice(2)}`,
      method: 'pane.report_metadata',
      params: {
        pane_id: paneId,
        source: COLONY_SOURCE,
        agent: 'pi',
        tokens: { [COLONY_TOKEN]: value },
      },
    })
  }

  return { reportState, reportToken }
}

/** herdr env gate — same triple as the managed extension; null when not inside herdr. */
function herdrEnvGate() {
  const HERDR_ENV = process.env.HERDR_ENV
  const socketPath = process.env.HERDR_SOCKET_PATH
  const paneId = process.env.HERDR_PANE_ID
  if (!(HERDR_ENV === '1' && socketPath && paneId)) return null // not inside herdr — inert
  return { socketPath, paneId }
}

/** Read status.json: refresh the in-flight pr map, feed parked[] to the tracker. */
function refreshRunStatus(runDir, tracker, inFlightRef) {
  let st = null
  try {
    st = JSON.parse(readFileSync(path.join(runDir, 'status.json'), 'utf8'))
  } catch {
    // no status yet
  }
  if (!st) return
  inFlightRef.current = Array.isArray(st.inFlight) ? st.inFlight : []
  if (Array.isArray(st.parked)) {
    for (const p of st.parked) {
      if (p && Number.isInteger(p.n) && typeof p.reason === 'string') tracker.onPark(p.n, p.reason)
    }
  }
}

/** Merge-confirmation attribution: PR → story via the bound run's inFlight entries. */
function storyForPr(inFlight, prNum) {
  const hit = inFlight.find(f => f && f.pr === prNum)
  if (hit && Number.isInteger(hit.story)) return hit.story
  const stories = inFlight.filter(f => f && Number.isInteger(f.story)).map(f => f.story)
  return stories.length === 1 ? stories[0] : null // sole in-flight candidate (single-story runs)
}

/** fs.watch accelerators (best effort; polling stays the deterministic path). */
function armRunWatchers(runsDirs, tailScan, watchers) {
  for (const w of watchers) {
    try {
      w.close()
    } catch {
      // already closed
    }
  }
  watchers.length = 0
  const add = d => {
    try {
      const w = watch(d, () => tailScan())
      w.unref?.()
      watchers.push(w)
    } catch {
      // watch unsupported — polling still runs
    }
  }
  for (const dir of runsDirs) {
    add(dir)
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) if (e.isDirectory()) add(path.join(dir, e.name))
  }
}

/** TUI session reference for report params (absolute file path preferred). */
function captureSessionRef(ctx, sessionFileRef) {
  let sessionId = undefined
  try {
    const f = ctx?.sessionManager?.getSessionFile?.()
    if (typeof f === 'string' && (path.posix.isAbsolute(f) || path.win32.isAbsolute(f)))
      sessionFileRef.current = f
  } catch {
    // no session ref yet
  }
  try {
    const id = ctx?.sessionManager?.getSessionId?.()
    if (typeof id === 'string' && id.length > 0) sessionId = id
  } catch {
    // no session id
  }
  return sessionId
}

/** Tails the run channel (events.jsonl + status.json) and feeds the tracker. */
function startRunChannel({ runsDirs, pollMs, tracker, sessionFileRef }) {
  const fileOffsets = new Map() // events.jsonl abs path → next byte offset
  const inFlightRef = { current: [] } // [{story, pr}] from the bound run's status.json

  function processRow(row, runDir) {
    const milestone = mapEventToMilestone(row)
    if (!milestone) return
    if (milestone.type === 'dispatch') {
      if (milestone.sessionPath !== sessionFileRef.current) return // another agent's row (parallel wave)
      milestone.runDir = runDir
      const wasBound = tracker.isBound()
      tracker.onMilestone(milestone)
      if (!wasBound && tracker.isBound()) refreshRunStatus(runDir, tracker, inFlightRef) // the park may have flushed in the same batch
      return
    }
    if (milestone.type === 'merged')
      milestone.story = storyForPr(inFlightRef.current, extractPrNumber(row.command))
    tracker.onMilestone(milestone)
  }

  function scanEventsFile(file, runDir) {
    let st
    try {
      st = statSync(file)
    } catch {
      return
    }
    if (st.mtimeMs < Date.now() - RUN_MAX_AGE_MS) return
    const prev = fileOffsets.get(file) || 0
    if (st.size < prev) fileOffsets.set(file, 0) // rewritten — re-read from start (dedupe in tracker)
    const start = fileOffsets.get(file) || 0
    if (st.size <= start) return
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      return
    }
    const { rows, nextOffset } = parseJsonlTail(text.slice(start), 0)
    if (nextOffset > 0) fileOffsets.set(file, start + nextOffset)
    for (const row of rows) processRow(row, runDir)
  }

  function scanRunsDir(dir) {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.isDirectory())
        scanEventsFile(path.join(dir, e.name, 'events.jsonl'), path.join(dir, e.name))
    }
  }

  function tailScan() {
    for (const dir of runsDirs) scanRunsDir(dir)
    if (tracker.isBound()) refreshRunStatus(tracker.binding.runDir, tracker, inFlightRef)
  }

  // Poll is the deterministic path; fs.watch is a best-effort accelerator (macOS watch is
  // non-recursive — watch each runs dir plus the run dirs known at arm time).
  const watchers = []
  armRunWatchers(runsDirs, tailScan, watchers)
  const interval = setInterval(() => tailScan(), pollMs)
  interval.unref?.()

  return {
    tailScan,
    stop() {
      clearInterval(interval)
      for (const w of watchers) {
        try {
          w.close()
        } catch {
          // already closed
        }
      }
    },
  }
}

export default function (pi) {
  const gate = herdrEnvGate()
  if (!gate) return
  if (!pi || typeof pi.on !== 'function' || !pi.events || typeof pi.events.emit !== 'function')
    return
  const { socketPath, paneId } = gate
  const socketEndpoint =
    process.platform === 'win32' && socketPath ? `\\\\.\\pipe\\${socketPath}` : socketPath
  const graceMs = intFromEnv('HERDR_COLONY_DONE_GRACE_MS', DONE_GRACE_MS)
  const pollMs = intFromEnv('HERDR_COLONY_POLL_MS', RUN_POLL_MS)

  let seqBase = Date.now() * 1000
  const nextSeq = () => ++seqBase

  const sessionFileRef = { current: undefined }
  let sessionId
  function withSessionRef(params) {
    if (sessionFileRef.current) return { ...params, agent_session_path: sessionFileRef.current }
    if (sessionId) return { ...params, agent_session_id: sessionId }
    return params
  }

  const { reportState, reportToken } = createSocketReporter({
    socketEndpoint,
    paneId,
    nextSeq,
    withSessionRef,
  })

  function execute(action) {
    switch (action.kind) {
      case 'emit-blocked':
        pi.events.emit('herdr:blocked', { active: action.active, label: action.label })
        break
      case 'report':
        void reportState(action.state, action.message)
        break
      case 'token':
        void reportToken(action.value)
        break
    }
  }

  const tracker = new ColonyTracker({
    graceMs,
    schedule: (fn, ms) => {
      const h = setTimeout(fn, ms)
      h.unref?.()
      return h
    },
    onAction: execute,
  })

  const channel = startRunChannel({
    runsDirs: resolveRunDirs(process.cwd()),
    pollMs,
    tracker,
    sessionFileRef,
  })

  let tuiActive = false

  pi.on('session_start', async (_event, ctx) => {
    // TUI only: RPC/JSON/print modes are headless (no PTY herdr can display) — same gate
    // as the managed extension.
    if (ctx?.mode !== 'tui') return
    tuiActive = true
    sessionId = captureSessionRef(ctx, sessionFileRef)
    channel.tailScan() // a resumed session may have a dispatch row already flushed
  })

  pi.on('agent_start', () => {
    if (!tuiActive) return
    tracker.onAgentStart()
  })

  pi.on('agent_settled', (_event, ctx) => {
    if (!tuiActive || ctx?.isIdle?.() !== true) return
    tracker.onAgentSettled()
  })
}

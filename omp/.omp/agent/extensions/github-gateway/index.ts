/**
 * Pi GitHub Gateway extension.
 *
 * Registers typed tools the LLM calls by name instead of shelling `gh` CLI.
 * Every call routes through the shared `@repo/github-gateway` instance — one
 * SRL limiter, one on-disk cache, inflight coalescing, retry policy.
 *
 * This fixes the secondary-rate-limit stampede: groom-epic's 8 parallel lenses
 * each shelling `gh` → 1 coalesced call. orchestrate-issue's multi-`gh` agent
 * prompts → typed tool calls through the shared limiter.
 */

import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'
import { GitHubGateway, GitHubOperations } from './gateway.bundle.js'

const MONOREPO_ROOT = '/Users/michaelmenard/Development/Monorepo'
const CACHE_DIR = `${MONOREPO_ROOT}/.cache/github-gateway`

// SRL-safe defaults: 20 req/min burst, 100ms min spacing, 5 concurrent.
const LIMITER_CONFIG = {
  name: 'github-gateway',
  reservoir: 20,
  reservoirRefreshAmount: 20,
  reservoirRefreshInterval: 60_000,
  minTime: 100,
  maxConcurrent: 5,
  enabled: true,
}

export default function githubGatewayExtension(pi: ExtensionAPI) {
  let gateway: GitHubGateway | null = null
  let ops: GitHubOperations | null = null

  function getOps(): GitHubOperations {
    if (!ops) {
      const token =
        process.env.DEV_LOOP_GH_TOKEN || process.env.GH_TOKEN || process.env.GITHUB_TOKEN
      if (!token)
        throw new Error(
          'GitHub token not found — set DEV_LOOP_GH_TOKEN, GH_TOKEN, or GITHUB_TOKEN',
        )

      gateway = new GitHubGateway({
        token,
        cacheDir: CACHE_DIR,
        limiterConfig: LIMITER_CONFIG,
      })
      ops = new GitHubOperations(gateway, 'CodeFika', 'monorepo', 4) // project number 4
    }
    return ops
  }

  // ── Read tools ──────────────────────────────────────────────────────────

  pi.registerTool({
    name: 'gh_get_issue',
    label: 'GitHub Get Issue',
    description: 'Fetch a GitHub issue by number. Returns number, title, state, body. Cached 5min.',
    parameters: Type.Object({
      number: Type.Number({ description: 'Issue number' }),
    }),
    async execute(_toolCallId, params) {
      const issue = await getOps().getIssue(params.number)
      return {
        content: [{ type: 'text', text: JSON.stringify(issue, null, 2) }],
        details: { issue },
      }
    },
  })

  pi.registerTool({
    name: 'gh_get_pr',
    label: 'GitHub Get PR',
    description: 'Fetch a PR by number. Returns state, merged, mergeable, head/base. Cached 15s.',
    parameters: Type.Object({
      number: Type.Number({ description: 'PR number' }),
    }),
    async execute(_toolCallId, params) {
      const pr = await getOps().getPr(params.number)
      return {
        content: [{ type: 'text', text: JSON.stringify(pr, null, 2) }],
        details: { pr },
      }
    },
  })

  pi.registerTool({
    name: 'gh_get_pr_checks',
    label: 'GitHub Get PR Checks',
    description:
      'Fetch check-run results for a commit SHA. Returns check names + conclusions. Cached 15s.',
    parameters: Type.Object({
      sha: Type.String({ description: 'Commit SHA' }),
    }),
    async execute(_toolCallId, params) {
      const checks = await getOps().getPrChecks(params.sha)
      return {
        content: [{ type: 'text', text: JSON.stringify(checks, null, 2) }],
        details: { checks },
      }
    },
  })

  pi.registerTool({
    name: 'gh_get_sub_issues',
    label: 'GitHub Get Sub-Issues',
    description: 'Fetch child issues for a parent epic. Cached 2min.',
    parameters: Type.Object({
      parent: Type.Number({ description: 'Parent issue number' }),
    }),
    async execute(_toolCallId, params) {
      const subs = await getOps().getSubIssues(params.parent)
      return {
        content: [{ type: 'text', text: JSON.stringify(subs, null, 2) }],
        details: { subs },
      }
    },
  })

  pi.registerTool({
    name: 'gh_get_blocked_by',
    label: 'GitHub Get Blocked-By',
    description: 'Fetch blockers for an issue. Cached 1min.',
    parameters: Type.Object({
      number: Type.Number({ description: 'Issue number' }),
    }),
    async execute(_toolCallId, params) {
      const blockers = await getOps().getBlockedBy(params.number)
      return {
        content: [{ type: 'text', text: JSON.stringify(blockers, null, 2) }],
        details: { blockers },
      }
    },
  })

  pi.registerTool({
    name: 'gh_find_pr_by_branch',
    label: 'GitHub Find PR by Branch',
    description: 'Find an open PR by head branch name. Returns null if none.',
    parameters: Type.Object({
      branch: Type.String({ description: 'Branch name' }),
    }),
    async execute(_toolCallId, params) {
      const pr = await getOps().findPrByBranch(params.branch)
      return {
        content: [{ type: 'text', text: pr ? JSON.stringify(pr, null, 2) : 'null' }],
        details: { pr },
      }
    },
  })

  pi.registerTool({
    name: 'gh_get_review_threads',
    label: 'GitHub Get Review Threads',
    description: 'Fetch unresolved review threads for a PR. Cached 30s.',
    parameters: Type.Object({
      pr: Type.Number({ description: 'PR number' }),
    }),
    async execute(_toolCallId, params) {
      const threads = await getOps().getReviewThreads(params.pr)
      return {
        content: [{ type: 'text', text: JSON.stringify(threads, null, 2) }],
        details: { threads },
      }
    },
  })

  // ── Mutation tools ───────────────────────────────────────────────────────

  pi.registerTool({
    name: 'gh_flip_board_status',
    label: 'GitHub Flip Board Status',
    description:
      'Set a Project V2 Status field for an issue (e.g. Ready, In Progress, Done, Needs attention). Not cached.',
    parameters: Type.Object({
      issue: Type.Number({ description: 'Issue number' }),
      status: Type.String({
        description: 'Status name (Ready, In Progress, Done, Needs attention)',
      }),
    }),
    async execute(_toolCallId, params) {
      await getOps().flipBoardStatus(params.issue, params.status)
      return {
        content: [
          { type: 'text', text: `Board status for #${params.issue} set to "${params.status}"` },
        ],
      }
    },
  })

  pi.registerTool({
    name: 'gh_arm_auto_merge',
    label: 'GitHub Arm Auto-Merge',
    description: 'Arm squash auto-merge for a PR (enablePullRequestAutoMerge). Not cached.',
    parameters: Type.Object({
      pr: Type.Number({ description: 'PR number' }),
    }),
    async execute(_toolCallId, params) {
      await getOps().armAutoMerge(params.pr)
      return {
        content: [
          { type: 'text', text: `Auto-merge armed for PR #${params.pr} (squash + delete-branch)` }
        ],
      }
    },
  })

  pi.registerTool({
    name: 'gh_resolve_thread',
    label: 'GitHub Resolve Review Thread',
    description: 'Resolve a PR review thread (resolveReviewThread). Not cached.',
    parameters: Type.Object({
      threadId: Type.String({ description: 'Review thread GraphQL node ID' }),
    }),
    async execute(_toolCallId, params) {
      await getOps().resolveThread(params.threadId)
      return {
        content: [{ type: 'text', text: `Thread ${params.threadId} resolved` }],
      }
    },
  })

  pi.registerTool({
    name: 'gh_reply_thread',
    label: 'GitHub Reply to Review Thread',
    description: 'Reply to a PR review thread. Not cached.',
    parameters: Type.Object({
      threadId: Type.String({ description: 'Review thread GraphQL node ID' }),
      body: Type.String({ description: 'Reply body (markdown)' }),
    }),
    async execute(_toolCallId, params) {
      await getOps().replyThread(params.threadId, params.body)
      return {
        content: [{ type: 'text', text: `Replied to thread ${params.threadId}` }],
      }
    },
  })

  pi.registerTool({
    name: 'gh_link_sub_issue',
    label: 'GitHub Link Sub-Issue',
    description: 'Link a child issue to a parent epic (addSubIssue). Not cached.',
    parameters: Type.Object({
      parent: Type.Number({ description: 'Parent issue number' }),
      child: Type.Number({ description: 'Child issue number' }),
    }),
    async execute(_toolCallId, params) {
      await getOps().linkSubIssue(params.parent, params.child)
      return {
        content: [
          { type: 'text', text: `Linked #${params.child} as sub-issue of #${params.parent}` }
        ],
      }
    },
  })

  pi.registerTool({
    name: 'gh_comment_issue',
    label: 'GitHub Comment on Issue',
    description: 'Post a comment on an issue. Not cached.',
    parameters: Type.Object({
      number: Type.Number({ description: 'Issue number' }),
      body: Type.String({ description: 'Comment body (markdown)' }),
    }),
    async execute(_toolCallId, params) {
      await getOps().commentIssue(params.number, params.body)
      return {
        content: [{ type: 'text', text: `Comment posted on #${params.number}` }],
      }
    },
  })

  pi.registerTool({
    name: 'gh_comment_pr',
    label: 'GitHub Comment on PR',
    description: 'Post a comment on a PR. Not cached.',
    parameters: Type.Object({
      number: Type.Number({ description: 'PR number' }),
      body: Type.String({ description: 'Comment body (markdown)' }),
    }),
    async execute(_toolCallId, params) {
      await getOps().commentPr(params.number, params.body)
      return {
        content: [{ type: 'text', text: `Comment posted on PR #${params.number}` }],
      }
    },
  })

  // ── Lifecycle: flush cache on shutdown ──────────────────────────────────

  pi.on('session_shutdown', async () => {
    if (gateway) {
      gateway.flush()
      await gateway.dispose()
    }
  })
}

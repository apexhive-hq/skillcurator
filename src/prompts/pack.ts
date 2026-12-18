export interface PromptTemplate {
  filename: string;
  title: string;
  description: string;
  content: string;
}

/**
 * Clean-room English multi-agent prompt pack designed for `skillcurator`.
 * Zero personal paths, zero host assumptions, 100% compatible with `agentskills.io` SKILL.md promotion.
 */
export const PROMPT_PACK: PromptTemplate[] = [
  {
    filename: 'draft-template.md',
    title: 'Staged Skill Draft Template',
    description: 'Canonical Markdown + YAML frontmatter template for agents submitting to .skillcurator/inbox/.',
    content: `---
name: lowercase-kebab-case-slug
description: Clear summary of what this skill solves and when an agent should load or invoke it.
tier: active # active | vault | policy
author_role: Specialist Role Name
platform: claude-code # claude-code | cursor | codex | gemini-cli | hermes | other
team: optional-team-or-swarm-name
owner_ref: optional-agent-or-session-id
tags: [domain, keyword]
---

# Title

## Scope and Trigger
Describe the exact task, symptom, or workflow condition where this module applies.

## Guardrails
- List strict prohibitions, failure boundaries, and non-bypass rules.
- Never hardcode API tokens, private keys, or personal home-directory paths.

## Procedure
1. Step-by-step shortest verified workflow.
2. Exact commands or tool boundaries checked against the current repository.

## Verification
- Objective pass/fail command or test check confirming the procedure succeeded.
`,
  },
  {
    filename: 'curator-charter.md',
    title: 'Cross-Agent Skill Curation Charter',
    description: 'Master operating charter for capturing active skills, cold vault fixes, and team policies safely.',
    content: `# Cross-Agent Skill Curation Charter

## Purpose
Capture hard-won operational knowledge from coding and research agents into durable, reusable modules without bloating startup context or leaking sensitive credentials.

## Core Rules
1. **Isolated Extractor Subagent First (Zero Context Pollution):**
   - Do **not** ask the main working agent to clutter its own active context by mining raw transcripts inline.
   - By default, the main agent or coordinator spawns a **fresh, isolated extractor subagent** (read-only over repository code and session/team transcripts; write access restricted strictly to staging into \`.skillcurator/inbox/\`).
   - This protects the main agent's working memory from context rot while giving the curation pipeline an unbiased, disk-verified audit of the entire team's execution. (Only fall back to inline extraction if the harness supports no subagents.)
2. **Staged Inbox Only (Fail-Closed Promotion):**
   - Extractors may only submit candidates to \`.skillcurator/inbox/\` (or via \`curator_stage\`).
   - Direct writes to production \`skills/\`, \`vault/\`, \`policies/\`, or global agent rules are prohibited; promotion requires explicit human review (\`skillcurator promote --approve\`).
3. **Zero Minimum Frequency (Cold Edge-Case Vault):**
   - Capture rare or one-off troubleshooting fixes alongside high-frequency workflows.
   - Classify high-frequency playbooks as \`tier: active\` (\`skills/\`) and rare/platform-specific fixes as \`tier: vault\` (\`vault/\`, searchable on demand via MCP/CLI at zero startup token cost).
4. **Reality Check Before Writing:**
   - Re-verify referenced file paths, CLI flags, and scripts against the current workspace on disk; do not serialize stale paths or speculative fixes from memory.
5. **Secret & Host Hygiene:**
   - Replace credentials with env var placeholders and host home directories with \`$HOME\` or \`<WORKSPACE_ROOT>\`.
   - Every staged draft must pass \`skillcurator lint\` with zero errors.
`,
  },
  {
    filename: 'swarm-dispatch.md',
    title: 'Multi-Agent Swarm Extraction Dispatch Prompt',
    description: 'Copy-paste prompt instructing a coordinator or main agent to spawn an isolated extractor subagent.',
    content: `# Swarm Skill Extraction Dispatch Prompt

Copy and send the prompt below to a main agent or coordinator:

\`\`\`text
Do NOT dump raw logs into your own active context. Instead, spawn a dedicated, isolated read-only extractor subagent (falling back to inline extraction only if your environment has no subagents):

Tell the extractor subagent:
1. Inspect the parent conversation transcript, any subagent/team worker logs (including completed workers), and current workspace files on disk strictly read-only. Never modify source code.
2. Stage drafts ONLY into \`.skillcurator/inbox/\` (via \`skillcurator stage\` or \`curator_stage\`). Never write directly to \`skills/\`, \`vault/\`, \`policies/\`, or global rules.
3. Decompose multi-agent teams completely:
   - Author a \`tier: policy\` draft capturing team coordination, handoff boundaries, write-lock isolation, and verification gates.
   - Author an independent \`tier: active\` or \`tier: vault\` draft for EVERY specialist worker's verified lessons and failure guardrails.
4. Classify accurately:
   - \`active\`: repeatable workflows needed across sessions.
   - \`vault\`: rare, environment-specific, or one-off edge-case fixes.
   - \`policy\`: multi-agent coordination and safety gates.
5. Include \`## Guardrails\` and \`## Verification\` sections in every draft, scrub all secrets and personal paths, run \`skillcurator lint\`, and return only a concise summary of staged drafts back to the main agent.
\`\`\`
`,
  },
  {
    filename: 'refiner-review.md',
    title: 'Refiner Agent Inbox Audit Prompt',
    description: 'Prompt for a dedicated clean Refiner agent to triage, deduplicate, and propose promotions.',
    content: `# Refiner Agent Audit Prompt

Copy and send the prompt below when reviewing pending candidates in \`.skillcurator/inbox/\`:

\`\`\`text
Inspect \`.skillcurator/INBOX.md\`, run \`skillcurator status --json\`, and audit every pending draft in \`.skillcurator/inbox/\`:

1. Run \`skillcurator lint\` across all pending drafts and flag any leaked paths, secrets, vague triggers, or missing verification checks.
2. Check duplicate overlap against existing \`skills/\`, \`vault/\`, and \`policies/\`. Propose merging overlapping drafts instead of promoting near-duplicates.
3. Recommend an explicit triage action for each pending candidate:
   - **Promote to \`active\`** (\`agentskills.io\` SKILL.md under \`skills/\`) for recurring high-value workflows.
   - **Promote to \`vault\`** (cold archive under \`vault/\`) for rare one-off fixes so active context stays lean.
   - **Promote to \`policy\`** (team governance under \`policies/\`) for swarm rules, and note any rules worth adding to \`AGENTS.md\`.
   - **Reject** stale, redundant, or unverified drafts.
4. Present the decision table to the human reviewer and wait for confirmation before running \`skillcurator promote <slug> --approve\` or \`skillcurator reject <slug> --approve\`.
\`\`\`
`,
  },
];

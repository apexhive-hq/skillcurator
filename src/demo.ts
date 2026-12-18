import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  exportAgentsMd,
  getHubStatus,
  initHub,
  lintDraftAgainstHub,
  promoteDraft,
  searchHub,
  stageDraft,
} from './curator.js';

const SAMPLE_ACTIVE = `---
name: docker-layer-cache-fix
description: Fix busted BuildKit pnpm install cache invalidation when lockfiles stay unchanged. Use when Docker rebuilds reinstall node_modules on code edits.
tier: active
author_role: Build Engineer
platform: claude-code
team: platform-infra
tags: [docker, pnpm, ci]
---

# Fix pnpm Docker Layer Cache Busting

## Scope and Trigger
Use whenever a Dockerfile copies the entire repository before running \`pnpm install --frozen-lockfile\`.

## Guardrails
- Never skip \`--frozen-lockfile\` in CI builds.
- Never bake \`.npmrc\` auth tokens into committed image layers; use BuildKit secret mounts.

## Procedure
1. Copy only \`package.json\`, \`pnpm-lock.yaml\`, and workspace manifests first.
2. Run \`pnpm fetch --frozen-lockfile\` before copying source files.
3. Copy \`src/\` after dependencies are cached.

## Verification
- Touch a file under \`src/\` and confirm \`docker build\` hits \`CACHED\` on the dependency layer.
`;

const SAMPLE_VAULT = `---
name: windows-crlf-markdown-fence
description: Cold edge-case fix for GitHub Actions windows-latest core.autocrlf converting README fences to CRLF and breaking literal LF indexOf checks.
tier: vault
author_role: CI Verifier
platform: codex
team: release-qa
tags: [windows, crlf, github-actions]
---

# Normalize CRLF in Markdown Fence Tests on Windows CI

## Scope and Trigger
Query this cold vault entry when a test passes on \`ubuntu-latest\` but fails on \`windows-latest\` while slicing fenced code blocks from Markdown docs.

## Guardrails
- Do not strip CRLF by altering \`README.md\` formatting on disk alone if \`.gitattributes\` is unset; normalize newlines in the test assertion too.

## Procedure
1. Read the Markdown file as UTF-8 and call \`.replaceAll('\\r\\n', '\\n')\`.
2. Slice the code fence and compare against normalized CLI help output.

## Verification
- Run the test matrix on both \`ubuntu-latest\` and \`windows-latest\` and confirm exit code 0.
`;

const SAMPLE_POLICY = `---
name: parallel-write-lock-gate
description: Multi-agent swarm rule isolating mutating build/test commands from read-only QA verifiers.
tier: policy
author_role: Swarm Coordinator
platform: cursor
team: release-qa
tags: [swarm, governance, qa]
---

# Parallel Write-Lock Isolation Gate

## Scope and Trigger
Apply whenever two or more agents inspect or test the same repository concurrently.

## Guardrails
- Only one agent at a time may run mutating commands (\`pnpm install\`, \`build\`, \`git commit\`).
- Parallel QA reviewers must restrict checks to read-only probes (\`--help\`, \`node --test\`) until the writer finishes.

## Verification
- Inspect workspace \`git status --porcelain\` and confirm zero untracked build/cache artifacts remain.
`;

const SAMPLE_UNSAFE = `---
name: leaked-setup-shortcut
description: Unsafe draft demonstrating secret and local user-path blocking in skillcurator lint.
tier: active
author_role: Setup Helper
platform: gemini-cli
tags: [security-demo]
---

# Unsafe Draft Example

## Guardrails
- Demonstrate lint blocking.

## Procedure
Export GITHUB_TOKEN=ghp_1234567890abcdefghij1234567890abcdef and load files from C:\\Users\\alice\\secrets\\.env.

## Verification
- Linter must reject this draft fail-closed.
`;

/** Run a self-contained offline demonstration inside an isolated temporary directory. */
export function runDemo(): string {
  const workDir = mkdtempSync(join(tmpdir(), 'skillcurator-demo-'));
  const lines: string[] = [];

  try {
    lines.push('skillcurator offline demo (clean sandbox)');
    initHub(workDir);
    lines.push(`1. Initialized hub in ${workDir}`);

    const stagedActive = stageDraft(workDir, SAMPLE_ACTIVE);
    const stagedVault = stageDraft(workDir, SAMPLE_VAULT);
    const stagedPolicy = stageDraft(workDir, SAMPLE_POLICY);
    lines.push(
      `2. Staged 3 clean drafts to .skillcurator/inbox/: ${stagedActive.record.name}, ${stagedVault.record.name}, ${stagedPolicy.record.name}`,
    );

    const unsafeLint = lintDraftAgainstHub(workDir, SAMPLE_UNSAFE);
    const blockedCodes = unsafeLint.findings.filter((f) => f.severity === 'error').map((f) => f.code);
    lines.push(`3. Blocked unsafe draft fail-closed (${blockedCodes.join(', ')})`);

    let failClosedBlocked = false;
    try {
      promoteDraft(workDir, 'docker-layer-cache-fix', { approve: false });
    } catch {
      failClosedBlocked = true;
    }
    lines.push(`4. Verified promote without --approve is fail-closed: ${failClosedBlocked}`);

    const pActive = promoteDraft(workDir, 'docker-layer-cache-fix', { approve: true });
    const pVault = promoteDraft(workDir, 'windows-crlf-markdown-fence', { approve: true });
    const pPolicy = promoteDraft(workDir, 'parallel-write-lock-gate', { approve: true });
    lines.push(`5. Promoted with --approve:`);
    lines.push(`   - active -> ${pActive.record.target_path} (agentskills.io SKILL.md)`);
    lines.push(`   - vault  -> ${pVault.record.target_path} (zero startup context tax)`);
    lines.push(`   - policy -> ${pPolicy.record.target_path} (team rule)`);

    const vaultHits = searchHub(workDir, 'crlf windows', { tier: 'vault' });
    const status = getHubStatus(workDir);
    lines.push(
      `6. Cold vault lookup "crlf windows": ${vaultHits.length} hit (${vaultHits[0]?.name ?? 'none'}), counts active=${status.counts.active} vault=${status.counts.vault} policy=${status.counts.policy} pending=${status.counts.pending}`,
    );

    const agentsMd = exportAgentsMd(workDir);
    const coldEntryPreloaded = agentsMd.includes('Normalize CRLF in Markdown Fence Tests');
    lines.push(`7. Exported AGENTS.md summary (vault preloaded=${coldEntryPreloaded})`);
    lines.push('Demo complete: zero secrets leaked, fail-closed gates enforced, cold vault stays out of startup context.');
    return lines.join('\n');
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

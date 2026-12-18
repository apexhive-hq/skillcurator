---
name: parallel-write-lock-gate
description: Swarm coordination rule keeping build, test, and git commit mutations single-writer while parallel QA verifiers run read-only checks.
tier: policy
author_role: Swarm Coordinator
platform: cursor
team: release-qa
tags: [swarm, governance, qa]
---

# Parallel Write-Lock Isolation Gate

## Scope and Trigger
Apply whenever multiple subagents or reviewers inspect the same working tree simultaneously.

## Guardrails
- Only one designated writer may run mutating build, lockfile install, or git operations in a repository at any time.
- Concurrent QA reviewers must stick to read-only inspection and non-mutating probes.

## Verification
- Run `git status --porcelain` after the verification wave and confirm zero leftover untracked cache directories.

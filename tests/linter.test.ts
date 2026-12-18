import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lintDraftContent } from '../src/linter.js';
import type { LedgerRecord } from '../src/types.js';

const VALID_DOC = `---
name: clean-ci-guard
description: Ensure deterministic builds by enforcing frozen lockfiles across Node CI jobs.
tier: active
author_role: Release Engineer
platform: claude-code
tags: [ci, pnpm]
---

# Clean CI Guard

## Guardrails
- Never skip frozen lockfiles.

## Verification
- Run pnpm install --frozen-lockfile and verify exit code 0.
`;

test('linter passes valid active draft with zero errors or warnings', () => {
  const res = lintDraftContent(VALID_DOC);
  assert.equal(res.ok, true);
  assert.equal(res.errors, 0);
  assert.equal(res.warnings, 0);
  assert.equal(res.metadata?.name, 'clean-ci-guard');
});

test('linter blocks secret tokens and personal home paths', () => {
  const dirty = `${VALID_DOC}\nexport TOKEN=ghp_1234567890abcdefghij1234567890abcdef\npath=C:\\Users\\bob\\notes.md\nmac=/Users/alice/.ssh/id_rsa\n`;
  const res = lintDraftContent(dirty);
  assert.equal(res.ok, false);
  const codes = new Set(res.findings.map((f) => f.code));
  assert.equal(codes.has('secret-github-pat'), true);
  assert.equal(codes.has('path-windows-user'), true);
  assert.equal(codes.has('path-macos-user'), true);
});

test('linter allows sanitized placeholder paths', () => {
  const safe = `${VALID_DOC}\nPlace config under \`$HOME/.config/app.json\` or \`C:\\Users\\<USER>\\workspace\`.\n`;
  const res = lintDraftContent(safe);
  assert.equal(res.ok, true);
  assert.equal(res.errors, 0);
});

test('linter detects invalid slug and invalid tier', () => {
  const bad = VALID_DOC
    .replace('name: clean-ci-guard', 'name: Bad_Upper_Name')
    .replace('tier: active', 'tier: unknown_tier');
  const res = lintDraftContent(bad);
  assert.equal(res.ok, false);
  const codes = new Set(res.findings.map((f) => f.code));
  assert.equal(codes.has('slug-invalid'), true);
  assert.equal(codes.has('tier-invalid'), true);
});

test('linter warns when Guardrails or Verification sections are missing', () => {
  const minimal = `---
name: minimal-note
description: Short note covering minimal skill fields without standard headings.
tier: vault
author_role: Researcher
platform: codex
---

Just a quick paragraph.
`;
  const res = lintDraftContent(minimal);
  assert.equal(res.ok, true);
  assert.equal(res.warnings >= 2, true);
});

test('linter flags overlapping candidate against existing ledger entries', () => {
  const existing: LedgerRecord[] = [
    {
      id: 1,
      name: 'frozen-lockfile-ci-guard',
      tier: 'active',
      status: 'approved',
      author_role: 'Build Lead',
      platform: 'claude-code',
      team: 'infra',
      owner_ref: '',
      description: 'Ensure deterministic builds by enforcing frozen lockfiles across Node CI jobs.',
      tags: ['ci'],
      digest: 'abc',
      draft_path: '.skillcurator/inbox/frozen-lockfile-ci-guard.md',
      target_path: 'skills/frozen-lockfile-ci-guard/SKILL.md',
      archive_path: null,
      reviewer_note: null,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      reviewed_at: '2026-12-01T00:00:00Z',
    },
  ];
  const res = lintDraftContent(VALID_DOC, existing);
  assert.equal(res.duplicates.length, 1);
  assert.equal(res.duplicates[0]?.name, 'frozen-lockfile-ci-guard');
  assert.ok((res.duplicates[0]?.similarity ?? 0) >= 0.55);
});

test('linter strips UTF-8 BOM and blocks forward-slash Windows paths, ghs_ tokens, and JSON Bearer headers', () => {
  const withBom = `\uFEFF${VALID_DOC}`;
  const bomRes = lintDraftContent(withBom);
  assert.equal(bomRes.ok, true);

  const forwardSlashAndSecrets = `${VALID_DOC}
path=C:/Users/alice/workspace/notes.md
app_token=ghs_1234567890abcdefghij1234567890abcdef
{"authorization": "Bearer supersecretvalue12345"}
`;
  const dirtyRes = lintDraftContent(forwardSlashAndSecrets);
  assert.equal(dirtyRes.ok, false);
  const codes = new Set(dirtyRes.findings.map((f) => f.code));
  assert.equal(codes.has('path-windows-user'), true);
  assert.equal(codes.has('secret-github-pat'), true);
  assert.equal(codes.has('secret-bearer'), true);
});

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  exportAgentsMd,
  getHubStatus,
  initHub,
  promoteDraft,
  rejectDraft,
  resolveSafeChild,
  searchHub,
  stageDraft,
} from '../src/index.js';

const ACTIVE_SAMPLE = `---
name: fast-build-cache
description: Reuse dependency caches cleanly without stale artifact contamination.
tier: active
author_role: Build Specialist
platform: cursor
team: infra
tags: [build, cache]
---

# Fast Build Cache

## Guardrails
- Always isolate build caches per workspace lockfile hash.

## Verification
- Confirm cache hit and zero untracked files.
`;

const VAULT_SAMPLE = `---
name: obscure-tls-proxy-quirk
description: Cold fix for corporate proxy TLS inspection breaking Node fetch unless NODE_EXTRA_CA_CERTS is set.
tier: vault
author_role: Network Debugger
platform: codex
tags: [tls, proxy, node]
---

# Corporate TLS Proxy Fix

## Guardrails
- Never disable TLS certificate verification globally with NODE_TLS_REJECT_UNAUTHORIZED=0.

## Verification
- Confirm HTTPS fetch succeeds with strict verification enabled.
`;

test('stage, fail-closed promote, cold vault separation, and reject lifecycle', () => {
  const hub = mkdtempSync(join(tmpdir(), 'sc-unit-'));
  try {
    initHub(hub);
    stageDraft(hub, ACTIVE_SAMPLE);
    stageDraft(hub, VAULT_SAMPLE);

    assert.throws(() => promoteDraft(hub, 'fast-build-cache', { approve: false }), /fail-closed/i);

    const pActive = promoteDraft(hub, 'fast-build-cache', { approve: true, note: 'Reviewed cleanly' });
    assert.equal(pActive.record.status, 'approved');
    assert.equal(existsSync(join(hub, 'skills', 'fast-build-cache', 'SKILL.md')), true);
    assert.equal(existsSync(join(hub, '.skillcurator', 'inbox', 'fast-build-cache.md')), false);

    const skillContent = readFileSync(join(hub, 'skills', 'fast-build-cache', 'SKILL.md'), 'utf8');
    assert.match(skillContent, /^---\nname: fast-build-cache\n/);
    assert.match(skillContent, /source_digest:/);

    const pVault = promoteDraft(hub, 'obscure-tls-proxy-quirk', { approve: true });
    assert.equal(pVault.record.tier, 'vault');
    assert.equal(existsSync(join(hub, 'vault', 'obscure-tls-proxy-quirk', 'SKILL.md')), true);

    const agentsMd = exportAgentsMd(hub);
    assert.match(agentsMd, /fast-build-cache/);
    assert.equal(agentsMd.includes('NODE_EXTRA_CA_CERTS'), false);

    const hits = searchHub(hub, 'tls proxy', { tier: 'vault' });
    assert.equal(hits.length, 1);
    assert.equal(hits[0]?.name, 'obscure-tls-proxy-quirk');

    // Stage and reject another draft
    stageDraft(
      hub,
      ACTIVE_SAMPLE.replace('fast-build-cache', 'temp-draft-to-reject').replace('Reuse dependency caches', 'Temporary candidate to test rejection workflow'),
    );
    assert.throws(() => rejectDraft(hub, 'temp-draft-to-reject', { approve: false }), /--approve/);
    const rej = rejectDraft(hub, 'temp-draft-to-reject', { approve: true, note: 'Superseded' });
    assert.equal(rej.record.status, 'rejected');

    const st = getHubStatus(hub);
    assert.deepEqual(st.counts, { pending: 0, active: 1, vault: 1, policy: 0, rejected: 1 });
  } finally {
    rmSync(hub, { recursive: true, force: true });
  }
});

test('resolveSafeChild rejects path traversal and null bytes', () => {
  const base = join(tmpdir(), 'sc-safe-base');
  assert.throws(() => resolveSafeChild(base, '../escape.md'), /escapes hub directory/i);
  assert.throws(() => resolveSafeChild(base, 'sub/../../outside'), /escapes hub directory/i);
  assert.throws(() => resolveSafeChild(base, 'bad\0file.md'), /Invalid relative path/);
});

test('promoteDraft rejects tampered frontmatter name diverging from ledger slug', () => {
  const hub = mkdtempSync(join(tmpdir(), 'sc-slug-mismatch-'));
  try {
    initHub(hub);
    stageDraft(hub, ACTIVE_SAMPLE);
    const inboxFile = join(hub, '.skillcurator', 'inbox', 'fast-build-cache.md');
    const tampered = readFileSync(inboxFile, 'utf8').replace('name: fast-build-cache', 'name: hijacked-slug');
    writeFileSync(inboxFile, tampered, 'utf8');
    assert.throws(() => promoteDraft(hub, 'fast-build-cache', { approve: true }), /does not match ledger slug/);
  } finally {
    rmSync(hub, { recursive: true, force: true });
  }
});

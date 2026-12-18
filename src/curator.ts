import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type {
  HubStatus,
  LedgerRecord,
  LintResult,
  SearchHit,
  SkillTier,
} from './types.js';
import {
  normalizeNewlines,
  parseFrontmatterDocument,
  renderAgentSkillMd,
  renderDraftDocument,
  sha256Text,
} from './frontmatter.js';
import {
  getHubPaths,
  getLedgerRecord,
  listLedgerRecords,
  markReviewedRecord,
  openLedgerDb,
  resolveSafeChild,
  syncMarkdownViews,
  upsertStagedRecord,
} from './ledger.js';
import { lintDraftContent } from './linter.js';
import { PROMPT_PACK } from './prompts/pack.js';

function toPosixRelative(fromDir: string, toPath: string): string {
  return relative(fromDir, toPath).replaceAll('\\', '/');
}

/** Initialize a clean `skillcurator` hub workspace (idempotent). */
export function initHub(hubRoot: string, opts: { withPrompts?: boolean } = {}): {
  hub: string;
  createdDirs: string[];
  promptsWritten: string[];
} {
  const paths = getHubPaths(hubRoot);
  const dirs = [
    paths.stateDir,
    paths.inboxDir,
    paths.archiveDir,
    paths.skillsDir,
    paths.vaultDir,
    paths.policiesDir,
  ];
  const createdDirs: string[] = [];
  for (const dir of dirs) {
    if (!existsSync(dir)) createdDirs.push(toPosixRelative(paths.root, dir));
    mkdirSync(dir, { recursive: true });
  }

  const db = openLedgerDb(paths);
  try {
    syncMarkdownViews(paths, listLedgerRecords(db));
  } finally {
    db.close();
  }

  const promptsWritten = opts.withPrompts === false ? [] : exportPrompts(paths.promptsDir);
  return { hub: paths.root, createdDirs, promptsWritten };
}

/** Write the clean-room English prompt pack templates into `destDir`. */
export function exportPrompts(destDir: string): string[] {
  mkdirSync(destDir, { recursive: true });
  const written: string[] = [];
  for (const tpl of PROMPT_PACK) {
    const outPath = resolveSafeChild(destDir, tpl.filename);
    writeFileSync(outPath, `${normalizeNewlines(tpl.content).trimEnd()}\n`, 'utf8');
    written.push(outPath);
  }
  return written;
}

/** Lint an arbitrary draft string or file against a hub's existing ledger records. */
export function lintDraftAgainstHub(hubRoot: string, rawContent: string): LintResult {
  const paths = getHubPaths(hubRoot);
  let records: LedgerRecord[] = [];
  if (existsSync(paths.dbPath)) {
    const db = openLedgerDb(paths);
    try {
      records = listLedgerRecords(db);
    } finally {
      db.close();
    }
  }
  return lintDraftContent(rawContent, records);
}

/**
 * Validate and stage a candidate Markdown draft inside `.skillcurator/inbox/`.
 * Never writes into production `skills/`, `vault/`, or `policies/` directly.
 */
export function stageDraft(
  hubRoot: string,
  rawContent: string,
): { record: LedgerRecord; lint: LintResult; stagedFile: string } {
  initHub(hubRoot, { withPrompts: false });
  const paths = getHubPaths(hubRoot);

  const db = openLedgerDb(paths);
  try {
    const existing = listLedgerRecords(db);
    const lint = lintDraftContent(rawContent, existing);
    if (!lint.ok || !lint.metadata) {
      const detail = lint.findings
        .filter((f) => f.severity === 'error')
        .map((f) => `[${f.code}] ${f.message}`)
        .join('; ');
      throw new Error(`Stage blocked by linter: ${detail}`);
    }

    const parsed = parseFrontmatterDocument(rawContent);
    const canonicalDraft = renderDraftDocument(lint.metadata, parsed.body);
    const digest = sha256Text(canonicalDraft);
    const stagedAbsPath = resolveSafeChild(paths.inboxDir, `${lint.metadata.name}.md`);
    writeFileSync(stagedAbsPath, canonicalDraft, 'utf8');

    const nowIso = new Date().toISOString();
    const record = upsertStagedRecord(
      db,
      lint.metadata,
      digest,
      toPosixRelative(paths.root, stagedAbsPath),
      nowIso,
    );
    syncMarkdownViews(paths, listLedgerRecords(db));
    return { record, lint, stagedFile: stagedAbsPath };
  } finally {
    db.close();
  }
}

/**
 * Promote a pending candidate from `.skillcurator/inbox/` into `skills/`, `vault/`, or `policies/`.
 * Fail-closed: `approve` MUST be `true` and candidate must still pass security linting.
 */
export function promoteDraft(
  hubRoot: string,
  slug: string,
  opts: { approve: boolean; tierOverride?: SkillTier; note?: string },
): { record: LedgerRecord; targetFile: string; archiveFile: string } {
  if (!opts.approve) {
    throw new Error('Promotion is fail-closed: pass --approve after human review.');
  }

  const paths = getHubPaths(hubRoot);
  if (!existsSync(paths.dbPath)) {
    throw new Error(`Hub not initialized at ${paths.root}`);
  }

  const db = openLedgerDb(paths);
  try {
    const record = getLedgerRecord(db, slug);
    if (!record) {
      throw new Error(`Draft "${slug}" not found in ledger.`);
    }
    if (record.status !== 'pending') {
      throw new Error(`Draft "${slug}" is already ${record.status}; stage an updated draft first.`);
    }

    const draftAbsPath = resolveSafeChild(paths.root, record.draft_path);
    if (!existsSync(draftAbsPath)) {
      throw new Error(`Staged draft file missing: ${record.draft_path}`);
    }

    const raw = readFileSync(draftAbsPath, 'utf8');
    const otherRecords = listLedgerRecords(db).filter((r) => r.name !== slug);
    const lint = lintDraftContent(raw, otherRecords);
    if (!lint.ok || !lint.metadata) {
      const detail = lint.findings
        .filter((f) => f.severity === 'error')
        .map((f) => `[${f.code}] ${f.message}`)
        .join('; ');
      throw new Error(`Promotion blocked by linter: ${detail}`);
    }
    if (lint.metadata.name !== slug) {
      throw new Error(
        `Promotion blocked: staged draft frontmatter name "${lint.metadata.name}" does not match ledger slug "${slug}". Re-stage the draft first.`,
      );
    }

    const parsed = parseFrontmatterDocument(raw);
    const finalTier = opts.tierOverride ?? lint.metadata.tier;
    const finalMeta = { ...lint.metadata, tier: finalTier };
    const nowIso = new Date().toISOString();
    const digest = sha256Text(raw);

    let targetAbsPath: string;
    if (finalTier === 'active') {
      const skillDir = resolveSafeChild(paths.skillsDir, slug);
      mkdirSync(skillDir, { recursive: true });
      targetAbsPath = join(skillDir, 'SKILL.md');
    } else if (finalTier === 'vault') {
      const vaultDir = resolveSafeChild(paths.vaultDir, slug);
      mkdirSync(vaultDir, { recursive: true });
      targetAbsPath = join(vaultDir, 'SKILL.md');
    } else {
      mkdirSync(paths.policiesDir, { recursive: true });
      targetAbsPath = resolveSafeChild(paths.policiesDir, `${slug}.md`);
    }

    const outputMd = renderAgentSkillMd(finalMeta, parsed.body, nowIso, digest);
    writeFileSync(targetAbsPath, outputMd, 'utf8');

    const dateStamp = nowIso.slice(0, 10);
    const archiveAbsPath = resolveSafeChild(paths.archiveDir, `${dateStamp}--${slug}.md`);
    mkdirSync(paths.archiveDir, { recursive: true });
    renameSync(draftAbsPath, archiveAbsPath);

    const updated = markReviewedRecord(db, slug, {
      status: 'approved',
      tier: finalTier,
      targetRelPath: toPosixRelative(paths.root, targetAbsPath),
      archiveRelPath: toPosixRelative(paths.root, archiveAbsPath),
      note: opts.note,
      reviewedAt: nowIso,
    });
    syncMarkdownViews(paths, listLedgerRecords(db));
    return { record: updated, targetFile: targetAbsPath, archiveFile: archiveAbsPath };
  } finally {
    db.close();
  }
}

/** Reject a pending draft and archive it for traceability (requires `approve: true`). */
export function rejectDraft(
  hubRoot: string,
  slug: string,
  opts: { approve: boolean; note?: string },
): { record: LedgerRecord; archiveFile: string } {
  if (!opts.approve) {
    throw new Error('Rejection modifies ledger state: pass --approve to confirm.');
  }

  const paths = getHubPaths(hubRoot);
  if (!existsSync(paths.dbPath)) {
    throw new Error(`Hub not initialized at ${paths.root}`);
  }

  const db = openLedgerDb(paths);
  try {
    const record = getLedgerRecord(db, slug);
    if (!record) throw new Error(`Draft "${slug}" not found in ledger.`);
    if (record.status !== 'pending') {
      throw new Error(`Draft "${slug}" is already ${record.status}.`);
    }

    const draftAbsPath = resolveSafeChild(paths.root, record.draft_path);
    const nowIso = new Date().toISOString();
    const archiveAbsPath = resolveSafeChild(paths.archiveDir, `${nowIso.slice(0, 10)}--rejected--${slug}.md`);
    mkdirSync(paths.archiveDir, { recursive: true });
    if (existsSync(draftAbsPath)) {
      renameSync(draftAbsPath, archiveAbsPath);
    }

    const updated = markReviewedRecord(db, slug, {
      status: 'rejected',
      targetRelPath: null,
      archiveRelPath: toPosixRelative(paths.root, archiveAbsPath),
      note: opts.note,
      reviewedAt: nowIso,
    });
    syncMarkdownViews(paths, listLedgerRecords(db));
    return { record: updated, archiveFile: archiveAbsPath };
  } finally {
    db.close();
  }
}

/** Return hub counts, pending queue, and recent ledger activity. */
export function getHubStatus(hubRoot: string): HubStatus {
  const paths = getHubPaths(hubRoot);
  if (!existsSync(paths.dbPath)) {
    return {
      hub: paths.root,
      initialized: false,
      counts: { pending: 0, active: 0, vault: 0, policy: 0, rejected: 0 },
      pending: [],
      recent: [],
    };
  }

  const db = openLedgerDb(paths);
  try {
    const records = listLedgerRecords(db);
    const pending = records.filter((r) => r.status === 'pending');
    const approved = records.filter((r) => r.status === 'approved');
    return {
      hub: paths.root,
      initialized: true,
      counts: {
        pending: pending.length,
        active: approved.filter((r) => r.tier === 'active').length,
        vault: approved.filter((r) => r.tier === 'vault').length,
        policy: approved.filter((r) => r.tier === 'policy').length,
        rejected: records.filter((r) => r.status === 'rejected').length,
      },
      pending,
      recent: records.slice(0, 20),
    };
  } finally {
    db.close();
  }
}

/**
 * Search curated `active`, cold `vault`, and `policy` entries (optionally including `pending` inbox)
 * without loading unmatching cold entries into agent context.
 */
export function searchHub(
  hubRoot: string,
  query: string,
  opts: { tier?: SkillTier; includePending?: boolean; limit?: number } = {},
): SearchHit[] {
  const paths = getHubPaths(hubRoot);
  if (!existsSync(paths.dbPath)) return [];

  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  const limit = Math.max(1, Math.min(50, opts.limit ?? 10));

  const db = openLedgerDb(paths);
  try {
    const records = listLedgerRecords(db).filter((r) => {
      if (opts.tier && r.tier !== opts.tier) return false;
      if (r.status === 'rejected') return false;
      if (!opts.includePending && r.status !== 'approved') return false;
      return true;
    });

    const hits: SearchHit[] = [];
    for (const r of records) {
      const relPath = r.target_path ?? r.draft_path;
      const absPath = resolveSafeChild(paths.root, relPath);
      const body = existsSync(absPath) ? normalizeNewlines(readFileSync(absPath, 'utf8')) : '';
      const haystack = `${r.name} ${r.description} ${r.tags.join(' ')} ${r.author_role} ${r.team} ${body}`.toLowerCase();

      let score = 0;
      if (terms.length === 0) {
        score = 1;
      } else {
        for (const term of terms) {
          if (r.name.toLowerCase().includes(term)) score += 5;
          if (r.description.toLowerCase().includes(term)) score += 3;
          if (r.tags.some((t) => t.toLowerCase().includes(term))) score += 3;
          if (haystack.includes(term)) score += 1;
        }
      }

      if (score > 0) {
        const excerpt = body
          .replace(/^---[\s\S]*?---\n*/, '')
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l.length > 0 && !l.startsWith('#'))
          .slice(0, 3)
          .join(' ')
          .slice(0, 220);

        hits.push({
          name: r.name,
          tier: r.tier,
          status: r.status,
          description: r.description,
          author_role: r.author_role,
          team: r.team,
          tags: r.tags,
          score,
          path: relPath,
          excerpt,
        });
      }
    }

    return hits.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
  } finally {
    db.close();
  }
}

/** Generate a concise `AGENTS.md` summary indexing active skills and swarm policies while keeping vault cold. */
export function exportAgentsMd(hubRoot: string): string {
  const status = getHubStatus(hubRoot);
  const paths = getHubPaths(hubRoot);
  const db = existsSync(paths.dbPath) ? openLedgerDb(paths) : null;
  let approved: LedgerRecord[] = [];
  if (db) {
    try {
      approved = listLedgerRecords(db).filter((r) => r.status === 'approved');
    } finally {
      db.close();
    }
  }

  const active = approved.filter((r) => r.tier === 'active');
  const policies = approved.filter((r) => r.tier === 'policy');

  const lines = [
    '# Agent Curated Instructions',
    '',
    'Generated by `skillcurator`. Only promoted `active` skills and team `policies` appear here; rare edge-case fixes stay in the cold `vault` (`skillcurator search <query> --tier vault` or MCP `curator_search`) to prevent startup context bloat.',
    '',
    `## Active Skills (${active.length})`,
    ...(active.length > 0
      ? active.map((r) => `- \`${r.name}\` (\`${r.target_path ?? ''}\`): ${r.description}`)
      : ['- *(none promoted yet)*']),
    '',
    `## Team & Swarm Policies (${policies.length})`,
    ...(policies.length > 0
      ? policies.map((r) => `- \`${r.name}\` (\`${r.target_path ?? ''}\`): ${r.description}`)
      : ['- *(none promoted yet)*']),
    '',
    `## Cold Edge-Case Vault (${status.counts.vault} indexed)`,
    '- Do not preload vault entries into system prompts. Query on demand with `skillcurator search "<error>" --tier vault` when encountering rare environment failures.',
    '',
  ];
  return lines.join('\n');
}

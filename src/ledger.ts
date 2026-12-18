import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DraftMetadata, DraftStatus, HubPaths, LedgerRecord, SkillTier } from './types.js';
import {
  CATALOG_DOC_FILENAME,
  DEFAULT_POLICIES_DIR,
  DEFAULT_PROMPTS_SUBDIR,
  DEFAULT_SKILLS_DIR,
  DEFAULT_STATE_DIR,
  DEFAULT_VAULT_DIR,
  INBOX_DOC_FILENAME,
  LEDGER_DB_FILENAME,
} from './constants.js';

/** Build canonical hub directory paths anchored at `hubRoot`. */
export function getHubPaths(hubRoot: string): HubPaths {
  const root = resolve(hubRoot);
  const stateDir = join(root, DEFAULT_STATE_DIR);
  return {
    root,
    stateDir,
    inboxDir: join(stateDir, 'inbox'),
    archiveDir: join(stateDir, 'archive'),
    dbPath: join(stateDir, LEDGER_DB_FILENAME),
    inboxDocPath: join(stateDir, INBOX_DOC_FILENAME),
    skillsDir: join(root, DEFAULT_SKILLS_DIR),
    vaultDir: join(root, DEFAULT_VAULT_DIR),
    policiesDir: join(root, DEFAULT_POLICIES_DIR),
    catalogDocPath: join(root, CATALOG_DOC_FILENAME),
    promptsDir: join(stateDir, DEFAULT_PROMPTS_SUBDIR),
  };
}

/**
 * Resolve a relative candidate path strictly inside `baseDir`, blocking path traversal,
 * null bytes, and drive/root escapes.
 */
export function resolveSafeChild(baseDir: string, childName: string): string {
  if (!childName || childName.includes('\0')) {
    throw new Error(`Invalid relative path segment: ${childName}`);
  }
  const absBase = resolve(baseDir);
  const absTarget = resolve(absBase, childName);
  const rel = relative(absBase, absTarget);
  if (!rel || rel === '..' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Path escapes hub directory: ${childName}`);
  }
  return absTarget;
}

/** Ensure all hub directories exist and return an initialized SQLite connection. */
export function openLedgerDb(paths: HubPaths): DatabaseSync {
  mkdirSync(dirname(paths.dbPath), { recursive: true });
  const db = new DatabaseSync(paths.dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      tier TEXT NOT NULL CHECK (tier IN ('active', 'vault', 'policy')),
      status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
      author_role TEXT NOT NULL,
      platform TEXT NOT NULL,
      team TEXT NOT NULL DEFAULT '',
      owner_ref TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      tags_json TEXT NOT NULL DEFAULT '[]',
      digest TEXT NOT NULL,
      draft_path TEXT NOT NULL,
      target_path TEXT,
      archive_path TEXT,
      reviewer_note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      reviewed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ledger_status ON ledger(status);
    CREATE INDEX IF NOT EXISTS idx_ledger_tier ON ledger(tier);
  `);
  return db;
}

interface RawLedgerRow {
  id: number;
  name: string;
  tier: SkillTier;
  status: DraftStatus;
  author_role: string;
  platform: string;
  team: string;
  owner_ref: string;
  description: string;
  tags_json: string;
  digest: string;
  draft_path: string;
  target_path: string | null;
  archive_path: string | null;
  reviewer_note: string | null;
  created_at: string;
  updated_at: string;
  reviewed_at: string | null;
}

function toRecord(row: RawLedgerRow): LedgerRecord {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.tags_json);
    if (Array.isArray(parsed)) {
      tags = parsed.map((t) => String(t));
    }
  } catch {
    tags = [];
  }
  return {
    id: row.id,
    name: row.name,
    tier: row.tier,
    status: row.status,
    author_role: row.author_role,
    platform: row.platform,
    team: row.team,
    owner_ref: row.owner_ref,
    description: row.description,
    tags,
    digest: row.digest,
    draft_path: row.draft_path,
    target_path: row.target_path,
    archive_path: row.archive_path,
    reviewer_note: row.reviewer_note,
    created_at: row.created_at,
    updated_at: row.updated_at,
    reviewed_at: row.reviewed_at,
  };
}

/** Return all rows sorted with pending candidates first, then most recently updated. */
export function listLedgerRecords(db: DatabaseSync): LedgerRecord[] {
  const rows = db
    .prepare(
      `SELECT id, name, tier, status, author_role, platform, team, owner_ref, description,
              tags_json, digest, draft_path, target_path, archive_path, reviewer_note,
              created_at, updated_at, reviewed_at
       FROM ledger
       ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, updated_at DESC, id DESC`,
    )
    .all() as unknown as RawLedgerRow[];
  return rows.map(toRecord);
}

/** Look up a single ledger entry by unique skill `name`. */
export function getLedgerRecord(db: DatabaseSync, name: string): LedgerRecord | undefined {
  const row = db
    .prepare(
      `SELECT id, name, tier, status, author_role, platform, team, owner_ref, description,
              tags_json, digest, draft_path, target_path, archive_path, reviewer_note,
              created_at, updated_at, reviewed_at
       FROM ledger WHERE name = ?`,
    )
    .get(name) as unknown as RawLedgerRow | undefined;
  return row ? toRecord(row) : undefined;
}

/** Insert or refresh a staged candidate in the SQLite ledger as `pending`. */
export function upsertStagedRecord(
  db: DatabaseSync,
  meta: DraftMetadata,
  digest: string,
  draftRelPath: string,
  nowIso: string,
): LedgerRecord {
  const tagsJson = JSON.stringify(meta.tags ?? []);
  const team = meta.team ?? '';
  const ownerRef = meta.owner_ref ?? '';
  const createdAt = meta.created_at || nowIso;

  const existing = getLedgerRecord(db, meta.name);
  if (existing) {
    db.prepare(
      `UPDATE ledger
       SET tier = ?, status = 'pending', author_role = ?, platform = ?, team = ?, owner_ref = ?,
           description = ?, tags_json = ?, digest = ?, draft_path = ?, target_path = NULL,
           archive_path = NULL, reviewer_note = NULL, updated_at = ?, reviewed_at = NULL
       WHERE name = ?`,
    ).run(
      meta.tier,
      meta.author_role,
      meta.platform,
      team,
      ownerRef,
      meta.description,
      tagsJson,
      digest,
      draftRelPath,
      nowIso,
      meta.name,
    );
  } else {
    db.prepare(
      `INSERT INTO ledger (
         name, tier, status, author_role, platform, team, owner_ref, description,
         tags_json, digest, draft_path, created_at, updated_at
       ) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      meta.name,
      meta.tier,
      meta.author_role,
      meta.platform,
      team,
      ownerRef,
      meta.description,
      tagsJson,
      digest,
      draftRelPath,
      createdAt,
      nowIso,
    );
  }

  const saved = getLedgerRecord(db, meta.name);
  if (!saved) {
    throw new Error(`Failed to persist staged record: ${meta.name}`);
  }
  return saved;
}

/** Transition an existing ledger entry to `approved` or `rejected`. */
export function markReviewedRecord(
  db: DatabaseSync,
  name: string,
  opts: {
    status: 'approved' | 'rejected';
    tier?: SkillTier;
    targetRelPath: string | null;
    archiveRelPath: string;
    note?: string;
    reviewedAt: string;
  },
): LedgerRecord {
  const current = getLedgerRecord(db, name);
  if (!current) {
    throw new Error(`Draft "${name}" does not exist in ledger.`);
  }
  const finalTier = opts.tier ?? current.tier;
  db.prepare(
    `UPDATE ledger
     SET status = ?, tier = ?, target_path = ?, archive_path = ?, reviewer_note = ?,
         updated_at = ?, reviewed_at = ?
     WHERE name = ?`,
  ).run(
    opts.status,
    finalTier,
    opts.targetRelPath,
    opts.archiveRelPath,
    opts.note ?? null,
    opts.reviewedAt,
    opts.reviewedAt,
    name,
  );
  const updated = getLedgerRecord(db, name);
  if (!updated) {
    throw new Error(`Failed to reload reviewed record: ${name}`);
  }
  return updated;
}

function mdCell(text: string): string {
  return text.replaceAll('|', '\\|').replaceAll('\n', ' ').trim() || '-';
}

/** Regenerate `.skillcurator/INBOX.md` and root `CATALOG.md` from SQLite state. */
export function syncMarkdownViews(paths: HubPaths, records: LedgerRecord[]): void {
  const pending = records.filter((r) => r.status === 'pending');
  const approved = records.filter((r) => r.status === 'approved');
  const active = approved.filter((r) => r.tier === 'active');
  const vault = approved.filter((r) => r.tier === 'vault');
  const policy = approved.filter((r) => r.tier === 'policy');

  const inboxLines = [
    '# SkillCurator Inbox Ledger',
    '',
    'Candidates staged in `.skillcurator/inbox/` never enter active agent context until explicitly reviewed with `skillcurator promote <slug> --approve` or rejected with `skillcurator reject <slug> --approve`.',
    '',
    `Summary: pending=${pending.length} | active=${active.length} | vault=${vault.length} | policy=${policy.length}`,
    '',
    '| Updated | Slug | Tier | Platform | Role / Team | Draft | Summary | Status |',
    '| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
  ];

  for (const r of records) {
    const owner = r.team ? `${r.team} / ${r.author_role}` : r.author_role;
    inboxLines.push(
      `| ${r.updated_at.slice(0, 10)} | \`${r.name}\` | \`${r.tier}\` | ${mdCell(r.platform)} | ${mdCell(owner)} | \`${r.draft_path}\` | ${mdCell(r.description)} | ${r.status} |`,
    );
  }
  if (records.length === 0) {
    inboxLines.push('| - | *(empty)* | - | - | - | - | Stage a candidate with `skillcurator stage <file>` | - |');
  }
  inboxLines.push('');
  writeFileSync(paths.inboxDocPath, inboxLines.join('\n'), 'utf8');

  const catalogLines = [
    '# Curated Skills & Policies Catalog',
    '',
    '> Generated by `skillcurator`. Active skills conform to the `agentskills.io` `SKILL.md` layout. Cold vault entries stay out of default agent startup context and are retrieved on demand.',
    '',
    `## Active Skills (${active.length})`,
    '',
    '| Slug | Summary | Owner | Path |',
    '| :--- | :--- | :--- | :--- |',
    ...(active.length > 0
      ? active.map((r) => `| \`${r.name}\` | ${mdCell(r.description)} | ${mdCell(r.author_role)} | \`${r.target_path ?? ''}\` |`)
      : ['| *(none yet)* | - | - | - |']),
    '',
    `## Cold Edge-Case Vault (${vault.length})`,
    '',
    '| Slug | Summary | Owner | Path |',
    '| :--- | :--- | :--- | :--- |',
    ...(vault.length > 0
      ? vault.map((r) => `| \`${r.name}\` | ${mdCell(r.description)} | ${mdCell(r.author_role)} | \`${r.target_path ?? ''}\` |`)
      : ['| *(none yet)* | - | - | - |']),
    '',
    `## Swarm & Team Policies (${policy.length})`,
    '',
    '| Slug | Summary | Team / Owner | Path |',
    '| :--- | :--- | :--- | :--- |',
    ...(policy.length > 0
      ? policy.map((r) => `| \`${r.name}\` | ${mdCell(r.description)} | ${mdCell(r.team || r.author_role)} | \`${r.target_path ?? ''}\` |`)
      : ['| *(none yet)* | - | - | - |']),
    '',
  ];
  writeFileSync(paths.catalogDocPath, catalogLines.join('\n'), 'utf8');
}

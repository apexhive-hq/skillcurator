/**
 * Knowledge tier governing where an approved draft lands.
 * - `active`: High-frequency `agentskills.io` SKILL.md module loaded in `skills/`.
 * - `vault`: Rare/one-off edge-case reference indexed in `vault/` for on-demand lookup (zero startup context cost).
 * - `policy`: Multi-agent swarm / team coordination rule stored in `policies/`.
 */
export type SkillTier = 'active' | 'vault' | 'policy';

/** Lifecycle state of a staged candidate inside the Inbox Ledger. */
export type DraftStatus = 'pending' | 'approved' | 'rejected';

/** Structured YAML frontmatter expected on staged drafts and curated skills. */
export interface DraftMetadata {
  name: string;
  description: string;
  tier: SkillTier;
  author_role: string;
  platform: string;
  team?: string;
  owner_ref?: string;
  tags?: string[];
  created_at?: string;
}

/** Parsed representation of a Markdown draft or curated skill document. */
export interface ParsedDocument {
  metadata: DraftMetadata;
  body: string;
  raw: string;
  digest: string;
}

/** Severity level reported by the security and hygiene linter. */
export type FindingSeverity = 'error' | 'warning';

/** Individual finding emitted while validating a candidate document. */
export interface LintFinding {
  code: string;
  severity: FindingSeverity;
  message: string;
  line?: number;
  evidence?: string;
}

/** Near-duplicate candidate match detected against existing curated or pending entries. */
export interface DuplicateMatch {
  name: string;
  tier: SkillTier;
  status: DraftStatus;
  similarity: number;
}

/** Aggregated lint result for a document. */
export interface LintResult {
  ok: boolean;
  errors: number;
  warnings: number;
  findings: LintFinding[];
  duplicates: DuplicateMatch[];
  metadata?: DraftMetadata;
  digest?: string;
}

/** Row stored in the SQLite Inbox Ledger. */
export interface LedgerRecord {
  id: number;
  name: string;
  tier: SkillTier;
  status: DraftStatus;
  author_role: string;
  platform: string;
  team: string;
  owner_ref: string;
  description: string;
  tags: string[];
  digest: string;
  draft_path: string;
  target_path: string | null;
  archive_path: string | null;
  reviewer_note: string | null;
  created_at: string;
  updated_at: string;
  reviewed_at: string | null;
}

/** Canonical directory layout inside a `skillcurator` hub root. */
export interface HubPaths {
  root: string;
  stateDir: string;
  inboxDir: string;
  archiveDir: string;
  dbPath: string;
  inboxDocPath: string;
  skillsDir: string;
  vaultDir: string;
  policiesDir: string;
  catalogDocPath: string;
  promptsDir: string;
}

/** Search result returned from CLI or MCP cold-vault lookup. */
export interface SearchHit {
  name: string;
  tier: SkillTier;
  status: DraftStatus;
  description: string;
  author_role: string;
  team: string;
  tags: string[];
  score: number;
  path: string;
  excerpt: string;
}

/** Summary snapshot of the hub state. */
export interface HubStatus {
  hub: string;
  initialized: boolean;
  counts: {
    pending: number;
    active: number;
    vault: number;
    policy: number;
    rejected: number;
  };
  pending: LedgerRecord[];
  recent: LedgerRecord[];
}

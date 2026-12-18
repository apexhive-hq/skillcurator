export const PACKAGE_NAME = 'skillcurator';
export const PACKAGE_VERSION = '1.0.0';

/** Allowed `tier` values for staged drafts and promoted artifacts. */
export const VALID_TIERS = ['active', 'vault', 'policy'] as const;

/** Lowercase hyphenated slug format aligned with `agentskills.io` naming rules. */
export const SLUG_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

/** Maximum description length permitted by the `agentskills.io` SKILL.md specification. */
export const MAX_DESCRIPTION_LENGTH = 1024;

/** Minimum Jaccard token similarity to flag a potential duplicate draft. */
export const DUPLICATE_THRESHOLD = 0.55;

export const DEFAULT_STATE_DIR = '.skillcurator';
export const DEFAULT_SKILLS_DIR = 'skills';
export const DEFAULT_VAULT_DIR = 'vault';
export const DEFAULT_POLICIES_DIR = 'policies';
export const DEFAULT_PROMPTS_SUBDIR = 'prompts';
export const LEDGER_DB_FILENAME = 'ledger.sqlite';
export const INBOX_DOC_FILENAME = 'INBOX.md';
export const CATALOG_DOC_FILENAME = 'CATALOG.md';

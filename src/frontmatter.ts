import { createHash } from 'node:crypto';
import type { DraftMetadata, SkillTier } from './types.js';
import { VALID_TIERS } from './constants.js';

/** Compute deterministic SHA-256 hex digest with LF-normalized line endings. */
export function sha256Text(text: string): string {
  return createHash('sha256').update(normalizeNewlines(text), 'utf8').digest('hex');
}

/** Strip any leading UTF-8 BOM and normalize CRLF/CR line endings to LF. */
export function normalizeNewlines(text: string): string {
  return text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').replaceAll('\r', '\n');
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseInlineArray(rawValue: string): string[] | null {
  const trimmed = rawValue.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return null;
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  return inner
    .split(',')
    .map((item) => stripQuotes(item))
    .filter((item) => item.length > 0);
}

/**
 * Parse a flat YAML-subset frontmatter block (`--- ... ---`) into key/value fields and body.
 * Supports scalar strings, bracket arrays (`[a, b]`), and multiline dash lists (`- item`).
 */
export function parseFrontmatterDocument(rawInput: string): {
  fields: Record<string, string | string[]>;
  body: string;
  hasFrontmatter: boolean;
  error?: string;
} {
  const raw = normalizeNewlines(rawInput);
  if (!raw.startsWith('---\n')) {
    return { fields: {}, body: raw, hasFrontmatter: false, error: 'Missing leading YAML frontmatter fence (`---`).' };
  }
  const endIdx = raw.indexOf('\n---\n', 4);
  const eofFenceIdx = endIdx === -1 && raw.endsWith('\n---') ? raw.length - 4 : endIdx;
  if (eofFenceIdx === -1) {
    return { fields: {}, body: raw, hasFrontmatter: false, error: 'Unterminated YAML frontmatter fence (`---`).' };
  }

  const headerText = raw.slice(4, eofFenceIdx);
  const bodyStart = endIdx !== -1 ? eofFenceIdx + 5 : raw.length;
  const body = raw.slice(bodyStart).replace(/^\n+/, '');

  const fields: Record<string, string | string[]> = {};
  let currentListKey: string | null = null;

  for (const line of headerText.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (trimmed.startsWith('- ') && currentListKey) {
      const existing = fields[currentListKey];
      const item = stripQuotes(trimmed.slice(2));
      if (Array.isArray(existing) && item) {
        existing.push(item);
      }
      continue;
    }

    currentListKey = null;
    const colon = line.indexOf(':');
    if (colon <= 0) {
      return { fields, body, hasFrontmatter: true, error: `Invalid frontmatter line: ${trimmed}` };
    }
    const key = line.slice(0, colon).trim();
    const valRaw = line.slice(colon + 1).trim();
    if (!valRaw) {
      fields[key] = [];
      currentListKey = key;
      continue;
    }
    const arr = parseInlineArray(valRaw);
    fields[key] = arr ?? stripQuotes(valRaw);
  }

  return { fields, body, hasFrontmatter: true };
}

function asString(value: string | string[] | undefined): string {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.join(', ').trim();
  return '';
}

function asStringArray(value: string | string[] | undefined): string[] {
  if (Array.isArray(value)) return value.map((v) => v.trim()).filter(Boolean);
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return [];
}

/** Map parsed frontmatter fields into strongly typed `DraftMetadata` when required keys exist. */
export function extractDraftMetadata(fields: Record<string, string | string[]>): {
  metadata?: DraftMetadata;
  missing: string[];
  invalidTier?: string;
} {
  const name = asString(fields.name);
  const description = asString(fields.description);
  const tierRaw = asString(fields.tier).toLowerCase();
  const author_role = asString(fields.author_role);
  const platform = asString(fields.platform);

  const missing: string[] = [];
  if (!name) missing.push('name');
  if (!description) missing.push('description');
  if (!tierRaw) missing.push('tier');
  if (!author_role) missing.push('author_role');
  if (!platform) missing.push('platform');

  if (tierRaw && !(VALID_TIERS as readonly string[]).includes(tierRaw)) {
    return { missing, invalidTier: tierRaw };
  }
  if (missing.length > 0) {
    return { missing };
  }

  const tags = asStringArray(fields.tags);
  const team = asString(fields.team);
  const owner_ref = asString(fields.owner_ref);
  const created_at = asString(fields.created_at);

  const metadata: DraftMetadata = {
    name,
    description,
    tier: tierRaw as SkillTier,
    author_role,
    platform,
    ...(team ? { team } : {}),
    ...(owner_ref ? { owner_ref } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(created_at ? { created_at } : {}),
  };
  return { metadata, missing: [] };
}

function quoteYamlString(value: string): string {
  const escaped = value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
  return `"${escaped}"`;
}

/**
 * Render an `agentskills.io`-compliant `SKILL.md` file with standard YAML frontmatter
 * (`name`, `description`, and `metadata` map preserving provenance cleanly).
 */
export function renderAgentSkillMd(meta: DraftMetadata, body: string, curatedAtIso: string, digest: string): string {
  const lines = [
    '---',
    `name: ${meta.name}`,
    `description: ${quoteYamlString(meta.description)}`,
    'metadata:',
    `  tier: ${meta.tier}`,
    `  author_role: ${quoteYamlString(meta.author_role)}`,
    `  platform: ${quoteYamlString(meta.platform)}`,
    ...(meta.team ? [`  team: ${quoteYamlString(meta.team)}`] : []),
    ...(meta.owner_ref ? [`  owner_ref: ${quoteYamlString(meta.owner_ref)}`] : []),
    ...(meta.tags && meta.tags.length > 0 ? [`  tags: ${quoteYamlString(meta.tags.join(', '))}`] : []),
    `  curated_at: ${quoteYamlString(curatedAtIso)}`,
    `  source_digest: ${quoteYamlString(digest)}`,
    '---',
    '',
    normalizeNewlines(body).trim(),
    '',
  ];
  return lines.join('\n');
}

/** Render a staged draft with structured frontmatter so re-staging/archiving stays canonical. */
export function renderDraftDocument(meta: DraftMetadata, body: string): string {
  const lines = [
    '---',
    `name: ${meta.name}`,
    `description: ${quoteYamlString(meta.description)}`,
    `tier: ${meta.tier}`,
    `author_role: ${quoteYamlString(meta.author_role)}`,
    `platform: ${quoteYamlString(meta.platform)}`,
    ...(meta.team ? [`team: ${quoteYamlString(meta.team)}`] : []),
    ...(meta.owner_ref ? [`owner_ref: ${quoteYamlString(meta.owner_ref)}`] : []),
    ...(meta.tags && meta.tags.length > 0 ? [`tags: [${meta.tags.map(quoteYamlString).join(', ')}]`] : []),
    ...(meta.created_at ? [`created_at: ${quoteYamlString(meta.created_at)}`] : []),
    '---',
    '',
    normalizeNewlines(body).trim(),
    '',
  ];
  return lines.join('\n');
}

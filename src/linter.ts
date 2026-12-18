import type { DuplicateMatch, LedgerRecord, LintFinding, LintResult } from './types.js';
import { DUPLICATE_THRESHOLD, MAX_DESCRIPTION_LENGTH, SLUG_REGEX, VALID_TIERS } from './constants.js';
import {
  extractDraftMetadata,
  normalizeNewlines,
  parseFrontmatterDocument,
  sha256Text,
} from './frontmatter.js';

interface SecretRule {
  code: string;
  regex: RegExp;
  message: string;
}

const SECRET_RULES: SecretRule[] = [
  {
    code: 'secret-github-pat',
    regex: /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|gho_[A-Za-z0-9]{20,}|ghs_[A-Za-z0-9]{20,}|ghu_[A-Za-z0-9]{20,}|ghr_[A-Za-z0-9]{20,})\b/,
    message: 'Contains a GitHub personal access or OAuth/installation token.',
  },
  {
    code: 'secret-npm-token',
    regex: /\bnpm_[A-Za-z0-9]{20,}\b/,
    message: 'Contains an npm access token.',
  },
  {
    code: 'secret-api-key',
    regex: /\b(?:sk-[A-Za-z0-9_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,})\b/,
    message: 'Contains a model or cloud API key.',
  },
  {
    code: 'secret-aws-key',
    regex: /\bAKIA[0-9A-Z]{16}\b/,
    message: 'Contains an AWS access key ID.',
  },
  {
    code: 'secret-slack-token',
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/,
    message: 'Contains a Slack token.',
  },
  {
    code: 'secret-private-key',
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED )?PRIVATE KEY-----/,
    message: 'Contains an embedded private key block.',
  },
  {
    code: 'secret-jwt',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
    message: 'Contains a raw JWT token.',
  },
  {
    code: 'secret-bearer',
    regex: /["']?Authorization["']?\s*:\s*["']?Bearer\s+[A-Za-z0-9._-]{16,}/i,
    message: 'Contains a hardcoded Bearer authorization header.',
  },
];

const PERSONAL_PATH_RULES: SecretRule[] = [
  {
    code: 'path-windows-user',
    regex: /[A-Za-z]:[\\/]Users[\\/](?!(?:<|YOUR_USER|user|username|example)\b)[A-Za-z0-9._-]+(?:[\\/]|$)/,
    message: 'Contains a host-specific Windows user home path; replace with `<HOME>` or `$HOME`.',
  },
  {
    code: 'path-macos-user',
    regex: /\/Users\/(?!(?:<|your_user|user|username|example)\b)[A-Za-z0-9._-]+(?:\/|\b)/,
    message: 'Contains a host-specific macOS user home path; replace with `$HOME` or `<USER_HOME>`.',
  },
  {
    code: 'path-linux-user',
    regex: /\/home\/(?!(?:<|your_user|user|username|example|runner|ubuntu)\b)[A-Za-z0-9._-]+(?:\/|\b)/,
    message: 'Contains a host-specific Linux user home path; replace with `$HOME` or `<USER_HOME>`.',
  },
];

const GUARDRAIL_HEADING_REGEX = /^##\s+(?:guardrails|redlines|constraints|do not|anti-patterns|pitfalls)\b/im;
const VERIFY_HEADING_REGEX = /^##\s+(?:verification|verify|checks|validation|how to verify)\b/im;

function redactEvidence(matchText: string): string {
  if (matchText.length <= 12) return `${matchText.slice(0, 4)}***`;
  return `${matchText.slice(0, 6)}...${matchText.slice(-3)}`;
}

/** Extract normalized lowercase alphanumeric tokens for overlap comparisons. */
export function tokenizeForSimilarity(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  return new Set(words);
}

/** Compute Jaccard similarity in `[0, 1]` between two token sets. */
export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/** Scan text lines against secret and personal-path rules without printing raw secret material. */
export function scanSensitiveContent(text: string): LintFinding[] {
  const findings: LintFinding[] = [];
  const lines = normalizeNewlines(text).split('\n');

  lines.forEach((line, idx) => {
    const lineNum = idx + 1;
    for (const rule of SECRET_RULES) {
      const m = rule.regex.exec(line);
      if (m) {
        findings.push({
          code: rule.code,
          severity: 'error',
          message: rule.message,
          line: lineNum,
          evidence: redactEvidence(m[0]),
        });
      }
    }
    for (const rule of PERSONAL_PATH_RULES) {
      const m = rule.regex.exec(line);
      if (m) {
        findings.push({
          code: rule.code,
          severity: 'error',
          message: rule.message,
          line: lineNum,
          evidence: m[0],
        });
      }
    }
  });

  return findings;
}

/**
 * Validate a candidate Markdown document for schema compliance, security hygiene,
 * guardrail/verification completeness, and overlap against existing ledger records.
 */
export function lintDraftContent(rawInput: string, existingRecords: LedgerRecord[] = []): LintResult {
  const raw = normalizeNewlines(rawInput);
  const findings: LintFinding[] = [];
  const parsed = parseFrontmatterDocument(raw);

  if (!parsed.hasFrontmatter || parsed.error) {
    findings.push({
      code: 'frontmatter-invalid',
      severity: 'error',
      message: parsed.error ?? 'Missing YAML frontmatter.',
    });
  }

  const { metadata, missing, invalidTier } = extractDraftMetadata(parsed.fields);
  if (invalidTier) {
    findings.push({
      code: 'tier-invalid',
      severity: 'error',
      message: `Invalid tier "${invalidTier}". Expected one of: ${VALID_TIERS.join(', ')}.`,
    });
  }
  for (const key of missing) {
    findings.push({
      code: 'metadata-missing',
      severity: 'error',
      message: `Required frontmatter field "${key}" is missing or empty.`,
    });
  }

  const rawName = typeof parsed.fields.name === 'string' ? parsed.fields.name.trim() : '';
  const rawDesc = typeof parsed.fields.description === 'string' ? parsed.fields.description.trim() : '';

  if (rawName && !SLUG_REGEX.test(rawName)) {
    findings.push({
      code: 'slug-invalid',
      severity: 'error',
      message: `Skill name "${rawName}" must be lowercase kebab-case (1-64 chars, [a-z0-9-]).`,
    });
  }
  if (rawDesc) {
    if (rawDesc.length > MAX_DESCRIPTION_LENGTH) {
      findings.push({
        code: 'description-too-long',
        severity: 'error',
        message: `Description length (${rawDesc.length}) exceeds agentskills.io limit (${MAX_DESCRIPTION_LENGTH}).`,
      });
    } else if (rawDesc.length < 15) {
      findings.push({
        code: 'description-too-short',
        severity: 'warning',
        message: 'Description should clearly state both what the skill does and when to trigger it.',
      });
    }
  }

  if (!parsed.body.trim()) {
    findings.push({
      code: 'body-empty',
      severity: 'error',
      message: 'Markdown body is empty.',
    });
  } else {
    if (!GUARDRAIL_HEADING_REGEX.test(parsed.body)) {
      findings.push({
        code: 'guardrails-missing',
        severity: 'warning',
        message: 'Include a `## Guardrails` section documenting what must never be done or bypassed.',
      });
    }
    if (!VERIFY_HEADING_REGEX.test(parsed.body)) {
      findings.push({
        code: 'verification-missing',
        severity: 'warning',
        message: 'Include a `## Verification` section listing concrete commands or objective pass criteria.',
      });
    }
  }

  findings.push(...scanSensitiveContent(raw));

  const duplicates: DuplicateMatch[] = [];
  if (metadata) {
    const candidateTokens = tokenizeForSimilarity(`${metadata.name} ${metadata.description}`);
    for (const record of existingRecords) {
      if (record.status === 'rejected') continue;
      if (record.name === metadata.name && record.digest === sha256Text(raw)) continue;
      const existingTokens = tokenizeForSimilarity(`${record.name} ${record.description}`);
      const similarity = jaccardSimilarity(candidateTokens, existingTokens);
      if (record.name === metadata.name || similarity >= DUPLICATE_THRESHOLD) {
        duplicates.push({
          name: record.name,
          tier: record.tier,
          status: record.status,
          similarity: Number(similarity.toFixed(2)),
        });
      }
    }
  }

  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;

  return {
    ok: errors === 0,
    errors,
    warnings,
    findings,
    duplicates,
    metadata,
    digest: sha256Text(raw),
  };
}

#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SkillTier } from './types.js';
import { PACKAGE_VERSION, VALID_TIERS } from './constants.js';
import {
  exportAgentsMd,
  exportPrompts,
  getHubStatus,
  initHub,
  lintDraftAgainstHub,
  promoteDraft,
  rejectDraft,
  searchHub,
  stageDraft,
} from './curator.js';
import { runDemo } from './demo.js';
import { helpText } from './helptext.js';
import { startMcpServer } from './mcp.js';

interface ParsedCli {
  command: string;
  positionals: string[];
  hub: string;
  tier?: SkillTier;
  approve: boolean;
  note?: string;
  includePending: boolean;
  out?: string;
  format: 'human' | 'json';
  help: boolean;
  version: boolean;
}

function parseCliArgs(argv: string[]): ParsedCli {
  const args = argv.slice(2);
  let hub = process.cwd();
  let tier: SkillTier | undefined;
  let approve = false;
  let note: string | undefined;
  let includePending = false;
  let out: string | undefined;
  let format: 'human' | 'json' = 'human';
  let help = false;
  let version = false;
  const positionals: string[] = [];

  const readOptVal = (idx: number, flag: string): string => {
    const next = args[idx + 1];
    if (next === undefined || next.startsWith('-')) {
      throw new Error(`Option ${flag} requires a value.`);
    }
    return next;
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--version' || arg === '-v') {
      version = true;
    } else if (arg === '--demo') {
      positionals.unshift('demo');
    } else if (arg === '--approve') {
      approve = true;
    } else if (arg === '--include-pending') {
      includePending = true;
    } else if (arg === '--json') {
      format = 'json';
    } else if (arg === '--hub') {
      hub = resolve(readOptVal(i, '--hub'));
      i += 1;
    } else if (arg === '--tier') {
      const val = readOptVal(i, '--tier').toLowerCase();
      if (!(VALID_TIERS as readonly string[]).includes(val)) {
        throw new Error(`Invalid --tier "${val}". Expected: ${VALID_TIERS.join(', ')}.`);
      }
      tier = val as SkillTier;
      i += 1;
    } else if (arg === '--note') {
      note = readOptVal(i, '--note');
      i += 1;
    } else if (arg === '--out') {
      out = readOptVal(i, '--out');
      i += 1;
    } else if (arg === '--format') {
      const val = readOptVal(i, '--format').toLowerCase();
      if (val !== 'human' && val !== 'json') {
        throw new Error(`Invalid --format "${val}". Expected human or json.`);
      }
      format = val;
      i += 1;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }

  const command = positionals[0] ?? '';
  return {
    command,
    positionals: positionals.slice(1),
    hub,
    tier,
    approve,
    note,
    includePending,
    out,
    format,
    help,
    version,
  };
}

function readTargetFile(fileArg: string | undefined): string {
  if (!fileArg) {
    throw new Error('Missing file path argument.');
  }
  const abs = resolve(fileArg);
  if (!existsSync(abs)) {
    throw new Error(`File not found: ${abs}`);
  }
  return readFileSync(abs, 'utf8');
}

function printOutput(format: 'human' | 'json', jsonPayload: unknown, humanText: string): void {
  if (format === 'json') {
    process.stdout.write(`${JSON.stringify(jsonPayload, null, 2)}\n`);
  } else {
    process.stdout.write(`${humanText.trimEnd()}\n`);
  }
}

export async function runCli(argv: string[] = process.argv): Promise<number> {
  let opts: ParsedCli;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`Error: ${msg}\n`);
    return 2;
  }

  if (opts.help || (!opts.command && !opts.version)) {
    process.stdout.write(helpText());
    return 0;
  }

  if (opts.version) {
    process.stdout.write(`${PACKAGE_VERSION}\n`);
    return 0;
  }

  try {
    switch (opts.command) {
      case 'demo': {
        const out = runDemo();
        printOutput(opts.format, { ok: true, demo: out.split('\n') }, out);
        return 0;
      }

      case 'init': {
        const res = initHub(opts.hub);
        printOutput(
          opts.format,
          res,
          `Initialized skillcurator hub at ${res.hub} (prompts exported: ${res.promptsWritten.length})`,
        );
        return 0;
      }

      case 'prompts': {
        const dest = resolve(opts.positionals[0] ?? opts.hub);
        const written = exportPrompts(dest);
        printOutput(
          opts.format,
          { dest, written },
          `Exported ${written.length} prompt files to ${dest}`,
        );
        return 0;
      }

      case 'lint': {
        const raw = readTargetFile(opts.positionals[0]);
        const res = lintDraftAgainstHub(opts.hub, raw);
        const lines = [
          `lint: ${res.ok ? 'PASS' : 'FAIL'} (errors=${res.errors}, warnings=${res.warnings}, duplicates=${res.duplicates.length})`,
          ...res.findings.map(
            (f) => `  [${f.severity}] ${f.code}${f.line ? ` (line ${f.line})` : ''}: ${f.message}${f.evidence ? ` [${f.evidence}]` : ''}`,
          ),
          ...res.duplicates.map(
            (d) => `  [duplicate] ${d.name} (${d.tier}/${d.status}, similarity=${d.similarity})`,
          ),
        ];
        printOutput(opts.format, res, lines.join('\n'));
        return res.ok ? 0 : 1;
      }

      case 'stage': {
        const raw = readTargetFile(opts.positionals[0]);
        const res = stageDraft(opts.hub, raw);
        printOutput(
          opts.format,
          {
            name: res.record.name,
            tier: res.record.tier,
            status: res.record.status,
            draft_path: res.record.draft_path,
            warnings: res.lint.warnings,
            duplicates: res.lint.duplicates,
          },
          `Staged "${res.record.name}" (tier=${res.record.tier}, status=${res.record.status}) at ${res.record.draft_path}`,
        );
        return 0;
      }

      case 'promote': {
        const slug = opts.positionals[0];
        if (!slug) {
          process.stderr.write('Error: Missing <slug> argument for promote.\n');
          return 2;
        }
        if (!opts.approve) {
          process.stderr.write('Error: Promotion is fail-closed. Re-run with --approve after human review.\n');
          return 2;
        }
        const res = promoteDraft(opts.hub, slug, {
          approve: true,
          tierOverride: opts.tier,
          note: opts.note,
        });
        printOutput(
          opts.format,
          res,
          `Promoted "${res.record.name}" (${res.record.tier}) -> ${res.record.target_path} (archived draft -> ${res.record.archive_path})`,
        );
        return 0;
      }

      case 'reject': {
        const slug = opts.positionals[0];
        if (!slug) {
          process.stderr.write('Error: Missing <slug> argument for reject.\n');
          return 2;
        }
        if (!opts.approve) {
          process.stderr.write('Error: Reject modifies ledger state. Pass --approve to confirm.\n');
          return 2;
        }
        const res = rejectDraft(opts.hub, slug, { approve: true, note: opts.note });
        printOutput(
          opts.format,
          res,
          `Rejected "${res.record.name}" -> archived at ${res.record.archive_path}`,
        );
        return 0;
      }

      case 'status': {
        const st = getHubStatus(opts.hub);
        const lines = [
          `Hub: ${st.hub} (initialized=${st.initialized})`,
          `Counts: pending=${st.counts.pending} active=${st.counts.active} vault=${st.counts.vault} policy=${st.counts.policy} rejected=${st.counts.rejected}`,
          ...(st.pending.length > 0
            ? ['Pending Inbox:', ...st.pending.map((p) => `  - ${p.name} [${p.tier}] (${p.author_role})`)]
            : ['Pending Inbox: (empty)']),
        ];
        printOutput(opts.format, st, lines.join('\n'));
        return 0;
      }

      case 'search': {
        const query = opts.positionals.join(' ').trim();
        const hits = searchHub(opts.hub, query, {
          tier: opts.tier,
          includePending: opts.includePending,
        });
        const lines =
          hits.length > 0
            ? hits.map((h) => `- [${h.tier}] ${h.name} (score=${h.score}) -> ${h.path}\n  ${h.description}`)
            : ['No matching skills or policies found.'];
        printOutput(opts.format, { query, hits }, lines.join('\n'));
        return 0;
      }

      case 'export': {
        const md = exportAgentsMd(opts.hub);
        if (opts.out) {
          const outAbs = resolve(opts.hub, opts.out);
          mkdirSync(dirname(outAbs), { recursive: true });
          writeFileSync(outAbs, md, 'utf8');
          printOutput(opts.format, { out: outAbs }, `Wrote ${outAbs}`);
        } else {
          printOutput(opts.format, { markdown: md }, md);
        }
        return 0;
      }

      case 'mcp': {
        await startMcpServer(opts.hub);
        return 0;
      }

      default:
        process.stderr.write(`Unknown command: ${opts.command}\n`);
        return 2;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`Error: ${msg}\n`);
    return 1;
  }
}

function isCliEntrypoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return entry.endsWith('cli.js') || entry.endsWith('cli.ts');
  }
}

if (isCliEntrypoint()) {
  const code = await runCli(process.argv);
  if (code !== 0) {
    process.exitCode = code;
  }
}

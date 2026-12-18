import { PACKAGE_NAME, PACKAGE_VERSION, VALID_TIERS } from './constants.js';
import {
  exportAgentsMd,
  getHubStatus,
  lintDraftAgainstHub,
  searchHub,
  stageDraft,
} from './curator.js';
import type { SkillTier } from './types.js';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: 'curator_status',
    description: 'Inspect skillcurator counts (pending inbox, active skills, cold vault, policies) and pending items.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        hub: { type: 'string', description: 'Optional hub root directory path.' },
      },
    },
  },
  {
    name: 'curator_search',
    description: 'Search cold edge-case vault fixes, active skills, and swarm policies on demand.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Search keywords (error message, tool, OS, or workflow).' },
        tier: { type: 'string', enum: [...VALID_TIERS], description: 'Optional tier filter.' },
        includePending: { type: 'boolean', description: 'Include pending inbox drafts.' },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
        hub: { type: 'string', description: 'Optional hub root directory path.' },
      },
    },
  },
  {
    name: 'curator_lint',
    description: 'Validate a candidate skill Markdown document for schema compliance, secrets, personal paths, and duplicates.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['content'],
      properties: {
        content: { type: 'string', description: 'Full Markdown content including YAML frontmatter.' },
        hub: { type: 'string', description: 'Optional hub root directory path.' },
      },
    },
  },
  {
    name: 'curator_stage',
    description: 'Stage a sanitized candidate draft into .skillcurator/inbox/ only (human review via CLI --approve is still required before promotion).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['content'],
      properties: {
        content: { type: 'string', description: 'Candidate skill Markdown content with YAML frontmatter.' },
        hub: { type: 'string', description: 'Optional hub root directory path.' },
      },
    },
  },
  {
    name: 'curator_export_index',
    description: 'Generate concise AGENTS.md summary covering active skills and team policies without preloading cold vault entries.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        hub: { type: 'string', description: 'Optional hub root directory path.' },
      },
    },
  },
];

function asToolText(payload: unknown, isError = false): Record<string, unknown> {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

/** Handle a single MCP JSON-RPC request against a default hub root. */
export function handleMcpRequest(req: JsonRpcRequest, defaultHubRoot: string): Record<string, unknown> | null {
  if (req.id === undefined && req.method.startsWith('notifications/')) {
    return null;
  }

  const respond = (result: unknown) => ({ jsonrpc: '2.0', id: req.id ?? null, result });
  const fail = (code: number, message: string) => ({
    jsonrpc: '2.0',
    id: req.id ?? null,
    error: { code, message },
  });

  if (req.method === 'initialize') {
    return respond({
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: PACKAGE_NAME, version: PACKAGE_VERSION },
    });
  }

  if (req.method === 'ping') {
    return respond({});
  }

  if (req.method === 'tools/list') {
    return respond({ tools: TOOLS });
  }

  if (req.method === 'tools/call') {
    const params = req.params ?? {};
    const name = typeof params.name === 'string' ? params.name : '';
    const args = (typeof params.arguments === 'object' && params.arguments !== null
      ? params.arguments
      : {}) as Record<string, unknown>;
    const hubRoot = typeof args.hub === 'string' && args.hub.trim() ? args.hub.trim() : defaultHubRoot;

    try {
      switch (name) {
        case 'curator_status':
          return respond(asToolText(getHubStatus(hubRoot)));

        case 'curator_search': {
          const query = typeof args.query === 'string' ? args.query : '';
          const tierVal = typeof args.tier === 'string' ? args.tier.toLowerCase() : undefined;
          const tier = tierVal && (VALID_TIERS as readonly string[]).includes(tierVal)
            ? (tierVal as SkillTier)
            : undefined;
          const includePending = args.includePending === true;
          const limit = typeof args.limit === 'number' ? args.limit : undefined;
          const hits = searchHub(hubRoot, query, { tier, includePending, limit });
          return respond(asToolText({ query, hits }));
        }

        case 'curator_lint': {
          const content = typeof args.content === 'string' ? args.content : '';
          const lint = lintDraftAgainstHub(hubRoot, content);
          return respond(asToolText(lint, !lint.ok));
        }

        case 'curator_stage': {
          const content = typeof args.content === 'string' ? args.content : '';
          const res = stageDraft(hubRoot, content);
          return respond(
            asToolText({
              staged: true,
              name: res.record.name,
              tier: res.record.tier,
              status: res.record.status,
              draft_path: res.record.draft_path,
              warnings: res.lint.warnings,
              duplicates: res.lint.duplicates,
            }),
          );
        }

        case 'curator_export_index':
          return respond(asToolText({ markdown: exportAgentsMd(hubRoot) }));

        default:
          return fail(-32601, `Unknown tool: ${name}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return respond(asToolText({ error: msg }, true));
    }
  }

  return fail(-32601, `Method not found: ${req.method}`);
}

/** Run the stdio MCP server loop supporting both Content-Length framing and NDJSON. */
export async function startMcpServer(defaultHubRoot: string = process.cwd()): Promise<void> {
  let buffer = Buffer.alloc(0);
  let frameMode: 'content-length' | 'ndjson' = 'ndjson';

  const sendPayload = (payload: Record<string, unknown>) => {
    const json = JSON.stringify(payload);
    if (frameMode === 'content-length') {
      const byteLen = Buffer.byteLength(json, 'utf8');
      process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
    } else {
      process.stdout.write(`${json}\n`);
    }
  };

  const processMessageText = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    try {
      const req = JSON.parse(trimmed) as JsonRpcRequest;
      const reply = handleMcpRequest(req, defaultHubRoot);
      if (reply) sendPayload(reply);
    } catch {
      sendPayload({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
  };

  await new Promise<void>((resolveDone) => {
    process.stdin.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);

      while (buffer.length > 0) {
        const headerText = buffer.subarray(0, Math.min(buffer.length, 64)).toString('utf8');
        if (/^Content-Length:/i.test(headerText)) {
          frameMode = 'content-length';
          const sepIdx = buffer.indexOf('\r\n\r\n');
          if (sepIdx === -1) break;
          const headers = buffer.subarray(0, sepIdx).toString('utf8');
          const match = /Content-Length:\s*(\d+)/i.exec(headers);
          if (!match) {
            buffer = buffer.subarray(sepIdx + 4);
            continue;
          }
          const len = Number(match[1]);
          const bodyStart = sepIdx + 4;
          if (buffer.length < bodyStart + len) break;
          const msg = buffer.subarray(bodyStart, bodyStart + len).toString('utf8');
          buffer = buffer.subarray(bodyStart + len);
          processMessageText(msg);
        } else {
          const nlIdx = buffer.indexOf(0x0a);
          if (nlIdx === -1) break;
          const line = buffer.subarray(0, nlIdx).toString('utf8');
          buffer = buffer.subarray(nlIdx + 1);
          if (line.trim()) {
            frameMode = 'ndjson';
            processMessageText(line);
          }
        }
      }
    });

    process.stdin.on('end', () => {
      if (buffer.length > 0 && !/^Content-Length:/i.test(buffer.toString('utf8'))) {
        processMessageText(buffer.toString('utf8'));
      }
      resolveDone();
    });
  });
}

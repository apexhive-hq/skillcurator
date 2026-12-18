import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { handleMcpRequest, initHub } from '../src/index.js';

const pkgRoot = join(dirname(dirname(fileURLToPath(import.meta.url))), '..');
const mcpBinPath = join(pkgRoot, 'dist', 'src', 'mcp-bin.js');

const VALID_DRAFT = `---
name: mcp-staged-tip
description: Reusable check verifying workspace cleanliness before tagging a release.
tier: active
author_role: QA Sentinel
platform: claude-code
---

# Release Cleanliness Tip

## Guardrails
- Never push when git status is dirty.

## Verification
- Run git status --porcelain and verify empty output.
`;

test('MCP request handler exposes 5 tools and enforces fail-closed staging boundary', () => {
  const hub = mkdtempSync(join(tmpdir(), 'sc-mcp-'));
  try {
    initHub(hub);
    const listRes = handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, hub);
    const tools = ((listRes?.result as { tools: Array<{ name: string }> }).tools ?? []).map((t) => t.name);
    assert.deepEqual(tools, [
      'curator_status',
      'curator_search',
      'curator_lint',
      'curator_stage',
      'curator_export_index',
    ]);

    const unsafeLint = handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'curator_lint',
          arguments: { content: `${VALID_DRAFT}\nnpm_1234567890abcdefghijklmnop\n`, hub },
        },
      },
      hub,
    );
    assert.equal((unsafeLint?.result as { isError?: boolean }).isError, true);

    const stageRes = handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'curator_stage', arguments: { content: VALID_DRAFT, hub } },
      },
      hub,
    );
    assert.equal((stageRes?.result as { isError?: boolean }).isError, undefined);
    assert.equal(existsSync(join(hub, '.skillcurator', 'inbox', 'mcp-staged-tip.md')), true);
    assert.equal(existsSync(join(hub, 'skills', 'mcp-staged-tip', 'SKILL.md')), false);
  } finally {
    rmSync(hub, { recursive: true, force: true });
  }
});

test('mcp-bin stdio supports Content-Length framed MCP requests', () => {
  const hub = mkdtempSync(join(tmpdir(), 'sc-mcp-bin-'));
  try {
    initHub(hub);
    const frame = (obj: unknown) => {
      const json = JSON.stringify(obj);
      return `Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n${json}`;
    };
    const input =
      frame({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) +
      frame({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'curator_status', arguments: { hub } } });

    const res = spawnSync(process.execPath, [mcpBinPath], {
      cwd: hub,
      input,
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /Content-Length:/);
    const jsonBlocks = res.stdout
      .split(/Content-Length:\s*\d+\r\n\r\n/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => JSON.parse(s) as { id: number; result: Record<string, unknown> });
    assert.equal(jsonBlocks.length, 2);
    assert.equal((jsonBlocks[0]?.result.serverInfo as { name: string }).name, 'skillcurator');
    const toolText = ((jsonBlocks[1]?.result.content as Array<{ text: string }>)[0]?.text ?? '');
    const statusJson = JSON.parse(toolText) as { initialized: boolean };
    assert.equal(statusJson.initialized, true);
  } finally {
    rmSync(hub, { recursive: true, force: true });
  }
});

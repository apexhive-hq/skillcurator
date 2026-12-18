import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'dist', 'src', 'cli.js');
const mcpBin = join(root, 'dist', 'src', 'mcp-bin.js');

function runCliCmd(args, expectedStatus, cwd) {
  const res = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', windowsHide: true });
  assert.equal(res.status, expectedStatus, `Expected exit ${expectedStatus} for ${args.join(' ')}, got ${res.status}\nstderr: ${res.stderr}\nstdout: ${res.stdout}`);
  return res;
}

const work = mkdtempSync(join(tmpdir(), 'skillcurator-e2e-'));
try {
  runCliCmd(['--help'], 0, work);
  runCliCmd(['--version'], 0, work);
  runCliCmd(['--demo'], 0, work);
  runCliCmd(['demo'], 0, work);

  const hub = join(work, 'hub');
  runCliCmd(['init', '--hub', hub], 0, work);
  assert.equal(existsSync(join(hub, '.skillcurator', 'prompts', 'curator-charter.md')), true);
  assert.equal(existsSync(join(hub, '.skillcurator', 'prompts', 'swarm-dispatch.md')), true);
  assert.equal(existsSync(join(hub, '.skillcurator', 'prompts', 'refiner-review.md')), true);

  runCliCmd(['lint', join(root, 'examples', 'docker-cache-fix.md'), '--hub', hub], 0, work);
  runCliCmd(['stage', join(root, 'examples', 'docker-cache-fix.md'), '--hub', hub], 0, work);
  runCliCmd(['stage', join(root, 'examples', 'cold-vault-crlf.md'), '--hub', hub], 0, work);
  runCliCmd(['stage', join(root, 'examples', 'swarm-write-lock.md'), '--hub', hub], 0, work);

  // Fail-closed promotion without --approve
  runCliCmd(['promote', 'docker-layer-cache-fix', '--hub', hub], 2, work);

  // Approved promotion to active, vault, and policy
  runCliCmd(['promote', 'docker-layer-cache-fix', '--approve', '--hub', hub], 0, work);
  runCliCmd(['promote', 'windows-crlf-markdown-fence', '--approve', '--hub', hub], 0, work);
  runCliCmd(['promote', 'parallel-write-lock-gate', '--approve', '--hub', hub], 0, work);

  assert.equal(existsSync(join(hub, 'skills', 'docker-layer-cache-fix', 'SKILL.md')), true);
  assert.equal(existsSync(join(hub, 'vault', 'windows-crlf-markdown-fence', 'SKILL.md')), true);
  assert.equal(existsSync(join(hub, 'policies', 'parallel-write-lock-gate.md')), true);

  const searchRes = runCliCmd(['search', 'crlf windows', '--tier', 'vault', '--json', '--hub', hub], 0, work);
  const parsedSearch = JSON.parse(searchRes.stdout);
  assert.equal(parsedSearch.hits[0].name, 'windows-crlf-markdown-fence');

  const exportRes = runCliCmd(['export', '--out', 'AGENTS.md', '--hub', hub], 0, work);
  assert.equal(exportRes.status, 0);
  const agentsMd = readFileSync(join(hub, 'AGENTS.md'), 'utf8');
  assert.match(agentsMd, /docker-layer-cache-fix/);
  assert.match(agentsMd, /parallel-write-lock-gate/);
  assert.equal(agentsMd.includes('Normalize CRLF in Markdown Fence Tests'), false);

  // Verify stdio MCP binary speaks initialize + tools/list + tools/call
  const mcpReq = [
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'curator_search', arguments: { query: 'crlf', tier: 'vault', hub } },
    }),
  ].join('\n') + '\n';

  const mcpRes = spawnSync(process.execPath, [mcpBin], {
    cwd: work,
    input: mcpReq,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(mcpRes.status, 0, `mcpBin exited ${mcpRes.status}: ${mcpRes.stderr}`);
  const lines = mcpRes.stdout.trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 3);
  assert.equal(lines[0].result.serverInfo.name, 'skillcurator');
  assert.equal(lines[1].result.tools.length, 5);
  assert.match(lines[2].result.content[0].text, /windows-crlf-markdown-fence/);

  // Verify POSIX/npm symlinked bin entry without .js extension
  const symlinkBin = join(work, 'skillcurator');
  let symlinkCreated = false;
  try {
    symlinkSync(cli, symlinkBin, 'file');
    symlinkCreated = true;
  } catch {
    // Non-elevated Windows without Developer Mode skips symlink creation
  }
  if (symlinkCreated) {
    const symRes = spawnSync(process.execPath, [symlinkBin, '--version'], {
      cwd: work,
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(symRes.status, 0);
    assert.equal(symRes.stdout.trim(), '1.0.0');
  }

  process.stdout.write('test:e2e passed (CLI + fail-closed promotion + cold vault + stdio MCP)\n');
} finally {
  rmSync(work, { recursive: true, force: true });
}

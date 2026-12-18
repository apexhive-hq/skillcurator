import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PROMPT_PACK } from '../src/prompts/pack.js';
import { helpText } from '../src/helptext.js';

const pkgRoot = join(dirname(dirname(fileURLToPath(import.meta.url))), '..');

const FORBIDDEN_PATTERNS = [
  /Free MIT/i,
  /Open-Core/i,
  /[A-Z]:\\Users\\/i,
  /\/Users\/[A-Za-z0-9._-]+\//,
  /\/home\/[A-Za-z0-9._-]+\//,
  /ghp_[A-Za-z0-9]{20,}/,
];

function findNpmCli(): string {
  const dir = dirname(process.execPath);
  for (const candidate of [
    join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dir, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dir, '..', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('npm-cli.js not found');
}

test('README CLI fence matches --help output and docs contain zero leaked paths or secrets', () => {
  const readme = readFileSync(join(pkgRoot, 'README.md'), 'utf8').replaceAll('\r\n', '\n');
  const start = readme.indexOf('## CLI');
  assert.ok(start >= 0);
  const fenceStart = readme.indexOf('```\n', start);
  const fenceEnd = readme.indexOf('\n```', fenceStart + 4);
  assert.ok(fenceStart >= 0 && fenceEnd > fenceStart);
  assert.equal(readme.slice(fenceStart + 4, fenceEnd), helpText().replace(/\n$/, ''));

  for (const docName of ['README.md', 'SECURITY.md', 'CHANGELOG.md']) {
    const text = readFileSync(join(pkgRoot, docName), 'utf8');
    for (const pat of FORBIDDEN_PATTERNS) {
      assert.equal(pat.test(text), false, `${docName} matched forbidden pattern ${pat}`);
    }
  }

  const charter = PROMPT_PACK.find((p) => p.filename === 'curator-charter.md')?.content ?? '';
  const dispatch = PROMPT_PACK.find((p) => p.filename === 'swarm-dispatch.md')?.content ?? '';
  assert.match(charter, /isolated extractor subagent/i);
  assert.match(dispatch, /spawn a dedicated, isolated read-only extractor subagent/i);
});

test('server.json, LICENSE, and package.json stay aligned and pack has zero test leaks', () => {
  const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
    license: string;
    mcpName: string;
    bin: Record<string, string>;
  };
  const srv = JSON.parse(readFileSync(join(pkgRoot, 'server.json'), 'utf8')) as {
    name: string;
    version: string;
    description: string;
    packages: Array<{ identifier: string; version: string }>;
  };

  assert.equal(pkg.license, 'MIT');
  assert.equal(existsSync(join(pkgRoot, 'LICENSE')), true);
  assert.equal(srv.name, pkg.mcpName);
  assert.equal(srv.version, pkg.version);
  assert.ok(srv.description.length <= 100);
  assert.equal(srv.packages[0]?.identifier, pkg.name);
  assert.equal(srv.packages[0]?.version, pkg.version);
  for (const binTarget of Object.values(pkg.bin)) {
    assert.equal(binTarget.startsWith('./'), false, `bin target must not start with ./ (${binTarget})`);
  }

  const packRes = spawnSync(process.execPath, [findNpmCli(), 'pack', '--json', '--dry-run'], {
    cwd: pkgRoot,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(packRes.status, 0, packRes.stderr);
  const stdout = packRes.stdout.trim();
  const parsed = JSON.parse(stdout.slice(stdout.indexOf('['))) as Array<{
    files: Array<{ path: string }>;
  }>;
  const packedPaths = (parsed[0]?.files ?? []).map((f) => f.path.replaceAll('\\', '/'));
  assert.ok(packedPaths.includes('LICENSE'));
  assert.ok(packedPaths.includes('README.md'));
  assert.ok(packedPaths.includes('dist/src/cli.js'));
  assert.ok(packedPaths.includes('dist/src/mcp-bin.js'));
  assert.equal(packedPaths.some((p) => p.includes('dist/tests')), false, 'dist/tests must not leak into tarball');
});

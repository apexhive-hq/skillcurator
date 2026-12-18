import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

if (typeof pkg.name !== 'string' || typeof pkg.version !== 'string') {
  throw new Error('package.json requires name and version');
}

function findNpmCli() {
  const dir = dirname(process.execPath);
  for (const candidate of [
    join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dir, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dir, '..', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error('npm-cli.js not found relative to Node executable');
}

const tscBin = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
if (!existsSync(tscBin)) {
  throw new Error('typescript compiler not found in node_modules');
}

if (existsSync(dist)) {
  rmSync(dist, { recursive: true, force: true });
}

const compile = spawnSync(process.execPath, [tscBin], { cwd: root, encoding: 'utf8', windowsHide: true });
if (compile.status !== 0) {
  throw new Error(`tsc failed:\n${compile.stderr || compile.stdout}`);
}

const distTests = join(dist, 'tests');
for (const item of ['dist/src', 'examples', 'LICENSE', 'README.md', 'SECURITY.md', 'CHANGELOG.md', 'package.json']) {
  if (!existsSync(join(root, item))) throw new Error(`Missing runtime artifact: ${item}`);
}

const safePkg = pkg.name.replace(/^@/, '').replaceAll('/', '-');
const tarballName = `${safePkg}-${pkg.version}.tgz`;
const pack = spawnSync(process.execPath, [findNpmCli(), 'pack', '--pack-destination', dist], {
  cwd: root,
  encoding: 'utf8',
  windowsHide: true,
});
if (pack.status !== 0) {
  throw new Error(`npm pack failed:\n${pack.stderr || pack.stdout}`);
}

const tarball = join(dist, tarballName);
if (!existsSync(tarball) || statSync(tarball).size < 1000) {
  throw new Error(`Missing built tarball: dist/${tarballName}`);
}

const requiredRuntime = ['cli.js', 'mcp-bin.js', 'mcp.js', 'curator.js', 'ledger.js', 'linter.js', 'index.js'];
const builtSrc = readdirSync(join(dist, 'src'));
for (const f of requiredRuntime) {
  if (!builtSrc.includes(f)) throw new Error(`Missing compiled file: dist/src/${f}`);
}

const buildInfo = {
  name: pkg.name,
  version: pkg.version,
  tarball: tarballName,
  tarballBytes: statSync(tarball).size,
  hasTestsInDist: existsSync(distTests),
};
writeFileSync(join(dist, 'BUILDINFO.json'), `${JSON.stringify(buildInfo, null, 2)}\n`, 'utf8');
process.stdout.write(`build:prod wrote ${tarballName} (${buildInfo.tarballBytes} bytes)\n`);

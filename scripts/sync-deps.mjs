#!/usr/bin/env node
// Cuts release builds of the internal projects Antimatter ships and copies their artifacts
// into vendor/<name>/, together with a manifest recording where each build came from. The
// app then runs the vendored copy instead of a sibling source tree.
//
//   npm run deps:sync                  build and copy every dependency
//   npm run deps:sync -- beholdd       only the named ones
//   npm run deps:sync -- --skip-build  copy whatever the source tree already built
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR_DIR = path.join(ROOT, 'vendor');
const CONFIG_PATH = path.join(ROOT, 'scripts', 'deps.json');

const args = process.argv.slice(2);
const skipBuild = args.includes('--skip-build');
const wanted = args.filter((argument) => !argument.startsWith('--'));

const run = (command, commandArgs, cwd) =>
  execFileSync(command, commandArgs, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const gitFacts = (source) => {
  try {
    return {
      commit: run('git', ['rev-parse', '--short', 'HEAD'], source),
      committedAt: run('git', ['log', '-1', '--format=%cI'], source),
      dirty: run('git', ['status', '--porcelain'], source).length > 0,
    };
  } catch {
    return { commit: null, committedAt: null, dirty: false };
  }
};

/** Best-effort version for provenance: Cargo workspace/package version, or package.json. */
const readVersion = (source, versionFrom) => {
  if (!versionFrom) return null;
  const file = path.join(source, versionFrom);
  if (!fs.existsSync(file)) return null;
  if (versionFrom.endsWith('.json')) return JSON.parse(fs.readFileSync(file, 'utf8')).version ?? null;
  const match = fs.readFileSync(file, 'utf8').match(/^version\s*=\s*"([^"]+)"/m);
  return match ? match[1] : null;
};

const hashFile = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** For a directory artifact, hash every file's path and contents in a stable order. */
const hashTree = (dir) => {
  const digest = createHash('sha256');
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      digest.update(path.relative(dir, full)).update(fs.readFileSync(full));
    }
  };
  walk(dir);
  return digest.digest('hex');
};

const treeSize = (dir) => {
  let total = 0;
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else total += fs.statSync(full).size;
    }
  };
  walk(dir);
  return total;
};

const formatBytes = (bytes) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${(bytes / 1024).toFixed(0)} KB`;

const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
const selected = config.dependencies.filter((dependency) => !wanted.length || wanted.includes(dependency.name));

if (!selected.length) {
  console.error(`No dependency matched ${wanted.join(', ')}. Known: ${config.dependencies.map((d) => d.name).join(', ')}`);
  process.exit(1);
}

for (const dependency of selected) {
  const { name, source, build, artifacts } = dependency;
  console.log(`\n=== ${name} — ${dependency.description ?? ''}`);

  if (!fs.existsSync(source)) {
    console.error(`  source tree missing: ${source}`);
    process.exitCode = 1;
    continue;
  }

  if (skipBuild) {
    console.log('  skipping build (--skip-build)');
  } else {
    console.log(`  building: ${build.command} ${build.args.join(' ')}`);
    try {
      execFileSync(build.command, build.args, { cwd: source, stdio: 'inherit' });
    } catch (error) {
      console.error(`  build failed: ${error.message}`);
      process.exitCode = 1;
      continue;
    }
  }

  const target = path.join(VENDOR_DIR, name);
  fs.rmSync(target, { recursive: true, force: true });

  const copied = [];
  let missing = false;
  for (const artifact of artifacts) {
    const from = path.join(source, artifact.from);
    const to = path.join(target, artifact.to);
    if (!fs.existsSync(from)) {
      console.error(`  artifact missing: ${artifact.from}`);
      missing = true;
      break;
    }

    fs.mkdirSync(path.dirname(to), { recursive: true });
    const isDirectory = fs.statSync(from).isDirectory();
    fs.cpSync(from, to, { recursive: isDirectory });
    if (artifact.executable) fs.chmodSync(to, 0o755);

    const bytes = isDirectory ? treeSize(to) : fs.statSync(to).size;
    copied.push({ path: artifact.to, bytes, sha256: isDirectory ? hashTree(to) : hashFile(to) });
    console.log(`  copied ${artifact.to.padEnd(28)} ${formatBytes(bytes).padStart(9)}`);
  }

  if (missing) {
    process.exitCode = 1;
    continue;
  }

  const facts = gitFacts(source);
  const manifest = {
    name,
    description: dependency.description ?? null,
    source,
    version: readVersion(source, dependency.versionFrom),
    ...facts,
    builtAt: new Date().toISOString(),
    builtBy: skipBuild ? 'existing build (--skip-build)' : `${build.command} ${build.args.join(' ')}`,
    artifacts: copied,
  };
  fs.writeFileSync(path.join(target, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`  manifest: version ${manifest.version ?? 'unknown'} · commit ${manifest.commit ?? 'unknown'}${facts.dirty ? ' (dirty tree)' : ''}`);
}
